# Builds the static WebAssembly GekkoNet library with the Emscripten toolchain bundled in a Unity editor.
# Unity links this archive into every web player, so build it with the Emscripten version of the supported editor.
# Requires PowerShell 7. The library has no UDP adapter (GEKKONET_NO_ASIO): browsers cannot open UDP sockets.
param([string]$Editor = 'D:/Unity/6000.7.1f1/Editor')
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$tools = Join-Path $Editor 'Data/PlaybackEngines/WebGLSupport/BuildTools/Emscripten'
$emscripten = Join-Path $tools 'emscripten'
if (!(Test-Path -LiteralPath "$emscripten/em++.bat")) { throw "Web Build Support is not installed for $Editor." }

& git -C $root submodule update --init GekkoNet
if ($LASTEXITCODE) { throw 'Submodule checkout failed' }
if (& git -C "$root/GekkoNet" status --porcelain) { throw 'The native submodule contains local edits. Refusing to mislabel an unpinned binary.' }

# Patch a copy, so the upstream checkout stays clean. The Emscripten cache is kept between runs.
$work = "$root/build/gekkonet-web"
foreach ($folder in 'source', 'obj', 'libGekkoNet.a') {
    if (Test-Path -LiteralPath "$work/$folder") { Remove-Item -LiteralPath "$work/$folder" -Recurse -Force }
}
New-Item -ItemType Directory -Force -Path "$work/source", "$work/obj" | Out-Null
Copy-Item -LiteralPath "$root/GekkoNet/GekkoLib" -Destination "$work/source" -Recurse
& git -C $root apply --directory=build/gekkonet-web/source "$root/gekkonet-disconnect.patch"
if ($LASTEXITCODE) { throw 'Native disconnect patch did not apply cleanly.' }

$variables = @{
    EM_CONFIG = "$work/emscripten-config.py"; EM_CACHE = "$work/cache"
    EMSDK_PYTHON = (Get-ChildItem -LiteralPath "$tools/python" -Recurse -Filter python.exe | Select-Object -First 1).FullName
}
$node = (Get-ChildItem -LiteralPath "$tools/node" -Recurse -Filter node.exe | Select-Object -First 1).FullName
$forward = { param($path) $path.Replace('\', '/') }
@(
    "LLVM_ROOT = '$(& $forward "$tools/llvm")'"
    "BINARYEN_ROOT = '$(& $forward "$tools/binaryen")'"
    "NODE_JS = '$(& $forward $node)'"
) | Set-Content -LiteralPath $variables.EM_CONFIG
$previous = @{}
foreach ($name in $variables.Keys) { $previous[$name] = [Environment]::GetEnvironmentVariable($name); Set-Item "env:$name" $variables[$name] }

$flags = '-std=gnu++20', '-O3', '-DNDEBUG', '-DGEKKONET_STATIC', '-DGEKKONET_NO_ASIO'
Push-Location "$work/source/GekkoLib"
try {
    $sources = Get-ChildItem -LiteralPath 'src' -Filter *.cpp | Sort-Object Name
    # Relative paths keep the checkout location out of the archive. The first file fills the cache; the rest run in parallel.
    $compile = {
        $name = $_.BaseName
        $emxx = $using:emscripten + '/em++.bat'
        $options = $using:flags
        & $emxx @options -Iinclude -Iinclude/private -Ithirdparty -c "src/$name.cpp" -o "../../obj/$name.o"
        if ($LASTEXITCODE) { throw "Compiling $name.cpp failed." }
    }
    $sources | Select-Object -First 1 | ForEach-Object -Parallel $compile
    $sources | Select-Object -Skip 1 | ForEach-Object -Parallel $compile -ThrottleLimit 6
    $objects = $sources | ForEach-Object { "../../obj/$($_.BaseName).o" }
    $missing = $objects | Where-Object { !(Test-Path -LiteralPath $_) }
    if ($missing) { throw "Not compiled: $($missing -join ', ')" }
    & "$emscripten/emar.bat" rcsD '../../libGekkoNet.a' @objects
    if ($LASTEXITCODE) { throw 'Creating the archive failed.' }
} finally {
    Pop-Location
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
}

$destination = "$root/Unity/Packages/com.nykwil.gekkonet/Runtime/Plugins/WebGL"
New-Item -ItemType Directory -Force $destination | Out-Null
Copy-Item -LiteralPath "$work/libGekkoNet.a" -Destination $destination
$revision = & git -C "$root/GekkoNet" rev-parse HEAD
[ordered]@{
    source = 'https://github.com/HeatXD/GekkoNet'
    revision = $revision
    patch = 'gekkonet-disconnect.patch'
    patchSha256 = (Get-FileHash -LiteralPath "$root/gekkonet-disconnect.patch").Hash
    platform = 'WebAssembly (wasm32)'
    configuration = $flags -join ' '
    emscriptenVersion = (Get-Content -Raw -LiteralPath "$emscripten/emscripten-version.txt").Trim().Trim('"')
    unityVersion = Split-Path (Split-Path $Editor -Parent) -Leaf
    headerSha256 = (Get-FileHash -LiteralPath "$root/GekkoNet/GekkoLib/include/gekkonet.h").Hash
    binarySha256 = (Get-FileHash -LiteralPath "$destination/libGekkoNet.a").Hash
} | ConvertTo-Json | Set-Content -LiteralPath "$destination/build-provenance.json"
Write-Output "Built web GekkoNet $revision"
