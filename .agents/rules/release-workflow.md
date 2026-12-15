---
trigger: always_on
description: Mandatory version bump, share-ZIP rebuild, git push, and GitHub Release rule for media-downloader updates.
---

Whenever modifying features or fixes in `media-downloader` that users will run:
1. Build `frontend` (`npm --prefix frontend run build`), verify all non-lock source files remain `< 800` lines, and verify backend checks pass.
2. Bump SemVer in `VERSION` (patch `+0.0.1` for enhancements/fixes, minor `+0.1.0` for major features).
3. Run `scripts\pack_share.ps1` to update `..\TeamMediaDownloader_Share.zip`.
4. Audit `git status` (never stage `.env`, `cookies.txt`, `data/`, `.venv/`), commit, push to `origin main`, and publish a GitHub Release tagged `v<VERSION>` with `..\TeamMediaDownloader_Share.zip` attached so `start-windows.bat` / `start-mac.command` and Admin UI auto-update cleanly.
