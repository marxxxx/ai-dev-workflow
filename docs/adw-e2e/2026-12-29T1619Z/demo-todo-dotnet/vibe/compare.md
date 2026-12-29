# Compare demo-todo-dotnet · vibe: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-27T1338Z/demo-todo-dotnet/vibe`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-29T1619Z/demo-todo-dotnet/vibe`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| review:requirements | 5 | 4 | regression |
| review:scope | 4 | 3 | regression |
| review:tests | 3 | 4 | improvement |

## What changed (fingerprint diff)

- `acceptance`: undefined → 97549d2cea98ef7abc75959a15e0cf270038ac38f90ed8d8cc55a6573c93469b
- `acp.@agentclientprotocol/claude-agent-acp`: undefined → 0.120.1
- `acp.@agentclientprotocol/codex-acp`: undefined → 2.18.0
- `acp.acpx`: undefined → 0.27.4
- `adw.sha`: 26be3356a149086aa67a7cd561eb39318172c9ba → 64b7ad30418a8b4964814e5bcb269673f8df3b5c
- `answers`: undefined → b2b89ff4ede987eed452cfa7382d7cd33d1462098beb81b0fd2c24d73ae6d069
- `ccusage`: 20.0.32 → undefined
- `code`: undefined → 3710b121e3d23f510676d65d130494f5d1dd417117669926475d636fd4c7d384:11a2854f823ab19fa2808beb3c8828a30b23556d6ebea0836361e2e9f3b4aace:9c2ac118d96eadfae90088efe61396ff8f3125a86d51ab97d6e8ced26067814d
- `code.agents`: c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68 → undefined
- `code.lib`: 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a → undefined
- `config`: dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097 → 0a7d6c805b16538515eef065f01eeb0ad107d400c3877861c93c0a187b99514c
- `e2eSection`: undefined → 2bc735055634c0e2290874d659d6789ec7e137da6bc6e4edb7f82f2f7b0758e8
- `harbor.acpx`: 0.11.2 → undefined
- `harbor.claudeCodeAcp`: 0.16.2 → undefined
- `harbor.codexAcp`: 1.12.0 → undefined
- `harbor.version`: 0.24.0 → undefined
- `image.e2e`: undefined → adw-e2e:41364f2adce0
- `image.harnessVersion`: 3.2.9 → undefined
- `image.id`: sha256:684f55df526c29d4ebdbc34c687e002991eabd7bdb2d3ab2ee3ba1011afd1b53 → sha256:f028b64dd15b856092d6d5f19f7d2367583ec5943c6e82c2e909795b70c560a3
- `image.inventory`: f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0 → undefined
- `image.ref`: ai-dev-workflow-dotnet:latest → undefined
- `image.superpowers`: 522986dabe61efd8bee711a6ffe30df679cf6195 → undefined
- `language`: undefined → de
- `models.answerer`: undefined → claude-code/claude-sonnet-5-5
- `models.reasoningEffort`: undefined → null
- `models.review`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `models.simulatedUser`: claude-sonnet-5-5 → undefined
- `models.target`: mistral-large-4-0 → vibe/mistral-large-4-0
- `models.verifier`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `roles.agent.cliVersion`: undefined → vibe 3.2.9
- `roles.agent.harness`: undefined → vibe
- `roles.agent.model`: undefined → mistral-large-4-0
- `roles.answerer.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.answerer.harness`: undefined → claude-code
- `roles.answerer.model`: undefined → claude-sonnet-5-5
- `roles.review.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.review.harness`: undefined → claude-code
- `roles.review.model`: undefined → claude-sonnet-5-5
- `roles.verifier.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.verifier.harness`: undefined → claude-code
- `roles.verifier.model`: undefined → claude-sonnet-5-5
- `skill.claude`: null → 0098a3815cbaf03da082997d95b525d8548e0a3fa50ca8e01ba067af6ba36840
- `skill.includes`: 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583 → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:d700a07165ad57695e2cd9437d2d4763f1a2b5a33c60231ebbe8fb9d1397797b
- `skill.vibe`: 80a491be009018b302854e95785d23bfb1c6ac7b5927977d26b025a2074e15c1 → 29975d00c162a2c75affbc384d7091cd6011d58fa1c55ccac898672e901a5020
- `superpowers`: undefined → 522986dabe61efd8bee711a6ffe30df679cf6195
- `task`: 55c7ecc3a7b031eaea603d9aa0133cd0cfa80fc9a21dd881d1495a7635f100e4 → 5818ef3b08510232e19abcd2701d06f54350a1d193e38895372418f5fe42e842
- `ticket`: undefined → 6de21da03db80a58ad97dde3a50fff76b3ec5527034d93199216f1a90180599b
- `verifierHash`: cf3025227114dde055f314cbef6378f4707483843b0e353bf61b3dbde93c1948 → 72e686b8cef8159b96f320c3136824d9f8b9027f3cd943899a66dfbb8497aa9a
