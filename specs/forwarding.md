# Forwarding messages in a Wave

## Identity and order

A sender assigns each message a sequence number within a Wave, mode and author device. A recipient can identify the same message after a route change. Concurrent authors advance independent histories. An application that requires a total order needs an additional rule.

The [experiment](../lab/sparse.mjs) constructs a Wave ID from a domain label, mode and the ordered commitments to the participants' identity cards. The roster stays fixed throughout each run. Each commitment is the SHA-256 digest of the JSON encoding of the mode, participant index and card in an array. The test controller distributes these commitments and exchanges WebRTC descriptions. Devices distribute their cards, public MLS KeyPackages for the private Wave and the MLS Welcome over peer connections. Each recipient verifies the commitments. Private recipients check the membership signature, negotiated suite, device list and epoch fingerprint. The controller is trusted to introduce the intended devices consistently. The participants use this format only inside the forwarding experiment. Existing direct, group repair and mailbox clients continue to use their original formats. A client must establish support for the new format before sending it.

## Batching

The [message format](../src/wave-batch.mjs) uses this ordered JSON array.

```text
["wave-batch-v1", wave, mode, author, first, previous, [text, ...]]
```

The Wave ID, author commitment and previous digest are lowercase 64-character hexadecimal strings. The mode is `public` or `private`. The first sequence number is zero. A batch contains one to eight consecutive messages by the same device. Each message contains 1 to 2,048 UTF-8 bytes. The serialized batch must fit in 3,500 bytes. A sender with a larger queue must split it into smaller batches. Because JSON escaping (for example quotes, backslashes or line feeds) expands serialized length and the header width varies with mode (`public` vs `private`) and sequence number digits, an individual message must satisfy both constraints together: a message under 2,048 raw UTF-8 bytes can still exceed 3,500 serialized bytes even when sent alone. Splitting a queue cannot fit a single message whose one-message batch exceeds 3,500 bytes, so applications should validate the serialized single-message batch before accepting a draft instead of silently splitting or truncating it.

The public sender signs the array with P-256. The private sender signs the serialized array with ML-DSA-65 in the existing Wave and epoch context, then encrypts it as one MLS application message. The private engine retains its padding buckets. All messages in the batch share authentication, retransmission and failure. A single message can go out immediately. The experiment supplies complete bursts and measures no waiting time for a queue to fill.

Each receiver initializes the previous digest to the Wave ID. For each accepted message it computes the following digest over the UTF-8 encoding of the JSON array, using ECMAScript JSON.stringify and the lowercase hexadecimal representation of the preceding digest.

```text
SHA-256(["wave-batch-v1", wave, mode, author, sequence, previous, text])
```

The digest therefore depends on the message sequence and contents. Regrouping the same ordered messages leaves it unchanged. A sender retries the original authenticated envelope byte for byte.

## Acceptance

A receiver serializes processing per author and checks current eligibility. It recognizes a cached packet by hashing the JSON array containing the Wave ID, mode, author and packet. An exact repeat returns the original local receipt with zero additional effects. This check happens before MLS decryption, since opening the same generation twice may fail. The experiment caches 64 receipts per author in memory.

On a cache miss the receiver authenticates the packet, rechecks eligibility and requires the exact next sequence number and predecessor. Any gap, conflicting predecessor, different author or change of context fails the check. A receipt records the author, next sequence number and resulting digest. It describes local acceptance. The controller independently compares a digest of all 300 author positions at the end of the burst.

The test stops if a peer or link fails during delivery. It does not repair a gap, persist an MLS transition, reconcile an author fork or recover an evicted receipt. The [Desktop integration plan](../docs/6529-integration.md) describes the storage and membership transitions required to extend this result across restarts.

## Distribution

The [test network](../lab/grid.mjs) arranges participants in a Cartesian product of cycles of lengths 4, 3, 5 and 5. Two participants are neighbors if they differ by one step in one cycle. Each participant has two neighbors per dimension. The first cycle connects the four regions. All other links stay within a region. The longest shortest path has seven hops.

Each participant first exchanges its own record in both directions around the regional cycle. At each subsequent dimension it forwards the records learned so far in both directions. A record can travel at most half the cycle length in either direction, rounded down. Two copies of the opposite record arrive in the four-member cycle. During message delivery the three-member cycle runs one extra step. The recipient sees the same records directly and via another neighbor. It checks equality before retaining a single copy for further forwarding. It also presents the nine extra records to the receiver after acceptance to verify that a replay returns the cached receipt.

The links use ordered WebRTC data channels. Each exchange declares its chunk count and transfers at most three chunks per acknowledgement window. The receiver checks source positions, frame lengths and window boundaries. All participants must complete each exchange. This schedule measures a synchronized burst with a known topology. Peers joining, leaving or pausing during a burst require a different scheduling and repair policy.
