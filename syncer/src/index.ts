import AstroBox, { type PluginUINode } from 'astrobox-plugin-sdk'
import Handshake from './handshake'
import Sender from './sender'
import { APP_PACKAGE, MAX_CHARS } from './protocol'

interface PickedDoc {
  name: string
  text: string
  size: number
}

let conn: Handshake | null = null
let sender: Sender | null = null
let picked: PickedDoc | null = null
let busy = false

const callbacks = {
  pick: '',
  send: '',
  cancel: ''
}

const ui: PluginUINode[] = [
  {
    node_id: 'pickFile',
    visibility: true,
    disabled: false,
    content: { type: 'Button', value: { primary: true, text: '选择 .md 文件', callback_fun_id: '' } }
  },
  {
    node_id: 'sendFile',
    visibility: true,
    disabled: true,
    content: { type: 'Button', value: { primary: true, text: '发送到手表', callback_fun_id: '' } }
  },
  {
    node_id: 'status',
    visibility: true,
    disabled: false,
    content: { type: 'Text', value: '未选择文件' }
  },
  {
    node_id: 'tip',
    visibility: true,
    disabled: false,
    content: {
      type: 'Text',
      value:
        '使用步骤：\n1. 用 AstroBox 连接手表，并确认手表已安装「MD 阅读」（' +
        APP_PACKAGE +
        '）\n2. 点击「选择 .md 文件」挑选 Markdown 文档\n3. 点击「发送到手表」，手表会自动打开同步页并显示进度\n\n' +
        '注意：单篇上限约 19 万字符；同名文档会覆盖手表里的旧版本。'
    }
  }
]

function refreshUi() {
  const pickBtn = ui[0]
  const sendBtn = ui[1]
  pickBtn.disabled = busy
  if (busy) {
    sendBtn.disabled = false
    if (sendBtn.content.type === 'Button') {
      sendBtn.content.value.text = '取消发送'
      sendBtn.content.value.callback_fun_id = callbacks.cancel
    }
  } else {
    sendBtn.disabled = !picked
    if (sendBtn.content.type === 'Button') {
      sendBtn.content.value.text = '发送到手表'
      sendBtn.content.value.callback_fun_id = callbacks.send
    }
  }
  AstroBox.ui.updatePluginSettingsUI(JSON.parse(JSON.stringify(ui)))
}

function setStatus(text: string) {
  console.log('[MD同步器] ' + text.replace(/\n/g, ' | '))
  ui[2].content = { type: 'Text', value: text }
  refreshUi()
}

function errMsg(e: any): string {
  return e && e.message ? e.message : String(e)
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function fileNameOf(path: string): string {
  const normalized = String(path || '').replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function formatBytes(size: number): string {
  if (!size || size < 1024) return (size || 0) + ' B'
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
  return (size / 1024 / 1024).toFixed(2) + ' MB'
}

async function onPick() {
  if (busy) return
  try {
    const file = await AstroBox.filesystem.pickFile({ decode_text: true })
    const path = String((file && file.path) || '')
    const name = fileNameOf(path)
    if (!/\.(md|markdown)$/i.test(name)) {
      setStatus('请选择 .md 或 .markdown 文件（当前选择：' + (name || '未知') + '）')
      return
    }
    const size = Number(file && file.size) || 0
    if (size > 800 * 1024) {
      setStatus('文件太大（' + formatBytes(size) + '），请控制在 500 KB 以内')
      return
    }
    const textLen = Number(file && file.text_len) || 0
    const content = await AstroBox.filesystem.readFile(path, {
      offset: 0,
      len: textLen > 0 ? textLen : size,
      decode_text: true
    })
    const text = typeof content === 'string' ? content : ''
    if (!text.trim()) {
      setStatus('文件内容为空：' + name)
      return
    }
    if (text.length > MAX_CHARS) {
      setStatus('文档过长（' + text.length + ' 字符），单篇上限约 ' + MAX_CHARS + ' 字符，请拆分后再发送')
      return
    }
    picked = { name, text, size }
    setStatus('已选择：' + name + '\n' + formatBytes(size) + ' · ' + text.length + ' 字符\n点击「发送到手表」开始同步')
  } catch (e: any) {
    setStatus('读取文件失败：' + errMsg(e))
  }
}

async function onSend() {
  if (busy || !picked || !sender) return
  const current = picked
  busy = true
  refreshUi()
  setStatus('准备发送：' + current.name)
  try {
    const appList = await AstroBox.thirdpartyapp.getThirdPartyAppList()
    const app = appList.find((a) => a.package_name === APP_PACKAGE)
    if (!app) {
      setStatus('未在手表上找到「MD 阅读」（' + APP_PACKAGE + '）。请先安装 rpk，并确认 AstroBox 已连接手表。')
      return
    }
    setStatus('正在打开手表端「MD 阅读」…')
    await AstroBox.thirdpartyapp.launchQA(app, '/pages/push')
    await sleep(1200)
    setStatus('正在与手表握手…')
    await sender.send(current.name, current.text, {
      onProgress: (_p, s) => {
        setStatus(s)
      },
      onSuccess: (name, chars) => {
        setStatus('发送成功：' + name + '\n' + chars + ' 字符已保存到手表书架，可在手表上直接阅读')
      },
      onError: (msg) => {
        setStatus('发送失败：' + msg)
      }
    })
  } catch (e: any) {
    setStatus('发送失败：' + errMsg(e))
  } finally {
    busy = false
    refreshUi()
  }
}

function onCancel() {
  if (!sender || !busy) return
  setStatus('正在取消…')
  sender.cancel()
}

AstroBox.lifecycle.onLoad(() => {
  console.log('[MD同步器] 插件加载')
  callbacks.pick = AstroBox.native.regNativeFun(() => {
    onPick()
  })
  callbacks.send = AstroBox.native.regNativeFun(() => {
    onSend()
  })
  callbacks.cancel = AstroBox.native.regNativeFun(() => {
    onCancel()
  })
  conn = new Handshake()
  sender = new Sender(conn)
  refreshUi()
})
