# DO NOT EDIT — generated from @strobl_dev/adw@0.44.1
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { [Console]::Error.WriteLine('adw.ps1 needs Node.js 24 or later on the host: https://nodejs.org'); exit 1 }
& node (Join-Path $PSScriptRoot '.adw/launch.mjs') @args; exit $LASTEXITCODE
