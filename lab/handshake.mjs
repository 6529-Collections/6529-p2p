// Internal Desktop lab only. Nothing else uses the replayable startup request.
export async function announceReady(fetchLocal, body) {
  for (let n = 0; n < 4; n++) {
    if (n)
      await new Promise((resolve) => setTimeout(resolve, 80 * 2 ** (n - 1)))
    const controller = new AbortController()
    const stop = setTimeout(() => controller.abort(), 1200)
    try {
      const r = await fetchLocal('/fixture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'error',
      })
      if ([502, 503, 504].includes(r.status)) continue
      if (!r.ok) throw Error('refused')
      if ((await r.json()) !== true) throw Error('malformed')
      return n + 1
    } catch (e) {
      if (!(e instanceof TypeError) && e.name !== 'AbortError') throw e
    } finally {
      clearTimeout(stop)
    }
  }
  throw Error('unavailable')
}
