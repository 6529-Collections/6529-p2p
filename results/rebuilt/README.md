# Installed Web and Desktop with the reproducible engine

28 December 2026 · 10:35–11:46 UTC · Synthetic traffic · Private development builds

**Five of five full rounds passed on their first attempt.** The two applications recovered all 20 queued messages exactly once at the application layer. The longest outage measured 605.337 seconds in each mode. A separate short precheck is excluded.

[Summary and artifact hashes](summary.json) · [First series](../README.md) · [Rebuild receipts](../engine/README.md) · [Repeat the experiment](../../specs/reproduction.md#repeating-an-installed-client-run)

## Test conditions

A Windows Tauri development installation using WebView2 and an installed Chromium PWA on Linux ran on separate machines in different cloud networks in one region. Both installed packages contained the same verified engine and bindings. The harness supplied the initial invitations, pinned identities and test controls. No live accounts or production data were used.

Each machine ran an optional Rust peer built with the 6529 AI networking library. These peers stored and forwarded packets, then helped the paired devices rediscover each other. Both mailbox processes stopped before the direct probes. Each endpoint checked its actual selected UDP route and traffic in both directions. Public STUN provided address discovery. No hosted 6529 messaging service or TURN server carried the messages.

## Outages and recovery

| Record | Public outage | Private outage | Public / private probes | Group repair | Endpoint repair times |
| --- | ---: | ---: | ---: | --- | ---: |
| [1](round-1.json) | 125.344 s | 125.348 s | 146 / 148 | Private | 100 / 86 ms |
| [2](round-2.json) | 185.339 s | 185.361 s | 148 / 148 | Public | 99 / 97 ms |
| [3](round-3.json) | 245.354 s | 245.334 s | 146 / 148 | Private | 108 / 94 ms |
| [4](round-4.json) | 365.347 s | 365.336 s | 148 / 144 | Public | 99 / 97 ms |
| [5](round-5.json) | 605.337 s | 605.337 s | 148 / 148 | Private | 109 / 93 ms |

Each round used a fresh profile on each host. The same profile reopened after each restart within the round. Each mode queued one item per direction. The long interruption alternated direction by round and mode. Both applications and mailbox workers stopped after deposit. The timer includes the forced Linux driver restart. The opposite direction used a shorter interruption.

* 75 starts on each platform, with no extra Desktop launch required. Ten initial answers were deliberately dropped.
* 10 Linux worker exits and 10 interrupted browser evaluations recovered. The two peers established 80 mailbox links. Each of 20 deliveries survived repeated submission and the test injected 60 interruptions around receipt storage and removal.
* 20 successful rediscoveries of known peers. A stored copy survived each outage. The trial does not establish recovery from loss of every copy.
* 58 group negotiation sets, including 26 in the last round. No unqualified group link needed replacement. A third browser forwarded one event and helped reconnect the other two. They rejected the wrong context, confirmed the repaired link and exchanged 30 more messages after the helper disconnected. In total, 150 of 185 messages followed the disconnection. The repair timer excludes outage detection.

## Hidden-window round trips

Both applications stayed hidden and unfocused during 20 periods of at least 35 seconds. Measurements include route checks, verification and saving state. Both endpoints contribute samples. The test requested 300 ms spacing in rounds 1–4 and 175 ms in round 5. Actual hidden-window pacing remained around one exchange per second.

| Mode | Samples | Median | p95 | p99 | Maximum | First series p95 / max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Signed public | 736 | 6 ms | 9 ms | 10 ms | 23 ms | 8 / 18 ms |
| Encrypted private | 736 | 27 ms | 35 ms | 38 ms | 47 ms | 36 / 1,016 ms |

The earlier one-second private stalls did not recur. These runs cannot isolate their cause or show that changing the build layout fixed a timing problem. Home broadband, carrier NAT, device sleep, mobile background suspension and arbitrary peer discovery still require separate tests.

## Evidence and limits

The lab checked the raw logs and package pins before export. The temporary Linux instance terminated. A follow-up check found no active control sessions or tagged volumes. Machine identifiers, invitation data, network addresses, profiles and messages stay out of this repository.

The [projection script](../../scripts/project-round.py) accepts an original log, its controller SHA-256 and a new output path. Its allowlist also reproduced the earlier five redacted records byte for byte. Run `npm run test:evidence` to check the engine, projected file hashes, round identities, fault counts, offline durations, route observations and latency statistics. The local checker cannot authenticate private inputs or rerun the cloud topology. These are research results and do not constitute a product release.
