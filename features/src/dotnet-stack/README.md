# dotnet-stack

The .NET SDK and `dotnet-ef` at the versions pinned by the Feature collection (SDK in `/usr/share/dotnet`,
linked as `/usr/local/bin/dotnet`; `dotnet-ef` in `/opt/dotnet-tools`), plus the ASP.NET Core HTTPS
development certificate. The certificate is created and trusted at every start by the
`/usr/local/share/adw/startup.d/10-trust-dev-cert` hook (run by `adw-configure`, a no-op once trusted).
Certificate, key and trust live in the state volume: `~/.aspnet` and `~/.pki` link into it, and
`SSL_CERT_DIR` names its trust directory. Sets `IMAGE_VARIANT=dotnet`.

Needs the `toolstack` Feature and Debian 12 (bookworm, for `libicu72`); it fails with a clear message otherwise.
