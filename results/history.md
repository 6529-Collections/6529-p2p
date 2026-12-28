# Testing history

Three experiments show how a message can reach every member of a group. They ran from 25 to 28 December 2026. In a forwarding tree, each reader sent the message to a few others. In the relay experiments, servers kept a journal and distributed copies to subscribers. In the direct experiments, devices exchanged messages over WebRTC and could use other peers to store messages while a recipient was offline.

These experiments used synthetic identities and traffic. A delivery counted once per recipient, so one message could account for thousands of deliveries. The public load test checked the bytes and sequence at each subscriber. The encrypted group tests required each recipient to decrypt and authenticate its copy. The direct tests checked the route and the application receipt.

The [installed-client records](README.md), [regional mesh measurements](regional/README.md), [300-participant forwarding measurements](sparse/README.md) and [engine build receipts](engine/README.md) are available here. The earlier experiments are summaries of separate lab reports. The repository does not include their raw logs or a way to reproduce those deployments. We report failed attempts separately where the records distinguish them.

## Public message distribution

### Forwarding and bursts

On 25 December a single Windows machine ran 4,096 simulated peers connected by 4,095 loopback TCP links. Each peer forwarded to at most four children. Ten spaced messages and a burst of 16 produced 106,496 verified deliveries. Readers suppressed 33 duplicates. The 95th percentile time from the start of the burst to verification was 7.173 seconds. Separate recovery tests disconnected 64 leaves and interrupted a branch serving 1,365 readers.

The next five rounds used 8,000 readers and 7,999 links on one machine. Each round included 12 sequential messages, a burst of 16, a branch repair affecting 3,904 readers and recovery of 64 disconnected peers. Readers verified all 1,120,000 deliveries and discarded 195 injected duplicates.

A single-threaded baseline took 14.060 seconds at the 95th percentile of the burst. With 12 verification workers and ordered completion, the median of five burst p95s was 2.047 seconds. Peak process memory rose from 630 to 1,326 MiB. Loopback removed the network cost of sending between machines.

### Permissions and reconnects

An early reader rejected the new 180-day device permission even when the relay accepted the message. The revised reader also accepted the previous one-day format. The tests exercised expiry, withdrawal, revocation and lost registration replies. In a separate in-memory model, all 48,000 renewals succeeded across five staggered runs and one synchronized run. The renewal p95 rose from 223–224 ms to 3,008 ms when all devices renewed together.

Five fault trials paired Chromium with two Windows WebView2 clients. Each client retained 24 distinct messages per trial despite a lost acknowledgement and increasing delay on submission. The last trial enrolled another 7,997 simulated devices. Only three clients exchanged application messages.

A Desktop admission failed once under combined load. Later tests reproduced an obsolete ticket and a previous connection that remained half open. We corrected both conditions without establishing which, if either, caused the original failure.

| MySQL experiment | Observation |
| --- | --- |
| Five paced reconnect rounds on two machines | The clients completed 1,280 reconnects and 1,280 admissions after membership changes. |
| Five simultaneous reconnect rounds on 64 ports | All 8,000 clients recovered in 4.45–5.08 seconds per round. |
| First simultaneous reconnect attempt on one port | The Windows listener accepted 7,847 of 8,000 connections. |
| Five rounds on one port with accepts posted in advance | The clients completed all 40,000 reconnects. Individual rounds took 4.561–5.636 seconds. A separate revocation test rejected all 8,000 old subscriptions. |

Each of the final five rounds used one Linux Chromium client, two Windows Tauri development clients and 7,997 simulated WebSocket clients connecting over loopback. The result measures pressure on one listener. In a separate experiment across four regions, six application instances each checked 342 signed messages over 600.8 seconds. The 2,052 checks include each sender’s own copies.

## Six hours across four regions

On 27 December eight Linux hosts in Virginia, Oregon, Frankfurt and Singapore each ran a relay and 1,000 simulated WebSocket subscribers. A central controller recorded signed events in MySQL and sent one copy to each relay. The workload rotated among 384 synthetic publishers.

Over six hours the controller published 326,732 events. After recovery the subscribers accounted for all 2,613,856,000 expected deliveries, with no remaining gaps, duplicate entries or byte mismatches. These totals exclude 30 warm-up events. At least once, every subscriber was disconnected. All 8,000 were connected in 96.07% of one-second samples. The slowest reader fell as far as 4,130 events behind.

