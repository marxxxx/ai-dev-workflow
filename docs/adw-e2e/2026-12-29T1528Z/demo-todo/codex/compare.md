# Compare demo-todo · codex: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-28T1029Z/demo-todo/codex`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-29T1528Z/demo-todo/codex`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| review:requirements | 5 | 4 | regression |
| review:tests | 5 | 4 | regression |
| median:agent | 758 | 1,255 | regression |

## What changed (fingerprint diff)

- `acceptance`: undefined → 97549d2cea98ef7abc75959a15e0cf270038ac38f90ed8d8cc55a6573c93469b
- `acp.@agentclientprotocol/claude-agent-acp`: undefined → 0.120.1
- `acp.@agentclientprotocol/codex-acp`: undefined → 2.18.0
- `acp.acpx`: undefined → 0.27.4
- `adw.sha`: c046cf5196a461ed5cdbd17ef61b33a5c00a9f5b → 3bba14c043f68bc9c38897f0ab1c8c370b77109f
- `answers`: undefined → b2b89ff4ede987eed452cfa7382d7cd33d1462098beb81b0fd2c24d73ae6d069
- `ccusage`: 20.0.32 → undefined
- `code`: undefined → 3710b121e3d23f510676d65d130494f5d1dd417117669926475d636fd4c7d384:11a2854f823ab19fa2808beb3c8828a30b23556d6ebea0836361e2e9f3b4aace:9c2ac118d96eadfae90088efe61396ff8f3125a86d51ab97d6e8ced26067814d
- `code.agents`: c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68 → undefined
- `code.lib`: 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a → undefined
- `config`: dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097 → 33c21eb054842f805b72980cce4be0e65fd2986379a2ce8c7739ea6f81aaed65
- `e2eSection`: undefined → e46044ccacda3609d484aed749d5b73ccda1add165e7307f1d3f80150ca334c6
- `harbor.acpx`: 0.11.2 → undefined
- `harbor.claudeCodeAcp`: 0.16.2 → undefined
- `harbor.codexAcp`: 1.12.0 → undefined
- `harbor.version`: 0.24.0 → undefined
- `image.e2e`: undefined → adw-e2e:1ebd045a5118
- `image.harnessVersion`: 0.180.0 → undefined
- `image.id`: sha256:4d494faeffedb3416160d4ef4ad94865648c9876456054c593d8e97eafad1a45 → sha256:ef2174520db7c21ebfd241ad1f55b3f9bcfa9958acbab13f0764f3dbe3fbd389
- `image.inventory`: f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0 → undefined
- `image.ref`: ai-dev-workflow-node:latest → undefined
- `image.superpowers`: 522986dabe61efd8bee711a6ffe30df679cf6195 → undefined
- `language`: undefined → de
- `models.answerer`: undefined → claude-code/claude-sonnet-5-5
- `models.reasoningEffort`: undefined → high
- `models.review`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `models.simulatedUser`: claude-sonnet-5-5 → undefined
- `models.target`: openai/gpt-6.1-sol → codex/openai/gpt-6.1-sol
- `models.verifier`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `roles.agent.cliVersion`: undefined → codex-cli 0.180.0
- `roles.agent.harness`: undefined → codex
- `roles.agent.model`: undefined → openai/gpt-6.1-sol
- `roles.answerer.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.answerer.harness`: undefined → claude-code
- `roles.answerer.model`: undefined → claude-sonnet-5-5
- `roles.review.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.review.harness`: undefined → claude-code
- `roles.review.model`: undefined → claude-sonnet-5-5
- `roles.verifier.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.verifier.harness`: undefined → claude-code
- `roles.verifier.model`: undefined → claude-sonnet-5-5
- `skill.claude`: null → 17e9de9256f7b4d772cf39c5166ec777e64546d3f53fb516e2f11c7643e05a59
- `skill.codex`: 80a491be009018b302854e95785d23bfb1c6ac7b5927977d26b025a2074e15c1 → f3486514246d5d6ecdadb6936877b930d275736f7a928ddc9374c4b0e7517234
- `skill.includes`: 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583 → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:d700a07165ad57695e2cd9437d2d4763f1a2b5a33c60231ebbe8fb9d1397797b
- `superpowers`: undefined → 522986dabe61efd8bee711a6ffe30df679cf6195
- `task`: 4f73e26db1c3d4cc7c12d3e61c12a2c3ef1613be86e5f2a2de7da759db0def35 → b07686f6382fa4e62c1a2bc748cc2c6d0e07db43ae0181af1db78135e68f110c
- `ticket`: undefined → 6de21da03db80a58ad97dde3a50fff76b3ec5527034d93199216f1a90180599b
- `verifierHash`: cf3025227114dde055f314cbef6378f4707483843b0e353bf61b3dbde93c1948 → 72e686b8cef8159b96f320c3136824d9f8b9027f3cd943899a66dfbb8497aa9a
