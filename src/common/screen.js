/**
 * 屏幕适配信息（designWidth = 480）
 * 通过 @system.device 获取物理屏幕宽高与屏幕形状，换算成设计稿尺寸：
 * - 432×514（Redmi Watch 5/6）→ 480×571 矩形，正文视口 471
 * - 466×466 / 480×480 圆屏手表 → 480×480 圆形，顶部栏加高并内缩安全区，正文视口 368
 * - 336×480 矩形手环 → 480×686，正文视口 586
 * - 192×490 / 212×520 胶囊手环 → 480×1225 / 480×1177，正文视口 1125 / 1077
 */
import device from '@system.device'

const DESIGN_W = 480

export const DEFAULT_SCREEN = {
  w: DESIGN_W,
  h: 571,
  headerH: 100,
  pageH: 571,
  contentH: 471,
  docPad: 24,
  contentW: 432,
  shape: 'rect',
  circle: false,
  pill: false,
  cls: ''
}

let cached = null

export function buildScreenInfo(sw, sh, screenShape) {
  const width = Number(sw) || 432
  const height = Number(sh) || 514
  const designH = Math.max(360, Math.round(DESIGN_W * height / width))
  let shape = screenShape || ''
  if (shape !== 'circle' && shape !== 'rect' && shape !== 'pill-shaped') {
    if (Math.abs(height - width) <= Math.max(4, width * 0.02)) shape = 'circle'
    else if (height / width >= 1.9) shape = 'pill-shaped'
    else shape = 'rect'
  }
  const circle = shape === 'circle'
  const pill = shape === 'pill-shaped'
  const headerH = circle ? 112 : 100
  const docPad = circle ? 34 : (pill ? 46 : 24)
  return {
    w: DESIGN_W,
    h: designH,
    headerH: headerH,
    pageH: designH,
    contentH: designH - headerH,
    docPad: docPad,
    contentW: DESIGN_W - docPad * 2,
    shape: shape,
    circle: circle,
    pill: pill,
    cls: circle ? 'page-round' : (pill ? 'page-pill' : '')
  }
}

export function getScreen(cb) {
  if (cached) {
    cb(cached)
    return
  }
  let called = false
  const finish = function (info) {
    if (called) return
    called = true
    cached = info
    cb(info)
  }
  try {
    device.getInfo({
      success: function (ret) {
        const info = buildScreenInfo(ret.screenWidth, ret.screenHeight, ret.screenShape)
        console.log('[屏幕] ' + ret.screenWidth + 'x' + ret.screenHeight + ' shape=' + (ret.screenShape || '') + ' -> ' + info.w + 'x' + info.h + ' ' + info.shape)
        finish(info)
      },
      fail: function () {
        finish(DEFAULT_SCREEN)
      }
    })
  } catch (e) {
    finish(DEFAULT_SCREEN)
  }
}

export function peekScreen() {
  return cached || DEFAULT_SCREEN
}

export default { getScreen: getScreen, peekScreen: peekScreen, buildScreenInfo: buildScreenInfo, DEFAULT_SCREEN: DEFAULT_SCREEN }
