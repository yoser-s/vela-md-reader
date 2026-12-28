/**
 * 按 Markdown 标题把解析后的块切分为章节，并生成带层级的目录
 *
 * 规则：
 *   - 一级 ~ 三级标题（h1 / h2 / h3）作为章节起点；h4 及以下留在章节正文里当小标题
 *   - 目录编号按标题层级生成：1、1.1、1.1.1
 *   - 第一个标题之前的内容单独成为「前言」一章（不编号）
 *   - 若整篇没有任何标题，则全部内容作为一章「正文」
 *   - 每章记录 startBlock（在解析块数组中的起始下标），平铺模式用来做目录定位
 */

const MAX_CHAPTER_LEVEL = 3

function blockText(b) {
  if (!b) return ''
  if (b.segs && b.segs.length) {
    let s = ''
    for (let i = 0; i < b.segs.length; i++) s += b.segs[i].text || ''
    return s.replace(/\s+/g, ' ').trim()
  }
  if (b.lines && b.lines.length) return b.lines.join(' ').replace(/\s+/g, ' ').trim()
  return ''
}

function headingLevel(b) {
  if (!b) return 0
  const k = b.kind || ''
  if (k.length === 2 && k.charAt(0) === 'h') {
    const n = parseInt(k.charAt(1), 10)
    if (n >= 1 && n <= MAX_CHAPTER_LEVEL) return n
  }
  return 0
}

/**
 * @param rawBlocks parseMarkdown 返回的块数组
 * @returns [{ id, index, num, title, level, lv, intro, startBlock, blocks }]
 */
export function buildChapters(rawBlocks) {
  const blocks = rawBlocks || []
  const chapters = []
  let cur = null
  const counters = [0, 0, 0]

  const pushCur = function () {
    if (cur && (cur.blocks.length || cur.intro)) chapters.push(cur)
    cur = null
  }

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    const level = headingLevel(b)
    if (level > 0) {
      pushCur()
      // 层级编号：当前层 +1，更深层清零；如无 h1 则从出现的最高层开始编 1、1.1
      counters[level - 1]++
      for (let k = level; k < MAX_CHAPTER_LEVEL; k++) counters[k] = 0
      const parts = []
      for (let k = 0; k < level; k++) {
        if (counters[k] > 0) parts.push(String(counters[k]))
      }
      cur = {
        num: parts.join('.'),
        title: blockText(b) || ('第 ' + (chapters.length + 1) + ' 章'),
        level: level,
        lv: level - 1,
        intro: false,
        startBlock: i,
        blocks: [b]
      }
    } else {
      if (!cur) {
        cur = { num: '', title: '前言', level: 0, lv: 0, intro: true, startBlock: i, blocks: [] }
      }
      cur.blocks.push(b)
    }
  }
  pushCur()

  if (!chapters.length) {
    chapters.push({ num: '', title: '正文', level: 0, lv: 0, intro: true, startBlock: 0, blocks: blocks.slice() })
  }

  for (let i = 0; i < chapters.length; i++) {
    chapters[i].index = i
    chapters[i].id = 'ch' + i
  }
  return chapters
}

/**
 * 生成目录项（编号 1 / 1.1 / 1.1.1，active 表示当前所在章节）
 */
export function buildToc(chapters, currentIdx) {
  const list = chapters || []
  const out = []
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    const active = i === currentIdx
    out.push({
      id: c.id,
      idx: i,
      no: c.num || '',
      title: c.title,
      lv: c.lv,
      active: active,
      cls: 'toc-item toc-lv-' + c.lv + (active ? ' toc-active' : ''),
      noCls: active ? 'toc-no toc-no-active' : 'toc-no'
    })
  }
  return out
}

export default { buildChapters: buildChapters, buildToc: buildToc }
