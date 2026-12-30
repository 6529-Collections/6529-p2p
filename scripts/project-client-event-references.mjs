// Project a pinned, already-local Client fixture. This command never fetches it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const path = process.argv[2]
if (!path || process.argv.length !== 3) {
  throw new Error('usage: node scripts/project-client-event-references.mjs events.json')
}
const bytes = readFileSync(path)
const gitBlobSha1 = createHash('sha1')
  .update(`blob ${bytes.length}\0`)
  .update(bytes)
  .digest('hex')
if (gitBlobSha1 !== '893a90584a2d0aa8daf45ee3e87907d7cc88de1c') {
  throw new Error('Client fixture differs from the reviewed pin')
}
const fixture = JSON.parse(bytes)
if (fixture.format !== '6529.interim-event-vectors.v1') {
  throw new Error('unsupported Client fixture format')
}
const projection = {
  revision: 'c1be805ff131b29e73d0a2c3f17312bcb30ab2ef',
  path: 'crates/events/tests/vectors/interim-v1/events.json',
  gitBlobSha1,
  sampleWave: fixture.cases[0].wave,
  events: fixture.cases.map((event) => ({ kind: event.kind, id: event.event_id })),
  rawFixtureRecordsOver2048: fixture.cases.filter(
    (event) => Buffer.byteLength(JSON.stringify(event)) > 2048,
  ).length,
}
process.stdout.write(JSON.stringify(projection, null, 2) + '\n')
