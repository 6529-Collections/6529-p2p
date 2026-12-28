# Private Wave experiment

The test implementation creates a separate MLS group for each private conversation. A transport peer receives no decryption capability merely by carrying packets. Public and private sessions use separate keys, formats, storage names and group identifiers. Failure to verify a private message ends the operation. There is no plaintext fallback.

## Test device and authority

[Device bindings](../src/client.mjs) use an experimental OpenMLS profile. The lab assigns suite code `0x0020` to ML-KEM-768 with X25519, ChaCha20-Poly1305, SHA-384 and ML-DSA-44. The build adapts two typed identifiers in the pinned OpenMLS traits crate. Native MLS credentials and the additional application signatures have separate roles. This draft profile is not a claim of standard interoperability, a security audit or end-to-end post-quantum protection of every network layer.

The [application profile](../src/pq.mjs) domain is `6529.private.native.draft09.v2`. In direct mode the test device generates an SLH-DSA-SHAKE-128s approval authority and a separate recovery authority. A grant binds a scope, generation, previous grant, identity, device key, ML-DSA-65 public key and expiry. A replacement must verify against the prior grant and recovery authority. The synthetic root lifetime is one hour. The test-only load issuer must never authorize a live user.

The lab uses a trusted exchange of the initial card commitment. Local verification of a self-generated card cannot establish service identity, a globally current authorization, or revocation during a partition. Those decisions require an independently trusted enrollment protocol.

## Message and membership checks

The creator verifies a signed key package, initializes the roster and sends a signed MLS welcome. Recipients validate group metadata, suite and expected membership before accepting. The direct chat also checks the signed epoch and epoch fingerprint. The application signs a context containing the group, conversation kind, epoch, epoch fingerprint, author device and text before MLS encryption. The receiver verifies the MLS result and the application signature before handing text to the caller.

The separate [fragment codec](../src/membership.mjs) frames a serialized membership update for one approved recipient. The plan fixes the transfer ID, group, sender, recipient and epoch. Fragments are ordered, at most 32,768 characters of printable ASCII each. The total is bounded at 1 MiB. A SHA-384 digest covers the complete plan and body. A partial update expires after 15 seconds. A valid transfer still requires MLS verification before application.

## Before real use

* Define a protected device store, revocation authority and rollback-resistant checkpoint per group. An IndexedDB counter alone does not prevent a restored older snapshot.
* Test cross-version migration, recovery and removal with an independent implementation. Current two- and three-person sessions do not prove partition-safe rekey or historical confidentiality after compromise.
* Review key custody, recipients' ability to copy content, recovery policy and metadata exposure. Do not use real messages, production credentials or wallet keys.
