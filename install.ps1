# Links this folder into After Effects' per-user CEP extensions folder.
$extensions = Join-Path $env:APPDATA 'Adobe\CEP\extensions'
$link = Join-Path $extensions 'com.easel.panel'

New-Item -ItemType Directory -Force $extensions | Out-Null
if (Test-Path -LiteralPath $link) {
    $item = Get-Item -LiteralPath $link -Force
    if ($item.LinkType -ne 'Junction') { throw "$link already exists and is not a junction." }
    if ($item.Target -contains $PSScriptRoot) { Write-Output "Already installed: $link"; exit 0 }
    throw "$link already points to $($item.Target)."
}
New-Item -ItemType Junction -Path $link -Target $PSScriptRoot | Out-Null
Write-Output "Installed: $link"
Write-Output "Restart After Effects, then open Window > Extensions > Easel."
