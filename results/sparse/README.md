# 300 participants with eight neighbors each

On 28 December 2026, 300 Chromium participants exchanged messages over 1,200 direct WebRTC links across four AWS regions. Five public rounds and five private rounds each began with new identities, a fresh Wave and new connections. In each private round all 300 participants joined a single MLS group.

The participants verified 4,754,100 remote message deliveries in each mode. Each browser also tested repeat delivery over different paths. In each mode, 48,600 repeated envelopes returned the original local receipt without applying another message. All 300 browsers agreed on the final positions of all 300 authors after each burst.

## What changed

A Wave with a direct link between every pair would require 44,850 connections for 300 participants. Each participant in this test kept eight direct neighbors. A message reached the rest of the Wave through up to seven hops. All forwarding took place on participants' machines. The network used 97.3% fewer connections than a full mesh of the same size. The comparison counts connections. Every recipient still needs a copy of each message.

The earlier private client signed and encrypted each update separately. A short message with both layers of authentication occupied the 16 KiB padding bucket even before transport encoding. Eight short updates from one author fit in the same bucket if the sender authenticates and encrypts them together. The [new envelope](../../specs/forwarding.md) preserves each message's sequence number. It leaves the MLS engine, signature algorithms and padding rules unchanged.

## Traffic and completion time

Every participant sent eight random 64-character strings while verifying 2,392 messages from the other 299 participants. Round one compared eight individually authenticated envelopes against one envelope carrying all eight messages. Both used the same links, forwarding schedule and number of application messages. Each workload used fresh content. We ran the batched case first.

| Mode | Envelopes per author | Median bytes sent per browser | p95 completion |
| --- | ---: | ---: | ---: |
| Public | 8 | 1,078,892 | 1.627 s |
| Public | 1 | 298,772 | 1.085 s |
| Private | 8 | 57,497,596 | 20.849 s |
| Private | 1 | 7,190,132 | 4.183 s |

Batching reduced aggregate bytes sent by **72.31% for public messages** and **87.5% for private messages** in that comparison. Each measurement includes forwarding. The percentages use the sum across all browsers. The single-message cost remains important. A single private message and a batch of eight each occupied 21,888 bytes as a serialized one-packet array in this workload. Batching helps when the same author already has several messages to send.

We repeated the single message and batched workloads in every round. Each row below combines 1,500 browser observations.

| Mode | Messages per author | Median bytes sent | Median completion | p95 completion | Slowest completion |
| --- | ---: | ---: | ---: | ---: | ---: |
| Public | 1 | 139,824 | 0.880 s | 1.015 s | 1.051 s |
| Public | 8 | 298,760 | 0.936 s | 1.074 s | 1.101 s |
| Private | 1 | 7,190,216 | 3.628 s | 4.057 s | 4.374 s |
| Private | 8 | 7,190,128 | 3.725 s | 4.171 s | 4.494 s |

Completion time starts before sealing and ends after the receiving browser has checked every author's packet, replayed the duplicate packets and computed its final history digest. It includes time waiting for neighbors. It excludes connection setup, admission, controller comparison, durable writes and any wait to fill the batch. This is a whole-burst completion time. Individual messages may arrive earlier. The browser reports bytes from the selected ICE candidate pairs, which can include protocol overhead and retransmission. These counters do not measure billed traffic.

### Regional and per-round variability

Grouping the ordered per-browser observations in [run-1.json](run-1.json) by the first grid coordinate (`id % 4` in [grid.mjs](../../lab/grid.mjs), 375 observations per region across five rounds, nearest-rank p95) shows how tail completion time varied across regions:

| Burst | Pooled p95 | Region 0 | Region 1 | Region 2 | Region 3 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Public 1x1 | 1,015 ms | 1,039 ms | 812 ms | 914 ms | 942 ms |
| Public 1x8 | 1,074 ms | 1,076 ms | 958 ms | 947 ms | 1,090 ms |
| Private 1x1 | 4,057 ms | 4,090 ms | 3,593 ms | 3,803 ms | 4,127 ms |
| Private 1x8 | 4,171 ms | 4,176 ms | 3,692 ms | 3,922 ms | 4,239 ms |

