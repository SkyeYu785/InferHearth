use crate::error::{AppError, AppResult};

/// API keys are encrypted at rest with an OS-managed secret:
///
/// - Windows: DPAPI, bound to the current user.
/// - macOS: AES-256-GCM with a random key stored in the login Keychain.
///
/// Plaintext is only exposed through the explicit copy command or when handing the
/// key to llama-server through the short-lived key file.
#[cfg(windows)]
pub fn protect_secret(secret: &str) -> AppResult<Vec<u8>> {
    use std::ptr;
    use windows_sys::Win32::Foundation::{LocalFree, HLOCAL};
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let bytes = secret.as_bytes();
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            ptr::null(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(AppError::new(
            "secret_encrypt_failed",
            format!(
                "Windows DPAPI could not encrypt the API key: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    let encrypted =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as HLOCAL);
    }
    Ok(encrypted)
}

#[cfg(windows)]
pub fn unprotect_secret(blob: &[u8]) -> AppResult<String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::{LocalFree, HLOCAL};
    use windows_sys::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let input = CRYPT_INTEGER_BLOB {
        cbData: blob.len() as u32,
        pbData: blob.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            ptr::null_mut(),
            ptr::null(),
            ptr::null(),
            ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(AppError::new(
            "secret_decrypt_failed",
            format!(
                "Windows DPAPI could not decrypt the saved API key: {}",
                std::io::Error::last_os_error()
            ),
        ));
    }
    let decrypted =
        unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
    unsafe {
        LocalFree(output.pbData as HLOCAL);
    }
    String::from_utf8(decrypted).map_err(|_| {
        AppError::new(
            "secret_decrypt_failed",
            "The decrypted API key was not valid UTF-8.",
        )
    })
}

#[cfg(target_os = "macos")]
const KEYCHAIN_SERVICE: &str = "io.inferhearth.desktop";
#[cfg(target_os = "macos")]
const KEYCHAIN_ACCOUNT: &str = "api-key-encryption-v1";
#[cfg(target_os = "macos")]
const ENCRYPTION_MAGIC: &[u8; 4] = b"IHK1";
#[cfg(target_os = "macos")]
const NONCE_LEN: usize = 12;

#[cfg(target_os = "macos")]
pub fn protect_secret(secret: &str) -> AppResult<Vec<u8>> {
    let key = load_or_create_master_key()?;
    encrypt_with_key(&key, secret.as_bytes())
}

#[cfg(target_os = "macos")]
pub fn unprotect_secret(blob: &[u8]) -> AppResult<String> {
    let key = load_or_create_master_key()?;
    let plaintext = decrypt_with_key(&key, blob)?;
    String::from_utf8(plaintext).map_err(|_| {
        AppError::new(
            "secret_decrypt_failed",
            "The decrypted API key was not valid UTF-8.",
        )
    })
}

#[cfg(target_os = "macos")]
fn load_or_create_master_key() -> AppResult<[u8; 32]> {
    if let Some(hex) = read_keychain_secret()? {
        return decode_key(&hex);
    }
    use rand::rngs::SysRng;
    use rand::TryRng;
    let mut key = [0u8; 32];
    SysRng.try_fill_bytes(&mut key).map_err(|err| {
        AppError::new(
            "secret_encrypt_failed",
            format!("Unable to generate an API key encryption key: {err}"),
        )
    })?;
    write_keychain_secret(&encode_hex(&key))?;
    Ok(key)
}

#[cfg(target_os = "macos")]
fn read_keychain_secret() -> AppResult<Option<String>> {
    let output = std::process::Command::new("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            KEYCHAIN_ACCOUNT,
            "-w",
        ])
        .output()
        .map_err(|err| {
            AppError::new(
                "secret_keychain_failed",
                format!("Unable to query the macOS Keychain: {err}"),
            )
        })?;
    if output.status.success() {
        let value = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return if value.is_empty() {
            Ok(None)
        } else {
            Ok(Some(value))
        };
    }
    // `security` exits with 44 when the item does not exist yet.
    if output.status.code() == Some(44) {
        return Ok(None);
    }
    Err(AppError::new(
        "secret_keychain_failed",
        format!(
            "The macOS Keychain could not be read: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ),
    ))
}

#[cfg(target_os = "macos")]
fn write_keychain_secret(hex_key: &str) -> AppResult<()> {
    let output = std::process::Command::new("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            KEYCHAIN_SERVICE,
            "-a",
            KEYCHAIN_ACCOUNT,
            "-l",
            "InferHearth API key encryption",
            "-w",
            hex_key,
        ])
        .output()
        .map_err(|err| {
            AppError::new(
                "secret_keychain_failed",
                format!("Unable to write to the macOS Keychain: {err}"),
            )
        })?;
    if !output.status.success() {
        return Err(AppError::new(
            "secret_keychain_failed",
            format!(
                "The macOS Keychain could not be updated: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ),
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn decode_key(hex: &str) -> AppResult<[u8; 32]> {
    let bytes = decode_hex(hex).ok_or_else(|| {
        AppError::new(
            "secret_keychain_failed",
            "The API key encryption key stored in the Keychain is corrupt.",
        )
    })?;
    bytes.try_into().map_err(|_| {
        AppError::new(
            "secret_keychain_failed",
            "The API key encryption key stored in the Keychain has an invalid length.",
        )
    })
}

#[cfg(target_os = "macos")]
fn encrypt_with_key(key: &[u8; 32], plaintext: &[u8]) -> AppResult<Vec<u8>> {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};
    use rand::rngs::SysRng;
    use rand::TryRng;

    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| AppError::new("secret_encrypt_failed", "Unable to initialise AES-256-GCM."))?;
    let mut nonce = [0u8; NONCE_LEN];
    SysRng.try_fill_bytes(&mut nonce).map_err(|err| {
        AppError::new(
            "secret_encrypt_failed",
            format!("Unable to generate an API key encryption nonce: {err}"),
        )
    })?;
    let ciphertext = cipher
        .encrypt(&Nonce::from(nonce), plaintext)
        .map_err(|_| {
            AppError::new(
                "secret_encrypt_failed",
                "The macOS keychain-backed cipher could not encrypt the API key.",
            )
        })?;
    let mut blob = Vec::with_capacity(ENCRYPTION_MAGIC.len() + NONCE_LEN + ciphertext.len());
    blob.extend_from_slice(ENCRYPTION_MAGIC);
    blob.extend_from_slice(&nonce);
    blob.extend_from_slice(&ciphertext);
    Ok(blob)
}

#[cfg(target_os = "macos")]
fn decrypt_with_key(key: &[u8; 32], blob: &[u8]) -> AppResult<Vec<u8>> {
    use aes_gcm::aead::{Aead, KeyInit};
    use aes_gcm::{Aes256Gcm, Nonce};

    if blob.len() <= ENCRYPTION_MAGIC.len() + NONCE_LEN || !blob.starts_with(ENCRYPTION_MAGIC) {
        return Err(AppError::new(
            "secret_decrypt_failed",
            "The saved API key is not in the macOS encryption format.",
        ));
    }
    let nonce = &blob[ENCRYPTION_MAGIC.len()..ENCRYPTION_MAGIC.len() + NONCE_LEN];
    let nonce = Nonce::try_from(nonce).map_err(|_| {
        AppError::new(
            "secret_decrypt_failed",
            "The saved API key is not in the macOS encryption format.",
        )
    })?;
    let ciphertext = &blob[ENCRYPTION_MAGIC.len() + NONCE_LEN..];
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| AppError::new("secret_decrypt_failed", "Unable to initialise AES-256-GCM."))?;
    cipher
        .decrypt(&nonce, ciphertext)
        .map_err(|_| {
            AppError::new(
                "secret_decrypt_failed",
                "The macOS Keychain key could not decrypt the saved API key. The Keychain item may have been removed or replaced.",
            )
        })
}

#[cfg(target_os = "macos")]
fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

#[cfg(target_os = "macos")]
fn decode_hex(value: &str) -> Option<Vec<u8>> {
    let value = value.trim();
    if value.len() % 2 != 0 {
        return None;
    }
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|pair| {
            let high = (pair[0] as char).to_digit(16)?;
            let low = (pair[1] as char).to_digit(16)?;
            Some((high * 16 + low) as u8)
        })
        .collect()
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn protect_secret(_secret: &str) -> AppResult<Vec<u8>> {
    Err(AppError::new(
        "unsupported_platform",
        "InferHearth supports Windows and macOS (Apple Silicon).",
    ))
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn unprotect_secret(_blob: &[u8]) -> AppResult<String> {
    Err(AppError::new(
        "unsupported_platform",
        "InferHearth supports Windows and macOS (Apple Silicon).",
    ))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip() {
        let secret = "sk-inferhearth-test-123";
        let encrypted = protect_secret(secret).expect("protect");
        assert!(!encrypted.is_empty());
        assert_ne!(encrypted, secret.as_bytes());
        let decrypted = unprotect_secret(&encrypted).expect("unprotect");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn dpapi_uses_randomized_ciphertext() {
        let first = protect_secret("same-secret").expect("protect");
        let second = protect_secret("same-secret").expect("protect");
        assert_ne!(first, second);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod macos_tests {
    use super::*;

    fn test_key() -> [u8; 32] {
        [7u8; 32]
    }

    #[test]
    fn aes_gcm_round_trip() {
        let secret = "sk-inferhearth-test-123";
        let encrypted = encrypt_with_key(&test_key(), secret.as_bytes()).expect("encrypt");
        assert!(encrypted.starts_with(ENCRYPTION_MAGIC));
        assert_ne!(encrypted.as_slice(), secret.as_bytes());
        let decrypted = decrypt_with_key(&test_key(), &encrypted).expect("decrypt");
        assert_eq!(String::from_utf8(decrypted).unwrap(), secret);
    }

    #[test]
    fn aes_gcm_uses_randomized_ciphertext() {
        let key = test_key();
        let first = encrypt_with_key(&key, b"same-secret").expect("encrypt");
        let second = encrypt_with_key(&key, b"same-secret").expect("encrypt");
        assert_ne!(first, second);
    }

    #[test]
    fn aes_gcm_rejects_wrong_key_and_foreign_blob() {
        let encrypted = encrypt_with_key(&test_key(), b"secret").expect("encrypt");
        assert!(decrypt_with_key(&[9u8; 32], &encrypted).is_err());
        assert!(decrypt_with_key(&test_key(), b"DPAPI-like blob").is_err());
    }

    #[test]
    #[ignore = "touches the login Keychain"]
    fn keychain_round_trip() {
        let secret = "sk-inferhearth-keychain-test";
        let encrypted = protect_secret(secret).expect("protect with Keychain key");
        assert!(encrypted.starts_with(ENCRYPTION_MAGIC));
        let decrypted = unprotect_secret(&encrypted).expect("unprotect with Keychain key");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn hex_round_trip() {
        let key = test_key();
        assert_eq!(decode_hex(&encode_hex(&key)).unwrap(), key);
        assert!(decode_hex("abc").is_none());
        assert!(decode_hex("zz").is_none());
    }
}
