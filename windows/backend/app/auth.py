from __future__ import annotations

import hmac
import ipaddress
import json
import os
import secrets
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from .config import settings
from .db import get_db_path, utc_iso

_LOCK = threading.Lock()
_FAILED_ATTEMPTS: dict[str, list[float]] = {}
MAX_PAIR_FAILS = 5
PAIR_WINDOW_SEC = 300.0


def is_loopback_ip(ip_str: str | None) -> bool:
    if not ip_str:
        return False
    clean = ip_str.strip()
    if clean.startswith("::ffff:"):
        clean = clean[7:]
    try:
        return ipaddress.ip_address(clean).is_loopback
    except ValueError:
        return clean in {"localhost", "127.0.0.1", "::1"}


def _auth_file_for(db_path: str | Path | None = None) -> Path:
    base = Path(db_path) if db_path is not None else get_db_path()
    return base.parent / f".{base.stem}_auth.json"


def _new_pin() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _new_token() -> str:
    return secrets.token_urlsafe(32)


def _write_auth_state(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)


def get_or_create_auth_state(db_path: str | Path | None = None) -> dict[str, Any]:
    with _LOCK:
        path = _auth_file_for(db_path)
        data: dict[str, Any] = {}
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except Exception:
                data = {}

        env_token = settings.api_token
        changed = False
        if env_token:
            if data.get("token") != env_token:
                data["token"] = env_token
                changed = True
        elif not data.get("token") or len(str(data.get("token"))) < 16:
            data["token"] = _new_token()
            changed = True

        if not data.get("pin") or len(str(data.get("pin"))) != 6:
            data["pin"] = _new_pin()
            changed = True

        if not data.get("created_at"):
            data["created_at"] = utc_iso()
            changed = True

        if "paired_devices" not in data or not isinstance(data["paired_devices"], list):
            data["paired_devices"] = []
            changed = True

        if changed:
            data["updated_at"] = utc_iso()
            _write_auth_state(path, data)
        return dict(data)


def rotate_auth_state(db_path: str | Path | None = None) -> dict[str, Any]:
    with _LOCK:
        path = _auth_file_for(db_path)
        now = utc_iso()
        data = {
            "token": settings.api_token or _new_token(),
            "pin": _new_pin(),
            "paired_devices": [],
            "created_at": now,
            "updated_at": now,
        }
        _write_auth_state(path, data)
        _FAILED_ATTEMPTS.clear()
        return dict(data)


def verify_bearer_token(provided: str | None, db_path: str | Path | None = None) -> bool:
    if not provided:
        return False
    expected = str(get_or_create_auth_state(db_path).get("token") or "")
    if not expected:
        return False
    return hmac.compare_digest(provided.strip(), expected)


def extract_token_from_headers(headers: Any) -> str | None:
    auth_hdr = headers.get("Authorization") or headers.get("authorization") or ""
    if auth_hdr.lower().startswith("bearer "):
        tok = auth_hdr[7:].strip()
        if tok:
            return tok
    alt = headers.get("X-Mira-Token") or headers.get("x-mira-token") or ""
    return alt.strip() or None


