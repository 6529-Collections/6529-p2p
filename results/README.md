# Test results

The reports cover installed applications, group communication and reproducible builds. Each report identifies the workload and the evidence available for review.

[Forwarding with 300 participants](sparse/README.md) · [Direct delivery across four regions](regional/README.md) · [Testing history](history.md) · [Reproducible engine builds and controls](engine/README.md)

## Eight neighbors per participant, 28 December 2026

The [forwarding experiment](sparse/README.md) connected 300 browser participants on 60 machines across four regions. Recipients verified each author and compared the same message arriving by different paths. The report separates connection setup, group admission, message traffic and repeated deliveries.

## Rebuilt engine · 28 December 2026, 10:35–11:46 UTC

[Five more installed-client rounds](rebuilt/README.md) tested the rebuilt engine on separate Windows and Linux machines. Both modes passed outages up to 605 seconds. The original records below are unchanged.

## Original five installed-client rounds · 28 December 2026, 07:48–08:59 UTC

**All five full attempts passed.** These were development clients running synthetic conversations between an installed Chromium PWA on Ubuntu 24.04 and a Windows Tauri debug host with WebView2. They used separate cloud machines, public addresses and VPCs in one region. Each round started with clean profiles and reopened those profiles within the round.

| Record | Public outage | Private outage | Public probes | Private probes | Group repair |
| --- | ---: | ---: | ---: | ---: | --- |
| [1](installed/round-1.json) | 125.351 s | 125.360 s | 148 | 146 | Private |
| [2](installed/round-2.json) | 185.354 s | 185.355 s | 148 | 142 | Public |
| [3](installed/round-3.json) | 245.356 s | 245.348 s | 148 | 148 | Private |
| [4](installed/round-4.json) | 365.364 s | 365.363 s | 148 | 144 | Public |
| [5](installed/round-5.json) | 605.352 s | 605.374 s | 146 | 148 | Private |

[Aggregate results](installed/summary.json) · [Verification code](../scripts/audit.mjs)

**Delivery.** Each mode queued one item per direction in every round. When a peer was unavailable, the sender persisted the item, restarted and deposited it with the recipient's AI peer. For the longer outage shown above, both applications and both AI peers stopped after deposit. The time includes restarting the Linux worker. The reverse direction used a shorter restart. All 20 items were delivered once at the application level despite resubmission and 60 interruptions around storage and receipt operations. The test required a surviving stored copy.

**Connectivity.** The runs recorded 80 AI peer links and 20 successful rediscoveries of already paired devices. The AI processes then stopped. Both clients confirmed direct UDP paths. No hosted 6529 API, Wave relay or TURN server carried the messages. The harness provided initial invitations, test control and peer pins. Public STUN was available for address discovery.

**Background.** Both clients were hidden and unfocused during 20 sessions of at least 35 seconds. Counts include both endpoints. A probe includes verification, route statistics and state storage. The observed pace fell to about one exchange per second despite requested intervals of 175–300 ms.

| Mode | Probes | Median | p95 | p99 | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| Signed public | 738 | 6 ms | 8 ms | 10 ms | 18 ms |
| Encrypted private | 728 | 28 ms | 36 ms | 44 ms | 1,016 ms |

Two private Desktop observations lasted 1,016 ms, both at step 28 in rounds 2 and 4. Their cause remains unresolved. These results do not establish delivery during laptop sleep or mobile suspension.

**Repair.** A third Chromium participant forwarded a message and helped the two endpoints rebuild a dropped link. Across the five groups, 150 of 185 messages followed that participant's disconnection. All 58 negotiation sets completed without link replacement in these installed runs. Losing a connection did not remove a member from the group.

**Startup and failures.** There were 75 starts per client, 10 forced worker exits and 10 page interruptions. Earlier diagnostics are excluded from the five full rounds.

* [Port precheck](desktop-ports.json) reproduced blocked navigation on 4045 and 6000 with zero HTTP requests. The Desktop patch excludes 14 browser-restricted fallback ports. An already pinned blocked origin needs deliberate recovery. The historical Rust web-server suite passed 43 tests.
* [Driver precheck](driver-exit.json) covered 40 interrupted calls and retained 10 completed writes with zero replay. The original Linux exception was unavailable. The new supervisor isolates the failure, but the exact original cause remains unconfirmed.
* Discovery failed twice when a mailbox reordered nested JSON. The regression now signs the serialized description, accepts two round trips and rejects 18 alterations.

Run `npm run test:evidence` to check the per-round observations, outage minimums, message totals and percentiles. Each `source` is the SHA-256 of a retained private source log. The check compares that identifier to the summary and recomputes the published aggregates. It cannot authenticate omitted raw logs or independently prove network topology. Addresses, profile data, control traffic, infrastructure inputs and executable packages are excluded.

## Rechecks of this repository

The original Windows run used Node 24.16.0 and Chromium 159.0.8154.6. The local suite passed seven unit tests, discovery, driver interruption, the evidence audit and the experiments below.

| Experiment | Result |
| --- | --- |
| Browser demo | 12 of 12 verified receipts per mode across two Chromium processes |
| Mailbox | Both modes recovered a lost response, reloaded, deduplicated and reconnected in both directions |
| Local group | 37 messages per mode, including 30 after the helper disconnected |

The local mesh run replaced three unqualified links before application traffic. Local ICE selection can vary. The test reports each replacement and fails if it cannot establish a qualifying path. Separately, two Rust AI processes on loopback passed the mailbox checks. [Rebuilding the engine](../specs/reproduction.md) matched the JS bindings and passed message exchange with the retained engine. The initial builds differed byte for byte. The [corrected build procedure](../specs/reproduction.md#why-the-old-builds-differed) now enforces equality with the replacement engine.

## Other experiments with different topologies

**Restrictive NAT, 27 December.** Controlled Linux routers added delay and randomized outbound ports. Both direct paths timed out with restrictive filtering. Selected AI mailboxes carried traffic in both directions and direct UDP resumed when the routers allowed it. The harness selected this path explicitly. Residential routers, carrier NAT and phones still need field tests.

**Encrypted group scale.** Five earlier relay-backed MySQL 8.0.46 runs each started one group of 8,000 devices. Two real clients ran on separate machines and 7,998 devices were simulated. All 4,868,590 expected recipient deliveries across 610 messages verified. Each round removed eight devices three times. Across 15 changes the median full rekey time was 46.74 seconds. These figures measure a different system with a relay. They do not measure the capacity of direct P2P. This summary is historical context and is outside the five-round evidence audit.
