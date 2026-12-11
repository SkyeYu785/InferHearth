use crate::models::GgufInfo;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;

pub const GGUF_MAGIC: u32 = 0x4655_4747; // "GGUF" little-endian
const MAX_METADATA_ENTRIES: u64 = 200_000;
const MAX_STRING_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ARRAY_ITEMS: u64 = 4_000_000;
const MAX_ARCHIVE_DEPTH: u32 = 8;

#[derive(Debug, thiserror::Error)]
pub enum GgufError {
    #[error("File is smaller than a GGUF header")]
    TooSmall,
    #[error("Invalid GGUF magic (expected 'GGUF')")]
    InvalidMagic,
    #[error("Unsupported GGUF version {0}")]
    UnsupportedVersion(u32),
    #[error("Unable to read GGUF file: {0}")]
    Io(#[from] std::io::Error),
    #[error("Malformed GGUF metadata: {0}")]
    Metadata(String),
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
enum Scalar {
    Str(String),
    UInt(u64),
    Int(i64),
    Float(f64),
    Bool(bool),
}

pub fn is_gguf_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("gguf"))
        .unwrap_or(false)
}

pub fn parse_gguf(path: &Path) -> Result<GgufInfo, GgufError> {
    let file = File::open(path)?;
    let size = file.metadata()?.len();
    if size < 24 {
        return Err(GgufError::TooSmall);
    }
    let mut reader = BufReader::with_capacity(512 * 1024, file);

    let magic = read_u32(&mut reader)?;
    if magic != GGUF_MAGIC {
        return Err(GgufError::InvalidMagic);
    }
    let version = read_u32(&mut reader)?;
    if !(2..=3).contains(&version) {
        return Err(GgufError::UnsupportedVersion(version));
    }
    let tensor_count = read_u64(&mut reader)?;
    let metadata_count = read_u64(&mut reader)?;

    let mut info = GgufInfo {
        version,
        tensor_count,
        metadata_count,
        architecture: None,
        name: None,
        file_type: None,
        quantization: None,
        parameter_count: None,
        block_count: None,
        context_length: None,
        embedding_length: None,
        head_count: None,
        head_count_kv: None,
        key_length: None,
        value_length: None,
        expert_count: None,
        expert_used_count: None,
        expert_feed_forward_length: None,
        expert_shared_feed_forward_length: None,
        supports_reasoning: false,
        warnings: Vec::new(),
    };

    if metadata_count > MAX_METADATA_ENTRIES {
        info.warnings.push(format!(
            "Metadata entry count {metadata_count} exceeds the safety limit; metadata was not parsed."
        ));
        return Ok(info);
    }

    match read_metadata(&mut reader, metadata_count) {
        Ok(values) => {
            let arch = match values.get("general.architecture") {
                Some(Scalar::Str(value)) => Some(value.clone()),
                _ => None,
            };
            info.name = match values.get("general.name") {
                Some(Scalar::Str(value)) => Some(value.clone()),
                _ => None,
            };
            info.architecture = arch.clone();
            info.file_type = match values.get("general.file_type") {
                Some(Scalar::UInt(value)) => Some(*value as u32),
                Some(Scalar::Int(value)) if *value >= 0 => Some(*value as u32),
                _ => None,
            };
            info.parameter_count = match values.get("general.parameter_count") {
                Some(Scalar::UInt(value)) => Some(*value),
                Some(Scalar::Int(value)) if *value > 0 => Some(*value as u64),
                _ => None,
            };
            info.quantization = info.file_type.and_then(quantization_from_file_type);
            info.supports_reasoning = match values.get("tokenizer.chat_template") {
                Some(Scalar::Str(template)) => chat_template_supports_reasoning(template),
                _ => false,
            };
            if let Some(arch) = &arch {
                info.block_count =
                    uint_key(&values, &format!("{arch}.block_count")).map(|v| v as u32);
                info.context_length = uint_key(&values, &format!("{arch}.context_length"));
                info.embedding_length =
                    uint_key(&values, &format!("{arch}.embedding_length")).map(|v| v as u32);
                info.head_count =
                    uint_key(&values, &format!("{arch}.attention.head_count")).map(|v| v as u32);
                info.head_count_kv =
                    uint_key(&values, &format!("{arch}.attention.head_count_kv")).map(|v| v as u32);
                info.key_length =
                    uint_key(&values, &format!("{arch}.attention.key_length")).map(|v| v as u32);
                info.value_length =
                    uint_key(&values, &format!("{arch}.attention.value_length")).map(|v| v as u32);
                // MoE models store one expert count per architecture. Older conversions used
                // `moe_expert_count`, so accept it as a fallback.
                info.expert_count = uint_key(&values, &format!("{arch}.expert_count"))
                    .or_else(|| uint_key(&values, &format!("{arch}.moe_expert_count")))
                    .map(|v| v as u32)
                    .filter(|count| *count > 0);
                info.expert_used_count = uint_key(&values, &format!("{arch}.expert_used_count"))
                    .map(|v| v as u32)
                    .filter(|count| *count > 0);
                info.expert_feed_forward_length =
                    uint_key(&values, &format!("{arch}.expert_feed_forward_length"))
                        .map(|v| v as u32)
                        .filter(|length| *length > 0);
                info.expert_shared_feed_forward_length =
                    uint_key(&values, &format!("{arch}.expert_shared_feed_forward_length"))
                        .map(|v| v as u32)
                        .filter(|length| *length > 0);
            }
        }
        Err(err) => {
            info.warnings.push(format!(
                "GGUF header is valid but metadata could not be parsed: {err}"
            ));
        }
    }

    if info.architecture.is_none() {
        info.warnings
            .push("The model's architecture was not present in GGUF metadata.".into());
    }
    Ok(info)
}

