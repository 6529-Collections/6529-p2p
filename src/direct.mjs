// Lab transport. The invitation must come from an authenticated out-of-band exchange.
// STUN discovers addresses. The data channel carries messages.
import init, { keyPackageInfo } from './glue.mjs'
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
const json = JSON.stringify,
  parse = JSON.parse
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b)))
const hex = (x) => [...x].map((x) => x.toString(16).padStart(2, '0')).join('')
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const enc = (x) => new TextEncoder().encode(json(x))
const sha = async (b) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', b)))
const digest = (x) => sha(enc(x))
const ok = (condition, why) => {
  if (!condition) throw Error(why)
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(test, label, timeout = 20000) {
  const end = performance.now() + timeout
  while (!test()) {
    ok(performance.now() < end, label)
    await wait(15)
  }
}
let loaded
async function engine(raw) {
  raw ??= await (
    await fetch('/engine.wasm', { cache: 'no-store' })
  ).arrayBuffer()
  ok(
    (await sha(raw)) ===
      'dfe82fadb4691d6540691cad684cfa366d378f5934d58c9c25fb3629513ce9fe',
    'engine',
  )
  await init({ module_or_path: new Uint8Array(raw) })
}
async function publicRole() {
  const algo = { name: 'ECDSA', namedCurve: 'P-256' }
  const pair = await crypto.subtle.generateKey(algo, false, ['sign', 'verify'])
  const card = b64(await crypto.subtle.exportKey('raw', pair.publicKey))
  const sign = { name: 'ECDSA', hash: 'SHA-256' }
  let peer
  return {
    card,
    async bind(other) {
      peer = await crypto.subtle.importKey('raw', bytes(other), algo, false, [
        'verify',
      ])
    },
    async seal(event) {
      return [
        event,
        b64(await crypto.subtle.sign(sign, pair.privateKey, enc(event))),
      ]
    },
    async open([event, sig]) {
      ok(
        await crypto.subtle.verify(sign, peer, bytes(sig), enc(event)),
        'signature',
      )
      return event
    },
    close() {},
  }
}
async function privateRole(raw) {
  await loadEngine(raw)
  const d = device(),
    signer = newSigner(),
    issuer = createIssuer('direct')
  const mine = issue(issuer, d.deviceKey(), signer.publicKey)
  issuer.approval.fill(0)
  issuer.replacement.fill(0)
  const card = { root: issuer.root, grant: mine }
  let peer, group
  return {
    card,
    async bind(other) {
      ok(other.root.mode === 'direct', 'root')
      peer = verifyGrant(Object.freeze(other.root), other.grant)
      ok(
        peer.device !== mine.device && peer.publicKey !== mine.publicKey,
        'self',
      )
    },
    async join(g, leader, send, receive) {
      group = g
      const roster = leader
        ? [mine.device, peer.device]
        : [peer.device, mine.device]
      if (leader) {
        const [data, sig] = await receive('kp')
        authenticate(peer, 'key-package', [g, data], sig)
        const info = parse(keyPackageInfo(bytes(data)))
        ok(
          info.device === peer.device &&
            info.ciphersuite === suite &&
            bytes(info.nativePublic).length === 1312,
          'key',
        )
        d.createGroup(g, meta(g, 'wave'), suite)
        const c = parse(d.createCommit(g, json({ add_key_packages: [data] })))
        d.mergePending(g)
        const s = parse(d.groupSummary(g))
        checked(s, g, 'wave', roster)
        const proof = prove(signer, mine, 'membership', [
          g,
          'wave',
          s.epoch,
          s.epoch_fp,
          roster,
          c.welcome,
        ])
        send('welcome', [c.welcome, s.epoch, s.epoch_fp, proof])
      } else {
        const data = kp(d)
        send('kp', [data, prove(signer, mine, 'key-package', [g, data])])
        const [welcome, epoch, fp, sig] = await receive('welcome')
        authenticate(
          peer,
          'membership',
          [g, 'wave', epoch, fp, roster, welcome],
          sig,
        )
        const s = parse(d.joinWelcome(g, bytes(welcome)))
        try {
          checked(s, g, 'wave', roster)
          ok(s.epoch === epoch && s.epoch_fp === fp, 'epoch')
        } catch (e) {
          d.rejectWelcome(g)
          throw e
        }
        d.acceptWelcome(g)
      }
    },
    async seal(event) {
      return wrap(d, group, json(event), signer, mine)
    },
    async open(packet) {
      return parse(unwrap(d, group, packet, peer.device, peer))
    },
    close() {
      releaseSigner(signer)
      d.free()
    },
  }
}
// STUN requires explicit opt-in. Both modes require a direct UDP path.
export async function endpoint(mode, leader, raw, across = false) {
  ok(['public', 'private'].includes(mode), 'mode')
  const role = await (mode === 'public' ? publicRole() : privateRole(raw))
  const pin = await digest([mode, role.card])
  ok([true, false, 'lab-nat'].includes(across), 'network')
  const discovery =
    across === 'lab-nat'
      ? 'stun:192.0.2.1:3478'
      : 'stun:stun.cloudflare.com:3478'
  across = !!across
  const pc = new RTCPeerConnection({
    iceServers: across ? [{ urls: discovery }] : [],
    iceCandidatePoolSize: 0,
  })
  const candidates = (s) =>
    s.split(/\r?\n/).filter((line) => line.startsWith('a=candidate:'))
  const reflexive = (line) =>
    /^a=candidate:\S+ 1 udp \d+ (?:\d+\.){3}\d+ \d+ typ srflx\b/i.test(line)
  const kinds = ['host', 'prflx', 'srflx']
  const label = 'wave-direct-v1/' + mode
  let wake
  let ch,
    remote,
    failed = false,
    done = false,
    local,
    closed = false,
    receiver
  const inbox = []
  const codes = []
  let first, opened, accepted
  const now = () => Math.round(performance.now())
  const snapshot = () => ({
    ice: pc.iceConnectionState,
    signal: pc.signalingState,
    pc: pc.connectionState,
    channel: ch?.readyState ?? 'absent',
    fromAccept: accepted === undefined ? null : now() - accepted,
    fromOpen: opened === undefined ? null : now() - opened,
    errors: [...new Set(codes)].slice(0, 5),
  })
  pc.onicecandidateerror = (e) => codes.push(e.errorCode)

  function attach(dc) {
    if (
      ch ||
      dc.label !== label ||
      !dc.ordered ||
      dc.maxRetransmits !== null ||
      dc.maxPacketLifeTime !== null
    ) {
      failed = true
      dc.close()
      return
    }
    ch = dc
    dc.addEventListener('open', () => (opened = now()))
    dc.onmessage = (e) => {
      if (receiver) {
        receiver(e.data)
        return
      }
      if (
        typeof e.data !== 'string' ||
        e.data.length > 240000 ||
        inbox.length >= 8
      ) {
        failed = true
        dc.close()
      } else inbox.push(e.data)
      wake?.()
    }
    dc.onerror = () => {
      failed = true
    }
    dc.addEventListener('close', () => wake?.())
    dc.addEventListener('error', () => {
      failed = true
      wake?.()
    })
  }
  if (leader) attach(pc.createDataChannel(label, { ordered: true }))
  else pc.ondatachannel = (e) => attach(e.channel)
  async function localDescription() {
    await pc.setLocalDescription()
    if (!across) await until(() => pc.iceGatheringState === 'complete', 'ice')
    else {
      try {
        await until(
          () =>
            pc.iceGatheringState === 'complete' ||
            candidates(pc.localDescription.sdp).some(reflexive),
          'ice',
          14500,
        )
      } catch {
        throw Error(
          'gather-' +
            pc.iceGatheringState +
            '-' +
            [...new Set(codes)].join('-'),
        )
      }
    }
    local = pc.localDescription.toJSON()
    if (across) {
      // Exchange only genuine browser-gathered reflexive UDP candidates.
      const lines = local.sdp.split('\r\n')
      local.sdp = lines
        .filter((x) => !x.startsWith('a=candidate:') || reflexive(x))
        .join('\r\n')
      ok(
        candidates(local.sdp).length,
        'no-reflexive-' + [...new Set(codes)].join('-'),
      )
    }
    return { mode, pin, desc: local }
  }
  async function accept(s) {
    ok(
      !remote &&
        s.mode === mode &&
        s.pin !== pin &&
        /^[a-f0-9]{64}$/.test(s.pin) &&
        s.desc.type === (leader ? 'answer' : 'offer'),
      'invite',
    )
    ok(
      typeof s.desc.sdp === 'string' &&
        s.desc.sdp.length < 20000 &&
        s.desc.sdp.match(/^m=/gm)?.length === 1 &&
        /^m=application /m.test(s.desc.sdp),
      'sdp',
    )
    ok(
      s.desc.sdp.includes('a=fingerprint:sha-256') &&
        !/ typ relay/.test(s.desc.sdp) &&
        (across
          ? candidates(s.desc.sdp).length > 0 &&
            candidates(s.desc.sdp).every(reflexive)
          : !/ typ srflx/.test(s.desc.sdp)),
      'direct-only',
    )
    remote = s
    accepted = now()
    await pc.setRemoteDescription(s.desc)
  }
  const send = (k, x) => {
    const text = json([k, x])
    ok(
      ch.readyState === 'open' &&
        !failed &&
        text.length <= 240000 &&
        ch.bufferedAmount < 524288,
      'flow',
    )
    ch.send(text)
  }
  const receive = async (k) => {
    const live = () =>
      ok(!failed && !closed && ch.readyState === 'open', 'closed')
    live()
    ok(!wake, 'overlap')
    if (!inbox.length) {
      let timer
      try {
        await new Promise((resolve, reject) => {
          wake = resolve
          timer = setTimeout(() => reject(Error('missing-' + k)), 30000)
        })
      } finally {
        clearTimeout(timer)
        wake = undefined
      }
    }
    live()
    ok(inbox.length, 'missing-' + k)
    const f = parse(inbox.shift())
    ok(f.length === 2 && f[0] === k, 'frame')
    return f[1]
  }
  async function path() {
    const end = performance.now() + 2500
    for (;;) {
      ok(!failed && !closed && ch?.readyState === 'open', 'channel-closed')
      try {
        const p = await selected()
        ok(!failed && !closed && ch.readyState === 'open', 'channel-closed')
        return p
      } catch (e) {
        if (e.message !== 'stats-pending' || performance.now() >= end) throw e
        await wait(25)
      }
    }
  }
  async function selected() {
    const a = await pc.getStats()
    const t = [...a.values()].find(
      (r) => r.type === 'transport' && r.selectedCandidatePairId,
    )
    const pair = a.get(t?.selectedCandidatePairId)
    const l = a.get(pair?.localCandidateId),
      r = a.get(pair?.remoteCandidateId)
    first ??= {
      ...snapshot(),
      dtls: t?.dtlsState || 'absent',
      pair: pair?.state || 'absent',
      nominated: !!pair?.nominated,
      local: l?.candidateType || 'absent',
      remote: r?.candidateType || 'absent',
    }
    // A reported relay or TCP route is never a pending direct UDP route.
    for (const c of [l, r])
      if (c) ok(kinds.includes(c.candidateType) && c.protocol === 'udp', 'path')
    ok(
      t?.dtlsState === 'connected' &&
        pair?.state === 'succeeded' &&
        pair.nominated &&
        l &&
        r,
      'stats-pending',
    )
    const distinct =
      across &&
      candidates(local.sdp).every((x) =>
        candidates(remote.desc.sdp).every(
          (y) => x.split(' ')[4] !== y.split(' ')[4],
        ),
      )
    const matched =
      across &&
      candidates(remote.desc.sdp).some(
        (x) =>
          x.split(' ')[4] === r.address && Number(x.split(' ')[5]) === r.port,
      )
    if (across)
      ok(
        distinct && matched && ['srflx', 'prflx'].includes(r.candidateType),
        'cross',
      )
    else ok(l.candidateType === 'host' && r.candidateType === 'host', 'local')
    return {
      across,
      distinct,
      matched,
      local: l.candidateType,
      remote: r.candidateType,
      protocol: l.protocol,
      tx: pair.bytesSent,
      rx: pair.bytesReceived,
    }
  }
  return {
    offer() {
      ok(leader && !local, 'leader')
      return localDescription()
    },
    async answer(s) {
      ok(!leader, 'answer')
      await accept(s)
      return localDescription()
    },
    async confirm(s) {
      ok(leader, 'confirm')
      await accept(s)
      return true
    },
    async diagnostic(timeout = 20000) {
      // The old WebView2 runner took one stats sample on open and wrapped
      // all failures in edge-i-j. Keep that actual first outcome before retry.
      let prior = 'ok'
      try {
        await until(() => ch?.readyState === 'open', 'open', timeout)
        await selected()
      } catch (e) {
        prior = e.message === 'stats-pending' ? 'path' : e.message
        ok(['open', 'path', 'local', 'cross'].includes(prior), 'observer')
      }
      const initial = first || snapshot()
      let current = 'connected'
      try {
        await this.ready(prior === 'open' ? 200 : timeout)
      } catch (e) {
        current = e.message
        ok(
          [
            'open',
            'path',
            'cross',
            'local',
            'stats-pending',
            'channel-closed',
          ].includes(current),
          'state',
        )
      }
      return { initial, prior, current, final: snapshot() }
    },
    async ready(timeout = 20000) {
      await until(
        () => {
          ok(
            !failed &&
              !closed &&
              !['failed', 'closed'].includes(pc.connectionState) &&
              ch?.readyState !== 'closed',
            'channel-closed',
          )
          return ch?.readyState === 'open'
        },
        'open',
        timeout,
      )
      return path()
    },
    async edge() {
      ok(!done && local && remote && !closed, 'used')
      done = true
      const initial = await path()
      return {
        send,
        receive,
        initial,
        stats: path,
        finish: () => this.close(),
        lost: () =>
          ch.readyState === 'closed' ||
          ['failed', 'closed'].includes(pc.connectionState),
      }
    },
    async code() {
      ok(remote && local, 'invite')
      const link = [
        pin,
        local.sdp.match(/^a=fingerprint:sha-256 ([A-F0-9:]+)/im)[1],
      ]
      const peer = [
        remote.pin,
        remote.desc.sdp.match(/^a=fingerprint:sha-256 ([A-F0-9:]+)/im)[1],
      ]
      const fingerprint = await digest([
        label,
        ...(leader ? [link, peer] : [peer, link]),
      ])
      return fingerprint.slice(0, 24).match(/.{4}/g).join(' ')
    },
    async chat(show, lost) {
      ok(!done && local && remote && !closed, 'used')
      done = true
      const route = await path()
      const pins = leader ? [pin, remote.pin] : [remote.pin, pin]
      const group = '0x' + (await digest([label, pins]))
      const stop = () => {
        if (!closed) {
          failed = true
          lost()
        }
      }
      ch.onclose = ch.onerror = stop
      pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState))
          stop()
      }
      send('hello', role.card)
      const card = await receive('hello')
      ok((await digest([mode, card])) === remote.pin, 'pin')
      await role.bind(card)
      if (mode === 'private') await role.join(group, leader, send, receive)
      let sent = 0,
        read = 0,
        prevOut = group,
        prevIn = group,
        writing = false,
        pending = 0,
        serial = Promise.resolve()
      const live = () =>
        ok(!closed && !failed && ch.readyState === 'open', 'closed')
      const text = (s) =>
        ok(
          typeof s === 'string' && s.trim().length && enc(s).length <= 2048,
          'message',
        )
      async function process(raw) {
        live()
        const [kind, packet] = parse(raw)
        ok(kind === 'event', 'type')
        const event = await role.open(packet)
        const [ctx, value] = event
        ok(
          json(ctx) === json([label, group, remote.pin, read, prevIn]),
          'order',
        )
        text(value)
        prevIn = await digest(event)
        live()
        read++
        show(value)
      }
      receiver = (raw) => {
        if (closed || failed) return
        if (typeof raw !== 'string' || raw.length > 240000 || ++pending > 16)
          return stop()
        serial = serial
          .then(() => process(raw))
          .then(() => {
            pending--
          })
          .catch(stop)
      }
      for (const raw of inbox.splice(0)) receiver(raw)
      live()
      return {
        route,
        async post(value) {
          live()
          ok(!writing, 'busy')
          text(value)
          writing = true
          try {
            const event = [[label, group, pin, sent, prevOut], value]
            const packet = await role.seal(event)
            const id = await digest(event)
            live()
            send('event', packet)
            sent++
            prevOut = id
          } catch (e) {
            stop()
            throw e
          } finally {
            writing = false
          }
        },
      }
    },
    async run() {
      ok(!done && local && remote, 'used')
      done = true
      const before = await path()
      const pins = leader ? [pin, remote.pin] : [remote.pin, pin]
      const group = '0x' + (await digest([label, pins]))
      send('hello', role.card)
      const card = await receive('hello')
      ok((await digest([mode, card])) === remote.pin, 'pin')
      await role.bind(card)
      if (mode === 'private') await role.join(group, leader, send, receive)
      let last = group,
        sent = 0,
        reads = 0,
        rejected = 0
      const acceptEvent = async (packet, expected) => {
        const event = await role.open(packet)
        ok(
          json(event[0]) === json(expected) && /^[a-f0-9]{64}$/.test(event[1]),
          'order',
        )
        return event
      }
      const start = performance.now()
      for (let i = 0; i < 12; i++) {
        const context = [label, group, pins[i % 2], i, last]
        if ((i % 2 === 0) === leader) {
          const event = [context, random()]
          const sealed = await role.seal(event)
          if (mode === 'private')
            ok(!json(sealed).includes(event[1]), 'plaintext')
          send('event', sealed)
          last = await digest(event)
          sent++
        } else {
          const sealed = await receive('event')
          const event = await acceptEvent(sealed, context)
          last = await digest(event)
          reads++
          try {
            await acceptEvent(sealed, [label, group, pins[i % 2], i + 1, last])
          } catch {
            rejected++
          }
        }
      }
      ok(reads === 6 && sent === 6 && rejected === 6, 'count')
      send('end', last)
      ok((await receive('end')) === last, 'disagree')
      // A short signed exchange can complete within a single stats sample.
      // Fail on any unexpected frame or lost link while waiting for new counters.
      const untilFresh = performance.now() + 2500
      let after = await path()
      const firstFresh = after.tx > before.tx && after.rx > before.rx
      while (!(after.tx > before.tx && after.rx > before.rx)) {
        ok(
          !inbox.length && !failed && performance.now() < untilFresh,
          'path-count',
        )
        await wait(25)
        after = await path()
      }
      ok(!inbox.length && !failed, 'path-count')
      return {
        mode,
        sent,
        reads,
        rejected,
        firstFresh,
        elapsedMs: Math.ceil(performance.now() - start),
        head: last,
        path: { ...after, tx: after.tx - before.tx, rx: after.rx - before.rx },
      }
    },
    close() {
      if (!closed) {
        closed = true
        wake?.()
        ch?.close()
        pc.close()
        role.close()
      }
      return true
    },
  }
}

export function loadEngine(raw) {
  return (loaded ??= engine(raw))
}
export { until, publicRole, json, parse, ok, random, digest, wait, b64, enc }