Per-round pooled private 1x8 p95 completion times were 4,183 ms, 4,153 ms, 4,212 ms, 4,145 ms and 4,129 ms. Because participants share hosts and the synchronized workload, these figures are not independent regional estimates and do not establish causation; the 1,500 pooled browser observations should not be treated as independent runs. Likewise, the 8x1 comparison came from round one only, so future churn or slow-peer experiments should retain a region-and-round breakdown alongside pooled p95 and repeat workloads in alternating order.

## Setup and failures

| Mode | Median link setup | Median membership setup | Links retried | Verified deliveries |
| --- | ---: | ---: | ---: | ---: |
| Public | 16.781 s | 1.431 s | 0 | 4,754,100 |
| Private | 16.895 s | 24.117 s | 0 | 4,754,100 |

Link setup includes invitation exchange, candidate gathering, connection and direct route checks. Membership setup includes card distribution and verification. For private Waves it also includes creating the MLS group, distributing the Welcome and verifying the full roster. Key generation precedes both timers.

An [earlier attempt](incomplete.json) completed the first public round. The browser at index 291 reported an error while answering a connection invitation during private setup. The diagnostic retained the phase and a generic error, so the cause remains unknown. No private messages were sent. We excluded that entire attempt. We expanded error classification and extended the existing link retry policy to cover missing ICE candidates.

A [second attempt](setup-stop.json) completed four rounds per mode. The fifth public round stopped while participant 130 was answering an invitation. The diagnostic again reported a generic error. The next controller retained outstanding browser calls until they settled and distinguished more browser and protocol failures. We excluded the second attempt from the totals as well. A subsequent successful run cannot identify the cause of either earlier stop.

The driver permits at most two retries per failed link during setup. Every link still has to pass the same route checks before use. The driver makes no recovery attempt during a burst.

## Method

- Each of 60 Linux machines hosted five isolated Chromium contexts. Northern Virginia, Oregon, Frankfurt and Singapore each hosted 15 machines across three availability zones. Two participants on the same machine never shared a direct edge. Participants on a host shared its CPU, network and failure risk.
- The [grid](../../lab/grid.mjs) gives each participant two neighbors in other regions and six in the same region. It distributes messages between regions first, then within each region. Every edge had to carry traffic in both directions. Browser checks required nominated UDP paths, distinct addresses and matching remote candidates. The test used Cloudflare STUN for discovery and rejected TURN.
- The [controller](../../lab/sparse.cjs) introduced browsers, supplied code, distributed identity commitments, started phases and checked observations. The [participants](../../lab/sparse.mjs) exchanged cards, membership material and application packets over their own data channels. The harness blocked other page requests and counted browser WebSockets.
- Each round used one single-message burst and one eight-message batch. Round one added the eight-envelope reference. For each mode, 300 authors sent 53 messages apiece across the five rounds. Each of the 15,900 messages had 299 remote recipients. A replay check counted one repeated envelope regardless of how many messages it contained.
- The topology deliberately delivered nine extra envelopes per browser for each envelope per author. Two of the nine reached a browser first from a direct neighbor and then by forwarding. The receiver checked repeats after processing the originals. Participants exchanged neither durable acknowledgements nor read receipts.

The experiment requires all members to stay online for the synchronized exchanges. It does not establish performance during churn, partition recovery, background suspension or delivery through an offline mailbox. It used headless Chromium 159.0.8154.6 on EC2. Installed Web and Desktop tests are documented [separately](../README.md).

## Reproduction and evidence

The [completed run](run-1.json) records per-browser counts, timings, traffic, per-burst consensus digests and source hashes. The [summary](summary.json) pins the original records. Run `npm run test:evidence` to check the records and recompute the tables. Percentiles use the nearest rank. The audit validates recorded observations. It cannot recreate a network path from a digest.

To repeat the experiment, use the [repository prerequisites](../../README.md#getting-started) and 60 isolated Playwright servers matching the lockfile. Supply a JSON array of their loopback WebSocket endpoints over a private pipe to standard input. Order the machines by repeating the four regions in the order above. The controller expects distinct ports and random 56-character lowercase hexadecimal endpoint paths. Use authenticated tunnels, unprivileged browser processes, encrypted temporary disks and automatic termination deadlines. Keep addresses and driver endpoints out of logs.

```sh
REGIONAL_RUN=1 node lab/sparse.cjs fresh-output.json 5 both
```

This command assumes the machines are already running. The operator provisions and retires them separately. AWS confirmed termination of all 60 machines, removal of their temporary volumes and cleanup of the three security groups created for this run.
