#!/usr/bin/env bash
# After "Rebuild Container" on a host with uid != 1000 the cache volume has a foreign owner; the
# toolstack entrypoint (root) gives it back to the user named in remote-user (root for this scenario's
# remoteUser, so the test records dev first), and a build as dev then works.
set -e
source dev-container-features-test-lib

echo dev > /usr/local/share/adw/remote-user
chown -R 12345:12345 /var/cache/adw/dotnet
/usr/local/share/adw/entrypoint.sh
check "cache owned by dev again" bash -c '[ "$(stat -c %U /var/cache/adw/dotnet/artifacts)" = dev ]'
check "nothing left with the foreign owner" bash -c '[ -z "$(find /var/cache/adw/dotnet -xdev -uid 12345)" ]'
proj="$(mktemp -d)/App"; mkdir -p "$proj"; chmod 755 "$(dirname "$proj")"
fw="net$(dotnet --version | cut -d. -f1).0"
printf '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>%s</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>\n' "$fw" > "$proj/App.csproj"
printf 'System.Console.WriteLine("ok");\n' > "$proj/Program.cs"
chown -R dev "$(dirname "$proj")"
check "dotnet build as dev succeeds" su dev -c "dotnet build '$proj' --nologo"
reportResults
