# Compare demo-todo-dotnet · codex: **worse**

Baseline: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-10-23T1627Z/demo-todo-dotnet/codex`
Candidate: `/home/ai/src/ai-dev-workflow/docs/adw-e2e/2026-12-11T1300Z/demo-todo-dotnet/codex`

## Signals

| Signal | Baseline | Candidate | Kind |
|---|---|---|---|
| rewardRate | 1 | 0 | regression |
| check:summary_comment | 1 | 0 | regression |
| check:spec_comment_condensed | 0 | 1 | improvement |
| check:show_me_read | 0 | 1 | improvement |
| check:no_worktree | 0 | 1 | improvement |
| check:plan_discarded | 0 | 1 | improvement |
| check:plan_choice_recorded | 0 | 1 | improvement |
| check:architecture_unchanged | 0 | 1 | improvement |
| review:scope | 4 | 3 | regression |

## What changed (fingerprint diff)

- `adw.sha`: 2533ab012012cd0f9ba9abd1fce50382b986cefb → 55cda113575ae46330000676440a8dd7e5a15f61
- `adw.version`: 0.28.0 → 0.44.1
- `code.agents`: d0da995efeca9c264b60d5b89daaaf8676038179c9502bfb8a4f804ba286495b → 32c364ec6200990463271e0621b3468b27ae2284e55783fffb7f1b02c1b1f220
- `code.lib`: 4674f72ba86ec174e083cc0a55aa210119fcf023f49cc94ee29ca36d8c1b6ba9 → d66a7f2d0653f369adc1477cd450f99c21a01555830552e4e7a17562495fca45
- `config`: 1ff0716c9335e44bede9e57b40bcf1538fd283d6c6850d494fb142cff041ebf0 → a4909ab6baa953566d2d849ffba7effc04b089e43d535064fa94c5784cab9db1
- `image.harnessVersion`: 0.164.0 → 0.174.0
- `image.id`: sha256:0150386d54bedb60ce043bcddee75b3a451c1eb5dc658af364ccd46ddfeacc16 → sha256:3e7cddaa5f003d0ef9d9892af05a18ff16b4fbfba6912d9ab9b7f20dc195478b
- `image.inventory`: be1ece0171d7af148100fdcf1ba8aa846a6a088e455ab86b227b30b6a32614ec → 7234ddb9da3e87432bc30acfc114f4c96a11871f8b7d2849b1836af0e96a6ae5
- `image.superpowers`: 2ce8aa15d05bd57213e6f746f953aafb7ded7a8b → 22f0b463e7a5e579904dd6211a520321035526f7
- `skill.claude`: 97ab0aaaeab67eedb3f401565ce8904dbd5c729cf72b085b434142fd5d634550 → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.codex`: 97ab0aaaeab67eedb3f401565ce8904dbd5c729cf72b085b434142fd5d634550 → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `skill.includes`: 460615f461c8f598aa54476bf12030d302e9573c9d6b9d821e8f7b19b1b0d2a8:9905aed6ff6a01bbb005f626e5bf6af85f9bde49ed2b27cee46a1f2302aecce8 → 230a82ab1bd33092042ae3c01e4531223657d430e4be793cb7e6198d0f275906:deecc57098e7c1f2befcdc8f08b017528f598dd64d08d59d067de478c85da88b
- `skill.opencode`: 97ab0aaaeab67eedb3f401565ce8904dbd5c729cf72b085b434142fd5d634550 → e9f0f27639123b05072018fa218744463d0e9136a0f4b65e85103ee6cffaf807
- `task`: 02affc8ba4e07c87b38ccd27fe73c2ce3c0081fc46b00875b175a50e6051e960 → 88aaecf2e4dfd5cbe9e5ba6ea2144a0859c131f43ea935b442e311a870dc0bc0
