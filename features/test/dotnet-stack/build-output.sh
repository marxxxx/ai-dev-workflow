#!/usr/bin/env bash
# dotnet build output and NuGet packages live on the dotnet-stack volume, not in the project tree.
set -e
source dev-container-features-test-lib

check "ArtifactsPath is the fixed cache path" test "$ArtifactsPath" = /var/cache/adw/dotnet/artifacts
check "NUGET_PACKAGES is the fixed cache path" test "$NUGET_PACKAGES" = /var/cache/adw/dotnet/nuget/packages
check "cache owned by the remote user" bash -c '[ "$(stat -c %U /var/cache/adw/dotnet/artifacts)" = "$(whoami)" ]'
proj="$(mktemp -d)/App"; mkdir -p "$proj"
fw="net$(dotnet --version | cut -d. -f1).0"
printf '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>%s</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>\n' "$fw" > "$proj/App.csproj"
printf 'System.Console.WriteLine("ok");\n' > "$proj/Program.cs"
check "dotnet build succeeds" dotnet build "$proj" --nologo
check "no in-tree bin/obj" bash -c "[ ! -e '$proj/bin' ] && [ ! -e '$proj/obj' ]"
check "output under ArtifactsPath" bash -c 'ls /var/cache/adw/dotnet/artifacts/bin/App >/dev/null'
check "packages restored into NUGET_PACKAGES" bash -c 'ls /var/cache/adw/dotnet/nuget/packages >/dev/null'
reportResults
