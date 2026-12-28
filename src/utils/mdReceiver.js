import file from '@system.file'
import runAsyncFunc from './runAsyncFunc'

export const BOOK_DIR = 'internal://files/books/'
/** 单个文档最大块数：64 块 × 3072 字符 ≈ 19.6 万字符（约 500KB UTF-8） */
const MAX_CHUNKS = 64

/** 清理同步器发来的文件名，避免路径穿越和非法字符 */
export function sanitizeName(raw) {
  let name = String(raw == null ? '' : raw).replace(/\\/g, '/')
  const slash = name.lastIndexOf('/')
  if (slash >= 0) name = name.slice(slash + 1)
  name = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim()
  if (!name) name = '未命名.md'
  if (!/\.(md|markdown)$/i.test(name)) name += '.md'
  if (name.length > 64) {
    const dot = name.lastIndexOf('.')
    const ext = dot >= 0 ? name.slice(dot) : '.md'
    name = name.slice(0, 64 - ext.length) + ext
  }
  return name
}

/**
 * 手表端文档接收模块（interconnect tag: "file"）
 *
 * 协议（参考弦电子书 / 喵喵电子书的块传输模型，简化为纯文本块）：
 *   同步器 → 手表
 *     { stat: 'begin', name, total, chars }   开始传输
 *     { stat: 'chunk', index, text }          第 index 块文本（从 0 递增）
 *     { stat: 'cancel' }                      取消
 *     { stat: 'list' }                        查询手表上已同步的文档
 *   手表 → 同步器
 *     { type: 'ready', name }                 可以开始发块
 *     { type: 'next', index }                 已收下 index 之前的块，请发 index
 *     { type: 'done', name, chars }           全部接收并写入成功
 *     { type: 'error', message, index? }      出错
 *     { type: 'cancelled' }                   已取消
 *     { type: 'list', files: [{name,size,mtime}] }
 */
export default class MdReceiver {
  static __interconnModule__ = true
  static name = 'file'

  constructor({ send, addListener, setEventListener }) {
    this.sendMsg = send
    this.session = null
    this.callback = () => {}

    addListener((data) => {
      this.onMessage(data).catch((e) => {
        console.log('[接收] 处理消息异常: ' + (e && e.message ? e.message : e))
      })
    })

    setEventListener((event) => {
      if (event === 'open') return
      if (!this.session) return
      console.log('[接收] 连接断开(' + event + ')，放弃未完成的传输: ' + this.session.name)
      const name = this.session.name
      this.session = null
      this.emit({ msg: 'error', filename: name, message: '连接已断开' })
    })
  }

  setCallback(cb) {
    this.callback = cb
  }

  emit(data) {
    try {
      this.callback(data)
    } catch (e) {
      console.log('[接收] 回调异常: ' + (e && e.message ? e.message : e))
    }
  }

  async onMessage(data) {
    const stat = data && data.stat
    switch (stat) {
      case 'begin':
        return this.onBegin(data)
      case 'chunk':
        return this.onChunk(data)
      case 'cancel':
        return this.onCancel()
      case 'list':
        return this.onList()
      default:
        console.log('[接收] 未知指令: ' + stat)
        await this.sendMsg({ type: 'error', message: 'unknown stat: ' + stat })
    }
  }

  async onBegin(data) {
    const name = sanitizeName(data.name)
    const total = parseInt(data.total, 10) || 0
    if (total < 1 || total > MAX_CHUNKS) {
      console.log('[接收] 拒绝传输 ' + name + '：块数无效 total=' + total)
      await this.sendMsg({ type: 'error', message: '文档过大或分块数量无效（最多 ' + MAX_CHUNKS + ' 块）' })
      this.emit({ msg: 'error', filename: name, message: '文档过大或分块数量无效' })
      return
    }
    this.session = {
      name: name,
      total: total,
      parts: [],
      next: 0,
      chars: 0
    }
    console.log('[接收] 开始接收 ' + name + '，共 ' + total + ' 块')
    await this.sendMsg({ type: 'ready', name: name })
    this.emit({ msg: 'start', filename: name, total: total })
  }

  async onChunk(data) {
    const s = this.session
    if (!s) {
      await this.sendMsg({ type: 'error', message: '没有进行中的传输' })
      return
    }
    const index = parseInt(data.index, 10)
    const text = typeof data.text === 'string' ? data.text : ''
    if (index !== s.next) {
      console.log('[接收] 块序号不匹配：期望 ' + s.next + '，收到 ' + index)
      await this.sendMsg({ type: 'error', message: '块序号不匹配', index: s.next })
      this.emit({ msg: 'error', filename: s.name, message: '块序号不匹配' })
      this.session = null
      return
    }

    s.parts.push(text)
    s.chars += text.length
    s.next++

    // 每 10 块主动触发一次垃圾回收，避免手表内存吃紧（参考弦电子书）
    if (s.next % 10 === 0 && typeof global !== 'undefined' && typeof global.runGC === 'function') {
      try {
        global.runGC()
      } catch (e) {}
    }

    if (s.next < s.total) {
      this.emit({ msg: 'next', filename: s.name, progress: s.next / s.total })
      await this.sendMsg({ type: 'next', index: s.next })
      return
    }

    // 最后一块：合并写入文件
    const content = s.parts.join('')
    this.session = null
    console.log('[接收] 全部块已收齐，正在写入 ' + s.name + '（' + content.length + ' 字符）')
    try {
      await runAsyncFunc(file.writeText, { uri: BOOK_DIR + s.name, text: content })
      console.log('[接收] 保存成功: ' + s.name)
      await this.sendMsg({ type: 'done', name: s.name, chars: content.length })
      this.emit({ msg: 'success', filename: s.name, chars: content.length })
    } catch (e) {
      const code = e && e.code !== undefined ? e.code : 'unknown'
      console.log('[接收] 写入失败 ' + s.name + ' code=' + code)
      await this.sendMsg({ type: 'error', message: '手表写入文件失败（' + code + '）' })
      this.emit({ msg: 'error', filename: s.name, message: '写入文件失败（' + code + '）' })
    }
  }

  async onCancel() {
    const s = this.session
    this.session = null
    console.log('[接收] 同步器取消传输' + (s ? ': ' + s.name : ''))
    await this.sendMsg({ type: 'cancelled' })
    this.emit({ msg: 'cancel', filename: s ? s.name : '' })
  }

  async onList() {
    let files = []
    try {
      const res = await runAsyncFunc(file.list, { uri: BOOK_DIR })
      const list = (res && res.fileList) || []
      for (let i = 0; i < list.length; i++) {
        const f = list[i]
        const name = String((f && f.uri) || '').split('/').pop()
        if (!/\.(md|markdown)$/i.test(name)) continue
        files.push({ name: name, size: f.length || 0, mtime: f.lastModifiedTime || 0 })
      }
    } catch (e) {
      console.log('[接收] 列出文档失败: ' + (e && e.message ? e.message : e))
    }
    await this.sendMsg({ type: 'list', files: files })
  }
}
