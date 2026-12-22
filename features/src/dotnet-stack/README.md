# dotnet-stack

The .NET SDK and `dotnet-ef` at the versions pinned by the Feature collection (SDK in `/usr/share/dotnet`,
linked as `/usr/local/bin/dotnet`; `dotnet-ef` in `/opt/dotnet-tools`), plus the ASP.NET Core HTTPS
development certificate. The certificate is created and trusted at every start by the
`/usr/local/share/adw/startup.d/10-trust-dev-cert` hook (run by `adw-configure`, a no-op once trusted).
Certificate, key and trust live in the state volume: `~/.aspnet` and `~/.pki` link into it, and
`SSL_CERT_DIR` names its trust directory, the remote user's `~/.aspnet/dev-certs/trust`. So the certificate
is trusted for the remote user only, not for root or another user.

Needs the `toolstack` Feature and Debian 12 (bookworm, for `libicu72`); it fails with a clear message otherwise.

## Build output and packages

`ArtifactsPath` (`/var/cache/adw/dotnet/artifacts`) and `NUGET_PACKAGES` (`/var/cache/adw/dotnet/nuget/packages`)
point at a named volume, so `bin/` and `obj/` never appear in the project. Otherwise
`obj/project.assets.json` would hold absolute paths (`/workspace/...` vs `C:\...`) and host and container
restores would break each other. The paths are fixed because `containerEnv` cannot use the remote user's home.
Serena's Roslyn server inherits both variables and builds into the same place.

The volume survives "Rebuild Container". Its default name, `adw-dotnet-${devcontainerId}`, differs per tool; mount a
fixed name at `/var/cache/adw/dotnet` to share it, as adw does (`adw-dotnet-<project>`). To reset it, remove the
container and run `docker volume rm` with its name. With `toolstack`, its entrypoint keeps the volume owned by the
remote user.
