# Contributing to 6529 P2P

Start with a concrete observation. Describe the state of each participant before the change and the evidence each has afterward. For a proposed protocol change, include the effect on older clients and the failure case the change addresses.

## Before opening a pull request

1. Check the [security policy](SECURITY.md). Report suspected vulnerabilities privately.
2. Use a topic branch based on current `main`. Keep each change small enough to review independently.
3. Follow the [setup instructions](README.md#getting-started). Run `npm run check` and include the result. If you change the MLS engine or bindings, follow the [rebuild procedure](specs/reproduction.md).
4. Sign off every commit with `git commit -s` to certify the [Developer Certificate of Origin](https://developercertificate.org/). Use an email address you are comfortable publishing.
5. Open a pull request and explain what changed. Link the relevant issue or specification and describe any limits on the result.

## Experiments

Use disposable identities. Report the exact source, topology, workload, number of attempts, latency definition and failure conditions. Preserve failed runs separately. Remove credentials, addresses, control endpoints, pairing data and private content from every artifact. Explain how another person can reproduce the result.

Keep public and private behavior independently testable. Describe what a relay can learn, how a change affects existing members and how a recipient detects a repeated or missing message.

## Documentation

Write in complete sentences. Keep each prose paragraph on a single physical line and let the reader's window wrap it. Preserve tables, diagrams, lists and code. Use the terminology in the specification. Distinguish observations from proposed behavior.

## Review

The [review process](REVIEWING.md) covers code ownership, automated checks and maintainer decisions. Contributions follow the [code of conduct](CODE_OF_CONDUCT.md) and the [license terms](THIRD_PARTY.md).
