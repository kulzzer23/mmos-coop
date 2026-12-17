$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$outDir = Split-Path -Parent $repo
$stage = Join-Path ([System.IO.Path]::GetTempPath()) 'mmos-release-stage'
$root = Join-Path $stage 'mmos-coop-release'
$zip = Join-Path $outDir 'mmos-coop-release-v0.7.1.zip'

if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $root 'src'), (Join-Path $root 'tools'), (Join-Path $root 'test') -Force | Out-Null

foreach ($f in 'Launch.ps1', 'Start-MMOS-Co-op.cmd', 'Launch-Local-Test.cmd', 'LICENSE', 'PLAY.md', 'README.md') {
    Copy-Item -LiteralPath (Join-Path $repo $f) -Destination (Join-Path $root $f) -Force
}
Copy-Item -Path (Join-Path $repo 'src\*') -Destination (Join-Path $root 'src') -Force
Copy-Item -Path (Join-Path $repo 'tools\*') -Destination (Join-Path $root 'tools') -Force
Copy-Item -Path (Join-Path $repo 'test\*') -Destination (Join-Path $root 'test') -Force

if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
Compress-Archive -Path $root -DestinationPath $zip -CompressionLevel Optimal
Write-Output ('Wrote ' + $zip)
