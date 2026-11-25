# Builds a signed Easel package: dist\Easel-<version>.zxp
#
# Needs Adobe's ZXPSignCmd.exe in tools\ (see README).
# The first run creates a self-signed certificate in signing\. Keep that folder
# private and reuse it for every release, so updates are signed the same way.

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

# Version comes from the manifest. app.js shows it in Settings, so the two must match.
[xml]$manifest = Get-Content -Raw "$root\CSXS\manifest.xml"
$version = $manifest.ExtensionManifest.ExtensionBundleVersion
$jsVersion = (Select-String -Path "$root\js\app.js" -Pattern 'const EASEL_VERSION = "([^"]+)"').Matches[0].Groups[1].Value
if ($jsVersion -ne $version) { throw "Version mismatch: manifest says $version, js\app.js says $jsVersion." }

$sign = Join-Path $root 'tools\ZXPSignCmd.exe'
if (-not (Test-Path $sign)) { throw "Put Adobe's ZXPSignCmd.exe in the tools folder first (see README)." }

# Certificate: created once, then reused.
$signingDir = Join-Path $root 'signing'
$cert = Join-Path $signingDir 'easel-cert.p12'
$passwordFile = Join-Path $signingDir 'password.txt'
if (-not (Test-Path $cert)) {
    New-Item -ItemType Directory -Force $signingDir | Out-Null
    $chars = [char[]]'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    $password = -join (1..24 | ForEach-Object { $chars | Get-Random })
    Set-Content -Path $passwordFile -Value $password -NoNewline
    & $sign -selfSignedCert US NA Easel Easel $password $cert -validityDays 3650
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $cert)) { throw 'Could not create the signing certificate.' }
    Write-Output "Created certificate: $cert"
}
$password = (Get-Content -Raw $passwordFile).Trim()

# Stage only the files the panel needs (no dev files like .debug or install.ps1).
$dist = Join-Path $root 'dist'
# Staged in Windows' temp folder: Dropbox locks files it is syncing.
$stage = Join-Path $env:TEMP 'easel-build-stage'
if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force $stage | Out-Null
foreach ($item in 'CSXS', 'css', 'js', 'jsx', 'index.html', 'LICENSE') {
    Copy-Item -Recurse (Join-Path $root $item) $stage
}

New-Item -ItemType Directory -Force $dist | Out-Null
$out = Join-Path $dist "Easel-$version.zxp"
if (Test-Path $out) { Remove-Item -Force $out }

# No timestamp: ZXPSignCmd 4.1.103 crashes when asked for one. Without it the
# package stays valid as long as the certificate (10 years from its creation).
& $sign -sign $stage $out $cert $password
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $out)) { throw 'Signing failed.' }

& $sign -verify $out
if ($LASTEXITCODE -ne 0) { throw 'The package did not verify.' }
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
Write-Output "Built: $out"
