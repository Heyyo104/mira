from __future__ import annotations

import json
import logging
import mimetypes
import re
import sqlite3
from datetime import date, datetime, timedelta, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from .ai import gemini, normalize_mode, structure_capture, suggest_next_step, support_response
from .config import get_bundle_root, settings
from .db import db_session, init_db, parse_dt, utc_iso
from .habit_engine import PERIOD_MAP, build_habit_profile, build_period_insights
from .safety import contains_urgent_self_harm_signal, normalize_turkish
from .auth import (
    check_and_pair_pin,
    extract_token_from_headers,
    get_or_create_auth_state,
    is_allowed_host_header,
    is_loopback_ip,
    resolve_cors_origin,
    rotate_auth_state,
    verify_bearer_token,
)
from .shortcut_helper import create_desktop_shortcut, desktop_shortcut_exists
from .sync_engine import merge_client_state, record_tombstone
from .cloud_sync import (
    cloud_confirm_enable_email_2fa,
    cloud_disable_email_2fa,
    cloud_login,
    cloud_logout,
    cloud_resend_email_2fa,
    cloud_rest_proxy,
    cloud_signup,
    cloud_start_enable_email_2fa,
    cloud_verify_email_2fa_login,
    complete_google_oauth_pc,
    configure_cloud,
    perform_pc_cloud_sync,
    cloud_phone_send_otp,
    cloud_phone_verify_otp,
    cloud_update_account_identity,
    public_cloud_status,
    start_google_oauth_pc,
    start_oauth_provider_pc,
)
from .wellbeing_engine import build_digital_wellbeing_summary, build_health_watch_summary

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("mira.server")

APP_VERSION = "2.11.0-stdlib"
WEB_DIR = get_bundle_root() / "web"

VALID_DIFFICULTIES = {
    "starting", "sustaining", "time", "transitions",
    "overwhelm", "impulsivity", "organization", "memory",
}
VALID_STYLES = {"gentle", "direct", "minimal"}
VALID_TASK_STATUS = {"inbox", "planned", "in_progress", "waiting_room", "done", "archived"}
VALID_ENERGY = {"low", "medium", "high"}
VALID_RULE_TYPES = {"avoid", "prefer", "schedule", "trigger"}
VALID_ROUTINE_CATS = {"personal", "health", "work", "home", "communication"}
VALID_OUTCOMES = {"completed", "paused", "interrupted"}
VALID_MOODS = {"low", "steady", "high_energy", "overstimulated", "anxious", "irritable"}
VALID_EFFECT_CHANGES = {"none", "wearing_off", "uncertain"}
VALID_MED_ACTIONS = {"taken", "snoozed", "skipped"}
VALID_THEMES = {"light", "dark"}
VALID_APP_CATS = {"social", "video", "game", "messaging", "work", "other"}
VALID_LIMIT_MODES = {"gentle_nudge", "strict_goal"}
HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


class ApiError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _req_non_blank(val: Any, label: str, max_len: int = 240) -> str:
    if not isinstance(val, str) or not val.strip():
        raise ApiError(422, f"{label} boş olamaz.")
    return val.strip()[:max_len]


def _opt_int(val: Any, default: int, lo: int, hi: int, label: str) -> int:
    if val is None or val == "":
        return default
    try:
        n = int(val)
    except (TypeError, ValueError):
        raise ApiError(422, f"{label} geçerli bir sayı olmalı.")
    if n < lo or n > hi:
        raise ApiError(422, f"{label} {lo} ile {hi} arasında olmalı.")
    return n


def _validate_times(val: Any) -> list[str]:
    if not isinstance(val, list) or not val or len(val) > 8:
        raise ApiError(422, "En az 1, en fazla 8 saat seçmelisin.")
    cleaned = []
    for item in val:
        s = str(item).strip()
        if not HHMM_RE.match(s):
            raise ApiError(422, "Saatler SS:DD biçiminde olmalı.")
        cleaned.append(s)
    return sorted(set(cleaned))


def _validate_weekdays(val: Any) -> list[int]:
    if not isinstance(val, list) or not val:
        raise ApiError(422, "Haftanın en az bir gününü seçmelisin.")
    out = []
    for d in val:
        try:
            n = int(d)
        except (TypeError, ValueError):
            raise ApiError(422, "Geçersiz gün değeri.")
        if n < 0 or n > 6:
            raise ApiError(422, "Gün değeri 0-6 arasında olmalı.")
        out.append(n)
    return sorted(set(out))


def _validate_difficulties(val: Any, default: list[str] | None = None) -> list[str]:
    if val is None:
        return list(default) if default is not None else []
    if not isinstance(val, list):
        raise ApiError(422, "Zorluk listesi geçersiz.")
    return [str(d) for d in val if str(d) in VALID_DIFFICULTIES]


def _parse_substeps(raw_json: str | None) -> list[dict[str, Any]]:
    try:
        items = json.loads(raw_json or "[]")
        out = []
        for it in items:
            if isinstance(it, dict) and str(it.get("text", "")).strip():
                out.append({"text": str(it["text"]).strip()[:240], "done": bool(it.get("done", False))})
            elif isinstance(it, str) and it.strip():
                out.append({"text": it.strip()[:240], "done": False})
        return out
    except (json.JSONDecodeError, TypeError, ValueError):
        return []


def _clean_substeps_input(val: Any) -> list[dict[str, Any]]:
    if not isinstance(val, list):
        raise ApiError(422, "Alt adımlar liste olmalı.")
    out = []
    for it in val[:10]:
        if isinstance(it, dict):
            txt = str(it.get("text", "")).strip()[:240]
            if txt:
                out.append({"text": txt, "done": bool(it.get("done", False))})
        elif isinstance(it, str) and it.strip():
            out.append({"text": it.strip()[:240], "done": False})
    return out


def _record_event(conn: sqlite3.Connection, task_id: str | None, event_type: str) -> None:
    conn.execute(
        "INSERT INTO task_events (id, task_id, event_type, created_at) VALUES (?, ?, ?, ?)",
        (str(uuid4()), task_id, event_type, utc_iso()),
    )


def _get_or_create_profile(conn: sqlite3.Connection) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM user_profile WHERE id = 1").fetchone()
    if row is None:
        now = utc_iso()
        conn.execute(
            """INSERT INTO user_profile
            (id, display_name, main_difficulties, active_difficulties, support_style,
             preferred_focus_minutes, preferred_start_hour, reminder_enabled, ai_support_enabled,
             low_battery_mode, drift_nudge_minutes, focus_leave_nudge_sec, theme_mode,
             digital_wellbeing_enabled, watch_sync_enabled, onboarding_completed, created_at, updated_at)
            VALUES (1, 'Kullanıcı', '["starting"]', '[]', 'gentle', 15, 9, 0, 0, 0, 10, 45, 'light', 1, 1, 0, ?, ?)""",
            (now, now),
        )
        row = conn.execute("SELECT * FROM user_profile WHERE id = 1").fetchone()
    return row


def _profile_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "display_name": row["display_name"],
        "main_difficulties": json.loads(row["main_difficulties"] or "[]"),
        "active_difficulties": json.loads(row["active_difficulties"] or "[]"),
        "support_style": row["support_style"],
        "preferred_focus_minutes": int(row["preferred_focus_minutes"]),
        "preferred_start_hour": int(row["preferred_start_hour"]),
        "reminder_enabled": bool(row["reminder_enabled"]),
        "ai_support_enabled": bool(row["ai_support_enabled"]),
        "low_battery_mode": bool(row["low_battery_mode"]),
        "drift_nudge_minutes": int(row["drift_nudge_minutes"] if row["drift_nudge_minutes"] is not None else 10),
        "focus_leave_nudge_sec": int(row["focus_leave_nudge_sec"] if row["focus_leave_nudge_sec"] is not None else 45),
        "theme_mode": row["theme_mode"] if row["theme_mode"] in VALID_THEMES else "light",
        "digital_wellbeing_enabled": bool(row["digital_wellbeing_enabled"] if row["digital_wellbeing_enabled"] is not None else 1),
        "watch_sync_enabled": bool(row["watch_sync_enabled"] if row["watch_sync_enabled"] is not None else 1),
        "onboarding_completed": bool(row["onboarding_completed"]),
        "gemini_configured": gemini.enabled,
        "shortcut_exists": desktop_shortcut_exists(),
    }


def _task_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "notes": row["notes"] or "",
        "category": row["category"] or "personal",
        "status": row["status"],
        "priority": int(row["priority"]),
        "estimated_minutes": int(row["estimated_minutes"]),
        "energy_level": row["energy_level"] or "medium",
        "due_at": row["due_at"],
        "scheduled_at": row["scheduled_at"],
        "next_step": row["next_step"] or "",
        "substeps": _parse_substeps(row["substeps_json"]),
        "parent_id": row["parent_id"],
        "start_count": int(row["start_count"] or 0),
        "postpone_count": int(row["postpone_count"] or 0),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "completed_at": row["completed_at"],
    }


def _routine_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "title": row["title"],
        "details": row["details"] or "",
        "category": row["category"] or "personal",
        "times": json.loads(row["times_json"] or "[]"),
        "weekdays": json.loads(row["weekdays_json"] or "[]"),
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"] or row["created_at"],
    }


def _med_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "prescribed_instructions": row["prescribed_instructions"] or "",
        "times": json.loads(row["times_json"] or "[]"),
        "weekdays": json.loads(row["weekdays_json"] or "[]"),
        "transition_enabled": bool(row["transition_enabled"]),
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"] or row["created_at"],
    }


def _rule_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "rule_type": row["rule_type"],
        "text": row["text"],
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"] or row["created_at"],
    }


def _focus_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "task_id": row["task_id"],
        "planned_minutes": int(row["planned_minutes"]),
        "actual_minutes": int(row["actual_minutes"]) if row["actual_minutes"] is not None else None,
        "started_at": row["started_at"],
        "ended_at": row["ended_at"],
        "outcome": row["outcome"],
        "barrier": row["barrier"] or "",
        "drift_count": int(row["drift_count"] or 0),
        "note": row["note"] or "",
    }


def _checkin_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "energy": int(row["energy"]),
        "mood": int(row["mood"]),
        "difficulty": row["difficulty"] or "",
        "note": row["note"] or "",
        "created_at": row["created_at"],
    }


def _care_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "mood_state": row["mood_state"],
        "ate_recently": None if row["ate_recently"] is None else bool(row["ate_recently"]),
        "drank_water": None if row["drank_water"] is None else bool(row["drank_water"]),
        "sleep_hours": int(row["sleep_hours"]) if row["sleep_hours"] is not None else None,
        "effect_change": row["effect_change"],
        "note": row["note"] or "",
        "created_at": row["created_at"],
    }


def _med_log_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "medication_id": row["medication_id"],
        "scheduled_time": row["scheduled_time"],
        "action": row["action"],
        "logged_at": row["logged_at"],
    }


