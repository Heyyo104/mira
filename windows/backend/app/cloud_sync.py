from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from .config import get_bundle_root, settings
from .db import get_db_path, utc_iso

_LOCK = threading.Lock()
_OAUTH_PENDING: dict[str, dict[str, Any]] = {}
_2FA_PENDING: dict[str, float] = {}

COLLECTIONS = (
    "rules",
    "tasks",
    "task_events",
    "focus_sessions",
    "checkins",
    "care_checkins",
    "routines",
    "medications",
    "medication_logs",
    "support_logs",
    "app_usage_logs",
    "app_limits",
    "health_metrics",
)


def _cloud_file_for(db_path: str | Path | None = None) -> Path:
    base = Path(db_path) if db_path is not None else get_db_path()
    return base.parent / f".{base.stem}_cloud.json"


def _read_bundled_cloud_defaults() -> tuple[str, str]:
    """Read default Supabase URL & anon key from env or bundled web/cloud-config.js."""
    url = settings.supabase_url.strip().rstrip("/")
    anon = settings.supabase_anon_key.strip()
    if url and anon:
        return url, anon
    try:
        js_path = get_bundle_root() / "web" / "cloud-config.js"
        if js_path.is_file():
            raw = js_path.read_text(encoding="utf-8", errors="ignore")
            m_url = re.search(r'"?supabaseUrl"?\s*:\s*"([^"]*)"', raw)
            m_key = re.search(r'"?supabaseAnonKey"?\s*:\s*"([^"]*)"', raw)
            if m_url and m_url.group(1).strip():
                url = url or m_url.group(1).strip().rstrip("/")
            if m_key and m_key.group(1).strip():
                anon = anon or m_key.group(1).strip()
    except Exception:
        pass
    return url, anon


def load_cloud_state(db_path: str | Path | None = None) -> dict[str, Any]:
    with _LOCK:
        path = _cloud_file_for(db_path)
        data: dict[str, Any] = {}
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    data = loaded
            except Exception:
                data = {}
        def_url, def_key = _read_bundled_cloud_defaults()
        return {
            "supabase_url": (str(data.get("supabase_url") or def_url)).strip().rstrip("/"),
            "supabase_anon_key": (str(data.get("supabase_anon_key") or def_key)).strip(),
            "access_token": str(data.get("access_token") or ""),
            "refresh_token": str(data.get("refresh_token") or ""),
            "user_id": str(data.get("user_id") or ""),
            "user_email": str(data.get("user_email") or ""),
            "user_phone": str(data.get("user_phone") or ""),
            "private_username": str(data.get("private_username") or ""),
            "public_display_name": str(data.get("public_display_name") or ""),
            "email_2fa_enabled": bool(data.get("email_2fa_enabled", False)),
            "last_sync_at": data.get("last_sync_at"),
            "bundled_configured": bool(def_url and def_key),
        }


def save_cloud_state(state: dict[str, Any], db_path: str | Path | None = None) -> None:
    with _LOCK:
        path = _cloud_file_for(db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        clean = {
            "supabase_url": str(state.get("supabase_url") or "").strip().rstrip("/"),
            "supabase_anon_key": str(state.get("supabase_anon_key") or "").strip(),
            "access_token": str(state.get("access_token") or ""),
            "refresh_token": str(state.get("refresh_token") or ""),
            "user_id": str(state.get("user_id") or ""),
            "user_email": str(state.get("user_email") or ""),
            "user_phone": str(state.get("user_phone") or ""),
            "private_username": str(state.get("private_username") or ""),
            "public_display_name": str(state.get("public_display_name") or ""),
            "email_2fa_enabled": bool(state.get("email_2fa_enabled", False)),
            "last_sync_at": state.get("last_sync_at"),
        }
        tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=2), encoding="utf-8")
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, path)


def public_cloud_status(db_path: str | Path | None = None) -> dict[str, Any]:
    st = load_cloud_state(db_path)
    has_identity = bool(st["user_email"] or st["user_phone"] or st["user_id"])
    return {
        "configured": bool(st["supabase_url"] and st["supabase_anon_key"]),
        "bundled_configured": bool(st["bundled_configured"]),
        "supabase_url": st["supabase_url"],
        "logged_in": bool(st["access_token"] and has_identity),
        "user_id": st["user_id"] or None,
        "user_email": st["user_email"] or None,
        "user_phone": st["user_phone"] or None,
        "private_username": st["private_username"] or "",
        "public_display_name": st["public_display_name"] or "",
        "email_2fa_enabled": bool(st.get("email_2fa_enabled", False)),
        "last_sync_at": st["last_sync_at"],
    }


