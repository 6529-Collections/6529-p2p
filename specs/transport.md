# Direct sessions and group repair

This describes the experimental wire format used by [direct.mjs](../src/direct.mjs) and [mesh.mjs](../src/mesh.mjs). Implementations should use disposable identities. The two-person UI, scripted group exercise and durable mailbox exercise have distinct session formats.

## Pairing

1. Both participants select the same mode and network. The offerer creates an ordered, reliable WebRTC DataChannel named `wave-direct-v1/<mode>`. Mode is `public` or `private`. A second channel, a wrong label, or any retransmission or packet lifetime limit fails the session.
2. Each side constructs a public identity card and computes its pin as lowercase hex SHA-256 of the UTF-8 encoding of `JSON.stringify([mode, card])`. The UI passes base64-encoded JSON invitations and answers containing `{mode, pin, desc}`. Each description carries the SDP type and body. Transfer each invitation privately through an authenticated path.
3. Require a single application media section, the opposite description type, a SHA-256 DTLS fingerprint, a different pin and no relay candidates. Local mode accepts host UDP only. Across networks, the lab explicitly opts in to STUN, offers IPv4 server-reflexive UDP candidates, and checks the nominated endpoint against the advertised address and port. The nominated pair must succeed and DTLS must connect. A transient missing statistics sample gets up to 2.5 seconds. A disallowed route fails.
4. Compare all six four-digit blocks. They are the first 24 hex characters of the SHA-256 digest of `[label, [offerPin, offerFingerprint], [answerPin, answerFingerprint]]` with each fingerprint in the SDP's colon-separated form. Stop on any difference. Each side sends its card and validates the other's card against its pin. This binds the session to the invitation. It supplies no independent proof of a 6529 account.

## Direct messages

The group handle is `0x` followed by the digest of `[label, [offerPin, answerPin]]`. The two send directions have independent counters starting at zero and previous digests starting at the group handle. Each event is `[[label, group, senderPin, sequence, previousDigest], text]`. Verify the expected context before advancing the digest to the hash of the complete event.

* Public cards contain a base64 raw P-256 verification key. Public packets are `[event, signature]` with ECDSA/SHA-256 over the serialized event. Public content has no group-level encryption.
* Private cards contain a root and a device grant. The [MLS profile](private.md) binds device and epoch. Private chat packets contain an encrypted application event.
* The UI wraps test strings as `["test", id, text]` and returns `["ack", id]` in a separate authenticated message. A locally displayed send is counted as confirmed only when the matching receipt arrives. The transport accepts up to 2,048 UTF-8 bytes of JSON-encoded text. The demo applies a shorter input limit.
* The UI retains up to 100 rows in memory. Leave closes the connection and clears the view. An offline mailbox is a separate experiment.

## Three peers

The scripted exercise gives each of three participants the same ordered commitments. The group identifier hashes `["mesh-lab-v1", mode, pins]`. Each author signs or encrypts `[mode, group, authorIndex, sequence, previousDigest, randomValue]`. The test prescribes one author per sequence. It does not resolve simultaneous writes or partitions.

After six messages the first and last peers lose their link. The middle peer relays message seven and two signed descriptions. Both descriptions commit to the old channel, current group and history tip. The answer additionally binds the offer digest. Both endpoints reject a deliberately incorrect context and compare the new link code. Only after the middle peer disconnects do the other two complete 30 further messages. Disconnecting a participant does not revoke that participant's membership.