/// llama.cpp exposes the thinking switch to the chat template as a Jinja variable.
/// Only identifiers inside a Jinja tag count, so prose or comments that merely mention
/// "thinking" cannot expose a switch whose request flags do nothing.
fn chat_template_supports_reasoning(template: &str) -> bool {
    let bytes = template.as_bytes();
    let mut index = 0;
    while index + 1 < bytes.len() {
        match (bytes[index], bytes[index + 1]) {
            (b'{', b'%') | (b'{', b'{') => {
                let close = if bytes[index + 1] == b'%' { "%}" } else { "}}" };
                let Some(end) = template[index + 2..].find(close) else {
                    break;
                };
                if contains_reasoning_identifier(&template[index + 2..index + 2 + end]) {
                    return true;
                }
                index = index + 2 + end + 2;
            }
            (b'{', b'#') => {
                let Some(end) = template[index + 2..].find("#}") else {
                    break;
                };
                index = index + 2 + end + 2;
            }
            _ => index += 1,
        }
    }
    false
}

fn contains_reasoning_identifier(expression: &str) -> bool {
    expression
        .split(|character: char| !(character.is_ascii_alphanumeric() || character == '_'))
        .any(|token| matches!(token, "enable_thinking" | "thinking" | "reasoning_effort"))
}

fn read_metadata(
    reader: &mut BufReader<File>,
    count: u64,
) -> Result<HashMap<String, Scalar>, GgufError> {
    let mut values = HashMap::new();
    for _ in 0..count {
        let key = read_string(reader)?;
        let value_type = read_u32(reader)?;
        let value = read_scalar(reader, value_type, 0)?;
        let interesting = key.starts_with("general.")
            || key.ends_with(".block_count")
            || key.ends_with(".context_length")
            || key.ends_with(".embedding_length")
            || key.ends_with(".attention.head_count")
            || key.ends_with(".attention.head_count_kv")
            || key.ends_with(".attention.key_length")
            || key.ends_with(".attention.value_length")
            || key.ends_with(".expert_count")
            || key.ends_with(".moe_expert_count")
            || key.ends_with(".expert_used_count")
            || key.ends_with(".expert_feed_forward_length")
            || key.ends_with(".expert_shared_feed_forward_length")
            || key == "tokenizer.chat_template";
        if interesting {
            if let Some(value) = value {
                values.insert(key, value);
            }
        }
    }
    Ok(values)
}

