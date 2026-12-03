#Requires -Version 7
<#
.SYNOPSIS
    Build the Windows installer (.exe) of Systral with electron-builder.

.DESCRIPTION
    Usage:
        tools\build-win.ps1              # nsis multi-arch (x64+arm64, cf. build.win.target.arch)
                                          # -> dist\Systral Setup <version>.exe (universel) + dist\win-unpacked + dist\win-arm64-unpacked
                                          # NOTE: ne PAS passer "nsis" en argument CLI (electron-builder --win nsis
                                          # fige l'arch sur celle de l'hôte et ignore build.win.target.arch)
        tools\build-win.ps1 -All         # win nsis + mac dmg + linux AppImage/deb
        tools\build-win.ps1 -Install     # build win + silent uninstall + silent install (/S) + relaunch
        tools\build-win.ps1 -Install -SkipBuild
                                          # installe le dist\\Systral Setup *.exe le plus récent SANS rebuild
                                          # (build délégué ryzen: convoi/build-desktop.sh systral win)

    - kills any running Systral.exe first (electron-builder fails with EPERM
      on the locked files of dist\win-unpacked otherwise; the uninstaller
      also cannot remove a running exe)
    - runs npm install if node_modules is missing
    - no store submission happens here (standing rule 2026-11-01): building
      and locally installing the .exe is fine, uploading waits for approval.
#>
param(
    [switch]$All,
    [switch]$Install,
    [switch]$SkipBuild   # 2026-12-02: build délégué au ryzen via convoi (build-desktop.sh systral win) -> installer le .exe déjà dans dist\ sans rebuild local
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

    # --publish never : electron-builder tente sinon une publication implicite
    # (détection CI) qui échoue sans GH_TOKEN et fait échouer tout le build
    # alors que l'installeur NSIS est déjà produit.
    if (-not $SkipBuild) {
        if ($All -and -not $Install) { npm run dist -- --publish never } else { npm run dist:win -- --publish never }
        if ($LASTEXITCODE -ne 0) { throw "electron-builder failed (exit $LASTEXITCODE)" }
    } else {
        Write-Host 'SkipBuild: on installe le "Systral Setup *.exe" le plus récent de dist\ (build convoi/ryzen)'
    }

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
                # NSIS /S retourne avant que sa copie temp ait fini de supprimer
                # le dossier d'install : attendre que l'exe ait disparu, sinon
                # la désinstallation peut écraser la réinstallation qui suit.
                $gone = $false
                for ($w = 0; $w -lt 30 -and -not $gone; $w++) {
                    if (-not (Test-Path "$env:LOCALAPPDATA\Programs\systral\Systral.exe")) { $gone = $true }
                    else { Start-Sleep -Seconds 1 }
                }
                if (-not $gone) { Write-Warning 'install dir still present 30 s after uninstall' }
            }
        }
        # silent install of the fresh build (NSIS /S = fully silent, default dir)
        $setup = Get-ChildItem "$Repo\dist" -Filter 'Systral Setup *.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $setup) { throw 'no "Systral Setup *.exe" found in dist' }
        Write-Host "Silent install: $($setup.FullName) /S"
        & $setup.FullName /S
        # -SkipBuild: aucune commande native précédente -> $LASTEXITCODE peut être $null
        if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "installer failed (exit $LASTEXITCODE)" }
        # attendre que l'exe soit bien là avant de lancer
        $there = $false
        for ($w = 0; $w -lt 30 -and -not $there; $w++) {
            if (Test-Path "$env:LOCALAPPDATA\Programs\systral\Systral.exe") { $there = $true }
            else { Start-Sleep -Seconds 1 }
        }
        if (-not $there) { throw 'installed exe not found after install' }
        # Cache d'icônes du shell : si une extraction a eu lieu pendant que
        # l'exe était encore locké (scan Defender juste après l'install), une
        # icône blanche reste « coincée » pour le .lnk/ l'exe (vu 2026-11-26,
        # carré blanc même après unpin) -> on force la réextraction.
        ie4uinit.exe -ClearIconCache 2>$null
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
            # Juste après un install /S, l'exe est encore locké (installeur /
            # scan Defender des ~230 Mo frais) : Chromium échoue à lire
            # icudtl.dat ("Invalid file descriptor to ICU data") et sort en
            # exit 1, voire Process.Start throw "file being used". On attend
            # que le fichier soit délocké, puis on retente le lancement en boucle.
            $unlocked = $false
            for ($w = 0; $w -lt 30 -and -not $unlocked; $w++) {
                try {
                    $fs = [System.IO.File]::Open($installed, 'Open', 'ReadWrite', 'None')
                    $fs.Close()
                    $unlocked = $true
                } catch { Start-Sleep -Seconds 1 }
            }
            if (-not $unlocked) { Write-Warning "exe still locked after 30 s: $installed" }
            $ok = $false
            for ($try = 1; $try -le 10 -and -not $ok; $try++) {
                $psi = [System.Diagnostics.ProcessStartInfo]::new()
                $psi.FileName = $installed
                $psi.Arguments = ($launchArgs -join ' ')
                $psi.UseShellExecute = $false
                $psi.RedirectStandardOutput = $true
                $psi.RedirectStandardError = $true
                try { $p = [System.Diagnostics.Process]::Start($psi) }
                catch {
                    Write-Warning ("try {0}: start failed: {1}" -f $try, $_.Exception.Message)
                    Start-Sleep -Seconds 2
                    continue
                }
                if (-not $p.WaitForExit(8000)) { $ok = $true; break }
                # exit 0 rapide + une autre instance Systral vivante = relay via
                # single-instance lock (ex. systralDebug en cours) : pas un crash
                if ($p.ExitCode -eq 0 -and (Get-Process -Name 'Systral' -ErrorAction SilentlyContinue)) {
                    Write-Host 'Systral already running elsewhere (single-instance relay), nothing to do'
                    $ok = $true
                    break
                }
                $err = $p.StandardError.ReadToEnd()
                Write-Warning ("try {0}: exited code {1}{2}" -f $try, $p.ExitCode,
                    $(if ($err) { ' stderr: ' + $err.Substring(0, [Math]::Min(500, $err.Length)) } else { '' }))
                Start-Sleep -Seconds 2
            }
            if (-not $ok) { Write-Warning 'Systral did not stay up after 10 tries' }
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
