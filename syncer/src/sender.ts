import Handshake from './handshake'
import { FILE_TAG, CHUNK_CHARS, MAX_CHUNKS, RESPONSE_TIMEOUT } from './protocol'

export interface SendEvents {
  onProgress: (progress: number, status: string) => void
  onSuccess: (name: string, chars: number) => void
  onError: (message: string) => void
}

interface Pending {
  resolve: (msg: any) => void
  timer: ReturnType<typeof setTimeout>
}

const CANCELLED = '__cancelled__'

/**
 * Markdown 文档发送器（对应手表端 src/utils/mdReceiver.js）
 * 流程：begin → ready → chunk(i) → next(i+1) … → done
 */
export default class Sender {
  private conn: Handshake
  private pending: Pending | null = null
  private busy = false
  private cancelled = false

  constructor(conn: Handshake) {
    this.conn = conn
    conn.addListener(FILE_TAG, (msg: any) => {
      const p = this.pending
      if (!p) return
      const type = msg && msg.type
      if (type === 'ready' || type === 'next' || type === 'done' || type === 'error' || type === 'cancelled') {
        clearTimeout(p.timer)
        this.pending = null
        p.resolve(msg)
      }
    })
  }

  get sending() {
    return this.busy
  }

  async send(name: string, rawText: string, events: SendEvents): Promise<void> {
    if (this.busy) {
      events.onError('已有任务正在发送')
      return
    }
    const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    if (!text.trim()) {
      events.onError('文档内容为空')
      return
    }
    const total = Math.ceil(text.length / CHUNK_CHARS)
    if (total > MAX_CHUNKS) {
      events.onError('文档过大（' + text.length + ' 字符），请拆分后发送（单篇上限约 19 万字符）')
      return
    }

    this.busy = true
    this.cancelled = false
    try {
      const ready = await this.request({ stat: 'begin', name, total, chars: text.length })
      this.checkResponse(ready)
      if (ready.type !== 'ready') throw new Error('手表响应异常：' + ready.type)

      for (let i = 0; i < total; i++) {
        if (this.cancelled) throw new Error(CANCELLED)
        const chunk = text.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS)
        const res = await this.request({ stat: 'chunk', index: i, text: chunk })
        this.checkResponse(res)
        if (res.type === 'done') {
          events.onProgress(1, '发送完成')
          events.onSuccess(name, Number(res.chars) || text.length)
          return
        }
        if (res.type !== 'next') throw new Error('手表响应异常：' + res.type)
        if (typeof res.index === 'number' && res.index !== i + 1) {
          throw new Error('手表确认的块序号异常：' + res.index)
        }
        events.onProgress((i + 1) / total, '正在发送 ' + (i + 1) + ' / ' + total + ' 块')
      }
      throw new Error('传输提前结束：未收到手表的完成确认')
    } catch (e: any) {
      const msg = e && e.message ? e.message : String(e)
      if (msg === CANCELLED || this.cancelled) {
        events.onError('已取消发送')
      } else {
        events.onError(msg)
      }
    } finally {
      this.busy = false
      this.cancelled = false
      if (this.pending) {
        clearTimeout(this.pending.timer)
        this.pending = null
      }
    }
  }

  cancel() {
    if (!this.busy) return
    this.cancelled = true
    this.conn.send(FILE_TAG, { stat: 'cancel' }).catch(() => {})
  }

  private checkResponse(msg: any) {
    if (msg.type === 'cancelled') throw new Error(CANCELLED)
    if (msg.type === 'error') throw new Error(msg.message || '手表端处理失败')
  }

  /** 先登记等待，再发送请求，避免手表响应过快导致消息丢失 */
  private request(payload: Record<string, any>): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        reject(new Error('等待手表响应超时'))
      }, RESPONSE_TIMEOUT)
      this.pending = { resolve, timer }
      this.conn.send(FILE_TAG, payload).catch((e) => {
        clearTimeout(timer)
        if (this.pending && this.pending.timer === timer) this.pending = null
        reject(e instanceof Error ? e : new Error(String(e)))
      })
    })
  }
}