def _http_json(
    method: str,
    full_url: str,
    anon_key: str,
    payload: dict[str, Any] | None = None,
    bearer_token: str | None = None,
    timeout: int = 18,
) -> tuple[int, dict[str, Any]]:
    headers = {
        "apikey": anon_key,
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(full_url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore").strip()
            parsed = json.loads(raw) if raw else {}
            return resp.status, parsed if isinstance(parsed, dict) else {"data": parsed}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="ignore").strip()
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {"msg": raw or f"HTTP {exc.code}"}
        return exc.code, parsed if isinstance(parsed, dict) else {"msg": str(parsed)}
    except Exception as exc:
        return 0, {"msg": f"Bulut sunucusuna ulaşılamadı: {exc}"}


def _friendly_auth_error(err: dict[str, Any], default: str) -> str:
    msg = str(err.get("error_description") or err.get("msg") or err.get("message") or "").strip()
    low = msg.lower()
    if "invalid login credentials" in low:
        return "E-posta veya şifre hatalı."
    if "email not confirmed" in low:
        return "E-posta adresini henüz doğrulamamışsın. Gelen kutunu kontrol et (veya Supabase Auth ayarından e-posta onayını kapat)."
    if "user already registered" in low:
        return "Bu e-posta zaten kayıtlı; Giriş Yap seçeneğini kullan."
    if "password should be at least" in low:
        return "Şifre en az 6 karakter olmalı."
    if "token has expired" in low or "invalid" in low and "otp" in low or "expired or is invalid" in low:
        return "6 haneli doğrulama kodu geçersiz veya süresi dolmuş. Yeni kod iste."
    if "rate limit" in low or "security purposes" in low:
        return "Çok sık kod istendi — lütfen 60 saniye bekleyip tekrar dene."
    return msg or default


def validate_supabase_url(raw_url: str) -> str:
    from urllib.parse import urlparse

    url = str(raw_url or "").strip().rstrip("/")
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("Geçerli bir Supabase Project URL gir (örn. https://PROJE.supabase.co).")
    if parsed.scheme == "http":
        if host not in {"127.0.0.1", "localhost", "::1"}:
            raise ValueError("Güvenlik nedeniyle yalnızca HTTPS Supabase adreslerine izin verilir.")
        return url
    if parsed.scheme != "https":
        raise ValueError("Supabase Project URL https:// ile başlamalı.")
    if not (host.endswith(".supabase.co") or host.endswith(".supabase.in")):
        raise ValueError("Yalnızca resmi *.supabase.co veya *.supabase.in proje adresleri kabul edilir.")
    return url


def configure_cloud(supabase_url: str, supabase_anon_key: str, db_path: str | Path | None = None) -> dict[str, Any]:
    url = validate_supabase_url(supabase_url)
    key = str(supabase_anon_key or "").strip()
    if len(key) < 16:
        raise ValueError("Geçerli bir Supabase Anon Key gir.")
    st = load_cloud_state(db_path)
    if st["supabase_url"] != url:
        st["access_token"] = ""
        st["refresh_token"] = ""
        st["user_email"] = ""
        st["user_id"] = ""
        st["last_sync_at"] = None
    st["supabase_url"] = url
    st["supabase_anon_key"] = key
    save_cloud_state(st, db_path)
    return public_cloud_status(db_path)


def sanitize_private_username(raw: str) -> str:
    tr = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")
    cleaned = re.sub(r"[^a-z0-9_.-]+", "", str(raw or "").translate(tr).strip().lower())
    return cleaned[:30]


def normalize_phone_e164(raw: str) -> str:
    s = re.sub(r"[\s().-]+", "", str(raw or "").strip())
    if not s:
        return ""
    if s.startswith("00") and s[2:].isdigit():
        s = "+" + s[2:]
    elif s.startswith("0") and len(s) == 11 and s.isdigit():
        s = "+90" + s[1:]
    elif len(s) == 10 and s.startswith("5") and s.isdigit():
        s = "+90" + s
    elif not s.startswith("+") and s.isdigit():
        s = "+" + s
    if not re.fullmatch(r"\+[1-9]\d{7,14}", s):
        return ""
    return s


def cloud_signup(
    email: str,
    password: str,
    private_username: str = "",
    public_display_name: str = "",
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Önce Supabase Project URL ve Anon Key bilgilerini ayarla."}
    clean_priv = sanitize_private_username(private_username)
    clean_pub = str(public_display_name or "").strip()[:48]
    meta: dict[str, Any] = {}
    if clean_priv:
        if len(clean_priv) < 3:
            return 422, {"detail": "Gizli kullanıcı adı en az 3 karakter olmalı (a-z, 0-9, _, ., -)."}
        meta["private_username"] = clean_priv
    if clean_pub:
        meta["public_display_name"] = clean_pub
    signup_body: dict[str, Any] = {"email": email.strip(), "password": password}
    if meta:
        signup_body["data"] = meta
    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/signup",
        st["supabase_anon_key"],
        signup_body,
    )
    if code not in (200, 201):
        return (code or 502), {"detail": _friendly_auth_error(res, "Kayıt tamamlanamadı.")}

    access = str(res.get("access_token") or "")
    refresh = str(res.get("refresh_token") or "")
    user_obj = res.get("user") if isinstance(res.get("user"), dict) else res
    uid = str((user_obj or {}).get("id") or "")
    uemail = str((user_obj or {}).get("email") or email.strip())

    if access:
        st.update({
            "access_token": access,
            "refresh_token": refresh,
            "user_id": uid,
            "user_email": uemail,
            "user_phone": "",
            "private_username": clean_priv,
            "public_display_name": clean_pub,
            "last_sync_at": None,
        })
        save_cloud_state(st, db_path)
        return 200, {
            "logged_in": True,
            "needs_email_confirm": False,
            "status": public_cloud_status(db_path),
            "message": "Hesap oluşturuldu ve oturum açıldı ✓",
        }

    return 200, {
        "logged_in": False,
        "needs_email_confirm": True,
        "status": public_cloud_status(db_path),
        "message": "Kayıt alındı! E-posta kutundaki doğrulama bağlantısına tıkladıktan sonra Giriş Yapabilirsin.",
    }


def cloud_login(email: str, password: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Önce Supabase Project URL ve Anon Key bilgilerini ayarla."}
    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/token?grant_type=password",
        st["supabase_anon_key"],
        {"email": email.strip(), "password": password},
    )
    if code != 200 or not res.get("access_token"):
        return (code or 502), {"detail": _friendly_auth_error(res, "Giriş yapılamadı.")}

    user_obj = res.get("user") if isinstance(res.get("user"), dict) else {}
    meta = user_obj.get("user_metadata") if isinstance(user_obj.get("user_metadata"), dict) else {}
    user_email = str(user_obj.get("email") or email.strip())
    has_email_2fa = bool(meta.get("mira_email_2fa", False))

    if has_email_2fa:
        # 2FA enabled: do NOT persist session yet; send 6-digit verification code to user's Gmail/email!
        otp_code, otp_res = _http_json(
            "POST",
            f"{st['supabase_url']}/auth/v1/otp",
            st["supabase_anon_key"],
            {"email": user_email, "create_user": False},
        )
        if otp_code not in (200, 201):
            return (otp_code or 502), {"detail": _friendly_auth_error(otp_res, "2 Adımlı Doğrulama kodu gönderilemedi.")}
        with _LOCK:
            _2FA_PENDING[user_email.lower()] = time.monotonic() + 600.0
        return 200, {
            "logged_in": False,
            "requires_2fa": True,
            "pending_email": user_email,
            "message": f"2 Adımlı Doğrulama açık: {user_email} adresine 6 haneli doğrulama kodu gönderildi.",
        }

    st.update({
        "access_token": str(res["access_token"]),
        "refresh_token": str(res.get("refresh_token") or ""),
        "user_id": str(user_obj.get("id") or ""),
        "user_email": user_email,
        "user_phone": str(user_obj.get("phone") or ""),
        "private_username": str(meta.get("private_username") or ""),
        "public_display_name": str(meta.get("public_display_name") or ""),
        "email_2fa_enabled": False,
        "last_sync_at": None,  # Trigger full bootstrap pull on fresh login
    })
    save_cloud_state(st, db_path)
    return 200, {"logged_in": True, "status": public_cloud_status(db_path), "message": "Bulut hesabına giriş yapıldı ✓"}


def cloud_logout(db_path: str | Path | None = None) -> dict[str, Any]:
    st = load_cloud_state(db_path)
    if st["supabase_url"] and st["supabase_anon_key"] and st["access_token"]:
        _http_json("POST", f"{st['supabase_url']}/auth/v1/logout", st["supabase_anon_key"], {}, bearer_token=st["access_token"])
    st.update({"access_token": "", "refresh_token": "", "user_id": "", "user_email": "", "user_phone": "", "private_username": "", "public_display_name": "", "email_2fa_enabled": False, "last_sync_at": None})
    save_cloud_state(st, db_path)
    return {"logged_out": True, "status": public_cloud_status(db_path)}


def _refresh_access_token(st: dict[str, Any], db_path: str | Path | None = None) -> str | None:
    if not st.get("refresh_token"):
        return None
    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/token?grant_type=refresh_token",
        st["supabase_anon_key"],
        {"refresh_token": st["refresh_token"]},
    )
    if code == 200 and res.get("access_token"):
        st["access_token"] = str(res["access_token"])
        if res.get("refresh_token"):
            st["refresh_token"] = str(res["refresh_token"])
        save_cloud_state(st, db_path)
        return st["access_token"]
    return None


