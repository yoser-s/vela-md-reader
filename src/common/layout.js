/**
 * 阅读页排版引擎（为虚拟滚动准备精确高度）
 *
 * 核心思路：
 *   1. 自己按「字形宽度估算」把每个块的文字预折行，每行渲染成固定高度的单行 <text>，
 *      因此每个块的高度 = 行数 × 行高 + 固定内边距，完全可预测，不依赖 Vela 的自动换行；
 *   2. 表格解析成结构化行，按内容比例分配列宽后逐格折行，表头/每行各自成为一个独立单元；
 *   3. 输出扁平化的渲染单元（unit）数组和累计高度前缀表，阅读页只渲染视口附近的若干个单元
 *      （前后各留一段缓冲区），从而把滚动时的节点数从成百上千降到几十个。
 *
 * 所有尺寸单位都是设计稿 px（designWidth = 480）。
 */

/** 正文可用宽度：页面 480 - 左右各 24 padding */
export const CONTENT_W = 432
/** 文档顶部 / 底部留白 */
export const DOC_TOP = 16
export const DOC_BOTTOM = 56
/** 滚动视口高度（与 .content 的 height 一致；v1.5 起阅读页去掉了进度条，视口高 471） */
export const VIEW_H = 471
/**
 * 虚拟滚动预渲染缓存档位（单位 px）
 * above：视口上方多渲染的缓冲高度；below：视口下方多渲染的缓冲高度
 * 默认「小」以保证打开文档和滚动最流畅；需要更稳的窗口切换可在设置里调大
 */
export const BUFFER_PRESETS = [
  { name: '小', above: 220, below: 400 },
  { name: '中', above: 340, below: 620 },
  { name: '大', above: 520, below: 920 },
  { name: '超大', above: 820, below: 1400 }
]
/** 折行安全系数：估算宽度只用可用宽度的 93%，宁可少排一个字也不让 Vela 二次折行 */
const WRAP_SAFETY = 0.93
/** 引用块 / 代码块左右内边距之和（.box padding: 16px 18px） */
const BOX_PAD_X = 36
/** 引用块 / 代码块上下内边距之和 */
const BOX_PAD_Y = 32
/** 表格单元格之间预留的间隔 */
export const TABLE_GAP = 10
/** 单个单元最大行数：超出则拆成多个单元，避免单个超长块拖慢一帧 */
const MAX_TEXT_LINES = 16
const MAX_CODE_LINES = 16
const MAX_QUOTE_LINES = 16

/** 各块类型的基础外边距（与旧样式一致，单位 px） */
const MARGINS = {
  h1: [24, 12],
  h2: [22, 10],
  h3: [16, 8],
  h4: [12, 6],
  p: [0, 16],
  li: [0, 8],
  quote: [6, 16],
  code: [6, 18],
  hr: [8, 18],
  table: [4, 4]
}

const LIST_MARKER_W = {
  'mk-num': 54,
  'mk-dot': 32,
  'mk-task': 42
}

/** 估算单个字符的宽度（单位 em） */
export function textEm(ch) {
  if (!ch) return 0
  const code = ch.codePointAt ? ch.codePointAt(0) : ch.charCodeAt(0)
  if (code < 128) {
    if (code === 32) return 0.30
    if (code >= 65 && code <= 90) return 0.68
    if (code >= 48 && code <= 57) return 0.60
    if (code >= 97 && code <= 122) return 0.54
    if (code === 9) return 1.0
    if ('ilI.,:;\'`|!'.indexOf(ch) >= 0) return 0.32
    return 0.56
  }
  if (code >= 0x1f000) return 1.05
  if (code >= 0x1100) return 1.0
  return 0.75
}

function textWidthEm(str) {
  let w = 0
  const s = String(str || '')
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const full = s.slice(i, i + 2)
      w += textEm(full)
      i++
      continue
    }
    w += textEm(s.charAt(i))
  }
  return w
}

