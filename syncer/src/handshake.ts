import Interconn from './interconn'
import { HANDSHAKE_TAG, CLIENT_VERSION, RESPONSE_TIMEOUT } from './protocol'

interface Waiter {
  resolve: () => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/**
 * 握手层：与手表端 src/utils/handshake.js 对应的 "__hs__" 计数握手
 *   - 发送 { count: 0, version }
 *   - 收到 count > 0 表示连接成功
 *   - 连接期间每 5 秒发一次 count: 0 的保活消息
 */
export default class Handshake extends Interconn {
  private connected = false
  private waiters: Waiter[] = []
  private pingTimer: ReturnType<typeof setInterval> | null = null

  constructor() {
    super()
    this.addListener(HANDSHAKE_TAG, (msg: any) => {
      const count = Number(msg.count) || 0
      if (count > 0 && !this.connected) {
        this.markConnected()
      }
      if (count < 3) {
        super.send(HANDSHAKE_TAG, { count: count + 1, version: CLIENT_VERSION }).catch(() => {})
      }
    })
  }

  get isConnected() {
    return this.connected
  }

  private markConnected() {
    this.connected = true
    const ws = this.waiters.splice(0)
    ws.forEach((w) => {
      clearTimeout(w.timer)
      w.resolve()
    })
    if (!this.pingTimer) {
      this.pingTimer = setInterval(() => {
        if (!this.connected) return
        super.send(HANDSHAKE_TAG, { count: 0, version: CLIENT_VERSION }).catch(() => {})
      }, 5000)
    }
  }

  private waitConnected(): Promise<void> {
    if (this.connected) return Promise.resolve()
    return new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const i = this.waiters.indexOf(waiter)
          if (i >= 0) this.waiters.splice(i, 1)
          reject(new Error('握手超时：请确认手表已打开「MD 阅读」并与 AstroBox 保持连接'))
        }, RESPONSE_TIMEOUT)
      }
      this.waiters.push(waiter)
      super.send(HANDSHAKE_TAG, { count: 0, version: CLIENT_VERSION }).catch((e) => {
        clearTimeout(waiter.timer)
        const i = this.waiters.indexOf(waiter)
        if (i >= 0) this.waiters.splice(i, 1)
        reject(e instanceof Error ? e : new Error(String(e)))
      })
    })
  }

  async send(tag: string, payload: Record<string, any>): Promise<void> {
    await this.waitConnected()
    return super.send(tag, payload)
  }
}
