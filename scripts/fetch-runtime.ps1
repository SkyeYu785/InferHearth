param(
    [ValidateSet("all", "cpu", "cuda")]
    [string]$Runtime = "all",
    [switch]$Force,
    [switch]$SkipHashCheck
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$RuntimeRoot = Join-Path $ProjectRoot "src-tauri\resources\runtime\llama.cpp"
$CacheRoot = Join-Path $ProjectRoot ".runtime-cache"
$Version = "b12921"

$Assets = @{
    cpu = @{
        Archive = "llama-$Version-bin-win-cpu-x64.zip"
        Url = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/llama-$Version-bin-win-cpu-x64.zip"
        Sha256 = "808655544475B6902463826516D6A7095E1C6F5CF10F13407DC73396006A5687"
        Target = Join-Path $RuntimeRoot "cpu"
    }
    cuda = @{
        Archive = "llama-$Version-bin-win-cuda-13.5-x64.zip"
        Url = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/llama-$Version-bin-win-cuda-13.5-x64.zip"
        Sha256 = "DD5D768D35B606C438358D734BC8088946074D53AA07CC313FFFB3C876F67238"
        Target = Join-Path $RuntimeRoot "cuda"
        ExtraArchive = "cudart-llama-bin-win-cuda-13.5-x64.zip"
        ExtraUrl = "https://github.com/ggml-org/llama.cpp/releases/download/$Version/cudart-llama-bin-win-cuda-13.5-x64.zip"
        ExtraSha256 = "C2BF4CC202BFBAAA7A0B75F5082457C3811326947BB216059B72839D844E9CBA"
    }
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
        $actual = (Get-FileHash -Path $Destination -Algorithm SHA256).Hash
        if ($actual -ne $ExpectedSha256) {
            throw "SHA256 mismatch for $Destination. Expected $ExpectedSha256 but got $actual. Refusing to install an unverified runtime."
        }
        Write-Host "SHA256 OK: $(Split-Path -Leaf $Destination)" -ForegroundColor Green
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

    if ((Test-Path $Target) -and $Force) {
        Remove-Item -Recurse -Force $Target
    }
    New-Item -ItemType Directory -Force -Path $Target | Out-Null

    if (Test-Path $ExtractRoot) { Remove-Item -Recurse -Force $ExtractRoot }
    New-Item -ItemType Directory -Force -Path $ExtractRoot | Out-Null
    Write-Host "Extracting $Kind runtime ..." -ForegroundColor Cyan
    Expand-Archive -Path $CacheArchive -DestinationPath $ExtractRoot -Force
    Copy-Item -Path (Join-Path $ExtractRoot "*") -Destination $Target -Recurse -Force

    if ($Spec.ExtraArchive) {
        $ExtraCache = Join-Path $CacheRoot $Spec.ExtraArchive
        Get-Archive -Url $Spec.ExtraUrl -Destination $ExtraCache -ExpectedSha256 $Spec.ExtraSha256
        Write-Host "Extracting CUDA runtime DLLs ..." -ForegroundColor Cyan
        $ExtraExtract = Join-Path $CacheRoot "extract-$Kind-cudart"
        if (Test-Path $ExtraExtract) { Remove-Item -Recurse -Force $ExtraExtract }
        New-Item -ItemType Directory -Force -Path $ExtraExtract | Out-Null
        Expand-Archive -Path $ExtraCache -DestinationPath $ExtraExtract -Force
        Copy-Item -Path (Join-Path $ExtraExtract "*") -Destination $Target -Recurse -Force
    }

    $server = Join-Path $Target "llama-server.exe"
    if (-not (Test-Path $server)) {
        throw "Runtime installation failed: llama-server.exe was not found in $Target"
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

$manifest = Join-Path $RuntimeRoot "manifest.json"
if (-not (Test-Path $manifest)) {
    Write-Warning "The runtime manifest.json was not found at $manifest"
}

foreach ($kind in @("cpu", "cuda")) {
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
