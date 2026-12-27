# Compare demo-todo-dotnet · codex: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1300Z/demo-todo-dotnet/codex`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-27T1555Z/demo-todo-dotnet/codex`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 0 | 0.67 | improvement |
| check:ticket_review | 1 | 0.67 | regression |
| check:spec_comment | 1 | 0.67 | regression |
| check:summary_comment | 0 | 0.67 | improvement |
| check:cost_comment | 1 | 0.67 | regression |
| check:pr_draft | 1 | 0.67 | regression |
| check:branch_naming | 1 | 0.67 | regression |
| check:pr_title_naming | 1 | 0.67 | regression |
| check:e2e_performed | 1 | 0.67 | regression |
| check:plan_choice_recorded | 1 | 0.67 | regression |
| check:acceptance | 1 | 0.67 | regression |
| check:ownTests | 1 | 0.67 | regression |
| check:ac:AC1 | 1 | 0.67 | regression |
| check:ac:AC2 | 1 | 0.67 | regression |
| check:ac:AC3 | 1 | 0.67 | regression |
| check:ac:AC4 | 1 | 0.67 | regression |
| check:ac:AC5 | 1 | 0.67 | regression |
| check:ac:AC6 | 1 | 0.67 | regression |
| check:ac:AC7 | 1 | 0.67 | regression |
| check:host_pushed | 0 | 0.67 | improvement |
| check:only_own_harness | 0 | 1 | improvement |

## What changed (fingerprint diff)

- `adw.sha`: 55cda113575ae46330000676440a8dd7e5a15f61 → 26be3356a149086aa67a7cd561eb39318172c9ba
- `adw.version`: 0.44.1 → 0.49.0
- `code.agents`: 32c364ec6200990463271e0621b3468b27ae2284e55783fffb7f1b02c1b1f220 → c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68
- `code.lib`: d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45 → 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a
- `config`: a4909ab6baa953566d2d849ffba7effc04b089e43d535064fa94c5784cab9db1 → dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097
- `image.harnessVersion`: 0.174.0 → 0.180.0
- `image.id`: sha256:3e7cddaa5f003d0ef9d9892af05a18ff16b4fbfba6912d9ab9b7f20dc195478b → sha256:684f55df526c29d4ebdbc34c687e002991eabd7bdb2d3ab2ee3ba1011afd1b53
- `image.inventory`: 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5 → f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0
- `image.superpowers`: 22f0b463e7a5e579904dd6211a520321035526f7 → 522986dabe61efd8bee711a6ffe30df679cf6195
- `skill.claude`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `skill.codex`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → 80a491be009018b302854e95785d23bfb1c6ac7b5927977d26b025a2074e15c1
- `skill.includes`: 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583
- `skill.opencode`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `task`: 88aaecf2e4dfd5cbe9e5ba6ea2144a0859c131f43ea935b442e311a870dc0bc0 → 19378ea9dbbc8638cbe669a13294a345bf92bb1388b849c634deed390e32f9ab