| Fault | Trials | Median recovery | Slowest recovery |
| --- | ---: | ---: | ---: |
| Disconnect every subscriber | 12 | 2.115 s | 2.471 s |
| Stop one regional relay process | 12 | 6.301 s | 6.923 s |
| Replace 160 subscribers | 12 | 1.423 s | 1.786 s |
| Shut down MySQL, wait 18 seconds and restart it | 3 | 25.573 s | 26.251 s |
| Lift a routing or rate restriction | 30 | 0.935 s | 33.846 s |

Recovery required every relay to report 1,000 connections and every subscriber to advance at least three events beyond the fault marker. Database recovery includes the shutdown and pause. For network restrictions the clock starts when the restriction ends.

The test introduced jitter, packet loss, stalled readers, rate limits, feed partitions and rerouting through another region. Rerouting retained the controller. One packet filter initially matched no traffic, so we repeated that case. One unplanned interruption to publishing remains unexplained.

We measured the time from the start of signing until the controller saw the last subscriber advance. The p95 histogram bucket ended at 750 ms for events started outside scheduled fault windows and at 120 seconds for the whole run. These measurements include the 30 warm-up events and the controller’s 500 ms sampling interval.

Separate client tests ran alongside the regional load. Chromium and two WebView2 clients checked 45 timeline entries across 15 messages. After a 139-second page freeze and broken socket, Chromium caught up on seven messages in 1.132 seconds. In a different run, a hidden Chromium tab received six Desktop messages over 89 seconds despite a disconnect. Neither test suspended the operating system.

## Encrypted groups

### Many independent conversations

The first encrypted workload distributed 8,000 devices across direct messages, groups and Waves. Four Web and Desktop clients ran on two machines. The other 7,996 devices formed 3,998 simulated pairs. The table reports the median time to reconnect all devices over five completed rounds per revision. The workloads changed between revisions, so the differences cannot be attributed to any single change.

| Revision | Median reconnect time | What the tests established |
| --- | ---: | --- |
| Initial encrypted workload | 2.954 s | A failed roster check could consume a single-use MLS KeyPackage. The device needed a fresh enrollment. |
| Atomic browser storage | 2.819 s | A stale tab could previously save ciphertext after another tab deleted the wrapping key. The revised client committed the key and sealed state in one versioned transaction. All 2,010 revoked access attempts failed. |
| Post-quantum application signatures | 9.692 s | The devices checked signed authorization, recovery and application messages. All 80,110 expected deliveries completed. |
| Shared OpenSSL verifier | 4.427 s | The revised verification path reduced the observed reconnect delay. |
| Native MLS authentication | 4.645 s | In four of five rounds the relay dispatched no messages during a batch of 400 replacements. |
| Independent progress during membership changes | 4.703 s | Unaffected conversations continued in all five rounds. The longest gap between relay dispatches during replacement was 133 ms. |

An earlier native authentication series stopped during the fourth round of direct-message replacement. It is excluded from the completed series. Ten recovery drills restored the signing journal from a second volume in a median of 425 ms. At least one copy survived each drill.

### One group with 8,000 members

In each round, one Linux Chromium client, one Windows WebView2 client and 7,998 simulated devices joined a single MLS group. Each device held its own keys. The simulated devices shared a validated public tree. The two application clients sent messages. One relay distributed the ciphertext. Each round used a fresh MySQL 8.0.46 database.

| Series | Workload over five rounds | Result |
| --- | --- | --- |
| Admission and reconnect | Web sent before a full disconnect and Desktop sent after recovery. | Recipients verified 79,990 deliveries. Median admission took 102.155 seconds and median verification across all recipients took 13.58 seconds per message. |
| Removal and rekey | Each group removed eight devices and continued with 7,992 members. | Recipients verified 239,810 deliveries and the relay denied 40 revoked reconnects. Median admission took 57.90 seconds. For the first two messages, median time to verification by all recipients fell to 979 ms. |
| Sustained traffic | Each group removed eight devices three times and finished with 7,976 members. | Recipients verified 4,868,590 deliveries across 610 messages. The relay denied 120 revoked reconnects and 15 stale packets. |

One preliminary attempt exceeded the five-minute host timeout. The completed series retained the cost of waiting for every member. Comparing the first removal in each round, the median time to update all remaining members fell from 168.94 to 48.84 seconds. Traffic and host contention differed between the series.

Across all 15 changes in the sustained workload the two application clients became ready in a median of 9.76 seconds. The full group took 46.74 seconds. The clients exchanged and verified 226 messages while other members were still updating their keys.

### Time in the send queue

Each application generated 60 requests to send per round at a target interval of three seconds. The harness allowed up to 16 unconfirmed broadcasts and waited for prior messages before starting the next removal. The following measurements cover the 600 timed messages and exclude ten initial recovery messages.

