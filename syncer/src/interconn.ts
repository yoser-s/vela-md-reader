import AstroBox from 'astrobox-plugin-sdk'
import { APP_PACKAGE } from './protocol'

/**
 * 同步器侧 interconnect 封装
 * 消息统一为 JSON 字符串：{ tag, ...payload }
 * 参考弦电子书 AstroBox 插件端（leset0ng/com.bandbbs.ebook-AstroBox）的通信方式
 */
export default class Interconn {
  private listeners: Map<string, (payload: any) => void> = new Map()

  constructor() {
    AstroBox.event.addEventListener<string>(`onQAICMessage_${APP_PACKAGE}`, (data) => {
      let msg: any
      try {
        msg = typeof data === 'string' ? JSON.parse(data) : data
      } catch (e) {
        console.log('[MD同步器] 消息解析失败: ' + data)
        return
      }
      if (!msg || !msg.tag) return
      const cb = this.listeners.get(msg.tag)
      if (!cb) return
      try {
        cb(msg)
      } catch (e) {
        console.log('[MD同步器] 处理消息异常 tag=' + msg.tag + ': ' + e)
      }
    })
  }

  addListener(tag: string, callback: (payload: any) => void) {
    this.listeners.set(tag, callback)
  }

  removeListener(tag: string) {
    this.listeners.delete(tag)
  }

  send(tag: string, payload: Record<string, any>): Promise<void> {
    return AstroBox.interconnect.sendQAICMessage(APP_PACKAGE, JSON.stringify({ ...payload, tag }))
  }
}
