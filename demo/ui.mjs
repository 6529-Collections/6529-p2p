import { endpoint } from '../src/direct.mjs'
const el = (id) => document.getElementById(id)
const visible = (id, v) => {
  el(id).hidden = !v
}
const status = (text) => {
  el('status').textContent = text
}
let mode,
  leader,
  peer,
  session,
  ended = false
const report = {
  version: 1,
  route: 'none',
  result: 'pairing',
  sent: 0,
  received: 0,
  confirmed: 0,
}
const pending = new Map()
let posted = Promise.resolve()
function update() {
  visible('proof', true)
  el('summary').textContent = [
    report.mode,
    report.route === 'udp' ? 'Direct UDP' : 'No direct route',
    report.result,
  ].join(' · ')
  el('counts').textContent =
    report.sent +
    ' sent · ' +
    report.confirmed +
    ' verified receipts · ' +
    report.received +
    ' received'
  el('evidence').value = JSON.stringify(report)
}
el('report').onclick = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(report))
    el('copyState').textContent = ' Copied'
  } catch {
    visible('evidence', true)
    el('evidence').select()
  }
}
const guard = (f) => async (e) => {
  try {
    e.currentTarget.disabled = true
    await f()
  } catch (e) {
    report.result = [
      'open',
      'ice',
      'path',
      'closed',
      'channel-closed',
      'stats-pending',
      'cross',
      'local',
    ].includes(e.message)
      ? 'failed-' + e.message
      : 'failed'
    stop()
  }
}
function stop() {
  if (ended) return
  if (report.result === 'connected') report.result = 'closed'
  else if (report.result === 'pairing') report.result = 'incomplete'
  if (mode) update()
  ended = true
  peer?.close()
  session = null
  for (const name of ['pair', 'start', 'chat', 'check']) visible(name, false)
  for (const name of ['in', 'out', 'text', 'safety', 'messages']) {
    el(name).textContent = ''
    el(name).value = ''
  }
  status('Session closed. Reset to pair again.')
}
window.addEventListener('pagehide', stop)
el('leave').onclick = () => {
  stop()
  location.reload()
}
el('end').onclick = stop
el('copy').onclick = async () => {
  el('out').select()
  try {
    await navigator.clipboard.writeText(el('out').value)
    el('copy').textContent = 'Copied'
  } catch {
    el('copy').textContent = 'Selected • copy manually'
  }
}
function output(title, v) {
  el('outTitle').textContent = title
  el('out').value = btoa(JSON.stringify(v))
  visible('outbox', true)
}
async function start(initiator) {
  leader = initiator
  mode = el('mode').value
  visible('start', false)
  status('Preparing this device…')
  report.mode = mode
  report.network = el('network').value
  peer = await endpoint(
    mode,
    leader,
    mode === 'private' ? window.wasmBytes : undefined,
    report.network === 'internet',
  )
  if (leader) output('Send this invitation to your peer.', await peer.offer())
  el('inTitle').textContent = leader
    ? 'Paste their answer here.'
    : 'Paste their invitation here.'
  visible('pair', true)
  visible('inbox', true)
  status('Waiting for pairing details.')
}
el('offer').onclick = guard(() => start(true))
el('answer').onclick = guard(() => start(false))
el('accept').onclick = guard(async () => {
  const val = el('in').value.trim()
  if (val.length > 35000) throw Error('size')
  const data = JSON.parse(atob(val))
  visible('inbox', false)
  if (leader) {
    await peer.confirm(data)
    visible('pair', false)
  } else output('Send this answer back to your peer.', await peer.answer(data))
  el('safety').textContent = await peer.code()
  status('Check the safety code before continuing.')
  visible('check', true)
})
function message(text, mine) {
  if (ended) return
  const row = document.createElement('div')
  if (mine) row.className = 'mine'
  row.textContent = text
  const all = el('messages')
  all.append(row)
  if (all.childElementCount > 100) all.firstChild.remove()
  all.scrollTop = all.scrollHeight
}
function send(value) {
  const next = posted.then(async () => {
    if (ended || !session) throw Error('closed')
    await session.post(JSON.stringify(value))
  })
  posted = next.catch(() => {})
  return next
}
function receive(raw) {
  const packet = JSON.parse(raw)
  if (!Array.isArray(packet)) throw Error('packet')
  const [kind, k, t] = packet
  if (kind === 'ack' && packet.length === 2 && pending.has(k)) {
    pending.delete(k)
    report.confirmed++
    update()
    return
  }
  if (
    kind !== 'test' ||
    packet.length !== 3 ||
    typeof t !== 'string' ||
    typeof k !== 'string' ||
    k.length !== 36
  )
    throw Error('item')
  message(t, false)
  report.received++
  update()
  send(['ack', k]).catch(stop)
}
el('confirm').onclick = guard(async () => {
  visible('pair', false)
  visible('check', false)
  status('Waiting for the other device…')
  await peer.ready()
  session = await peer.chat(receive, stop)
  report.result = 'connected'
  report.route = session.route.protocol
  report.remoteCandidate = session.route.remote
  update()
  if (ended) return
  status(
    (mode === 'private' ? 'Private • MLS' : 'Public • signed') +
      ' · Direct UDP · Both online',
  )
  visible('chat', true)
  el('text').focus()
})
el('post').onclick = guard(async () => {
  const value = el('text').value.trim()
  if (value) {
    const k = crypto.randomUUID()
    pending.set(k, true)
    await send(['test', k, value])
    report.sent++
    update()
    message(value, true)
    if (el('text').value.trim() === value) el('text').value = ''
  }
  el('post').disabled = false
  el('text').focus()
})
el('probe').onclick = () => {
  if (el('post').disabled) return
  el('text').value = 'Test ' + (report.sent + 1)
  el('post').click()
}
el('text').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) el('post').click()
}
