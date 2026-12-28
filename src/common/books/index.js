/**
 * 内置文档清单（随 rpk 一起打包，无需同步即可阅读）
 *
 * 内容来自 docs/*.md，通过 `npm run docs` 生成到本目录的 guide.js / demo.js。
 * 同步器推送的文档会保存到 internal://files/books/，由书架页动态扫描，不在这里登记。
 */
import guide from './guide.js'
import demo from './demo.js'

export default [
  {
    id: 'guide',
    title: '使用说明',
    content: guide
  },
  {
    id: 'demo',
    title: 'Markdown 语法示例',
    content: demo
  }
]
