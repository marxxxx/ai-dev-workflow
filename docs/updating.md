# Updating

One command moves a project to a new version. List the changes first, then apply them:

```bash
npx @strobl_dev/adw@latest upgrade --dry-run
npx @strobl_dev/adw@latest upgrade
```

`upgrade` writes the current files, removes what older versions left behind, updates the show-me skill and moves the
versions in your dev container files. It keeps your settings and your own skills. It works from any earlier version, so you
do not need to go through the ones in between.

Then:

1. Read what `upgrade` printed. If something needs a step from you, it says so.
2. Review the diff and commit it.
3. If your CI runs `npx @strobl_dev/adw@<version> check`, change the version there too.

If you use the dev container, the next `./adw.sh` recreates it when its versions changed. Logins and caches are kept, unless
a note below says otherwise.

## Notes for single versions

### v0.50: Docker data per container, skill texts can no longer be changed per project, end-to-end screenshots are committed

`upgrade` deletes `.adw/custom/` (`agent-custom/` in older projects). If you have that folder, move the rules you still
need to your `AGENTS.md` and commit before you run `upgrade`; `upgrade --dry-run` lists the files. The skill reads
`AGENTS.md` first. A `body.md` that replaced a whole skill has no successor.

When the agent tests a change users can see, it commits one screenshot per checked flow to `docs/screenshots/<branch>/`.
`upgrade` does it. To choose another folder, set `agentDev.screenshots` in `.adw/project.json`; `false` turns it off
([Settings](configuration.md#settings)). If your `AGENTS.md` tells the agent to keep screenshots outside the repository,
remove that line: it contradicts the skill.

If you use Docker inside the container, `./adw.sh`, a JetBrains IDE and a second checkout of the project can now run at the same
time: each container has its own Docker data. (With ports published through `appPort`, still only one can run.) `upgrade` does it.
Coming from v0.49, Docker starts with other data after that:
images are pulled again, and you set up databases in it again. The old volume stays; `upgrade` prints how to remove it.

### v0.49: one workspace for the terminal and every IDE

Rider and other JetBrains IDEs can open the dev container, and `./adw.sh`, VS Code and the IDE share one clone of the
project, the logins and the caches.

**Save your work before you run `upgrade`.** Commit what is open on the host. Push your container work: `git push host <branch>`
in the container, then `git fetch adw` on the host (containers from before v0.46 work in your host folder and need no
push). Teammates should do the same before they pull this change.

The next `./adw.sh` starts on new Docker volumes:

- It clones the project from your committed state, and you log in once more.
- Agent sessions and settings stay in the old volumes.
- `upgrade` prints how to remove the old volumes. That deletes what is in them for good.

A second checkout of the same project now shares its volumes.
[How to separate them](dev-container.md#several-sessions-checkouts-and-projects).
