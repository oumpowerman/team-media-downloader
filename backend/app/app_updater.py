from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

# Pure Python stdlib so this script can run inside launchers BEFORE pip install!

PROTECTED_TOP_NAMES = {
    ".env",
    ".venv",
    "venv",
    "data",
    "bin",
    "cookies.txt",
    ".git",
    "node_modules",
}

_CACHE_LOCK_TS = 0.0
_CACHE_RESULT: dict[str, Any] | None = None
_CACHE_TTL_SECONDS = 300


def _project_root() -> Path:
    return Path(__file__).resolve().parent.parent.parent


def read_local_version(project_dir: Path | None = None) -> str:
    root = project_dir or _project_root()
    v_file = root / "VERSION"
    if v_file.is_file():
        raw = v_file.read_text(encoding="utf-8-sig", errors="ignore").strip()
        if raw:
            return raw.lstrip("\ufeffvV")
    return "1.0.0"


def read_local_changelog(version_str: str, project_dir: Path | None = None) -> str:
    root = project_dir or _project_root()
    cl_file = root / "CHANGELOG.md"
    if not cl_file.is_file():
        return ""
    target = version_str.lstrip("\ufeffvV")
    capture = False
    lines: list[str] = []
    for line in cl_file.read_text(encoding="utf-8-sig", errors="ignore").splitlines():
        s = line.strip()
        if s.startswith("## "):
            header_ver = s[3:].strip().lstrip("vV").split(" ", 1)[0]
            if header_ver == target:
                capture = True
                continue
            if capture:
                break
        elif capture and s:
            lines.append(s)
    return "\n".join(lines)[:1200]


def _read_env_var(root: Path, key: str) -> str:
    env_val = os.getenv(key, "").strip()
    if env_val:
        return env_val
    env_file = root / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            clean = line.strip()
            if not clean or clean.startswith("#") or "=" not in clean:
                continue
            k, v = clean.split("=", 1)
            if k.strip() == key:
                return v.strip().strip('"').strip("'")
    return ""


def load_update_source(project_dir: Path | None = None) -> dict[str, str]:
    root = project_dir or _project_root()
    repo = _read_env_var(root, "GITHUB_UPDATE_REPO")
    asset_name = "TeamMediaDownloader_Share.zip"

    src_file = root / "update_source.json"
    if src_file.is_file():
        try:
            data = json.loads(src_file.read_text(encoding="utf-8"))
            if not repo:
                repo = str(data.get("github_repo") or "").strip()
            if data.get("asset_name"):
                asset_name = str(data["asset_name"]).strip()
        except Exception:
            pass

    repo = repo.replace("https://github.com/", "").strip("/")
    return {"github_repo": repo, "asset_name": asset_name}


def parse_semver(version_str: str) -> tuple[int, ...]:
    nums = [int(x) for x in re.findall(r"\d+", version_str or "")]
    return tuple(nums) if nums else (0, 0, 0)


def is_newer_version(remote: str, local: str) -> bool:
    r = list(parse_semver(remote))
    l = list(parse_semver(local))
    max_len = max(len(r), len(l), 3)
    r.extend([0] * (max_len - len(r)))
    l.extend([0] * (max_len - len(l)))
    return tuple(r) > tuple(l)


