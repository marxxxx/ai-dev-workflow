#!/usr/bin/env bash
set -e
source dev-container-features-test-lib

check "dotnet is the pinned SDK" bash -c '. /usr/local/share/adw/pins/dotnet-stack.env && dotnet --version | grep -F "$DOTNET_SDK_VERSION"'
check "dotnet-ef" dotnet-ef --version
check "dotnet-ef in a login shell" bash -lc 'command -v dotnet-ef'
check "dotnet is linked into /usr/local/bin" test -L /usr/local/bin/dotnet
check "containerEnv" bash -c '[ "$IMAGE_VARIANT" = dotnet ] && [ "$DOTNET_ROOT" = /usr/share/dotnet ] && [ "$DOTNET_NOLOGO" = 1 ] && [ "$SSL_CERT_DIR" = /var/lib/adw/state/home/.aspnet/dev-certs/trust:/etc/ssl/certs ]'
check "home dirs link into the state volume" bash -c '[ "$(readlink ~/.aspnet)" = /var/lib/adw/state/home/.aspnet ] && [ "$(readlink ~/.pki)" = /var/lib/adw/state/home/.pki ]'
check "startup hook is executable" test -x /usr/local/share/adw/startup.d/10-trust-dev-cert
reportResults
