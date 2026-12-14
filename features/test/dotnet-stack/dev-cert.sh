#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "adw-configure trusts the certificate" adw-configure
check "the trust hook exits 0 (no-op once trusted)" /usr/local/share/adw/startup.d/10-trust-dev-cert
check "dev certificate is trusted for https://localhost (curl, Chromium)" node "$(dirname "$0")/verify-dev-cert.mjs"
check "certificate files sit in the state volume" bash -c 'ls /var/lib/adw/state/home/.aspnet/dev-certs/trust/*.pem && [ -f /var/lib/adw/state/home/.pki/nssdb/cert9.db ]'
reportResults