def check_and_pair_pin(
    pin_input: str,
    client_ip: str,
    device_name: str = "Mobil Cihaz",
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    """Verify 6-digit pairing PIN with IP-based brute-force rate limiting."""
    now_ts = time.monotonic()
    ip_key = (client_ip or "unknown").strip()

    with _LOCK:
        attempts = [t for t in _FAILED_ATTEMPTS.get(ip_key, []) if now_ts - t < PAIR_WINDOW_SEC]
        _FAILED_ATTEMPTS[ip_key] = attempts
        if len(attempts) >= MAX_PAIR_FAILS:
            retry_after = max(1, int(PAIR_WINDOW_SEC - (now_ts - attempts[0])))
            return 429, {
                "detail": f"Çok fazla hatalı PIN denemesi. {retry_after} saniye sonra tekrar dene."
            }

    state = get_or_create_auth_state(db_path)
    expected_pin = str(state.get("pin") or "")
    clean_pin = "".join(ch for ch in str(pin_input or "") if ch.isdigit())

    if len(clean_pin) != 6 or not hmac.compare_digest(clean_pin, expected_pin):
        with _LOCK:
            arr = [t for t in _FAILED_ATTEMPTS.get(ip_key, []) if now_ts - t < PAIR_WINDOW_SEC]
            arr.append(now_ts)
            _FAILED_ATTEMPTS[ip_key] = arr
            rem = max(0, MAX_PAIR_FAILS - len(arr))
        return 401, {"detail": f"Eşleştirme PIN kodu hatalı. Kalan deneme: {rem}."}

    # Success: clear failure counter & record paired device name
    with _LOCK:
        _FAILED_ATTEMPTS.pop(ip_key, None)
        path = _auth_file_for(db_path)
        devices = list(state.get("paired_devices") or [])
        dev_label = (str(device_name or "Mobil Cihaz").strip()[:60]) or "Mobil Cihaz"
        devices = [d for d in devices if not (isinstance(d, dict) and d.get("name") == dev_label)]
        devices.insert(0, {"name": dev_label, "ip": ip_key, "paired_at": utc_iso()})
        state["paired_devices"] = devices[:10]
        state["updated_at"] = utc_iso()
        _write_auth_state(path, state)

    return 200, {
        "paired": True,
        "token": state["token"],
        "device_name": dev_label,
        "paired_at": datetime.now(timezone.utc).isoformat(),
    }




def _extract_hostname_from_host_header(host_header: str | None) -> str | None:
    if not host_header:
        return None
    raw = host_header.strip().lower()
    if not raw or "/" in raw or " " in raw:
        return None
    try:
        parsed = urlparse(f"http://{raw}")
        return (parsed.hostname or "").strip().lower() or None
    except ValueError:
        return None


def is_allowed_host_header(host_header: str | None) -> bool:
    """Block DNS rebinding attacks (e.g. evil.com pointing to 127.0.0.1).

    Allows only:
    - localhost / 127.0.0.1 / ::1
    - Private or link-local LAN IP literals (192.168.x.x, 10.x.x.x, 172.16-31.x.x, etc.)
    - Hostnames explicitly allowlisted in MIRA_ALLOWED_ORIGINS
    """
    hostname = _extract_hostname_from_host_header(host_header)
    if not hostname:
        return False
    if hostname in {"localhost", "127.0.0.1", "::1"}:
        return True
    try:
        ip_obj = ipaddress.ip_address(hostname)
        return ip_obj.is_loopback or ip_obj.is_private or ip_obj.is_link_local
    except ValueError:
        pass
    if settings.allowed_origins:
        for entry in settings.allowed_origins.split(","):
            e = entry.strip()
            if not e:
                continue
            try:
                p = urlparse(e)
                if p.hostname and p.hostname.lower() == hostname:
                    return True
            except ValueError:
                continue
    return False


def resolve_cors_origin(origin: str | None, host_header: str | None = None) -> str | None:
    """Strict CORS allowlist: NEVER returns '*'.

    Allows only:
    - Same-origin (matches the server Host header, e.g. http://192.168.1.25:8000)
    - Localhost / 127.0.0.1 / [::1]
    - Native mobile WebView bundled origins (Android WebViewAssetLoader & iOS mira-app://)
    - Explicit MIRA_ALLOWED_ORIGINS entries (comma-separated)
    """
    if not origin:
        return None
    clean = origin.strip().rstrip("/")
    if not clean:
        return None

    # Exact mobile bundled origins
    if clean in {"https://appassets.androidplatform.net", "mira-app://localhost"}:
        return clean

    # Explicit user-configured origins (e.g. personal HTTPS cloud domain)
    if settings.allowed_origins:
        configured = {o.strip().rstrip("/") for o in settings.allowed_origins.split(",") if o.strip()}
        if clean in configured:
            return clean

    try:
        parsed = urlparse(clean)
    except ValueError:
        return None

    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return None

    # Loopback origins on PC
    if parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
        return clean

    # Same-origin LAN access ONLY if Host itself is a verified loopback/private-LAN/allowlisted host
    if host_header and is_allowed_host_header(host_header):
        h_clean = host_header.strip().lower()
        origin_hostport = (parsed.netloc or "").lower()
        if origin_hostport and origin_hostport == h_clean:
            return clean

    return None
