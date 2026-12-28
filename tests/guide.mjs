// Run the public application example verbatim so the guide cannot silently drift.
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const markdown = readFileSync(
  new URL('../docs/application-guide.md', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n')
const source = markdown.match(/^```js\n([\s\S]*?)^```$/m)
assert(source, 'Missing application guide example')
const run = spawnSync(
  process.execPath,
  ['--input-type=module', '--eval', source[1]],
  {
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  },
)
if (run.error) throw run.error
assert.equal(run.status, 0, 'Guide example failed')