function segsToText(segs) {
  let out = ''
  if (!segs) return out
  for (let i = 0; i < segs.length; i++) out += segs[i].text || ''
  return out
}

function pushSeg(list, text, cls) {
  if (!text) return
  const last = list[list.length - 1]
  if (last && last.cls === cls) {
    last.text += text
    return
  }
  list.push({ text: text, cls: cls || '' })
}

function trimTrailingSpaces(segs) {
  while (segs.length) {
    const last = segs[segs.length - 1]
    const trimmed = last.text.replace(/[ \t]+$/, '')
    if (trimmed) {
      last.text = trimmed
      break
    }
    segs.pop()
  }
}

function strEm(tok) {
  let w = 0
  for (let i = 0; i < tok.length; i++) {
    const code = tok.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < tok.length) {
      w += textEm(tok.slice(i, i + 2))
      i++
    } else {
      w += textEm(tok.charAt(i))
    }
  }
  return w
}

/**
 * 把行内片段折成多行，每行保持 span 样式。
 * 中文逐字可断，连续的英文/数字/符号当作一个单词尽量整体换行（放不下才硬断）。
 * @returns [{ segs: [{ text, cls }] }]
 */
export function wrapSegs(segs, availPx, fs) {
  const maxEm = Math.max(2, (availPx * WRAP_SAFETY) / Math.max(1, fs))
  const lines = []
  let cur = []
  let curEm = 0

  const breakLine = function () {
    trimTrailingSpaces(cur)
    if (cur.length) lines.push({ segs: cur })
    cur = []
    curEm = 0
  }

  // 超长单词（如 URL）放不下时逐字符硬断
  const appendChars = function (txt, cls) {
    let i = 0
    while (i < txt.length) {
      let ch = txt.charAt(i)
      const code = txt.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < txt.length) {
        ch = txt.slice(i, i + 2)
        i += 2
      } else {
        i++
      }
      const w = textEm(ch)
      if (curEm + w > maxEm + 0.0001 && cur.length > 0) breakLine()
      pushSeg(cur, ch, cls)
      curEm += w
    }
  }

  const appendToken = function (tok, cls, isSpace) {
    const w = strEm(tok)
    if (curEm + w > maxEm + 0.0001 && cur.length > 0) {
      breakLine()
      if (isSpace) return
    }
    if (w > maxEm) {
      appendChars(tok, cls)
      return
    }
    pushSeg(cur, tok, cls)
    curEm += w
  }

  for (let si = 0; si < segs.length; si++) {
    const seg = segs[si]
    const s = seg.text || ''
    const cls = seg.cls || ''
    let i = 0
    while (i < s.length) {
      const ch = s.charAt(i)
      const code = s.charCodeAt(i)
      if (ch === '\n') {
        breakLine()
        i++
        continue
      }
      if (ch === ' ' || ch === '\t') {
        appendToken(ch, cls, true)
        i++
        continue
      }
      if (code >= 0x21 && code <= 0x7e) {
        // 连续的可见 ASCII 字符作为一个单词
        let j = i + 1
        while (j < s.length) {
          const c2 = s.charCodeAt(j)
          if (c2 >= 0x21 && c2 <= 0x7e) j++
          else break
        }
        appendToken(s.slice(i, j), cls, false)
        i = j
        continue
      }
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
        appendToken(s.slice(i, i + 2), cls, false)
        i += 2
        continue
      }
      appendToken(ch, cls, false)
      i++
    }
  }
  trimTrailingSpaces(cur)
  if (cur.length) lines.push({ segs: cur })
  if (!lines.length) lines.push({ segs: [{ text: ' ', cls: '' }] })
  return lines
}

/** 纯文本折行（用于表格单元格 / 代码块，不保留行内样式） */
export function wrapPlain(text, availPx, fs) {
  const lines = wrapSegs([{ text: String(text == null ? '' : text), cls: '' }], availPx, fs)
  const out = []
  for (let i = 0; i < lines.length; i++) {
    let s = ''
    const segs = lines[i].segs
    for (let k = 0; k < segs.length; k++) s += segs[k].text
    out.push(s || ' ')
  }
  return out
}

