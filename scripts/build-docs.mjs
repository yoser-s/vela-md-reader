// 把 docs/*.md 生成 src/common/books/*.js 内容模块
// 用法：npm run docs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'docs')
const outDir = path.join(root, 'src', 'common', 'books')

const DOCS = ['guide', 'demo']

fs.mkdirSync(outDir, { recursive: true })

for (const name of DOCS) {
  const from = path.join(srcDir, name + '.md')
  if (!fs.existsSync(from)) {
    console.log('[docs] 跳过（不存在）: ' + from)
    continue
  }
  // 统一换行，并转义模板字符串里的反斜杠、反引号和 ${
  const text = fs.readFileSync(from, 'utf8').replace(/\r\n?/g, '\n')
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${')
  const out =
    '// 此文件由 scripts/build-docs.mjs 根据 docs/' + name + '.md 自动生成，请勿手改\n' +
    'export default `' + escaped + '`\n'
  fs.writeFileSync(path.join(outDir, name + '.js'), out, 'utf8')
  console.log('[docs] 已生成 src/common/books/' + name + '.js（' + text.length + ' 字符）')
}
