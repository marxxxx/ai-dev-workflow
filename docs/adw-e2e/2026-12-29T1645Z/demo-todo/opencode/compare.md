# Compare demo-todo · opencode: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1435Z/demo-todo/opencode`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-29T1645Z/demo-todo/opencode`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| check:e2e_performed | 0 | 1 | improvement |
| review:scope | 4 | 3 | regression |
| review:architecture | 5 | 4 | regression |

## What changed (fingerprint diff)

- `acceptance`: undefined → 97549d2cea98ef7abc75959a15e0cf270038ac38f90ed8d8cc55a6573c93469b
- `acp.@agentclientprotocol/claude-agent-acp`: undefined → 0.120.1
- `acp.@agentclientprotocol/codex-acp`: undefined → 2.18.0
- `acp.acpx`: undefined → 0.27.4
- `adw.sha`: 472b623a0b16718f650cb3e95c582422c99334ea → 64b7ad30418a8b4964814e5bcb269673f8df3b5c
- `adw.version`: 0.44.1 → 0.49.0
- `answers`: undefined → b2b89ff4ede987eed452cfa7382d7cd33d1462098beb81b0fd2c24d73ae6d069
- `ccusage`: 20.0.32 → undefined
- `code`: undefined → 3710b121e3d23f510676d65d130494f5d1dd417117669926475d636fd4c7d384:11a2854f823ab19fa2808beb3c8828a30b23556d6ebea0836361e2e9f3b4aace:9c2ac118d96eadfae90088efe61396ff8f3125a86d51ab97d6e8ced26067814d
- `code.agents`: 2c65670c84776495607cad74a33033204c554da1a2e4e73b3c4048f9daf012ff → undefined
- `code.lib`: d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45 → undefined
- `config`: a4909ab6baa953566d2d849ffba7effc04b089e43d535064fa94c5784cab9db1 → 38c702d20bcc5ba5b84ef803692ca19d1e17410ce2cd423ccd565d5f78248fe5
- `e2eSection`: undefined → e46044ccacda3609d484aed749d5b73ccda1add165e7307f1d3f80150ca334c6
- `harbor.acpx`: 0.11.2 → undefined
- `harbor.claudeCodeAcp`: 0.16.2 → undefined
- `harbor.codexAcp`: 1.12.0 → undefined
- `harbor.version`: 0.24.0 → undefined
- `image.e2e`: undefined → adw-e2e:fe1f0f811c6d
- `image.harnessVersion`: 2.4.4 → undefined
- `image.id`: sha256:ec96e5a012f63ae77a8b6b5248eaba3c200a80f9ca4ee172bd8ad4b5c152d09d → sha256:65f3e8963ff61e11f17d5d5c157aca37a8e1b6dbb534c7fb4790092c256de7f9
- `image.inventory`: 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5 → undefined
- `image.ref`: ai-dev-workflow-node:latest → undefined
- `image.superpowers`: 22f0b463e7a5e579904dd6211a520321035526f7 → undefined
- `language`: undefined → de
- `models.answerer`: undefined → claude-code/claude-sonnet-5-5
- `models.reasoningEffort`: undefined → null
- `models.review`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `models.simulatedUser`: claude-sonnet-5-5 → undefined
- `models.target`: mistral/mistral-large-4 → opencode/mistral/mistral-large-4
- `models.verifier`: claude-sonnet-5-5 → claude-code/claude-sonnet-5-5
- `roles.agent.cliVersion`: undefined → opencode v2.6.7
- `roles.agent.harness`: undefined → opencode
- `roles.agent.model`: undefined → mistral/mistral-large-4
- `roles.answerer.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.answerer.harness`: undefined → claude-code
- `roles.answerer.model`: undefined → claude-sonnet-5-5
- `roles.review.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.review.harness`: undefined → claude-code
- `roles.review.model`: undefined → claude-sonnet-5-5
- `roles.verifier.cliVersion`: undefined → 2.1.358 (Claude Code)
- `roles.verifier.harness`: undefined → claude-code
- `roles.verifier.model`: undefined → claude-sonnet-5-5
- `skill.claude`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → 17e9de9256f7b4d772cf39c5166ec777e64546d3f53fb516e2f11c7643e05a59
- `skill.codex`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `skill.includes`: 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:d700a07165ad57695e2cd9437d2d4763f1a2b5a33c60231ebbe8fb9d1397797b
- `skill.opencode`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → f3486514246d5d6ecdadb6936877b930d275736f7a928ddc9374c4b0e7517234
- `superpowers`: undefined → 522986dabe61efd8bee711a6ffe30df679cf6195
- `task`: 0d61f066419fde2bb89bfb6ef4555276e358cc63d9c41fd757b3dad936d3ce11 → b07686f6382fa4e62c1a2bc748cc2c6d0e07db43ae0181af1db78135e68f110c
- `ticket`: undefined → 6de21da03db80a58ad97dde3a50fff76b3ec5527034d93199216f1a90180599b
- `verifierHash`: cf3025227114dde055f314cbef6378f4707483843b0e353bf61b3dbde93c1948 → 72e686b8cef8159b96f320c3136824d9f8b9027f3cd943899a66dfbb8497aa9a
