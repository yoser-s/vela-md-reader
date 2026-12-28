import Interconn from './interconn.js'
import { versionCode } from '../manifest.json'

const TAG = '__hs__'
const TIMEOUT = 15000

/**
 * 握手层：沿用弦电子书 / 喵喵电子书的 "__hs__" 计数握手协议
 *   - 任一方发送 { tag:'__hs__', count:0, version }
 *   - 收到 count > 0 视为握手成功并回发 count+1（最多到 3）
 *   - 15 秒内没有任何消息则视为断开
 */
export default class Handshake extends Interconn {
  constructor() {
    super()
    this.promise = null
    this.resolveFn = null
    this.timeoutId = null
    this.handshaked = false
    this.handshakeCallback = () => {}
    this.connVersion = 0

    this.addListener(TAG, (payload) => {
      const count = Number(payload.count) || 0
      if (payload.version) this.connVersion = Number(payload.version) || 0
      this.touch()

      if (count > 0) {
        this.handshaked = true
        if (this.promise) {
          if (this.resolveFn) this.resolveFn()
          this.resolveFn = null
        } else if (!this._notified) {
          // 对端主动发起连接
          this._notified = true
          try {
            this.handshakeCallback()
          } catch (e) {}
        }
      }
      if (count < 3) {
        super.send(TAG, { count: count + 1, version: versionCode }).catch((e) => {
          console.log('[握手] 回复失败: ' + (e && e.message ? e.message : e))
        })
      }
    })

    this.addEventListener((e) => {
      if (e !== 'open') {
        this.resolveFn = null
        this.promise = null
        this.handshaked = false
        this._notified = false
        if (this.timeoutId) clearTimeout(this.timeoutId)
      }
    })
  }

  touch() {
    if (this.timeoutId) clearTimeout(this.timeoutId)
    this.timeoutId = setTimeout(() => {
      console.log('[握手] 15 秒无消息，标记为未连接')
      this.promise = null
      this.resolveFn = null
      this.handshaked = false
      this._notified = false
    }, TIMEOUT)
  }

  async send(...args) {
    if (!this.promise) this.promise = this._newPromise()
    try {
      await this.promise
    } catch (e) {
      this.promise = null
      throw e
    }
    return await super.send(...args)
  }

  setHandshakeListener(cb) {
    this.handshakeCallback = cb
  }

  get connected() {
    return this.handshaked
  }

  _newPromise() {
    return new Promise((resolve, reject) => {
      this.timeoutId = setTimeout(() => {
        this.promise = null
        this.resolveFn = null
        this.handshaked = false
        reject(new Error('握手超时'))
      }, TIMEOUT)
      this.resolveFn = () => {
        if (this.timeoutId) clearTimeout(this.timeoutId)
        resolve()
      }
      super.send(TAG, { count: 0, version: versionCode }).catch((e) => {
        if (this.timeoutId) clearTimeout(this.timeoutId)
        this.promise = null
        this.resolveFn = null
        reject(e)
      })
    })
  }
}
