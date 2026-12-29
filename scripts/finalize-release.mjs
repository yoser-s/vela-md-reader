import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src', 'manifest.json'), 'utf8'))
const pkg = manifest.package
const version = manifest.versionName
const dist = path.join(root, 'dist')
const downloads = path.join(root, 'downloads')

const candidates = [
  path.join(dist, `${pkg}.release.${version}.rpk`),
  path.join(dist, `${pkg}.${version}.rpk`)
]
const source = candidates.find((p) => fs.existsSync(p))
if (!source) {
  console.error(`[finalize-release] 未找到 release 构建产物: ${candidates.join(' 或 ')}`)
  process.exit(1)
}

const target = path.join(dist, `${pkg}.${version}.rpk`)
if (source !== target) {
  if (fs.existsSync(target)) fs.rmSync(target)
  fs.renameSync(source, target)
}
fs.mkdirSync(downloads, { recursive: true })
const download = path.join(downloads, `${pkg}.${version}.rpk`)
fs.copyFileSync(target, download)
console.log(`[finalize-release] dist/${path.basename(target)} -> downloads/${path.basename(download)}`)