fn read_scalar(
    reader: &mut BufReader<File>,
    value_type: u32,
    depth: u32,
) -> Result<Option<Scalar>, GgufError> {
    Ok(match value_type {
        0 => Some(Scalar::UInt(read_u8(reader)? as u64)),
        1 => Some(Scalar::Int(read_u8(reader)? as i8 as i64)),
        2 => Some(Scalar::UInt(read_u16(reader)? as u64)),
        3 => Some(Scalar::Int(read_u16(reader)? as i16 as i64)),
        4 => Some(Scalar::UInt(read_u32(reader)? as u64)),
        5 => Some(Scalar::Int(read_u32(reader)? as i32 as i64)),
        6 => Some(Scalar::Float(read_u32(reader)? as f32 as f64)),
        7 => Some(Scalar::Bool(read_u8(reader)? != 0)),
        8 => Some(Scalar::Str(read_string(reader)?)),
        9 => {
            if depth >= MAX_ARCHIVE_DEPTH {
                return Err(GgufError::Metadata("array nesting is too deep".into()));
            }
            let element_type = read_u32(reader)?;
            let length = read_u64(reader)?;
            if length > MAX_ARRAY_ITEMS {
                return Err(GgufError::Metadata(format!(
                    "array length {length} exceeds safety limit"
                )));
            }
            if element_type == 8 {
                for _ in 0..length {
                    let _ = read_string(reader)?;
                }
            } else {
                let fixed = fixed_scalar_size(element_type).ok_or_else(|| {
                    GgufError::Metadata(format!("unsupported array element type {element_type}"))
                })?;
                reader.seek(SeekFrom::Current((fixed * length) as i64))?;
            }
            None
        }
        10 => Some(Scalar::UInt(read_u64(reader)?)),
        11 => Some(Scalar::Int(read_u64(reader)? as i64)),
        12 => Some(Scalar::Float(f64::from_bits(read_u64(reader)?))),
        other => {
            return Err(GgufError::Metadata(format!(
                "unsupported metadata value type {other}"
            )))
        }
    })
}

fn fixed_scalar_size(value_type: u32) -> Option<u64> {
    match value_type {
        0 | 1 | 7 => Some(1),
        2 | 3 => Some(2),
        4..=6 => Some(4),
        10..=12 => Some(8),
        _ => None,
    }
}

fn read_u8(reader: &mut BufReader<File>) -> Result<u8, GgufError> {
    let mut buf = [0u8; 1];
    reader.read_exact(&mut buf)?;
    Ok(buf[0])
}

fn read_u16(reader: &mut BufReader<File>) -> Result<u16, GgufError> {
    let mut buf = [0u8; 2];
    reader.read_exact(&mut buf)?;
    Ok(u16::from_le_bytes(buf))
}

fn read_u32(reader: &mut BufReader<File>) -> Result<u32, GgufError> {
    let mut buf = [0u8; 4];
    reader.read_exact(&mut buf)?;
    Ok(u32::from_le_bytes(buf))
}

fn read_u64(reader: &mut BufReader<File>) -> Result<u64, GgufError> {
    let mut buf = [0u8; 8];
    reader.read_exact(&mut buf)?;
    Ok(u64::from_le_bytes(buf))
}

fn read_string(reader: &mut BufReader<File>) -> Result<String, GgufError> {
    let len = read_u64(reader)?;
    if len > MAX_STRING_BYTES {
        return Err(GgufError::Metadata(format!(
            "string length {len} exceeds safety limit"
        )));
    }
    let mut buf = vec![0u8; len as usize];
    reader.read_exact(&mut buf)?;
    String::from_utf8(buf).map_err(|_| GgufError::Metadata("string is not valid UTF-8".into()))
}

fn uint_key(values: &HashMap<String, Scalar>, key: &str) -> Option<u64> {
    match values.get(key) {
        Some(Scalar::UInt(value)) => Some(*value),
        Some(Scalar::Int(value)) if *value >= 0 => Some(*value as u64),
        _ => None,
    }
}

pub fn quantization_from_file_type(file_type: u32) -> Option<String> {
    let value = match file_type {
        0 => "F32",
        1 => "F16",
        2 => "Q4_0",
        3 => "Q4_1",
        7 => "Q8_0",
        8 => "Q5_0",
        9 => "Q5_1",
        10 => "Q2_K",
        11 => "Q3_K_S",
        12 => "Q3_K_M",
        13 => "Q3_K_L",
        14 => "Q4_K_S",
        15 => "Q4_K_M",
        16 => "Q5_K_S",
        17 => "Q5_K_M",
        18 => "Q6_K",
        19 => "IQ2_XXS",
        20 => "IQ2_XS",
        21 => "Q2_K_S",
        22 => "IQ3_XS",
        23 => "IQ3_XXS",
        24 => "IQ1_S",
        25 => "IQ4_NL",
        26 => "IQ3_S",
        27 => "IQ3_M",
        28 => "IQ2_S",
        29 => "IQ2_M",
        30 => "IQ4_XS",
        31 => "IQ1_M",
        32 => "BF16",
        _ => return None,
    };
    Some(value.to_string())
}

