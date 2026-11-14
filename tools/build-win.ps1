#Requires -Version 7
<#
.SYNOPSIS
    Build the Windows installer (.exe) of Systral with electron-builder.

.DESCRIPTION
    Usage:
        tools\build-win.ps1              # nsis only -> dist\Systral Setup <version>.exe + dist\win-unpacked
        tools\build-win.ps1 -All         # win nsis + mac dmg + linux AppImage/deb
        tools\build-win.ps1 -Install     # build win + silent uninstall + silent install (/S) + relaunch

    - kills any running Systral.exe first (electron-builder fails with EPERM
      on the locked files of dist\win-unpacked otherwise; the uninstaller
      also cannot remove a running exe)
    - runs npm install if node_modules is missing
    - no store submission happens here (standing rule 2026-11-01): building
      and locally installing the .exe is fine, uploading waits for approval.
#>
param(
    [switch]$All,
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$Repo = Split-Path -Parent $PSScriptRoot
Push-Location $Repo
try {
    Get-Process -Name 'Systral' -ErrorAction SilentlyContinue |
        Stop-Process -Force -ErrorAction SilentlyContinue
    # instance dev (electron .) : même lock single-instance, l'exe installé
    # quitterait aussitôt en lui relayant son lancement
    Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -match 'projects\\systral' } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    if (-not (Test-Path "$Repo\node_modules")) {
        Write-Host 'Installing dependencies (first run only)...'
        npm install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
    }

    if ($All -and -not $Install) { npm run dist } else { npm run dist:win }
    if ($LASTEXITCODE -ne 0) { throw "electron-builder failed (exit $LASTEXITCODE)" }

    if ($Install) {
        # silent uninstall of a previous per-user install (NSIS), if present.
        # La clé de registre n'est PAS l'appId mais un GUID : on matche sur
        # DisplayName. UninstallString = "\"...\Uninstall Systral.exe\" /currentuser"
        $un = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
            ForEach-Object { Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue } |
            Where-Object { $_.DisplayName -match '^Systral' -and $_.UninstallString } |
            Select-Object -First 1
        if ($un) {
            if ($un.UninstallString -match '"([^"]+)"\s*(.*)') {
                $unexe = $Matches[1]
                $unargs = $Matches[2].Trim()
            } else {
                $unexe = $un.UninstallString.Trim().Split(' ')[0]
                $unargs = ''
            }
            if (Test-Path $unexe) {
                Write-Host "Silent uninstall: $unexe $unargs /S"
                & $unexe $unargs /S "_?=$unexe"
                if ($LASTEXITCODE -ne 0) { Write-Warning "uninstall exit code $LASTEXITCODE (continuing)" }
                Start-Sleep -Seconds 2
            }
        }
        # silent install of the fresh build (NSIS /S = fully silent, default dir)
        $setup = Get-ChildItem "$Repo\dist" -Filter 'Systral Setup *.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $setup) { throw 'no "Systral Setup *.exe" found in dist' }
        Write-Host "Silent install: $($setup.FullName) /S"
        & $setup.FullName /S
        if ($LASTEXITCODE -ne 0) { throw "installer failed (exit $LASTEXITCODE)" }
        # relaunch the installed app. Si le shell courant est élevé, l'exe
        # lancé hérite de l'élévation et Chromium refuse le sandbox -> crash
        # immédiat : on passe --no-sandbox dans ce cas (inoffensif sinon).
        $installed = "$env:LOCALAPPDATA\Programs\systral\Systral.exe"
        if (Test-Path $installed) {
            $elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
                [Security.Principal.WindowsBuiltInRole]::Administrator)
            $launchArgs = @()
            if ($elevated) { $launchArgs += '--no-sandbox' }
            Write-Host "Launching $installed $($launchArgs -join ' ')"
            Start-Process $installed -ArgumentList ($launchArgs -join ' ')
            # fallback : si l'app est morte 4 s après le lancement (ex. crash
            # sandbox en élevé), on relance avec --no-sandbox
            Start-Sleep -Seconds 4
            if (-not (Get-Process -Name 'Systral' -ErrorAction SilentlyContinue)) {
                if ($launchArgs -notcontains '--no-sandbox') {
                    Write-Warning 'Systral exited right after launch, relaunching with --no-sandbox'
                    Start-Process $installed -ArgumentList '--no-sandbox'
                } else {
                    Write-Warning 'Systral exited right after launch even with --no-sandbox'
                }
            }
        } else {
            Write-Warning "installed exe not found at $installed"
        }
    }

    Write-Host ''
    Write-Host 'Build OK - artifacts:'
    Get-ChildItem "$Repo\dist" -File |
        Where-Object { $_.Name -notmatch '^(builder-|latest)' } |
        ForEach-Object { Write-Host ('  dist\{0}  ({1:N1} Mo)' -f $_.Name, ($_.Length / 1MB)) }
}
finally {
    Pop-Location
}
