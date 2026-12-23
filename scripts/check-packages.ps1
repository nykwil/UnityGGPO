# Release-hygiene checks for the distributable packages. Runs locally and in CI.
#  - every package file and folder (outside Samples~) has a committed .meta
#  - each shipped GekkoNet library, the patch and the pinned header match its build-provenance.json
#  - the GekkoNet submodule pin matches the provenance revision
#  - SharedGame's GekkoNet dependency matches the GekkoNet package version
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path $PSScriptRoot -Parent))
$packages = Join-Path $root 'Unity/Packages'
$failures = [Collections.Generic.List[string]]::new()

foreach ($package in 'com.nykwil.gekkonet', 'SharedGame') {
    $dir = Join-Path $packages $package
    Get-ChildItem -LiteralPath $dir -Recurse -Force |
        Where-Object { $_.Name -notlike '*.meta' -and $_.FullName -notmatch '[\\/]Samples~([\\/]|$)' -and $_.Name -ne 'Samples~' } |
        ForEach-Object { if (-not (Test-Path -LiteralPath ($_.FullName + '.meta'))) { $failures.Add("Missing .meta: $($_.FullName.Substring($root.Length + 1))") } }
}

function Hash([string]$path) { (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash }
$header = Join-Path $root 'GekkoNet/GekkoLib/include/gekkonet.h'
$hasHeader = Test-Path -LiteralPath $header
if ($hasHeader) {
    # Also hash with LF endings so a CRLF checkout does not produce a false mismatch.
    $bytes = [Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText($header).Replace("`r`n", "`n"))
    $headerHashes = (-join ([Security.Cryptography.SHA256]::HashData($bytes) | ForEach-Object { $_.ToString('X2') })), (Hash $header)
    $pin = (& git -C $root ls-files -s GekkoNet).Split(' ')[1]
} else { Write-Output 'SKIP header/submodule checks: GekkoNet submodule not checked out.' }
foreach ($binary in 'Windows/x86_64/GekkoNet.dll', 'WebGL/libGekkoNet.a') {
    $path = Join-Path $packages "com.nykwil.gekkonet/Runtime/Plugins/$binary"
    $provenance = Get-Content -Raw (Join-Path (Split-Path $path -Parent) 'build-provenance.json') | ConvertFrom-Json
    if ((Hash $path) -ne $provenance.binarySha256) { $failures.Add("$binary does not match its build-provenance.json binarySha256.") }
    if ((Hash (Join-Path $root $provenance.patch)) -ne $provenance.patchSha256) { $failures.Add("$($provenance.patch) does not match the patchSha256 of $binary.") }
    if (!$hasHeader) { continue }
    if ($provenance.headerSha256 -notin $headerHashes) { $failures.Add("Pinned gekkonet.h does not match the headerSha256 of $binary.") }
    if ($pin -ne $provenance.revision) { $failures.Add("GekkoNet submodule pin $pin differs from the revision of $binary, $($provenance.revision).") }
}

$gekko = Get-Content -Raw (Join-Path $packages 'com.nykwil.gekkonet/package.json') | ConvertFrom-Json
$shared = Get-Content -Raw (Join-Path $packages 'SharedGame/package.json') | ConvertFrom-Json
if ($shared.dependencies.'com.nykwil.gekkonet' -ne $gekko.version) { $failures.Add("SharedGame depends on GekkoNet $($shared.dependencies.'com.nykwil.gekkonet') but the package is $($gekko.version).") }

if ($failures.Count) { $failures | ForEach-Object { Write-Error $_ -ErrorAction Continue }; exit 1 }
Write-Output "PASS package hygiene: metas, native provenance, submodule pin and dependency versions ($($gekko.name) $($gekko.version), $($shared.name) $($shared.version))"
