param(
    [ValidateSet("all", "cpu", "cuda", "vulkan")]
    [string]$Runtime = "all",
    [switch]$Force,
    [switch]$SkipHashCheck
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.IO.Compression.FileSystem

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $ProjectRoot "src-tauri\resources\runtime\llama.cpp"
$CacheRoot = Join-Path $ProjectRoot ".runtime-cache"
$Version = "b13098"

$Assets = @{
    cpu = @{
        Archive = "llama-$Version-bin-win-cpu-x64.zip"
        Url = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/llama-$Version-bin-win-cpu-x64.zip"
        Sha256 = "EDB9BEA2C1365F09508DBE6E1090E31C20BA4C3AF64540494DA4BEF56B120283"
        Target = Join-Path $RuntimeRoot "cpu"
    }
    cuda = @{
        Archive = "llama-$Version-bin-win-cuda-13.5-x64.zip"
        Url = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/llama-$Version-bin-win-cuda-13.5-x64.zip"
        Sha256 = "520E94044CAA2FCD6C90C962C9BD0053DD2D32B617115E20254CEDB43D184105"
        Target = Join-Path $RuntimeRoot "cuda"
        ExtraArchive = "cudart-llama-bin-win-cuda-13.5-x64.zip"
        ExtraUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/cudart-llama-bin-win-cuda-13.5-x64.zip"
        ExtraSha256 = "C2BF4CC202BFBAAA7A0B75F5082457C3811326947BB216059B72839D844E9CBA"
    }
    vulkan = @{
        Archive = "llama-$Version-bin-win-vulkan-x64.zip"
        Url = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/llama-$Version-bin-win-vulkan-x64.zip"
        Sha256 = "5DB8455B6047FC7A17524B5244C9E1F5A3855BFEFF9E889A4C4B7EEB37EA4A95"
        Target = Join-Path $RuntimeRoot "vulkan"
    }
}

# Hash and unzip through .NET rather than Get-FileHash/Expand-Archive: some hosts
# (including CI runners) do not load the Utility/Archive modules those cmdlets live in.
function Get-Sha256Hex {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        return ([System.BitConverter]::ToString($sha.ComputeHash($stream))).Replace("-", "")
    }
    finally {
        $stream.Dispose()
        $sha.Dispose()
    }
}

function Expand-ZipArchive {
    param(
        [string]$Archive,
        [string]$Destination
    )
    [System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)
}

function Get-Archive {
    param(
        [string]$Url,
        [string]$Destination,
        [string]$ExpectedSha256
    )
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Destination) | Out-Null
    if (-not (Test-Path $Destination) -or $Force) {
        Write-Host "Downloading $(Split-Path -Leaf $Destination) ..." -ForegroundColor Cyan
        try {
            Start-BitsTransfer -Source $Url -Destination $Destination -Description "InferHearth runtime"
        }
        catch {
            Write-Host "BITS transfer unavailable, falling back to HTTP download." -ForegroundColor Yellow
            Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing
        }
    }
    if (-not $SkipHashCheck) {
        $actual = Get-Sha256Hex -Path $Destination
        if ($actual -ne $ExpectedSha256) {
            throw "SHA256 mismatch for $Destination. Expected $ExpectedSha256 but got $actual. Refusing to install an unverified runtime."
        }
        Write-Host "SHA256 OK: $(Split-Path -Leaf $Destination)" -ForegroundColor Green
    }
}

# Only the files needed by llama-server are installed. The official archives also
# contain the CLI tools (llama-cli, llama-bench, llama-connect, ...), the RPC backend
# and their implementation DLLs; keeping them only inflates the installer and the
# antivirus surface. llama-server.exe is a thin launcher and cannot run without the
# implementation, llama, mtmd, ggml and CPU backend DLLs below.
$KeepFiles = @(
    "llama-server.exe",
    "llama-server-impl.dll",
    "llama-common.dll",
    "llama.dll",
    "mtmd.dll",
    "ggml.dll",
    "ggml-base.dll",
    "libomp.dll",
    "LICENSE-LLVM-OpenMP"
)
$KeepPatterns = @("ggml-cpu-*.dll")
$CudaKeepFiles = @("ggml-cuda.dll")
$CudaKeepPatterns = @(
    "cudart64_*.dll",
    "cublas64_*.dll",
    "cublasLt64_*.dll"
)
# The Vulkan build is the same server with the cross-vendor backend. The Vulkan loader
# (vulkan-1.dll) is installed by the graphics driver and is intentionally not copied.
$VulkanKeepFiles = @("ggml-vulkan.dll")

function Copy-RuntimeFiles {
    param(
        [string]$SourceRoot,
        [string]$Target,
        [string[]]$Files,
        [string[]]$Patterns
    )
    Get-ChildItem -Path $SourceRoot -Recurse -File | ForEach-Object {
        $name = $_.Name
        $keep = $Files -contains $name
        if (-not $keep) {
            foreach ($pattern in $Patterns) {
                if ($name -like $pattern) {
                    $keep = $true
                    break
                }
            }
        }
        if ($keep) {
            Copy-Item -Path $_.FullName -Destination (Join-Path $Target $name) -Force
        }
    }
}