/** 把折好的带样式行压平成纯文本行（表格单元格用，减少模板里的 for 嵌套层级） */
function flattenLines(lines) {
  const out = []
  for (let i = 0; i < lines.length; i++) {
    out.push({ text: segsToText(lines[i].segs) || ' ' })
  }
  return out
}

function splitChunks(arr, size) {
  if (arr.length <= size) return [arr]
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

function makeUnit(extra) {
  const u = {
    key: '',
    mode: 'text',
    kind: 'p',
    cls: 'blk-p',
    rowCls: '',
    fs: 28,
    lh: 42,
    mfs: 28,
    marker: '',
    mkCls: '',
    mkW: 0,
    pad: 0,
    lines: [],
    header: false,
    cells: [],
    cellCls: 'blk-td',
    h: 0,
    mt: 0,
    mb: 0
  }
  if (extra) {
    for (const k in extra) u[k] = extra[k]
  }
  return u
}

/** 分配表格列宽（返回每列宽度，总和为 avail） */
function allocateColumns(weights, avail, cols) {
  const n = weights.length
  const out = new Array(n)
  const minCol = Math.min(96, avail / Math.max(1, cols))
  let fixed = new Array(n)
  for (let i = 0; i < n; i++) fixed[i] = false
  let remaining = avail
  let remainingWeight = 0
  for (let i = 0; i < n; i++) remainingWeight += weights[i] || 1

  for (let guard = 0; guard <= n; guard++) {
    let changed = false
    let freeW = 0
    for (let i = 0; i < n; i++) if (!fixed[i]) freeW += weights[i] || 1
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue
      const w = remaining * ((weights[i] || 1) / freeW)
      if (w < minCol) {
        fixed[i] = true
        out[i] = minCol
        remaining -= minCol
        changed = true
      }
    }
    if (!changed) {
      for (let i = 0; i < n; i++) {
        if (fixed[i]) continue
        out[i] = remaining * ((weights[i] || 1) / freeW)
      }
      break
    }
  }
  // 四舍五入对齐，并把误差补到最后一列
  let sum = 0
  for (let i = 0; i < n; i++) {
    out[i] = Math.floor(out[i] || minCol)
    sum += out[i]
  }
  if (n > 0 && sum !== avail) out[n - 1] += avail - sum
  return out
}

/**
 * 排版章节内容
 * @param rawBlocks parseMarkdown 的结果（当前章节的块）
 * @param scale 字号缩放（0.88 / 1.0 / 1.16）
 * @param opts { endMode: 'chapter' | 'end', isLast, nextTitle } 章末按钮配置
 * @returns {{ units, starts, ends, totalH }}
 */
