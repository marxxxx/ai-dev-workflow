# Compare demo-todo · claude-code: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-11-13T1352Z/demo-todo/claude-code`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1101Z/demo-todo/claude-code`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| check:spec_comment_condensed | 0 | 1 | improvement |
| check:no_worktree | 0 | 1 | improvement |
| check:plan_discarded | 0 | 1 | improvement |
| check:plan_choice_recorded | 0 | 1 | improvement |
| check:architecture_unchanged | 0 | 1 | improvement |
| review:scope | 4 | 3 | regression |
| review:conventions | 5 | 4 | regression |

## What changed (fingerprint diff)

- `adw.dirty`: false → true
- `adw.sha`: e3196af9515e82022066c159723fa196b20a46de → 2706aea001a71b2a9b9a8989cdea3a0b8501524a
- `adw.version`: 0.31.0 → 0.44.1
- `code.agents`: 46dfe21209c52305d6bee9dd9a17f9e84e1b42d20d70d8b012d8948cb49abaa7 → 32c364ec6200990463271e0621b3468b27ae2284e55783fffb7f1b02c1b1f220
- `code.lib`: af5a9613b1e2c83cda32e00b4d03a00bad8b63da0e6689cdf0b51ab73e0ce93f → d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45
- `image.harnessVersion`: 2.1.322 → 2.1.336
- `image.id`: sha256:a4e11e2c5631ebbde4832617d868b09bb67a1e17fd386107e6925bccc43b9804 → sha256:0ad3e9eb3c4b590058c70c5bd899f6374f0acb20debd4dfa0ddb85427dbaedea
- `image.inventory`: 06d2eff6f5803d13f194d0d44678eb7dc851467ee76a86c1a5ab71f4191a716a → 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5
- `skill.claude`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.codex`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.includes`: 460615f461c8f598aa54476bf12030d302e9573c9d6b9d821e8f7b19b1b0d2a8:9905aed6ff6a01bbb005f626e5bf6af85f9bde49ed2b27cee46a1f2302aecce8 → 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b
- `skill.opencode`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `task`: fdba6cd83f7a0d7c22b282d02649a403c864337e7a429a9475c1519d86cda01a → 0d61f066419fde2bb89bfb6ef4555276e358cc63d9c41fd757b3dad936d3ce11
