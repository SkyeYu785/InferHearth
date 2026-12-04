import { currentLanguage } from "./index";

// Chinese translations for backend `AppError` codes.
//
// Backend errors are emitted as stable machine-readable codes plus an English
// message. English falls back to the original backend message, so only the
// Chinese copy is kept here. Codes whose message is dynamic (for example
// wrapped OS or llama.cpp output) are intentionally omitted so the more
// useful backend detail is still shown.
const zh: Record<string, string> = {
  api_key_disabled: "该运行实例已关闭 API Key 认证。",
  api_key_missing: "已启用 API Key 认证，但没有保存的 API Key。请编辑推理服务并设置一个。",
  chat_in_progress: "该运行实例正在生成回复，请先停止后再发送新消息。",
  cuda_unavailable:
    "已选择 CUDA，但未检测到可用的 NVIDIA GPU 或驱动。请将该推理服务切换为 CPU 运行时。",
  data_dir_unavailable: "无法确定应用数据目录。",
  deployment_active: "运行实例仍在运行，请先停止再执行此操作。",
  deployment_already_active: "该运行实例正在启动或运行中。",
  deployment_not_found: "推理服务不存在。",
  embedding_response_empty: "llama-server 未返回向量数据。",
  invalid_batch: "批处理大小必须介于 1 和 65,536 之间。",
  invalid_chat: "聊天消息无效：至少需要一条消息，且单条不能超过 4 MiB。",
  invalid_close_behavior: "关闭行为必须为询问、最小化到托盘或退出。",
  invalid_context: "上下文长度必须介于 256 和 1,048,576 之间。",
  invalid_embedding_input: "待嵌入文本不能为空，且不能超过 64 KiB。",
  invalid_gpu_layers: "GPU 层数必须为 -1（自动）或 0–512；CPU 运行时必须为 0。",
  invalid_gpu_policy: "GPU 层数策略必须为自动或手动。",
  invalid_host: "监听地址必须是 IP 地址或 localhost。",
  invalid_language: "界面语言必须为跟随系统、English 或简体中文。",
  invalid_max_tokens: "最大 Token 数必须介于 1 和 32,768 之间。",
  invalid_model_directory:
    "模型目录无效：不能为空，必须是可写目录，且不能位于应用安装目录或 Program Files 内。",
  invalid_name: "推理服务名称不能为空，且不能超过 80 个字符。",
  invalid_port: "端口必须介于 1024 和 65535 之间。",
  invalid_rerank_input: "Rerank 输入无效：查询不能为空，最多 100 篇文档，每篇不超过 16 KiB。",
  invalid_temperature: "Temperature 必须介于 0 和 2 之间。",
  invalid_theme: "主题必须为深色或浅色。",
  invalid_threads: "CPU 线程数必须为 0（自动）或 1–256。",
  invalid_top_p: "top_p 必须介于 0 和 1 之间。",
  metal_unavailable:
    "已选择 Metal，但未检测到支持 Metal 的 Apple Silicon GPU。请将该推理服务切换为 CPU 运行时。",
  model_delete_failed: "部分模型文件无法删除，可能正被运行中的实例占用。",
  model_file_missing: "磁盘上的模型文件已不存在。",
  model_import_incomplete_shards: "所选模型为多分片模型，但存在缺失或不一致的分片文件。",
  model_import_invalid: "所选文件无法识别为有效的 GGUF 模型。",
  model_import_invalid_gguf: "所选文件缺少有效的 GGUF 文件头。",
  model_import_invalid_type: "只能导入 .gguf 文件。",
  model_import_not_detected: "文件已复制，但扫描器未能将其识别为模型。",
  model_in_use: "该模型正被推理服务使用，请先删除对应的推理服务。",
  model_incomplete: "模型分片文件缺失或不完整，无法启动运行实例。",
  model_invalid: "该文件缺少有效的 GGUF 文件头，无法启动运行实例。",
  model_not_found: "模型不存在。",
  rerank_request_failed: "没有可用的 Rerank 接口响应。",
  runtime_unsupported: "当前平台不支持所选运行时，请改用该平台支持的运行时（如 CPU）。",
  secret_decrypt_failed: "无法解密已保存的 API Key，请重新设置。",
  secret_encrypt_failed: "无法加密 API Key。",
  secret_keychain_failed: "系统密钥链中的 API Key 加密密钥无效。",
  service_type_mismatch:
    "该推理服务不是 Chat 类型，请使用 API 测试面板测试 Embedding 或 Rerank 接口。",
  unsupported_platform: "炉边仅支持 Windows 和 macOS（Apple Silicon）。",
};

export function translateErrorCode(code: string): string | undefined {
  if (currentLanguage() !== "zh") return undefined;
  return zh[code];
}
