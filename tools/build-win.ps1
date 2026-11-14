#Requires -Version 7
<#
.SYNOPSIS
    Build the Windows installer (.exe) of Systral with electron-builder.

.DESCRIPTION
    Usage:
        tools\build-win.ps1          # nsis only -> dist\Systral Setup <version>.exe + dist\win-unpacked
        tools\build-win.ps1 -All     # win nsis + mac dmg + linux AppImage/deb

    - kills any running Systral.exe first (electron-builder fails with EPERM
      on the locked files of dist\win-unpacked otherwise)
    - runs npm install if node_modules is missing
    - no store submission happens here (standing rule 2026-11-01): building
      the .exe is fine, uploading waits for explicit approval.
#>
param(
    [switch]$All
)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent $PSScriptRoot
Push-Location $Repo
try {
    Get-Process -Name 'Systral' -ErrorAction SilentlyContinue |
        Stop-Process -Force -ErrorAction SilentlyContinue

    if (-not (Test-Path "$Repo\node_modules")) {
        Write-Host 'Installing dependencies (first run only)...'
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    }

    if ($All) { npm run dist } else { npm run dist:win }
    if ($LASTEXITCODE -ne 0) { throw "electron-builder failed (exit $LASTEXITCODE)" }

    Write-Host ''
    Write-Host 'Build OK - artifacts:'
    Get-ChildItem "$Repo\dist" -File |
        Where-Object { $_.Name -notmatch '^(builder-|latest)' } |
        ForEach-Object { Write-Host ('  dist\{0}  ({1:N1} Mo)' -f $_.Name, ($_.Length / 1MB)) }
}
finally {
    Pop-Location
}
