# Compare demo-todo · vibe: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-17T2155Z/demo-todo/vibe`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-27T1338Z/demo-todo/vibe`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 0.67 | 1 | improvement |
| check:spec_comment_condensed | 0.67 | 1 | improvement |
| check:show_me_read | 0.67 | 1 | improvement |
| review:conventions | 5 | 4 | regression |
| median:tokens | 2,989,950 | 6,039,081 | noise |

## What changed (fingerprint diff)

- `adw.dirty`: false → true
- `adw.sha`: c05aec446f791239deaf82abbfbffa20bbdec7ae → 26be3356a149086aa67a7cd561eb39318172c9ba
- `adw.version`: 0.46.0 → 0.49.0
- `code.lib`: 3a6349a192541138259e48f3028f36dd3f80ec51fcfd7d7fadce9318dbd79deb → 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a
- `image.harnessVersion`: 3.2.4 → 3.2.9
- `image.id`: sha256:926784eb73c563af95f77906d515bee3d5154b54b265b58fe4ee31476773d5af → sha256:4d494faeffedb3416160d4ef4ad94865648c9876456054c593d8e97eafad1a45
- `image.inventory`: 0e77c9e041cdfcd5b0440793411cd96717ee2d4ad2f7e5d4a95ab1ff5d50ed16 → f1e09fa080d8a6437f3ca9d62adcd15f1e33a8482dfcdf473b3f5abad50f12f0
- `image.superpowers`: 22f0b463e7a5e579904dd6211a520321035526f7 → 522986dabe61efd8bee711a6ffe30df679cf6195
- `skill.includes`: ef8372fc7b04d10f395a682aaa6d8a216b3c72d396f6dab75a36add94f22f640:8762e239f82503dbbad58d6553667b3e364f4fd69a7ab285836730a351a6739c → 607227626153304f5b3c50774d23bff532b226a5a609f8826ef1c86e6f01b482:1cb9cf509dc555cbf0e0df7fa16116b75bfa7bead2bc8e79b63dc2339e666583
- `skill.vibe`: 7250040fae0ccaa0608235a2b232212900f26c0b641364f5ff57283b4d8bbaf3 → 80a491be009018b302854e95785d23bfb1c6ac7b5927977d26b025a2074e15c1
- `task`: 773dd413b6680621a359b6eb82e2a836a853b442369dcc3b5b01a9621ffcc8e9 → b8807d0e8ce26f8a1e96fd7113e903d84680d46c05c7057a9eb9988a09118496
