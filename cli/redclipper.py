#!/usr/bin/env python3
"""RedClipper local bridge, Chrome Native Messaging host, CLI, and GitHub updater.

Pure Python 3 stdlib (zero third-party runtime dependencies).
"""

from __future__ import annotations

import argparse
import ast
import contextlib
import csv
import datetime as dt
import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import stat
import struct
import sys
import tempfile
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import fcntl
except ImportError:  # Windows
    fcntl = None  # type: ignore[assignment]

HOST_VERSION = "0.3.0"
NATIVE_HOST_NAME = "com.redclipper.host"
LEGACY_NATIVE_HOST_NAME = "com.qingcheng.redclipper"
EXTENSION_ID = "pnhifbanpjfjnjmcfhlkhihnbdgconcg"
DEFAULT_GITHUB_REPO = "readercyl/RedClipper"

CONFIG_DIR = Path(os.environ.get("REDCLIPPER_CONFIG_DIR", str(Path.home() / ".config" / "redclipper"))).expanduser()
CONFIG_PATH = CONFIG_DIR / "config.json"

DEFAULT_PUBLIC_SCOPES = ("默认分组",)
MAX_NATIVE_MESSAGE_BYTES = 16 * 1024 * 1024

AIGC_KEYWORDS = (
    "aigc", "midjourney", "mj", "comfyui", "stable diffusion", "sd", "flux",
    "sora", "runway", "kling", "可灵", "即梦", "海螺", "生图", "修图",
    "生视频", "ai视频", "ai短剧", "运镜", "数字人", "换脸", "绘画", "分镜",
)
AI_TOOL_KEYWORDS = (
    "claude", "codex", "cursor", "windsurf", "antigravity", "mcp", "skill",
    "agent", "工作流", "编程", "代码", "提示词", "自动化", "效率", "插件",
    "命令行", "cli", "obsidian", "飞书", "python", "ai工具", "测评",
)


def now_utc_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def now_cn_iso(ts_ms: Optional[int] = None) -> str:
    tz = dt.timezone(dt.timedelta(hours=8))
    if ts_ms and ts_ms > 0:
        return dt.datetime.fromtimestamp(ts_ms / 1000.0, tz=tz).isoformat(timespec="seconds")
    return dt.datetime.now(tz=tz).isoformat(timespec="seconds")


def clean_key(val: Any) -> str:
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", str(val or "")).lower())


MAX_UNZIP_BYTES = 50 * 1024 * 1024
GITHUB_REPO_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")

_JSON_CACHE: Dict[str, Tuple[Tuple[int, int], Any]] = {}
_LOOKUP_INDEX_CACHE: Dict[str, Tuple[Tuple[int, int], Dict[str, int]]] = {}
_RECENT_CACHE: Dict[Tuple[Tuple[int, int], Tuple[int, int], int], List[Dict[str, Any]]] = {}


def _stat_sig(path: Path) -> Optional[Tuple[int, int]]:
    try:
        st = path.stat()
        return (int(st.st_mtime_ns), int(st.st_size))
    except OSError:
        return None


def invalidate_json_cache(path: Path) -> None:
    key = str(path.resolve())
    _JSON_CACHE.pop(key, None)
    _LOOKUP_INDEX_CACHE.pop(key, None)
    _RECENT_CACHE.clear()


def read_json(path: Path, default: Any = None) -> Any:
    sig = _stat_sig(path)
    if sig is None:
        return default
    key = str(path.resolve())
    cached = _JSON_CACHE.get(key)
    if cached and cached[0] == sig:
        return cached[1]
    data = json.loads(path.read_text(encoding="utf-8"))
    if len(_JSON_CACHE) > 32:
        _JSON_CACHE.clear()
    _JSON_CACHE[key] = (sig, data)
    return data


