# superpowers

Installs the [Superpowers](https://github.com/obra/superpowers) plugin at the revision pinned in `pins.env` into
`/opt/superpowers` and builds the static Codex marketplace `/usr/local/share/adw/codex-marketplace`.
It writes the plugin marker `features.d/superpowers.json`; `adw-configure` (toolstack Feature) installs the plugin
into every installed harness on start. Needs `git` and Node 24 or newer.

While the Feature is installed, adw keeps the plugin installed: a Feature update reinstalls it (a plugin you disabled is
enabled again), and OpenCode gets the plugin path back on every start. To opt out, remove the Feature.