export function layoutDocument(rawBlocks, scale, opts) {
  const options = opts || {}
  const contentW = Number(options.contentW) > 0 ? Number(options.contentW) : CONTENT_W
  const units = []
  let seq = 0
  const nextKey = function (base) {
    seq++
    return base + '_' + seq
  }
  // 记录每个原始块对应的第一个单元下标，用于平铺模式按标题块定位
  const blockUnitStart = new Array(rawBlocks.length)

  for (let bi = 0; bi < rawBlocks.length; bi++) {
    blockUnitStart[bi] = units.length
    const b = rawBlocks[bi]
    const kind = b.kind || 'p'
    const mode = b.mode || 'text'
    const fs = Math.max(16, Math.round((b.fs || 28) * scale))
    const lh = Math.max(20, Math.round((b.lh || 42) * scale))
    const mfs = Math.max(16, Math.round((b.mfs || b.fs || 28) * scale))
    const margin = MARGINS[kind] || MARGINS.p
    const mt = margin[0]
    const mb = margin[1]

    if (mode === 'code') {
      const avail = contentW - BOX_PAD_X
      const srcLines = b.lines && b.lines.length ? b.lines : [' ']
      const wrapped = []
      for (let i = 0; i < srcLines.length; i++) {
        const pieces = wrapPlain(srcLines[i], avail, fs)
        for (let k = 0; k < pieces.length; k++) wrapped.push(pieces[k])
      }
      const chunks = splitChunks(wrapped, MAX_CODE_LINES)
      for (let ci = 0; ci < chunks.length; ci++) {
        const chunk = chunks[ci]
        const isFirst = ci === 0
        const isLast = ci === chunks.length - 1
        units.push(makeUnit({
          key: nextKey('c'),
          mode: 'code',
          kind: 'code',
          fs: fs,
          lh: lh,
          lines: chunk.map(function (t) { return { text: t } }),
          h: chunk.length * lh + BOX_PAD_Y,
          mt: isFirst ? mt : 0,
          mb: isLast ? mb : 8
        }))
      }
      continue
    }

    if (mode === 'quote') {
      const avail = contentW - BOX_PAD_X
      const lines = wrapSegs(b.segs || [], avail, fs)
      const chunks = splitChunks(lines, MAX_QUOTE_LINES)
      for (let ci = 0; ci < chunks.length; ci++) {
        const chunk = chunks[ci]
        const isFirst = ci === 0
        const isLast = ci === chunks.length - 1
        units.push(makeUnit({
          key: nextKey('q'),
          mode: 'quote',
          kind: 'quote',
          cls: 'blk-quote',
          fs: fs,
          lh: lh,
          lines: chunk,
          h: chunk.length * lh + BOX_PAD_Y,
          mt: isFirst ? mt : 0,
          mb: isLast ? mb : 8
        }))
      }
      continue
    }

    if (mode === 'table') {
      layoutTable(b, fs, lh, mt, mb, units, function () { return 't' + bi }, contentW)
      continue
    }

    // 普通文本块（标题 / 段落 / 列表 / 分隔线）
    const isList = kind === 'li'
    const mkCls = b.mkCls || ''
    let mkW = 0
    if (isList && b.marker) {
      const classes = mkCls.split(' ')
      for (let k = 0; k < classes.length; k++) {
        if (LIST_MARKER_W[classes[k]]) {
          mkW = LIST_MARKER_W[classes[k]]
          break
        }
      }
      if (!mkW) mkW = 32
    }
    const pad = b.pad || 0
    const avail = Math.max(80, contentW - pad - mkW)
    const lines = wrapSegs(b.segs || [], avail, fs)
    const chunks = splitChunks(lines, MAX_TEXT_LINES)
    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci]
      const isFirst = ci === 0
      const isLast = ci === chunks.length - 1
      units.push(makeUnit({
        key: nextKey(kind),
        mode: 'text',
        kind: kind,
        cls: b.cls || 'blk-' + kind,
        fs: fs,
        lh: lh,
        mfs: mfs,
        marker: isFirst ? (b.marker || '') : '',
        mkCls: mkCls,
        mkW: isFirst ? mkW : 0,
        pad: pad,
        lines: chunk,
        h: chunk.length * lh,
        mt: isFirst ? mt : 0,
        mb: isLast ? mb : 0
      }))
    }
  }

  if (options.endMode === 'chapter') {
    // 章末按钮单元：高度固定 76px（与 .chap-btn 一致），虚拟滚动总高度才精确
    const isLast = !!options.isLast
    const nextTitle = String(options.nextTitle || '').replace(/\s+/g, ' ').trim()
    units.push(makeUnit({
      key: nextKey('chap'),
      mode: 'chap',
      kind: 'chap',
      label: isLast ? '已读完 · 返回目录' : '下一章',
      sub: isLast ? '' : nextTitle,
      fs: 26,
      lh: 34,
      h: 76,
      mt: 30,
      mb: 34
    }))
  } else {
    // 文末「— 完 —」
    units.push(makeUnit({
      key: nextKey('end'),
      mode: 'end',
      kind: 'end',
      h: 30,
      mt: 26,
      mb: 10
    }))
  }

  // 计算累计高度（含上下外边距）
  const n = units.length
  const cum = new Array(n + 1)
  const starts = new Array(n)
  const ends = new Array(n)
  cum[0] = 0
  for (let i = 0; i < n; i++) {
    const u = units[i]
    starts[i] = DOC_TOP + cum[i]
    ends[i] = starts[i] + u.mt + u.h + u.mb
    cum[i + 1] = cum[i] + u.mt + u.h + u.mb
  }
  const totalH = DOC_TOP + cum[n] + DOC_BOTTOM
  // 原始块在扁平排版中的纵向位置（块首个单元外框顶部），供平铺模式目录跳转
  const blockPos = new Array(rawBlocks.length + 1)
  for (let bi = 0; bi < rawBlocks.length; bi++) {
    blockPos[bi] = DOC_TOP + cum[blockUnitStart[bi]]
  }
  blockPos[rawBlocks.length] = DOC_TOP + cum[n]
  return {
    units: units,
    cum: cum,
    starts: starts,
    ends: ends,
    totalH: totalH,
    blockPos: blockPos
  }
}

