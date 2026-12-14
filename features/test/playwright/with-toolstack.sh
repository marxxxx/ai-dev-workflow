#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

# The marker passes adw-configure's own validation (readMarkers skips an invalid one with a warning).
check "readMarkers accepts the playwright marker" node --input-type=module -e '
import { readMarkers } from "/usr/local/share/adw/lib/configure.mjs";
const warnings = [];
const markers = readMarkers("/usr/local/share/adw/features.d", warning => warnings.push(warning));
if (warnings.length || !markers.some(marker => marker.id === "playwright")) { console.error(warnings, markers); process.exit(1); }'
reportResults
