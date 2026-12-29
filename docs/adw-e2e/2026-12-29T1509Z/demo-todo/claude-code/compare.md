# Compare demo-todo · claude-code: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-28T1738Z/demo-todo/claude-code`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-29T1509Z/demo-todo/claude-code`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| review:conventions | 5 | 4 | regression |
| review:architecture | 5 | 4 | regression |
| review:codeQuality | 4 | 3 | regression |

## What changed (fingerprint diff)

- `acceptance`: undefined → 97549d2cea98ef7abc75959a15e0cf270038ac38f90ed8d8cc55a6573c93469b
- `acp.@agentclientprotocol/claude-agent-acp`: undefined → 0.120.1
- `acp.@agentclientprotocol/codex-acp`: undefined → 2.18.0
- `acp.acpx`: undefined → 0.27.4
- `adw.sha`: 8c36f35e63f32e6ed7a3d2330523298db16dead2 → 3bba14c043f68bc9c38897f0ab1c8c370b77109f
- `answers`: undefined → dca541445ead21a970349348a23df81c19bf2862979507900d2abc1ba7a51ed1
- `ccusage`: 20.0.32 → undefined
- `code`: undefined → 3d40eaa1186258f02596b603535f926ad49f40e8a084136df532825144d006ec:80434a7cc300d27ed16c591c060326b9acf2ed4eccf9a879a1075369e7d95453:350a14eec41ec1574836ee1f62bdf4db0b5b2d694d7e7c478ca7cac6ac220d2d
- `code.agents`: c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68 → undefined
- `code.lib`: 52a8d0922fa893f701a840f06853306be55f2268b644584ea5b3ca327803cefe → undefined
- `config`: dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097 → 48f71bae03302e999fa5393ecc6ef8a1432f89e5dfa5ca34c462795feec3ca64
- `e2eSection`: undefined → e46044ccacda3609d484aed749d5b73ccda1add165e7307f1d3f80150ca334c6
- `harbor.acpx`: 0.11.2 → undefined
- `harbor.claudeCodeAcp`: 0.16.2 → undefined
- `harbor.codexAcp`: 1.12.0 → undefined
- `harbor.version`: 0.24.0 → undefined
- `image.e2e`: undefined → adw-e2e:31341e585ea4
- `image.harnessVersion`: 2.1.358 → undefined
- `image.id`: sha256:4d494faeffedb3416160d4ef4ad94865648c9876456054c593d8e97eafad1a45 → sha256:4a106eb60c407ca92b770efbae493ffad8c87237f3b9d154db8066f77d6aab02
- `image.inventory`: f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0 → undefined
- `image.ref`: ai-dev-workflow-node:latest → undefined
- `image.superpowers`: 522986dabe61efd8bee711a6ffe30df679cf6195 → undefined
- `language`: undefined → de
- `models.answerer`: undefined → claude-code/claude-sonnet-5-5
- `models.reasoningEffort`: undefined → null
- `models.review`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `models.simulatedUser`: claude-sonnet-5-5 → undefined
- `models.target`: claude-opus-5-5 → claude-code/claude-opus-5-5
- `models.verifier`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `roles.agent.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.agent.harness`: undefined → claude-code
- `roles.agent.model`: undefined → claude-opus-5-5
- `roles.answerer.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.answerer.harness`: undefined → claude-code
- `roles.answerer.model`: undefined → claude-sonnet-5-5
- `roles.review.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.review.harness`: undefined → claude-code
- `roles.review.model`: undefined → claude-sonnet-5-5
- `roles.verifier.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.verifier.harness`: undefined → claude-code
- `roles.verifier.model`: undefined → claude-sonnet-5-5
- `skill.includes`: 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583 → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:d700a07165ad57695e2cd9437d2d4763f1a2b5a33c60231ebbe8fb9d1397797b
- `superpowers`: undefined → 522986dabe61efd8bee711a6ffe30df679cf6195
- `task`: f222cceef1b7e7bc40c65a965ab06fddde9b066d03d2dad359090c2c5d849e60 → b07686f6382fa4e62c1a2bc748cc2c6d0e07db43ae0181af1db78135e68f110c
- `ticket`: undefined → 6de21da03db80a58ad97dde3a50fff76b3ec5527034d93199216f1a90180599b
- `verifierHash`: cf3025227114dde055f314cbef6378f4707483843b0e353bf61b3dbde93c1948 → 72e686b8cef8159b96f320c3136824d9f8b9027f3cd943899a66dfbb8497aa9a