function layoutTable(b, fs, lh, mt, mb, units, baseKey, contentW) {
  const cols = Math.max(1, b.cols || (b.header ? b.header.length : 1))
  const parseCell = function (segs) {
    return segs || []
  }
  const header = []
  for (let i = 0; i < cols; i++) header.push(parseCell(b.header && b.header[i]))
  const rows = []
  const srcRows = b.rows || []
  for (let r = 0; r < srcRows.length; r++) {
    const row = []
    for (let i = 0; i < cols; i++) row.push(parseCell(srcRows[r] && srcRows[r][i]))
    rows.push(row)
  }

  // 统计每列内容的自然宽度（em），作为列宽权重
  const weights = new Array(cols)
  for (let i = 0; i < cols; i++) {
    let maxEm = 0
    let txt = segsToText(header[i])
    let w = textWidthEm(txt)
    if (w > maxEm) maxEm = w
    for (let r = 0; r < rows.length; r++) {
      txt = segsToText(rows[r][i])
      w = textWidthEm(txt)
      if (w > maxEm) maxEm = w
    }
    weights[i] = Math.max(3, maxEm)
  }
  const colW = allocateColumns(weights, contentW || CONTENT_W, cols)

  // 表头
  let hdrMax = 1
  const hdrCells = []
  for (let i = 0; i < cols; i++) {
    const tw = Math.max(24, colW[i] - TABLE_GAP)
    const lines = flattenLines(wrapSegs(header[i], tw, fs))
    if (lines.length > hdrMax) hdrMax = lines.length
    hdrCells.push({ w: colW[i], tw: tw, lines: lines })
  }
  units.push(makeUnit({
    key: baseKey() + '_h',
    mode: 'table',
    kind: 'table',
    header: true,
    fs: fs,
    lh: lh,
    cells: hdrCells,
    cellCls: 'blk-th',
    h: hdrMax * lh,
    mt: mt,
    mb: 4
  }))

  // 分隔线
  units.push(makeUnit({
    key: baseKey() + '_d',
    mode: 'divider',
    kind: 'divider',
    h: 2,
    mt: 0,
    mb: 8
  }))

  // 数据行
  for (let r = 0; r < rows.length; r++) {
    let rowMax = 1
    const cells = []
    for (let i = 0; i < cols; i++) {
      const tw = Math.max(24, colW[i] - TABLE_GAP)
      const lines = flattenLines(wrapSegs(rows[r][i], tw, fs))
      if (lines.length > rowMax) rowMax = lines.length
      cells.push({ w: colW[i], tw: tw, lines: lines })
    }
    units.push(makeUnit({
      key: baseKey() + '_r' + r,
      mode: 'table',
      kind: 'table',
      header: false,
      fs: fs,
      lh: lh,
      cells: cells,
      cellCls: 'blk-td',
      h: rowMax * lh,
      mt: 0,
      mb: 10
    }))
  }
}

export default { layoutDocument: layoutDocument }
