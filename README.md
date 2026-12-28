# 6529 P2P

The purpose of 6529 P2P is to preserve the freedom to communicate and organize across generations, regardless of who holds power.

Bitcoin lets people transfer value online without the permission of a financial intermediary. Ethereum extends that principle to the execution of programs and agreements. The 6529 Network aims to extend it to human coordination.

6529 P2P implements messaging protocols for applications whose participants operate the network themselves. Peers can exchange signed public messages and end-to-end encrypted private messages, operate relays and store messages for one another.

The implementation is experimental. Use disposable identities and synthetic messages. See the [questions for reviewers](REVIEWING.md#questions-for-protocol-reviewers) and [security policy](SECURITY.md).

## Contents

1. [Introduction](#introduction)
2. [Technical architecture](#technical-architecture)
3. [Protocol](#protocol)
4. [Security and privacy](#security-and-privacy)
5. [Post-quantum cryptography](#post-quantum-cryptography)
6. [Application integration](#application-integration)
7. [Integration into 6529](#integration-into-6529)
8. [Getting started](#getting-started)
9. [Testing and performance](#testing-and-performance)
10. [Known limitations and open problems](#known-limitations-and-open-problems)
11. [Roadmap](#roadmap)
12. [Repository structure](#repository-structure)
13. [Contributing](#contributing)
14. [License](#license)

## Introduction

A community can put its treasury and voting rules on a blockchain and still depend on a single company to discuss how to spend the money. Whoever controls which proposals reach the community can influence the outcome of a vote without changing a single ballot.

Surveillance can affect a group's ability to organize long before anyone blocks a message. A record of who spoke to whom can reveal the membership of a political movement. An archive of private discussions can expose its plans, sources and internal disagreements. AI systems can search millions of conversations for patterns that once required teams of analysts to identify.

Communications infrastructure can outlast the institutions that built it. Governments change, companies change hands and intelligence agencies acquire new capabilities. A decision to collect and retain messages today gives future holders of those records power over people who may have trusted the original custodian.

### Public speech and private association

Public communication depends on the freedom to publish and redistribute information. If a distributor refuses to carry a signed statement, another peer can pass it on. Readers can verify the signature against the author's public key regardless of who delivered the copy.

Private communication depends on the freedom to choose who can read a message. End-to-end encryption lets a group entrust a relay with delivery while keeping the decryption keys on members' devices. A relay compelled to surrender its records can disclose stored ciphertext and any metadata it retained. It cannot hand over keys it never possessed.

These properties are independent. An encrypted service can still refuse delivery. A direct connection can still expose the participants' network addresses. The design goal is for people to choose their software, establish their own membership rules and change who carries their messages without losing their identities, their relationships or their history.

<a name="architecture"></a>

## Technical architecture

A Wave is a shared conversation. Each participating client is a **peer**. Two peers are **neighbors** when they share a direct connection. An **author** is the device that signed a message. When Alice sends a message to Bob through Carol, Bob receives bytes from Carol and verifies Alice's signature. This distinction lets participants change who carries their messages.

**Implemented today.** In the [four-region experiment](results/sparse/README.md), 300 Chromium peers distributed public and private messages over paths of up to seven hops. Each peer maintained eight direct connections and recognized repeated copies. A separate two-device protocol demonstrates durable delivery through mailboxes.

**Planned for 6529.** The Desktop design uses one message format and one persistent history across direct connections, forwarding peers and optional mailboxes. Participants could select 6529 AI nodes to store and forward packets. The two experiments use different session identifiers and ordering rules today. A running Wave cannot yet switch between them.

### Network topology

In the [300-peer experiment](specs/forwarding.md#distribution), every peer has six neighbors in its own region and two in other regions. The diagram follows one message through three neighboring devices in the same region. Each arrow shows a transmission over a bidirectional link. The remaining links are omitted.

```mermaid
flowchart LR
    A["Alice"] -->|"Original packet"| B["Bob"]
    A -->|"Same packet"| C["Carol"]
    C -->|"Forwarded copy"| B
```

The [forwarding schedule](lab/grid.mjs) places each peer on four rings of lengths 4, 3, 5 and 5. Each peer connects to the previous and next neighbor in each ring. The four-member rings span regions. The three-member rings produce the duplicate paths shown above.

This topology needs 1,200 direct connections. Connecting every pair of 300 devices would require 44,850. The saving comes at a cost. Each device forwards traffic for others, and the experiment waits for every exchange to finish. A stalled link can stop a burst. The schedule assumes a fixed membership and working links throughout the run.

### Protocol stack

The diagram follows an outgoing batch in the [Wave implementation](lab/sparse.mjs). Both modes use the same forwarding schedule. They differ in what another device must possess to read the packet.

```mermaid
flowchart TB
    App["Author device · 1 to 8 queued messages"]
    History["Wave, mode, author, first sequence, previous digest"]
    Public["Public · ECDSA P-256"]
    Private["Private · ML-DSA-65 + MLS"]
    Distribution["Forward the original packet between neighbors"]
    Link["Ordered, reliable WebRTC data channel"]
    Network["SCTP over DTLS over UDP"]
    App --> History
    History --> Public
    History --> Private
    Public --> Distribution
    Private --> Distribution
    Distribution --> Link --> Network
```

The [batch encoder](src/wave-batch.mjs) assigns consecutive positions to messages from one device. The [public implementation](src/direct.mjs) signs the batch. Anyone who obtains the public packet can read it. The [private client](src/client.mjs) binds the signature to the device and membership epoch, then passes the signed content to the [Rust MLS engine](native/mls-wasm/src/device.rs) compiled to WebAssembly. A membership epoch identifies a particular state of the group and its keys. Public and private sessions use separate keys and identifiers. If private verification fails, the client stops processing the message.

A WebRTC connection protects one hop. Each forwarding peer receives the packet on one connection and sends it over another. The author's signature survives every hop. In a private Wave, Messaging Layer Security (MLS) protects the content across the entire route. A group member such as Carol can read it because she holds the group keys. A mailbox outside the group can carry the ciphertext without those keys.

### Identity, discovery and connectivity

**First contact.** In the [two-device client](specs/transport.md#pairing), participants exchange an invitation and an answer through a channel they trust. Each contains a WebRTC session description and a hash of the sender's identity card. The participants compare a code derived from both card hashes and both DTLS fingerprints. The code binds the connection to the two identity cards. The application must still establish whose keys they are and whether those devices may participate.

**Group setup.** In the 300-peer experiment, a trusted controller distributes the ordered list of identity commitments and exchanges connection descriptions. The peers transfer identity cards over their own connections and check them against that list. In private mode each peer verifies the other devices' grants. The group creator verifies their MLS key packages. Joining members check the signed MLS Welcome against the expected roster and epoch. The controller coordinates the experiment. Message traffic travels between peers.

**Reachability.** The [direct client](src/direct.mjs) checks the UDP route that WebRTC selected. Local connections use host addresses. Across networks, peers can use STUN to learn the public address and port assigned by a network address translator (NAT). The client rejects TURN relay candidates. If neither endpoint can reach the other, this direct connection fails. Forwarding over an existing connection to a third participant is a separate application protocol.

**Reconnection.** Two previously paired devices can [rediscover each other](specs/mailbox.md#reconnection) through their chosen mailboxes. They authenticate fresh connection descriptions against their saved history. This requires reachable mailboxes and a shared history. Finding a new participant still requires an introduction.

### Message lifecycle and ordering

In the forwarding experiment a message has four identifying fields.

```text
(Wave ID, public or private mode, author device, sequence number)
```

Alice and Bob can both send message 42. Each has a separate sequence and a digest of the preceding history. Recipients can agree on both histories while displaying simultaneous messages in different orders. Applications that need a single order across authors must supply an additional rule.

The diagram shows two calls to Bob's [receiver](src/wave-batch.mjs) for Alice's message 42. Bob has already accepted her messages through 41. The experiment collects both copies during forwarding, then presents the duplicate to the receiver to check its behavior.

```mermaid
sequenceDiagram
    participant F as Bob's forwarding code
    participant R as Bob's receiver
    participant S as Local history for Alice
    F->>R: First copy of Alice's packet
    R->>R: Check eligibility and look up packet digest
    R->>R: Authenticate packet and recheck eligibility
    R->>S: Check sequence 42 and digest through 41
    S->>S: Set next to 43 and save receipt in RAM
    S-->>R: Updated position
    R-->>F: One message accepted
    F->>R: Same packet via Carol
    R->>R: Check eligibility and look up packet digest
    R-->>F: Cached receipt, no new messages
```

The receiver keeps the last 64 packet receipts per author in memory. It checks for an exact repeat before attempting MLS decryption because the first copy may already have consumed the corresponding message key. A new packet with a gap or a conflicting predecessor fails the history check. The receiver cannot yet fill a gap, reconcile conflicting histories or recover a receipt after a restart. A local receipt describes what Bob accepted. Alice still needs a reply to learn that Bob received the message.

### Offline delivery and recovery

The [mailbox experiment](specs/mailbox.md) uses two paired devices that take turns sending one outstanding item at a time. Each reads from its local [Rust mailbox node](ai/wave_mail.rs). Only deposits cross the link between nodes. The devices can communicate even if they are never online at the same time, provided a copy survives until retrieval.

```mermaid
sequenceDiagram
    participant A as Sender
    participant MA as Mailbox A
    participant MB as Mailbox B
    participant B as Recipient
    A->>MA: Deposit message
    MA->>MB: Store message
    Note over B: Recipient comes online
    B->>MB: Retrieve message
    MB-->>B: Return packet
    Note over B: Verify and commit
    B->>MB: Deposit signed receipt
    MB->>MA: Store receipt
    A->>MA: Retrieve receipt
    MA-->>A: Return receipt
```

The [recovery client](src/recover.mjs) saves the pending packet in IndexedDB before sending. On receipt, it commits the updated history, packet digest, signed receipt and cleanup work together. After a restart, the sender can retry the original packet and the recipient can return the saved receipt. Restoring the entire browser profile to an earlier version can also restore old keys and counters.

### What each experiment establishes

| Implementation | What works today | Boundary of the result |
| --- | --- | --- |
| [Direct messaging](src/direct.mjs) | Two devices send concurrently with a hash chain in each direction. | The demo keeps the session in memory. |
| [Group repair](src/mesh.mjs) | A third member forwards a message and signed connection descriptions. The other two resume direct delivery after it disconnects. | One member writes per turn. Disconnection leaves membership intact. |
| [Full mesh](lab/regional.mjs) | Every participant sends directly to every other participant. | All active participants must finish a batch before the next one begins. |
| [Wave forwarding](lab/sparse.mjs) | Each author advances independently over multiple routes. | The roster stays fixed and receipt state lives in memory. |
| [Mailbox delivery](src/recover.mjs) | Paired clients recover pending work and signed receipts after a restart. | The mailbox uses its own transcript and alternating turns. |

### Planned Desktop and AI integration

The [integration plan](docs/6529-integration.md) puts membership, message history and group keys on participants' devices. Each participant chooses which peers to connect to and which operators, if any, may hold packets for later delivery.

```mermaid
flowchart LR
    A["Alice's Desktop"] <-->|"Direct"| B["Bob's Desktop"]
    A <-->|"Local"| M["AI node A"]
    B <-->|"Local"| N["AI node B"]
    M <-->|"Packets and receipts"| N
```

Three changes would let Alice retry a direct message through a mailbox after Bob goes offline.

1. **Keep the Wave identity stable.** The experiment derives the Wave ID from a fixed roster. Desktop needs to verify membership changes under a stable Wave ID, including which devices may sign and which epoch applies to a delayed packet.
2. **Save the decision with the message.** Alice's device must save the signed packet before transmission. Bob's device must commit the message, author history, updated MLS state and receipt together. If Alice retries after a lost reply, Bob must be able to return the same receipt after restarting.
3. **Let participants replace the relay.** An operator may accept, delay or refuse a deposit. Desktop must be able to retry the same authenticated bytes through another authorized route. Each AI node needs rules for admission, capacity and retention. Its forwarding role requires no model inference.

An established direct connection can carry messages while the introduction service is unavailable. New devices still need a trusted introduction. A disconnected device cannot learn of a removal until an authenticated update reaches it. The [architecture guide](docs/architecture.md) traces which state survives each failure.

## Protocol

### Direct messages

A direct session derives its group identifier from the channel label and the ordered identity commitments of the two peers. The sender constructs the following event before signing it in public mode or signing and encrypting it in private mode.

```text
[[channelLabel, groupId, senderPin, sequence, previousDigest], text]
```

Each direction starts at sequence zero with the group identifier as its initial digest. The receiver authenticates the event and checks every field in the header against its expected state. It records the SHA-256 digest of the complete event, advances its sequence number and passes the text to the application. The [wire specification](specs/transport.md) defines the encodings and the public and private packet formats.

### Delivery and retries

The meaning of a successful operation depends on which participant acknowledged it.

| Observation | What the sender can conclude |
| --- | --- |
| `link.post(text)` resolves | The local endpoint submitted the event to its channel. Delivery is still unconfirmed. |
| The direct demo receives an authenticated `ack` for a pending ID | The remote demo handled the message in memory. It may lose that state on restart. |
| A mailbox returns `stored` or `duplicate` | The mailbox reports that it holds the packet. The recipient may still be offline. |
| The sender verifies a signed `delivered` receipt | The receiving device attests to the specific group, recipient, sequence and item digest. The reference receiver saves its state before publishing the receipt. |

The mailbox protocol handles a lost reply with the following sequence.

1. The sender persists the packet before attempting delivery. Until it verifies a receipt, it retains the same packet for retries.
2. The receiver verifies the packet and saves its updated history, the packet digest, a signed receipt and the pending cleanup work in one transaction.
3. If the packet arrives again, the receiver checks its digest and reuses the saved receipt. A different packet at the same position fails verification.
4. The sender clears its pending item only after verifying the receipt. Both devices can resume interrupted cleanup from saved state.

This prevents a retry from advancing the recipient's saved history twice while that state survives. An application that writes to another database must also make its own updates safe to retry. No receipt establishes that a person read the message.

## Security and privacy

### Threat model

The threat model includes governments, intelligence agencies, corporations and coalitions acting across jurisdictions. A government can compel several providers to act together. An attacker can compromise a service they all depend on. Even independently operated relays can share a hosting provider, a directory or a software distribution channel.

| Adversary capability | Protocol response and remaining exposure |
| --- | --- |
| Obtain a relay's stored messages | Private message bodies remain encrypted if the group keys stay secret. Public content, timing and packet sizes can be exposed. |
| Alter, substitute or replay packets | Endpoints verify the sender and expected history. These checks depend on an authenticated initial exchange and intact local state. |
| Observe traffic across networks | An observer may correlate IP addresses and timing to infer relationships. The protocols provide no anonymity guarantee. |
| Block discovery or compel relays to refuse service | Peers can continue exchanging messages over an established direct session while that session stays open. A new connection needs a working introduction or rediscovery path. |
| Compromise a device or distribute a malicious client | Software with access to plaintext can copy it before encryption or after decryption. The protocols assume participants control their endpoints. |

The implementation exercises a subset of this threat model with synthetic identities. It has yet to demonstrate resistance to coordinated censorship or surveillance at scale.

### Message protection

The pairing code binds keys to a session. Each deployment must separately authenticate accounts, authorize devices and distribute revocations.

| Property | Public sessions | Private sessions |
| --- | --- | --- |
| Authorship | The receiver verifies an ECDSA P-256 signature over the event. | The receiver verifies the MLS sender and a separate application signature bound to the device and group epoch. |
| Confidentiality | WebRTC protects the live connection. Anyone with the public application packet can read the content. | Messaging Layer Security (MLS) encrypts the application content for group members. A mailbox can store ciphertext without receiving a group key. |
| Metadata | Forwarders can observe the message, its size and timing. | Packet sizes, timing and mailbox receipt metadata remain observable. |

## Post-quantum cryptography

A private conversation may need to remain confidential for decades. An adversary can record encrypted traffic today in the hope that a future quantum computer will break the classical key exchange. A software upgrade years later cannot protect the copy the adversary already holds. This threat is known as **harvest now, decrypt later**.

Private sessions use **hybrid post-quantum key establishment**. The [experimental MLS profile](specs/private.md) combines ML-KEM-768 with X25519 so that breaking X25519 alone should be insufficient to recover the shared secret. MLS derives a fresh symmetric key for each application envelope from the group's secret state. The sender uses that key with ChaCha20-Poly1305 to encrypt the envelope. In the [forwarding experiment](specs/forwarding.md), a sender can put up to eight queued messages in one envelope. Those messages share a key and a signature.

| Function | Algorithm | Role in the protocol |
| --- | --- | --- |
| Key establishment | [ML-KEM-768](https://csrc.nist.gov/pubs/fips/203/final) + X25519 | Combines post-quantum and classical contributions to the shared secret. |
| Message encryption | ChaCha20-Poly1305 | Protects each private message with a symmetric key derived by MLS. |
| MLS authentication | [ML-DSA-44](https://csrc.nist.gov/pubs/fips/204/final) | Authenticates signed MLS protocol messages under the sender's MLS credential. |
| Application signatures | ML-DSA-65 | Binds the message text to the group, conversation type, membership epoch and authoring device. |
| Device authorization and recovery | [SLH-DSA-SHAKE-128s](https://csrc.nist.gov/pubs/fips/205/final) | The direct client uses separate keys to approve an initial device grant and authorize its replacement. |

The [sending client](src/client.mjs) signs the application message before passing it to [MLS](native/mls-wasm/src/device.rs) for encryption. The receiver verifies both the MLS sender and the application signature before releasing the text. A failed check stops processing. Private sessions never fall back to plaintext.

### What the tests establish

The [signature tests](tests/signatures.test.mjs) verify device approval, recovery and application signatures in both directions between the JavaScript implementation and OpenSSL. The [engine tests](results/engine/README.md) verify that the committed and rebuilt copies of the same MLS implementation can exchange private messages.

The [locally adapted OpenMLS cipher suite](specs/reproduction.md#check-the-webassembly-engine) still needs independent security review and interoperability testing with another MLS implementation. These tests do not establish post-quantum protection for the full network stack. Public messages still use classical ECDSA P-256 signatures.

## Application integration

The [direct module](src/direct.mjs) exposes a browser endpoint. The host application chooses the participants, authenticates the invitation exchange, defines the message format and decides when to acknowledge an update.

| Step | Interface |
| --- | --- |
| Create an endpoint | Call `endpoint(mode, leader, raw, across)` with one leader. Private mode requires the pinned MLS engine. |
| Pair the devices | Exchange the results of `offer()` and `answer(offer)`, then call `confirm(answer)` on the leader. Compare `code()` on both devices. |
| Open the session | Await `ready()` on each side and call `chat(onMessage, onLoss)` concurrently. |
| Exchange messages | Serialize calls to `link.post(text)` on each endpoint. The limit is 2,048 UTF-8 bytes after JSON encoding the string. |
| Close the session | Call `peer.close()`. A new direct session requires a new pairing. |

The receiver calls `onMessage` synchronously. If processing requires an asynchronous database write, the application must queue the work and wait for the transaction to commit before sending a persistence receipt.

The [runnable example](docs/application-guide.md#run-a-one-cell-replication-test) sends a cell edit from one browser to another. The second browser sets B7 to 42 in memory. The test inspects the cell and application count before allowing the receiver to reply. An implementation that simply echoes the edit would fail this check.

## Integration into 6529

The goal for the 6529 Network is for participants to operate their own Waves. Under the [integration plan](docs/6529-integration.md), each participant's device verifies authorship and membership and maintains its own history. Participants can run their own relays or select relays operated by others.

| Component | Intended role | Work remaining |
| --- | --- | --- |
| 6529 Desktop | Maintain peer connections, store conversation history and retry pending sends across restarts. | Bind device keys to authorized accounts and protect persistent state against loss and rollback. |
| 6529 AI | Let operators opt into forwarding packets and storing them temporarily for offline recipients. | Define admission, quotas, retention and operator recovery. The [Rust mailbox example](ai/wave_mail.rs) uses the networking library without running an AI model. |
| 6529.io | Let browser users participate directly while the page can run. | Integrate the browser endpoint with Wave membership, local storage and the application's connection lifecycle. |
| 6529 Mobile | Resume from saved state when the operating system permits network access. | Test suspension, wakeup, battery cost and transitions between cellular and Wi-Fi networks. |

The installed-client runs used an external harness for initial pairing and public STUN for address discovery. The clients exchanged traffic directly after rediscovery with both mailbox processes stopped. Independent enrollment, membership updates and credential recovery still require design and testing.

## Getting started

The protocols are under development. Use disposable identities and synthetic data. With Node.js 24.16 or later and npm, run these commands from the repository root to build the standalone browser demo.

```sh
npm ci --ignore-scripts
npm run build
```

### Try it

1. Open `dist/Direct-Lab.html` in two separate Chromium profiles on the same computer. The file includes the WebAssembly engine and requires no web server. Select **Public • signed** and **Local only** in both profiles.
2. In A, select **Create invitation**. In B, select **Answer invitation**. Transfer A's invitation to B and B's answer to A through a trusted private channel. Keep both values out of logs, issues and screenshots.
3. Compare all six blocks of the safety code. If any block differs, reset both sides. If they agree, select **The codes match** on both sides within 30 seconds of each other.
4. Wait for **Direct UDP** on both sides. Select **Send a test message** once in each profile. Each profile should show one sent message, one received message and one verified receipt.
5. Select **Leave** and verify that the conversation clears. Reset both sides and repeat with **Private • MLS**.

To try two devices on separate networks, select **Different networks** on both. This contacts Cloudflare's STUN service and may expose your IP address to the service and the remote peer. Some networks block direct UDP. The demo stops if it cannot establish a qualifying route.

### Run the checks

The local suite requires Chromium and working local UDP. It uses synthetic identities and a temporary mailbox. You can run it without cloud credentials or a 6529 account.

```sh
npx playwright install chromium
npm run check
```

| Command | Coverage |
| --- | --- |
| `npm test` | Signatures, device grants, membership updates, discovery, startup, forwarding and duplicate delivery |
| `npm run test:example` | The application guide's two-browser spreadsheet example |
| `npm run test:driver` | Worker exits before and after a write |
| `npm run test:browser` | Direct delivery, page reloads, mailbox retries and rediscovery |
| `npm run test:mesh` | Three-member forwarding, link repair and traffic after the helper leaves the network |
| `npm run test:evidence` | Engine and record digests, round totals and latency percentiles |

The optional `npm run test:engine` command builds the MLS engine twice from source and compares the binaries and normalized bindings with the committed versions. See the [toolchain and reproduction instructions](specs/reproduction.md) for that check, the Rust mailbox and the installed-client setup.

## Testing and performance

Two experiments connected a Wave across four regions. In the full mesh, 48 participants each connected directly to the other 47. In the [larger experiment](results/sparse/README.md), 300 participants each connected to eight neighbors. Those neighbors forwarded messages to the rest of the Wave. The two networks used 1,128 and 1,200 simultaneous WebRTC connections respectively.

| Experiment | What we measured |
| --- | --- |
| [Forwarding across four regions](results/sparse/README.md) | Five rounds per mode with 300 participants verified 4,754,100 remote deliveries in each mode. Each participant connected to eight neighbors. |
| [Direct delivery across four regions](results/regional/README.md) | Groups of 24 and 48 browsers verified 777,600 deliveries across 20 rounds. In two additional runs the browsers verified 185,472 deliveries without controller scheduling. All 36 survivors independently identified the 12 participants who had disconnected. |
| [Direct connections and recovery](results/history.md#direct-connections-and-recovery) | In a run lasting nearly seven hours, peers recovered 300 queued messages across 75 cycles. Three cycles required a retry. In a separate restrictive NAT test, both direct connections failed and the clients used mailboxes. |
| [Installed Web and Desktop clients](results/history.md#installed-web-and-desktop-clients) | Across two five-round series, recipients applied all 40 queued messages once each despite 120 interruptions. At least one copy survived each interruption. In the group tests, two peers exchanged 300 further messages after the third peer disconnected. |
| [Public message distribution](results/history.md#public-message-distribution) | Five rounds with 8,000 simulated readers on one machine verified 1,120,000 deliveries. In a separate MySQL experiment, 8,000 clients reconnected through one port in 4.56–5.64 seconds per round. |
| [Six hours across four regions](results/history.md#six-hours-across-four-regions) | Eight relays served 8,000 simulated subscribers. All subscribers eventually received all 326,732 signed events. At one point the slowest subscriber fell 4,130 events behind. |
| [Encrypted groups](results/history.md#encrypted-groups) | Five rounds began with 8,000 members in one group. Recipients verified 4,868,590 deliveries across 15 membership changes. Updating the keys of every remaining member took a median of 46.74 seconds. |

In the 48-browser mesh, each author sent eight messages to all 47 neighbors while receiving and verifying the other authors’ messages. The 95th percentile time to complete this batch was 257 ms for signed public messages and 3.56 seconds for encrypted private messages. Median traffic sent per browser was 116 KB and 8.82 MB respectively.

In the 300-participant experiment, sending eight short messages from one author in a single authenticated envelope reduced aggregate outbound traffic by 87.5% for private Waves and 72.3% for public Waves. We measured this against eight separate envelopes on the same network in the first round. Each participant received and verified 2,392 messages from the other 299 authors in each case. Private traffic fell from 57.50 MB to 7.19 MB per participant at the median. Sending a single private message still incurs the cost of a padded envelope.

A complete history at the end of a test says little about how long people waited. During repeated removals from an encrypted group, the 95th percentile time from transmission until the other client read the message was 2.91 seconds. Including the time a message spent in the local send queue raised the estimate to 137.18 seconds.

### Direct round-trip latency

On 28 December 2026 we ran the same installed-client experiment with the original and rebuilt WebAssembly engines. An installed Chromium PWA on Linux and a Windows Tauri development build using WebView2 ran on separate cloud networks in one region. Both mailbox processes stopped before measurement. Both application windows were hidden and unfocused. Each probe included route checks, verification and local storage.

| Engine | Mode | Samples | Median | p95 | p99 | Maximum |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Original](results/README.md) | Signed public | 738 | 6 ms | 8 ms | 10 ms | 18 ms |
| [Rebuilt](results/rebuilt/README.md) | Signed public | 736 | 6 ms | 9 ms | 10 ms | 23 ms |
| [Original](results/README.md) | Encrypted private | 728 | 28 ms | 36 ms | 44 ms | 1,016 ms |
| [Rebuilt](results/rebuilt/README.md) | Encrypted private | 736 | 27 ms | 35 ms | 38 ms | 47 ms |

The clients exchanged roughly one probe per second. These runs establish neither maximum throughput nor delivery during device sleep. Two private Desktop probes took 1,016 ms in the original series. We have not identified the cause or established that rebuilding the engine resolved it.

The [testing history](results/history.md) explains the workloads, failure cases and limits of each comparison. The [auditor](scripts/audit.mjs) recomputes the installed-client, full mesh and forwarding results from the records in this repository. The earlier load tests are documented from separate lab reports. The [build report](results/engine/README.md) documents five byte-identical WebAssembly builds and the interoperability checks between engines.

## Known limitations and open problems

- **Reachability.** Two devices behind restrictive NATs may have no usable direct route. The installed runs did not cover residential broadband, cellular networks or mobile suspension.
- **Delivery.** If a mailbox discards the last copy before the recipient retrieves it, the message is lost. The Rust example limits each store to 32 files and checks for files at least 20 minutes old when handling requests.
- **Concurrent updates.** The mailbox and group protocols prescribe the next author. They cannot merge two histories that advanced independently during a partition.
- **Revocation and recovery.** An isolated device cannot learn about a removal until it receives an authenticated update. Restoring an old browser profile can also restore old keys and counters. A deployment needs an independent way to detect rollback.
- **Scale and operator cost.** A full mesh of `n` members requires `n(n−1)/2` connections. With eight neighbors each, 300 participants can exchange messages over 1,200 links. They still have to forward other authors' traffic. The next question is how to keep a slow or disconnected neighbor from holding up the group.

## Roadmap

The first priority is to preserve one logical conversation across routes. The following milestones describe what a successful implementation must demonstrate.

1. **Retry across routes.** Deliver an update directly, lose the receipt, restart the sender and retry through a mailbox. The receiver must return the original result without applying the update again. Reusing the same operation ID with different content must fail.
2. **Verify independence from a common provider.** Have participants run their own nodes and exchange messages while hosted services are available. Verify which systems actually handle discovery, authorization and delivery. Then disconnect the hosted services, restart both clients and repeat. Record every remaining dependency and what happens when authorization expires.
3. **Test independent networks.** Repeat the public and private exchanges across home broadband, cellular and restrictive NATs. Include failed attempts in connection rates and measure delivery after device sleep and network changes.
4. **Recover group state.** Remove a device during a partition, rotate the group keys and restore an older profile. Verify that stale state cannot authorize new messages or decrypt subsequent group traffic.
5. **Measure the cost of participation.** Increase group size and churn while recording time to receipt, per-device traffic, relay storage and recovery time after losing a peer.

## Repository structure

| Path | Responsibility |
| --- | --- |
| [`src/wave-batch.mjs`](src/wave-batch.mjs), [`lab/grid.mjs`](lab/grid.mjs) | Message identity, duplicate receipts and forwarding between neighbors |
| [`src/direct.mjs`](src/direct.mjs), [`src/mesh.mjs`](src/mesh.mjs), [`src/recover.mjs`](src/recover.mjs) | Direct sessions, group repair and mailbox recovery |
| [`src/client.mjs`](src/client.mjs), [`src/pq.mjs`](src/pq.mjs), [`src/membership.mjs`](src/membership.mjs) | Private sessions, device authorization and membership update framing |
| [`native/mls-wasm/`](native/mls-wasm/) | Rust MLS implementation and locked dependencies |
| [`ai/`](ai/), [`desktop/`](desktop/) | Rust mailbox example, process adapter and Desktop origin patch |
| [`demo/`](demo/), [`lab/`](lab/), [`tests/`](tests/) | Browser interface, process supervision and executable tests |
| [`docs/`](docs/), [`specs/`](specs/) | Architecture, application integration, wire formats and reproduction procedures |
| [`scripts/`](scripts/), [`results/`](results/) | Build tools, evidence checks and recorded observations |

## Contributing

We welcome independent review of the protocol and implementation. The [review guide](REVIEWING.md) lists questions about delivery, membership, metadata and interoperability. Report suspected vulnerabilities [privately](SECURITY.md). Read the [contribution guide](CONTRIBUTING.md) before opening a pull request.

For a protocol change, describe the state transition you are changing and how a peer running the previous version will behave. Update the relevant specification and include a test that exercises the failure case. For a performance claim, include the source revision, topology, workload, failures and measurements needed to reproduce it.

Run `npm run check` before opening a pull request. Use synthetic identities and redact addresses, pairing data, keys and message contents from shared records. Keep changes to public and private behavior independently testable.

## License

The [Apache License, Version 2.0](LICENSE) covers the original work in this repository. The [MLS device](native/mls-wasm/LICENSE) retains its MIT license. See [licenses and source provenance](THIRD_PARTY.md) for the remaining components.
