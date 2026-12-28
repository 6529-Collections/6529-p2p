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
  wait,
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
      n <= 48 &&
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
  let signer, d, pub, mine, keys, g, pins, head, state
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
    ok(others.includes(j) && !links[j], 'unexpected-link')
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
  async function exchange(list, name, make, accept) {
    for (const j of list) edges[j].send(name, make(j))
    await Promise.all(
      list.map(async (j) => accept(j, await edges[j].receive(name))),
    )
  }
  async function enroll() {
    await exchange(
      others,
      'card',
      () => cards[id],
      async (j, c) => {
        ok((await digest([mode, j, c])) === pins[j], 'pin')
        cards[j] = c
        if (!encrypted) {
          peers[j] = await publicRole()
          await peers[j].bind(c)
        }
      },
    )
    if (!encrypted) return
    for (const j of ids)
      peers[j] =
        j === id
          ? mine
          : verifyGrant(Object.freeze(cards[j].root), cards[j].grant)
    keys = peers.map((p) => p.device)
    ok(new Set(keys).size === n, 'duplicate-key')
    if (id === 0) {
      const packages = await Promise.all(
        others.map(async (j) => {
          const [data, sig] = await edges[j].receive('kp')
          authenticate(peers[j], 'key-package', [g, data], sig)
          const info = parse(keyPackageInfo(bytes(data)))
          ok(
            info.device === keys[j] &&
              info.ciphersuite === suite &&
              bytes(info.nativePublic).length === 1312,
            'package',
          )
          return data
        }),
      )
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
      const body = json([commit.welcome, state.epoch, state.epoch_fp, sig])
      // Keep each frame within the existing transport limits, even for a large ratchet tree.
      const parts = body.match(/.{1,60000}/g)
      ok(parts.length <= 120, 'welcome-size')
      await Promise.all(
        others.map(async (j) => {
          edges[j].send('parts', parts.length)
          for (let i = 0; i < parts.length; i++) {
            edges[j].send('part', parts[i])
            if (i % 5 === 4)
              ok((await edges[j].receive('more')) === i, 'part-order')
          }
        }),
      )
    } else {
      const data = kp(d)
      edges[0].send('kp', [data, prove(signer, mine, 'key-package', [g, data])])
      const count = await edges[0].receive('parts')
      ok(Number.isInteger(count) && count >= 1 && count <= 120, 'parts')
      let body = ''
      for (let i = 0; i < count; i++) {
        const part = await edges[0].receive('part')
        ok(typeof part === 'string' && part.length <= 60000, 'part')
        body += part
        if (i % 5 === 4) edges[0].send('more', i)
      }
      const [welcome, epoch, fp, sig] = parse(body)
      authenticate(
        peers[0],
        'membership',
        [g, 'wave', epoch, fp, keys, welcome],
        sig,
      )
      state = parse(d.joinWelcome(g, bytes(welcome)))
      try {
        checked(state, g, 'wave', keys)
        ok(state.epoch === epoch && state.epoch_fp === fp, 'epoch')
      } catch (e) {
        d.rejectWelcome(g)
        throw e
      }
      d.acceptWelcome(g)
    }
  }
  let phase = 0,
    active = ids
  async function burst(width) {
    ok(Number.isInteger(width) && width > 0 && width <= 12, 'width')
    const list = active.filter((i) => i !== id)
    const before = await Promise.all(
      list.map(async (j) => checkRoute(await edges[j].stats())),
    )
    const tag = await digest([g, active, head, phase, width])
    await exchange(
      list,
      'barrier',
      () => tag,
      (_, v) => ok(v === tag, 'barrier'),
    )
    const start = performance.now()
    const events = [],
      out = []
    events[id] = []
    for (let seq = 0; seq < width; seq++) {
      const event = [tag, id, seq, random()]
      events[id].push(event)
      const packet = encrypted
        ? wrap(d, g, json(event), signer, mine, state)
        : await pub.seal(event)
      if (encrypted) ok(!json(packet).includes(event[3]), 'cleartext')
      out.push(packet)
    }
    const sent = performance.now()
    for (const j of list) edges[j].send('batch', out)
    const own = await digest(events[id])
    const ackMs = await Promise.all(
      list.map(async (j) => {
        const batch = await edges[j].receive('batch')
        ok(Array.isArray(batch) && batch.length === width, 'batch')
        events[j] = []
        for (let seq = 0; seq < width; seq++) {
          const msg = encrypted
            ? parse(unwrap(d, g, batch[seq], keys[j], peers[j], state))
            : await peers[j].open(batch[seq])
          ok(
            Array.isArray(msg) &&
              msg.length === 4 &&
              msg[0] === tag &&
              msg[1] === j &&
              msg[2] === seq &&
              /^[a-f0-9]{64}$/.test(msg[3]),
            'context',
          )
          events[j].push(msg)
        }
        edges[j].send('verified', await digest(events[j]))
        ok((await edges[j].receive('verified')) === own, 'receipt')
        return Math.ceil(performance.now() - sent)
      }),
    )
    head = await digest([tag, active.map((j) => events[j])])
    const elapsedMs = Math.ceil(performance.now() - start)
    await exchange(
      list,
      'agree',
      () => head,
      (_, v) => ok(v === head, 'diverged'),
    )
    const deltas = await Promise.all(
      list.map(async (j, k) => {
        let a = checkRoute(await edges[j].stats())
        for (
          let tries = 0;
          tries < 20 && (a.tx <= before[k].tx || a.rx <= before[k].rx);
          tries++
        ) {
          await wait(50)
          a = checkRoute(await edges[j].stats())
        }
        ok(a.tx > before[k].tx && a.rx > before[k].rx, 'bytes')
        return [a.tx - before[k].tx, a.rx - before[k].rx]
      }),
    )
    phase++
    return {
      id,
      head,
      elapsedMs,
      ackMs,
      tx: deltas.reduce((s, v) => s + v[0], 0),
      rx: deltas.reduce((s, v) => s + v[1], 0),
      verified: list.length * width,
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
      head = g = '0x' + (await digest(['regional-mesh-v1', mode, pins]))
    },
    offers: (js) => Promise.all(js.map(async (j) => (await setup(j)).offer())),
    answers: (rows) =>
      Promise.all(rows.map(async ([j, x]) => (await setup(j)).answer(x))),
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
        links[j].close()
        delete links[j]
      }
    },
    async join() {
      await Promise.all(
        others.map(async (j) => {
          edges[j] = await links[j].edge()
          checkRoute(edges[j].initial)
        }),
      )
      await enroll()
      const roster = await digest([g, state?.epoch_fp ?? null])
      await exchange(
        others,
        'roster',
        () => roster,
        (_, v) => ok(v === roster, 'roster'),
      )
      return roster
    },
    burst,
    // A single evaluation per browser. Only departing nodes are told to exit.
    // Survivors learn the new active set from channel closures, never from the driver.
    async autonomous(depart) {
      const observations = []
      for (const width of [1, 4, 8, 8]) observations.push(await burst(width))
      if (depart) {
        // Let the last agreement frames drain before closing the channels.
        await wait(1500)
        this.close()
        return { observations, gone: null }
      }
      // A bounded observation window between batches, not a membership vote.
      await wait(5000)
      const gone = others.filter((j) => edges[j].lost())
      ok(gone.length > 0 && gone.length <= n / 3, 'departure-window')
      active = ids.filter((i) => !gone.includes(i))
      for (const width of [4, 8, 4, 8, 4, 8])
        observations.push(await burst(width))
      return { observations, gone }
    },
    async survivors(gone) {
      ok(!gone.includes(id) && gone.length > 0, 'survivor')
      for (let t = 0; t < 200 && gone.some((j) => !edges[j].lost()); t++)
        await wait(50)
      ok(
        gone.every((j) => edges[j].lost()),
        'disconnect',
      )
      active = ids.filter((i) => !gone.includes(i))
      return true
    },
    close() {
      for (const link of links) link?.close()
      if (signer) releaseSigner(signer)
      d?.free()
      return true
    },
  }
}