| Interval | Median | p95 | Maximum |
| --- | ---: | ---: | ---: |
| Waiting in the local send queue | 81.71 s | 134.28 s | 147.80 s |
| Transmission to the other application reading the message | 2.22 s | 2.91 s | 6.48 s |
| Request to send until the other application read the message, estimated | 83.97 s | 137.18 s | 150.09 s |
| Transmission to verification by every recipient | 10.23 s | 38.35 s | 44.75 s |

The estimate adds the queue age recorded on the sending client to the controller’s elapsed time for each message. The machines did not share a synchronized clock. The estimate excludes the short return from the queue call. The sender could therefore wait more than two minutes even when the message crossed the network in seconds.

To isolate the effect of group size we also ran one Windows-only trial at each of three sizes, keeping the message rate and removal schedule constant. At 300 and 1,500 members the queue drained quickly. At 8,000 members the queue dominated the time to delivery. These single-machine observations give no estimate of variation between runs.

| Starting members | Verified deliveries | Median time for both clients to update keys | p95 wait in queue | Estimated p95 from request to read |
| ---: | ---: | ---: | ---: | ---: |
| 300 | 34,318 | 0.23 s | 0.09 s | 0.16 s |
| 1,500 | 180,718 | 0.85 s | 0.25 s | 0.48 s |
| 8,000 | 973,718 | 3.76 s | 120.94 s | 122.49 s |

### Recovery on a second machine

Five separate drills restored the signer on Linux from a surviving snapshot after losing the Windows signer. During the sustained workload, ten signing-state failovers took a median of 2.19 seconds. The drills did not destroy every copy of the group state or restore a complete application from scratch.

## Direct connections and recovery

### Establishing a route

The first local trials exchanged signed public messages and MLS-encrypted private messages between Chromium and WebView2. A third participant then forwarded an event and helped the other two peers restore a direct link. The remaining two continued exchanging messages after the helper left.

We repeated these tests on separate Windows and Linux machines in different cloud networks in one region. Four completed runs recorded 296 group events across the two modes, including 240 after the helper disconnected. An earlier attempt failed to establish a connection between two Chromium participants on the same Linux host. One configuration used a local browser message channel between colocated tabs. That link provides no evidence of an independent network route.

In three subsequent runs per mode we deliberately dropped a signaling answer. Each mode recovered all three times and recorded 111 events, including 90 after the helper left.

Controlled Linux routers then introduced delay, randomized outbound ports and restricted inbound traffic. Both direct attempts timed out. The harness explicitly selected mailboxes, which delivered in both directions. Direct UDP resumed when the routers lifted the restrictions. Automatic route selection and field tests on residential and mobile networks remain open.

### Five rounds with two AI peers

A 6-hour, 58-minute run paired Linux Chromium and Windows WebView2 with a separate Rust process on each machine built from the 6529 AI networking library. The processes stored and forwarded messages. Both had to be online for deposit. We stopped both before measuring direct application traffic. The harness supplied initial invitations and pinned identities, and public STUN helped clients discover their network addresses.

Of 75 cycles, 72 succeeded on the first attempt. Three required a retry after a disconnect race, a Desktop startup timeout and a Linux driver exit. The following totals include only completed cycles.

| Workload | Observations |
| --- | --- |
| Offline delivery | Recipients applied 150 public and 150 private messages once each despite duplicate deposits and restarts. |
| Discovery and restart | The peers formed 740 links. The harness withheld 150 signaling answers, restarted peers 80 times with acknowledgements present and 60 times after message removal. |
| Three-member groups | Groups exchanged 1,369 public and 1,406 private events. In each cycle the two remaining members exchanged 30 messages after the helper stopped. |
| Direct round trips | The public p95 was 200 ms over 118,938 probes. The private p95 was 192 ms over 121,506 probes. Both include time waiting for the other client’s timer. |

### What failed and what changed

- **Desktop route verification.** WebView2 sometimes reported an open connection before the selected route appeared in its statistics. During the long run, 37 checks succeeded on the same link after a median wait of 52 ms and a maximum of 104 ms. The client now allows up to 2.5 seconds for the statistics to settle and still requires a qualifying route. The original failure log lost the detailed error, so the reproduction cannot establish its exact cause.
- **Disconnect ordering.** Delaying one participant by 350 ms reproduced a case where the helper disconnected before the other participants finished a step. The harness now waits for both endpoints to finish before disconnecting the helper.
- **Desktop startup.** The [port checks](desktop-ports.json) reproduced blocked navigation on ports 4045 and 6000 before any HTTP request reached the server. The development host excluded browser-restricted fallback ports.
- **Linux driver exit.** The [interruption tests](driver-exit.json) covered 40 interrupted calls. Ten completed writes survived without replay. The original exception was unavailable.
- **Discovery.** A mailbox changed the order of nested JSON fields, invalidating two signatures. The [regression test](../tests/discovery.cjs) checks two round trips with the signed serialized description and rejects 18 substitutions.

