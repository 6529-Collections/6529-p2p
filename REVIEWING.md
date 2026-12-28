# Reviewing changes

The [6529 maintainers](https://github.com/orgs/6529-Collections/teams/6529-maintainers) review pull requests and control updates to `main`. A maintainer checks the diff and test evidence, resolves feedback and merges the reviewed revision through a pull request. One maintainer can merge their own change. The merge records the decision.

## Required checks

- **P2P checks** installs locked dependencies, builds the demo, runs the browser and protocol tests and verifies the recorded measurements.
- **writing** runs 6529 Writer against the changed lines using the [repository configuration](.6529-writer.json).
- **DCO** checks the sign-off on each commit.

Keep the branch current with `main`. Resolve all review conversations. The required checks apply to maintainers as well as other contributors.

## Automated review

[6529bot](.github/6529bot.yml) reviews eligible pull requests from contributors with write access. It can comment on correctness, security, untrusted input and language. A maintainer can request a review for other contributions. Automated comments are advisory. Check each claim against the code, the specification and a reproducible observation. Review budgets can limit which jobs run.

## Questions for protocol reviewers

1. When the same packet arrives directly and through a mailbox, what must the receiver persist before it acknowledges the packet? Can a crash cause a second application or a missing acknowledgement?
2. How should a member confirm the current group epoch after a partition? What evidence prevents a restored profile from reviving a revoked device?
3. Which identifiers let a relay correlate people across sessions? Which can the protocol remove without losing offline delivery?
4. Which parts of the [experimental MLS profile](specs/private.md) need another implementation to establish interoperability?
5. How should a Wave repair gaps when a forwarding neighbor stops responding in the middle of a burst?

Keep details of suspected vulnerabilities in [private reports](SECURITY.md).
