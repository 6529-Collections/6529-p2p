import { batch, stream } from '../src/wave-batch.mjs'
import { neighbors, gather } from './grid.mjs'
export async function warm() {
  await loadEngine()
  return true
}
// Each browser owns its signing key, MLS state, channel endpoints and clock.
// Only invitations, commitments, phase controls and aggregate observations cross the driver.
import {
  endpoint,
  publicRole,
  loadEngine,
  digest,
  json,
  parse,
  random,
  ok,
} from '../src/direct.mjs'
import {
  device,
  bytes,
  kp,
  meta,
  checked,
  wrap,
  unwrap,
} from '../src/client.mjs'
import { keyPackageInfo } from '../src/glue.mjs'
import {
  suite,
  createIssuer,
  issue,
  newSigner,
  releaseSigner,
  verifyGrant,
  prove,
  authenticate,
} from '../src/pq.mjs'

export async function member(mode, id, n, remote) {
  ok(
    ['public', 'private'].includes(mode) &&
      Number.isInteger(n) &&
      n >= 4 &&
      n === 300 &&
      Number.isInteger(id) &&
      id >= 0 &&
      id < n,
    'config',
  )
  const ids = Array.from({ length: n }, (_, i) => i)
  const others = ids.filter((j) => j !== id)
  const links = [],
    edges = [],
    cards = [],
    peers = []
  const encrypted = mode === 'private'
  let signer, d, pub, mine, keys, g, pins, state
  if (encrypted) {
    await loadEngine()
    d = device()
    signer = newSigner()
    const issuer = createIssuer('direct')
    mine = issue(issuer, d.deviceKey(), signer.publicKey)
    issuer.approval.fill(0)
    issuer.replacement.fill(0)
    cards[id] = { root: issuer.root, grant: mine }
  } else {
    pub = await publicRole()
    cards[id] = pub.card
  }
  const pin = await digest([mode, id, cards[id]])
  async function setup(j) {
    ok(adj.includes(j) && !links[j], 'unexpected-link')
    links[j] = await endpoint('public', id < j, undefined, remote)
    return links[j]
  }
  function checkRoute(route) {
    ok(
      route.protocol === 'udp' &&
        (remote
          ? route.across && route.distinct && route.matched
          : !route.across),
      'transport',
    )
    return route
  }
  async function ice(promise) {
    try {
      return await promise
    } catch (e) {
      if (/^(no-reflexive-|gather-)/.test(e.message)) return null
      throw e
    }
  }
  const adj = neighbors(id)
  let welcome, streams
  async function directory() {
    await Promise.all(
      adj.map(async (j) => {
        edges[j] = await links[j].edge()
        checkRoute(edges[j].initial)
      }),
    )
    const data = encrypted && id !== 0 ? kp(d) : null
    const own = [
      cards[id],
      data,
      data ? prove(signer, mine, 'key-package', [g, data]) : null,
    ]
    const { values } = await gather(id, edges, 'directory', own)
    for (const j of others) {
      const c = values[j][0]
      ok((await digest([mode, j, c])) === pins[j], 'pin')
      if (!encrypted) {
        peers[j] = await publicRole()
        await peers[j].bind(c)
      } else peers[j] = verifyGrant(Object.freeze(c.root), c.grant)
    }
    if (!encrypted) return true
    peers[id] = mine
    keys = peers.map((p) => p.device)
    ok(new Set(keys).size === n, 'duplicate-key')
    if (id === 0) {
      const packages = others.map((j) => {
        const [, data, sig] = values[j]
        authenticate(peers[j], 'key-package', [g, data], sig)
        const info = parse(keyPackageInfo(bytes(data)))
        ok(
          info.device === keys[j] &&
            info.ciphersuite === suite &&
            bytes(info.nativePublic).length === 1312,
          'package',
        )
        return data
      })
      d.createGroup(g, meta(g, 'wave'), suite)
      const commit = parse(
        d.createCommit(g, json({ add_key_packages: packages })),
      )
      d.mergePending(g)
      state = parse(d.groupSummary(g))
      checked(state, g, 'wave', keys)
      const sig = prove(signer, mine, 'membership', [
        g,
        'wave',
        state.epoch,
        state.epoch_fp,
        keys,
        commit.welcome,
      ])
      welcome = [commit.welcome, state.epoch, state.epoch_fp, sig]
    }
    return true
  }
  async function join() {
    if (encrypted) {
      const { values } = await gather(id, edges, 'welcome', welcome ?? null)
      const [body, epoch, fp, sig] = values[0]
      if (id !== 0) {
        authenticate(
          peers[0],
          'membership',
          [g, 'wave', epoch, fp, keys, body],
          sig,
        )
        state = parse(d.joinWelcome(g, bytes(body)))
        try {
          checked(state, g, 'wave', keys)
          ok(state.epoch === epoch && state.epoch_fp === fp, 'epoch')
        } catch (e) {
          d.rejectWelcome(g)
          throw e
        }
        d.acceptWelcome(g)
      }
      welcome = null
    }
    streams = pins.map((pin, j) =>
      stream(
        g.slice(2),
        mode,
        pin,
        () => !encrypted || Date.now() < peers[j].expires,
      ),
    )
    return digest([g, state?.epoch_fp ?? null])
  }
  const counters = () =>
    Promise.all(adj.map(async (j) => checkRoute(await edges[j].stats())))
  let phase = 0
  async function burst(count, width) {
    ok(
      [1, 8].includes(count) && [1, 8].includes(width) && count * width <= 8,
      'width',
    )
    const before = await counters(),
      start = performance.now()
    const receipts = ids.map(() => []),
      out = []
    for (let k = 0; k < count; k++) {
      const { next, head } = streams[id].position()
      const values = Array.from({ length: width }, () => random())
      const event = batch(g.slice(2), mode, pin, next, head, values)
      const packet = encrypted
        ? wrap(d, g, json(event), signer, mine, state)
        : await pub.seal(event)
      if (encrypted)
        ok(
          values.every((v) => !json(packet).includes(v)),
          'cleartext',
        )
      out.push(packet)
      const local = await streams[id].accept(packet, () => event)
      receipts[id].push(local.receipt)
    }
    const { values, duplicates } = await gather(
      id,
      edges,
      'wave-' + phase++,
      out,
      true,
    )
    const networkMs = Math.ceil(performance.now() - start)
    let applied = 0,
      repeats = 0
    for (const j of others) {
      ok(Array.isArray(values[j]) && values[j].length === count, 'count')
      for (const packet of values[j]) {
        const result = await streams[j].accept(packet, async (packet) => {
          const event = encrypted
            ? parse(unwrap(d, g, packet, keys[j], peers[j], state))
            : await peers[j].open(packet)
          ok(
            event[6].length === width &&
              event[6].every((x) => /^[a-f0-9]{64}$/.test(x)),
            'body',
          )
          return event
        })
        ok(result.applied === width, 'missing')
        receipts[j].push(result.receipt)
        applied += result.applied
      }
    }
    for (const [j, packets] of duplicates) {
      for (const [k, packet] of packets.entries()) {
        const result = await streams[j].accept(packet, () => {
          throw Error('reopened')
        })
        ok(
          result.applied === 0 && result.receipt === receipts[j][k],
          'duplicate',
        )
        repeats++
      }
    }
    const head = await digest(streams.map((s) => s.position()))
    const ms = Math.ceil(performance.now() - start)
    const after = await counters()
    let tx = 0,
      rx = 0
    for (const [i, a] of after.entries()) {
      ok(a.tx > before[i].tx && a.rx > before[i].rx, 'inactive')
      tx += a.tx - before[i].tx
      rx += a.rx - before[i].rx
    }
    return {
      head,
      applied,
      repeats,
      ms,
      networkMs,
      tx,
      rx,
      packetBytes: json(out).length,
    }
  }
  return {
    pin: () => pin,
    async config(roster) {
      ok(
        !pins &&
          roster.length === n &&
          roster[id] === pin &&
          new Set(roster).size === n,
        'pins',
      )
      pins = roster
      g = '0x' + (await digest(['sparse-wave-v1', mode, pins]))
    },
    offers: (js) =>
      Promise.all(js.map(async (j) => ice((await setup(j)).offer()))),
    answers: (rows) =>
      Promise.all(rows.map(async ([j, x]) => ice((await setup(j)).answer(x)))),
    confirm: (rows) => Promise.all(rows.map(([j, x]) => links[j].confirm(x))),
    async ready(js) {
      return Promise.all(
        js.map(async (j) => {
          try {
            checkRoute(await links[j].ready(12000))
            return 'ok'
          } catch (e) {
            return [
              'open',
              'stats-pending',
              'channel-closed',
              'cross',
              'local',
            ].includes(e.message)
              ? e.message
              : 'invalid'
          }
        }),
      )
    },
    reset(js) {
      for (const j of js) {
        links[j]?.close()
        delete links[j]
      }
    },
    directory,
    join,
    burst,
    close() {
      for (const link of links) link?.close()
      if (signer) releaseSigner(signer)
      d?.free()
      return true
    },
  }
}
