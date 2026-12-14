# Compare demo-todo · opencode: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-11-01T1915Z/demo-todo/opencode`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1435Z/demo-todo/opencode`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 1 | 0 | regression |
| check:e2e_performed | 1 | 0 | regression |
| check:show_me_read | 1 | 0 | regression |
| check:spec_comment_condensed | 0 | 1 | improvement |
| check:no_worktree | 0 | 1 | improvement |
| check:plan_discarded | 0 | 1 | improvement |
| check:plan_choice_recorded | 0 | 1 | improvement |
| check:architecture_unchanged | 0 | 1 | improvement |
| review:architecture | 4 | 5 | improvement |

## What changed (fingerprint diff)

- `adw.sha`: fe1008afb211e9f52b5988e4bb307f31e2366833 → 472b623a0b16718f650cb3e95c582422c99334ea
- `adw.version`: 0.29.1 → 0.44.1
- `code.agents`: 1eadd18e4adb30f8a23b1b462c648fb05751115e5020228fd38062b5d4f1404e → 2c65670c84776495607cad74a33033204c554da1a2e4e73b3c4048f9daf012ff
- `code.lib`: 111974075d79e79d6221fda2e8acf38ed24d1e7f1fbc6ea7cbfd1fdb7afa780b → d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45
- `image.harnessVersion`: 2.2.3 → 2.4.4
- `image.id`: sha256:2a6d97cd22c3814476944c4e385570ca0f5bc49c84d692410d5fb03207c0cab8 → sha256:ec96e5a012f63ae77a8b6b5248eaba3c200a80f9ca4ee172bd8ad4b5c152d09d
- `image.inventory`: 744051c6c8aed8068d0e43ed8a7b2db293ec5168e46b3dd94c7aa34e41678f06 → 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5
- `image.superpowers`: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b → 22f0b463e7a5e579904dd6211a520321035526f7
- `skill.claude`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.codex`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.includes`: 460615f461c8f598aa54476bf12030d302e9573c9d6b9d821e8f7b19b1b0d2a8:9905aed6ff6a01bbb005f626e5bf6af85f9bde49ed2b27cee46a1f2302aecce8 → 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b
- `skill.opencode`: 48d019a0096fa1f224f4a6d60422882148dfbf6a9680aca05cd948531f281e0e → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `task`: 7ca0d929da22bcf718ca8500e49ca31355e495b1da30e483f4ac9448b717b51e → 0d61f066419fde2bb89bfb6ef4555276e358cc63d9c41fd757b3dad936d3ce11
