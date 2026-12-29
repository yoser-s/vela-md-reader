/** 手表端「MD 阅读」的包名，必须与 src/manifest.json 的 package 一致 */
export const APP_PACKAGE = 'io.github.yoser_s.md_reader'

/** 握手消息的 tag（沿用弦电子书 / 喵喵电子书的 __hs__ 协议） */
export const HANDSHAKE_TAG = '__hs__'

/** 文件传输模块的 tag */
export const FILE_TAG = 'file'

/** 每个文本块的字符数（UTF-8 下约 3~9KB，远小于已验证的 20KB 消息上限） */
export const CHUNK_CHARS = 3072

/** 手表端允许的最大块数（与 src/utils/mdReceiver.js 保持一致） */
export const MAX_CHUNKS = 64

export const MAX_CHARS = CHUNK_CHARS * MAX_CHUNKS

/** 握手 / 每块响应的等待超时（毫秒） */
export const RESPONSE_TIMEOUT = 15000

/** 本插件协议版本号，随握手消息发给手表，仅用于日志排查 */
export const CLIENT_VERSION = 1
