# Compare demo-todo · claude-code: **better**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1101Z/demo-todo/claude-code`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-20T1033Z/demo-todo/claude-code`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| check:host_pushed | 0 | 1 | improvement |
| check:only_own_harness | 0 | 1 | improvement |
| review:scope | 3 | 4 | improvement |

## What changed (fingerprint diff)

- `adw.dirty`: true → false
- `adw.sha`: 2706aea001a71b2a9b9a8989cdea3a0b8501524a → f2878dd1416271f7136718e59b96fb145c894790
- `adw.version`: 0.44.1 → 0.48.0
- `code.agents`: 32c364ec6200990463271e0621b3468b27ae2284e55783fffb7f1b02c1b1f220 → c7ebab316b03dccc320d2d17c00da7688dbfdd16902b6fa1190a77723e8f7f68
- `code.lib`: d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45 → 205ede065a0b8ea9e35ed0bfedd702314b10f3cbc7ecd1b7bf68b7a6c7a1de9a
- `config`: a4909ab6baa953566d2d849ffba7effc04b089e43d535064fa94c5784cab9db1 → dda45ad6b907e5bafb9939bbc0019ce7bc1ebd7362db357621fd1031151e9097
- `image.harnessVersion`: 2.1.336 → 2.1.353
- `image.id`: sha256:0ad3e9eb3c4b590058c70c5bd899f6374f0acb20debd4dfa0ddb85427dbaedea → sha256:fd96041308bbf713dc2fae0b6818e9d00c44d0b4d263699063d52ff70d567103
- `image.inventory`: 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5 → 5e57d24de2efc2ac354765efc868dfcc9b16c5076abfc610275e2a50bad73eee
- `image.superpowers`: 22f0b463e7a5e579904dd6211a520321035526f7 → 522986dabe61efd8bee711a6ffe30df679cf6195
- `skill.claude`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → bf8a7d2a129439e92b0b36b84b5f4f9a6b68b5e52ed0474bbc3780ce30e4e656
- `skill.codex`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `skill.includes`: 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b → 3961a195f1cde2d4c5f52cc2c3d72e5059240f417850e038b2bf5d05cd743773:7d3309d052cd51fea15ebeded7369bbef14aaa79e6c56aa2ebe08d0e75d02b4f
- `skill.opencode`: e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807 → null
- `task`: 0d61f066419fde2bb89bfb6ef4555276e358cc63d9c41fd757b3dad936d3ce11 → 9464e433c0ef47a92e35bb552875a68b7cbf6c5620c5d21f2fd49587b87ee2d2
