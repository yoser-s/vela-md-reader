/**
 * 极简 Markdown 解析器（适配 Vela 快应用渲染）
 *
 * parseMarkdown(text) 返回块数组，每个块包含：
 *   kind   : h1-h4 / p / li / quote / code / table / hr
 *   mode   : text（普通文本块）| quote（引用容器）| code（代码容器）
 *   cls    : 文本样式类名
 *   rowCls : 行容器样式类名
 *   fs/lh  : 基准字号 / 行高（设计稿 px）
 *   mfs    : 列表标记字号
 *   marker : 列表标记文本（• ◦ ▪ 1. ✓ □ 等）
 *   mkCls  : 列表标记样式类名
 *   pad    : 行左侧缩进（嵌套列表用）
 *   segs   : 行内片段 [{ text, cls }]
 *   lines  : 代码块文本行
 *   header / rows / cols : 表格块（mode === 'table'）的表头、数据行（每格为 segs 数组）与列数
 *
 * 支持：ATX/Setext 标题、段落、无序/有序/任务列表、嵌套列表、引用、
 *      围栏代码块、分隔线、表格（结构化行，由 layout.js 按列宽逐格折行）、加粗、斜体、删除线、
 *      行内代码、链接、图片（占位文本）、HTML 标签忽略、反斜杠转义。
 */

const BASE_SIZE = {
  h1: [40, 54],
  h2: [35, 48],
  h3: [31, 44],
  h4: [29, 42],
  p: [28, 42],
  li: [28, 42],
  quote: [27, 41],
  code: [24, 34],
  table: [25, 36],
  hr: [24, 30]
}

const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™',
  times: '×', divide: '÷', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”',
  lsquo: '‘', rsquo: '’', bull: '•', middot: '·', deg: '°', yen: '¥', euro: '€'
}

function repeatChar(ch, count) {
  let s = ''
  for (let i = 0; i < count; i++) s += ch
  return s
}

function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (m, name) {
    if (name.charAt(0) === '#') {
      const hex = name.charAt(1) === 'x' || name.charAt(1) === 'X'
      const code = hex ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      if (!code || code < 0) return m
      if (code <= 0xffff) return String.fromCharCode(code)
      return m
    }
    const v = ENTITIES[name.toLowerCase()]
    return v !== undefined ? v : m
  })
}

function isCJK(ch) {
  return !!ch && CJK_RE.test(ch)
}

/** 拼接段落内多行：两侧都是中日韩字符时不加空格，否则补一个空格 */
function joinLines(lines) {
  let out = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!out) {
      out = line
      continue
    }
    const prev = out.charAt(out.length - 1)
    const next = line.charAt(0)
    out += isCJK(prev) && isCJK(next) ? line : ' ' + line
  }
  return out
}

// ---------------------------------------------------------------------------
// 行内解析
// ---------------------------------------------------------------------------

function mergeFlags(flags, extra) {
  const out = {}
  for (const k in flags) out[k] = flags[k]
  for (const k in extra) out[k] = extra[k]
  return out
}

function segCls(f) {
  const cls = []
  if (f.b) cls.push('sb')
  if (f.i) cls.push('si')
  if (f.del) cls.push('sdel')
  if (f.link) cls.push('slink')
  if (f.code) cls.push('sc')
  if (f.img) cls.push('simg')
  return cls.join(' ')
}

function pushSeg(out, text, flags) {
  if (!text) return
  const cls = segCls(flags || {})
  const last = out[out.length - 1]
  if (last && last.cls === cls) {
    last.text += text
    return
  }
  out.push({ text: text, cls: cls })
}

/** 从 start（指向 '['）开始匹配 [label](url)，失败返回 null */
function matchLink(src, start) {
  let depth = 0
  let j = start
  for (; j < src.length; j++) {
    const c = src.charAt(j)
    if (c === '\\') {
      j++
      continue
    }
    if (c === '[') depth++
    else if (c === ']') {
      depth--
      if (depth === 0) break
    }
  }
  if (j >= src.length || src.charAt(j + 1) !== '(') return null
  const close = src.indexOf(')', j + 2)
  if (close < 0) return null
  let url = src.slice(j + 2, close).trim()
  const sp = url.search(/\s/)
  if (sp > 0) url = url.slice(0, sp)
  return { label: src.slice(start + 1, j), url: url, end: close + 1 }
}

