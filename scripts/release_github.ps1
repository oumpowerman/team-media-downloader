param(
    [string]$Version = "",
    [string]$Notes = ""
)

$ErrorActionPreference = "Stop"
$projectDir = Split-Path -Parent $PSScriptRoot
$parentDir = Split-Path -Parent $projectDir
$zipPath = Join-Path $parentDir "TeamMediaDownloader_Share.zip"
$versionFile = Join-Path $projectDir "VERSION"
$ghExe = "C:\Program Files\GitHub CLI\gh.exe"
if (-not (Test-Path $ghExe)) { $ghExe = "gh" }

Set-Location $projectDir

$current = if (Test-Path $versionFile) { (Get-Content $versionFile -Raw).Trim() } else { "1.0.0" }
$parts = $current -split "\."
$suggested = if ($parts.Count -ge 3 -and ($parts[2] -match "^\d+$")) {
    "$($parts[0]).$($parts[1]).$([int]$parts[2] + 1)"
} else {
    "1.0.1"
}

if (-not $Version) {
    Write-Host "Current version: v$current" -ForegroundColor Cyan
    $inputVer = Read-Host "Enter new release version (default: $suggested)"
    $Version = if ($inputVer.Trim()) { $inputVer.Trim().TrimStart("v", "V") } else { $suggested }
}
$Version = $Version.TrimStart("v", "V")

if (-not $Notes) {
    $inputNotes = Read-Host "Release notes (optional summary of new features)"
    $Notes = if ($inputNotes.Trim()) { $inputNotes.Trim() } else { "Update v$Version" }
}

Write-Host "`n[1/5] Updating VERSION -> $Version..." -ForegroundColor Yellow
[System.IO.File]::WriteAllText($versionFile, "$Version`n", (New-Object System.Text.UTF8Encoding($false)))

Write-Host "[2/5] Building frontend (npm run build)..." -ForegroundColor Yellow
Set-Location (Join-Path $projectDir "frontend")
npm run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed!" }

Write-Host "[3/5] Packaging TeamMediaDownloader_Share.zip..." -ForegroundColor Yellow
Set-Location $projectDir
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $projectDir "scripts\pack_share.ps1")
if ($LASTEXITCODE -ne 0) { throw "pack_share.ps1 failed!" }

Write-Host "[4/5] Committing and pushing to GitHub..." -ForegroundColor Yellow
git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
    git commit -m "Release v$Version"
}
git push -u origin main
if ($LASTEXITCODE -ne 0) { throw "git push failed!" }

Write-Host "[5/5] Creating GitHub Release v$Version..." -ForegroundColor Yellow
& $ghExe release create "v$Version" $zipPath --title "Team Media Downloader v$Version" --notes $Notes
if ($LASTEXITCODE -ne 0) { throw "gh release create failed!" }

Write-Host "`nDONE! Published v$Version to GitHub Releases." -ForegroundColor Green
Write-Host "Friends launching start-windows.bat or start-mac.command will auto-detect v$Version!" -ForegroundColor Cyan
