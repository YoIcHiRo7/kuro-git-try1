#!/usr/bin/env python3
"""Sync a KuroCat release and latest.json to the official Tencent Cloud CNB mirror.

Security:
  - Never hardcodes any token or credential.
  - Reads KUROCAT_CNB_TOKEN from the environment or ~/.kurocat-secrets/cnb.env.

Examples:
  # Sync latest release directly from a local release directory:
  python scripts/sync-cnb-release.py --from-dir ./release-assets --latest-json ./latest.json

  # Sync latest release from an SSH mirror server (reads latest.json & assets over SSH/SCP):
  python scripts/sync-cnb-release.py --from-ssh root@<host> --remote-releases /var/www/qianyi.one/kurocat/releases

  # Verify anonymous CNB mirror availability without uploading:
  python scripts/sync-cnb-release.py --verify-only
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_REPO = "kurocat/KuroCat"
DEFAULT_SECRET_FILE = Path.home() / ".kurocat-secrets" / "cnb.env"
DEFAULT_MAX_ASSET_MB = 90
GH_RELEASES_BASE = "https://github.com/qianyiai/KuroCat/releases/download"


def load_cnb_config(env_file: Path, repo_override: str | None) -> tuple[str, str]:
    token = os.environ.get("KUROCAT_CNB_TOKEN", "").strip()
    repo = (repo_override or os.environ.get("KUROCAT_CNB_REPO", "")).strip() or DEFAULT_REPO
    if (not token or not repo) and env_file.exists():
        for raw_line in env_file.read_text(encoding="utf-8-sig").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k, v = k.strip(), v.strip()
            if k == "KUROCAT_CNB_TOKEN" and not token:
                token = v
            elif k == "KUROCAT_CNB_REPO" and not repo_override and v:
                repo = v
    return repo, token


def api_request(
    method: str,
    url: str,
    token: str | None = None,
    json_body: dict | None = None,
    raw_bytes: bytes | None = None,
    timeout: int = 120,
    bypass_proxy: bool = False,
) -> tuple[int, bytes]:
    headers = {
        "User-Agent": "KuroCat-CNB-Sync/1.0",
        "Accept": "application/vnd.cnb.api+json",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if json_body is not None:
        data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    elif raw_bytes is not None:
        data = raw_bytes
        headers["Content-Type"] = "application/octet-stream"
        headers["Content-Length"] = str(len(raw_bytes))

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({}))
        if bypass_proxy
        else urllib.request.build_opener()
    )
    try:
        with opener.open(req, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:400]
        raise RuntimeError(f"HTTP {exc.code} {method} {url}: {detail}") from exc


def build_cnb_latest_json(latest: dict, repo: str, max_asset_bytes: int) -> tuple[dict, list[str]]:
    cnb_latest = json.loads(json.dumps(latest))
    tag = cnb_latest["tag_name"]
    web_base = f"https://cnb.cool/{repo}"
    upload_names: list[str] = []

    for asset in cnb_latest.get("assets", []):
        name = asset["name"]
        size = int(asset.get("size") or 0)
        orig_url = asset.get("browser_download_url", "")
        gh_url = f"{GH_RELEASES_BASE}/{tag}/{name}"
        is_win7_zip = "win7" in name.lower() and name.lower().endswith(".zip")

        if (size == 0 or size <= max_asset_bytes) and not is_win7_zip:
            cnb_url = f"{web_base}/-/releases/download/{tag}/{name}"
            asset["browser_download_url"] = cnb_url
            mirrors = []
            for candidate in [orig_url, gh_url]:
                if candidate and candidate != cnb_url and candidate not in mirrors:
                    mirrors.append(candidate)
            asset["mirror_urls"] = mirrors
            upload_names.append(name)
        else:
            mirrors = [u for u in [gh_url] if u and u != orig_url]
            asset["mirror_urls"] = mirrors

    return cnb_latest, upload_names


def push_latest_json_branch(repo: str, token: str, cnb_latest: dict, tag: str) -> None:
    web_base = f"https://cnb.cool/{repo}"
    work_dir = Path(tempfile.mkdtemp(prefix="kurocat-cnb-git-"))
    try:
        readme = (
            "# KuroCat 官方国内发布镜像（腾讯云 CNB）\n\n"
            "> **唯一官方网站**：[https://kurocat.org/](https://kurocat.org/)（谨防仿冒站 `kurocat.net`）\n"
            "> **开源主仓库**：[https://github.com/qianyiai/KuroCat](https://github.com/qianyiai/KuroCat)（MIT License）\n\n"
            "本仓库为 **KuroCat** 经 `kurocat.org` 域名认证的官方国内加速镜像，用于提供客户端自动更新兜底与高速安装包分流。\n\n"
            f"- **最新版本**：`{tag}`\n"
            f"- **全平台下载**：[Releases]({web_base}/-/releases) / [官网下载页](https://kurocat.org/download/)\n"
            "- **🧩 开源技能库（CNB 独立仓）**：[https://cnb.cool/kurocat/KuroCat-Skills](https://cnb.cool/kurocat/KuroCat-Skills) · [技能广场](https://kurocat.org/skills/)（源码完全公开，欢迎直接提 PR / Issue 投稿）\n"
            "- **🎨 社区皮肤广场**：[https://kurocat.org/skins/](https://kurocat.org/skins/)\n"
        )
        remote_url = f"https://cnb:{token}@cnb.cool/{repo}.git"
        env = os.environ.copy()
        env["GIT_TERMINAL_PROMPT"] = "0"

        clone = subprocess.run(
            ["git", "clone", "--depth", "1", remote_url, str(work_dir / "repo")],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        repo_dir = work_dir / "repo"
        if clone.returncode != 0:
            repo_dir.mkdir(parents=True, exist_ok=True)
            for cmd in [
                ["git", "init", "-b", "main"],
                ["git", "remote", "add", "origin", remote_url],
            ]:
                subprocess.run(cmd, cwd=repo_dir, env=env, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

        (repo_dir / "README.md").write_text(readme, encoding="utf-8", newline="\n")
        (repo_dir / "latest.json").write_text(
            json.dumps(cnb_latest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
            newline="\n",
        )

        subprocess.run(["git", "config", "user.name", "KuroCat Release Bot"], cwd=repo_dir, env=env, check=True)
        subprocess.run(["git", "config", "user.email", "release@kurocat.org"], cwd=repo_dir, env=env, check=True)
        subprocess.run(["git", "add", "README.md", "latest.json"], cwd=repo_dir, env=env, check=True)

        diff = subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=repo_dir, env=env)
        if diff.returncode != 0:
            subprocess.run(
                ["git", "commit", "-m", f"chore(release): sync {tag} latest.json"],
                cwd=repo_dir,
                env=env,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            subprocess.run(
                ["git", "push", "-u", "origin", "HEAD:main"],
                cwd=repo_dir,
                env=env,
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            print(f"[git] Pushed updated README.md & latest.json ({tag}) to {repo}@main")
        else:
            print(f"[git] latest.json ({tag}) already up to date on {repo}@main")
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def ensure_release(repo: str, token: str, tag: str, body_text: str) -> str:
    api_base = f"https://api.cnb.cool/{repo}"
    try:
        _, raw = api_request("GET", f"{api_base}/-/releases/tags/{tag}", token=token)
        rel = json.loads(raw.decode("utf-8"))
        print(f"[release] Reusing existing release {tag} (id={rel['id']})")
        return rel["id"]
    except RuntimeError:
        _, raw = api_request(
            "POST",
            f"{api_base}/-/releases",
            token=token,
            json_body={
                "tag_name": tag,
                "target_commitish": "main",
                "name": f"KuroCat {tag}",
                "body": body_text or f"KuroCat {tag} 官方国内镜像发布",
                "draft": False,
                "prerelease": False,
                "make_latest": "true",
            },
        )
        rel = json.loads(raw.decode("utf-8"))
        print(f"[release] Created release {tag} (id={rel['id']})")
        return rel["id"]


def upload_release_asset(repo: str, token: str, release_id: str, file_path: Path) -> None:
    api_base = f"https://api.cnb.cool/{repo}"
    size = file_path.stat().st_size
    _, raw = api_request(
        "POST",
        f"{api_base}/-/releases/{release_id}/asset-upload-url",
        token=token,
        json_body={"asset_name": file_path.name, "size": size, "overwrite": True},
    )
    info = json.loads(raw.decode("utf-8"))
    payload = file_path.read_bytes()
    api_request("PUT", info["upload_url"], token=None, raw_bytes=payload, timeout=300)
    api_request("POST", info["verify_url"], token=token, timeout=60)


def verify_anonymous_mirror(repo: str, bypass_proxy: bool) -> None:
    web_base = f"https://cnb.cool/{repo}"
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({}))
        if bypass_proxy
        else urllib.request.build_opener()
    )
    raw_url = f"{web_base}/-/git/raw/main/latest.json"
    t0 = time.time()
    req = urllib.request.Request(raw_url, headers={"User-Agent": "KuroCat-Verify/1.0"})
    with opener.open(req, timeout=10) as resp:
        data = resp.read()
        dt_ms = (time.time() - t0) * 1000
    latest = json.loads(data.decode("utf-8"))
    tag = latest.get("tag_name", "")
    print(f"[verify] raw latest.json HTTP 200 ({len(data)}B, {dt_ms:.0f}ms, tag={tag})")

    win_asset = next(
        (a for a in latest.get("assets", []) if a.get("name", "").lower().endswith("-x64-setup.exe")),
        None,
    )
    if not win_asset:
        print("[verify] No -x64-setup.exe asset found in latest.json; skipping binary probe")
        return
    dl_url = win_asset["browser_download_url"]
    expected_sha = (win_asset.get("digest") or "").replace("sha256:", "").strip().lower()
    t1 = time.time()
    req2 = urllib.request.Request(dl_url, headers={"User-Agent": "KuroCat-Verify/1.0"})
    with opener.open(req2, timeout=30) as resp2:
        final_host = urllib.parse.urlparse(resp2.geturl()).netloc
        blob = resp2.read()
        dt = time.time() - t1
    actual_sha = hashlib.sha256(blob).hexdigest()
    speed_mbs = (len(blob) / 1024 / 1024) / max(dt, 0.001)
    print(
        f"[verify] {win_asset['name']}: {len(blob)/1024/1024:.2f}MB in {dt:.2f}s "
        f"({speed_mbs:.2f} MB/s, host={final_host})"
    )
    if expected_sha and actual_sha != expected_sha:
        raise RuntimeError(f"SHA-256 mismatch! expected={expected_sha} actual={actual_sha}")
    print(f"[verify] SHA-256 OK ({actual_sha[:16]}...)")


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync KuroCat release artifacts to CNB mirror")
    parser.add_argument("--repo", default=None, help=f"CNB org/repo (default: {DEFAULT_REPO})")
    parser.add_argument("--env-file", type=Path, default=DEFAULT_SECRET_FILE, help="Local secret env file outside git")
    parser.add_argument("--from-dir", type=Path, default=None, help="Local directory containing release assets")
    parser.add_argument("--latest-json", type=Path, default=None, help="Local path to latest.json")
    parser.add_argument("--from-ssh", default=None, help="SSH target (e.g. root@host) hosting releases")
    parser.add_argument(
        "--remote-releases",
        default="/var/www/qianyi.one/kurocat/releases",
        help="Remote releases directory when using --from-ssh",
    )
    parser.add_argument("--max-mb", type=int, default=DEFAULT_MAX_ASSET_MB, help="Max single asset size in MB to sync")
    parser.add_argument("--dry-run", action="store_true", help="Preview assets without modifying CNB")
    parser.add_argument("--verify-only", action="store_true", help="Only test anonymous download from CNB")
    parser.add_argument("--bypass-proxy", action="store_true", help="Bypass HTTP/system proxy during verification")
    args = parser.parse_args()

    repo, token = load_cnb_config(args.env_file, args.repo)
    if args.verify_only:
        verify_anonymous_mirror(repo, bypass_proxy=args.bypass_proxy)
        return 0

    if not token and not args.dry_run:
        print(
            f"ERROR: KUROCAT_CNB_TOKEN not set (checked env and {args.env_file})",
            file=sys.stderr,
        )
        return 2

    if args.from_ssh:
        raw_latest = subprocess.check_output(
            ["ssh", "-o", "BatchMode=yes", args.from_ssh, f"cat {args.remote_releases}/latest.json"],
            timeout=20,
        ).decode("utf-8")
        latest = json.loads(raw_latest)
    elif args.latest_json:
        latest = json.loads(args.latest_json.read_text(encoding="utf-8"))
    else:
        parser.error("Specify either --verify-only, --from-ssh, or --from-dir + --latest-json")

    tag = latest["tag_name"]
    cnb_latest, upload_names = build_cnb_latest_json(latest, repo, args.max_mb * 1024 * 1024)
    print(f"[plan] repo={repo} tag={tag} assets_to_sync={len(upload_names)} (max_mb={args.max_mb})")
    for n in upload_names:
        print(f"  - {n}")
    if args.dry_run:
        return 0

    push_latest_json_branch(repo, token, cnb_latest, tag)
    release_id = ensure_release(repo, token, tag, latest.get("body") or "")

    temp_assets_dir = Path(tempfile.mkdtemp(prefix="kurocat-cnb-assets-")) if args.from_ssh else None
    try:
        for name in upload_names:
            if args.from_ssh:
                assert temp_assets_dir is not None
                local_path = temp_assets_dir / name
                subprocess.run(
                    ["scp", "-q", "-o", "BatchMode=yes", f"{args.from_ssh}:{args.remote_releases}/{tag}/{name}", str(local_path)],
                    check=True,
                )
            else:
                assert args.from_dir is not None
                local_path = args.from_dir / name
                if not local_path.exists():
                    raise FileNotFoundError(f"Missing release asset: {local_path}")
            t0 = time.time()
            upload_release_asset(repo, token, release_id, local_path)
            print(f"  OK {name:46s} {local_path.stat().st_size/1024/1024:6.2f}MB ({time.time()-t0:.1f}s)")
    finally:
        if temp_assets_dir:
            shutil.rmtree(temp_assets_dir, ignore_errors=True)

    verify_anonymous_mirror(repo, bypass_proxy=args.bypass_proxy)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