function Install-Runtime {
    param(
        [string]$Kind,
        [hashtable]$Spec
    )
    $Target = $Spec.Target
    $CacheArchive = Join-Path $CacheRoot $Spec.Archive
    $ExtractRoot = Join-Path $CacheRoot "extract-$Kind"

    Get-Archive -Url $Spec.Url -Destination $CacheArchive -ExpectedSha256 $Spec.Sha256

    # Recreate the directory so files left over from an older, full-archive install
    # (for example llama-cli.exe or ggml-rpc.dll) do not survive an upgrade.
    if (Test-Path $Target) {
        Remove-Item -Recurse -Force $Target
    }
    New-Item -ItemType Directory -Force -Path $Target | Out-Null

    if (Test-Path $ExtractRoot) { Remove-Item -Recurse -Force $ExtractRoot }
    New-Item -ItemType Directory -Force -Path $ExtractRoot | Out-Null
    Write-Host "Extracting $Kind runtime ..." -ForegroundColor Cyan
    Expand-ZipArchive -Archive $CacheArchive -Destination $ExtractRoot
    $files = @($KeepFiles)
    $patterns = @($KeepPatterns)
    if ($Kind -eq "cuda") {
        $files += $CudaKeepFiles
        $patterns += $CudaKeepPatterns
    }
    if ($Kind -eq "vulkan") {
        $files += $VulkanKeepFiles
    }
    Copy-RuntimeFiles -SourceRoot $ExtractRoot -Target $Target -Files $files -Patterns $patterns

    if ($Spec.ExtraArchive) {
        $ExtraCache = Join-Path $CacheRoot $Spec.ExtraArchive
        Get-Archive -Url $Spec.ExtraUrl -Destination $ExtraCache -ExpectedSha256 $Spec.ExtraSha256
        Write-Host "Extracting CUDA runtime DLLs ..." -ForegroundColor Cyan
        $ExtraExtract = Join-Path $CacheRoot "extract-$Kind-cudart"
        if (Test-Path $ExtraExtract) { Remove-Item -Recurse -Force $ExtraExtract }
        New-Item -ItemType Directory -Force -Path $ExtraExtract | Out-Null
        Expand-ZipArchive -Archive $ExtraCache -Destination $ExtraExtract
        Copy-RuntimeFiles -SourceRoot $ExtraExtract -Target $Target -Files @() -Patterns $CudaKeepPatterns
    }

    $server = Join-Path $Target "llama-server.exe"
    if (-not (Test-Path $server)) {
        throw "Runtime installation failed: llama-server.exe was not found in $Target"
    }
    foreach ($name in $KeepFiles) {
        if (-not (Test-Path (Join-Path $Target $name))) {
            throw "Runtime installation failed: $name was not found in $Target"
        }
    }
    if ($Kind -eq "cuda") {
        foreach ($pattern in @($CudaKeepFiles) + @($CudaKeepPatterns)) {
            if (-not (Get-ChildItem -Path $Target -Filter $pattern -File -ErrorAction SilentlyContinue)) {
                throw "CUDA runtime installation failed: no file matched $pattern in $Target"
            }
        }
    }
    if ($Kind -eq "vulkan") {
        foreach ($name in $VulkanKeepFiles) {
            if (-not (Test-Path (Join-Path $Target $name))) {
                throw "Vulkan runtime installation failed: $name was not found in $Target"
            }
        }
    }
    $cpuBackends = Get-ChildItem -Path $Target -Filter "ggml-cpu-*.dll" -File -ErrorAction SilentlyContinue
    if (-not $cpuBackends) {
        throw "Runtime installation failed: no ggml-cpu-*.dll backend was found in $Target"
    }
    Write-Host "$Kind runtime installed to $Target" -ForegroundColor Green
}

New-Item -ItemType Directory -Force -Path $CacheRoot | Out-Null
New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null

if ($Runtime -eq "all" -or $Runtime -eq "cpu") {
    Install-Runtime -Kind "cpu" -Spec $Assets.cpu
}
if ($Runtime -eq "all" -or $Runtime -eq "cuda") {
    Install-Runtime -Kind "cuda" -Spec $Assets.cuda
}
if ($Runtime -eq "all" -or $Runtime -eq "vulkan") {
    Install-Runtime -Kind "vulkan" -Spec $Assets.vulkan
}

$manifest = Join-Path $RuntimeRoot "manifest.json"
if (-not (Test-Path $manifest)) {
    Write-Warning "The runtime manifest.json was not found at $manifest"
}

foreach ($kind in @("cpu", "cuda", "vulkan")) {
    $server = Join-Path $RuntimeRoot "$kind\llama-server.exe"
    if (Test-Path $server) {
        Write-Host "`n$($kind.ToUpper()) runtime version:" -ForegroundColor Cyan
        $outFile = Join-Path $CacheRoot "version-$kind.out.txt"
        $errFile = Join-Path $CacheRoot "version-$kind.err.txt"
        Start-Process -FilePath $server -ArgumentList "--version" -NoNewWindow -Wait -RedirectStandardOutput $outFile -RedirectStandardError $errFile | Out-Null
        $lines = @()
        if (Test-Path $outFile) { $lines += Get-Content $outFile }
        if (Test-Path $errFile) { $lines += Get-Content $errFile }
        $lines | Where-Object { $_ -match "^version:|^built with" } | ForEach-Object { Write-Host $_ }
    }
}

Write-Host "`nDone. Build the installer with: pnpm tauri build" -ForegroundColor Green