/** 查找闭合强调标记，找不到返回 -1 */
function findClosing(src, from, marker, ch) {
  let idx = from
  const n = src.length
  while (idx < n) {
    idx = src.indexOf(marker, idx)
    if (idx < 0) return -1
    if (idx === from) {
      idx += marker.length
      continue
    }
    let bs = 0
    for (let k = idx - 1; k >= from && src.charAt(k) === '\\'; k--) bs++
    if (bs % 2 === 1) {
      idx += marker.length
      continue
    }
    if (/\s/.test(src.charAt(idx - 1))) {
      idx += marker.length
      continue
    }
    if (marker.length === 1) {
      // 跳过内部连续的同种标记（例如 *a **b** c* 里的 **）
      if (src.charAt(idx + 1) === ch) {
        let run = 0
        while (src.charAt(idx + run) === ch) run++
        idx += run
        continue
      }
      if (ch === '_' && /[0-9A-Za-z]/.test(src.charAt(idx + 1))) {
        idx += 1
        continue
      }
    }
    return idx
  }
  return -1
}

function parseInlineInto(src, flags, out) {
  let buf = ''
  let i = 0
  const n = src.length
  const flush = function () {
    if (buf) {
      pushSeg(out, decodeEntities(buf), flags)
      buf = ''
    }
  }

  while (i < n) {
    const ch = src.charAt(i)

    // 反斜杠转义
    if (ch === '\\' && i + 1 < n && /[\\`*_{}\[\]()#+\-.!~|>]/.test(src.charAt(i + 1))) {
      buf += src.charAt(i + 1)
      i += 2
      continue
    }

    // 行内代码
    if (ch === '`') {
      let run = 1
      while (i + run < n && src.charAt(i + run) === '`') run++
      const fence = repeatChar('`', run)
      const end = src.indexOf(fence, i + run)
      if (end >= 0) {
        let code = src.slice(i + run, end)
        if (code.length > 1 && code.charAt(0) === ' ' && code.charAt(code.length - 1) === ' ') {
          code = code.slice(1, -1)
        }
        flush()
        pushSeg(out, decodeEntities(code), mergeFlags(flags, { code: true, i: false, del: false }))
        i = end + run
        continue
      }
      buf += fence
      i += run
      continue
    }

    // 图片：![alt](url)
    if (ch === '!' && src.charAt(i + 1) === '[') {
      const link = matchLink(src, i + 1)
      if (link) {
        flush()
        const alt = link.label.replace(/[*_`~]/g, '').trim()
        pushSeg(out, decodeEntities(alt ? '[图片: ' + alt + ']' : '[图片]'), mergeFlags(flags, { img: true }))
        i = link.end
        continue
      }
    }

    // 链接：[text](url)
    if (ch === '[') {
      const link = matchLink(src, i)
      if (link) {
        flush()
        parseInlineInto(link.label, mergeFlags(flags, { link: true }), out)
        i = link.end
        continue
      }
    }

    // HTML 标签：忽略，<br> 当作空格
    if (ch === '<') {
      const tag = /^<\/?[a-zA-Z][^>]*>/.exec(src.slice(i))
      if (tag) {
        if (/^<br\s*\/?>$/i.test(tag[0])) buf += ' '
        i += tag[0].length
        continue
      }
    }

    // 强调（* _）与删除线（~~）
    if (ch === '*' || ch === '_' || ch === '~') {
      if (ch === '~') {
        if (src.charAt(i + 1) === '~') {
          const end = findClosing(src, i + 2, '~~', '~')
          if (end > i + 2) {
            flush()
            parseInlineInto(src.slice(i + 2, end), mergeFlags(flags, { del: true }), out)
            i = end + 2
            continue
          }
        }
        buf += ch
        i++
        continue
      }

      const next1 = src.charAt(i + 1)
      const next2 = src.charAt(i + 2)
      let marker = ch
      let addFlags = { i: true }
      if (next1 === ch && next2 === ch) {
        marker = ch + ch + ch
        addFlags = { b: true, i: true }
      } else if (next1 === ch) {
        marker = ch + ch
        addFlags = { b: true }
      }
      // snake_case 中的下划线不当作强调
      if (ch === '_' && marker === '_') {
        const prev = i > 0 ? src.charAt(i - 1) : ''
        if (/[0-9A-Za-z]/.test(prev) || /[0-9A-Za-z]/.test(next1)) {
          buf += ch
          i++
          continue
        }
      }
      const from = i + marker.length
      if (from < n && !/\s/.test(src.charAt(from))) {
        const end = findClosing(src, from, marker, ch)
        if (end > from) {
          flush()
          parseInlineInto(src.slice(from, end), mergeFlags(flags, addFlags), out)
          i = end + marker.length
          continue
        }
      }
      buf += marker
      i += marker.length
      continue
    }

    buf += ch
    i++
  }
  flush()
}

// ---------------------------------------------------------------------------
// 块级解析
// ---------------------------------------------------------------------------

function makeBlock(kind, segs, extra) {
  const size = BASE_SIZE[kind] || BASE_SIZE.p
  const block = {
    kind: kind,
    mode: 'text',
    cls: 'blk-' + kind,
    rowCls: 'row-' + kind,
    fs: size[0],
    lh: size[1],
    mfs: size[0],
    marker: '',
    mkCls: '',
    pad: 0,
    segs: segs || [],
    lines: []
  }
  if (extra) {
    for (const k in extra) block[k] = extra[k]
  }
  return block
}

function pushTextBlock(blocks, kind, content, extra) {
  const segs = []
  parseInlineInto(content, {}, segs)
  if (segs.length) blocks.push(makeBlock(kind, segs, extra))
}

/** 按未转义、且不在行内代码里的 `|` 切分表格行 */
function splitTableRow(line) {
  let s = line.trim()
  if (s.charAt(0) === '|') s = s.slice(1)
  if (s.length && s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') {
    s = s.slice(0, -1)
  }
  const cells = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i)
    if (ch === '\\' && i + 1 < s.length) {
      cur += ch + s.charAt(i + 1)
      i++
      continue
    }
    if (ch === '`') {
      inCode = !inCode
      cur += ch
      continue
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  cells.push(cur.trim())
  return cells
}

function isTableDelimiter(line) {
  if (line.indexOf('-') < 0) return false
  const cells = splitTableRow(line)
  if (!cells.length) return false
  for (let i = 0; i < cells.length; i++) {
    if (!/^:?-{1,}:?$/.test(cells[i])) return false
  }
  return true
}

/** 把表格解析为一个结构化 table 块，由排版引擎排成表头 + 数据行（逐格折行对齐） */
function pushTable(blocks, headerCells, rowCells) {
  let cols = headerCells.length
  for (let r = 0; r < rowCells.length; r++) {
    if (rowCells[r].length > cols) cols = rowCells[r].length
  }
  if (cols <= 0) return
  const parseCells = function (cells) {
    const out = []
    for (let i = 0; i < cols; i++) {
      const segs = []
      parseInlineInto(cells[i] || '', {}, segs)
      out.push(segs)
    }
    return out
  }
  const header = parseCells(headerCells)
  const rows = []
  for (let r = 0; r < rowCells.length; r++) rows.push(parseCells(rowCells[r]))
  blocks.push(makeBlock('table', [], {
    mode: 'table',
    header: header,
    rows: rows,
    cols: cols
  }))
}

const RE_FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const RE_HEADING = /^ {0,3}(#{1,6})[ \t]*(.*)$/
const RE_HR = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/
const RE_QUOTE = /^ {0,3}>/
const RE_LIST = /^( *)([-*+]|\d{1,3}[.)])[ \t]+(.*)$/
const RE_SETEXT_H1 = /^ {0,3}=+[ \t]*$/
const RE_SETEXT_H2 = /^ {0,3}-+[ \t]*$/

function stripFrontMatter(text) {
  if (text.slice(0, 3) !== '---') return text
  const m = /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text)
  return m ? text.slice(m[0].length) : text
}

export function parseMarkdown(src) {
  const text = String(src == null ? '' : src).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
  const lines = stripFrontMatter(text).split('\n')
  const blocks = []
  const n = lines.length
  let i = 0

  while (i < n) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }

    // 1. 围栏代码块
    let m = RE_FENCE.exec(line)
    if (m) {
      const indent = m[1].length
      const fenceChar = m[2].charAt(0)
      const fenceLen = m[2].length
      const closeRe = new RegExp('^ {0,3}' + (fenceChar === '`' ? '`' : '~') + '{' + fenceLen + ',}[ \\t]*$')
      const codeLines = []
      i++
      while (i < n) {
        const l = lines[i]
        if (closeRe.test(l)) {
          i++
          break
        }
        let stripped = l
        let cut = 0
        while (cut < indent && stripped.charAt(0) === ' ') {
          stripped = stripped.slice(1)
          cut++
        }
        codeLines.push(stripped.length ? stripped : ' ')
        i++
      }
      blocks.push(makeBlock('code', [], { mode: 'code', lines: codeLines }))
      continue
    }

    // 2. ATX 标题
    m = RE_HEADING.exec(line)
    if (m) {
      const level = Math.min(4, m[1].length)
      let content = m[2].replace(/[ \t]+#+[ \t]*$/, '').trim()
      if (content) {
        pushTextBlock(blocks, 'h' + level, content)
        i++
        continue
      }
      // 只有 # 号的行按分隔线/普通文本降级处理
      i++
      continue
    }

    // 3. Setext 标题（下一行是 === 或 ---）
    if (i + 1 < n) {
      const underline = lines[i + 1]
      if (RE_SETEXT_H1.test(underline)) {
        pushTextBlock(blocks, 'h1', line.trim())
        i += 2
        continue
      }
      if (RE_SETEXT_H2.test(underline)) {
        pushTextBlock(blocks, 'h2', line.trim())
        i += 2
        continue
      }
    }

    // 4. 分隔线
    if (RE_HR.test(line)) {
      blocks.push(makeBlock('hr', [{ text: '· · ·', cls: 'shrul' }]))
      i++
      continue
    }

    // 5. 引用
    if (RE_QUOTE.test(line)) {
      const parts = []
      while (i < n && RE_QUOTE.test(lines[i])) {
        parts.push(lines[i].replace(/^ {0,3}> ?/, ''))
        i++
      }
      const content = joinLines(parts.filter(function (p) { return p.trim() }))
      pushTextBlock(blocks, 'quote', content, { mode: 'quote' })
      continue
    }

    // 6. 列表项
    m = RE_LIST.exec(line)
    if (m) {
      const spaces = m[1].length
      const rawMarker = m[2]
      let content = m[3] || ''
      const level = Math.min(3, Math.floor(spaces / 2))
      const pad = level * 26
      const ordered = /\d/.test(rawMarker)
      let marker
      let mkCls
      if (ordered) {
        marker = rawMarker.replace(')', '.')
        mkCls = 'mk-num'
      } else {
        marker = ['•', '◦', '▪', '·'][level]
        mkCls = 'mk-dot'
      }
      // 任务列表：[ ] / [x]
      const task = /^\[([ xX])\][ \t]+(.*)$/.exec(content)
      if (task) {
        const done = task[1].toLowerCase() === 'x'
        marker = done ? '✓' : '□'
        mkCls = done ? 'mk-task mk-done' : 'mk-task'
        content = task[2]
      }
      i++
      // 缩进续行并入当前列表项
      while (i < n) {
        const nxt = lines[i]
        if (!nxt.trim()) break
        if (RE_LIST.test(nxt)) break
        if (/^ {0,3}(#{1,6}|>|`{3,}|~{3,})/.test(nxt)) break
        if (RE_HR.test(nxt)) break
        if (nxt.charAt(0) === ' ') {
          content = joinLines([content, nxt.trim()])
          i++
          continue
        }
        break
      }
      if (content.trim()) {
        pushTextBlock(blocks, 'li', content.trim(), { marker: marker, mkCls: mkCls, pad: pad })
      }
      continue
    }

    // 7. 表格
    if (line.indexOf('|') >= 0 && i + 1 < n && isTableDelimiter(lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows = []
      while (i < n && lines[i].trim() && lines[i].indexOf('|') >= 0) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      pushTable(blocks, header, rows)
      continue
    }

    // 8. 段落
    const para = [line.trim()]
    i++
    while (i < n) {
      const l = lines[i]
      if (!l.trim()) break
      if (RE_FENCE.test(l)) break
      if (RE_HEADING.test(l)) break
      if (RE_QUOTE.test(l)) break
      if (RE_LIST.test(l)) break
      if (RE_HR.test(l)) break
      if (l.indexOf('|') >= 0 && i + 1 < n && isTableDelimiter(lines[i + 1])) break
      if (i + 1 < n && (RE_SETEXT_H1.test(lines[i + 1]) || RE_SETEXT_H2.test(lines[i + 1]))) break
      para.push(l.trim())
      i++
    }
    pushTextBlock(blocks, 'p', joinLines(para))
  }

  for (let k = 0; k < blocks.length; k++) {
    blocks[k].key = 'b' + k
  }
  return blocks
}

export default { parseMarkdown: parseMarkdown }
