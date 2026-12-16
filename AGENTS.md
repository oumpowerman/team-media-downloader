---
description: Project architecture guardrails and mandatory GitHub Release auto-update workflow for Team Media Downloader.
---

# Team Media Downloader — Project & Release Rules

## 1. Code Quality & Modularity
- Keep every non-lock source file strictly under **800 lines** (`backend/app/*.py`, `frontend/src/**/*.ts*`, `frontend/src/index.css`). Extract cohesive sub-modules rather than compressing code.
- Preserve existing cross-platform compatibility (Windows 10/11 via `start-windows.bat`, macOS Intel & Apple Silicon via `start-mac.command` with LF line endings and `0755` permissions).

## 2. Security & Git Hygiene
- NEVER commit or package personal secrets or runtime state: `.env`, `cookies.txt`, `data/`, `*.db*`, `.venv/`, `frontend/node_modules/`, `frontend/dist/`.
- Keep `update_source.json` pointed at the public release repository (`oumpowerman/team-media-downloader`) so distributed copies can auto-check updates.

## 3. Mandatory Version Bump & GitHub Release Workflow
Whenever code, UI, or dependencies are updated for release in `media-downloader`:
1. **Verify Frontend & Backend:**
   - Run `npm --prefix frontend run build` (`tsc -b && vite build`) with zero errors.
   - Verify line counts (`< 800` lines per source file) and run relevant backend sanity/API checks.
2. **Bump Version (`VERSION`) & Notes (`CHANGELOG.md`):**
   - Increment SemVer in `VERSION` (e.g., `1.0.1` for fixes/enhancements, `1.1.0` for major features) and prepend concise release notes under `## v<VERSION>` in `CHANGELOG.md` so the in-app What's New modal stays accurate.
3. **Rebuild Share Archive (`scripts/pack_share.ps1`):**
   - Run `powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\pack_share.ps1"` to regenerate `..\TeamMediaDownloader_Share.zip` with the latest `VERSION`, `update_source.json`, `backend/`, and `frontend/dist/`.
4. **Commit & Push to GitHub (`main`):**
   - Run `git status` to verify no secrets are staged, then commit (`git add -A && git commit -m "Release v<VERSION>"`) and push (`git push origin main`).
5. **Publish GitHub Release (`v<VERSION>`):**
   - Create matching GitHub Release `v<VERSION>` attaching `..\TeamMediaDownloader_Share.zip`:
     `gh release create "v<VERSION>" "..\TeamMediaDownloader_Share.zip" --title "Team Media Downloader v<VERSION>" --notes "<summary>"`
   - *(Or run `release-update.bat` / `scripts\release_github.ps1` to automate steps 1–5.)*