/// Filename inference is only a display fallback. It is never used to decide whether a file is valid.
pub fn infer_quantization_from_name(name: &str) -> Option<String> {
    let re = regex::Regex::new(
        r"(?i)(?:^|[^A-Za-z0-9])(IQ[1-4]_[A-Z0-9_]+|Q[2-8]_K_[SML]|Q[2-8]_K|Q[2-8]_[01]|Q8_0|BF16|F16|F32)(?:[^A-Za-z0-9]|$)",
    )
    .ok()?;
    re.captures(name)
        .and_then(|caps| caps.get(1))
        .map(|m| m.as_str().to_ascii_uppercase())
}

pub fn infer_parameter_size_from_name(name: &str) -> Option<String> {
    let re = regex::Regex::new(r"(?i)(?:^|[^A-Za-z0-9])(\d+(?:\.\d+)?)\s*[bB](?:[^A-Za-z0-9]|$)")
        .ok()?;
    if let Some(caps) = re.captures(name) {
        if let Some(value) = caps.get(1) {
            let parsed = value.as_str().parse::<f64>().ok()?;
            if parsed > 0.0 && parsed < 10_000.0 {
                return Some(format!("{}B", trim_decimal(value.as_str())));
            }
        }
    }
    let re_m = regex::Regex::new(r"(?i)(?:^|[^A-Za-z0-9])(\d+(?:\.\d+)?)\s*[mM](?:[^A-Za-z0-9]|$)")
        .ok()?;
    let caps = re_m.captures(name)?;
    let value = caps.get(1)?.as_str();
    let parsed = value.parse::<f64>().ok()?;
    if parsed > 0.0 {
        Some(format!("{}M", trim_decimal(value)))
    } else {
        None
    }
}

pub fn format_parameter_count(count: u64) -> String {
    if count >= 1_000_000_000 {
        format!("{:.1}B", count as f64 / 1_000_000_000.0)
    } else if count >= 1_000_000 {
        format!("{:.0}M", count as f64 / 1_000_000.0)
    } else if count >= 1_000 {
        format!("{:.0}K", count as f64 / 1_000.0)
    } else {
        count.to_string()
    }
}

