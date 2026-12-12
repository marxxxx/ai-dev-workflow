#!/bin/sh
# DO NOT EDIT — generated from @strobl_dev/adw@0.44.1
command -v node >/dev/null 2>&1 || { echo 'adw.sh needs Node.js 24 or later on the host: https://nodejs.org' >&2; exit 1; }
exec node "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)/.adw/launch.mjs" "$@"
