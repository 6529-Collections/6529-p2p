# Security policy

6529 P2P is experimental. Use disposable keys and synthetic conversations. The private group profile needs independent review and interoperability testing. Avoid using it for information that could put anyone at risk.

## Report a vulnerability

Use [GitHub's private reporting form](https://github.com/6529-Collections/6529-p2p/security/advisories/new). If you cannot use the form, send a private message to [@punk6529 on 6529.io](https://6529.io/punk6529). Keep the report out of public issues, pull requests and Waves.

Include the commit, runtime, affected mode, expected behavior and observed impact. A small local example using disposable identities helps maintainers reproduce the issue. Remove private keys, tokens, invitations, network addresses, profile data, conversation contents and identifying logs.

The maintainers review reports against the main branch. They coordinate a fix, regression test and disclosure with the reporter. This repository has no supported production release.

## Research boundaries

Test only on devices, accounts and networks you control or have permission to use. Prefer the local harness. External STUN discovery reveals network addresses. Keep test drivers on loopback and restrict access to the people running the experiment. Never submit live keys or a copy of a browser profile.

A problem with message confidentiality, sender authentication, key recovery, replay handling, membership enforcement or the test infrastructure belongs in a private report. For a public design question, open an issue without disclosing an exploitable defect.