fn trim_decimal(value: &str) -> String {
    value
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;

    fn write_string(buf: &mut Vec<u8>, value: &str) {
        buf.extend_from_slice(&(value.len() as u64).to_le_bytes());
        buf.extend_from_slice(value.as_bytes());
    }

    fn metadata_str(buf: &mut Vec<u8>, key: &str, value: &str) {
        write_string(buf, key);
        buf.extend_from_slice(&8u32.to_le_bytes());
        write_string(buf, value);
    }

    fn metadata_u32(buf: &mut Vec<u8>, key: &str, value: u32) {
        write_string(buf, key);
        buf.extend_from_slice(&4u32.to_le_bytes());
        buf.extend_from_slice(&value.to_le_bytes());
    }

    fn metadata_u64(buf: &mut Vec<u8>, key: &str, value: u64) {
        write_string(buf, key);
        buf.extend_from_slice(&10u32.to_le_bytes());
        buf.extend_from_slice(&value.to_le_bytes());
    }

    fn sample_gguf() -> Vec<u8> {
        let mut buf = Vec::new();
        buf.extend_from_slice(&GGUF_MAGIC.to_le_bytes());
        buf.extend_from_slice(&3u32.to_le_bytes());
        buf.extend_from_slice(&300u64.to_le_bytes());
        buf.extend_from_slice(&13u64.to_le_bytes());
        metadata_str(&mut buf, "general.architecture", "llama");
        metadata_str(&mut buf, "general.name", "Tiny Test Model");
        metadata_u32(&mut buf, "general.file_type", 15);
        metadata_u64(&mut buf, "general.parameter_count", 7_615_616_000);
        metadata_u32(&mut buf, "llama.block_count", 32);
        metadata_u32(&mut buf, "llama.context_length", 32768);
        metadata_u32(&mut buf, "llama.embedding_length", 4096);
        metadata_u32(&mut buf, "llama.attention.head_count", 32);
        metadata_u32(&mut buf, "llama.attention.head_count_kv", 8);
        metadata_u32(&mut buf, "llama.expert_count", 128);
        metadata_u32(&mut buf, "llama.expert_used_count", 8);
        metadata_u32(&mut buf, "llama.expert_feed_forward_length", 768);
        metadata_u32(&mut buf, "llama.expert_shared_feed_forward_length", 512);
        buf
    }

    #[test]
    fn parses_header_and_metadata() {
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(&sample_gguf()).unwrap();
        let info = parse_gguf(file.path()).unwrap();
        assert_eq!(info.version, 3);
        assert_eq!(info.tensor_count, 300);
        assert_eq!(info.architecture.as_deref(), Some("llama"));
        assert_eq!(info.name.as_deref(), Some("Tiny Test Model"));
        assert_eq!(info.quantization.as_deref(), Some("Q4_K_M"));
        assert_eq!(info.parameter_count, Some(7_615_616_000));
        assert_eq!(info.block_count, Some(32));
        assert_eq!(info.head_count_kv, Some(8));
        assert_eq!(info.expert_count, Some(128));
        assert_eq!(info.expert_used_count, Some(8));
        assert_eq!(info.expert_feed_forward_length, Some(768));
        assert_eq!(info.expert_shared_feed_forward_length, Some(512));
        assert!(info.warnings.is_empty());
    }

    #[test]
    fn detects_reasoning_toggle_in_chat_template() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&GGUF_MAGIC.to_le_bytes());
        buf.extend_from_slice(&3u32.to_le_bytes());
        buf.extend_from_slice(&0u64.to_le_bytes());
        buf.extend_from_slice(&2u64.to_le_bytes());
        metadata_str(&mut buf, "general.architecture", "qwen3moe");
        metadata_str(
            &mut buf,
            "tokenizer.chat_template",
            "{%- if enable_thinking is defined and enable_thinking is false %}...{%- endif %}",
        );
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(&buf).unwrap();
        let info = parse_gguf(file.path()).unwrap();
        assert!(info.supports_reasoning);
    }

    #[test]
    fn only_counts_thinking_identifiers_inside_jinja_tags() {
        assert!(chat_template_supports_reasoning("{% if thinking %}...{% endif %}"));
        assert!(chat_template_supports_reasoning(
            "{%- if reasoning_effort is defined %}..."
        ));
        assert!(!chat_template_supports_reasoning(
            "You are a helpful assistant. Keep thinking concise."
        ));
        assert!(!chat_template_supports_reasoning(
            "{# thinking mode is documented elsewhere #}"
        ));
        assert!(!chat_template_supports_reasoning("{% if is_thinking %}...{% endif %}"));
    }

    #[test]
    fn rejects_non_gguf_file() {
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(b"this is not a gguf model at all").unwrap();
        assert!(matches!(
            parse_gguf(file.path()),
            Err(GgufError::InvalidMagic) | Err(GgufError::TooSmall)
        ));
    }

    #[test]
    fn keeps_header_when_metadata_is_truncated() {
        let mut bytes = sample_gguf();
        bytes.truncate(bytes.len() - 12);
        let mut file = NamedTempFile::new().unwrap();
        file.write_all(&bytes).unwrap();
        let info = parse_gguf(file.path()).unwrap();
        assert_eq!(info.version, 3);
        assert!(!info.warnings.is_empty());
    }

    #[test]
    fn infers_from_filename_as_fallback() {
        assert_eq!(
            infer_quantization_from_name("Qwen3-8B-Q4_K_M.gguf").as_deref(),
            Some("Q4_K_M")
        );
        assert_eq!(
            infer_parameter_size_from_name("Qwen3-8B-Q4_K_M.gguf").as_deref(),
            Some("8B")
        );
        assert_eq!(
            infer_parameter_size_from_name("tinyllama-1.1b-chat").as_deref(),
            Some("1.1B")
        );
    }
}
