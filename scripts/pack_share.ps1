$ErrorActionPreference = "Stop"

$projectDir = Split-Path -Parent $PSScriptRoot
$parentDir = Split-Path -Parent $projectDir
$outZip = Join-Path $parentDir "TeamMediaDownloader_Share.zip"
$staging = Join-Path $env:TEMP ("tmd_share_" + [guid]::NewGuid().ToString("N"))

try {
    $rootTarget = Join-Path $staging "TeamMediaDownloader"
    New-Item -ItemType Directory -Path $rootTarget -Force | Out-Null

    # Copy top-level safe files (never .env, cookies.txt, or personal data)
    $topFiles = @(
        "VERSION",
        "CHANGELOG.md",
        "update_source.json",
        ".env.example",
        ".gitignore",
        "start-windows.bat",
        "start-mac.command",
        "READ_ME_FIRST.txt",
        "README.md",
        "Dockerfile",
        "docker-compose.yml",
        "cloudflared-config.example.yml"
    )
    foreach ($f in $topFiles) {
        $src = Join-Path $projectDir $f
        if (Test-Path $src) {
            Copy-Item $src -Destination (Join-Path $rootTarget $f) -Force
        }
    }

    # Copy backend source without __pycache__ / *.pyc
    $backendSrc = Join-Path $projectDir "backend"
    $backendDst = Join-Path $rootTarget "backend"
    New-Item -ItemType Directory -Path $backendDst -Force | Out-Null
    Get-ChildItem -Path $backendSrc -Recurse -File | Where-Object {
        $_.FullName -notmatch "\\__pycache__\\" -and $_.Extension -ne ".pyc"
    } | ForEach-Object {
        $rel = $_.FullName.Substring($backendSrc.Length).TrimStart("\")
        $destFile = Join-Path $backendDst $rel
        New-Item -ItemType Directory -Path (Split-Path -Parent $destFile) -Force | Out-Null
        Copy-Item $_.FullName -Destination $destFile -Force
    }

    # Copy pre-built frontend\dist so friends do NOT need Node.js
    $distSrc = Join-Path $projectDir "frontend\dist"
    if (-not (Test-Path (Join-Path $distSrc "index.html"))) {
        throw "frontend\dist\index.html not found. Please build frontend first."
    }
    $distDst = Join-Path $rootTarget "frontend\dist"
    New-Item -ItemType Directory -Path $distDst -Force | Out-Null
    Copy-Item -Path (Join-Path $distSrc "*") -Destination $distDst -Recurse -Force

    if (Test-Path $outZip) {
        Remove-Item $outZip -Force
    }
    Compress-Archive -Path $rootTarget -DestinationPath $outZip -CompressionLevel Optimal

    # Ensure start-mac.command inside the ZIP preserves Unix +x (0755) & LF line endings
    $venvPython = Join-Path $projectDir ".venv\Scripts\python.exe"
    if (Test-Path $venvPython) {
        & $venvPython -c @"
import zipfile, os
zp = r'$outZip'
tmp = zp + '.tmp'
with zipfile.ZipFile(zp, 'r') as zin, zipfile.ZipFile(tmp, 'w', compression=zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename.endswith('start-mac.command'):
            data = data.replace(b'\r\n', b'\n')
            zi = zipfile.ZipInfo(item.filename, item.date_time)
            zi.create_system = 3  # Unix
            zi.external_attr = (0o100755 << 16)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zout.writestr(zi, data)
        else:
            zout.writestr(item, data)
os.replace(tmp, zp)
"@
    }

    $sizeKB = [math]::Round((Get-Item $outZip).Length / 1KB, 1)
    Write-Host ""
    Write-Host "SUCCESS! Created cross-platform (Windows + Mac) ready-to-share ZIP:" -ForegroundColor Green
    Write-Host "  $outZip ($sizeKB KB)" -ForegroundColor Cyan
    Write-Host "Windows: double-click start-windows.bat | Mac: double-click start-mac.command"
}
finally {
    if (Test-Path $staging) {
        Remove-Item $staging -Recurse -Force -ErrorAction SilentlyContinue
    }
}
