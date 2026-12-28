import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'src', 'manifest.json'), 'utf8'))
const version = manifest.versionName
const dist = path.join(root, 'dist')
const debugRpk = path.join(dist, `com.mdreader.watch.debug.${version}.rpk`)
const releaseName = path.join(dist, `com.mdreader.watch.${version}.rpk`)

if (fs.existsSync(debugRpk)) {
  if (fs.existsSync(releaseName)) fs.rmSync(releaseName)
  fs.renameSync(debugRpk, releaseName)
  console.log(`[finalize-rpk] dist/${path.basename(releaseName)}`)
} else if (!fs.existsSync(releaseName)) {
  console.error(`[finalize-rpk] 未找到构建产物: ${debugRpk}`)
  process.exit(1)
}
