import interconnect from '@system.interconnect'

/**
 * 手表端 interconnect 通信封装
 * 消息格式约定：{ tag, ...payload }
 * 参考：弦电子书 / 喵喵电子书（BandBBS-Vela-Dev/com.bandbbs.ebook）的 transport 设计
 */
export default class Interconn {
  constructor() {
    this.callbacks = {}
    this.eventListeners = []
    this.conn = interconnect.instance()

    this.conn.onmessage = ({ data }) => {
      let msg = null
      try {
        msg = typeof data === 'string' ? JSON.parse(data) : data
      } catch (e) {
        console.log('[interconn] 消息解析失败: ' + data)
        return
      }
      if (!msg || !msg.tag) return
      const tag = msg.tag
      const payload = {}
      for (const k in msg) {
        if (k !== 'tag') payload[k] = msg[k]
      }
      const cb = this.callbacks[tag]
      if (!cb) {
        console.log('[interconn] 未注册的消息 tag=' + tag)
        return
      }
      try {
        cb(payload)
      } catch (e) {
        console.log('[interconn] 处理 tag=' + tag + ' 异常: ' + (e && e.message ? e.message : e))
      }
    }
    this.conn.onclose = () => this.emitEvent('close')
    this.conn.onerror = () => this.emitEvent('error')
    this.conn.onopen = () => this.emitEvent('open')
  }

  emitEvent(event) {
    console.log('[interconn] 连接事件: ' + event)
    for (let i = 0; i < this.eventListeners.length; i++) {
      try {
        this.eventListeners[i](event)
      } catch (e) {}
    }
  }

  addListener(tag, callback) {
    this.callbacks[tag] = callback
  }

  removeListener(tag) {
    delete this.callbacks[tag]
  }

  addEventListener(callback) {
    return this.eventListeners.push(callback) - 1
  }

  removeEventListener(index) {
    this.eventListeners.splice(index, 1)
  }

  send(tag, payload) {
    const data = typeof payload === 'object' && payload !== null
      ? Object.assign({}, payload, { tag: tag })
      : { msg: payload, tag: tag }
    return new Promise((resolve, reject) => {
      try {
        this.conn.send({ data: data, success: resolve, fail: reject })
      } catch (e) {
        reject(e)
      }
    })
  }

  /** 注册一个通信模块（带 static name / __interconnModule__） */
  register(mod) {
    if (typeof mod !== 'function' || !mod.__interconnModule__) {
      throw new Error('module must be an interconnModule')
    }
    return new mod({
      send: (payload) => this.send(mod.name, payload),
      addListener: (cb) => this.addListener(mod.name, cb),
      removeListener: () => this.removeListener(mod.name),
      setEventListener: (listener) => this.addEventListener(listener)
    })
  }
}
