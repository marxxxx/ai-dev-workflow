#!/bin/sh
# @@BANNER@@
exec node "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)/.adw/launch.mjs" "$@"