def check_app_update(force: bool = False, timeout_s: float = 5.0) -> dict[str, Any]:
    global _CACHE_LOCK_TS, _CACHE_RESULT
    now = time.time()
    if not force and _CACHE_RESULT is not None and (now - _CACHE_LOCK_TS) < _CACHE_TTL_SECONDS:
        return _CACHE_RESULT

    root = _project_root()
    current = read_local_version(root)
    src = load_update_source(root)
    repo = src["github_repo"]
    asset_name = src["asset_name"]

    result: dict[str, Any] = {
        "configured": bool(repo),
        "github_repo": repo,
        "asset_name": asset_name,
        "current_version": current,
        "latest_version": current,
        "update_available": False,
        "local_changelog": read_local_changelog(current, root),
        "release_notes": "",
        "release_url": f"https://github.com/{repo}/releases" if repo else "",
        "download_url": "",
        "published_at": "",
        "error": None,
    }

    if not repo:
        _CACHE_RESULT = result
        _CACHE_LOCK_TS = now
        return result

    api_url = f"https://api.github.com/repos/{repo}/releases/latest"
    req = urllib.request.Request(
        api_url,
        headers={
            "Accept": "application/vnd.github+json",
            "User-Agent": "TeamMediaDownloader-Updater/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
        tag = str(payload.get("tag_name") or payload.get("name") or "").strip()
        latest = tag.lstrip("vV") or current
        assets = payload.get("assets") or []
        chosen = next(
            (a for a in assets if str(a.get("name", "")).lower() == asset_name.lower()),
            next((a for a in assets if str(a.get("name", "")).lower().endswith(".zip")), None),
        )
        result["latest_version"] = latest
        result["update_available"] = is_newer_version(latest, current)
        result["release_notes"] = str(payload.get("body") or "").strip()[:1200]
        result["release_url"] = str(payload.get("html_url") or result["release_url"])
        result["published_at"] = str(payload.get("published_at") or "")
        result["download_url"] = str(chosen.get("browser_download_url") or "") if chosen else ""
    except urllib.error.HTTPError as exc:
        result["error"] = f"GitHub HTTP {exc.code}"
    except Exception as exc:
        result["error"] = str(exc)[:180]

    _CACHE_RESULT = result
    _CACHE_LOCK_TS = now
    return result


def apply_update_zip(zip_path: Path, project_dir: Path | None = None) -> dict[str, Any]:
    """
    Safely overlay updated application files from a release ZIP into project_dir.
    Preserves .env, .venv/, data/, bin/, and cookies.txt at all times.
    """
    root = (project_dir or _project_root()).resolve()
    updated_files = 0
    launcher_changed = False

    with zipfile.ZipFile(zip_path, "r") as zf:
        members = [m for m in zf.infolist() if not m.is_dir()]
        if not members:
            raise RuntimeError("Update archive is empty")

        top_segments = {Path(m.filename).parts[0] for m in members if Path(m.filename).parts}
        strip_prefix = len(top_segments) == 1 and any(len(Path(m.filename).parts) > 1 for m in members)

        rel_paths: list[tuple[zipfile.ZipInfo, Path]] = []
        has_frontend_dist = False
        for m in members:
            parts = Path(m.filename).parts
            if strip_prefix:
                parts = parts[1:]
            if not parts:
                continue
            if parts[0] in PROTECTED_TOP_NAMES or parts[0].startswith(".") and parts[0] != ".env.example":
                if parts[0] not in (".env.example", ".gitignore"):
                    continue
            rel = Path(*parts)
            target = (root / rel).resolve()
            if not target.is_relative_to(root):
                raise RuntimeError(f"Unsafe path in archive: {m.filename}")
            if len(parts) >= 2 and parts[0] == "frontend" and parts[1] == "dist":
                has_frontend_dist = True
            rel_paths.append((m, target))

        if has_frontend_dist:
            dist_dir = root / "frontend" / "dist"
            if dist_dir.exists():
                shutil.rmtree(dist_dir, ignore_errors=True)

        pycache_dir = root / "backend" / "app" / "__pycache__"
        if pycache_dir.exists():
            shutil.rmtree(pycache_dir, ignore_errors=True)

        for info, target in rel_paths:
            target.parent.mkdir(parents=True, exist_ok=True)
            data = zf.read(info.filename)
            target.write_bytes(data)
            if os.name != "nt" and target.name.endswith(".command"):
                os.chmod(target, 0o755)
            if target.name in ("start-windows.bat", "start-mac.command"):
                launcher_changed = True
            updated_files += 1

    return {
        "updated_files": updated_files,
        "launcher_changed": launcher_changed,
        "new_version": read_local_version(root),
    }


def _download_zip(url: str, dest: Path) -> None:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "TeamMediaDownloader-Updater/1.0"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp, open(dest, "wb") as fh:
        shutil.copyfileobj(resp, fh)


def run_cli_update_prompt() -> int:
    if os.getenv("TMD_SKIP_UPDATE") == "1":
        return 0

    info = check_app_update(force=True, timeout_s=4.0)
    if not info["configured"] or info["error"] or not info["update_available"] or not info["download_url"]:
        return 0

    print("")
    print("==================================================")
    print(f"  New Update Available: v{info['latest_version']} (Current: v{info['current_version']})")
    print("==================================================")
    if info["release_notes"]:
        for ln in info["release_notes"].splitlines()[:5]:
            if ln.strip():
                print(f"  {ln.strip()[:74]}")
        print("")

    try:
        answer = input("Download & update now (keeps your .env & history)? [Y/n]: ").strip().lower()
    except EOFError:
        return 0

    if answer in ("n", "no"):
        print("[Updater] Skipped. Launching current version...")
        return 0

    print("[Updater] Downloading latest package...")
    with tempfile.TemporaryDirectory() as td:
        zip_path = Path(td) / "update.zip"
        try:
            _download_zip(info["download_url"], zip_path)
            res = apply_update_zip(zip_path)
        except Exception as exc:
            print(f"[Updater] Update failed ({exc}). Launching existing version...")
            return 0

    print(f"[Updater] Updated {res['updated_files']} file(s) to v{res['new_version']}!")
    return 42


def main() -> int:
    parser = argparse.ArgumentParser(description="Team Media Downloader GitHub Releases Updater")
    parser.add_argument("--cli", action="store_true", help="Check GitHub Releases and prompt to update")
    args = parser.parse_args()
    if args.cli:
        return run_cli_update_prompt()
    print(json.dumps(check_app_update(force=True), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
