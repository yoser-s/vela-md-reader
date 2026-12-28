# Build and package the AstroBox V2 plugin (ASCII only for Windows PowerShell 5 compatibility).
$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
if (Test-Path 'D:\devtools\rust\rustup') { $env:RUSTUP_HOME = 'D:\devtools\rust\rustup' }
if (Test-Path 'D:\devtools\rust\cargo') { $env:CARGO_HOME = 'D:\devtools\rust\cargo' }

# Pin Rust 1.93.1 so wasm32-wasip2 std imports wasi@0.2.6 (matching AstroBox host wasmtime 38).
$pinnedBin = 'D:\devtools\rust\rustup\toolchains\1.93.1-x86_64-pc-windows-gnu\bin'
if (Test-Path $pinnedBin) {
    $env:RUSTUP_TOOLCHAIN = '1.93.1'
    $env:RUSTC = "$pinnedBin\rustc.exe"
    $env:PATH = "$pinnedBin;$env:PATH"
} elseif (Test-Path 'D:\devtools\rust\cargo\bin') {
    $env:PATH = "D:\devtools\rust\cargo\bin;$env:PATH"
}

python "$root\scripts\build_dist.py"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
