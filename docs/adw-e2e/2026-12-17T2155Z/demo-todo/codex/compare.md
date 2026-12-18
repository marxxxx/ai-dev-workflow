# Compare demo-todo · codex: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1300Z/demo-todo/codex`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-17T2155Z/demo-todo/codex`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 1 | 0.67 | regression |
| check:acceptance | 1 | 0.67 | regression |
| check:ac:AC7 | 1 | 0.67 | regression |
| check:host_pushed | 0 | 1 | improvement |
| check:only_own_harness | 0 | 1 | improvement |

## What changed (fingerprint diff)

- `adw.sha`: 55cda113575ae46330000676440a8dd7e5a15f61 → c05aec446f791239deaf82abbfbffa20bbdec7ae
- `adw.version`: 0.44.1 → 0.46.0
- `code.agents`: 32c364ec6200990463271e0621b3468b27ae2284e55783fffb7f1b02c1b1f220 → c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68
- `code.lib`: d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45 → 3a6349a192541138259e48f3028f36dd3f80ec51fcfd7d7fadce9318dbd79deb
- `config`: a4909ab6baa953566d2d849ffba7effc04b089e43d535064fa94c5784cab9db1 → dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097
- `image.harnessVersion`: 0.174.0 → 0.177.4
- `image.id`: sha256:ec96e5a012f63ae77a8b6b5248eaba3c200a80f9ca4ee172bd8ad4b5c152d09d → sha256:926784eb73c563af95f77906d515bee3d5154b54b265b58fe4ee31476773d5af
- `image.inventory`: 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5 → 0e77c9e041cdfcd5b0440793411cd96717ee2d4ad2f7e5d4a95ab1ff5d50ed16
- `skill.claude`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `skill.codex`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → 7250040fae0ccaa0608235a2b232212900f26c0b641364f5ff57283b4d8bbaf3
- `skill.includes`: 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b → ef8372fc7b04d10f395a682aaa6d8a216b3c72d396f6dab75a36add94f22f640:8762e239f82503dbbad58d6553667b3e364f4fd69a7ab285836730a351a6739c
- `skill.opencode`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `task`: 0d61f066419fde2bb89bfb6ef4555276e358cc63d9c41fd757b3dad936d3ce11 → a563daac9b8ab6e28758a0600c7d3725c3ac7526b96d2bd2072cc3e173a395d8