Five additional trials interrupted receipt writes and message or receipt deletion at 60 points. All 20 transfers ended with a matching sequence number and digest, a single application of each message and empty mailboxes. A restarted receiver could return its saved receipt without decrypting the same message a second time.

In a separate timing comparison over 40 measurement windows, the receiver either polled for data or woke when a frame arrived. With one shared pacing timer, notification reduced public p95 from 35 to 9 ms and private p95 from 59 to 35 ms. With independent timers, notification alone failed to improve p95. The timing method matters when comparing these probes with the longer run.

Five more trials combined route verification, durable cleanup and receiver notification. Across 80 AI links and 60 interruptions, both applications confirmed all 20 offline deliveries. The direct p95 was 7 ms over 2,654 public probes and 35 ms over 2,644 private probes. The third member joined from another browser on the Windows host. Each group exchanged 30 messages after that member stopped.

## Installed Web and Desktop clients

On 28 December we repeated five full rounds with each of two WebAssembly builds. The [original series](README.md) and [rebuilt series](rebuilt/README.md) used an installed Linux Chromium PWA and a Windows Tauri development build with WebView2 on different cloud networks in one region. Each round began with fresh profiles and reopened the same profiles after interruptions. All ten full rounds passed on the first attempt.

| Observation | [Original records](installed/summary.json) | [Rebuilt records](rebuilt/summary.json) |
| --- | ---: | ---: |
| Starts per application | 75 | 75 |
| Forced driver exits recovered | 10 | 10 |
| Interrupted pages | 10 | 10 |
| Links between AI peers | 80 | 80 |
| Interruptions during storage and cleanup | 60 | 60 |
| Queued messages applied once | 20 | 20 |
| Longest public outage | 605.352 s | 605.337 s |
| Longest private outage | 605.374 s | 605.337 s |
| Rediscoveries of an already paired device | 20 | 20 |
| Hidden application sessions | 20 | 20 |
| Group messages after the helper left | 150 of 185 | 150 of 185 |

In each round, each application queued one public and one private message for the other. For the longer outage, both applications and both mailbox processes stopped after deposit. A stored copy survived every interruption. No test recovered a message after the last copy disappeared.

For the [direct latency comparison](../README.md#direct-round-trip-latency), both mailbox processes stopped. The hidden clients verified the selected UDP paths and exchanged roughly one probe per second. The two longest observations in the original series occurred on Desktop in private rounds two and four. Neither recurred in the rebuilt series. The runs did not isolate their cause.

## Direct distribution across four regions

The three-peer experiment established that two members could continue after a third helped repair a broken connection. The [regional experiment](regional/README.md) tested concurrent senders with one browser per machine in four regions. The 24-member group had 276 direct links. The 48-member group had 1,128. Both used the same messaging engine as the installed trials but ran in headless Chromium on Linux.

## Reproduction and evidence

The first local rebuild exchanged authenticated private messages with the committed engine but produced different WebAssembly bytes. The [revised build procedure](../specs/reproduction.md#why-the-old-builds-differed) removed variation from dependency paths. [Five clean builds](engine/README.md) across the working checkout, a relocated copy and a fresh clone produced the same 2,474,124-byte module on the reference Windows toolchain. Each build also checked the normalized JavaScript bindings and tested message exchange in both directions.

| Command | What it checks |
| --- | --- |
| `npm run test:evidence` | The [auditor](../scripts/audit.mjs) recomputes counts, outage minimums and percentiles from ten redacted round records and checks the recorded engine build receipts. It also checks the [regional mesh](../scripts/regional-audit.mjs) and [forwarding measurements](../scripts/sparse-audit.mjs). |
| `npm run check` | The local suite checks signatures, discovery, driver recovery, the evidence records, the application example, browser exchanges, mailbox retries and three-peer repair. |
| `npm run test:engine` | With the [reference toolchain](engine/README.md), this builds the engine twice and compares the outputs with the pinned files. |

These commands cannot independently verify the original network topology or recover omitted logs. The [reproduction guide](../specs/reproduction.md#repeating-an-installed-client-run) describes the setup for a new installed-client experiment.
