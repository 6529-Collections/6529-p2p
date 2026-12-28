import { keyPackageInfo } from './glue.mjs'
import { device, bytes, kp, meta, checked, wrap, unwrap } from './client.mjs'
import {
  suite,
  newSigner,
  releaseSigner,
  createIssuer,
  issue,
  verifyGrant,
  prove,
  authenticate,
} from './pq.mjs'
import {
  endpoint,
  until,
  loadEngine,
  publicRole,
  json,
  parse,
  ok,
  random,
  digest,
  wait,
} from './direct.mjs'
// A colocated pair in two same-origin test tabs, never a network transport.
function sameBrowserLink(leader) {
  let port,
    nonce,
    closed = false,
    ended = false,
    failed = false,
    tx = 0,
    rx = 0
  const queue = []
  function attach(p) {
    port = p
    port.onmessage = (e) => {
      if (e.data === null) {
        ended = true
        return
      }
      if (
        typeof e.data !== 'string' ||
        e.data.length > 240000 ||
        queue.length >= 8
      ) {
        failed = true
        return
      }
      rx += new TextEncoder().encode(e.data).length
      queue.push(e.data)
    }
    port.onmessageerror = () => {
      failed = true
    }
  }
  function handoff(e) {
    if (
      e.origin !== location.origin ||
      e.source !== window.partner ||
      port ||
      closed ||
      e.ports.length !== 1 ||
      e.data?.kind !== 'same-browser-v1' ||
      !/^[0-9a-f]{64}$/.test(e.data.id)
    )
      return
    nonce = e.data.id
    attach(e.ports[0])
  }
  if (!leader) window.addEventListener('message', handoff)
  const close = () => {
    window.removeEventListener('message', handoff)
    if (!closed) {
      closed = true
      port?.postMessage(null)
      port?.close()
    }
  }
  const stats = () => ({
    protocol: 'message-port',
    across: false,
    local: 'tab',
    remote: 'tab',
    matched: false,
    distinct: false,
    tx,
    rx,
  })
  return {
    offer() {
      ok(leader && window.opener && !port, 'tab-offer')
      const c = new MessageChannel()
      nonce = random()
      attach(c.port1)
      window.opener.postMessage(
        { kind: 'same-browser-v1', id: nonce },
        location.origin,
        [c.port2],
      )
      return nonce
    },
    async answer(id) {
      await until(() => !!port, 'tab-channel')
      ok(!leader && nonce === id, 'tab-answer')
      return digest(['tab', nonce])
    },
    async confirm(v) {
      ok(leader && v === (await digest(['tab', nonce])), 'tab-confirm')
      return true
    },
    ready() {
      ok(port && !closed && !failed && !ended, 'tab-init')
    },
    edge() {
      return {
        stats,
        initial: stats(),
        finish: close,
        lost: () => ended || closed,
        send(k, x) {
          const msg = json([k, x])
          ok(!closed && !failed && !ended && msg.length <= 240000, 'tab-send')
          tx += new TextEncoder().encode(msg).length
          port.postMessage(msg)
        },
        async receive(k) {
          await until(
            () => {
              ok(!failed && !closed && !ended, 'tab-closed')
              return queue.length
            },
            'tab-missing',
            30000,
          )
          const msg = parse(queue.shift())
          ok(msg.length === 2 && msg[0] === k, 'tab-frame')
          return msg[1]
        },
      }
    },
    close,
  }
}
// Three real clients. The middle peer coordinates the initial roster and
// forwards one message. No one removes it from membership in this test.
export async function groupSession(mode, id, hosts) {
  const links = [],
    others = [0, 1, 2].filter((i) => i !== id)
  for (const j of others)
    links[j] =
      hosts[id] === 1 && hosts[j] === 1
        ? sameBrowserLink(id < j)
        : await endpoint('public', id < j, undefined, hosts[j] !== hosts[id])
  let card, mine, signer, keys, d, pub
  if (mode === 'private') {
    await loadEngine()
    d = device()
    signer = newSigner()
    const issuer = createIssuer('direct')
    mine = issue(issuer, d.deviceKey(), signer.publicKey)
    issuer.approval.fill(0)
    issuer.replacement.fill(0)
    card = { root: issuer.root, grant: mine }
  } else {
    pub = await publicRole()
    card = pub.card
  }
  const commitment = await digest([mode, id, card])
  const edges = [],
    all = [],
    peers = []
  let pins, g
  async function prepare(j, timeout) {
    ok(others.includes(j) && !edges[j], 'peer')
    try {
      await links[j].ready(timeout)
      return 'connected'
    } catch (e) {
      if (!['open', 'channel-closed', 'stats-pending'].includes(e.message))
        throw e
      return e.message
    }
  }
  async function build() {
    all[id] = card
    for (const j of others) {
      try {
        await links[j].ready()
      } catch (e) {
        throw Error('edge-' + id + '-' + j + '-' + e.message)
      }
      const edge = (edges[j] = await links[j].edge())
      edge.send('identity', card)
    }
    for (const j of others) {
      all[j] = await edges[j].receive('identity')
      ok((await digest([mode, j, all[j]])) === pins[j], 'identity')
    }
    if (mode === 'public') {
      for (const j of others) {
        peers[j] = await publicRole()
        await peers[j].bind(all[j])
      }
      return
    }
    const grants = all.map((c, j) =>
      j === id ? mine : verifyGrant(Object.freeze(c.root), c.grant),
    )
    keys = grants.map((c) => c.device)
    ok(new Set(keys).size === 3, 'roster')
    for (const j of others) peers[j] = grants[j]
    if (id === 1) {
      const packages = []
      for (const j of others) {
        const [data, sig] = await edges[j].receive('package')
        authenticate(peers[j], 'key-package', [g, data], sig)
        const info = parse(keyPackageInfo(bytes(data)))
        ok(
          info.device === keys[j] &&
            info.ciphersuite === suite &&
            bytes(info.nativePublic).length === 1312,
          'kp',
        )
        packages.push(data)
      }
      d.createGroup(g, meta(g, 'wave'), suite)
      const commit = parse(
        d.createCommit(g, json({ add_key_packages: packages })),
      )
      d.mergePending(g)
      const s = parse(d.groupSummary(g))
      checked(s, g, 'wave', keys)
      const sig = prove(signer, mine, 'membership', [
        g,
        'wave',
        s.epoch,
        s.epoch_fp,
        keys,
        commit.welcome,
      ])
      for (const j of others)
        edges[j].send('welcome', [commit.welcome, s.epoch, s.epoch_fp, sig])
    } else {
      const data = kp(d)
      edges[1].send('package', [
        data,
        prove(signer, mine, 'key-package', [g, data]),
      ])
      const [welcome, epoch, fp, sig] = await edges[1].receive('welcome')
      authenticate(
        peers[1],
        'membership',
        [g, 'wave', epoch, fp, keys, welcome],
        sig,
      )
      const s = parse(d.joinWelcome(g, bytes(welcome)))
      try {
        checked(s, g, 'wave', keys)
        ok(s.epoch === epoch && s.epoch_fp === fp, 'welcome')
      } catch (e) {
        d.rejectWelcome(g)
        throw e
      }
      d.acceptWelcome(g)
    }
  }
  let last,
    read = 0,
    written = 0
  async function write(seq) {
    const event = [mode, g, id, seq, last, random()]
    const packet =
      mode === 'private'
        ? wrap(d, g, json(event), signer, mine)
        : await pub.seal(event)
    if (mode === 'private') ok(!json(packet).includes(event[5]), 'clear')
    last = await digest(event)
    written++
    return packet
  }
  async function verify(seq, j, pkt) {
    const event =
      mode === 'private'
        ? parse(unwrap(d, g, pkt, keys[j], peers[j]))
        : await peers[j].open(pkt)
    ok(
      event.length === 6 &&
        json(event.slice(0, 5)) === json([mode, g, j, seq, last]) &&
        /^[a-f0-9]{64}$/.test(event[5]),
      'continuity',
    )
    last = await digest(event)
    read++
  }
  return {
    commitment: () => commitment,
    prepare,
    async report() {
      const observations = []
      for (const j of others) {
        const state = await links[j].diagnostic()
        const old = 'edge-' + id + '-' + j + '-' + state.prior
        observations.push({
          j,
          ...state,
          oldLabel:
            state.prior === 'ok'
              ? null
              : /^[a-z-]{1,35}$/.test(old)
                ? old
                : 'other',
        })
      }
      return observations
    },
    async replace(j) {
      ok(others.includes(j) && !edges[j], 'peer')
      links[j].close()
      links[j] = await endpoint(
        'public',
        id < j,
        undefined,
        hosts[j] !== hosts[id],
      )
      return true
    },
    offer: (j) => links[j].offer(),
    answer: (j, s) => links[j].answer(s),
    confirm: (j, s) => links[j].confirm(s),
    async config(allPins) {
      ok(
        !pins &&
          allPins.length === 3 &&
          new Set(allPins).size === 3 &&
          allPins[id] === commitment,
        'pins',
      )
      pins = allPins
      g = '0x' + (await digest(['mesh-lab-v1', mode, pins]))
      last = g
      return true
    },
    async run() {
      await build()
      for (const j of others) edges[j].send('ready', g)
      for (const j of others)
        ok((await edges[j].receive('ready')) === g, 'barrier')
      const sample = async () =>
        Promise.all(
          others.map(async (j) => {
            const link = edges[j],
              end = performance.now() + 2500
            let p = await link.stats()
            while (
              (p.tx <= link.initial.tx || p.rx <= link.initial.rx) &&
              performance.now() < end
            ) {
              await wait(30)
              p = await link.stats()
            }
            ok(p.tx > link.initial.tx && p.rx > link.initial.rx, 'empty-link')
            return {
              ...p,
              to: j,
              tx: p.tx - link.initial.tx,
              rx: p.rx - link.initial.rx,
            }
          }),
        )
      // Two full rotations so every participant must originate and verify.
      for (let turn = 0; turn < 6; turn++) {
        const sender = turn % 3
        if (id === sender) {
          const event = await write(turn)
          for (const j of others) edges[j].send('broadcast', event)
          for (const j of others)
            ok((await edges[j].receive('receipt')) === last, 'readback')
        } else {
          await verify(turn, sender, await edges[sender].receive('broadcast'))
          edges[sender].send('receipt', last)
        }
      }
      for (const j of others) edges[j].send('barrier', last)
      for (const j of others)
        ok((await edges[j].receive('barrier')) === last, 'tip')
      const routes = await sample()
      // Both endpoint measurements must finish before dropping the direct path.
      // Coordinate on the retained links so close cannot overtake this barrier.
      if (id === 1) {
        for (const j of others)
          ok((await edges[j].receive('sampled')) === last, 'sampled-tip')
        for (const j of others) edges[j].send('cut-ready', last)
      } else {
        edges[1].send('sampled', last)
        ok((await edges[1].receive('cut-ready')) === last, 'cut-tip')
      }
      // Both endpoints must see the original connection close before the next event.
      let prior
      if (id === 1) {
        for (const j of others)
          ok((await edges[j].receive('down')) === last, 'disconnect-tip')
        for (const j of others) edges[j].send('alternate', last)
      } else {
        const j = 2 - id
        prior = await links[j].code()
        if (id === 0) edges[j].finish()
        await until(edges[j].lost, 'old-close')
        edges[j].finish()
        edges[1].send('down', last)
        ok((await edges[1].receive('alternate')) === last, 'disconnect-tip')
      }
      // Only 0 -> 1 -> 2 carries the seventh signed event.
      if (id === 0) edges[1].send('hop', await write(6))
      else if (id === 1) {
        const pkt = await edges[0].receive('hop')
        await verify(6, 0, pkt)
        edges[2].send('forward', pkt)
      } else {
        const pkt = await edges[1].receive('forward')
        await verify(6, 0, pkt)
      }
      // A group member can introduce two peers without substituting its own SDP.
      // Tie both descriptions to this group, old channel, tip and the offer/answer order.
      const forwarded = last
      let repair
      if (id === 1) {
        for (const j of others)
          ok((await edges[j].receive('seen')) === last, 'seen')
        edges[2].send('offer', await edges[0].receive('offer'))
        edges[0].send('answer', await edges[2].receive('answer'))
        for (const j of others)
          ok((await edges[j].receive('up')) === last, 'repair-tip')
        repair = { forwarded: 2 }
        for (const j of others) edges[j].finish()
        return {
          mode,
          id,
          read,
          written,
          forwarded,
          stopped: 2,
          routes,
          repair,
        }
      }
      edges[1].send('seen', last)
      {
        const j = 2 - id,
          start = performance.now()
        const link = (links[j] = await endpoint(
          'public',
          id < j,
          undefined,
          hosts[j] !== hosts[id],
        ))
        const frame = (from, to, kind, prev, desc) => [
          'repair-v1',
          mode,
          g,
          last,
          prior,
          from,
          to,
          kind,
          prev,
          json(desc),
        ]
        const sign = async (kind, prev, desc) => {
          const f = frame(id, j, kind, prev, desc)
          return mode === 'public'
            ? pub.seal(f)
            : [f, prove(signer, mine, 'possession', f)]
        }
        const readSignal = async (kind, prev, packet) => {
          const f = packet[0]
          if (mode === 'public') await peers[j].open(packet)
          else authenticate(peers[j], 'possession', f, packet[1])
          const desc = parse(f[9])
          ok(json(f) === json(frame(j, id, kind, prev, desc)), 'repair-context')
          return desc
        }
        let rejected = false
        const check = async (kind, prev, packet) => {
          try {
            await readSignal(kind, 'wrong', packet)
          } catch (e) {
            rejected = e.message === 'repair-context'
          }
          ok(rejected, 'context-accepted')
          return readSignal(kind, prev, packet)
        }
        if (id === 0) {
          const offer = await sign('offer', 'first', await link.offer())
          edges[1].send('offer', offer)
          await link.confirm(
            await check(
              'answer',
              await digest(offer),
              await edges[1].receive('answer'),
            ),
          )
        } else {
          const offer = await edges[1].receive('offer')
          const desc = await link.answer(await check('offer', 'first', offer))
          edges[1].send(
            'answer',
            await sign('answer', await digest(offer), desc),
          )
        }
        await link.ready()
        const fresh = (edges[j] = await link.edge()),
          code = await link.code()
        ok(code !== prior, 'old-link')
        fresh.send('repaired', [last, code])
        ok(
          json(await fresh.receive('repaired')) === json([last, code]),
          'link-code',
        )
        repair = {
          renewed: true,
          matched: true,
          wrongContextRejected: rejected,
          ms: Math.ceil(performance.now() - start),
        }
        edges[1].send('up', last)
      }
      await until(edges[1].lost, 'disconnect')
      edges[1].finish()
      const j = 2 - id,
        edge = edges[j],
        before = await edge.stats()
      // Both survivors have independently seen the first two links close.
      edge.send('offline', last)
      ok((await edge.receive('offline')) === last, 'outage')
      const begin = performance.now()
      const times = []
      for (let seq = 7; seq < 37; seq++) {
        await wait(1000)
        const sent = performance.now()
        if (id === (seq % 2) * 2) edge.send('direct', await write(seq))
        else await verify(seq, j, await edge.receive('direct'))
        if (id === (seq % 2) * 2) {
          ok((await edge.receive('ack')) === last, 'missing-ack')
          times.push(Math.ceil(performance.now() - sent))
        } else edge.send('ack', last)
      }
      edge.send('done', last)
      ok((await edge.receive('done')) === last, 'agreement')
      const route = await edge.stats()
      ok(
        route.tx > before.tx && route.rx > before.rx && read + written === 37,
        'bytes',
      )
      return {
        mode,
        id,
        read,
        written,
        forwarded,
        head: last,
        after: 30,
        ms: Math.round(performance.now() - begin),
        times,
        routes,
        repair,
        final: { ...route, tx: route.tx - before.tx, rx: route.rx - before.rx },
      }
    },
    close() {
      for (const j of others) links[j].close()
      if (signer) releaseSigner(signer)
      d?.free()
      return true
    },
  }
}
