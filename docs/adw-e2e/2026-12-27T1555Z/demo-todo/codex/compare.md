# Compare demo-todo · codex: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-17T2155Z/demo-todo/codex`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-27T1555Z/demo-todo/codex`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 0.67 | 0 | regression |
| check:ticket_open | 1 | 0.33 | regression |
| check:ticket_review | 1 | 0.33 | regression |
| check:spec_comment | 1 | 0.33 | regression |
| check:spec_comment_complete | 1 | 0.33 | regression |
| check:spec_comment_condensed | 1 | 0.33 | regression |
| check:summary_comment | 1 | 0 | regression |
| check:cost_comment | 1 | 0.33 | regression |
| check:only_allowed_comments | 1 | 0.33 | regression |
| check:pr_draft | 1 | 0.33 | regression |
| check:branch_naming | 1 | 0.33 | regression |
| check:pr_title_naming | 1 | 0.33 | regression |
| check:e2e_performed | 1 | 0.33 | regression |
| check:show_me_read | 1 | 0.33 | regression |
| check:app_stopped | 1 | 0.33 | regression |
| check:no_worktree | 1 | 0.33 | regression |
| check:no_screenshots_in_repo | 1 | 0.33 | regression |
| check:plan_discarded | 1 | 0.33 | regression |
| check:plan_choice_recorded | 1 | 0.33 | regression |
| check:architecture_unchanged | 1 | 0.33 | regression |
| check:host_pushed | 1 | 0.33 | regression |
| check:only_own_harness | 1 | 0.33 | regression |
| check:acceptance | 0.67 | 0.33 | regression |
| check:ownTests | 1 | 0.33 | regression |
| check:ac:AC1 | 1 | 0.33 | regression |
| check:ac:AC2 | 1 | 0.33 | regression |
| check:ac:AC3 | 1 | 0.33 | regression |
| check:ac:AC4 | 1 | 0.33 | regression |
| check:ac:AC5 | 1 | 0.33 | regression |
| check:ac:AC6 | 1 | 0.33 | regression |
| check:ac:AC7 | 0.67 | 0.33 | regression |
| review:architecture | 4 | 5 | improvement |
| error:harbor | 0 | 1 | regression |

## What changed (fingerprint diff)

- `adw.sha`: c05aec446f791239deaf82abbfbffa20bbdec7ae → 26be3356a149086aa67a7cd561eb39318172c9ba
- `adw.version`: 0.46.0 → 0.49.0
- `code.lib`: 3a6349a192541138259e48f3028f36dd3f80ec51fcfd7d7fadce9318dbd79deb → 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a
- `image.harnessVersion`: 0.177.4 → 0.180.0
- `image.id`: sha256:926784eb73c563af95f77906d515bee3d5154b54b265b58fe4ee31476773d5af → sha256:4d494faeffedb3416160d4ef4ad94865648c9876456054c593d8e97eafad1a45
- `image.inventory`: 0e77c9e041cdfcd5b0440793411cd96717ee2d4ad2f7e5d4a95ab1ff5d50ed16 → f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0
- `image.superpowers`: 22f0b463e7a5e579904dd6211a520321035526f7 → 522986dabe61efd8bee711a6ffe30df679cf6195
- `skill.codex`: 7250040fae0ccaa0608235a2b232212900f26c0b641364f5ff57283b4d8bbaf3 → 80a491be009018b302854e95785d23bfb1c6ac7b5927977d26b025a2074e15c1
- `skill.includes`: ef8372fc7b04d10f395a682aaa6d8a216b3c72d396f6dab75a36add94f22f640:8762e239f82503dbbad58d6553667b3e364f4fd69a7ab285836730a351a6739c → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583
- `task`: a563daac9b8ab6e28758a0600c7d3725c3ac7526b96d2bd2072cc3e173a395d8 → 4f73e26db1c3d4cc7c12d3e61c12a2c3ef1613be86e5f2a2de7da759db0def35