def _item_id_for(col: str, row: dict[str, Any]) -> str:
    if col == "app_usage_logs":
        return f"{str(row.get('log_date') or '')[:10]}::{str(row.get('app_name') or '').strip().lower()}"
    if col == "app_limits":
        return str(row.get("app_name") or row.get("id") or "").strip().lower()
    if col == "health_metrics":
        return str(row.get("metric_date") or row.get("id") or "")[:10]
    return str(row.get("id") or "")


def _item_ts_for(col: str, row: dict[str, Any], fallback: str) -> str:
    for k in ("updated_at", "ended_at", "logged_at", "started_at", "created_at"):
        if row.get(k):
            return str(row[k])
    return fallback


def pack_snapshot_to_cloud_rpc(snapshot: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Convert MİRA canonical snapshot into flat (changes, tombstones) arrays for Supabase mira_sync_merge."""
    now = utc_iso()
    changes: list[dict[str, Any]] = []
    prof = snapshot.get("profile")
    if isinstance(prof, dict):
        changes.append({
            "collection": "profile",
            "item_id": "profile",
            "payload": prof,
            "updated_at": str(prof.get("updated_at") or now),
        })
    pet = snapshot.get("pet_companion")
    if isinstance(pet, dict) and pet.get("breedId"):
        changes.append({
            "collection": "pet_companion",
            "item_id": "companion",
            "payload": pet,
            "updated_at": str(pet.get("updated_at") or now),
        })

    for col in COLLECTIONS:
        for row in (snapshot.get(col) or []):
            if not isinstance(row, dict):
                continue
            iid = _item_id_for(col, row)
            if not iid:
                continue
            changes.append({
                "collection": col,
                "item_id": iid,
                "payload": row,
                "updated_at": _item_ts_for(col, row, now),
            })

    tombstones: list[dict[str, Any]] = []
    raw_tombs = snapshot.get("tombstones") or {}
    if isinstance(raw_tombs, dict):
        for col, arr in raw_tombs.items():
            if not isinstance(arr, list):
                continue
            for item in arr:
                if isinstance(item, dict) and item.get("id"):
                    tombstones.append({
                        "collection": col,
                        "item_id": str(item["id"]),
                        "deleted_at": str(item.get("deleted_at") or now),
                    })
    return changes, tombstones


def unpack_cloud_rpc_to_merge_payload(rpc_data: dict[str, Any]) -> dict[str, Any]:
    """Convert Supabase mira_sync_merge RPC output back into sync_engine.merge_client_state() input."""
    out: dict[str, Any] = {col: [] for col in COLLECTIONS}
    out["tombstones"] = {}

    for item in (rpc_data.get("items") or []):
        if not isinstance(item, dict):
            continue
        col = str(item.get("collection") or "")
        payload = item.get("payload")
        if not isinstance(payload, dict):
            continue
        if col == "profile":
            if item.get("updated_at") and not payload.get("updated_at"):
                payload = {**payload, "updated_at": item["updated_at"]}
            out["profile"] = payload
        elif col == "pet_companion":
            if item.get("updated_at") and not payload.get("updated_at"):
                payload = {**payload, "updated_at": item["updated_at"]}
            out["pet_companion"] = payload
        elif col in out and isinstance(out[col], list):
            out[col].append(payload)

    for tomb in (rpc_data.get("tombstones") or []):
        if not isinstance(tomb, dict):
            continue
        col = str(tomb.get("collection") or "")
        iid = str(tomb.get("item_id") or "")
        if not col or not iid:
            continue
        out["tombstones"].setdefault(col, []).append({
            "id": iid,
            "deleted_at": str(tomb.get("deleted_at") or utc_iso()),
        })
    return out


def perform_pc_cloud_sync(
    conn: sqlite3.Connection,
    *,
    export_local_snapshot,
    apply_merge_fn,
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Supabase bağlantısı yapılandırılmamış."}
    if not st["access_token"]:
        return 401, {"detail": "Bulut eşitleme için önce giriş yap."}

    local_snap = export_local_snapshot(conn)
    changes, tombstones = pack_snapshot_to_cloud_rpc(local_snap)
    rpc_url = f"{st['supabase_url']}/rest/v1/rpc/mira_sync_merge"
    rpc_body = {
        "p_changes": changes,
        "p_tombstones": tombstones,
        "p_since": st.get("last_sync_at"),
    }

    code, res = _http_json("POST", rpc_url, st["supabase_anon_key"], rpc_body, bearer_token=st["access_token"])
    if code == 401:
        new_tok = _refresh_access_token(st, db_path)
        if new_tok:
            code, res = _http_json("POST", rpc_url, st["supabase_anon_key"], rpc_body, bearer_token=new_tok)

    if code != 200:
        detail = _friendly_auth_error(res, "Bulut eşitleme tamamlanamadı.")
        return (code or 502), {"detail": detail}

    merge_input = unpack_cloud_rpc_to_merge_payload(res)
    merged_res = apply_merge_fn(conn, merge_input)

    st["last_sync_at"] = str(res.get("server_time") or utc_iso())
    save_cloud_state(st, db_path)

    return 200, {
        "synced": True,
        "server_time": st["last_sync_at"],
        "pushed_items": len(changes),
        "received_items": len(res.get("items") or []),
        "received_tombstones": len(res.get("tombstones") or []),
        "stats": merged_res.get("stats", {}),
        "status": public_cloud_status(db_path),
    }


ALLOWED_REST_TABLES = {
    "mira_profiles",
    "mira_forums",
    "mira_forum_members",
    "mira_posts",
    "mira_post_likes",
    "mira_dm_messages",
    "mira_user_blocks",
    "mira_community_reports",
    "mira_articles",
    "mira_feedback_reports",
    "mira_private_accounts",
}


def _http_rest_raw(
    method: str,
    full_url: str,
    anon_key: str,
    payload: Any = None,
    bearer_token: str | None = None,
    prefer: str | None = None,
    timeout: int = 18,
) -> tuple[int, Any]:
    headers = {
        "apikey": anon_key,
        "Accept": "application/json",
    }
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if bearer_token:
        headers["Authorization"] = f"Bearer {bearer_token}"
    if prefer:
        headers["Prefer"] = prefer
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(full_url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore").strip()
            parsed = json.loads(raw) if raw else []
            return resp.status, parsed
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="ignore").strip()
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {"message": raw or f"HTTP {exc.code}"}
        return exc.code, parsed
    except Exception as exc:
        return 0, {"message": f"Bulut sunucusuna ulaşılamadı: {exc}"}


def cloud_rest_proxy(
    method: str,
    table: str,
    query: str = "",
    payload: Any = None,
    prefer: str | None = None,
    allow_anon: bool = False,
    db_path: str | Path | None = None,
) -> tuple[int, Any]:
    """Secure PostgREST proxy for Windows desktop UI (Community, Forums, DM, Articles)."""
    clean_method = str(method or "GET").upper()
    if clean_method not in ("GET", "POST", "PATCH", "DELETE"):
        return 405, {"detail": "Desteklenmeyen HTTP metodu."}
    clean_table = str(table or "").strip().strip("/")
    if clean_table not in ALLOWED_REST_TABLES:
        return 403, {"detail": "Bu tabloya erişim izni yok."}

    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Supabase bağlantısı yapılandırılmamış."}

    token = st.get("access_token") or ""
    anon_ok = allow_anon and (clean_table == "mira_articles" and clean_method == "GET")
    if not token and not anon_ok:
        return 401, {"detail": "Bu özellik için bulut hesabına giriş yapmalısın."}

    qs = str(query or "").lstrip("?")
    full_url = f"{st['supabase_url']}/rest/v1/{clean_table}" + (f"?{qs}" if qs else "")
    code, res = _http_rest_raw(
        clean_method,
        full_url,
        st["supabase_anon_key"],
        payload=payload,
        bearer_token=token or None,
        prefer=prefer,
    )
    if code == 401 and token:
        new_tok = _refresh_access_token(st, db_path)
        if new_tok:
            code, res = _http_rest_raw(
                clean_method,
                full_url,
                st["supabase_anon_key"],
                payload=payload,
                bearer_token=new_tok,
                prefer=prefer,
            )

    if code == 0:
        return 502, {"detail": res.get("message", "Bulut bağlantı hatası.")}
    if code >= 400:
        detail = res.get("message") or res.get("detail") or res.get("hint") or "İşlem tamamlanamadı."
        return code, {"detail": detail, "raw": res}
    return 200, {"data": res}


def _pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def _prune_pending_maps() -> None:
    now_m = time.monotonic()
    for k in [k for k, v in _OAUTH_PENDING.items() if v.get("exp", 0) < now_m]:
        _OAUTH_PENDING.pop(k, None)
    for k in [k for k, exp in _2FA_PENDING.items() if exp < now_m]:
        _2FA_PENDING.pop(k, None)


SUPPORTED_OAUTH_PROVIDERS = {"google", "twitter", "facebook"}


def start_oauth_provider_pc(provider: str, redirect_base_url: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    """Build PKCE-protected OAuth authorize URL (Google, X/Twitter, Meta/Facebook) for Windows PC."""
    prov = str(provider or "").strip().lower()
    if prov not in SUPPORTED_OAUTH_PROVIDERS:
        return 400, {"detail": "Desteklenmeyen giriş sağlayıcısı."}
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu henüz yapılandırılmamış."}
    verifier, challenge = _pkce_pair()
    nonce = secrets.token_urlsafe(20)
    base = redirect_base_url.rstrip("/")
    callback_url = f"{base}/api/cloud/auth/oauth/callback?mira_state={urllib.parse.quote(nonce)}"
    with _LOCK:
        _prune_pending_maps()
        _OAUTH_PENDING[nonce] = {"verifier": verifier, "provider": prov, "exp": time.monotonic() + 600.0}
    params: dict[str, str] = {
        "provider": prov,
        "redirect_to": callback_url,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    if prov == "google":
        params["prompt"] = "select_account"
    qs = urllib.parse.urlencode(params)
    return 200, {"authorize_url": f"{st['supabase_url']}/auth/v1/authorize?{qs}", "provider": prov}


def start_google_oauth_pc(redirect_base_url: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    return start_oauth_provider_pc("google", redirect_base_url, db_path=db_path)


def complete_google_oauth_pc(
    auth_code: str,
    mira_state: str,
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    """Exchange PKCE auth_code returned by Supabase Google OAuth callback."""
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu yapılandırılmamış."}
    with _LOCK:
        _prune_pending_maps()
        pending = _OAUTH_PENDING.pop(mira_state, None)
    if not pending or not auth_code.strip():
        return 400, {"detail": "Google giriş oturumu zaman aşımına uğradı veya geçersiz. Tekrar dene."}

    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/token?grant_type=pkce",
        st["supabase_anon_key"],
        {"auth_code": auth_code.strip(), "code_verifier": pending["verifier"]},
    )
    if code != 200 or not res.get("access_token"):
        return (code or 502), {"detail": _friendly_auth_error(res, "Google ile giriş tamamlanamadı.")}

    user_obj = res.get("user") if isinstance(res.get("user"), dict) else {}
    meta = user_obj.get("user_metadata") if isinstance(user_obj.get("user_metadata"), dict) else {}
    user_email = str(user_obj.get("email") or "")
    has_email_2fa = bool(meta.get("mira_email_2fa", False))

    if has_email_2fa and user_email:
        otp_code, otp_res = _http_json(
            "POST",
            f"{st['supabase_url']}/auth/v1/otp",
            st["supabase_anon_key"],
            {"email": user_email, "create_user": False},
        )
        if otp_code not in (200, 201):
            return (otp_code or 502), {"detail": _friendly_auth_error(otp_res, "2 Adımlı Doğrulama kodu gönderilemedi.")}
        with _LOCK:
            _2FA_PENDING[user_email.lower()] = time.monotonic() + 600.0
        return 200, {"logged_in": False, "requires_2fa": True, "pending_email": user_email}

    st.update({
        "access_token": str(res["access_token"]),
        "refresh_token": str(res.get("refresh_token") or ""),
        "user_id": str(user_obj.get("id") or ""),
        "user_email": user_email,
        "user_phone": str(user_obj.get("phone") or ""),
        "private_username": str(meta.get("private_username") or ""),
        "public_display_name": str(meta.get("public_display_name") or meta.get("full_name") or meta.get("name") or "")[:48],
        "email_2fa_enabled": False,
        "last_sync_at": None,
    })
    save_cloud_state(st, db_path)
    return 200, {"logged_in": True, "status": public_cloud_status(db_path)}


def cloud_verify_email_2fa_login(email: str, code_input: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    """Step 2 of Email (Gmail) 2FA login: verify 6-digit OTP and persist final session."""
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu yapılandırılmamış."}
    clean_email = email.strip()
    clean_code = "".join(ch for ch in str(code_input or "") if ch.isdigit())
    if len(clean_code) < 6:
        return 422, {"detail": "6 haneli doğrulama kodunu eksiksiz gir."}

    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/verify",
        st["supabase_anon_key"],
        {"email": clean_email, "token": clean_code, "type": "email"},
    )
    if code != 200 or not res.get("access_token"):
        return (code or 401), {"detail": _friendly_auth_error(res, "Doğrulama kodu hatalı veya süresi dolmuş.")}

    with _LOCK:
        _2FA_PENDING.pop(clean_email.lower(), None)

    user_obj = res.get("user") if isinstance(res.get("user"), dict) else {}
    meta = user_obj.get("user_metadata") if isinstance(user_obj.get("user_metadata"), dict) else {}
    st.update({
        "access_token": str(res["access_token"]),
        "refresh_token": str(res.get("refresh_token") or ""),
        "user_id": str(user_obj.get("id") or ""),
        "user_email": str(user_obj.get("email") or clean_email),
        "email_2fa_enabled": bool(meta.get("mira_email_2fa", True)),
        "last_sync_at": None,
    })
    save_cloud_state(st, db_path)
    return 200, {"logged_in": True, "status": public_cloud_status(db_path), "message": "2 Adımlı Doğrulama tamamlandı — giriş yapıldı ✓"}


def cloud_resend_email_2fa(email: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu yapılandırılmamış."}
    clean_email = email.strip()
    if not clean_email:
        return 422, {"detail": "E-posta adresi gerekli."}
    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/otp",
        st["supabase_anon_key"],
        {"email": clean_email, "create_user": False},
    )
    if code not in (200, 201):
        return (code or 502), {"detail": _friendly_auth_error(res, "Yeni doğrulama kodu gönderilemedi.")}
    return 200, {"sent": True, "message": f"{clean_email} adresine yeni 6 haneli kod gönderildi."}


def cloud_start_enable_email_2fa(db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    """Send a test 6-digit code to logged-in user's Gmail before activating 2FA."""
    st = load_cloud_state(db_path)
    if not st["access_token"] or not st["user_email"]:
        return 401, {"detail": "Önce bulut hesabına giriş yap."}
    return cloud_resend_email_2fa(st["user_email"], db_path=db_path)


def cloud_confirm_enable_email_2fa(code_input: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    """Verify the 6-digit test code and persist mira_email_2fa=true in Supabase user_metadata."""
    st = load_cloud_state(db_path)
    if not st["access_token"] or not st["user_email"]:
        return 401, {"detail": "Önce bulut hesabına giriş yap."}
    clean_code = "".join(ch for ch in str(code_input or "") if ch.isdigit())
    if len(clean_code) < 6:
        return 422, {"detail": "6 haneli kodu eksiksiz gir."}

    v_code, v_res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/verify",
        st["supabase_anon_key"],
        {"email": st["user_email"], "token": clean_code, "type": "email"},
    )
    if v_code != 200 or not v_res.get("access_token"):
        return (v_code or 401), {"detail": _friendly_auth_error(v_res, "Doğrulama kodu hatalı veya süresi dolmuş.")}

    fresh_tok = str(v_res["access_token"])
    fresh_ref = str(v_res.get("refresh_token") or st["refresh_token"])
    u_code, u_res = _http_json(
        "PUT",
        f"{st['supabase_url']}/auth/v1/user",
        st["supabase_anon_key"],
        {"data": {"mira_email_2fa": True}},
        bearer_token=fresh_tok,
    )
    if u_code != 200:
        return (u_code or 502), {"detail": _friendly_auth_error(u_res, "2 Adımlı Doğrulama ayarı kaydedilemedi.")}

    st["access_token"] = fresh_tok
    st["refresh_token"] = fresh_ref
    st["email_2fa_enabled"] = True
    save_cloud_state(st, db_path)
    return 200, {"enabled": True, "status": public_cloud_status(db_path), "message": "E-posta (Gmail) ile 2 Adımlı Doğrulama açıldı ✓"}


def cloud_disable_email_2fa(db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    st = load_cloud_state(db_path)
    if not st["access_token"] or not st["user_email"]:
        return 401, {"detail": "Önce bulut hesabına giriş yap."}
    tok = st["access_token"]
    u_code, u_res = _http_json(
        "PUT",
        f"{st['supabase_url']}/auth/v1/user",
        st["supabase_anon_key"],
        {"data": {"mira_email_2fa": False}},
        bearer_token=tok,
    )
    if u_code == 401:
        new_tok = _refresh_access_token(st, db_path)
        if new_tok:
            u_code, u_res = _http_json(
                "PUT",
                f"{st['supabase_url']}/auth/v1/user",
                st["supabase_anon_key"],
                {"data": {"mira_email_2fa": False}},
                bearer_token=new_tok,
            )
    if u_code != 200:
        return (u_code or 502), {"detail": _friendly_auth_error(u_res, "2 Adımlı Doğrulama kapatılamadı.")}
    st["email_2fa_enabled"] = False
    save_cloud_state(st, db_path)
    return 200, {"enabled": False, "status": public_cloud_status(db_path), "message": "E-posta ile 2 Adımlı Doğrulama kapatıldı."}


def cloud_phone_send_otp(phone_raw: str, db_path: str | Path | None = None) -> tuple[int, dict[str, Any]]:
    """Send 6-digit SMS verification code via Supabase Phone Auth (requires SMS provider in Supabase)."""
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu henüz yapılandırılmamış."}
    phone = normalize_phone_e164(phone_raw)
    if not phone:
        return 422, {"detail": "Geçerli bir telefon numarası gir (örn. 05XX XXX XX XX veya +905XXXXXXXXX)."}
    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/otp",
        st["supabase_anon_key"],
        {"phone": phone, "channel": "sms"},
    )
    if code not in (200, 201):
        msg = _friendly_auth_error(res, "SMS doğrulama kodu gönderilemedi.")
        if "phone" in msg.lower() and ("provider" in msg.lower() or "disabled" in msg.lower() or "unsupported" in msg.lower()):
            msg = "SMS sağlayıcısı henüz Supabase panelinde etkinleştirilmemiş (Twilio/Vonage gerekli)."
        return (code or 502), {"detail": msg}
    return 200, {"sent": True, "phone": phone, "message": f"{phone} numarasına 6 haneli SMS doğrulama kodu gönderildi."}


def cloud_phone_verify_otp(
    phone_raw: str,
    code_input: str,
    private_username: str = "",
    public_display_name: str = "",
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    """Verify 6-digit SMS code and optionally attach private_username + public_display_name."""
    st = load_cloud_state(db_path)
    if not st["supabase_url"] or not st["supabase_anon_key"]:
        return 400, {"detail": "Bulut sunucusu henüz yapılandırılmamış."}
    phone = normalize_phone_e164(phone_raw)
    if not phone:
        return 422, {"detail": "Geçerli bir telefon numarası gir."}
    clean_code = "".join(ch for ch in str(code_input or "") if ch.isdigit())
    if len(clean_code) < 6:
        return 422, {"detail": "6 haneli SMS kodunu eksiksiz gir."}

    code, res = _http_json(
        "POST",
        f"{st['supabase_url']}/auth/v1/verify",
        st["supabase_anon_key"],
        {"phone": phone, "token": clean_code, "type": "sms"},
    )
    if code != 200 or not res.get("access_token"):
        return (code or 401), {"detail": _friendly_auth_error(res, "SMS kodu hatalı veya süresi dolmuş.")}

    user_obj = res.get("user") if isinstance(res.get("user"), dict) else {}
    meta = user_obj.get("user_metadata") if isinstance(user_obj.get("user_metadata"), dict) else {}
    tok = str(res["access_token"])
    clean_priv = sanitize_private_username(private_username) or str(meta.get("private_username") or "")
    clean_pub = str(public_display_name or "").strip()[:48] or str(meta.get("public_display_name") or "")

    # Sync private/public identity to user_metadata if newly supplied
    upd_meta: dict[str, Any] = {}
    if clean_priv and clean_priv != meta.get("private_username"):
        upd_meta["private_username"] = clean_priv
    if clean_pub and clean_pub != meta.get("public_display_name"):
        upd_meta["public_display_name"] = clean_pub
    if upd_meta:
        _http_json("PUT", f"{st['supabase_url']}/auth/v1/user", st["supabase_anon_key"], {"data": upd_meta}, bearer_token=tok)

    st.update({
        "access_token": tok,
        "refresh_token": str(res.get("refresh_token") or ""),
        "user_id": str(user_obj.get("id") or ""),
        "user_email": str(user_obj.get("email") or ""),
        "user_phone": str(user_obj.get("phone") or phone),
        "private_username": clean_priv,
        "public_display_name": clean_pub,
        "email_2fa_enabled": bool(meta.get("mira_email_2fa", False)),
        "last_sync_at": None,
    })
    save_cloud_state(st, db_path)
    return 200, {"logged_in": True, "status": public_cloud_status(db_path), "message": "Telefon numarasıyla giriş yapıldı ✓"}


def cloud_update_account_identity(
    private_username: str,
    public_display_name: str,
    db_path: str | Path | None = None,
) -> tuple[int, dict[str, Any]]:
    """Save owner-only private_username (mira_private_accounts) & public display_name (mira_profiles)."""
    st = load_cloud_state(db_path)
    if not st["access_token"] or not st["user_id"]:
        return 401, {"detail": "Önce hesabına giriş yap."}
    clean_priv = sanitize_private_username(private_username)
    clean_pub = str(public_display_name or "").strip()[:48]
    if clean_priv and len(clean_priv) < 3:
        return 422, {"detail": "Gizli kullanıcı adı en az 3 karakter olmalı (a-z, 0-9, _, ., -)."}
    if clean_pub and len(clean_pub) < 1:
        return 422, {"detail": "Görünen isim boş olamaz."}

    tok = st["access_token"]
    # 1) Save private_username into strict owner-only RLS table mira_private_accounts
    if clean_priv:
        p_code, p_res = _http_rest_raw(
            "POST",
            f"{st['supabase_url']}/rest/v1/mira_private_accounts?on_conflict=user_id",
            st["supabase_anon_key"],
            payload={"user_id": st["user_id"], "private_username": clean_priv, "updated_at": utc_iso()},
            bearer_token=tok,
            prefer="resolution=merge-duplicates,return=representation",
        )
        if p_code == 401:
            new_tok = _refresh_access_token(st, db_path)
            if new_tok:
                tok = new_tok
                p_code, p_res = _http_rest_raw(
                    "POST",
                    f"{st['supabase_url']}/rest/v1/mira_private_accounts?on_conflict=user_id",
                    st["supabase_anon_key"],
                    payload={"user_id": st["user_id"], "private_username": clean_priv, "updated_at": utc_iso()},
                    bearer_token=tok,
                    prefer="resolution=merge-duplicates,return=representation",
                )
        if p_code >= 400:
            raw_msg = str(p_res.get("message") or "") if isinstance(p_res, dict) else ""
            if "duplicate" in raw_msg.lower() or "unique" in raw_msg.lower():
                return 409, {"detail": "Bu gizli kullanıcı adı başka bir hesapta kullanılıyor; farklı bir ad dene."}
            return (p_code or 502), {"detail": raw_msg or "Gizli kullanıcı adı kaydedilemedi."}

    # 2) Mirror into Supabase user_metadata (owner-only JWT claim)
    meta_upd: dict[str, Any] = {}
    if clean_priv:
        meta_upd["private_username"] = clean_priv
    if clean_pub:
        meta_upd["public_display_name"] = clean_pub
    if meta_upd:
        _http_json("PUT", f"{st['supabase_url']}/auth/v1/user", st["supabase_anon_key"], {"data": meta_upd}, bearer_token=tok)

    # 3) Update public display_name in mira_profiles if profile row already exists
    if clean_pub:
        _http_rest_raw(
            "PATCH",
            f"{st['supabase_url']}/rest/v1/mira_profiles?user_id=eq.{urllib.parse.quote(st['user_id'])}",
            st["supabase_anon_key"],
            payload={"display_name": clean_pub, "updated_at": utc_iso()},
            bearer_token=tok,
            prefer="return=minimal",
        )

    if clean_priv:
        st["private_username"] = clean_priv
    if clean_pub:
        st["public_display_name"] = clean_pub
    save_cloud_state(st, db_path)
    return 200, {"saved": True, "status": public_cloud_status(db_path), "message": "Gizli kullanıcı adın ve görünen ismin kaydedildi ✓"}
