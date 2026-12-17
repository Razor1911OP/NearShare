# Contributing to NearShare

Use the [development setup](README.md#development) and branch from the relevant development branch. Use a descriptive branch name such as `fix/android-inbox` and a commit subject that describes the change. Preserve published commit history and keep commits small enough to review.

Before opening a pull request, run type checking, the protocol and history suites, and a static build. For changes to the Android bridge, also run the Android unit tests. For transfer changes, exercise interruption, resume and digest verification in an isolated inbox. Report the platforms tested and the remaining checks.

Follow the surrounding code style. Keep session state in the existing transport provider, API handlers role-scoped, and transfer progress tied to acknowledged bytes. Preserve older inbox manifests and user data. Design passes should cover light and dark themes, keyboard and touch input, reduced motion, and readable error states. Aim for 48 CSS pixel touch targets in touch layouts.

Start an issue for larger changes and explain the user-facing outcome. Use the pull request checklist and keep access tokens, pairing payloads and private paths out of fixtures and screenshots. Send security reports through the [private reporting channel](SECURITY.md).
