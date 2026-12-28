import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const hash = (x) => createHash('sha256').update(x)
const wasm = await readFile('src/engine.wasm')
assert.equal(
  hash(wasm).digest('hex'),
  'dfe82fadb4691d6540691cad684cfa366d378f5934d58c9c25fb3629513ce9fe',
)
const result = await build({
  entryPoints: ['demo/ui.mjs'],
  bundle: true,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  minify: true,
  legalComments: 'inline',
  write: false,
})
const script =
  "window.wasmBytes=Uint8Array.from(atob('" +
  wasm.toString('base64') +
  "'),c=>c.charCodeAt(0));" +
  result.outputFiles[0].text
assert(!/<\/script/i.test(script))
const template = await readFile('demo/index.html', 'utf8')
const page = template
  .replace('SCRIPT_HASH', hash(script).digest('base64'))
  .replace('BOOT_SCRIPT', () => script)
await mkdir('dist', { recursive: true })
await writeFile('dist/Direct-Lab.html', page)
console.log('dist/Direct-Lab.html', hash(page).digest('hex'))
