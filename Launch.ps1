param([string]$GameDir,[ValidateSet('player','host','client')][string]$Profile='player')
$ErrorActionPreference='Stop'
$packageRoot=$PSScriptRoot
$argsList=@('--profile',$Profile)
if($GameDir){$argsList+='--game',$GameDir}
& node (Join-Path $packageRoot 'tools/launch-release.cjs') @argsList
if($LASTEXITCODE -ne 0){throw 'MMOS Co-op launch failed'}