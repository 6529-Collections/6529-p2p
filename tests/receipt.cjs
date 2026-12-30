"use strict";
// The browser check for the fix in #19: a delivery receipt that expires while
// the reader already has a reply queued. Two independent browser processes,
// real WebRTC and IndexedDB, a deterministic local mailbox test double.
// Without the fix the reader can never collect the repeated body: the pair is
// stuck for good. With it, the reader sends its saved receipt again and the
// exchange completes.
const { chromium } = require("playwright");
const { buildSync } = require("esbuild");
const { readFileSync } = require("node:fs");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const script = buildSync({
  entryPoints: ["src/recover.mjs"],
  bundle: true,
  globalName: "lab",
  write: false,
  platform: "browser",
  format: "iife",
}).outputFiles[0].text;
const wasm = readFileSync("src/engine.wasm");
function sorted(obj) {
  if (Array.isArray(obj)) return obj.map(sorted);
  if (!obj || typeof obj !== "object") return obj;
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .map((k) => [k, sorted(obj[k])]),
  );
}
async function trial(mode, browsers) {
  const mail = [new Map(), new Map()];
  let blocked = 0,
    expired = 0;
  const pages = await Promise.all(
    browsers.map(async (browser, i) => {
      const p = await browser.newPage({ serviceWorkers: "block" });
      const base = "http://127.0.0.1:" + (19930 + i);
      await p.route("**/*", async (route) => {
        const request = route.request();
        switch (request.url()) {
          case base + "/":
            return route.fulfill({
              contentType: "text/html",
              body: '<script src="/app.js"></script>',
            });
          case base + "/app.js":
            return route.fulfill({
              contentType: "application/javascript",
              body: script,
            });
          case base + "/engine.wasm":
            return route.fulfill({
              contentType: "application/wasm",
              body: wasm,
            });
          case base + "/wave-mail": {
            const { op, box, packet } = request.postDataJSON();
            assert.match(box, /^[0-9a-f]{64}$/);
            const dst = op === "put" ? mail[1 - i] : mail[i];
            let result;
            if (op === "get") result = dst.get(box) ?? null;
            else if (op === "ack") {
              assert(isDeepStrictEqual(packet, dst.get(box)));
              dst.delete(box);
              result = "removed";
            } else {
              assert.equal(op, "put");
              if (mode === "private")
                assert(!JSON.stringify(packet).includes("candidate:"));
              if (dst.has(box)) {
                assert(isDeepStrictEqual(packet, dst.get(box)));
                result = "duplicate";
              } else {
                dst.set(box, sorted(packet));
                result = "stored";
              }
            }
            return route.fulfill({
              contentType: "application/json",
              body: JSON.stringify(result),
            });
          }
          default:
            blocked++;
            return route.abort();
        }
      });
      await p.goto(base + "/");
      return p;
    }),
  );
  const open = (resume) =>
    Promise.all(
      pages.map(async (p, i) => {
        if (resume) await p.reload();
        return p.evaluate(
          async (a) => {
            window.peer = await lab.recover(...a);
            return peer.commitment();
          },
          [mode, i, resume, false],
        );
      }),
    );
  const call = (i, method, ...args) =>
    pages[i].evaluate(([f, ...a]) => peer[f](...a), [method, ...args]);
  const both = (...a) => Promise.all([0, 1].map((i) => call(i, ...a)));
  // 1. Pair the two devices.
  const pins = await open(false);
  assert.notEqual(pins[0], pins[1]);
  await call(0, "confirm", await call(1, "answer", await call(0, "offer")));
  assert.deepEqual(await both("prepare", 12000), ["connected", "connected"]);
  await both("setup", pins);
  // 2. Device 0 sends the first message; device 1 receives it and queues a reply.
  assert((await call(0, "enqueue")).queued);
  assert.equal(await call(0, "flush"), "stored");
  await call(1, "receive");
  assert((await call(1, "enqueue")).queued);
  const tip = (await call(1, "status")).tip;
  // 3. The body of device 0 expires while the reply of device 1 is queued.
  mail.forEach((m) => m.clear());
  expired++;
  // 4. Device 0 repeats its body. Device 1 sends its saved receipt again and
  //    collects the body, with its reply still queued.
  assert.equal((await call(1, "status")).queued, true);
  await call(0, "flush");
  await call(1, "receive");
  assert.equal((await call(1, "receive")).next, 1);
  // 5. The receipt reaches device 0, which confirms the read. The reply is
  //    delivered, and the pair goes on.
  const ack = await call(0, "confirmRead");
  assert.equal(ack.tip, tip);
  assert(!ack.queued && !ack.cleanup);
  await call(1, "flush");
  const reply = await call(0, "receive");
  assert.equal(reply.next, 2);
  // 6. Finish the exchange. Device 0 deposits the receipt for the reply when
  //    it received it; the mailbox test double already holds it. Device 1
  //    confirms the read and both cleanup intents drain. Both mailboxes end
  //    empty and the final tips agree: the whole exchange is confirmed on both
  //    devices.
  await call(1, "confirmRead");
  const done = await Promise.all([0, 1].map((i) => call(i, "status")));
  for (const s of done) assert(!s.queued && !s.cleanup);
  assert.deepEqual(
    done.map((s) => s.next),
    [2, 2],
  );
  assert.deepEqual(
    done.map((s) => s.tip),
    [done[0].tip, done[0].tip],
  );
  assert.deepEqual(
    mail.map((m) => m.size),
    [0, 0],
  );
  assert.equal(blocked, 0);
  await both("close");
  for (const p of pages) await p.context().close();
  console.log(
    mode,
    "PASS: an expired receipt beside a queued reply recovers in the browser",
  );
}
async function main() {
  const clients = [];
  try {
    for (let i = 0; i < 2; i++)
      clients.push(
        await chromium.launch({
          headless: true,
          args: ["--disable-background-networking"],
        }),
      );
    for (const mode of ["public", "private"]) await trial(mode, clients);
  } finally {
    await Promise.all(clients.map((b) => b.close()));
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