def atomic_json(path: Path, data: Any, mode: Optional[int] = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
        if mode is not None:
            os.chmod(tmp_name, mode)
        os.replace(tmp_name, path)
    except Exception:
        with contextlib.suppress(OSError):
            os.unlink(tmp_name)
        raise
    invalidate_json_cache(path)


def default_install_dir() -> str:
    here = Path(__file__).resolve()
    if here.parent.name == "host" and (here.parent.parent / "manifest.json").is_file():
        return str(here.parent.parent)
    dist_dir = here.parent.parent / "dist"
    if (dist_dir / "manifest.json").is_file():
        return str(dist_dir)
    return ""


def default_preferences() -> Dict[str, Any]:
    return {
        "autoFetchBloggerForNote": False,
        "copy": {
            "format": "default",
            "skipHeader": False,
            "jsonUseRawValue": False,
            "contentTopicMode": "keep",
            "tagListMode": "plain",
            "numberMode": "raw",
            "durationMode": "human",
        },
    }


def _merge_preferences(base: Any, patch: Any) -> Dict[str, Any]:
    cur = default_preferences()
    for src in (base, patch):
        if not isinstance(src, dict):
            continue
        if "autoFetchBloggerForNote" in src and src["autoFetchBloggerForNote"] is not None:
            cur["autoFetchBloggerForNote"] = bool(src["autoFetchBloggerForNote"])
        raw_copy = src.get("copy")
        if isinstance(raw_copy, dict):
            fmt = raw_copy.get("format")
            if fmt in ("default", "json", "csv", "tsv"):
                cur["copy"]["format"] = fmt
            for bool_k in ("skipHeader", "jsonUseRawValue"):
                if bool_k in raw_copy and raw_copy[bool_k] is not None:
                    cur["copy"][bool_k] = bool(raw_copy[bool_k])
            if raw_copy.get("contentTopicMode") in ("keep", "normalizeTopics", "removeTopics"):
                cur["copy"]["contentTopicMode"] = raw_copy["contentTopicMode"]
            if raw_copy.get("tagListMode") in ("plain", "withHash", "text"):
                cur["copy"]["tagListMode"] = raw_copy["tagListMode"]
            if raw_copy.get("numberMode") in ("raw", "wan", "wanSuffix"):
                cur["copy"]["numberMode"] = raw_copy["numberMode"]
            if raw_copy.get("durationMode") in ("human", "seconds", "clock"):
                cur["copy"]["durationMode"] = raw_copy["durationMode"]
            for arr_k in ("noteFields", "bloggerFields"):
                vals = raw_copy.get(arr_k)
                if isinstance(vals, list) and vals:
                    cur["copy"][arr_k] = [str(x) for x in vals if str(x).strip()]
    return cur


def detect_available_scopes(data_dir: Path, cfg: Optional[Dict[str, Any]] = None) -> List[str]:
    wb_scopes: List[str] = []
    cfg_file = data_dir / "config.json"
    if cfg_file.is_file():
        try:
            wb = json.loads(cfg_file.read_text(encoding="utf-8"))
            raw_scopes = wb.get("account_scopes") if isinstance(wb, dict) else None
            if isinstance(raw_scopes, list):
                for item in raw_scopes:
                    name = str(item or "").strip()
                    if name and name not in wb_scopes:
                        wb_scopes.append(name)
        except Exception:
            pass
    if not wb_scopes:
        store_py = data_dir.parent / "app" / "store.py"
        if store_py.is_file():
            try:
                m = re.search(r"^\s*VALID_SCOPES\s*=\s*(\([^\)]+\)|\[[^\]]+\])", store_py.read_text(encoding="utf-8"), re.MULTILINE)
                if m:
                    parsed = ast.literal_eval(m.group(1))
                    if isinstance(parsed, (list, tuple)):
                        for item in parsed:
                            name = str(item or "").strip()
                            if name and name not in wb_scopes:
                                wb_scopes.append(name)
            except Exception:
                pass
    custom: List[str] = []
    if cfg and isinstance(cfg.get("available_scopes"), list):
        for s in cfg["available_scopes"]:
            v = str(s or "").strip()
            if v and v not in custom:
                custom.append(v)
    if wb_scopes:
        merged = list(wb_scopes)
        for v in custom:
            if v not in merged:
                merged.append(v)
        return merged
    if custom:
        return custom
    return list(DEFAULT_PUBLIC_SCOPES)


def _chromium_browser_bases() -> List[Tuple[str, Path]]:
    if sys.platform == "darwin":
        app_support = Path.home() / "Library" / "Application Support"
        return [
            ("Chrome", app_support / "Google" / "Chrome"),
            ("Chromium", app_support / "Chromium"),
            ("Microsoft Edge", app_support / "Microsoft Edge"),
            ("Arc", app_support / "Arc" / "User Data"),
            ("BraveSoftware", app_support / "BraveSoftware" / "Brave-Browser"),
            ("Vivaldi", app_support / "Vivaldi"),
        ]
    if sys.platform == "win32":
        local_app = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
        return [
            ("Chrome", local_app / "Google" / "Chrome" / "User Data"),
            ("Microsoft Edge", local_app / "Microsoft" / "Edge" / "User Data"),
            ("BraveSoftware", local_app / "BraveSoftware" / "Brave-Browser" / "User Data"),
            ("Chromium", local_app / "Chromium" / "User Data"),
        ]
    cfg_root = Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config"))
    return [
        ("Chrome", cfg_root / "google-chrome"),
        ("Chromium", cfg_root / "chromium"),
        ("Microsoft Edge", cfg_root / "microsoft-edge"),
        ("BraveSoftware", cfg_root / "BraveSoftware" / "Brave-Browser"),
        ("Vivaldi", cfg_root / "vivaldi"),
    ]


def detect_browser_extension_dirs() -> List[Dict[str, str]]:
    if os.environ.get("REDCLIPPER_SKIP_BROWSER_SCAN") == "1":
        return []
    seen_paths = set()
    results: List[Dict[str, str]] = []
    for browser_label, base in _chromium_browser_bases():
        try:
            if not base.is_dir():
                continue
            pref_files = [p for pref_name in ("Secure Preferences", "Preferences") for p in base.glob(f"*/{pref_name}")]
        except OSError:
            continue
        for pref_file in pref_files:
            try:
                raw = pref_file.read_text(encoding="utf-8", errors="ignore")
                if EXTENSION_ID not in raw:
                    continue
                data = json.loads(raw)
                info = data.get("extensions", {}).get("settings", {}).get(EXTENSION_ID)
                if not isinstance(info, dict):
                    continue
                ext_path_raw = str(info.get("path") or "").strip()
                if not ext_path_raw:
                    continue
                ext_path = Path(ext_path_raw).expanduser().resolve()
                if str(ext_path) in seen_paths or not (ext_path / "manifest.json").is_file():
                    continue
                seen_paths.add(str(ext_path))
                ver = get_installed_version(ext_path)
                results.append(
                    {
                        "browser": browser_label,
                        "profile": pref_file.parent.name,
                        "path": str(ext_path),
                        "version": ver,
                    }
                )
            except Exception:
                continue
    results.sort(key=lambda x: (0 if "UnpackedExtensions" in x["path"] else 1, x["path"]))
    return results


def default_config() -> Dict[str, Any]:
    return {
        "data_dir": str((Path.home() / "RedClipperData").resolve()),
        "raw_dir": "",
        "save_raw": True,
        "default_scope": "auto",
        "install_dir": default_install_dir(),
        "github_repo": DEFAULT_GITHUB_REPO,
        "preferences": default_preferences(),
    }


def load_config() -> Dict[str, Any]:
    cfg = default_config()
    if CONFIG_PATH.is_file():
        try:
            loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                for k, v in loaded.items():
                    if k == "preferences":
                        cfg["preferences"] = _merge_preferences(cfg["preferences"], v)
                    elif k in cfg and v is not None:
                        cfg[k] = v
                    elif k == "available_scopes" and isinstance(v, list):
                        cfg["available_scopes"] = [str(x).strip() for x in v if str(x).strip()]
        except Exception:
            pass
    if not cfg.get("install_dir"):
        cfg["install_dir"] = default_install_dir()
    return cfg


def _parse_scope_list(raw: Any) -> List[str]:
    if isinstance(raw, str):
        parts = re.split(r"[,，\n]+", raw)
    elif isinstance(raw, (list, tuple)):
        parts = [str(x or "") for x in raw]
    else:
        return []
    out: List[str] = []
    for item in parts:
        v = item.strip()[:40]
        if v and v.lower() not in ("auto", "自动") and v not in out:
            out.append(v)
    return out[:12]


def save_config(patch: Dict[str, Any]) -> Dict[str, Any]:
    cfg = load_config()
    for key in ("data_dir", "raw_dir", "install_dir", "github_repo"):
        if key in patch and patch[key] is not None:
            val = str(patch[key]).strip()
            if key in ("data_dir", "raw_dir", "install_dir") and val:
                val = str(Path(val).expanduser().resolve())
            if key == "github_repo":
                if val and not GITHUB_REPO_RE.fullmatch(val):
                    raise ValueError(f"无效的 GitHub 仓库格式: {val}")
                val = val or DEFAULT_GITHUB_REPO
            cfg[key] = val
    if "save_raw" in patch and patch["save_raw"] is not None:
        cfg["save_raw"] = bool(patch["save_raw"])
    if "available_scopes" in patch and patch["available_scopes"] is not None:
        parsed_scopes = _parse_scope_list(patch["available_scopes"])
        if parsed_scopes:
            cfg["available_scopes"] = parsed_scopes
        else:
            cfg.pop("available_scopes", None)
    if "preferences" in patch and isinstance(patch["preferences"], dict):
        cfg["preferences"] = _merge_preferences(cfg.get("preferences"), patch["preferences"])
    scopes = detect_available_scopes(Path(cfg["data_dir"]).expanduser().resolve(), cfg)
    if "default_scope" in patch and patch["default_scope"] is not None:
        cfg["default_scope"] = normalize_scope_choice(str(patch["default_scope"]), scopes)
    elif cfg.get("default_scope") not in ("auto", *scopes):
        cfg["default_scope"] = "auto"
    if not cfg["data_dir"]:
        raise ValueError("data_dir 不能为空")
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    with contextlib.suppress(OSError):
        os.chmod(CONFIG_DIR, 0o700)
    atomic_json(CONFIG_PATH, cfg, mode=0o600)
    return cfg


def normalize_scope_choice(raw: str, available_scopes: Optional[List[str]] = None) -> str:
    s = str(raw or "").strip()
    if s.lower() in ("", "auto", "自动"):
        return "auto"
    scopes = available_scopes or list(DEFAULT_PUBLIC_SCOPES)
    if s.lower() == "ai" and "青城 AI" in scopes:
        return "青城 AI"
    if s.lower() == "aigc" and "青城 AIGC" in scopes:
        return "青城 AIGC"
    for cand in scopes:
        if s.lower() == cand.lower():
            return cand
    raise ValueError(f"分组标签只支持 auto / {' / '.join(scopes)}")


def detect_data_mode(data_dir: Path) -> str:
    cfg_file = data_dir / "config.json"
    if cfg_file.is_file():
        try:
            data = json.loads(cfg_file.read_text(encoding="utf-8"))
            if isinstance(data, dict) and str(data.get("schema", "")).startswith("ai-media-workbench"):
                return "workbench"
        except Exception:
            pass
    if (data_dir.parent / "app" / "store.py").is_file():
        return "workbench"
    return "folder"


@contextlib.contextmanager
def data_lock(data_dir: Path):
    data_dir.mkdir(parents=True, exist_ok=True)
    lock_dir = data_dir / ".ai"
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock_path = lock_dir / "store.lock"
    with lock_path.open("a+b") as fh:
        if fcntl is not None:
            fcntl.flock(fh, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fh, fcntl.LOCK_UN)
        else:
            import msvcrt

            fh.seek(0)
            msvcrt.locking(fh.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                with contextlib.suppress(OSError):
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)


def ensure_tables(data_dir: Path) -> None:
    for fname in ("cases.json", "creators.json"):
        p = data_dir / fname
        if not p.exists():
            atomic_json(p, [])


def resolve_raw_dir(cfg: Dict[str, Any], data_dir: Path) -> Path:
    custom = str(cfg.get("raw_dir") or "").strip()
    if custom:
        return Path(custom).expanduser().resolve()
    if detect_data_mode(data_dir) == "workbench":
        return data_dir / ".ai" / "redclipper_raw"
    return data_dir / "raw"


def resolve_db_path(cfg: Dict[str, Any], data_dir: Path) -> Path:
    custom = str(cfg.get("db_path") or "").strip()
    if custom:
        return Path(custom).expanduser().resolve()
    if detect_data_mode(data_dir) == "workbench":
        return data_dir / ".ai" / "redclipper.db"
    return data_dir / "redclipper.db"


def _init_sqlite_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS meta (
            k TEXT PRIMARY KEY,
            v TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            note_id TEXT,
            url TEXT,
            note_type TEXT,
            title TEXT,
            content TEXT,
            account_scope TEXT,
            author TEXT,
            author_uid TEXT,
            likes INTEGER,
            collects INTEGER,
            comments INTEGER,
            shares INTEGER,
            fans_count INTEGER,
            image_count INTEGER,
            duration_sec INTEGER,
            published_at TEXT,
            captured_at TEXT,
            updated_at TEXT,
            is_ad_sample INTEGER DEFAULT 0,
            brand_name TEXT,
            raw_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notes_scope ON notes(account_scope);
        CREATE INDEX IF NOT EXISTS idx_notes_captured ON notes(captured_at DESC);
        CREATE INDEX IF NOT EXISTS idx_notes_likes ON notes(likes DESC);
        CREATE TABLE IF NOT EXISTS creators (
            id TEXT PRIMARY KEY,
            platform_uid TEXT,
            profile_url TEXT,
            name TEXT,
            xhs_id TEXT,
            gender TEXT,
            ip_location TEXT,
            bio TEXT,
            account_scope TEXT,
            fans_count INTEGER,
            likes_saves_count INTEGER,
            following_count INTEGER,
            captured_at TEXT,
            updated_at TEXT,
            raw_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_creators_scope ON creators(account_scope);
        CREATE INDEX IF NOT EXISTS idx_creators_fans ON creators(fans_count DESC);
        """
    )


def _sig_str(path: Path) -> str:
    sig = _stat_sig(path)
    return f"{sig[0]}:{sig[1]}" if sig else "0:0"


def sync_sqlite_db(
    cfg: Dict[str, Any],
    data_dir: Path,
    cases: Optional[List[Dict[str, Any]]] = None,
    creators: Optional[List[Dict[str, Any]]] = None,
    force: bool = False,
) -> Path:
    db_path = resolve_db_path(cfg, data_dir)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    cases_path = data_dir / "cases.json"
    creators_path = data_dir / "creators.json"
    c_sig = _sig_str(cases_path)
    r_sig = _sig_str(creators_path)

    with sqlite3.connect(str(db_path)) as conn:
        _init_sqlite_schema(conn)
        if not force and cases is None and creators is None and db_path.is_file():
            meta = dict(conn.execute("SELECT k, v FROM meta").fetchall())
            if meta.get("cases_sig") == c_sig and meta.get("creators_sig") == r_sig:
                return db_path

        if cases is None:
            raw_cases = read_json(cases_path, default=[])
            cases = raw_cases if isinstance(raw_cases, list) else []
        if creators is None:
            raw_creators = read_json(creators_path, default=[])
            creators = raw_creators if isinstance(raw_creators, list) else []

        conn.execute("DELETE FROM notes")
        note_rows = []
        for row in cases:
            if not isinstance(row, dict) or not row.get("id"):
                continue
            metrics = row.get("metrics") if isinstance(row.get("metrics"), dict) else {}
            note_rows.append(
                (
                    str(row.get("id") or ""),
                    str(row.get("note_id") or ""),
                    str(row.get("url") or ""),
                    str(row.get("note_type") or ""),
                    str(row.get("title") or ""),
                    str(row.get("content") or ""),
                    str(row.get("account_scope") or ""),
                    str(row.get("author") or ""),
                    str(row.get("author_uid") or ""),
                    metrics.get("likes"),
                    metrics.get("collects"),
                    metrics.get("comments"),
                    row.get("share_count"),
                    row.get("author_fans"),
                    row.get("image_count"),
                    row.get("duration_sec"),
                    str(row.get("published_at") or ""),
                    str(row.get("collected_at") or row.get("captured_at") or ""),
                    str(row.get("updated_at") or ""),
                    1 if row.get("is_ad_sample") else 0,
                    str(row.get("brand_name") or ""),
                    json.dumps(row, ensure_ascii=False),
                )
            )
        conn.executemany(
            """
            INSERT OR REPLACE INTO notes (
                id, note_id, url, note_type, title, content, account_scope, author, author_uid,
                likes, collects, comments, shares, fans_count, image_count, duration_sec,
                published_at, captured_at, updated_at, is_ad_sample, brand_name, raw_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            note_rows,
        )

        conn.execute("DELETE FROM creators")
        creator_rows = []
        for row in creators:
            if not isinstance(row, dict) or not row.get("id"):
                continue
            creator_rows.append(
                (
                    str(row.get("id") or ""),
                    str(row.get("platform_uid") or ""),
                    str(row.get("profile_url") or ""),
                    str(row.get("name") or ""),
                    str(row.get("xhs_id") or ""),
                    str(row.get("gender") or ""),
                    str(row.get("ip_location") or ""),
                    str(row.get("bio") or ""),
                    str(row.get("account_scope") or ""),
                    row.get("fans_count"),
                    row.get("likes_saves_count"),
                    row.get("following_count"),
                    str(row.get("captured_at") or ""),
                    str(row.get("updated_at") or ""),
                    json.dumps(row, ensure_ascii=False),
                )
            )
        conn.executemany(
            """
            INSERT OR REPLACE INTO creators (
                id, platform_uid, profile_url, name, xhs_id, gender, ip_location, bio,
                account_scope, fans_count, likes_saves_count, following_count,
                captured_at, updated_at, raw_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            creator_rows,
        )

        conn.execute("INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)", ("cases_sig", c_sig))
        conn.execute("INSERT OR REPLACE INTO meta(k, v) VALUES (?, ?)", ("creators_sig", r_sig))
        conn.commit()
    return db_path


def query_sqlite_readonly(cfg: Dict[str, Any], sql_text: str, limit: int = 200) -> Dict[str, Any]:
    raw_sql = str(sql_text or "").strip().rstrip("; \t\r\n")
    if not raw_sql:
        raise ValueError("SQL 查询不能为空")
    first_word = re.match(r"^(?:--[^\n]*\n\s*|/\*[\s\S]*?\*/\s*)*([A-Za-z]+)", raw_sql)
    if not first_word or first_word.group(1).upper() not in ("SELECT", "WITH", "PRAGMA", "EXPLAIN"):
        raise ValueError("为了保护本地库，sql 命令仅支持只读查询（SELECT / WITH / PRAGMA / EXPLAIN）")

    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    db_path = sync_sqlite_db(cfg, data_dir)
    uri = f"{db_path.as_uri()}?mode=ro"
    max_rows = max(1, min(1000, int(limit or 200)))
    with sqlite3.connect(uri, uri=True) as conn:
        cur = conn.execute(raw_sql)
        cols = [d[0] for d in (cur.description or [])]
        fetched = cur.fetchmany(max_rows)
    rows = [dict(zip(cols, rec)) for rec in fetched]
    return {"db_path": str(db_path), "columns": cols, "count": len(rows), "rows": rows}


def parse_int_metric(val: Any) -> Optional[int]:
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        return max(0, int(round(val)))
    s = str(val).replace(",", "").replace("+", "").strip()
    if not s or s in ("-", "—", "无", "未知"):
        return None
    m = re.fullmatch(r"([+-]?[\d.]+)\s*([万千kKwW亿]?)", s)
    if not m:
        return None
    mult = {"万": 10000, "w": 10000, "千": 1000, "k": 1000, "亿": 100000000}.get(m.group(2).lower(), 1)
    return max(0, int(round(float(m.group(1)) * mult)))


def format_duration_text(sec: Any) -> str:
    if sec is None or sec == "":
        return ""
    try:
        total = int(round(float(sec)))
    except (TypeError, ValueError):
        return ""
    if total < 0:
        return ""
    h = total // 3600
    m = (total % 3600) // 60
    s = total % 60
    if h > 0:
        return f"{h}小时{m}分{s}秒"
    if m > 0:
        return f"{m}分{s}秒"
    return f"{s}秒"


def normalize_hashtags(raw_tags: Any, content: str = "") -> List[str]:
    parts: List[str] = []
    if isinstance(raw_tags, list):
        parts = [str(x).strip() for x in raw_tags if str(x).strip()]
    elif isinstance(raw_tags, str) and raw_tags.strip():
        parts = [x.strip() for x in re.split(r"[,，、\s\n]+", raw_tags) if x.strip()]
    elif content:
        parts = [m.group(1).strip() for m in re.finditer(r"#([^#\s\[\]【】]+?)(?:\[话题\]#|\s|#|$)", content)]
    cleaned: List[str] = []
    seen = set()
    for p in parts:
        t = re.sub(r"\[话题\]#?$", "", p.lstrip("#")).strip()
        if t and t.lower() not in seen:
            seen.add(t.lower())
            cleaned.append("#" + t[:28])
    return cleaned[:15]


def classify_scope_text(
    text: str,
    cases: List[Dict[str, Any]],
    creators: List[Dict[str, Any]],
    available_scopes: Optional[List[str]] = None,
    author_hint: str = "",
) -> str:
    scopes = available_scopes or list(DEFAULT_PUBLIC_SCOPES)
    if len(scopes) == 1:
        return scopes[0]
    low = text.lower()
    if author_hint:
        norm_author = clean_key(author_hint)
        for cr in creators:
            if clean_key(cr.get("name", "")) == norm_author:
                sc = cr.get("account_scope")
                if sc in scopes:
                    return sc

    scores: Dict[str, int] = {sc: 0 for sc in scopes}
    if "青城 AIGC" in scopes and "青城 AI" in scopes:
        scores["青城 AIGC"] += sum(2 for kw in AIGC_KEYWORDS if kw in low)
        scores["青城 AI"] += sum(2 for kw in AI_TOOL_KEYWORDS if kw in low)

    tokens = set(re.findall(r"[a-z0-9]{2,20}|[\u4e00-\u9fff]{2,4}", low))
    if tokens:
        for item in cases[:250]:
            sc = item.get("account_scope")
            if sc not in scores:
                continue
            sample = f"{item.get('title', '')} {' '.join(item.get('hashtags') or [])}".lower()
            s_tokens = set(re.findall(r"[a-z0-9]{2,20}|[\u4e00-\u9fff]{2,4}", sample))
            overlap = len(tokens & s_tokens)
            if overlap >= 2:
                scores[sc] += overlap

    best_scope = scopes[0]
    best_score = scores[best_scope]
    for sc in scopes[1:]:
        if scores[sc] > best_score:
            best_score = scores[sc]
            best_scope = sc
    return best_scope


def _parse_ts_epoch(raw: Any) -> float:
    text = str(raw or "").strip()
    if not text:
        return 0.0
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = dt.datetime.fromisoformat(text)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone(dt.timedelta(hours=8)))
        return parsed.timestamp()
    except ValueError:
        return 0.0


def _note_probe_key(note_id: Any = "", url: Any = "") -> Tuple[str, str, str]:
    raw_id = str(note_id or "").strip()
    if re.fullmatch(r"xhs:[0-9a-fA-F]{24}", raw_id):
        nid = raw_id.split(":", 1)[1].lower()
    elif re.fullmatch(r"[0-9a-fA-F]{24}", raw_id):
        nid = raw_id.lower()
    else:
        nid = ""

    clean_url = str(url or "").strip()
    if not clean_url and nid:
        clean_url = f"https://www.xiaohongshu.com/explore/{nid}"

    if nid:
        return nid, clean_url, f"xhs:{nid}"
    if raw_id.startswith("url:"):
        return "", clean_url, raw_id
    if clean_url:
        m = re.search(r"/(?:explore|discovery/item|red_video)/([0-9a-fA-F]{24})", clean_url)
        if m:
            nid = m.group(1).lower()
            return nid, clean_url, f"xhs:{nid}"
        return "", clean_url, "url:" + hashlib.sha256(clean_url.split("?")[0].encode("utf-8")).hexdigest()[:24]
    return "", "", ""


def _record_ts_str(row: Dict[str, Any], is_creator: bool = False) -> str:
    raw = row.get("updated_at") or row.get("captured_at") or row.get("created_at")
    if raw:
        return str(raw)
    if is_creator:
        src = row.get("source")
        if src == "航海对标账号":
            return "2026-12-10T00:00:00+08:00"
        if src == "个人实测":
            return "2026-12-15T00:00:00+08:00"
    return ""


def _build_recent_list(
    cases: List[Dict[str, Any]],
    creators: List[Dict[str, Any]],
    limit: int = 8,
) -> List[Dict[str, Any]]:
    combined: List[Tuple[float, Dict[str, Any]]] = []
    for row in cases:
        if not isinstance(row, dict):
            continue
        ts_str = _record_ts_str(row, is_creator=False)
        title = str(row.get("title") or row.get("content") or row.get("id") or "未命名笔记").strip()
        combined.append(
            (
                _parse_ts_epoch(ts_str),
                {
                    "kind": "note",
                    "id": str(row.get("id") or row.get("note_id") or ""),
                    "title": title[:80],
                    "subtitle": str(row.get("author") or "小红书笔记"),
                    "url": str(row.get("url") or ""),
                    "accountScope": str(row.get("account_scope") or ""),
                    "savedAt": ts_str,
                },
            )
        )
    for row in creators:
        if not isinstance(row, dict):
            continue
        ts_str = _record_ts_str(row, is_creator=True)
        fans = row.get("fans_count")
        subtitle = f"粉丝 {fans}" if fans is not None else "小红书博主"
        title = str(row.get("name") or row.get("xhs_id") or row.get("id") or "未命名博主").strip()
        combined.append(
            (
                _parse_ts_epoch(ts_str),
                {
                    "kind": "creator",
                    "id": str(row.get("id") or row.get("platform_uid") or ""),
                    "title": title[:80],
                    "subtitle": subtitle,
                    "url": str(row.get("profile_url") or ""),
                    "accountScope": str(row.get("account_scope") or ""),
                    "savedAt": ts_str,
                },
            )
        )
    combined.sort(key=lambda item: item[0], reverse=True)
    return [item for _, item in combined[: max(1, int(limit or 8))]]


def list_recent_items(cfg: Dict[str, Any], limit: int = 8) -> List[Dict[str, Any]]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    cases_path = data_dir / "cases.json"
    creators_path = data_dir / "creators.json"
    c_sig = _stat_sig(cases_path) or (0, 0)
    r_sig = _stat_sig(creators_path) or (0, 0)
    lim = max(1, int(limit or 8))
    cache_k = (c_sig, r_sig, lim)
    if c_sig != (0, 0) or r_sig != (0, 0):
        cached = _RECENT_CACHE.get(cache_k)
        if cached is not None:
            return cached
    cases = read_json(cases_path, default=[])
    creators = read_json(creators_path, default=[])
    built = _build_recent_list(
        cases if isinstance(cases, list) else [],
        creators if isinstance(creators, list) else [],
        limit=lim,
    )
    if len(_RECENT_CACHE) > 16:
        _RECENT_CACHE.clear()
    _RECENT_CACHE[cache_k] = built
    return built


def _get_lookup_index(path: Path, kind: str, rows: List[Dict[str, Any]]) -> Dict[str, int]:
    sig = _stat_sig(path)
    key = str(path.resolve())
    if sig is not None:
        cached = _LOOKUP_INDEX_CACHE.get(key)
        if cached and cached[0] == sig:
            return cached[1]
    index: Dict[str, int] = {}
    for idx, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        if kind == "note":
            rid = str(row.get("id") or "").strip()
            nid = str(row.get("note_id") or "").strip().lower()
            ubase = str(row.get("url") or "").split("?")[0].strip()
            if rid and f"id:{rid}" not in index:
                index[f"id:{rid}"] = idx
            if nid and f"nid:{nid}" not in index:
                index[f"nid:{nid}"] = idx
            if ubase and f"url:{ubase}" not in index:
                index[f"url:{ubase}"] = idx
        else:
            rid = str(row.get("id") or "").strip()
            uid = str(row.get("platform_uid") or "").strip()
            ubase = str(row.get("profile_url") or "").split("?")[0].strip()
            if rid and f"id:{rid}" not in index:
                index[f"id:{rid}"] = idx
            if uid and f"uid:{uid}" not in index:
                index[f"uid:{uid}"] = idx
            if ubase and f"url:{ubase}" not in index:
                index[f"url:{ubase}"] = idx
    if sig is not None:
        if len(_LOOKUP_INDEX_CACHE) > 16:
            _LOOKUP_INDEX_CACHE.clear()
        _LOOKUP_INDEX_CACHE[key] = (sig, index)
    return index


def _match_item_index_fast(
    path: Path, rows: List[Dict[str, Any]], kind: str, item_id: str = "", url: str = ""
) -> Tuple[Optional[int], str]:
    clean_id = str(item_id or "").strip()
    clean_url = str(url or "").strip()
    index = _get_lookup_index(path, kind, rows)
    if kind == "note":
        nid, _, probe_key = _note_probe_key(clean_id, clean_url)
        url_base = clean_url.split("?")[0].strip()
        for k in (
            f"id:{probe_key}" if probe_key else "",
            f"nid:{nid}" if nid else "",
            f"url:{url_base}" if url_base else "",
        ):
            if k and k in index:
                return index[k], probe_key or clean_id
        return None, probe_key or clean_id

    uid = clean_id[8:] if clean_id.startswith("creator:") else clean_id
    if not uid and clean_url:
        m = re.search(r"/user/profile/([0-9a-zA-F]+)", clean_url)
        if m:
            uid = m.group(1)
    url_base = clean_url.split("?")[0].strip()
    probe_cid = f"creator:{uid}" if uid else clean_id
    for k in (
        f"id:{clean_id}" if clean_id else "",
        f"id:creator:{uid}" if uid else "",
        f"uid:{uid}" if uid else "",
        f"url:{url_base}" if url_base else "",
    ):
        if k and k in index:
            return index[k], probe_cid
    return None, probe_cid


def _match_item_index(rows: List[Dict[str, Any]], kind: str, item_id: str = "", url: str = "") -> Tuple[Optional[int], str]:
    clean_id = str(item_id or "").strip()
    clean_url = str(url or "").strip()
    if kind == "note":
        nid, _, probe_key = _note_probe_key(clean_id, clean_url)
        url_base = clean_url.split("?")[0]
        for idx, row in enumerate(rows):
            if not isinstance(row, dict):
                continue
            if (
                (probe_key and row.get("id") == probe_key)
                or (nid and str(row.get("note_id") or "").lower() == nid)
                or (url_base and str(row.get("url") or "").split("?")[0] == url_base)
            ):
                return idx, probe_key or clean_id
        return None, probe_key or clean_id

    uid = clean_id[8:] if clean_id.startswith("creator:") else clean_id
    if not uid and clean_url:
        m = re.search(r"/user/profile/([0-9a-zA-F]+)", clean_url)
        if m:
            uid = m.group(1)
    url_base = clean_url.split("?")[0]
    probe_cid = f"creator:{uid}" if uid else clean_id
    for idx, row in enumerate(rows):
        if not isinstance(row, dict):
            continue
        if (
            (clean_id and row.get("id") == clean_id)
            or (uid and (row.get("platform_uid") == uid or row.get("id") == f"creator:{uid}"))
            or (url_base and str(row.get("profile_url") or "").split("?")[0] == url_base)
        ):
            return idx, probe_cid
    return None, probe_cid


def lookup_item(cfg: Dict[str, Any], kind: str, item_id: str = "", url: str = "") -> Dict[str, Any]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    norm_kind = "creator" if kind == "creator" else "note"
    fname = "creators.json" if norm_kind == "creator" else "cases.json"
    fpath = data_dir / fname
    rows = read_json(fpath, default=[])
    rows_list = rows if isinstance(rows, list) else []
    idx, probe_key = _match_item_index_fast(fpath, rows_list, norm_kind, item_id, url)
    if idx is None:
        return {"exists": False, "id": probe_key}
    found = rows_list[idx]
    out: Dict[str, Any] = {
        "exists": True,
        "id": str(found.get("id") or probe_key),
        "accountScope": str(found.get("account_scope") or ""),
        "starred": bool(found.get("starred", False)),
        "updatedAt": _record_ts_str(found, is_creator=(norm_kind == "creator")),
    }
    if norm_kind == "note":
        out["isAdSample"] = bool(found.get("is_ad_sample", False))
        out["brandName"] = str(found.get("brand_name") or "")
    return out


def get_item(cfg: Dict[str, Any], kind: str, item_id: str, url: str = "") -> Dict[str, Any]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    norm_kind = "creator" if kind == "creator" else "note"
    fname = "creators.json" if norm_kind == "creator" else "cases.json"
    rows = read_json(data_dir / fname, default=[])
    rows_list = rows if isinstance(rows, list) else []
    idx, probe_key = _match_item_index(rows_list, norm_kind, item_id, url)
    if idx is None:
        raise ValueError(f"未找到记录: {probe_key}")
    return rows_list[idx]


def delete_item(cfg: Dict[str, Any], kind: str, item_id: str, url: str = "") -> Dict[str, Any]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    norm_kind = "creator" if kind == "creator" else "note"
    fname = "creators.json" if norm_kind == "creator" else "cases.json"
    with data_lock(data_dir):
        ensure_tables(data_dir)
        rows = read_json(data_dir / fname, default=[])
        rows_list = list(rows) if isinstance(rows, list) else []
        idx, probe_key = _match_item_index(rows_list, norm_kind, item_id, url)
        if idx is None:
            return {"deleted": False, "kind": norm_kind, "id": probe_key}
        removed = rows_list.pop(idx)
        atomic_json(data_dir / fname, rows_list)
        sync_sqlite_db(cfg, data_dir)
        return {"deleted": True, "kind": norm_kind, "id": str(removed.get("id") or probe_key)}


def normalize_note_record(
    record: Dict[str, Any],
    account_scope: str,
    existing: Optional[Dict[str, Any]] = None,
    is_ad_sample: Optional[bool] = None,
    brand_name: Optional[str] = None,
) -> Tuple[str, Dict[str, Any]]:
    nid, url, key = _note_probe_key(record.get("note_id") or "", record.get("url") or "")
    if not url:
        raise ValueError("缺少有效的笔记链接或笔记ID")

    old = dict(existing or {})
    merged = dict(old)
    ts = now_utc_iso()

    title = " ".join(str(record.get("title") or "").split()).strip()[:200]
    content = str(record.get("content") or "").strip()
    author = " ".join(str(record.get("user.nickname") or record.get("author") or "").split()).strip()[:80]
    author_uid = str(record.get("user.user_id") or record.get("author_uid") or "").strip()[:60]
    author_url = str(record.get("user.url") or record.get("author_url") or "").strip()
    author_red_id = str(record.get("user.red_id") or record.get("author_xhs_id") or "").strip()[:60]
    author_bio = str(record.get("user.desc") or record.get("author_bio") or "").strip()[:500]
    author_fans = parse_int_metric(record.get("user.fans_count") if "user.fans_count" in record else record.get("author_fans"))
    author_inter = parse_int_metric(record.get("user.interaction_count") if "user.interaction_count" in record else record.get("author_likes_saves"))

    cover = str(record.get("note_cover") or record.get("cover_url") or "").strip()
    hashtags = normalize_hashtags(record.get("tag_list") if "tag_list" in record else record.get("hashtags"), content)

    likes = parse_int_metric(record.get("liked_count") if "liked_count" in record else (record.get("metrics") or {}).get("likes"))
    saves = parse_int_metric(record.get("collected_count") if "collected_count" in record else (record.get("metrics") or {}).get("saves"))
    comments = parse_int_metric(record.get("comment_count") if "comment_count" in record else (record.get("metrics") or {}).get("comments"))
    shares = parse_int_metric(record.get("share_count"))

    old_m = old.get("metrics") if isinstance(old.get("metrics"), dict) else {}
    metrics = {
        "likes": likes if likes is not None else old_m.get("likes"),
        "saves": saves if saves is not None else old_m.get("saves"),
        "comments": comments if comments is not None else old_m.get("comments"),
    }

    create_ts = parse_int_metric(record.get("create_time"))
    pub_iso = now_cn_iso(create_ts) if create_ts else str(record.get("published_at") or "").strip()
    upd_ts = parse_int_metric(record.get("update_time"))
    upd_iso = now_cn_iso(upd_ts) if upd_ts else str(record.get("note_updated_at") or "").strip()
    cap_ts = parse_int_metric(record.get("collected_at"))
    cap_iso = now_cn_iso(cap_ts) if cap_ts else ts

    merged["id"] = key
    if nid:
        merged["note_id"] = nid.lower()
    merged["url"] = url
    if record.get("type"):
        merged["note_type"] = str(record["type"])
    if title:
        merged["title"] = title
    elif "title" not in merged:
        merged["title"] = ""
    if content:
        merged["content"] = content
    if cover and cover.startswith(("http://", "https://")):
        merged["cover_url"] = cover
    if hashtags or "hashtags" not in merged:
        merged["hashtags"] = hashtags
    if author:
        merged["author"] = author
    if author_uid:
        merged["author_uid"] = author_uid
    if author_url and author_url.startswith(("http://", "https://")):
        merged["author_url"] = author_url
    if author_red_id:
        merged["author_xhs_id"] = author_red_id
    if author_bio:
        merged["author_bio"] = author_bio
    if author_fans is not None:
        merged["author_fans"] = author_fans
        merged["fans_captured_at"] = cap_iso[:10]
    if author_inter is not None:
        merged["author_likes_saves"] = author_inter
    merged["metrics"] = metrics
    if shares is not None:
        merged["share_count"] = shares
    if pub_iso:
        merged["published_at"] = pub_iso
    if upd_iso:
        merged["note_updated_at"] = upd_iso
    if record.get("create_date"):
        merged["create_date"] = str(record["create_date"]).strip()
    if record.get("ip_location"):
        merged["ip_location"] = str(record["ip_location"]).strip()[:40]
    img_cnt = parse_int_metric(record.get("image_count"))
    if img_cnt is not None:
        merged["image_count"] = img_cnt
    if record.get("image_urls"):
        urls = [u.strip() for u in str(record["image_urls"]).splitlines() if u.strip().startswith(("http://", "https://"))]
        if urls:
            merged["image_urls"] = urls
    if record.get("duration") is not None and record.get("duration") != "":
        try:
            dur = float(record["duration"])
            if dur >= 0:
                merged["duration_sec"] = round(dur, 2)
                merged["duration_text"] = format_duration_text(dur)
        except (TypeError, ValueError):
            pass
    v_url = str(record.get("video_play_url") or "").strip()
    if v_url.startswith(("http://", "https://")):
        merged["video_play_url"] = v_url
    if record.get("video_transcript"):
        merged["video_transcript"] = str(record["video_transcript"]).strip()
    kws = record.get("search_keywords")
    if isinstance(kws, list) and kws:
        merged["search_keywords"] = [str(x).strip() for x in kws if str(x).strip()][:10]

    merged["captured_at"] = cap_iso
    merged["account_scope"] = account_scope
    merged.pop("account_scopes", None)
    merged.setdefault("starred", False)
    merged.setdefault("is_starter", False)
    if is_ad_sample is not None:
        if is_ad_sample:
            merged["is_ad_sample"] = True
        else:
            merged.pop("is_ad_sample", None)
    if brand_name is not None:
        b_clean = str(brand_name).strip()[:60]
        if b_clean:
            merged["brand_name"] = b_clean
        else:
            merged.pop("brand_name", None)
    merged.setdefault("source", "个人收集")
    merged.setdefault("created_at", ts)
    merged["updated_at"] = ts
    return key, merged


def normalize_creator_record(
    record: Dict[str, Any],
    account_scope: str,
    existing: Optional[Dict[str, Any]] = None,
) -> Tuple[str, Dict[str, Any]]:
    uid = str(record.get("user_id") or record.get("platform_uid") or "").strip()[:60]
    red_id = str(record.get("red_id") or record.get("xhs_id") or "").strip()[:60]
    name = " ".join(str(record.get("nickname") or record.get("name") or "").split()).strip()[:80]
    if not name and (red_id or uid):
        name = red_id or uid
    if not name:
        raise ValueError("缺少博主昵称或 ID")

    old = dict(existing or {})
    cid = str(old.get("id") or "").strip()
    if not cid:
        cid = f"creator:{uid}" if uid else f"creator:{uuid.uuid4().hex[:12]}"

    profile_url = str(record.get("url") or record.get("profile_url") or "").strip()
    if not profile_url and uid:
        profile_url = f"https://www.xiaohongshu.com/user/profile/{uid}"
    pgy_url = str(record.get("pgy_url") or "").strip()
    if not pgy_url and uid:
        pgy_url = f"https://pgy.xiaohongshu.com/solar/pre-trade/blogger-detail/{uid}"
    avatar = str(record.get("avatar") or record.get("cover_url") or "").strip()

    cap_ts = parse_int_metric(record.get("collected_at"))
    cap_iso = now_cn_iso(cap_ts) if cap_ts else now_cn_iso()

    doc = dict(old)
    doc.update(
        {
            "id": cid,
            "name": name,
            "account_scope": account_scope,
            "group": str(
                old.get("group")
                or ("AIGC" if account_scope == "青城 AIGC" else ("AI 工具 / AI 教程" if account_scope == "青城 AI" else account_scope))
            ),
            "direction": str(old.get("direction") or ""),
            "learn": str(old.get("learn") or ""),
            "works": list(old.get("works") or []),
            "starred": bool(old.get("starred", False)),
            "source": str(old.get("source") or "个人收集"),
            "captured_at": cap_iso,
            "updated_at": now_utc_iso(),
        }
    )
    doc.pop("account_scopes", None)
    if profile_url.startswith(("http://", "https://")):
        doc["profile_url"] = profile_url
    if avatar.startswith(("http://", "https://")):
        doc["cover_url"] = avatar
    if pgy_url.startswith(("http://", "https://")):
        doc["pgy_url"] = pgy_url
    if uid:
        doc["platform_uid"] = uid
    if red_id:
        doc["xhs_id"] = red_id

    for src_k, dst_k, lim in (
        ("ip_location", "ip_location", 40),
        ("gender", "gender", 16),
        ("desc", "bio", 500),
        ("profession_tag", "profession_tag", 60),
        ("location_tag", "location_tag", 60),
        ("birthday_tag", "birthday_tag", 60),
        ("college_tag", "college_tag", 80),
    ):
        val = str(record.get(src_k) or "").strip()
        if val:
            doc[dst_k] = val[:lim]
    if doc.get("location_tag") and not doc.get("region"):
        doc["region"] = doc["location_tag"]

    for src_k, dst_k in (
        ("follows_count", "following_count"),
        ("fans_count", "fans_count"),
        ("interaction_count", "likes_saves_count"),
        ("note_count", "notes_count"),
    ):
        num = parse_int_metric(record.get(src_k))
        if num is not None:
            doc[dst_k] = num

    kws = record.get("search_keywords")
    if isinstance(kws, list) and kws:
        doc["search_keywords"] = [str(x).strip() for x in kws if str(x).strip()][:10]

    return cid, doc


def strip_raw_blobs(record: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in record.items() if k not in ("raw_note", "raw_blogger", "video_subtitle_url")}


def save_note_to_dir(
    cfg: Dict[str, Any],
    record: Dict[str, Any],
    scope_choice: str = "auto",
    is_ad_sample: Optional[bool] = None,
    brand_name: Optional[str] = None,
) -> Dict[str, Any]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    raw_dir = resolve_raw_dir(cfg, data_dir)
    avail_scopes = detect_available_scopes(data_dir, cfg)
    scope_norm = normalize_scope_choice(scope_choice, avail_scopes)

    with data_lock(data_dir):
        ensure_tables(data_dir)
        raw_cases = read_json(data_dir / "cases.json", default=[])
        raw_creators = read_json(data_dir / "creators.json", default=[])
        cases = list(raw_cases) if isinstance(raw_cases, list) else []
        creators = list(raw_creators) if isinstance(raw_creators, list) else []

        # Pre-compute key to find existing
        _, _, probe_key = _note_probe_key(record.get("note_id") or "", record.get("url") or "")

        existing_idx = next((i for i, x in enumerate(cases) if x.get("id") == probe_key), None)
        existing = cases[existing_idx] if existing_idx is not None else None

        if scope_norm in avail_scopes:
            resolved_scope = scope_norm
        elif existing and existing.get("account_scope") in avail_scopes:
            resolved_scope = existing["account_scope"]
        else:
            text_blob = f"{record.get('title', '')} {record.get('content', '')} {' '.join(record.get('tag_list') or [])}"
            resolved_scope = classify_scope_text(
                text_blob,
                cases,
                creators,
                available_scopes=avail_scopes,
                author_hint=str(record.get("user.nickname") or ""),
            )

        key, entry = normalize_note_record(
            record,
            account_scope=resolved_scope,
            existing=existing,
            is_ad_sample=is_ad_sample,
            brand_name=brand_name,
        )
        if existing_idx is not None:
            cases[existing_idx] = entry
            action = "updated"
        else:
            cases.append(entry)
            action = "added"
        atomic_json(data_dir / "cases.json", cases)
        sync_sqlite_db(cfg, data_dir, cases=cases, creators=creators)

        raw_path = ""
        if cfg.get("save_raw", True):
            safe_name = re.sub(r"[^0-9A-Za-z._-]", "_", key)
            raw_target = raw_dir / "notes" / f"{safe_name}.json"
            atomic_json(raw_target, strip_raw_blobs(record))
            raw_path = str(raw_target)
        recent = _build_recent_list(cases, creators, limit=8)

    return {
        "id": key,
        "action": action,
        "account_scope": resolved_scope,
        "data_dir": str(data_dir),
        "raw_path": raw_path,
        "recent": recent,
    }


def save_creator_to_dir(
    cfg: Dict[str, Any],
    record: Dict[str, Any],
    scope_choice: str = "auto",
) -> Dict[str, Any]:
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()
    raw_dir = resolve_raw_dir(cfg, data_dir)
    avail_scopes = detect_available_scopes(data_dir, cfg)
    scope_norm = normalize_scope_choice(scope_choice, avail_scopes)

    with data_lock(data_dir):
        ensure_tables(data_dir)
        raw_cases = read_json(data_dir / "cases.json", default=[])
        raw_creators = read_json(data_dir / "creators.json", default=[])
        cases = list(raw_cases) if isinstance(raw_cases, list) else []
        creators = list(raw_creators) if isinstance(raw_creators, list) else []

        uid = str(record.get("user_id") or record.get("platform_uid") or "").strip()
        red_id = str(record.get("red_id") or record.get("xhs_id") or "").strip()
        profile_url = str(record.get("url") or record.get("profile_url") or "").strip()
        norm_name = clean_key(record.get("nickname") or record.get("name") or "")

        existing_idx = None
        for idx, cur in enumerate(creators):
            if (
                (uid and (cur.get("platform_uid") == uid or cur.get("id") == f"creator:{uid}"))
                or (red_id and cur.get("xhs_id") == red_id)
                or (profile_url and cur.get("profile_url", "").split("?")[0] == profile_url.split("?")[0])
                or (norm_name and clean_key(cur.get("name", "")) == norm_name)
            ):
                existing_idx = idx
                break

        existing = creators[existing_idx] if existing_idx is not None else None
        if scope_norm in avail_scopes:
            resolved_scope = scope_norm
        elif existing and existing.get("account_scope") in avail_scopes:
            resolved_scope = existing["account_scope"]
        else:
            text_blob = f"{record.get('nickname', '')} {record.get('desc', '')}"
            resolved_scope = classify_scope_text(text_blob, cases, creators, available_scopes=avail_scopes)

        cid, entry = normalize_creator_record(record, account_scope=resolved_scope, existing=existing)
        if existing_idx is not None:
            creators[existing_idx] = entry
            action = "updated"
        else:
            creators.append(entry)
            action = "added"
        atomic_json(data_dir / "creators.json", creators)
        sync_sqlite_db(cfg, data_dir, cases=cases, creators=creators)

        raw_path = ""
        if cfg.get("save_raw", True):
            safe_name = re.sub(r"[^0-9A-Za-z._-]", "_", cid)
            raw_target = raw_dir / "creators" / f"{safe_name}.json"
            atomic_json(raw_target, strip_raw_blobs(record))
            raw_path = str(raw_target)
        recent = _build_recent_list(cases, creators, limit=8)

    return {
        "id": cid,
        "action": action,
        "account_scope": resolved_scope,
        "data_dir": str(data_dir),
        "raw_path": raw_path,
        "recent": recent,
    }


def parse_kv_blocks(text: str, kind: str) -> List[Dict[str, Any]]:
    """Parse structured `字段名：值` text (copied from 社媒助手 or RedClipper) into record dicts."""
    if kind == "note":
        key_map = {
            "笔记ID": "note_id", "笔记id": "note_id",
            "笔记链接": "url", "笔记类型": "type", "笔记标题": "title",
            "笔记内容": "content", "笔记话题": "tag_list",
            "点赞量": "liked_count", "点赞数": "liked_count",
            "收藏量": "collected_count", "收藏数": "collected_count",
            "评论量": "comment_count", "评论数": "comment_count",
            "分享量": "share_count", "分享数": "share_count",
            "发布日期": "create_date", "发布时间": "published_at",
            "更新时间": "note_updated_at", "IP地址": "ip_location", "IP属地": "ip_location",
            "博主ID": "user.user_id", "博主id": "user.user_id",
            "博主链接": "user.url", "博主昵称": "user.nickname", "博主名称": "user.nickname",
            "小红书号": "user.red_id", "粉丝数": "user.fans_count",
            "获赞与收藏": "user.interaction_count", "博主简介": "user.desc",
            "图片数量": "image_count", "笔记封面链接": "note_cover",
            "笔记图片链接": "image_urls", "笔记视频时长": "duration",
            "笔记视频链接": "video_play_url", "来源关键词": "search_keywords",
            "采集时间": "collected_at", "视频文稿": "video_transcript",
        }
        start_keys = {"笔记ID", "笔记id", "笔记链接"}
    else:
        key_map = {
            "博主ID": "user_id", "博主id": "user_id",
            "博主链接": "url", "主页链接": "url",
            "博主蒲公英链接": "pgy_url", "蒲公英链接": "pgy_url",
            "博主昵称": "nickname", "博主名称": "nickname", "昵称": "nickname",
            "博主头像链接": "avatar", "头像链接": "avatar",
            "小红书号": "red_id", "红薯号": "red_id",
            "粉丝数": "fans_count", "粉丝": "fans_count",
            "博主性别": "gender", "性别": "gender",
            "博主简介": "desc", "简介": "desc",
            "获赞与收藏": "interaction_count", "关注": "follows_count", "关注数": "follows_count",
            "IP地址": "ip_location", "IP属地": "ip_location",
            "职业标签": "profession_tag", "地区标签": "location_tag",
            "生日标签": "birthday_tag", "学校标签": "college_tag",
            "笔记数": "note_count", "作品数": "note_count",
            "来源关键词": "search_keywords", "采集时间": "collected_at",
        }
        start_keys = {"博主ID", "博主id", "博主链接", "博主昵称", "博主名称"}

    pat = re.compile(r"^\s*(" + "|".join(re.escape(k) for k in sorted(key_map.keys(), key=len, reverse=True)) + r")\s*[:：]\s*(.*)$")
    blocks: List[Dict[str, Any]] = []
    cur: Dict[str, Any] = {}
    last_dst: Optional[str] = None
    for line in str(text or "").splitlines():
        m = pat.match(line)
        if m:
            raw_k, val = m.group(1), m.group(2).strip()
            dst = key_map[raw_k]
            if raw_k in start_keys and dst in cur:
                blocks.append(cur)
                cur = {}
            cur[dst] = val
            last_dst = dst
        elif last_dst is not None and line.strip():
            cur[last_dst] = (str(cur.get(last_dst, "")) + "\n" + line.strip()).strip()
    if cur:
        blocks.append(cur)
    return blocks


def parse_semver(raw: str) -> Tuple[int, int, int]:
    m = re.fullmatch(r"v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", str(raw or "").strip())
    if not m:
        raise ValueError(f"无效版本号: {raw}")
    return int(m.group(1)), int(m.group(2)), int(m.group(3))


def get_installed_version(install_dir: Path) -> str:
    try:
        mf = install_dir / "manifest.json"
        if not mf.is_file():
            return HOST_VERSION
        data = json.loads(mf.read_text(encoding="utf-8"))
        return str(data.get("version") or HOST_VERSION)
    except (OSError, ValueError):
        return HOST_VERSION


def check_github_release(github_repo: str, current_version: str) -> Optional[Dict[str, Any]]:
    if not GITHUB_REPO_RE.fullmatch(str(github_repo or "").strip()):
        raise ValueError(f"无效的 GitHub 仓库名称: {github_repo}")
    api_url = f"https://api.github.com/repos/{github_repo}/releases/latest"
    req = urllib.request.Request(
        api_url,
        headers={"Accept": "application/vnd.github+json", "User-Agent": "RedClipper-CLI"},
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise RuntimeError(f"请求 GitHub Releases 失败 (HTTP {e.code})") from e

    tag = str(rel.get("tag_name") or "").strip()
    if not tag:
        return None
    ver = ".".join(map(str, parse_semver(tag)))
    if parse_semver(ver) <= parse_semver(current_version):
        return None

    expected_zip = f"RedClipper-v{ver}.zip"
    expected_sha = f"{expected_zip}.sha256"
    assets = rel.get("assets") or []
    zip_asset = next((a for a in assets if a.get("name") == expected_zip), None)
    if not zip_asset:
        raise RuntimeError(f"新版本 v{ver} 缺少附件 {expected_zip}")
    sha_asset = next((a for a in assets if a.get("name") == expected_sha), None)
    return {
        "version": ver,
        "download_url": zip_asset["browser_download_url"],
        "sha256_url": sha_asset["browser_download_url"] if sha_asset else "",
        "release_url": rel.get("html_url", ""),
    }


def _validate_release_url(url: str) -> None:
    parsed = urllib.parse.urlparse(url)
    allowed_hosts = ("github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com")
    if parsed.scheme != "https" or not any(
        parsed.hostname == h or (parsed.hostname or "").endswith("." + h) for h in allowed_hosts
    ):
        raise ValueError(f"拒绝下载非 GitHub 官方来源的安装包: {url}")


def apply_zip_update(
    install_dir: Path,
    version: str,
    zip_source: str,
    sha256_source: str = "",
) -> Dict[str, Any]:
    parse_semver(version)
    try:
        valid_dir = bool(install_dir and install_dir.is_dir() and (install_dir / "manifest.json").is_file())
    except PermissionError as exc:
        raise RuntimeError(
            "macOS 禁止插件后台子进程访问 Chrome 内部受保护目录（拖入 ZIP 产生的 UnpackedExtensions）。"
            "请让 Agent 执行 `redclipper update` 代为更新，或在 chrome://extensions 点击「加载已解压的扩展程序」直接加载本机常规目录。"
        ) from exc
    if not valid_dir:
        raise ValueError(f"无效的扩展安装目录: {install_dir}")

    with tempfile.TemporaryDirectory(prefix="redclipper-upd-") as tmp:
        tmp_path = Path(tmp)
        zip_path = tmp_path / "update.zip"

        if zip_source.startswith(("http://", "https://")):
            _validate_release_url(zip_source)
            if not sha256_source:
                raise RuntimeError("远程更新必须提供 SHA-256 校验文件")
            req = urllib.request.Request(zip_source, headers={"User-Agent": "RedClipper-Updater"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                zip_path.write_bytes(resp.read())
        else:
            src_file = Path(zip_source).expanduser().resolve()
            if not src_file.is_file():
                raise FileNotFoundError(f"更新包不存在: {src_file}")
            shutil.copyfile(src_file, zip_path)

        if sha256_source:
            if sha256_source.startswith(("http://", "https://")):
                _validate_release_url(sha256_source)
                req = urllib.request.Request(sha256_source, headers={"User-Agent": "RedClipper-Updater"})
                with urllib.request.urlopen(req, timeout=15) as resp:
                    sha_text = resp.read().decode("utf-8").strip()
            else:
                sha_text = Path(sha256_source).expanduser().read_text(encoding="utf-8").strip()
            expected_hex = sha_text.split()[0].lower()
            actual_hex = hashlib.sha256(zip_path.read_bytes()).hexdigest().lower()
            if expected_hex != actual_hex:
                raise RuntimeError("安装包 SHA-256 校验失败，已终止更新")

        stage_dir = tmp_path / "staged"
        stage_dir.mkdir()
        stage_root = stage_dir.resolve()
        total_bytes = 0
        with zipfile.ZipFile(zip_path, "r") as zf:
            for member in zf.infolist():
                if stat.S_ISLNK(member.external_attr >> 16):
                    raise RuntimeError("更新包包含非法符号链接")
                total_bytes += max(0, int(member.file_size))
                if total_bytes > MAX_UNZIP_BYTES:
                    raise RuntimeError("更新包解压体积超出安全上限")
                target = (stage_dir / member.filename).resolve()
                if not target.is_relative_to(stage_root):
                    raise RuntimeError("更新包包含非法路径")
            zf.extractall(stage_dir)

        staged_manifest = stage_dir / "manifest.json"
        if not staged_manifest.is_file():
            raise RuntimeError("更新包内缺少 manifest.json")
        mf_data = json.loads(staged_manifest.read_text(encoding="utf-8"))
        if mf_data.get("version") != version:
            raise RuntimeError(f"更新包版本号 ({mf_data.get('version')}) 与目标版本 ({version}) 不一致")

        backup_dir = tmp_path / "backup"
        try:
            shutil.copytree(install_dir, backup_dir)
        except PermissionError as exc:
            raise RuntimeError(
                "macOS 禁止插件后台子进程覆写 Chrome 内部受保护目录（UnpackedExtensions）。"
                "请让 Agent 执行 `redclipper update` 代为更新，或改用「加载已解压的扩展程序」直接加载本机常规目录。"
            ) from exc
        try:
            for item in list(install_dir.iterdir()):
                if item.is_dir():
                    shutil.rmtree(item)
                else:
                    item.unlink()
            for item in stage_dir.iterdir():
                dst = install_dir / item.name
                if item.is_dir():
                    shutil.copytree(item, dst)
                else:
                    shutil.copy2(item, dst)
            # Ensure host scripts stay executable
            for exe in (install_dir / "host" / "redclipper.py", install_dir / "host" / "install.sh"):
                if exe.is_file():
                    exe.chmod(exe.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
        except Exception:
            for item in list(install_dir.iterdir()):
                if item.is_dir():
                    shutil.rmtree(item)
                else:
                    item.unlink()
            for item in backup_dir.iterdir():
                dst = install_dir / item.name
                if item.is_dir():
                    shutil.copytree(item, dst)
                else:
                    shutil.copy2(item, dst)
            raise

    return {"version": version, "install_dir": str(install_dir)}


def _install_agent_skill_files(skill_source: Path) -> List[str]:
    if not skill_source.is_file():
        return []
    installed: List[str] = []
    content = skill_source.read_text(encoding="utf-8")
    candidates = [
        Path.home() / ".agents" / "skills" / "redclipper",
        Path.home() / ".claude" / "skills" / "redclipper",
    ]
    for idx, skill_dir in enumerate(candidates):
        if idx > 0 and not skill_dir.parent.exists():
            continue
        if skill_dir.is_symlink() or (skill_dir / "SKILL.md").is_symlink():
            installed.append(str(skill_dir / "SKILL.md"))
            continue
        skill_dir.mkdir(parents=True, exist_ok=True)
        target_file = skill_dir / "SKILL.md"
        target_file.write_text(content, encoding="utf-8")
        installed.append(str(target_file))
    return installed


def install_native_host(
    extension_dir: Optional[str] = None,
    data_dir: Optional[str] = None,
    install_skill: bool = False,
) -> Dict[str, Any]:
    cfg = load_config()
    ext_path = Path(extension_dir).expanduser().resolve() if extension_dir else Path(cfg.get("install_dir") or default_install_dir()).resolve()
    if not ext_path.is_dir() or not (ext_path / "manifest.json").is_file():
        raise ValueError(f"未找到有效扩展目录（缺少 manifest.json）: {ext_path}")

    script_in_ext = ext_path / "host" / "redclipper.py"
    target_script = script_in_ext if script_in_ext.is_file() else Path(__file__).resolve()
    py_exe = sys.executable or "/usr/bin/python3"

    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    cli_dir = Path.home() / ".local" / "bin"
    cli_dir.mkdir(parents=True, exist_ok=True)
    installed_manifests: List[str] = []

    if sys.platform == "win32":
        wrapper_path = CONFIG_DIR / "native-host.bat"
        wrapper_path.write_text(
            "@echo off\r\n"
            "set PYTHONPATH=\r\n"
            f'"{py_exe}" "{target_script}" native-host\r\n',
            encoding="utf-8",
        )
        cli_bin = cli_dir / "redclipper.cmd"
        cli_bin.write_text(
            "@echo off\r\n"
            "set PYTHONPATH=\r\n"
            f'"{py_exe}" "{target_script}" %*\r\n',
            encoding="utf-8",
        )
        host_manifest = {
            "name": NATIVE_HOST_NAME,
            "description": "RedClipper Local Benchmark Bridge & Updater",
            "path": str(wrapper_path),
            "type": "stdio",
            "allowed_origins": [f"chrome-extension://{EXTENSION_ID}/"],
        }
        mf_path = CONFIG_DIR / f"{NATIVE_HOST_NAME}.json"
        atomic_json(mf_path, host_manifest)
        installed_manifests.append(str(mf_path))
        try:
            import winreg  # type: ignore[import-not-found]

            for reg_base in (
                r"Software\Google\Chrome\NativeMessagingHosts",
                r"Software\Microsoft\Edge\NativeMessagingHosts",
            ):
                key_path = f"{reg_base}\\{NATIVE_HOST_NAME}"
                with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
                    winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(mf_path))
                installed_manifests.append(f"HKCU\\{key_path}")
        except ImportError:
            pass
    else:
        wrapper_path = CONFIG_DIR / "native-host.sh"
        wrapper_path.write_text(
            "#!/bin/sh\n"
            f'exec env -u PYTHONPATH "{py_exe}" "{target_script}" native-host\n',
            encoding="utf-8",
        )
        wrapper_path.chmod(0o755)

        cli_bin = cli_dir / "redclipper"
        cli_bin.write_text(
            "#!/bin/sh\n"
            f'exec env -u PYTHONPATH "{py_exe}" "{target_script}" "$@"\n',
            encoding="utf-8",
        )
        cli_bin.chmod(0o755)

        host_manifest = {
            "name": NATIVE_HOST_NAME,
            "description": "RedClipper Local Benchmark Bridge & Updater",
            "path": str(wrapper_path),
            "type": "stdio",
            "allowed_origins": [f"chrome-extension://{EXTENSION_ID}/"],
        }

        browser_bases = _chromium_browser_bases()
        for idx, (_browser_label, base) in enumerate(browser_bases):
            if base.exists() or idx == 0:
                nm_dir = base / "NativeMessagingHosts"
                nm_dir.mkdir(parents=True, exist_ok=True)
                mf_path = nm_dir / f"{NATIVE_HOST_NAME}.json"
                atomic_json(mf_path, host_manifest)
                installed_manifests.append(str(mf_path))
                legacy_mf_path = nm_dir / f"{LEGACY_NATIVE_HOST_NAME}.json"
                if legacy_mf_path.exists():
                    atomic_json(legacy_mf_path, {**host_manifest, "name": LEGACY_NATIVE_HOST_NAME})
                    installed_manifests.append(str(legacy_mf_path))

    patch: Dict[str, Any] = {"install_dir": str(ext_path)}
    if data_dir:
        patch["data_dir"] = data_dir
    saved_cfg = save_config(patch)

    skill_path = ext_path / "host" / "SKILL.md"
    if not skill_path.is_file():
        skill_path = Path(__file__).resolve().parent.parent / "skill" / "SKILL.md"
    installed_skills = _install_agent_skill_files(skill_path) if install_skill else []

    return {
        "extension_id": EXTENSION_ID,
        "install_dir": str(ext_path),
        "cli_path": str(cli_bin),
        "wrapper_path": str(wrapper_path),
        "skill_path": str(skill_path) if skill_path.is_file() else "",
        "installed_skills": installed_skills,
        "manifests": installed_manifests,
        "config": saved_cfg,
    }


def read_skill_markdown(cfg: Dict[str, Any]) -> str:
    candidates: List[Path] = []
    if cfg.get("install_dir"):
        candidates.append(Path(str(cfg["install_dir"])).expanduser().resolve() / "host" / "SKILL.md")
    here = Path(__file__).resolve()
    candidates.append(here.parent / "SKILL.md")
    candidates.append(here.parent.parent / "skill" / "SKILL.md")
    for cand in candidates:
        if cand.is_file():
            return cand.read_text(encoding="utf-8")
    raise FileNotFoundError("未找到配套 SKILL.md 技能文档")


def read_native_message() -> Optional[Dict[str, Any]]:
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len:
        return None
    if len(raw_len) < 4:
        raise EOFError("Truncated native message header")
    length = struct.unpack("<I", raw_len)[0]
    if length <= 0 or length > MAX_NATIVE_MESSAGE_BYTES:
        raise ValueError(f"Invalid native message size: {length}")
    payload = sys.stdin.buffer.read(length)
    if len(payload) < length:
        raise EOFError("Truncated native message body")
    return json.loads(payload.decode("utf-8"))


def write_native_message(obj: Dict[str, Any]) -> None:
    encoded = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def handle_native_request(req: Dict[str, Any]) -> Dict[str, Any]:
    action = str(req.get("action") or "")
    payload = req.get("payload") if isinstance(req.get("payload"), dict) else {}
    cfg = load_config()
    data_dir = Path(cfg["data_dir"]).expanduser().resolve()

    if action == "ping":
        cases = read_json(data_dir / "cases.json", default=[])
        creators = read_json(data_dir / "creators.json", default=[])
        cases_list = cases if isinstance(cases, list) else []
        creators_list = creators if isinstance(creators, list) else []
        inst_dir = Path(cfg["install_dir"]).expanduser().resolve() if cfg.get("install_dir") else None
        disk_ver = get_installed_version(inst_dir) if inst_dir else HOST_VERSION
        include_browser_dirs = bool(payload.get("include_browser_dirs"))
        browser_dirs = detect_browser_extension_dirs() if include_browser_dirs else []
        raw_browser_dir = browser_dirs[0]["path"] if browser_dirs else ""
        is_zip_install = "UnpackedExtensions" in raw_browser_dir
        browser_dir = "" if is_zip_install else raw_browser_dir
        if is_zip_install and browser_dirs[0].get("version"):
            disk_ver = browser_dirs[0]["version"]
        return {
            "ok": True,
            "data": {
                "host_version": HOST_VERSION,
                "disk_version": disk_ver,
                "extension_id": EXTENSION_ID,
                "config": cfg,
                "available_scopes": detect_available_scopes(data_dir, cfg),
                "browser_install_dir": browser_dir,
                "is_chrome_zip_install": is_zip_install,
                "mode": detect_data_mode(data_dir),
                "db_path": str(resolve_db_path(cfg, data_dir)),
                "notes_count": len(cases_list),
                "creators_count": len(creators_list),
                "recent": list_recent_items(cfg, limit=8),
            },
        }
    if action == "get_config":
        return {"ok": True, "data": cfg}
    if action == "set_config":
        patch = payload.get("patch") if isinstance(payload.get("patch"), dict) else {}
        return {"ok": True, "data": save_config(patch)}
    if action == "lookup_item":
        res = lookup_item(
            cfg,
            kind=str(payload.get("kind") or "note"),
            item_id=str(payload.get("id") or ""),
            url=str(payload.get("url") or ""),
        )
        return {"ok": True, "data": res}
    if action == "get_item":
        res = get_item(
            cfg,
            kind=str(payload.get("kind") or "note"),
            item_id=str(payload.get("id") or ""),
            url=str(payload.get("url") or ""),
        )
        return {"ok": True, "data": res}
    if action == "delete_item":
        res = delete_item(
            cfg,
            kind=str(payload.get("kind") or "note"),
            item_id=str(payload.get("id") or ""),
            url=str(payload.get("url") or ""),
        )
        res["recent"] = list_recent_items(cfg, limit=8)
        return {"ok": True, "data": res}
    if action == "list_recent":
        limit_val = parse_int_metric(payload.get("limit")) or 8
        return {"ok": True, "data": list_recent_items(cfg, limit=limit_val)}
    if action == "save_note":
        record = payload.get("record") if isinstance(payload.get("record"), dict) else {}
        is_ad_arg = (
            bool(payload.get("is_ad_sample"))
            if "is_ad_sample" in payload and payload.get("is_ad_sample") is not None
            else None
        )
        brand_arg = (
            str(payload.get("brand_name") or "")
            if "brand_name" in payload and payload.get("brand_name") is not None
            else None
        )
        res = save_note_to_dir(
            cfg,
            record,
            scope_choice=str(payload.get("account_scope") or cfg.get("default_scope") or "auto"),
            is_ad_sample=is_ad_arg,
            brand_name=brand_arg,
        )
        return {"ok": True, "data": res}
    if action == "save_creator":
        record = payload.get("record") if isinstance(payload.get("record"), dict) else {}
        res = save_creator_to_dir(
            cfg,
            record,
            scope_choice=str(payload.get("account_scope") or cfg.get("default_scope") or "auto"),
        )
        return {"ok": True, "data": res}
    if action == "import_batch":
        notes_in = payload.get("notes") if isinstance(payload.get("notes"), list) else []
        creators_in = payload.get("creators") if isinstance(payload.get("creators"), list) else []
        synced_notes = 0
        synced_creators = 0
        for item in notes_in:
            if not isinstance(item, dict):
                continue
            rec = item.get("record") if isinstance(item.get("record"), dict) else item
            save_note_to_dir(
                cfg,
                rec,
                scope_choice=str(item.get("account_scope") or cfg.get("default_scope") or "auto"),
                is_ad_sample=item.get("is_ad_sample") if "is_ad_sample" in item else None,
                brand_name=str(item.get("brand_name") or "") if "brand_name" in item else None,
            )
            synced_notes += 1
        for item in creators_in:
            if not isinstance(item, dict):
                continue
            rec = item.get("record") if isinstance(item.get("record"), dict) else item
            save_creator_to_dir(
                cfg,
                rec,
                scope_choice=str(item.get("account_scope") or cfg.get("default_scope") or "auto"),
            )
            synced_creators += 1
        return {
            "ok": True,
            "data": {
                "synced_notes": synced_notes,
                "synced_creators": synced_creators,
                "recent": list_recent_items(cfg, limit=8),
            },
        }
    if action == "apply_update":
        inst = Path(str(cfg.get("install_dir") or default_install_dir())).expanduser().resolve()
        res = apply_zip_update(
            install_dir=inst,
            version=str(payload.get("version") or ""),
            zip_source=str(payload.get("download_url") or ""),
            sha256_source=str(payload.get("sha256_url") or ""),
        )
        return {"ok": True, "data": res}
    return {"ok": False, "error": f"未知操作: {action}"}


def run_native_host() -> None:
    while True:
        msg: Any = None
        try:
            msg = read_native_message()
            if msg is None:
                break
            resp = handle_native_request(msg)
            if isinstance(msg, dict) and "id" in msg and "id" not in resp:
                resp["id"] = msg["id"]
            write_native_message(resp)
        except EOFError:
            break
        except Exception as exc:
            err_resp: dict[str, Any] = {"ok": False, "error": str(exc)}
            if isinstance(msg, dict) and "id" in msg:
                err_resp["id"] = msg["id"]
            with contextlib.suppress(Exception):
                write_native_message(err_resp)


def print_result(data: Any, as_json: bool) -> None:
    if as_json:
        print(json.dumps({"ok": True, "data": data}, ensure_ascii=False, indent=2))
        return
    if isinstance(data, dict):
        for k, v in data.items():
            print(f"{k}: {json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v}")
    elif isinstance(data, list):
        for item in data:
            print(json.dumps(item, ensure_ascii=False))
    else:
        print(data)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="redclipper", description="RedClipper CLI 与本机对标库管理")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("native-host", help="运行 Chrome Native Messaging 宿主")

    p_status = sub.add_parser("status", help="查看当前配置、安装路径与库数量")
    p_status.add_argument("--json", action="store_true")

    p_cfg = sub.add_parser("config", help="读取或修改本地保存路径与偏好")
    cfg_sub = p_cfg.add_subparsers(dest="cfg_cmd", required=True)
    p_cfg_get = cfg_sub.add_parser("get")
    p_cfg_get.add_argument("--json", action="store_true")
    p_cfg_set = cfg_sub.add_parser("set")
    p_cfg_set.add_argument("--data-dir")
    p_cfg_set.add_argument("--raw-dir")
    p_cfg_set.add_argument("--save-raw", choices=("true", "false"))
    p_cfg_set.add_argument("--default-scope")
    p_cfg_set.add_argument("--scopes", help="自定义分库标签（英文或中文逗号分隔，留空恢复默认）")
    p_cfg_set.add_argument("--install-dir")
    p_cfg_set.add_argument("--sync-browser-dir", action="store_true")
    p_cfg_set.add_argument("--github-repo")
    p_cfg_set.add_argument("--copy-format", choices=("default", "json", "csv", "tsv"))
    p_cfg_set.add_argument("--auto-fetch-blogger", choices=("true", "false"))
    p_cfg_set.add_argument("--number-mode", choices=("raw", "wan", "wanSuffix"))
    p_cfg_set.add_argument("--duration-mode", choices=("human", "seconds", "clock"))
    p_cfg_set.add_argument("--topic-mode", choices=("keep", "normalizeTopics", "removeTopics"))
    p_cfg_set.add_argument("--json", action="store_true")

    p_list = sub.add_parser("list", help="列出或检索已采集笔记/博主")
    p_list.add_argument("--type", choices=("notes", "creators"), default="notes")
    p_list.add_argument("--query", default="")
    p_list.add_argument("--limit", type=int, default=20)
    p_list.add_argument("--json", action="store_true")

    p_get = sub.add_parser("get", help="查看单条笔记/博主完整字段")
    p_get.add_argument("--type", choices=("note", "creator"), required=True)
    p_get.add_argument("--id", default="")
    p_get.add_argument("--url", default="")
    p_get.add_argument("--json", action="store_true")

    p_del = sub.add_parser("delete", help="从本地对标库删除一条笔记/博主")
    p_del.add_argument("--type", choices=("note", "creator"), required=True)
    p_del.add_argument("--id", default="")
    p_del.add_argument("--url", default="")
    p_del.add_argument("--json", action="store_true")

    p_imp = sub.add_parser("import", help="通过 JSON 或文本导入笔记/博主")
    p_imp.add_argument("--type", choices=("note", "creator"), required=True)
    p_imp.add_argument("--file")
    p_imp.add_argument("--stdin", action="store_true")
    p_imp.add_argument("--scope", default=None)
    p_imp.add_argument("--ad", action="store_true")
    p_imp.add_argument("--brand", default="")
    p_imp.add_argument("--json", action="store_true")

    p_exp = sub.add_parser("export", help="导出本地采集数据")
    p_exp.add_argument("--type", choices=("notes", "creators"), default="notes")
    p_exp.add_argument("--format", choices=("json", "csv", "sqlite"), default="json")
    p_exp.add_argument("--out")

    p_db = sub.add_parser("db-info", help="查看本地 SQLite 数据库路径与记录统计")
    p_db.add_argument("--json", action="store_true")

    p_sql = sub.add_parser("sql", help="在本地 SQLite 数据库上执行只读 SQL 查询")
    p_sql.add_argument("query", help="只读 SQL 查询语句，如：SELECT id, title, likes FROM notes LIMIT 10")
    p_sql.add_argument("--limit", type=int, default=200)
    p_sql.add_argument("--json", action="store_true")

    p_chk = sub.add_parser("check-update", help="检查 GitHub 最新版本")
    p_chk.add_argument("--json", action="store_true")

    p_upd = sub.add_parser("update", help="从 GitHub Releases 检查并升级本地扩展")
    p_upd.add_argument("--check", action="store_true")
    p_upd.add_argument("--zip", help="从本地 ZIP 包直接升级")
    p_upd.add_argument("--sha256", default="")
    p_upd.add_argument("--version", default="")
    p_upd.add_argument("--json", action="store_true")

    p_inst = sub.add_parser("install-host", help="注册 Chrome Native Messaging 与 redclipper CLI")
    p_inst.add_argument("--extension-dir")
    p_inst.add_argument("--data-dir")
    p_inst.add_argument("--install-skill", action="store_true", help="同时安装通用 SKILL.md 到本地智能体技能目录")
    p_inst.add_argument("--json", action="store_true")

    p_skill = sub.add_parser("skill", help="输出通用 Agent Skill 文档（供接入任意 AI 智能体）")
    p_skill.add_argument("--json", action="store_true")

    args = parser.parse_args(argv)
    if args.cmd == "native-host":
        run_native_host()
        return 0

    try:
        cfg = load_config()
        data_dir = Path(cfg["data_dir"]).expanduser().resolve()

        if args.cmd == "status":
            cases = read_json(data_dir / "cases.json", default=[])
            creators = read_json(data_dir / "creators.json", default=[])
            inst_dir = Path(cfg["install_dir"]).expanduser().resolve() if cfg.get("install_dir") else None
            ext_ver = get_installed_version(inst_dir) if inst_dir else HOST_VERSION
            browser_dirs = detect_browser_extension_dirs()
            res = {
                "host_version": HOST_VERSION,
                "extension_version": ext_ver,
                "extension_id": EXTENSION_ID,
                "config_path": str(CONFIG_PATH),
                "data_dir": str(data_dir),
                "mode": detect_data_mode(data_dir),
                "db_path": str(resolve_db_path(cfg, data_dir)),
                "available_scopes": detect_available_scopes(data_dir, cfg),
                "raw_dir": str(resolve_raw_dir(cfg, data_dir)),
                "install_dir": str(inst_dir) if inst_dir else "",
                "browser_extension_dirs": browser_dirs,
                "notes_count": len(cases) if isinstance(cases, list) else 0,
                "creators_count": len(creators) if isinstance(creators, list) else 0,
            }
            print_result(res, args.json)
            return 0

        if args.cmd == "config":
            if args.cfg_cmd == "get":
                print_result(cfg, args.json)
                return 0
            patch: Dict[str, Any] = {}
            if args.data_dir is not None:
                patch["data_dir"] = args.data_dir
            if args.raw_dir is not None:
                patch["raw_dir"] = args.raw_dir
            if args.save_raw is not None:
                patch["save_raw"] = args.save_raw == "true"
            if args.default_scope is not None:
                patch["default_scope"] = args.default_scope
            if args.scopes is not None:
                patch["available_scopes"] = args.scopes
            if args.sync_browser_dir:
                bdirs = detect_browser_extension_dirs()
                if not bdirs:
                    raise ValueError("未在本机 Chromium 浏览器中检测到已加载的 RedClipper 扩展目录")
                patch["install_dir"] = bdirs[0]["path"]
            if args.install_dir is not None:
                patch["install_dir"] = args.install_dir
            if args.github_repo is not None:
                patch["github_repo"] = args.github_repo
            pref_patch: Dict[str, Any] = {}
            copy_patch: Dict[str, Any] = {}
            if args.auto_fetch_blogger is not None:
                pref_patch["autoFetchBloggerForNote"] = args.auto_fetch_blogger == "true"
            if args.copy_format is not None:
                copy_patch["format"] = args.copy_format
            if args.number_mode is not None:
                copy_patch["numberMode"] = args.number_mode
            if args.duration_mode is not None:
                copy_patch["durationMode"] = args.duration_mode
            if args.topic_mode is not None:
                copy_patch["contentTopicMode"] = args.topic_mode
            if copy_patch:
                pref_patch["copy"] = copy_patch
            if pref_patch:
                patch["preferences"] = pref_patch
            updated = save_config(patch)
            print_result(updated, args.json)
            return 0

        if args.cmd == "get":
            res = get_item(cfg, args.type, args.id, args.url)
            print_result(res, args.json)
            return 0

        if args.cmd == "delete":
            res = delete_item(cfg, args.type, args.id, args.url)
            print_result(res, args.json)
            return 0

        if args.cmd == "list":
            fname = "cases.json" if args.type == "notes" else "creators.json"
            rows = read_json(data_dir / fname, default=[])
            if not isinstance(rows, list):
                rows = []
            q = args.query.strip().lower()
            if q:
                rows = [r for r in rows if q in json.dumps(r, ensure_ascii=False).lower()]
            rows = sorted(
                rows,
                key=lambda r: _parse_ts_epoch(_record_ts_str(r, is_creator=(args.type == "creators"))),
                reverse=True,
            )[: max(1, args.limit)]
            print_result(rows, args.json)
            return 0

        if args.cmd == "import":
            raw_text = sys.stdin.read() if args.stdin or not args.file else Path(args.file).expanduser().read_text(encoding="utf-8")
            raw_text = raw_text.strip()
            if not raw_text:
                raise ValueError("输入内容为空")
            records: List[Dict[str, Any]]
            if raw_text.startswith(("{", "[")):
                loaded = json.loads(raw_text)
                records = loaded if isinstance(loaded, list) else [loaded]
            else:
                records = parse_kv_blocks(raw_text, args.type)
            if not records:
                raise ValueError("未解析到有效记录")
            results = []
            scope_choice = args.scope if args.scope is not None else str(cfg.get("default_scope") or "auto")
            for rec in records:
                if args.type == "note":
                    results.append(
                        save_note_to_dir(
                            cfg, rec, scope_choice=scope_choice, is_ad_sample=args.ad, brand_name=args.brand
                        )
                    )
                else:
                    results.append(save_creator_to_dir(cfg, rec, scope_choice=scope_choice))
            print_result({"count": len(results), "items": results}, args.json)
            return 0

        if args.cmd == "export":
            if args.format == "sqlite":
                db_path = sync_sqlite_db(cfg, data_dir)
                if args.out:
                    out_path = Path(args.out).expanduser().resolve()
                    out_path.parent.mkdir(parents=True, exist_ok=True)
                    with sqlite3.connect(str(db_path)) as src_conn, sqlite3.connect(str(out_path)) as dst_conn:
                        src_conn.backup(dst_conn)
                    print(str(out_path))
                else:
                    print(str(db_path))
                return 0
            fname = "cases.json" if args.type == "notes" else "creators.json"
            rows = read_json(data_dir / fname, default=[])
            if not isinstance(rows, list):
                rows = []
            if args.format == "json":
                output = json.dumps(rows, ensure_ascii=False, indent=2)
            else:
                buf = io.StringIO()
                keys: List[str] = []
                for row in rows:
                    if isinstance(row, dict):
                        for k in row.keys():
                            if k not in keys:
                                keys.append(k)
                writer = csv.DictWriter(buf, fieldnames=keys)
                writer.writeheader()
                for row in rows:
                    if isinstance(row, dict):
                        writer.writerow({k: json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v for k, v in row.items()})
                output = buf.getvalue()
            if args.out:
                out_path = Path(args.out).expanduser().resolve()
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_text(output, encoding="utf-8")
                print(str(out_path))
            else:
                print(output)
            return 0

        if args.cmd == "check-update":
            inst_dir = Path(cfg["install_dir"]).expanduser().resolve()
            cur_ver = get_installed_version(inst_dir)
            rel = check_github_release(cfg.get("github_repo") or DEFAULT_GITHUB_REPO, cur_ver)
            print_result({"current_version": cur_ver, "update": rel}, args.json)
            return 0

        if args.cmd == "update":
            inst_dir = Path(cfg["install_dir"]).expanduser().resolve()
            cur_ver = get_installed_version(inst_dir)
            if args.zip:
                target_ver = args.version
                if not target_ver:
                    with zipfile.ZipFile(Path(args.zip).expanduser().resolve(), "r") as zf:
                        target_ver = str(json.loads(zf.read("manifest.json").decode("utf-8"))["version"])
                res = apply_zip_update(inst_dir, target_ver, args.zip, args.sha256)
                print_result({"updated": True, **res}, args.json)
                return 0
            rel = check_github_release(cfg.get("github_repo") or DEFAULT_GITHUB_REPO, cur_ver)
            if not rel:
                print_result({"updated": False, "current_version": cur_ver, "message": "已是最新版"}, args.json)
                return 0
            if args.check:
                print_result({"updated": False, "current_version": cur_ver, "available": rel}, args.json)
                return 0
            res = apply_zip_update(inst_dir, rel["version"], rel["download_url"], rel.get("sha256_url", ""))
            print_result({"updated": True, **res}, args.json)
            return 0

        if args.cmd == "db-info":
            db_path = sync_sqlite_db(cfg, data_dir)
            with sqlite3.connect(f"{db_path.as_uri()}?mode=ro", uri=True) as conn:
                n_cnt = int(conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0])
                c_cnt = int(conn.execute("SELECT COUNT(*) FROM creators").fetchone()[0])
            print_result(
                {
                    "db_path": str(db_path),
                    "notes_count": n_cnt,
                    "creators_count": c_cnt,
                    "tables": ["notes", "creators", "meta"],
                },
                args.json,
            )
            return 0

        if args.cmd == "sql":
            res = query_sqlite_readonly(cfg, args.query, limit=args.limit)
            print_result(res, args.json)
            return 0

        if args.cmd == "install-host":
            res = install_native_host(
                extension_dir=args.extension_dir,
                data_dir=args.data_dir,
                install_skill=bool(args.install_skill),
            )
            print_result(res, args.json)
            return 0

        if args.cmd == "skill":
            md = read_skill_markdown(cfg)
            if args.json:
                print_result({"markdown": md}, True)
            else:
                print(md, end="" if md.endswith("\n") else "\n")
            return 0

    except Exception as exc:
        if getattr(args, "json", False):
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        else:
            print(f"错误: {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