def _get_active_rules(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM user_rules WHERE enabled = 1 ORDER BY created_at DESC").fetchall()
    return [_rule_to_dict(r) for r in rows]


def _is_overdue_or_stale(row: sqlite3.Row, today_iso: str, stale_cutoff: datetime) -> bool:
    if row["due_at"] and str(row["due_at"])[:10] < today_iso:
        return True
    created = parse_dt(row["created_at"])
    if created and created < stale_cutoff and row["status"] in {"inbox", "planned"}:
        return True
    return False


def _query_int(qs: dict[str, list[str]], key: str, default: int, lo: int, hi: int) -> int:
    raw = qs.get(key, [None])[0]
    return _opt_int(raw, default, lo, hi, key)


def _match_schedule_block_rule(rules: list[dict[str, Any]], hour: int) -> str | None:
    """Dynamically check ALL schedule/avoid time rules: morning, afternoon, evening, night,
    and explicit hour expressions like '20:00 sonrası', '11 öncesi', '18 sonrası'.
    Returns the matching rule text if heavy tasks should be avoided at `hour`, else None.
    """
    heavy_keywords = ("agir", "zor", "yuksek", "uzun", "karmasik", "buyuk", "tez", "proje", "sinav")
    for r in rules:
        if not r.get("enabled", True):
            continue
        if r.get("rule_type") not in {"schedule", "avoid"}:
            continue
        norm = normalize_turkish(str(r.get("text", "")))
        if not any(w in norm for w in heavy_keywords):
            continue

        # 1) Explicit hour + sonrası / öncesi (e.g. "20:00 sonrası", "19 sonra", "11 öncesi")
        m_after = re.search(r"\b([01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:ten|tan|den|dan)?\s*sonra", norm)
        if m_after:
            thresh = int(m_after.group(1))
            if hour >= thresh:
                return str(r["text"])
        m_before = re.search(r"\b([01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:ten|tan|den|dan)?\s*once", norm)
        if m_before:
            thresh = int(m_before.group(1))
            if hour < thresh:
                return str(r["text"])

        # 2) Named Turkish day windows
        if "sabah" in norm and 6 <= hour < 12:
            return str(r["text"])
        if ("ogle" in norm or "oglen" in norm) and 12 <= hour < 17:
            return str(r["text"])
        if "aksam" in norm and 17 <= hour < 22:
            return str(r["text"])
        if "gece" in norm and (hour >= 22 or hour < 6):
            return str(r["text"])
    return None


def dispatch_api(method: str, path: str, qs: dict[str, list[str]], body: dict[str, Any], db_path: str | Path | None = None) -> tuple[int, Any]:
    # --- Health & System ---
    if method == "GET" and path == "/api/health":
        return 200, {
            "status": "ok",
            "app": "MİRA",
            "version": APP_VERSION,
            "auth_required": True,
            "sync_supported": True,
            "gemini_configured": gemini.enabled,
            "shortcut_exists": desktop_shortcut_exists(),
        }

    if method == "POST" and path == "/api/system/create-shortcut":
        ok, msg = create_desktop_shortcut()
        return (200 if ok else 400), {"created": ok, "message": msg}

    with db_session(db_path) as conn:
        # --- Pet Companion (506 Cat/Dog Breeds + Piece-by-Piece RPG Gear) ---
        if method == "GET" and path == "/api/pet":
            row = conn.execute("SELECT state_json, updated_at FROM pet_companion WHERE id=1").fetchone()
            if not row:
                return 200, {}
            try:
                data = json.loads(row["state_json"] or "{}")
                if isinstance(data, dict):
                    data.setdefault("updated_at", row["updated_at"])
                    return 200, data
            except Exception:
                pass
            return 200, {}

        if method == "PUT" and path == "/api/pet":
            if not isinstance(body, dict):
                raise ApiError(422, "Geçersiz yoldaş verisi.")
            now_p = str(body.get("updated_at") or utc_iso())[:40]
            clean_json = json.dumps(body, ensure_ascii=False)[:120000]
            conn.execute(
                """INSERT INTO pet_companion (id, state_json, updated_at) VALUES (1, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at""",
                (clean_json, now_p),
            )
            return 200, body

        # --- Profile ---
        if method == "GET" and path == "/api/profile":
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PUT" and path == "/api/profile":
            _get_or_create_profile(conn)
            name = _req_non_blank(body.get("display_name", "Kullanıcı"), "İsim", 80)
            main_diffs = _validate_difficulties(body.get("main_difficulties"), ["starting"])
            active_diffs = _validate_difficulties(body.get("active_difficulties"), [])
            style = str(body.get("support_style", "gentle"))
            if style not in VALID_STYLES:
                raise ApiError(422, "Geçersiz iletişim stili.")
            focus_min = _opt_int(body.get("preferred_focus_minutes"), 15, 5, 60, "Odak süresi")
            start_hr = _opt_int(body.get("preferred_start_hour"), 9, 0, 23, "Başlangıç saati")
            drift_min = _opt_int(body.get("drift_nudge_minutes"), 10, 0, 45, "Kopma dürtmesi")
            leave_sec = _opt_int(body.get("focus_leave_nudge_sec"), 45, 0, 300, "Odak kayması süresi")
            cur_p = _get_or_create_profile(conn)
            theme = str(body.get("theme_mode") or cur_p["theme_mode"] or "light")
            if theme not in VALID_THEMES:
                theme = "light"
            dw_en = (1 if bool(body["digital_wellbeing_enabled"]) else 0) if "digital_wellbeing_enabled" in body else int(cur_p["digital_wellbeing_enabled"] if cur_p["digital_wellbeing_enabled"] is not None else 1)
            ws_en = (1 if bool(body["watch_sync_enabled"]) else 0) if "watch_sync_enabled" in body else int(cur_p["watch_sync_enabled"] if cur_p["watch_sync_enabled"] is not None else 1)
            conn.execute(
                """UPDATE user_profile SET
                   display_name=?, main_difficulties=?, active_difficulties=?, support_style=?,
                   preferred_focus_minutes=?, preferred_start_hour=?, reminder_enabled=?,
                   ai_support_enabled=?, low_battery_mode=?, drift_nudge_minutes=?,
                   focus_leave_nudge_sec=?, theme_mode=?, digital_wellbeing_enabled=?,
                   watch_sync_enabled=?, onboarding_completed=?, updated_at=? WHERE id=1""",
                (
                    name,
                    json.dumps(main_diffs, ensure_ascii=False),
                    json.dumps(active_diffs, ensure_ascii=False),
                    style,
                    focus_min,
                    start_hr,
                    1 if body.get("reminder_enabled") else 0,
                    1 if body.get("ai_support_enabled") else 0,
                    1 if body.get("low_battery_mode") else 0,
                    drift_min,
                    leave_sec,
                    theme,
                    dw_en,
                    ws_en,
                    1 if body.get("onboarding_completed") else 0,
                    utc_iso(),
                ),
            )
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PATCH" and path == "/api/profile/theme":
            _get_or_create_profile(conn)
            theme = str(body.get("theme_mode", "light"))
            if theme not in VALID_THEMES:
                raise ApiError(422, "Tema 'light' veya 'dark' olmalı.")
            conn.execute("UPDATE user_profile SET theme_mode=?, updated_at=? WHERE id=1", (theme, utc_iso()))
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PATCH" and path == "/api/profile/integrations":
            cur_p = _get_or_create_profile(conn)
            dw_en = (1 if bool(body["digital_wellbeing_enabled"]) else 0) if "digital_wellbeing_enabled" in body else int(cur_p["digital_wellbeing_enabled"])
            ws_en = (1 if bool(body["watch_sync_enabled"]) else 0) if "watch_sync_enabled" in body else int(cur_p["watch_sync_enabled"])
            leave_sec = _opt_int(body.get("focus_leave_nudge_sec"), int(cur_p["focus_leave_nudge_sec"] if cur_p["focus_leave_nudge_sec"] is not None else 45), 0, 300, "Odak kayması süresi")
            conn.execute(
                "UPDATE user_profile SET digital_wellbeing_enabled=?, watch_sync_enabled=?, focus_leave_nudge_sec=?, updated_at=? WHERE id=1",
                (dw_en, ws_en, leave_sec, utc_iso()),
            )
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PATCH" and path == "/api/profile/active-difficulties":
            _get_or_create_profile(conn)
            active_diffs = _validate_difficulties(body.get("active_difficulties"), [])
            conn.execute(
                "UPDATE user_profile SET active_difficulties=?, updated_at=? WHERE id=1",
                (json.dumps(active_diffs, ensure_ascii=False), utc_iso()),
            )
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PATCH" and path == "/api/profile/low-battery":
            _get_or_create_profile(conn)
            enabled = 1 if bool(body.get("enabled")) else 0
            conn.execute("UPDATE user_profile SET low_battery_mode=?, updated_at=? WHERE id=1", (enabled, utc_iso()))
            return 200, _profile_to_dict(_get_or_create_profile(conn))

        if method == "PATCH" and path == "/api/profile/adapt":
            """1-tap apply for self-tuning habit recommendations."""
            _get_or_create_profile(conn)
            action = str(body.get("action_type", ""))
            val = body.get("value")
            if action == "set_focus_minutes":
                mins = _opt_int(val, 15, 5, 60, "Odak süresi")
                conn.execute("UPDATE user_profile SET preferred_focus_minutes=?, updated_at=? WHERE id=1", (mins, utc_iso()))
                msg = f"Varsayılan odak bloğun {mins} dakika olarak güncellendi."
            elif action == "set_drift_nudge":
                mins = _opt_int(val, 10, 0, 45, "Kopma dürtmesi")
                conn.execute("UPDATE user_profile SET drift_nudge_minutes=?, updated_at=? WHERE id=1", (mins, utc_iso()))
                msg = f"Kopma dürtmesi {mins} dakika olarak ayarlandı."
            elif action == "enable_low_battery":
                conn.execute("UPDATE user_profile SET low_battery_mode=?, updated_at=? WHERE id=1", (1 if bool(val) else 0, utc_iso()))
                msg = "Düşük Pil Modu açıldı." if bool(val) else "Normal moda geçildi."
            elif action == "set_start_hour":
                hr = _opt_int(val, 9, 0, 23, "Başlangıç saati")
                conn.execute("UPDATE user_profile SET preferred_start_hour=?, updated_at=? WHERE id=1", (hr, utc_iso()))
                msg = f"Gelecek günlerin plan başlangıcı {hr:02d}:00 olarak güncellendi."
            else:
                raise ApiError(422, "Bilinmeyen uyarlama işlemi.")
            return 200, {"profile": _profile_to_dict(_get_or_create_profile(conn)), "message": msg}

        # --- Personal Rules ('Beni Tanı') ---
        if method == "GET" and path == "/api/rules":
            rows = conn.execute("SELECT * FROM user_rules ORDER BY created_at DESC").fetchall()
            return 200, [_rule_to_dict(r) for r in rows]

        if method == "POST" and path == "/api/rules":
            rtype = str(body.get("rule_type", "prefer"))
            if rtype not in VALID_RULE_TYPES:
                raise ApiError(422, "Geçersiz kural türü.")
            txt = _req_non_blank(body.get("text"), "Kural metni", 280)
            rid = str(uuid4())
            now = utc_iso()
            enabled = 1 if body.get("enabled", True) else 0
            conn.execute(
                "INSERT INTO user_rules (id, rule_type, text, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (rid, rtype, txt, enabled, now, now),
            )
            row = conn.execute("SELECT * FROM user_rules WHERE id=?", (rid,)).fetchone()
            return 201, _rule_to_dict(row)

        m_rule = re.fullmatch(r"/api/rules/([^/]+)", path)
        if m_rule:
            rid = m_rule.group(1)
            row = conn.execute("SELECT * FROM user_rules WHERE id=?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Kural bulunamadı.")
            if method == "PATCH":
                rtype = row["rule_type"]
                txt = row["text"]
                enabled = row["enabled"]
                if "rule_type" in body and body["rule_type"] is not None:
                    if str(body["rule_type"]) not in VALID_RULE_TYPES:
                        raise ApiError(422, "Geçersiz kural türü.")
                    rtype = str(body["rule_type"])
                if "text" in body and body["text"] is not None:
                    txt = _req_non_blank(body["text"], "Kural metni", 280)
                if "enabled" in body and body["enabled"] is not None:
                    enabled = 1 if bool(body["enabled"]) else 0
                conn.execute("UPDATE user_rules SET rule_type=?, text=?, enabled=?, updated_at=? WHERE id=?", (rtype, txt, enabled, utc_iso(), rid))
                return 200, _rule_to_dict(conn.execute("SELECT * FROM user_rules WHERE id=?", (rid,)).fetchone())
            if method == "DELETE":
                conn.execute("DELETE FROM user_rules WHERE id=?", (rid,))
                record_tombstone(conn, "rules", rid)
                return 200, {"deleted": True}

        # --- Dashboard & Widget ---
        if method == "GET" and path == "/api/dashboard":
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            profile = _get_or_create_profile(conn)
            now_utc = datetime.now(timezone.utc)
            now_local = now_utc - timedelta(minutes=tz)
            today_iso = now_local.date().isoformat()
            stale_cutoff = now_utc - timedelta(days=3)

            active_tasks = conn.execute(
                """SELECT * FROM tasks WHERE status IN ('inbox','planned','in_progress')
                   ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC LIMIT 100"""
            ).fetchall()
            waiting_count = conn.execute("SELECT COUNT(*) AS c FROM tasks WHERE status='waiting_room'").fetchone()["c"]
            overdue_count = sum(1 for t in active_tasks if _is_overdue_or_stale(t, today_iso, stale_cutoff))

            local_midnight = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
            utc_midnight = local_midnight + timedelta(minutes=tz)
            all_care = conn.execute("SELECT * FROM care_checkins ORDER BY created_at DESC LIMIT 40").fetchall()
            today_care = [c for c in all_care if (parse_dt(c["created_at"]) or now_utc) >= utc_midnight]
            today_water = any(c["drank_water"] == 1 for c in today_care)
            today_food = any(c["ate_recently"] == 1 for c in today_care)
            latest_sleep = next((int(c["sleep_hours"]) for c in today_care if c["sleep_hours"] is not None), None)

            week_start = (now_local - timedelta(days=now_local.weekday())).date()
            since_week = now_utc - timedelta(days=8)
            active_days: set[str] = set()
            for s in conn.execute("SELECT started_at FROM focus_sessions").fetchall():
                dt = parse_dt(s["started_at"])
                if dt and dt >= since_week:
                    active_days.add((dt - timedelta(minutes=tz)).date().isoformat())
            for t in conn.execute("SELECT completed_at FROM tasks WHERE completed_at IS NOT NULL").fetchall():
                dt = parse_dt(t["completed_at"])
                if dt and dt >= since_week:
                    active_days.add((dt - timedelta(minutes=tz)).date().isoformat())

            day_names = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
            week_days = []
            for i in range(7):
                d = week_start + timedelta(days=i)
                iso = d.isoformat()
                week_days.append({
                    "date": iso, "label": day_names[i], "day_num": d.day,
                    "is_today": d == now_local.date(), "has_activity": iso in active_days,
                })

            habit_profile = build_habit_profile(conn, tz_offset_minutes=tz)
            routines = [_routine_to_dict(r) for r in conn.execute("SELECT * FROM routines WHERE enabled=1").fetchall()]
            meds = [_med_to_dict(m) for m in conn.execute("SELECT * FROM medication_reminders WHERE enabled=1").fetchall()]

            watch_summary = build_health_watch_summary(conn, tz_offset_minutes=tz) if profile["watch_sync_enabled"] else None
            dw_summary = build_digital_wellbeing_summary(conn, tz_offset_minutes=tz) if profile["digital_wellbeing_enabled"] else None
            return 200, {
                "profile": _profile_to_dict(profile),
                "top_tasks": [_task_to_dict(t) for t in active_tasks[:4]],
                "active_task_count": len(active_tasks),
                "waiting_room_count": int(waiting_count),
                "overdue_or_stale_count": overdue_count,
                "today_care": {"water": today_water, "food": today_food, "sleep_hours": latest_sleep},
                "week_days": week_days,
                "routines": routines,
                "medications": meds,
                "watch_readiness": watch_summary["readiness"] if watch_summary else None,
                "watch_today": watch_summary["today"] if watch_summary else None,
                "wellbeing_today_minutes": dw_summary["total_today_minutes"] if dw_summary else None,
                "habit_summary": habit_profile["summary_bullets"][0] if habit_profile["summary_bullets"] else "",
                "adaptive_suggestions": habit_profile["adaptive_suggestions"],
            }

        if method == "GET" and path == "/api/android/bootstrap":
            """Single fast payload for MİRA Android native services (FocusGuard, AlarmManager, Widget)."""
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            profile = _get_or_create_profile(conn)
            dw = build_digital_wellbeing_summary(conn, tz_offset_minutes=tz)
            routines = [_routine_to_dict(r) for r in conn.execute("SELECT * FROM routines WHERE enabled=1").fetchall()]
            meds = [_med_to_dict(m) for m in conn.execute("SELECT * FROM medication_reminders WHERE enabled=1").fetchall()]
            top_row = conn.execute(
                """SELECT * FROM tasks WHERE status IN ('inbox','planned','in_progress')
                   ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC LIMIT 1"""
            ).fetchone()
            return 200, {
                "version": APP_VERSION,
                "profile": _profile_to_dict(profile),
                "limits": dw["limits"],
                "routines": routines,
                "medications": meds,
                "next_task": _task_to_dict(top_row) if top_row else None,
            }

        if method == "GET" and path == "/api/widget":
            profile = _get_or_create_profile(conn)
            low_bat = bool(profile["low_battery_mode"])
            tasks = conn.execute(
                """SELECT * FROM tasks WHERE status IN ('inbox','planned','in_progress')
                   ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC LIMIT 30"""
            ).fetchall()
            if low_bat:
                easy = [t for t in tasks if int(t["estimated_minutes"]) <= 15 or t["energy_level"] == "low"]
                chosen = easy[0] if easy else (tasks[0] if tasks else None)
            else:
                chosen = tasks[0] if tasks else None
            next_out = _task_to_dict(chosen) if chosen else None
            active_step = None
            if next_out:
                pending = [s["text"] for s in next_out["substeps"] if not s["done"]]
                active_step = pending[0] if pending else (next_out["next_step"] or next_out["title"])
            return 200, {
                "display_name": profile["display_name"],
                "low_battery_mode": low_bat,
                "preferred_focus_minutes": int(profile["preferred_focus_minutes"]),
                "next_task": next_out,
                "active_micro_step": active_step,
                "active_count": len(tasks),
                "quick_modes": [
                    {"key": "starting", "label": "Başlayamıyorum"},
                    {"key": "overwhelm", "label": "Bunalmışım"},
                    {"key": "crash", "label": "Çöküş"},
                ],
            }

        # --- Tasks ---
        if method == "GET" and path == "/api/tasks":
            status = qs.get("status", [None])[0]
            low_bat = str(qs.get("low_battery", ["false"])[0]).lower() in {"1", "true", "yes"}
            if status:
                rows = conn.execute(
                    "SELECT * FROM tasks WHERE status=? ORDER BY priority DESC, (due_at IS NULL) ASC, due_at ASC, created_at DESC LIMIT 300",
                    (status,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM tasks ORDER BY priority DESC, (due_at IS NULL) ASC, due_at ASC, created_at DESC LIMIT 300"
                ).fetchall()
            if low_bat:
                tz_t = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
                today_str = (datetime.now(timezone.utc) - timedelta(minutes=tz_t)).date().isoformat()
                rows = [
                    r for r in rows
                    if int(r["estimated_minutes"]) <= 15
                    or r["energy_level"] == "low"
                    or (r["due_at"] is not None and str(r["due_at"])[:10] <= today_str)
                ]
            return 200, [_task_to_dict(r) for r in rows]

        if method == "POST" and path == "/api/tasks":
            title = _req_non_blank(body.get("title"), "Görev başlığı", 240)
            notes = str(body.get("notes", ""))[:5000]
            category = str(body.get("category", "personal"))[:48] or "personal"
            status = str(body.get("status", "inbox"))
            if status not in VALID_TASK_STATUS:
                raise ApiError(422, "Geçersiz görev durumu.")
            priority = _opt_int(body.get("priority"), 2, 1, 3, "Öncelik")
            est_min = _opt_int(body.get("estimated_minutes"), 15, 1, 600, "Süre")
            energy = str(body.get("energy_level", "medium"))
            if energy not in VALID_ENERGY:
                energy = "medium"
            due_at = str(body["due_at"]).strip()[:40] if body.get("due_at") and str(body["due_at"]).strip() else None
            scheduled_at = str(body["scheduled_at"]).strip()[:40] if body.get("scheduled_at") and str(body["scheduled_at"]).strip() else None
            substeps = _clean_substeps_input(body.get("substeps", [])) if "substeps" in body else []
            next_step = str(body.get("next_step", ""))[:400]
            if not next_step and substeps:
                next_step = substeps[0]["text"]
            parent_id = body.get("parent_id")
            if parent_id:
                if not conn.execute("SELECT id FROM tasks WHERE id=?", (parent_id,)).fetchone():
                    raise ApiError(404, "Üst görev bulunamadı.")
            tid = str(uuid4())
            now = utc_iso()
            completed_at = now if status == "done" else None
            conn.execute(
                """INSERT INTO tasks
                (id, title, notes, category, status, priority, estimated_minutes, energy_level,
                 due_at, scheduled_at, next_step, substeps_json, parent_id, start_count,
                 postpone_count, created_at, updated_at, completed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)""",
                (
                    tid, title, notes, category, status, priority, est_min, energy,
                    due_at, scheduled_at, next_step, json.dumps(substeps, ensure_ascii=False),
                    parent_id, now, now, completed_at,
                ),
            )
            _record_event(conn, tid, "created")
            if status == "done":
                _record_event(conn, tid, "completed")
            return 201, _task_to_dict(conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone())

        if method == "POST" and path == "/api/tasks/clean-slate":
            scope = str(body.get("scope", "overdue_and_stale"))
            keep_top_n = _opt_int(body.get("keep_top_n"), 1, 0, 3, "keep_top_n")
            tz_cs = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            now_utc = datetime.now(timezone.utc)
            today_iso = (now_utc - timedelta(minutes=tz_cs)).date().isoformat()
            stale_cutoff = now_utc - timedelta(days=3)
            active = conn.execute(
                """SELECT * FROM tasks WHERE status IN ('inbox','planned','in_progress')
                   ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC"""
            ).fetchall()
            if scope == "all_active":
                to_park = active[keep_top_n:]
            else:
                to_park = [t for t in active if _is_overdue_or_stale(t, today_iso, stale_cutoff)]
                if not to_park and len(active) > keep_top_n:
                    to_park = active[keep_top_n:]
            now = utc_iso()
            for t in to_park:
                conn.execute("UPDATE tasks SET status='waiting_room', updated_at=? WHERE id=?", (now, t["id"]))
                _record_event(conn, t["id"], "parked")
            parked = len(to_park)
            msg = (
                "Listen zaten hafif; Bekleme Odasına alınacak birikmiş görev yok."
                if parked == 0
                else f"{parked} görev silinmeden Bekleme Odasına alındı. Bugün temiz bir sayfayla başlayabilirsin."
            )
            return 200, {"parked_count": parked, "message": msg}

        m_task_step = re.fullmatch(r"/api/tasks/([^/]+)/next-step", path)
        if m_task_step and method == "POST":
            tid = m_task_step.group(1)
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
            if not row:
                raise ApiError(404, "Görev bulunamadı.")
            profile = _get_or_create_profile(conn)
            diffs = list(dict.fromkeys(json.loads(profile["active_difficulties"] or "[]") + json.loads(profile["main_difficulties"] or "[]")))
            rules = _get_active_rules(conn)
            step, smaller, enc = suggest_next_step(row["title"], row["notes"] or "", diffs, rules)
            substeps = [{"text": s, "done": False} for s in smaller]
            conn.execute(
                "UPDATE tasks SET next_step=?, substeps_json=?, updated_at=? WHERE id=?",
                (step, json.dumps(substeps, ensure_ascii=False), utc_iso(), tid),
            )
            return 200, {"next_step": step, "smaller_steps": smaller, "substeps": substeps, "encouragement": enc}

        m_task = re.fullmatch(r"/api/tasks/([^/]+)", path)
        if m_task:
            tid = m_task.group(1)
            row = conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()
            if not row:
                raise ApiError(404, "Görev bulunamadı.")
            if method == "PATCH":
                title = _req_non_blank(body["title"], "Görev başlığı", 240) if "title" in body and body["title"] is not None else row["title"]
                notes = str(body["notes"])[:5000] if "notes" in body and body["notes"] is not None else row["notes"]
                category = str(body["category"])[:48] if "category" in body and body["category"] is not None else row["category"]
                status = row["status"]
                if "status" in body and body["status"] is not None:
                    if str(body["status"]) not in VALID_TASK_STATUS:
                        raise ApiError(422, "Geçersiz görev durumu.")
                    status = str(body["status"])
                priority = _opt_int(body.get("priority"), int(row["priority"]), 1, 3, "Öncelik") if "priority" in body else int(row["priority"])
                est_min = _opt_int(body.get("estimated_minutes"), int(row["estimated_minutes"]), 1, 600, "Süre") if "estimated_minutes" in body else int(row["estimated_minutes"])
                energy = row["energy_level"] or "medium"
                if "energy_level" in body and body["energy_level"] is not None and str(body["energy_level"]) in VALID_ENERGY:
                    energy = str(body["energy_level"])
                due_at = (str(body["due_at"]).strip()[:40] or None) if "due_at" in body else row["due_at"]
                scheduled_at = (str(body["scheduled_at"]).strip()[:40] or None) if "scheduled_at" in body else row["scheduled_at"]
                next_step = str(body["next_step"])[:400] if "next_step" in body and body["next_step"] is not None else row["next_step"]
                substeps_json = row["substeps_json"] or "[]"
                if "substeps" in body and body["substeps"] is not None:
                    subs = _clean_substeps_input(body["substeps"])
                    substeps_json = json.dumps(subs, ensure_ascii=False)
                    if "next_step" not in body:
                        next_open = next((s["text"] for s in subs if not s["done"]), None)
                        if next_open:
                            next_step = next_open

                now = utc_iso()
                completed_at = row["completed_at"]
                start_count = int(row["start_count"] or 0)
                postpone_count = int(row["postpone_count"] or 0)

                if status == "done" and row["status"] != "done":
                    completed_at = now
                    _record_event(conn, tid, "completed")
                elif status != "done" and "status" in body:
                    completed_at = None
                if status == "in_progress" and row["status"] != "in_progress":
                    start_count += 1
                    _record_event(conn, tid, "started")
                if "scheduled_at" in body and row["scheduled_at"] is not None and scheduled_at != row["scheduled_at"]:
                    postpone_count += 1
                    _record_event(conn, tid, "postponed")

                conn.execute(
                    """UPDATE tasks SET
                       title=?, notes=?, category=?, status=?, priority=?, estimated_minutes=?,
                       energy_level=?, due_at=?, scheduled_at=?, next_step=?, substeps_json=?,
                       start_count=?, postpone_count=?, updated_at=?, completed_at=?
                       WHERE id=?""",
                    (
                        title, notes, category, status, priority, est_min, energy,
                        due_at, scheduled_at, next_step, substeps_json,
                        start_count, postpone_count, now, completed_at, tid,
                    ),
                )
                return 200, _task_to_dict(conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone())

            if method == "DELETE":
                conn.execute("UPDATE tasks SET parent_id=NULL WHERE parent_id=?", (tid,))
                conn.execute("UPDATE focus_sessions SET task_id=NULL WHERE task_id=?", (tid,))
                conn.execute("UPDATE task_events SET task_id=NULL WHERE task_id=?", (tid,))
                conn.execute("DELETE FROM tasks WHERE id=?", (tid,))
                record_tombstone(conn, "tasks", tid)
                return 200, {"deleted": True}

        # --- Capture (Text & Voice Brain Dump) ---
        if method == "POST" and path == "/api/capture":
            txt = _req_non_blank(body.get("text"), "Metin", 8000)
            if contains_urgent_self_harm_signal(txt):
                return 200, {"items": [], "saved_tasks": [], "used_ai": False, "safety_alert": True}
            profile = _get_or_create_profile(conn)
            diffs = list(dict.fromkeys(json.loads(profile["active_difficulties"] or "[]") + json.loads(profile["main_difficulties"] or "[]")))
            rules = _get_active_rules(conn)
            items, used_ai = structure_capture(txt, diffs, rules)
            saved_tasks = []
            if bool(body.get("save")):
                now = utc_iso()
                for it in items:
                    tid = str(uuid4())
                    conn.execute(
                        """INSERT INTO tasks
                        (id, title, notes, category, status, priority, estimated_minutes, energy_level,
                         due_at, scheduled_at, next_step, substeps_json, parent_id, start_count,
                         postpone_count, created_at, updated_at, completed_at)
                        VALUES (?, ?, ?, ?, 'inbox', ?, ?, ?, NULL, NULL, ?, ?, NULL, 0, 0, ?, ?, NULL)""",
                        (
                            tid, it["title"], it.get("notes", ""), it.get("category", "personal"),
                            int(it.get("priority", 2)), int(it.get("estimated_minutes", 15)),
                            it.get("energy_level", "medium"), it.get("next_step", ""),
                            json.dumps(it.get("substeps", []), ensure_ascii=False), now, now,
                        ),
                    )
                    _record_event(conn, tid, "created")
                    saved_tasks.append(_task_to_dict(conn.execute("SELECT * FROM tasks WHERE id=?", (tid,)).fetchone()))
            return 200, {"items": items, "saved_tasks": saved_tasks, "used_ai": used_ai, "safety_alert": False}

        # --- Plan Generate (Accurate local clock + past/future calendar + ALL time rules!) ---
        if method == "POST" and path == "/api/plan/generate":
            profile = _get_or_create_profile(conn)
            tz = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            local_now_str = body.get("local_now")
            if local_now_str:
                try:
                    now_local = datetime.fromisoformat(str(local_now_str)).replace(second=0, microsecond=0, tzinfo=None)
                except ValueError:
                    now_local = (datetime.now(timezone.utc) - timedelta(minutes=tz)).replace(second=0, microsecond=0, tzinfo=None)
            else:
                now_local = (datetime.now(timezone.utc) - timedelta(minutes=tz)).replace(second=0, microsecond=0, tzinfo=None)

            today_local = now_local.date()
            raw_date = body.get("date")
            if raw_date and str(raw_date).strip():
                try:
                    chosen_date = date.fromisoformat(str(raw_date).strip())
                except ValueError:
                    raise ApiError(422, "Tarih YYYY-AA-GG biçiminde olmalı.")
            else:
                chosen_date = today_local

            chosen_iso = chosen_date.isoformat()

            # Past day: show REAL completed activity for that day instead of a misleading future plan!
            if chosen_date < today_local:
                all_done = conn.execute("SELECT * FROM tasks WHERE completed_at IS NOT NULL").fetchall()
                day_done = []
                for t in all_done:
                    dt = parse_dt(t["completed_at"])
                    if dt and (dt - timedelta(minutes=tz)).date() == chosen_date:
                        day_done.append(_task_to_dict(t))
                all_focus = conn.execute("SELECT * FROM focus_sessions").fetchall()
                day_focus_min = 0
                day_focus_cnt = 0
                for s in all_focus:
                    dt = parse_dt(s["started_at"])
                    if dt and (dt - timedelta(minutes=tz)).date() == chosen_date:
                        day_focus_cnt += 1
                        day_focus_min += int(s["actual_minutes"] or 0)
                return 200, {
                    "date": chosen_iso,
                    "is_past_day": True,
                    "is_today": False,
                    "past_summary": {
                        "completed_count": len(day_done),
                        "completed_tasks": day_done[:5],
                        "focus_minutes": day_focus_min,
                        "focus_sessions": day_focus_cnt,
                    },
                    "items": [],
                    "low_battery_applied": False,
                    "rule_applied": None,
                    "note": (
                        f"{chosen_iso} günü özeti: {len(day_done)} görev tamamlandı, {day_focus_min} dk odaklanıldı."
                        if (day_done or day_focus_min)
                        else f"{chosen_iso} günü için kaydedilmiş bir aktivite yok."
                    ),
                }

            max_tasks = _opt_int(body.get("max_tasks"), 3, 1, 8, "max_tasks")
            low_bat = bool(body["low_battery"]) if body.get("low_battery") is not None else bool(profile["low_battery_mode"])
            rules = _get_active_rules(conn)

            tasks = conn.execute(
                """SELECT * FROM tasks WHERE status IN ('inbox','planned','in_progress')
                   ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC LIMIT 100"""
            ).fetchall()

            cursor = (
                now_local
                if chosen_date == today_local
                else datetime.combine(chosen_date, datetime.min.time()).replace(hour=int(profile["preferred_start_hour"]))
            )

            # Separate tasks specifically scheduled/due on chosen_date so calendar clicks are genuinely meaningful!
            for_this_day = [
                t for t in tasks
                if (t["scheduled_at"] and str(t["scheduled_at"])[:10] == chosen_iso)
                or (t["due_at"] and str(t["due_at"])[:10] == chosen_iso)
            ]
            other_tasks = [t for t in tasks if t not in for_this_day]

            if chosen_date > today_local:
                # Future day: prioritize explicitly scheduled/due tasks for that day; if none, show at most 2 flexible items clearly labeled
                ordered = for_this_day if for_this_day else other_tasks[:2]
            else:
                ordered = for_this_day + other_tasks

            matched_time_rule = _match_schedule_block_rule(rules, cursor.hour)

            filtered = list(ordered)
            if low_bat:
                easy = [
                    t for t in filtered
                    if int(t["estimated_minutes"]) <= 15
                    or t["energy_level"] == "low"
                    or (t["due_at"] is not None and str(t["due_at"])[:10] <= chosen_iso)
                ]
                if easy:
                    filtered = easy
            elif matched_time_rule:
                light = [t for t in filtered if (t["energy_level"] or "medium") != "high"]
                if light:
                    filtered = light

            selected = filtered[: (min(max_tasks, 2) if low_bat else max_tasks)]
            diffs = set(json.loads(profile["active_difficulties"] or "[]") + json.loads(profile["main_difficulties"] or "[]"))
            habit = build_habit_profile(conn, tz_offset_minutes=tz)
            ideal_block = habit.get("avg_completed_focus_minutes") or int(profile["preferred_focus_minutes"])
            if low_bat:
                ideal_block = min(ideal_block, 10)

            items = []
            for idx, task in enumerate(selected):
                block = max(5, min(int(task["estimated_minutes"]), ideal_block, 45))
                start = cursor
                end = start + timedelta(minutes=block)
                if task["scheduled_at"] and str(task["scheduled_at"])[:10] == chosen_iso:
                    rationale = "Bu gün için planladığın görev."
                elif task["due_at"] and str(task["due_at"])[:10] == chosen_iso:
                    rationale = "Son tarihi bu gün olduğu için öne alındı."
                elif low_bat:
                    rationale = "Düşük Pil Modu aktif: düşük eforlu kısa bir blok önerildi."
                elif matched_time_rule:
                    rationale = f"Kılavuz kuralın gereği hafif iş öne alındı ({matched_time_rule[:40]})."
                elif "starting" in diffs and idx == 0:
                    rationale = "Başlamayı kolaylaştırmak için ilk blok kısa tutuldu."
                elif task["due_at"]:
                    rationale = f"Son tarihi yaklaştığı için öne alındı ({str(task['due_at'])[:10]})."
                else:
                    rationale = "Kısa ve yönetilebilir bir çalışma bloğu."
                items.append({
                    "task": _task_to_dict(task),
                    "suggested_start": start.strftime("%H:%M"),
                    "suggested_end": end.strftime("%H:%M"),
                    "rationale": rationale,
                })
                cursor = end + timedelta(minutes=10 if idx == 0 else 15)

            if chosen_date > today_local and not for_this_day:
                note = f"{chosen_iso} için özel tarihli görev yok; istersen bu açık işlerden birini o güne planlayabilirsin."
            elif low_bat:
                note = "Düşük Pil Modu açık: ağır işler gizlendi, sadece 5–10 dakikalık nazik adımlar gösteriliyor."
            elif matched_time_rule:
                note = f"Kılavuz kuralın uygulandı: '{matched_time_rule}'."
            else:
                note = "Bu bir öneri planıdır; görevlerini değiştirmez. Günün gidişatına göre esnetebilirsin."

            return 200, {
                "date": chosen_iso,
                "is_past_day": False,
                "is_today": chosen_date == today_local,
                "past_summary": None,
                "items": items,
                "low_battery_applied": low_bat,
                "rule_applied": matched_time_rule,
                "note": note,
            }

        # --- Focus Sessions ---
        if method == "POST" and path == "/api/focus":
            task_id = body.get("task_id")
            planned = _opt_int(body.get("planned_minutes"), 15, 1, 180, "Planlanan süre")
            if task_id:
                trow = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
                if not trow:
                    raise ApiError(404, "Görev bulunamadı.")
                if trow["status"] != "in_progress":
                    conn.execute(
                        "UPDATE tasks SET status='in_progress', start_count=start_count+1, updated_at=? WHERE id=?",
                        (utc_iso(), task_id),
                    )
                    _record_event(conn, task_id, "started")
            sid = str(uuid4())
            now = utc_iso()
            conn.execute(
                "INSERT INTO focus_sessions (id, task_id, planned_minutes, started_at, outcome, barrier, drift_count, note) VALUES (?, ?, ?, ?, 'in_progress', '', 0, '')",
                (sid, task_id, planned, now),
            )
            return 201, _focus_to_dict(conn.execute("SELECT * FROM focus_sessions WHERE id=?", (sid,)).fetchone())

        m_focus_fin = re.fullmatch(r"/api/focus/([^/]+)/finish", path)
        if m_focus_fin and method == "PATCH":
            sid = m_focus_fin.group(1)
            row = conn.execute("SELECT * FROM focus_sessions WHERE id=?", (sid,)).fetchone()
            if not row:
                raise ApiError(404, "Odak oturumu bulunamadı.")
            if row["ended_at"]:
                raise ApiError(409, "Bu oturum zaten tamamlanmış.")
            actual = _opt_int(body.get("actual_minutes"), 1, 0, 600, "Gerçekleşen süre")
            outcome = str(body.get("outcome", "completed"))
            if outcome not in VALID_OUTCOMES:
                raise ApiError(422, "Geçersiz oturum sonucu.")
            barrier = str(body.get("barrier", "")).strip()[:80]
            drift_count = _opt_int(body.get("drift_count"), 0, 0, 100, "drift_count")
            note = str(body.get("note", "")).strip()[:1000]
            conn.execute(
                "UPDATE focus_sessions SET actual_minutes=?, outcome=?, barrier=?, drift_count=?, note=?, ended_at=? WHERE id=?",
                (actual, outcome, barrier, drift_count, note, utc_iso(), sid),
            )
            return 200, _focus_to_dict(conn.execute("SELECT * FROM focus_sessions WHERE id=?", (sid,)).fetchone())

        if method == "GET" and path == "/api/focus":
            rows = conn.execute("SELECT * FROM focus_sessions ORDER BY started_at DESC LIMIT 50").fetchall()
            return 200, [_focus_to_dict(r) for r in rows]

        # --- Check-ins (1-5 Energy & Mood) & Care Check-ins ---
        if method == "POST" and path == "/api/checkins":
            energy = _opt_int(body.get("energy"), 3, 1, 5, "Enerji")
            mood = _opt_int(body.get("mood"), 3, 1, 5, "Ruh hâli")
            diff = str(body.get("difficulty", ""))[:80]
            note = str(body.get("note", ""))[:2000]
            cid = str(uuid4())
            conn.execute(
                "INSERT INTO checkins (id, energy, mood, difficulty, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (cid, energy, mood, diff, note, utc_iso()),
            )
            return 201, _checkin_to_dict(conn.execute("SELECT * FROM checkins WHERE id=?", (cid,)).fetchone())

        if method == "GET" and path == "/api/checkins":
            rows = conn.execute("SELECT * FROM checkins ORDER BY created_at DESC LIMIT 30").fetchall()
            return 200, [_checkin_to_dict(r) for r in rows]

        if method == "POST" and path == "/api/care-checkins":
            mood_state = str(body.get("mood_state", "steady"))
            if mood_state not in VALID_MOODS:
                mood_state = "steady"
            ate = None if body.get("ate_recently") is None else (1 if bool(body["ate_recently"]) else 0)
            water = None if body.get("drank_water") is None else (1 if bool(body["drank_water"]) else 0)
            sleep = None if body.get("sleep_hours") is None or body.get("sleep_hours") == "" else _opt_int(body.get("sleep_hours"), 7, 0, 24, "Uyku saati")
            eff = str(body.get("effect_change", "none"))
            if eff not in VALID_EFFECT_CHANGES:
                eff = "none"
            note = str(body.get("note", ""))[:2000]
            cid = str(uuid4())
            now = utc_iso()
            conn.execute(
                """INSERT INTO care_checkins (id, mood_state, ate_recently, drank_water, sleep_hours, effect_change, note, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (cid, mood_state, ate, water, sleep, eff, note, now),
            )
            # If user also tapped optional 1-5 energy/mood scores in Care sheet, save CheckIn together!
            if body.get("energy_score") is not None or body.get("mood_score") is not None:
                e_sc = _opt_int(body.get("energy_score"), 3, 1, 5, "Enerji")
                m_sc = _opt_int(body.get("mood_score"), 3, 1, 5, "Ruh hâli")
                conn.execute(
                    "INSERT INTO checkins (id, energy, mood, difficulty, note, created_at) VALUES (?, ?, ?, '', ?, ?)",
                    (str(uuid4()), e_sc, m_sc, note, now),
                )
            return 201, _care_to_dict(conn.execute("SELECT * FROM care_checkins WHERE id=?", (cid,)).fetchone())

        if method == "GET" and path == "/api/care-checkins":
            rows = conn.execute("SELECT * FROM care_checkins ORDER BY created_at DESC LIMIT 40").fetchall()
            return 200, [_care_to_dict(r) for r in rows]

        # --- Support Engine ---
        if method == "POST" and path == "/api/support":
            situation = str(body.get("situation", ""))[:4000]
            if contains_urgent_self_harm_signal(situation):
                return 200, {
                    "response_id": None,
                    "mode": "urgent",
                    "reflection": "Şu anda güvenliğin, görevlerden ve bu uygulamadaki her adımdan önce geliyor.",
                    "one_step": "Kendine zarar verme ihtimalin varsa yalnız kalmamaya çalış; güvendiğin birinin yanına git, kendine zarar verebileceğin şeylerden uzaklaş ve Türkiye'de 112'yi ara ya da en yakın acil servise başvur.",
                    "optional_followup": "Güvendiğin birine şu mesajı gönderebilirsin: 'Şu an yalnız kalmamam gerekiyor. Yanıma gelebilir misin?'",
                    "personalized_note": "Bu durumda otomatik öneri üretmiyoruz; önce gerçek bir kişiden ve acil hizmetlerden destek almak önemli.",
                    "safety_note": "MİRA acil müdahale hizmeti değildir. Acil tehlikede 112.",
                    "used_ai": False,
                    "urgent": True,
                }
            profile = _get_or_create_profile(conn)
            base_diffs = json.loads(profile["main_difficulties"] or "[]")
            if body.get("active_difficulties") is not None:
                active_diffs = _validate_difficulties(body["active_difficulties"], [])
                conn.execute(
                    "UPDATE user_profile SET active_difficulties=?, updated_at=? WHERE id=1",
                    (json.dumps(active_diffs, ensure_ascii=False), utc_iso()),
                )
            else:
                active_diffs = json.loads(profile["active_difficulties"] or "[]")

            normalized_mode = normalize_mode(str(body.get("selected_difficulty", "other")))
            recent_rows = conn.execute(
                "SELECT * FROM support_logs WHERE selected_difficulty=? ORDER BY created_at DESC LIMIT 24",
                (normalized_mode,),
            ).fetchall()
            recent_responses = [
                {
                    "mode": r["selected_difficulty"],
                    "reflection": r["reflection"],
                    "one_step": r["one_step"],
                    "optional_followup": r["optional_followup"],
                    "personalized_note": r["personalized_note"],
                    "helpful": None if r["helpful"] is None else bool(r["helpful"]),
                    "approach_key": r["approach_key"],
                }
                for r in recent_rows
            ]

            since_care = datetime.now(timezone.utc) - timedelta(hours=12)
            all_care = conn.execute("SELECT * FROM care_checkins ORDER BY created_at DESC LIMIT 10").fetchall()
            recent_care = [c for c in all_care if (parse_dt(c["created_at"]) or datetime.min.replace(tzinfo=timezone.utc)) >= since_care]
            care_context = None
            if recent_care:
                ate = next((bool(c["ate_recently"]) for c in recent_care if c["ate_recently"] is not None), None)
                water = next((bool(c["drank_water"]) for c in recent_care if c["drank_water"] is not None), None)
                sleep = next((int(c["sleep_hours"]) for c in recent_care if c["sleep_hours"] is not None), None)
                if ate is not None or water is not None or sleep is not None:
                    care_context = {"ate_recently": ate, "drank_water": water, "sleep_hours": sleep}
            # If user enabled watch sync & has today's sleep logged on watch, gently feed it if manual sleep is absent
            if profile["watch_sync_enabled"] and (not care_context or care_context.get("sleep_hours") is None):
                tz_tmp = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
                today_w = (datetime.now(timezone.utc) - timedelta(minutes=tz_tmp)).date().isoformat()
                wrow = conn.execute("SELECT sleep_hours FROM health_metrics WHERE metric_date=?", (today_w,)).fetchone()
                if wrow and wrow["sleep_hours"] is not None:
                    care_context = care_context or {"ate_recently": None, "drank_water": None, "sleep_hours": None}
                    care_context["sleep_hours"] = int(round(float(wrow["sleep_hours"])))

            tz_sup = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            habit_profile = build_habit_profile(conn, tz_offset_minutes=tz_sup)
            rules = _get_active_rules(conn)
            allow_ai = bool(body["use_ai"]) if body.get("use_ai") is not None else bool(profile["ai_support_enabled"])

            reflection, step, followup, personal_note, approach_key, used_ai, task_breakdown = support_response(
                situation=situation,
                selected_difficulty=normalized_mode,
                support_style=profile["support_style"],
                display_name=profile["display_name"],
                profile_difficulties=base_diffs,
                active_difficulties=active_diffs,
                recent_responses=recent_responses,
                care_context=care_context,
                habit_profile=habit_profile,
                user_rules=rules,
                use_ai=allow_ai,
            )
            rid = str(uuid4())
            conn.execute(
                """INSERT INTO support_logs
                (id, selected_difficulty, support_style, approach_key, used_ai, reflection, one_step, optional_followup, personalized_note, helpful, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)""",
                (rid, normalized_mode, profile["support_style"], approach_key, 1 if used_ai else 0, reflection, step, followup, personal_note, utc_iso()),
            )
            return 200, {
                "response_id": rid,
                "mode": normalized_mode,
                "reflection": reflection,
                "one_step": step,
                "optional_followup": followup,
                "personalized_note": personal_note,
                "safety_note": "Kendini güvende hissetmiyorsan güvendiğin birine veya profesyonel desteğe ulaş; acil tehlikede 112.",
                "task_breakdown": task_breakdown,
                "used_ai": used_ai,
                "urgent": False,
            }

        m_sup_fb = re.fullmatch(r"/api/support/([^/]+)/feedback", path)
        if m_sup_fb and method == "PATCH":
            rid = m_sup_fb.group(1)
            row = conn.execute("SELECT id FROM support_logs WHERE id=?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Destek yanıtı bulunamadı.")
            helpful = bool(body.get("helpful"))
            conn.execute("UPDATE support_logs SET helpful=? WHERE id=?", (1 if helpful else 0, rid))
            return 200, {"saved": True, "helpful": helpful}

        # --- Routines ---
        if method == "GET" and path == "/api/routines":
            rows = conn.execute("SELECT * FROM routines ORDER BY title ASC").fetchall()
            return 200, [_routine_to_dict(r) for r in rows]

        if method == "POST" and path == "/api/routines":
            title = _req_non_blank(body.get("title"), "Rutin başlığı", 160)
            details = str(body.get("details", ""))[:1000]
            cat = str(body.get("category", "personal"))
            if cat not in VALID_ROUTINE_CATS:
                cat = "personal"
            times = _validate_times(body.get("times", ["09:00"]))
            weekdays = _validate_weekdays(body.get("weekdays", [0, 1, 2, 3, 4, 5, 6]))
            enabled = 1 if body.get("enabled", True) else 0
            rid = str(uuid4())
            now_r = utc_iso()
            conn.execute(
                "INSERT INTO routines (id, title, details, category, times_json, weekdays_json, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rid, title, details, cat, json.dumps(times), json.dumps(weekdays), enabled, now_r, now_r),
            )
            return 201, _routine_to_dict(conn.execute("SELECT * FROM routines WHERE id=?", (rid,)).fetchone())

        m_rout = re.fullmatch(r"/api/routines/([^/]+)", path)
        if m_rout:
            rid = m_rout.group(1)
            row = conn.execute("SELECT * FROM routines WHERE id=?", (rid,)).fetchone()
            if not row:
                raise ApiError(404, "Hatırlatıcı bulunamadı.")
            if method == "PATCH":
                title = _req_non_blank(body["title"], "Rutin başlığı", 160) if body.get("title") is not None else row["title"]
                details = str(body["details"])[:1000] if body.get("details") is not None else row["details"]
                cat = str(body["category"]) if body.get("category") in VALID_ROUTINE_CATS else row["category"]
                times_j = json.dumps(_validate_times(body["times"])) if body.get("times") is not None else row["times_json"]
                days_j = json.dumps(_validate_weekdays(body["weekdays"])) if body.get("weekdays") is not None else row["weekdays_json"]
                enabled = (1 if bool(body["enabled"]) else 0) if body.get("enabled") is not None else row["enabled"]
                conn.execute(
                    "UPDATE routines SET title=?, details=?, category=?, times_json=?, weekdays_json=?, enabled=?, updated_at=? WHERE id=?",
                    (title, details, cat, times_j, days_j, enabled, utc_iso(), rid),
                )
                return 200, _routine_to_dict(conn.execute("SELECT * FROM routines WHERE id=?", (rid,)).fetchone())
            if method == "DELETE":
                conn.execute("DELETE FROM routines WHERE id=?", (rid,))
                record_tombstone(conn, "routines", rid)
                return 200, {"deleted": True}

        # --- Medications & 7-Day Adherence Summary ---
        if method == "GET" and path == "/api/medications":
            rows = conn.execute("SELECT * FROM medication_reminders ORDER BY name ASC").fetchall()
            return 200, [_med_to_dict(r) for r in rows]

        if method == "GET" and path == "/api/medications/logs":
            rows = conn.execute("SELECT * FROM medication_logs ORDER BY logged_at DESC LIMIT 100").fetchall()
            return 200, [_med_log_to_dict(r) for r in rows]

        if method == "GET" and path == "/api/medications/summary":
            since_7 = datetime.now(timezone.utc) - timedelta(days=7)
            meds = {m["id"]: m["name"] for m in conn.execute("SELECT id, name FROM medication_reminders").fetchall()}
            logs = conn.execute("SELECT * FROM medication_logs ORDER BY logged_at DESC LIMIT 120").fetchall()
            recent_logs = []
            taken_7d = skipped_7d = 0
            per_med: dict[str, int] = {}
            for row in logs:
                dt = parse_dt(row["logged_at"])
                in_7d = bool(dt and dt >= since_7)
                if in_7d:
                    if row["action"] == "taken":
                        taken_7d += 1
                        per_med[row["medication_id"]] = per_med.get(row["medication_id"], 0) + 1
                    elif row["action"] == "skipped":
                        skipped_7d += 1
                if len(recent_logs) < 12:
                    recent_logs.append({
                        **_med_log_to_dict(row),
                        "medication_name": meds.get(row["medication_id"], "İlaç"),
                    })
            return 200, {
                "taken_last_7_days": taken_7d,
                "skipped_last_7_days": skipped_7d,
                "per_medication_taken_7d": per_med,
                "recent_logs": recent_logs,
            }

        if method == "POST" and path == "/api/medications":
            name = _req_non_blank(body.get("name"), "İlaç adı", 160)
            instr = str(body.get("prescribed_instructions", ""))[:1000]
            times = _validate_times(body.get("times", ["09:00"]))
            weekdays = _validate_weekdays(body.get("weekdays", [0, 1, 2, 3, 4, 5, 6]))
            trans = 1 if body.get("transition_enabled", True) else 0
            enabled = 1 if body.get("enabled", True) else 0
            mid = str(uuid4())
            conn.execute(
                """INSERT INTO medication_reminders
                (id, name, prescribed_instructions, times_json, weekdays_json, transition_enabled, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (mid, name, instr, json.dumps(times), json.dumps(weekdays), trans, enabled, utc_iso(), utc_iso()),
            )
            return 201, _med_to_dict(conn.execute("SELECT * FROM medication_reminders WHERE id=?", (mid,)).fetchone())

        m_med_log = re.fullmatch(r"/api/medications/([^/]+)/log", path)
        if m_med_log and method == "POST":
            mid = m_med_log.group(1)
            if not conn.execute("SELECT id FROM medication_reminders WHERE id=?", (mid,)).fetchone():
                raise ApiError(404, "İlaç hatırlatıcısı bulunamadı.")
            stime = str(body.get("scheduled_time", "")).strip()
            if not HHMM_RE.match(stime):
                raise ApiError(422, "Saat SS:DD biçiminde olmalı.")
            action = str(body.get("action", "taken"))
            if action not in VALID_MED_ACTIONS:
                raise ApiError(422, "Geçersiz işlem.")
            lid = str(uuid4())
            conn.execute(
                "INSERT INTO medication_logs (id, medication_id, scheduled_time, action, logged_at) VALUES (?, ?, ?, ?, ?)",
                (lid, mid, stime, action, utc_iso()),
            )
            return 201, _med_log_to_dict(conn.execute("SELECT * FROM medication_logs WHERE id=?", (lid,)).fetchone())

        m_med = re.fullmatch(r"/api/medications/([^/]+)", path)
        if m_med:
            mid = m_med.group(1)
            row = conn.execute("SELECT * FROM medication_reminders WHERE id=?", (mid,)).fetchone()
            if not row:
                raise ApiError(404, "İlaç hatırlatıcısı bulunamadı.")
            if method == "PATCH":
                name = _req_non_blank(body["name"], "İlaç adı", 160) if body.get("name") is not None else row["name"]
                instr = str(body["prescribed_instructions"])[:1000] if body.get("prescribed_instructions") is not None else row["prescribed_instructions"]
                times_j = json.dumps(_validate_times(body["times"])) if body.get("times") is not None else row["times_json"]
                days_j = json.dumps(_validate_weekdays(body["weekdays"])) if body.get("weekdays") is not None else row["weekdays_json"]
                trans = (1 if bool(body["transition_enabled"]) else 0) if body.get("transition_enabled") is not None else row["transition_enabled"]
                enabled = (1 if bool(body["enabled"]) else 0) if body.get("enabled") is not None else row["enabled"]
                conn.execute(
                    """UPDATE medication_reminders SET name=?, prescribed_instructions=?, times_json=?, weekdays_json=?, transition_enabled=?, enabled=?, updated_at=? WHERE id=?""",
                    (name, instr, times_j, days_j, trans, enabled, utc_iso(), mid),
                )
                return 200, _med_to_dict(conn.execute("SELECT * FROM medication_reminders WHERE id=?", (mid,)).fetchone())
            if method == "DELETE":
                conn.execute("DELETE FROM medication_logs WHERE medication_id=?", (mid,))
                conn.execute("DELETE FROM medication_reminders WHERE id=?", (mid,))
                record_tombstone(conn, "medications", mid)
                return 200, {"deleted": True}

        # --- Digital Wellbeing (Screen Time & Gentle App Limits) ---
        if method == "GET" and path == "/api/digital-wellbeing":
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            return 200, build_digital_wellbeing_summary(conn, tz_offset_minutes=tz)

        if method == "POST" and path == "/api/digital-wellbeing/usage":
            app_name = _req_non_blank(body.get("app_name"), "Uygulama adı", 80)
            minutes = _opt_int(body.get("minutes"), 15, 0, 1440, "Süre (dk)")
            late_min = _opt_int(body.get("late_night_minutes"), 0, 0, 600, "Gece süresi (dk)")
            cat = str(body.get("category", "social"))
            if cat not in VALID_APP_CATS:
                cat = "other"
            tz_u = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            log_date = str(body.get("log_date") or (datetime.now(timezone.utc) - timedelta(minutes=tz_u)).date().isoformat())[:10]
            source = str(body.get("source", "manual"))[:24]
            now = utc_iso()
            existing = conn.execute(
                "SELECT id FROM app_usage_logs WHERE log_date=? AND LOWER(app_name)=LOWER(?)",
                (log_date, app_name),
            ).fetchone()
            if existing:
                conn.execute(
                    "UPDATE app_usage_logs SET app_name=?, category=?, minutes=?, late_night_minutes=?, source=?, updated_at=? WHERE id=?",
                    (app_name, cat, minutes, late_min, source, now, existing["id"]),
                )
            else:
                conn.execute(
                    """INSERT INTO app_usage_logs (id, log_date, app_name, category, minutes, late_night_minutes, source, updated_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (str(uuid4()), log_date, app_name, cat, minutes, late_min, source, now),
                )
            return 200, build_digital_wellbeing_summary(conn, tz_offset_minutes=tz_u)

        if method == "POST" and path == "/api/digital-wellbeing/sync":
            """Batch sync endpoint for Android UsageStatsManager bridge or JSON import."""
            entries = body.get("entries") or body.get("apps") or []
            if not isinstance(entries, list) or not entries:
                raise ApiError(422, "Aktarılacak uygulama listesi boş.")
            tz_s = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            default_date = (datetime.now(timezone.utc) - timedelta(minutes=tz_s)).date().isoformat()
            now = utc_iso()
            synced = 0
            for item in entries[:100]:
                if not isinstance(item, dict) or not str(item.get("app_name", "")).strip():
                    continue
                aname = str(item["app_name"]).strip()[:80]
                try:
                    mins = max(0, min(1440, int(float(item.get("minutes", 0) or 0))))
                except (TypeError, ValueError):
                    mins = 0
                try:
                    late = max(0, min(600, int(float(item.get("late_night_minutes", 0) or 0))))
                except (TypeError, ValueError):
                    late = 0
                cat = str(item.get("category", "social"))
                if cat not in VALID_APP_CATS:
                    cat = "other"
                ldate = str(item.get("log_date") or default_date)[:10]
                src = str(item.get("source") or body.get("source") or "android_bridge")[:24]
                ex = conn.execute(
                    "SELECT id FROM app_usage_logs WHERE log_date=? AND LOWER(app_name)=LOWER(?)",
                    (ldate, aname),
                ).fetchone()
                if ex:
                    conn.execute(
                        "UPDATE app_usage_logs SET app_name=?, category=?, minutes=?, late_night_minutes=?, source=?, updated_at=? WHERE id=?",
                        (aname, cat, mins, late, src, now, ex["id"]),
                    )
                else:
                    conn.execute(
                        """INSERT INTO app_usage_logs (id, log_date, app_name, category, minutes, late_night_minutes, source, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                        (str(uuid4()), ldate, aname, cat, mins, late, src, now),
                    )
                synced += 1
            return 200, {"synced": synced, "summary": build_digital_wellbeing_summary(conn, tz_offset_minutes=tz_s)}

        if method == "POST" and path == "/api/digital-wellbeing/limits":
            app_name = _req_non_blank(body.get("app_name"), "Uygulama adı", 80)
            lim_min = _opt_int(body.get("daily_limit_minutes"), 30, 5, 480, "Günlük sınır (dk)")
            mode = str(body.get("mode", "gentle_nudge"))
            if mode not in VALID_LIMIT_MODES:
                mode = "gentle_nudge"
            now = utc_iso()
            ex = conn.execute("SELECT id FROM app_limits WHERE LOWER(app_name)=LOWER(?)", (app_name,)).fetchone()
            if ex:
                conn.execute(
                    "UPDATE app_limits SET app_name=?, daily_limit_minutes=?, mode=?, enabled=1, updated_at=? WHERE id=?",
                    (app_name, lim_min, mode, now, ex["id"]),
                )
                lid = ex["id"]
            else:
                lid = str(uuid4())
                conn.execute(
                    "INSERT INTO app_limits (id, app_name, daily_limit_minutes, mode, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
                    (lid, app_name, lim_min, mode, now, now),
                )
            row = conn.execute("SELECT * FROM app_limits WHERE id=?", (lid,)).fetchone()
            return 201, {
                "id": row["id"], "app_name": row["app_name"],
                "daily_limit_minutes": int(row["daily_limit_minutes"]),
                "mode": row["mode"], "enabled": bool(row["enabled"]),
            }

        m_lim = re.fullmatch(r"/api/digital-wellbeing/limits/([^/]+)", path)
        if m_lim:
            lid = m_lim.group(1)
            row = conn.execute("SELECT * FROM app_limits WHERE id=?", (lid,)).fetchone()
            if not row:
                raise ApiError(404, "Uygulama sınırı bulunamadı.")
            if method == "PATCH":
                lim_min = _opt_int(body.get("daily_limit_minutes"), int(row["daily_limit_minutes"]), 5, 480, "Günlük sınır")
                en = (1 if bool(body["enabled"]) else 0) if "enabled" in body else int(row["enabled"])
                conn.execute("UPDATE app_limits SET daily_limit_minutes=?, enabled=?, updated_at=? WHERE id=?", (lim_min, en, utc_iso(), lid))
                upd = conn.execute("SELECT * FROM app_limits WHERE id=?", (lid,)).fetchone()
                return 200, {"id": upd["id"], "app_name": upd["app_name"], "daily_limit_minutes": int(upd["daily_limit_minutes"]), "enabled": bool(upd["enabled"])}
            if method == "DELETE":
                conn.execute("DELETE FROM app_limits WHERE id=?", (lid,))
                record_tombstone(conn, "app_limits", lid)
                return 200, {"deleted": True}

        # --- Smartwatch & Body Signals (Health Connect Bridge + ADHD Insights) ---
        if method == "GET" and path == "/api/health-metrics":
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            return 200, build_health_watch_summary(conn, tz_offset_minutes=tz)

        if method == "POST" and path == "/api/health-metrics":
            tz_h = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            m_date = str(body.get("metric_date") or (datetime.now(timezone.utc) - timedelta(minutes=tz_h)).date().isoformat())[:10]

            def _opt_float(v, lo, hi, lbl):
                if v is None or v == "":
                    return None
                try:
                    f = float(v)
                except (TypeError, ValueError):
                    raise ApiError(422, f"{lbl} geçerli sayı olmalı.")
                if f < lo or f > hi:
                    raise ApiError(422, f"{lbl} {lo}-{hi} arasında olmalı.")
                return round(f, 1)

            def _opt_nullable_int(v, lo, hi, lbl):
                if v is None or v == "":
                    return None
                return _opt_int(v, lo, lo, hi, lbl)

            sleep_h = _opt_float(body.get("sleep_hours"), 0, 24, "Uyku süresi")
            sleep_sc = _opt_nullable_int(body.get("sleep_score"), 0, 100, "Uyku skoru")
            steps = _opt_nullable_int(body.get("steps"), 0, 200000, "Adım")
            rhr = _opt_nullable_int(body.get("resting_hr"), 30, 220, "Dinlenme nabzı")
            stress = _opt_nullable_int(body.get("stress_score"), 0, 100, "Stres skoru")
            hrv = _opt_nullable_int(body.get("hrv_ms"), 5, 300, "HRV")
            act_min = _opt_nullable_int(body.get("active_minutes"), 0, 1440, "Aktif dakika")
            src = str(body.get("source", "manual"))[:24]
            now = utc_iso()

            ex = conn.execute("SELECT * FROM health_metrics WHERE metric_date=?", (m_date,)).fetchone()
            if ex:
                conn.execute(
                    """UPDATE health_metrics SET
                       sleep_hours=?, sleep_score=?, steps=?, resting_hr=?, stress_score=?,
                       hrv_ms=?, active_minutes=?, source=?, updated_at=? WHERE id=?""",
                    (
                        sleep_h if "sleep_hours" in body else ex["sleep_hours"],
                        sleep_sc if "sleep_score" in body else ex["sleep_score"],
                        steps if "steps" in body else ex["steps"],
                        rhr if "resting_hr" in body else ex["resting_hr"],
                        stress if "stress_score" in body else ex["stress_score"],
                        hrv if "hrv_ms" in body else ex["hrv_ms"],
                        act_min if "active_minutes" in body else ex["active_minutes"],
                        src, now, ex["id"],
                    ),
                )
            else:
                conn.execute(
                    """INSERT INTO health_metrics
                    (id, metric_date, sleep_hours, sleep_score, steps, resting_hr, stress_score, hrv_ms, active_minutes, source, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (str(uuid4()), m_date, sleep_h, sleep_sc, steps, rhr, stress, hrv, act_min, src, now),
                )
            return 200, build_health_watch_summary(conn, tz_offset_minutes=tz_h)

        if method == "POST" and path == "/api/health-metrics/sync":
            """Batch sync endpoint for Android Health Connect / Samsung Health JSON exports."""
            entries = body.get("entries") or body.get("days") or []
            if not isinstance(entries, list) or not entries:
                raise ApiError(422, "Aktarılacak sağlık verisi bulunamadı.")
            tz_h = _opt_int(body.get("tz_offset_minutes"), 0, -840, 840, "tz_offset_minutes")
            now = utc_iso()
            synced = 0
            for item in entries[:90]:
                if not isinstance(item, dict) or not str(item.get("metric_date", "")).strip():
                    continue
                md = str(item["metric_date"]).strip()[:10]
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", md):
                    continue
                def _clamp_f(v, lo, hi):
                    if v is None or v == "":
                        return None
                    try:
                        f = float(v)
                    except (TypeError, ValueError):
                        return None
                    if not (lo <= f <= hi):
                        return None
                    return round(f, 1)
                def _clamp_i(v, lo, hi):
                    if v is None or v == "":
                        return None
                    try:
                        n = int(round(float(v)))
                    except (TypeError, ValueError):
                        return None
                    return n if lo <= n <= hi else None
                sh = _clamp_f(item.get("sleep_hours"), 0.0, 24.0)
                ss = _clamp_i(item.get("sleep_score"), 0, 100)
                st_v = _clamp_i(item.get("steps"), 0, 200000)
                hr_v = _clamp_i(item.get("resting_hr"), 30, 220)
                str_v = _clamp_i(item.get("stress_score"), 0, 100)
                hrv_v = _clamp_i(item.get("hrv_ms"), 5, 300)
                am_v = _clamp_i(item.get("active_minutes"), 0, 1440)
                src = str(item.get("source") or body.get("source") or "health_connect")[:24]
                ex = conn.execute("SELECT id FROM health_metrics WHERE metric_date=?", (md,)).fetchone()
                if ex:
                    conn.execute(
                        """UPDATE health_metrics SET sleep_hours=?, sleep_score=?, steps=?, resting_hr=?,
                           stress_score=?, hrv_ms=?, active_minutes=?, source=?, updated_at=? WHERE id=?""",
                        (sh, ss, st_v, hr_v, str_v, hrv_v, am_v, src, now, ex["id"]),
                    )
                else:
                    conn.execute(
                        """INSERT INTO health_metrics
                        (id, metric_date, sleep_hours, sleep_score, steps, resting_hr, stress_score, hrv_ms, active_minutes, source, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (str(uuid4()), md, sh, ss, st_v, hr_v, str_v, hrv_v, am_v, src, now),
                    )
                synced += 1
            return 200, {"synced": synced, "summary": build_health_watch_summary(conn, tz_offset_minutes=tz_h)}

        # --- Insights (7d -> 2y) ---
        if method == "GET" and path == "/api/insights":
            period = qs.get("period", ["7d"])[0]
            if period not in PERIOD_MAP:
                raise ApiError(422, "Geçersiz rapor dönemi.")
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            return 200, build_period_insights(conn, period=period, tz_offset_minutes=tz)

        if method == "GET" and path == "/api/insights/weekly":
            tz = _query_int(qs, "tz_offset_minutes", 0, -840, 840)
            return 200, build_period_insights(conn, period="7d", tz_offset_minutes=tz)

        # --- Multi-Language Online Translation Proxy (v2.3) ---
        if method == "POST" and path == "/api/translate":
            texts = body.get("texts")
            target = str(body.get("target") or "en").strip()[:12]
            source = str(body.get("source") or "tr").strip()[:12]
            if not isinstance(texts, list) or not texts:
                return 200, {"translations": {}}
            clean_texts = [str(x).strip()[:600] for x in texts[:40] if str(x).strip()]
            if not clean_texts or target == source:
                return 200, {"translations": {}}
            import urllib.parse
            import urllib.request
            sep = "\n§§§\n"
            joined = sep.join(clean_texts)
            q_url = (
                "https://translate.googleapis.com/translate_a/single?client=gtx"
                f"&sl={urllib.parse.quote(source)}&tl={urllib.parse.quote(target)}"
                f"&dt=t&q={urllib.parse.quote(joined)}"
            )
            out_map: dict[str, str] = {}
            try:
                req = urllib.request.Request(q_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=10) as resp:
                    arr = json.loads(resp.read().decode("utf-8", errors="ignore"))
                combined = "".join(seg[0] for seg in (arr[0] if isinstance(arr, list) and arr else []) if isinstance(seg, list) and seg and seg[0])
                parts = re.split(r"\s*§§§\s*", combined)
                if len(parts) == len(clean_texts):
                    for src_s, tr_s in zip(clean_texts, parts):
                        if tr_s.strip():
                            out_map[src_s] = tr_s.strip()
            except Exception:
                pass
            return 200, {"translations": out_map}

        # --- Supabase Cloud Auth & 4-Platform Sync (v2.0) ---
        if method == "GET" and path == "/api/cloud/status":
            return 200, public_cloud_status(db_path)

        if method == "POST" and path == "/api/cloud/config":
            try:
                st_out = configure_cloud(
                    str(body.get("supabase_url", "")),
                    str(body.get("supabase_anon_key", "")),
                    db_path=db_path,
                )
            except ValueError as exc:
                raise ApiError(422, str(exc))
            return 200, {"configured": True, "status": st_out}

        if method == "POST" and path == "/api/cloud/auth/signup":
            email = _req_non_blank(body.get("email"), "E-posta", 160)
            password = _req_non_blank(body.get("password"), "Şifre", 160)
            priv_u = str(body.get("private_username") or "")
            pub_n = str(body.get("public_display_name") or "")
            return cloud_signup(email, password, private_username=priv_u, public_display_name=pub_n, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/login":
            email = _req_non_blank(body.get("email"), "E-posta", 160)
            password = _req_non_blank(body.get("password"), "Şifre", 160)
            return cloud_login(email, password, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/logout":
            return 200, cloud_logout(db_path=db_path)

        m_oauth = re.fullmatch(r"/api/cloud/auth/oauth/(google|twitter|facebook)", path)
        if method == "POST" and m_oauth:
            base_url = str(body.get("redirect_base") or f"http://127.0.0.1:{settings.api_port}").strip()
            return start_oauth_provider_pc(m_oauth.group(1), base_url, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/phone/send":
            phone = _req_non_blank(body.get("phone"), "Telefon numarası", 32)
            return cloud_phone_send_otp(phone, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/phone/verify":
            phone = _req_non_blank(body.get("phone"), "Telefon numarası", 32)
            code_in = _req_non_blank(body.get("code"), "SMS kodu", 16)
            return cloud_phone_verify_otp(
                phone,
                code_in,
                private_username=str(body.get("private_username") or ""),
                public_display_name=str(body.get("public_display_name") or ""),
                db_path=db_path,
            )

        if method == "POST" and path == "/api/cloud/auth/identity":
            return cloud_update_account_identity(
                str(body.get("private_username") or ""),
                str(body.get("public_display_name") or ""),
                db_path=db_path,
            )

        if method == "POST" and path == "/api/cloud/auth/2fa/verify":
            email = _req_non_blank(body.get("email"), "E-posta", 160)
            code_in = _req_non_blank(body.get("code"), "Doğrulama kodu", 16)
            return cloud_verify_email_2fa_login(email, code_in, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/2fa/resend":
            email = _req_non_blank(body.get("email"), "E-posta", 160)
            return cloud_resend_email_2fa(email, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/2fa/enable/start":
            return cloud_start_enable_email_2fa(db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/2fa/enable/confirm":
            code_in = _req_non_blank(body.get("code"), "Doğrulama kodu", 16)
            return cloud_confirm_enable_email_2fa(code_in, db_path=db_path)

        if method == "POST" and path == "/api/cloud/auth/2fa/disable":
            return cloud_disable_email_2fa(db_path=db_path)

        if method == "POST" and path == "/api/cloud/rest":
            return cloud_rest_proxy(
                method=str(body.get("method", "GET")),
                table=str(body.get("table", "")),
                query=str(body.get("query", "")),
                payload=body.get("body"),
                prefer=body.get("prefer"),
                allow_anon=bool(body.get("allow_anon", False)),
                db_path=db_path,
            )

        if method == "POST" and path == "/api/cloud/sync":
            def _export_local_snap(c: sqlite3.Connection) -> dict[str, Any]:
                prof_r = _get_or_create_profile(c)
                prof_d = _profile_to_dict(prof_r)
                prof_d["updated_at"] = prof_r["updated_at"]
                tombs_map: dict[str, list[dict[str, str]]] = {}
                for tr in c.execute("SELECT entity_type, entity_id, deleted_at FROM sync_tombstones").fetchall():
                    tombs_map.setdefault(tr["entity_type"], []).append({"id": tr["entity_id"], "deleted_at": tr["deleted_at"]})
                pet_r = c.execute("SELECT state_json, updated_at FROM pet_companion WHERE id=1").fetchone()
                pet_d = None
                if pet_r:
                    try:
                        pet_d = json.loads(pet_r["state_json"] or "{}")
                        if isinstance(pet_d, dict) and pet_r["updated_at"]:
                            pet_d.setdefault("updated_at", pet_r["updated_at"])
                    except Exception:
                        pet_d = None
                return {
                    "profile": prof_d,
                    "pet_companion": pet_d,
                    "rules": [_rule_to_dict(r) for r in c.execute("SELECT * FROM user_rules").fetchall()],
                    "tasks": [_task_to_dict(t) for t in c.execute("SELECT * FROM tasks").fetchall()],
                    "task_events": [dict(r) for r in c.execute("SELECT * FROM task_events ORDER BY created_at DESC LIMIT 500").fetchall()],
                    "focus_sessions": [_focus_to_dict(s) for s in c.execute("SELECT * FROM focus_sessions").fetchall()],
                    "checkins": [_checkin_to_dict(ch) for ch in c.execute("SELECT * FROM checkins").fetchall()],
                    "care_checkins": [_care_to_dict(ch) for ch in c.execute("SELECT * FROM care_checkins").fetchall()],
                    "routines": [_routine_to_dict(r) for r in c.execute("SELECT * FROM routines").fetchall()],
                    "medications": [_med_to_dict(m) for m in c.execute("SELECT * FROM medication_reminders").fetchall()],
                    "medication_logs": [_med_log_to_dict(m) for m in c.execute("SELECT * FROM medication_logs").fetchall()],
                    "support_logs": [
                        {**dict(r), "used_ai": bool(r["used_ai"]), "helpful": None if r["helpful"] is None else bool(r["helpful"])}
                        for r in c.execute("SELECT * FROM support_logs ORDER BY created_at DESC LIMIT 200").fetchall()
                    ],
                    "app_usage_logs": [dict(r) for r in c.execute("SELECT * FROM app_usage_logs").fetchall()],
                    "app_limits": [{**dict(r), "enabled": bool(r["enabled"])} for r in c.execute("SELECT * FROM app_limits").fetchall()],
                    "health_metrics": [dict(r) for r in c.execute("SELECT * FROM health_metrics").fetchall()],
                    "tombstones": tombs_map,
                }

            def _apply_cloud_merge(c: sqlite3.Connection, incoming: dict[str, Any]) -> dict[str, Any]:
                inc_pet = incoming.get("pet_companion")
                if isinstance(inc_pet, dict) and inc_pet.get("breedId"):
                    cur_pet_r = c.execute("SELECT state_json, updated_at FROM pet_companion WHERE id=1").fetchone()
                    inc_ts = str(inc_pet.get("updated_at") or utc_iso())[:40]
                    if not cur_pet_r or inc_ts >= str(cur_pet_r["updated_at"] or ""):
                        c.execute(
                            """INSERT INTO pet_companion (id, state_json, updated_at) VALUES (1, ?, ?)
                               ON CONFLICT(id) DO UPDATE SET state_json=excluded.state_json, updated_at=excluded.updated_at""",
                            (json.dumps(inc_pet, ensure_ascii=False)[:120000], inc_ts),
                        )
                return merge_client_state(
                    c,
                    incoming,
                    get_or_create_profile=_get_or_create_profile,
                    profile_to_dict=_profile_to_dict,
                    rule_to_dict=_rule_to_dict,
                    task_to_dict=_task_to_dict,
                    focus_to_dict=_focus_to_dict,
                    checkin_to_dict=_checkin_to_dict,
                    care_to_dict=_care_to_dict,
                    routine_to_dict=_routine_to_dict,
                    med_to_dict=_med_to_dict,
                    med_log_to_dict=_med_log_to_dict,
                    validate_difficulties=_validate_difficulties,
                    clean_substeps_input=_clean_substeps_input,
                    valid_styles=VALID_STYLES,
                    valid_themes=VALID_THEMES,
                    valid_rule_types=VALID_RULE_TYPES,
                    valid_task_status=VALID_TASK_STATUS,
                    valid_energy=VALID_ENERGY,
                )

            return perform_pc_cloud_sync(
                conn,
                export_local_snapshot=_export_local_snap,
                apply_merge_fn=_apply_cloud_merge,
                db_path=db_path,
            )

        # --- Bidirectional Phone <-> PC Sync Merge (v1.9) ---
        if method == "POST" and path == "/api/sync/merge":
            return 200, merge_client_state(
                conn,
                body,
                get_or_create_profile=_get_or_create_profile,
                profile_to_dict=_profile_to_dict,
                rule_to_dict=_rule_to_dict,
                task_to_dict=_task_to_dict,
                focus_to_dict=_focus_to_dict,
                checkin_to_dict=_checkin_to_dict,
                care_to_dict=_care_to_dict,
                routine_to_dict=_routine_to_dict,
                med_to_dict=_med_to_dict,
                med_log_to_dict=_med_log_to_dict,
                validate_difficulties=_validate_difficulties,
                clean_substeps_input=_clean_substeps_input,
                valid_styles=VALID_STYLES,
                valid_themes=VALID_THEMES,
                valid_rule_types=VALID_RULE_TYPES,
                valid_task_status=VALID_TASK_STATUS,
                valid_energy=VALID_ENERGY,
            )

        # --- Data Export, Restore (Import) & Delete ---
        if method == "GET" and path == "/api/data/export":
            prof = conn.execute("SELECT * FROM user_profile WHERE id=1").fetchone()
            pet_r = conn.execute("SELECT state_json, updated_at FROM pet_companion WHERE id=1").fetchone()
            pet_d = None
            if pet_r:
                try:
                    pet_d = json.loads(pet_r["state_json"] or "{}")
                    if isinstance(pet_d, dict) and pet_r["updated_at"]:
                        pet_d.setdefault("updated_at", pet_r["updated_at"])
                except Exception:
                    pet_d = None
            return 200, {
                "mira_backup_version": "1.9",
                "profile": _profile_to_dict(prof) if prof else None,
                "pet_companion": pet_d,
                "rules": [_rule_to_dict(r) for r in conn.execute("SELECT * FROM user_rules").fetchall()],
                "tasks": [_task_to_dict(t) for t in conn.execute("SELECT * FROM tasks").fetchall()],
                "focus_sessions": [_focus_to_dict(s) for s in conn.execute("SELECT * FROM focus_sessions").fetchall()],
                "checkins": [_checkin_to_dict(c) for c in conn.execute("SELECT * FROM checkins").fetchall()],
                "care_checkins": [_care_to_dict(c) for c in conn.execute("SELECT * FROM care_checkins").fetchall()],
                "routines": [_routine_to_dict(r) for r in conn.execute("SELECT * FROM routines").fetchall()],
                "medications": [_med_to_dict(m) for m in conn.execute("SELECT * FROM medication_reminders").fetchall()],
                "medication_logs": [_med_log_to_dict(m) for m in conn.execute("SELECT * FROM medication_logs").fetchall()],
                "support_history": [dict(r) for r in conn.execute("SELECT * FROM support_logs").fetchall()],
                "app_usage_logs": [dict(r) for r in conn.execute("SELECT * FROM app_usage_logs").fetchall()],
                "app_limits": [dict(r) for r in conn.execute("SELECT * FROM app_limits").fetchall()],
                "health_metrics": [dict(r) for r in conn.execute("SELECT * FROM health_metrics").fetchall()],
                "exported_at": utc_iso(),
            }

        if method == "POST" and path == "/api/data/import":
            """Restore a previously exported MİRA JSON backup cleanly in a single transaction."""
            if not any(k in body for k in ("profile", "tasks", "routines", "medications", "rules")):
                raise ApiError(422, "Geçerli bir MİRA yedek dosyası değil.")

            now = utc_iso()
            for tbl in (
                "task_events", "support_logs", "medication_logs", "medication_reminders",
                "routines", "care_checkins", "focus_sessions", "checkins", "tasks",
                "app_usage_logs", "app_limits", "health_metrics",
                "sync_tombstones", "pet_companion", "user_rules", "user_profile",
            ):
                conn.execute(f"DELETE FROM {tbl}")

            counts = {"tasks": 0, "rules": 0, "routines": 0, "medications": 0, "focus_sessions": 0}
            prof = body.get("profile")
            if isinstance(prof, dict):
                imp_theme = str(prof.get("theme_mode", "light"))
                if imp_theme not in VALID_THEMES:
                    imp_theme = "light"
                imp_dw = 1 if prof.get("digital_wellbeing_enabled", True) else 0
                imp_ws = 1 if prof.get("watch_sync_enabled", True) else 0
                conn.execute(
                    """INSERT INTO user_profile
                    (id, display_name, main_difficulties, active_difficulties, support_style,
                     preferred_focus_minutes, preferred_start_hour, reminder_enabled, ai_support_enabled,
                     low_battery_mode, drift_nudge_minutes, focus_leave_nudge_sec, theme_mode,
                     digital_wellbeing_enabled, watch_sync_enabled, onboarding_completed, created_at, updated_at)
                    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(prof.get("display_name", "Kullanıcı"))[:80] or "Kullanıcı",
                        json.dumps(_validate_difficulties(prof.get("main_difficulties"), ["starting"]), ensure_ascii=False),
                        json.dumps(_validate_difficulties(prof.get("active_difficulties"), []), ensure_ascii=False),
                        str(prof.get("support_style", "gentle")) if prof.get("support_style") in VALID_STYLES else "gentle",
                        _opt_int(prof.get("preferred_focus_minutes"), 15, 5, 60, "preferred_focus_minutes"),
                        _opt_int(prof.get("preferred_start_hour"), 9, 0, 23, "preferred_start_hour"),
                        1 if prof.get("reminder_enabled") else 0,
                        1 if prof.get("ai_support_enabled") else 0,
                        1 if prof.get("low_battery_mode") else 0,
                        _opt_int(prof.get("drift_nudge_minutes"), 10, 0, 45, "drift_nudge_minutes"),
                        _opt_int(prof.get("focus_leave_nudge_sec"), 45, 0, 300, "focus_leave_nudge_sec"),
                        imp_theme,
                        imp_dw,
                        imp_ws,
                        1 if prof.get("onboarding_completed") else 0,
                        now, now,
                    ),
                )

            for r in (body.get("rules") or []):
                if not isinstance(r, dict) or not str(r.get("text", "")).strip():
                    continue
                conn.execute(
                    "INSERT INTO user_rules (id, rule_type, text, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        str(r.get("id") or uuid4()),
                        str(r.get("rule_type", "prefer")) if r.get("rule_type") in VALID_RULE_TYPES else "prefer",
                        str(r["text"]).strip()[:280],
                        1 if r.get("enabled", True) else 0,
                        str(r.get("created_at") or now),
                        str(r.get("updated_at") or r.get("created_at") or now),
                    ),
                )
                counts["rules"] += 1

            # Insert tasks in two passes so parent_id FKs are satisfied safely
            raw_tasks = [t for t in (body.get("tasks") or []) if isinstance(t, dict) and str(t.get("title", "")).strip()]
            valid_task_ids = set()
            for t in raw_tasks:
                tid = str(t.get("id") or uuid4())
                valid_task_ids.add(tid)
                subs = _clean_substeps_input(t.get("substeps", [])) if isinstance(t.get("substeps"), list) else []
                conn.execute(
                    """INSERT INTO tasks
                    (id, title, notes, category, status, priority, estimated_minutes, energy_level,
                     due_at, scheduled_at, next_step, substeps_json, parent_id, start_count,
                     postpone_count, created_at, updated_at, completed_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)""",
                    (
                        tid,
                        str(t["title"]).strip()[:240],
                        str(t.get("notes", ""))[:5000],
                        str(t.get("category", "personal"))[:48],
                        str(t.get("status", "inbox")) if t.get("status") in VALID_TASK_STATUS else "inbox",
                        max(1, min(3, int(t.get("priority", 2)))),
                        max(1, min(600, int(t.get("estimated_minutes", 15)))),
                        str(t.get("energy_level", "medium")) if t.get("energy_level") in VALID_ENERGY else "medium",
                        t.get("due_at"),
                        t.get("scheduled_at"),
                        str(t.get("next_step", ""))[:400],
                        json.dumps(subs, ensure_ascii=False),
                        int(t.get("start_count", 0) or 0),
                        int(t.get("postpone_count", 0) or 0),
                        str(t.get("created_at") or now),
                        str(t.get("updated_at") or now),
                        t.get("completed_at"),
                    ),
                )
                counts["tasks"] += 1
            for t in raw_tasks:
                pid = t.get("parent_id")
                tid = t.get("id")
                if tid in valid_task_ids and pid in valid_task_ids and pid != tid:
                    conn.execute("UPDATE tasks SET parent_id=? WHERE id=?", (pid, tid))

            for s in (body.get("focus_sessions") or []):
                if not isinstance(s, dict):
                    continue
                tid = s.get("task_id") if s.get("task_id") in valid_task_ids else None
                conn.execute(
                    """INSERT INTO focus_sessions
                    (id, task_id, planned_minutes, actual_minutes, started_at, ended_at, outcome, barrier, drift_count, note)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(s.get("id") or uuid4()),
                        tid,
                        max(1, min(180, int(s.get("planned_minutes", 15)))),
                        int(s["actual_minutes"]) if s.get("actual_minutes") is not None else None,
                        str(s.get("started_at") or now),
                        s.get("ended_at"),
                        str(s.get("outcome", "completed"))[:32],
                        str(s.get("barrier", ""))[:80],
                        int(s.get("drift_count", 0) or 0),
                        str(s.get("note", ""))[:1000],
                    ),
                )
                counts["focus_sessions"] += 1

            for c in (body.get("checkins") or []):
                if not isinstance(c, dict):
                    continue
                conn.execute(
                    "INSERT INTO checkins (id, energy, mood, difficulty, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        str(c.get("id") or uuid4()),
                        max(1, min(5, int(c.get("energy", 3)))),
                        max(1, min(5, int(c.get("mood", 3)))),
                        str(c.get("difficulty", ""))[:80],
                        str(c.get("note", ""))[:2000],
                        str(c.get("created_at") or now),
                    ),
                )

            for c in (body.get("care_checkins") or []):
                if not isinstance(c, dict):
                    continue
                ate = None if c.get("ate_recently") is None else (1 if bool(c["ate_recently"]) else 0)
                water = None if c.get("drank_water") is None else (1 if bool(c["drank_water"]) else 0)
                conn.execute(
                    """INSERT INTO care_checkins (id, mood_state, ate_recently, drank_water, sleep_hours, effect_change, note, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(c.get("id") or uuid4()),
                        str(c.get("mood_state", "steady"))[:32],
                        ate, water,
                        int(c["sleep_hours"]) if c.get("sleep_hours") is not None else None,
                        str(c.get("effect_change", "none"))[:32],
                        str(c.get("note", ""))[:2000],
                        str(c.get("created_at") or now),
                    ),
                )

            for r in (body.get("routines") or []):
                if not isinstance(r, dict) or not str(r.get("title", "")).strip():
                    continue
                conn.execute(
                    "INSERT INTO routines (id, title, details, category, times_json, weekdays_json, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        str(r.get("id") or uuid4()),
                        str(r["title"]).strip()[:160],
                        str(r.get("details", ""))[:1000],
                        str(r.get("category", "personal"))[:40],
                        json.dumps(r.get("times") or ["09:00"]),
                        json.dumps(r.get("weekdays") or [0, 1, 2, 3, 4, 5, 6]),
                        1 if r.get("enabled", True) else 0,
                        str(r.get("created_at") or now),
                        str(r.get("updated_at") or r.get("created_at") or now),
                    ),
                )
                counts["routines"] += 1

            valid_med_ids = set()
            for m in (body.get("medications") or []):
                if not isinstance(m, dict) or not str(m.get("name", "")).strip():
                    continue
                mid = str(m.get("id") or uuid4())
                valid_med_ids.add(mid)
                conn.execute(
                    """INSERT INTO medication_reminders
                    (id, name, prescribed_instructions, times_json, weekdays_json, transition_enabled, enabled, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        mid,
                        str(m["name"]).strip()[:160],
                        str(m.get("prescribed_instructions", ""))[:1000],
                        json.dumps(m.get("times") or ["09:00"]),
                        json.dumps(m.get("weekdays") or [0, 1, 2, 3, 4, 5, 6]),
                        1 if m.get("transition_enabled", True) else 0,
                        1 if m.get("enabled", True) else 0,
                        str(m.get("created_at") or now),
                        str(m.get("updated_at") or m.get("created_at") or now),
                    ),
                )
                counts["medications"] += 1

            for ml in (body.get("medication_logs") or []):
                if not isinstance(ml, dict) or ml.get("medication_id") not in valid_med_ids:
                    continue
                conn.execute(
                    "INSERT INTO medication_logs (id, medication_id, scheduled_time, action, logged_at) VALUES (?, ?, ?, ?, ?)",
                    (
                        str(ml.get("id") or uuid4()),
                        ml["medication_id"],
                        str(ml.get("scheduled_time", "09:00"))[:5],
                        str(ml.get("action", "taken"))[:16],
                        str(ml.get("logged_at") or now),
                    ),
                )

            for sh in (body.get("support_history") or []):
                if not isinstance(sh, dict):
                    continue
                helpful = None if sh.get("helpful") is None else (1 if bool(sh["helpful"]) else 0)
                conn.execute(
                    """INSERT INTO support_logs
                    (id, selected_difficulty, support_style, approach_key, used_ai, reflection, one_step, optional_followup, personalized_note, helpful, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(sh.get("id") or uuid4()),
                        str(sh.get("selected_difficulty", "other"))[:40],
                        str(sh.get("support_style", "gentle"))[:32],
                        str(sh.get("approach_key", "small_step"))[:48],
                        1 if sh.get("used_ai") else 0,
                        str(sh.get("reflection", "")),
                        str(sh.get("one_step", "")),
                        str(sh.get("optional_followup", "")),
                        str(sh.get("personalized_note", "")),
                        helpful,
                        str(sh.get("created_at") or now),
                    ),
                )

            for u in (body.get("app_usage_logs") or []):
                if not isinstance(u, dict) or not str(u.get("app_name", "")).strip():
                    continue
                conn.execute(
                    """INSERT OR REPLACE INTO app_usage_logs
                    (id, log_date, app_name, category, minutes, late_night_minutes, source, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(u.get("id") or uuid4()),
                        str(u.get("log_date") or date.today().isoformat())[:10],
                        str(u["app_name"]).strip()[:80],
                        str(u.get("category", "social"))[:32],
                        int(u.get("minutes", 0) or 0),
                        int(u.get("late_night_minutes", 0) or 0),
                        str(u.get("source", "import"))[:24],
                        str(u.get("updated_at") or now),
                    ),
                )
            for lim in (body.get("app_limits") or []):
                if not isinstance(lim, dict) or not str(lim.get("app_name", "")).strip():
                    continue
                conn.execute(
                    """INSERT OR REPLACE INTO app_limits (id, app_name, daily_limit_minutes, mode, enabled, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(lim.get("id") or uuid4()),
                        str(lim["app_name"]).strip()[:80],
                        max(5, min(480, int(lim.get("daily_limit_minutes", 30) or 30))),
                        str(lim.get("mode", "gentle_nudge"))[:24],
                        1 if lim.get("enabled", True) else 0,
                        str(lim.get("created_at") or now),
                        str(lim.get("updated_at") or lim.get("created_at") or now),
                    ),
                )
            for hm in (body.get("health_metrics") or []):
                if not isinstance(hm, dict) or not str(hm.get("metric_date", "")).strip():
                    continue
                conn.execute(
                    """INSERT OR REPLACE INTO health_metrics
                    (id, metric_date, sleep_hours, sleep_score, steps, resting_hr, stress_score, hrv_ms, active_minutes, source, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        str(hm.get("id") or uuid4()),
                        str(hm["metric_date"])[:10],
                        float(hm["sleep_hours"]) if hm.get("sleep_hours") is not None else None,
                        int(hm["sleep_score"]) if hm.get("sleep_score") is not None else None,
                        int(hm["steps"]) if hm.get("steps") is not None else None,
                        int(hm["resting_hr"]) if hm.get("resting_hr") is not None else None,
                        int(hm["stress_score"]) if hm.get("stress_score") is not None else None,
                        int(hm["hrv_ms"]) if hm.get("hrv_ms") is not None else None,
                        int(hm["active_minutes"]) if hm.get("active_minutes") is not None else None,
                        str(hm.get("source", "import"))[:24],
                        str(hm.get("updated_at") or now),
                    ),
                )

            imp_pet = body.get("pet_companion")
            if isinstance(imp_pet, dict) and imp_pet.get("breedId"):
                conn.execute(
                    """INSERT OR REPLACE INTO pet_companion (id, state_json, updated_at)
                    VALUES (1, ?, ?)""",
                    (json.dumps(imp_pet, ensure_ascii=False)[:120000], str(imp_pet.get("updated_at") or now)[:40]),
                )

            return 200, {
                "restored": True,
                "counts": counts,
                "message": f"Yedek yüklendi: {counts['tasks']} görev, {counts['rules']} kural, {counts['routines']} rutin, {counts['medications']} ilaç geri getirildi.",
            }

        if method == "DELETE" and path == "/api/data":
            for tbl in (
                "task_events", "support_logs", "medication_logs", "medication_reminders",
                "routines", "care_checkins", "focus_sessions", "checkins", "tasks",
                "app_usage_logs", "app_limits", "health_metrics",
                "sync_tombstones", "pet_companion", "user_rules", "user_profile",
            ):
                conn.execute(f"DELETE FROM {tbl}")
            return 200, {"deleted": True, "message": "Tüm yerel MİRA verileri silindi."}

    raise ApiError(404, "Uç nokta bulunamadı.")


class MiraHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    db_path: str | Path | None = None
    require_auth_local: bool | None = None

    def log_message(self, fmt: str, *args: Any) -> None:
        logger.info("%s - %s", self.address_string(), fmt % args)

    def _client_ip(self) -> str:
        return (self.client_address[0] if self.client_address else "") or ""

    def _is_local_client(self) -> bool:
        return is_loopback_ip(self._client_ip())

    def _must_authenticate(self) -> bool:
        force_local = settings.require_auth_local if self.require_auth_local is None else bool(self.require_auth_local)
        if force_local:
            return True
        return not self._is_local_client()

    def _cors_origin(self) -> str | None:
        origin = self.headers.get("Origin")
        host_hdr = self.headers.get("Host")
        return resolve_cors_origin(origin, host_hdr)

    def _check_origin_allowed(self) -> bool:
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return self._cors_origin() is not None

    def _send_cors_headers(self) -> None:
        allowed = self._cors_origin()
        if allowed:
            self.send_header("Access-Control-Allow-Origin", allowed)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Mira-Token")

    def _send_bytes(self, status: int, data: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store" if content_type.startswith("application/json") else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def _send_json(self, status: int, payload: Any) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, raw, "application/json; charset=utf-8")

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0:
            return {}
        if length > 8_000_000:
            raise ApiError(413, "İstek boyutu çok büyük.")
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError(400, "Geçersiz JSON gövdesi.")
        if not isinstance(parsed, dict):
            raise ApiError(400, "JSON nesnesi bekleniyordu.")
        return parsed

    def _serve_static(self, req_path: str) -> None:
        rel = "index.html" if req_path in ("", "/") else req_path.lstrip("/")
        target = (WEB_DIR / rel).resolve()
        try:
            target.relative_to(WEB_DIR.resolve())
        except ValueError:
            self._send_json(403, {"detail": "Erişim engellendi."})
            return
        if not target.is_file():
            if "." not in Path(rel).name and (WEB_DIR / "index.html").is_file():
                target = WEB_DIR / "index.html"
            else:
                self._send_json(404, {"detail": "Dosya bulunamadı."})
                return
        ctype, _ = mimetypes.guess_type(str(target))
        if target.suffix == ".svg":
            ctype = "image/svg+xml"
        elif target.suffix == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif target.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif target.suffix == ".html":
            ctype = "text/html; charset=utf-8"
        elif target.suffix == ".json":
            ctype = "application/json; charset=utf-8"
        self._send_bytes(200, target.read_bytes(), ctype or "application/octet-stream")

    def _handle_auth_routes(self, method: str, req_path: str) -> bool:
        if method == "GET" and req_path == "/api/auth/status":
            tok = extract_token_from_headers(self.headers)
            authed = verify_bearer_token(tok, self.db_path)
            self._send_json(200, {
                "auth_required": True,
                "is_local": self._is_local_client(),
                "authenticated": authed or (not self._must_authenticate()),
                "version": APP_VERSION,
            })
            return True

        if method == "POST" and req_path == "/api/auth/pair":
            body = self._read_json()
            st, out = check_and_pair_pin(
                str(body.get("pin", "")),
                self._client_ip(),
                str(body.get("device_name", "Mobil Cihaz")),
                db_path=self.db_path,
            )
            self._send_json(st, out)
            return True

        if method == "GET" and req_path == "/api/auth/pairing-info":
            # Strictly loopback-only: NEVER expose the 6-digit PIN over LAN!
            if not self._is_local_client():
                self._send_json(403, {"detail": "Eşleştirme PIN kodu yalnızca bilgisayarın kendisinden görüntülenebilir."})
                return True
            st_data = get_or_create_auth_state(self.db_path)
            tok = str(st_data.get("token") or "")
            self._send_json(200, {
                "pin": st_data["pin"],
                "token_preview": f"{tok[:4]}…{tok[-4:]}" if len(tok) >= 10 else "****",
                "paired_devices": st_data.get("paired_devices") or [],
                "updated_at": st_data.get("updated_at"),
            })
            return True

        if method == "POST" and req_path == "/api/auth/rotate":
            tok = extract_token_from_headers(self.headers)
            if not self._is_local_client() and not verify_bearer_token(tok, self.db_path):
                self._send_json(401, {"detail": "Yetkisiz istek."})
                return True
            new_st = rotate_auth_state(self.db_path)
            self._send_json(200, {
                "rotated": True,
                "pin": new_st["pin"] if self._is_local_client() else None,
                "message": "Yeni eşleştirme PIN kodu ve güvenlik anahtarı oluşturuldu; eski cihazların yeniden eşleşmesi gerekir.",
            })
            return True

        return False

    def _handle(self, method: str) -> None:
        parsed = urlparse(self.path)
        req_path = parsed.path
        qs = parse_qs(parsed.query)
        try:
            # Block DNS rebinding (foreign Host headers pointing to 127.0.0.1)
            if req_path.startswith("/api/") and not is_allowed_host_header(self.headers.get("Host")):
                self._send_json(403, {"detail": "Geçersiz veya izin verilmeyen Host başlığı (DNS rebinding koruması)."})
                return

            # Block untrusted cross-origin requests to API routes
            if req_path.startswith("/api/") and not self._check_origin_allowed():
                self._send_json(403, {"detail": "Bu kökenden (Origin) MİRA API erişimine izin verilmiyor."})
                return

            if req_path.startswith("/api/auth/"):
                if self._handle_auth_routes(method, req_path):
                    return

            if req_path.startswith("/api/") and req_path != "/api/health":
                if self._must_authenticate():
                    tok = extract_token_from_headers(self.headers)
                    if not verify_bearer_token(tok, self.db_path):
                        self._send_json(401, {
                            "detail": "Kimlik doğrulama gerekli. Bilgisayardaki 6 haneli MİRA eşleştirme PIN kodunu gir.",
                            "auth_required": True,
                        })
                        return

            if method == "GET" and req_path == "/api/cloud/auth/oauth/callback":
                if not self._is_local_client():
                    self._send_json(403, {"detail": "OAuth geri dönüşü yalnızca yerel cihazdan kabul edilir."})
                    return
                import urllib.parse
                err_desc = (qs.get("error_description") or qs.get("error") or [""])[0]
                if err_desc:
                    target = "/?cloud_auth_err=" + urllib.parse.quote(err_desc[:160])
                else:
                    code_param = (qs.get("code") or [""])[0]
                    mira_state = (qs.get("mira_state") or [""])[0]
                    st_code, res_obj = complete_google_oauth_pc(code_param, mira_state, db_path=self.db_path)
                    if st_code == 200 and res_obj.get("requires_2fa"):
                        target = "/?cloud_2fa=1&email=" + urllib.parse.quote(str(res_obj.get("pending_email") or ""))
                    elif st_code == 200 and res_obj.get("logged_in"):
                        target = "/?cloud_auth=ok"
                    else:
                        target = "/?cloud_auth_err=" + urllib.parse.quote(str(res_obj.get("detail") or "Google girişi başarısız.")[:160])
                self.send_response(302)
                self.send_header("Location", target)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            if method == "POST" and req_path == "/api/cloud/config":
                if not self._is_local_client():
                    self._send_json(403, {"detail": "Bulut sunucu ayarı yalnızca bilgisayarın kendisinden değiştirilebilir."})
                    return

            if method == "POST" and req_path == "/api/system/shutdown":
                if not self._is_local_client():
                    self._send_json(403, {"detail": "Sunucu yalnızca bilgisayarın kendisinden kapatılabilir."})
                    return
                import threading
                self._send_json(200, {"shutting_down": True, "message": "MİRA sunucusu kapatılıyor..."})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return

            if req_path.startswith("/api/"):
                body = self._read_json() if method in ("POST", "PUT", "PATCH") else {}
                status, payload = dispatch_api(method, req_path, qs, body, db_path=self.db_path)
                self._send_json(status, payload)
            elif method == "GET":
                self._serve_static(req_path)
            else:
                self._send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"detail": "İzin verilmeyen yöntem."})
        except ApiError as err:
            self._send_json(err.status, {"detail": err.detail})
        except Exception as exc:
            logger.exception("Unhandled server error: %s", exc)
            self._send_json(500, {"detail": "Sunucu içinde beklenmeyen bir hata oluştu."})

    def do_GET(self) -> None: self._handle("GET")
    def do_POST(self) -> None: self._handle("POST")
    def do_PUT(self) -> None: self._handle("PUT")
    def do_PATCH(self) -> None: self._handle("PATCH")
    def do_DELETE(self) -> None: self._handle("DELETE")

    def do_OPTIONS(self) -> None:
        if not is_allowed_host_header(self.headers.get("Host")) or not self._check_origin_allowed():
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()


def create_server(
    host: str | None = None,
    port: int | None = None,
    db_path: str | Path | None = None,
    require_auth_local: bool | None = None,
) -> ThreadingHTTPServer:
    init_db(db_path)
    get_or_create_auth_state(db_path)
    bind_host = host if host is not None else settings.api_host
    bind_port = port if port is not None else settings.api_port

    class BoundHandler(MiraHandler):
        pass

    BoundHandler.db_path = db_path
    BoundHandler.require_auth_local = require_auth_local
    return ThreadingHTTPServer((bind_host, bind_port), BoundHandler)
