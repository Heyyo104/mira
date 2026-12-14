from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from .db import parse_dt, utc_iso

_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _ts_val(raw: str | None) -> float:
    dt = parse_dt(raw)
    return dt.timestamp() if dt is not None else 0.0


def _clamped_ts_val(raw: str | None) -> float:
    """Prevent future client clock skew (> +2 min ahead of server) from hijacking LWW."""
    val = _ts_val(raw)
    max_allowed = datetime.now(timezone.utc).timestamp() + 120.0
    return min(val, max_allowed)


def _clamped_iso(raw: str | None, fallback: str) -> str:
    if not raw:
        return fallback
    v = _ts_val(raw)
    if v <= 0.0:
        return fallback
    max_allowed = datetime.now(timezone.utc).timestamp() + 120.0
    return fallback if v > max_allowed else str(raw)


def _safe_int(val: Any, default: int, lo: int, hi: int) -> int:
    if val is None or val == "":
        return default
    try:
        n = int(round(float(val)))
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, n))


def _safe_opt_int(val: Any, lo: int, hi: int) -> int | None:
    if val is None or val == "":
        return None
    try:
        n = int(round(float(val)))
    except (TypeError, ValueError):
        return None
    return n if lo <= n <= hi else None


def _safe_opt_float(val: Any, lo: float, hi: float) -> float | None:
    if val is None or val == "":
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if not (lo <= f <= hi):
        return None
    return round(f, 1)


def _sanitize_times(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return ["09:00"]
    out = sorted({str(x).strip() for x in raw[:8] if _HHMM_RE.match(str(x).strip())})
    return out or ["09:00"]


def _sanitize_weekdays(raw: Any) -> list[int]:
    if not isinstance(raw, list):
        return [0, 1, 2, 3, 4, 5, 6]
    out: set[int] = set()
    for x in raw[:14]:
        try:
            d = int(x)
        except (TypeError, ValueError):
            continue
        if 0 <= d <= 6:
            out.add(d)
    return sorted(out) if out else [0, 1, 2, 3, 4, 5, 6]


def _clamp_opt_str(val: Any, max_len: int) -> str | None:
    if val is None:
        return None
    s = str(val).strip()
    return s[:max_len] if s else None


def _merge_substeps_union(base_subs: list[dict[str, Any]], other_subs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merge checkable substeps from two devices without losing completed checkmarks."""
    other_done_map: dict[str, bool] = {}
    for s in other_subs:
        k = str(s.get("text", "")).strip().lower()
        if k:
            other_done_map[k] = other_done_map.get(k, False) or bool(s.get("done", False))
    seen: set[str] = set()
    merged: list[dict[str, Any]] = []
    for s in base_subs:
        txt = str(s.get("text", "")).strip()[:240]
        if not txt:
            continue
        k = txt.lower()
        seen.add(k)
        merged.append({"text": txt, "done": bool(s.get("done", False)) or other_done_map.get(k, False)})
    for s in other_subs:
        txt = str(s.get("text", "")).strip()[:240]
        if not txt:
            continue
        k = txt.lower()
        if k not in seen:
            seen.add(k)
            merged.append({"text": txt, "done": bool(s.get("done", False))})
    return merged[:12]


def record_tombstone(conn: sqlite3.Connection, entity_type: str, entity_id: str, deleted_at: str | None = None) -> None:
    if not entity_type or not entity_id:
        return
    now = utc_iso()
    ts = _clamped_iso(deleted_at, now)
    conn.execute(
        """INSERT INTO sync_tombstones (entity_type, entity_id, deleted_at)
           VALUES (?, ?, ?)
           ON CONFLICT(entity_type, entity_id) DO UPDATE SET
             deleted_at = CASE WHEN excluded.deleted_at > sync_tombstones.deleted_at THEN excluded.deleted_at ELSE sync_tombstones.deleted_at END""",
        (entity_type, str(entity_id), ts),
    )


def _load_tombstones(conn: sqlite3.Connection) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    for row in conn.execute("SELECT entity_type, entity_id, deleted_at FROM sync_tombstones").fetchall():
        out.setdefault(row["entity_type"], {})[row["entity_id"]] = row["deleted_at"]
    return out


def _ingest_client_tombstones(conn: sqlite3.Connection, raw_tombs: Any) -> dict[str, dict[str, str]]:
    if isinstance(raw_tombs, dict):
        for etype, items in raw_tombs.items():
            if not isinstance(items, list):
                continue
            for item in items:
                if isinstance(item, dict) and item.get("id"):
                    record_tombstone(conn, str(etype), str(item["id"]), str(item.get("deleted_at") or utc_iso()))
                elif isinstance(item, str) and item.strip():
                    record_tombstone(conn, str(etype), item.strip(), utc_iso())
    return _load_tombstones(conn)


def _export_tombstones_list(tombs: dict[str, dict[str, str]]) -> dict[str, list[dict[str, str]]]:
    return {
        etype: [{"id": eid, "deleted_at": ts} for eid, ts in id_map.items()]
        for etype, id_map in tombs.items()
    }


def _row_ts(row: sqlite3.Row) -> float:
    keys = row.keys()
    upd = row["updated_at"] if "updated_at" in keys else None
    crt = row["created_at"] if "created_at" in keys else None
    return _ts_val(upd or crt)


def merge_client_state(
    conn: sqlite3.Connection,
    payload: dict[str, Any],
    *,
    get_or_create_profile,
    profile_to_dict,
    rule_to_dict,
    task_to_dict,
    focus_to_dict,
    checkin_to_dict,
    care_to_dict,
    routine_to_dict,
    med_to_dict,
    med_log_to_dict,
    validate_difficulties,
    clean_substeps_input,
    valid_styles: set[str],
    valid_themes: set[str],
    valid_rule_types: set[str],
    valid_task_status: set[str],
    valid_energy: set[str],
) -> dict[str, Any]:
    """Deterministic hardened bidirectional merge with safe coercion, clock-skew guard & substep union."""
    now = utc_iso()
    stats = {"pushed_to_server": 0, "deleted_on_server": 0, "merged_records": 0}
    tombs = _ingest_client_tombstones(conn, payload.get("tombstones"))

    # 1) Profile merge (clamped LWW by updated_at; onboarding_completed is sticky True)
    srv_prof = get_or_create_profile(conn)
    c_prof = payload.get("profile")
    if isinstance(c_prof, dict):
        srv_ts = _ts_val(srv_prof["updated_at"])
        cli_ts = _clamped_ts_val(c_prof.get("updated_at"))
        cli_onb = bool(c_prof.get("onboarding_completed"))
        srv_onb = bool(srv_prof["onboarding_completed"])
        if cli_ts > srv_ts or (cli_onb and not srv_onb):
            theme = str(c_prof.get("theme_mode") or srv_prof["theme_mode"] or "light")
            if theme not in valid_themes:
                theme = "light"
            style = str(c_prof.get("support_style") or srv_prof["support_style"] or "gentle")
            if style not in valid_styles:
                style = "gentle"
            try:
                main_d = validate_difficulties(c_prof.get("main_difficulties"), ["starting"])
            except Exception:
                main_d = ["starting"]
            try:
                act_d = validate_difficulties(c_prof.get("active_difficulties"), [])
            except Exception:
                act_d = []
            conn.execute(
                """UPDATE user_profile SET
                   display_name=?, main_difficulties=?, active_difficulties=?, support_style=?,
                   preferred_focus_minutes=?, preferred_start_hour=?, reminder_enabled=?,
                   ai_support_enabled=?, low_battery_mode=?, drift_nudge_minutes=?,
                   focus_leave_nudge_sec=?, theme_mode=?, digital_wellbeing_enabled=?,
                   watch_sync_enabled=?, onboarding_completed=?, updated_at=? WHERE id=1""",
                (
                    str(c_prof.get("display_name") or srv_prof["display_name"])[:80],
                    json.dumps(main_d, ensure_ascii=False),
                    json.dumps(act_d, ensure_ascii=False),
                    style,
                    _safe_int(c_prof.get("preferred_focus_minutes"), int(srv_prof["preferred_focus_minutes"] or 15), 5, 60),
                    _safe_int(c_prof.get("preferred_start_hour"), int(srv_prof["preferred_start_hour"] or 9), 0, 23),
                    1 if c_prof.get("reminder_enabled", bool(srv_prof["reminder_enabled"])) else 0,
                    1 if c_prof.get("ai_support_enabled", bool(srv_prof["ai_support_enabled"])) else 0,
                    1 if c_prof.get("low_battery_mode", bool(srv_prof["low_battery_mode"])) else 0,
                    _safe_int(c_prof.get("drift_nudge_minutes"), 10, 0, 45),
                    _safe_int(c_prof.get("focus_leave_nudge_sec"), 45, 0, 300),
                    theme,
                    1 if c_prof.get("digital_wellbeing_enabled", True) else 0,
                    1 if c_prof.get("watch_sync_enabled", True) else 0,
                    1 if (cli_onb or srv_onb) else 0,
                    _clamped_iso(c_prof.get("updated_at"), now),
                ),
            )
            stats["pushed_to_server"] += 1

    def _apply_server_tombstones(table: str, etype: str) -> None:
        tmap = tombs.get(etype, {})
        if not tmap:
            return
        rows = conn.execute(f"SELECT * FROM {table}").fetchall()
        for r in rows:
            del_ts = tmap.get(r["id"])
            if del_ts and _clamped_ts_val(del_ts) >= _row_ts(r):
                if table == "tasks":
                    conn.execute("UPDATE tasks SET parent_id=NULL WHERE parent_id=?", (r["id"],))
                    conn.execute("UPDATE focus_sessions SET task_id=NULL WHERE task_id=?", (r["id"],))
                    conn.execute("UPDATE task_events SET task_id=NULL WHERE task_id=?", (r["id"],))
                elif table == "medication_reminders":
                    conn.execute("DELETE FROM medication_logs WHERE medication_id=?", (r["id"],))
                conn.execute(f"DELETE FROM {table} WHERE id=?", (r["id"],))
                stats["deleted_on_server"] += 1

    # 2) Rules (LWW by updated_at)
    _apply_server_tombstones("user_rules", "rules")
    srv_rules = {r["id"]: r for r in conn.execute("SELECT * FROM user_rules").fetchall()}
    for r in (payload.get("rules") or []):
        if not isinstance(r, dict) or not str(r.get("text", "")).strip():
            continue
        rid = str(r.get("id") or uuid4())[:36]
        c_upd_raw = r.get("updated_at") or r.get("created_at")
        c_ts = _clamped_ts_val(c_upd_raw)
        c_upd = _clamped_iso(c_upd_raw, now)
        del_ts = tombs.get("rules", {}).get(rid)
        if del_ts and _clamped_ts_val(del_ts) >= c_ts:
            continue
        rtype = str(r.get("rule_type", "prefer")) if r.get("rule_type") in valid_rule_types else "prefer"
        txt = str(r["text"]).strip()[:280]
        en = 1 if r.get("enabled", True) else 0
        cat = str(r.get("created_at") or now)[:40]
        if rid not in srv_rules:
            conn.execute(
                "INSERT INTO user_rules (id, rule_type, text, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (rid, rtype, txt, en, cat, c_upd),
            )
            stats["pushed_to_server"] += 1
        elif c_ts > _row_ts(srv_rules[rid]):
            conn.execute(
                "UPDATE user_rules SET rule_type=?, text=?, enabled=?, updated_at=? WHERE id=?",
                (rtype, txt, en, c_upd, rid),
            )
            stats["pushed_to_server"] += 1

    # 3) Tasks (LWW by updated_at + Substep Union Merge + Safe Coercion)
    _apply_server_tombstones("tasks", "tasks")
    srv_tasks = {t["id"]: t for t in conn.execute("SELECT * FROM tasks").fetchall()}
    for t in (payload.get("tasks") or []):
        if not isinstance(t, dict) or not str(t.get("title", "")).strip():
            continue
        tid = str(t.get("id") or uuid4())[:36]
        c_upd_raw = t.get("updated_at") or t.get("created_at")
        c_ts_clamped = _clamped_ts_val(c_upd_raw)
        c_upd = _clamped_iso(c_upd_raw, now)
        del_ts = tombs.get("tasks", {}).get(tid)
        if del_ts and _clamped_ts_val(del_ts) >= c_ts_clamped:
            continue
        try:
            subs = clean_substeps_input(t.get("substeps", [])) if isinstance(t.get("substeps"), list) else []
        except Exception:
            subs = []
        status = str(t.get("status", "inbox")) if t.get("status") in valid_task_status else "inbox"
        energy = str(t.get("energy_level", "medium")) if t.get("energy_level") in valid_energy else "medium"
        title = str(t["title"]).strip()[:240]
        notes = str(t.get("notes", ""))[:5000]
        cat = str(t.get("category", "personal"))[:48]
        prio = _safe_int(t.get("priority"), 2, 1, 3)
        est = _safe_int(t.get("estimated_minutes"), 15, 1, 600)
        due_at = _clamp_opt_str(t.get("due_at"), 40)
        scheduled_at = _clamp_opt_str(t.get("scheduled_at"), 40)
        nstep = str(t.get("next_step", ""))[:400]
        s_cnt = _safe_int(t.get("start_count"), 0, 0, 100000)
        p_cnt = _safe_int(t.get("postpone_count"), 0, 0, 100000)
        c_at = str(t.get("created_at") or now)[:40]
        comp_at = _clamp_opt_str(t.get("completed_at"), 40)

        if tid not in srv_tasks:
            conn.execute(
                """INSERT INTO tasks
                (id, title, notes, category, status, priority, estimated_minutes, energy_level,
                 due_at, scheduled_at, next_step, substeps_json, parent_id, start_count,
                 postpone_count, created_at, updated_at, completed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)""",
                (tid, title, notes, cat, status, prio, est, energy, due_at, scheduled_at, nstep, json.dumps(subs, ensure_ascii=False), s_cnt, p_cnt, c_at, c_upd, comp_at),
            )
            stats["pushed_to_server"] += 1
        else:
            existing_row = srv_tasks[tid]
            try:
                srv_subs = json.loads(existing_row["substeps_json"] or "[]")
                if not isinstance(srv_subs, list):
                    srv_subs = []
            except Exception:
                srv_subs = []
            s_ts = _ts_val(existing_row["updated_at"])
            if c_ts_clamped > s_ts:
                merged_subs = _merge_substeps_union(subs, srv_subs)
                merged_notes = notes if notes.strip() else (existing_row["notes"] or "")
                conn.execute(
                    """UPDATE tasks SET
                       title=?, notes=?, category=?, status=?, priority=?, estimated_minutes=?, energy_level=?,
                       due_at=?, scheduled_at=?, next_step=?, substeps_json=?,
                       start_count=?, postpone_count=?, updated_at=?, completed_at=?
                       WHERE id=?""",
                    (
                        title, merged_notes, cat, status, prio, est, energy,
                        due_at, scheduled_at, nstep,
                        json.dumps(merged_subs, ensure_ascii=False),
                        max(s_cnt, int(existing_row["start_count"] or 0)),
                        max(p_cnt, int(existing_row["postpone_count"] or 0)),
                        c_upd, comp_at, tid,
                    ),
                )
                stats["pushed_to_server"] += 1
            else:
                merged_subs = _merge_substeps_union(srv_subs, subs)
                merged_notes = (existing_row["notes"] or "") if (existing_row["notes"] or "").strip() else notes
                merged_start = max(s_cnt, int(existing_row["start_count"] or 0))
                merged_postpone = max(p_cnt, int(existing_row["postpone_count"] or 0))
                if (
                    merged_subs != srv_subs
                    or merged_notes != (existing_row["notes"] or "")
                    or merged_start != int(existing_row["start_count"] or 0)
                    or merged_postpone != int(existing_row["postpone_count"] or 0)
                ):
                    conn.execute(
                        "UPDATE tasks SET notes=?, substeps_json=?, start_count=?, postpone_count=?, updated_at=? WHERE id=?",
                        (merged_notes, json.dumps(merged_subs, ensure_ascii=False), merged_start, merged_postpone, now, tid),
                    )
                    stats["pushed_to_server"] += 1

    valid_task_ids = {r["id"] for r in conn.execute("SELECT id FROM tasks").fetchall()}

    # 4) Routines (LWW by updated_at + Strict HH:MM & Weekdays validation)
    _apply_server_tombstones("routines", "routines")
    srv_routines = {r["id"]: r for r in conn.execute("SELECT * FROM routines").fetchall()}
    for r in (payload.get("routines") or []):
        if not isinstance(r, dict) or not str(r.get("title", "")).strip():
            continue
        rid = str(r.get("id") or uuid4())[:36]
        c_upd_raw = r.get("updated_at") or r.get("created_at")
        c_ts = _clamped_ts_val(c_upd_raw)
        c_upd = _clamped_iso(c_upd_raw, now)
        del_ts = tombs.get("routines", {}).get(rid)
        if del_ts and _clamped_ts_val(del_ts) >= c_ts:
            continue
        times_j = json.dumps(_sanitize_times(r.get("times")))
        days_j = json.dumps(_sanitize_weekdays(r.get("weekdays")))
        title = str(r["title"]).strip()[:160]
        details = str(r.get("details", ""))[:1000]
        cat = str(r.get("category", "personal"))[:40]
        en = 1 if r.get("enabled", True) else 0
        if rid not in srv_routines:
            conn.execute(
                "INSERT INTO routines (id, title, details, category, times_json, weekdays_json, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (rid, title, details, cat, times_j, days_j, en, str(r.get("created_at") or now)[:40], c_upd),
            )
            stats["pushed_to_server"] += 1
        elif c_ts > _row_ts(srv_routines[rid]):
            conn.execute(
                "UPDATE routines SET title=?, details=?, category=?, times_json=?, weekdays_json=?, enabled=?, updated_at=? WHERE id=?",
                (title, details, cat, times_j, days_j, en, c_upd, rid),
            )
            stats["pushed_to_server"] += 1

    # 5) Medications (LWW by updated_at + Strict HH:MM & Weekdays validation)
    _apply_server_tombstones("medication_reminders", "medications")
    srv_meds = {m["id"]: m for m in conn.execute("SELECT * FROM medication_reminders").fetchall()}
    for m in (payload.get("medications") or []):
        if not isinstance(m, dict) or not str(m.get("name", "")).strip():
            continue
        mid = str(m.get("id") or uuid4())[:36]
        c_upd_raw = m.get("updated_at") or m.get("created_at")
        c_ts = _clamped_ts_val(c_upd_raw)
        c_upd = _clamped_iso(c_upd_raw, now)
        del_ts = tombs.get("medications", {}).get(mid)
        if del_ts and _clamped_ts_val(del_ts) >= c_ts:
            continue
        times_j = json.dumps(_sanitize_times(m.get("times")))
        days_j = json.dumps(_sanitize_weekdays(m.get("weekdays")))
        name = str(m["name"]).strip()[:160]
        instr = str(m.get("prescribed_instructions", ""))[:1000]
        trans = 1 if m.get("transition_enabled", True) else 0
        en = 1 if m.get("enabled", True) else 0
        if mid not in srv_meds:
            conn.execute(
                """INSERT INTO medication_reminders
                (id, name, prescribed_instructions, times_json, weekdays_json, transition_enabled, enabled, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (mid, name, instr, times_j, days_j, trans, en, str(m.get("created_at") or now)[:40], c_upd),
            )
            stats["pushed_to_server"] += 1
        elif c_ts > _row_ts(srv_meds[mid]):
            conn.execute(
                """UPDATE medication_reminders SET name=?, prescribed_instructions=?, times_json=?, weekdays_json=?, transition_enabled=?, enabled=?, updated_at=? WHERE id=?""",
                (name, instr, times_j, days_j, trans, en, c_upd, mid),
            )
            stats["pushed_to_server"] += 1

    valid_med_ids = {r["id"] for r in conn.execute("SELECT id FROM medication_reminders").fetchall()}

    # 6) Append-only logs (safe coercion everywhere)
    srv_ml_ids = {r["id"] for r in conn.execute("SELECT id FROM medication_logs").fetchall()}
    for ml in (payload.get("medication_logs") or []):
        if not isinstance(ml, dict) or ml.get("medication_id") not in valid_med_ids:
            continue
        lid = str(ml.get("id") or uuid4())[:36]
        if lid in srv_ml_ids:
            continue
        st_raw = str(ml.get("scheduled_time", "09:00")).strip()
        stime = st_raw if _HHMM_RE.match(st_raw) else "09:00"
        conn.execute(
            "INSERT INTO medication_logs (id, medication_id, scheduled_time, action, logged_at) VALUES (?, ?, ?, ?, ?)",
            (lid, ml["medication_id"], stime, str(ml.get("action", "taken"))[:16], str(ml.get("logged_at") or now)[:40]),
        )
        srv_ml_ids.add(lid)
        stats["pushed_to_server"] += 1

    srv_focus = {r["id"]: r for r in conn.execute("SELECT * FROM focus_sessions").fetchall()}
    for s in (payload.get("focus_sessions") or []):
        if not isinstance(s, dict):
            continue
        sid = str(s.get("id") or uuid4())[:36]
        tid = s.get("task_id") if s.get("task_id") in valid_task_ids else None
        planned = _safe_int(s.get("planned_minutes"), 15, 1, 180)
        actual = _safe_opt_int(s.get("actual_minutes"), 0, 600)
        drift = _safe_int(s.get("drift_count"), 0, 0, 100)
        if sid not in srv_focus:
            conn.execute(
                """INSERT INTO focus_sessions
                (id, task_id, planned_minutes, actual_minutes, started_at, ended_at, outcome, barrier, drift_count, note)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (sid, tid, planned, actual, str(s.get("started_at") or now)[:40], _clamp_opt_str(s.get("ended_at"), 40), str(s.get("outcome", "completed"))[:32], str(s.get("barrier", ""))[:80], drift, str(s.get("note", ""))[:1000]),
            )
            stats["pushed_to_server"] += 1
        elif s.get("ended_at") and not srv_focus[sid]["ended_at"]:
            conn.execute(
                "UPDATE focus_sessions SET actual_minutes=?, ended_at=?, outcome=?, barrier=?, drift_count=?, note=? WHERE id=?",
                (actual if actual is not None else 1, str(s["ended_at"])[:40], str(s.get("outcome", "completed"))[:32], str(s.get("barrier", ""))[:80], drift, str(s.get("note", ""))[:1000], sid),
            )
            stats["pushed_to_server"] += 1

    srv_chk_ids = {r["id"] for r in conn.execute("SELECT id FROM checkins").fetchall()}
    for c in (payload.get("checkins") or []):
        if not isinstance(c, dict):
            continue
        cid = str(c.get("id") or uuid4())[:36]
        if cid in srv_chk_ids:
            continue
        conn.execute(
            "INSERT INTO checkins (id, energy, mood, difficulty, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (cid, _safe_int(c.get("energy"), 3, 1, 5), _safe_int(c.get("mood"), 3, 1, 5), str(c.get("difficulty", ""))[:80], str(c.get("note", ""))[:2000], str(c.get("created_at") or now)[:40]),
        )
        srv_chk_ids.add(cid)
        stats["pushed_to_server"] += 1

    srv_care_ids = {r["id"] for r in conn.execute("SELECT id FROM care_checkins").fetchall()}
    for c in (payload.get("care_checkins") or []):
        if not isinstance(c, dict):
            continue
        cid = str(c.get("id") or uuid4())[:36]
        if cid in srv_care_ids:
            continue
        ate = None if c.get("ate_recently") is None else (1 if bool(c["ate_recently"]) else 0)
        water = None if c.get("drank_water") is None else (1 if bool(c["drank_water"]) else 0)
        sleep_h = _safe_opt_int(c.get("sleep_hours"), 0, 24)
        conn.execute(
            "INSERT INTO care_checkins (id, mood_state, ate_recently, drank_water, sleep_hours, effect_change, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, str(c.get("mood_state", "steady"))[:32], ate, water, sleep_h, str(c.get("effect_change", "none"))[:32], str(c.get("note", ""))[:2000], str(c.get("created_at") or now)[:40]),
        )
        srv_care_ids.add(cid)
        stats["pushed_to_server"] += 1

    srv_sup = {r["id"]: r for r in conn.execute("SELECT * FROM support_logs").fetchall()}
    for sh in (payload.get("support_logs") or payload.get("support_history") or []):
        if not isinstance(sh, dict):
            continue
        sid = str(sh.get("id") or uuid4())[:36]
        helpful = None if sh.get("helpful") is None else (1 if bool(sh["helpful"]) else 0)
        if sid not in srv_sup:
            conn.execute(
                """INSERT INTO support_logs
                (id, selected_difficulty, support_style, approach_key, used_ai, reflection, one_step, optional_followup, personalized_note, helpful, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (sid, str(sh.get("selected_difficulty", "other"))[:40], str(sh.get("support_style", "gentle"))[:32], str(sh.get("approach_key", "small_step"))[:48], 1 if sh.get("used_ai") else 0, str(sh.get("reflection", ""))[:600], str(sh.get("one_step", ""))[:600], str(sh.get("optional_followup", ""))[:500], str(sh.get("personalized_note", ""))[:400], helpful, str(sh.get("created_at") or now)[:40]),
            )
            stats["pushed_to_server"] += 1
        elif helpful is not None and srv_sup[sid]["helpful"] is None:
            conn.execute("UPDATE support_logs SET helpful=? WHERE id=?", (helpful, sid))
            stats["pushed_to_server"] += 1

    srv_ev_ids = {r["id"] for r in conn.execute("SELECT id FROM task_events").fetchall()}
    for ev in (payload.get("task_events") or []):
        if not isinstance(ev, dict) or not ev.get("event_type"):
            continue
        eid = str(ev.get("id") or uuid4())[:36]
        if eid in srv_ev_ids:
            continue
        tid = ev.get("task_id") if ev.get("task_id") in valid_task_ids else None
        conn.execute(
            "INSERT INTO task_events (id, task_id, event_type, created_at) VALUES (?, ?, ?, ?)",
            (eid, tid, str(ev["event_type"])[:24], str(ev.get("created_at") or now)[:40]),
        )
        srv_ev_ids.add(eid)

    # 7) Digital Wellbeing usage (safe clamped numbers)
    for u in (payload.get("app_usage_logs") or []):
        if not isinstance(u, dict) or not str(u.get("app_name", "")).strip() or not u.get("log_date"):
            continue
        ldate = str(u["log_date"]).strip()[:10]
        if not _DATE_RE.match(ldate):
            continue
        aname = str(u["app_name"]).strip()[:80]
        mins = _safe_int(u.get("minutes"), 0, 0, 1440)
        late = _safe_int(u.get("late_night_minutes"), 0, 0, 600)
        cat = str(u.get("category", "social"))[:32]
        src = str(u.get("source", "sync"))[:24]
        upd = _clamped_iso(u.get("updated_at"), now)
        ex = conn.execute("SELECT * FROM app_usage_logs WHERE log_date=? AND LOWER(app_name)=LOWER(?)", (ldate, aname)).fetchone()
        if not ex:
            conn.execute(
                "INSERT INTO app_usage_logs (id, log_date, app_name, category, minutes, late_night_minutes, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (str(u.get("id") or uuid4())[:36], ldate, aname, cat, mins, late, src, upd),
            )
            stats["pushed_to_server"] += 1
        elif mins > int(ex["minutes"] or 0) or _clamped_ts_val(upd) > _ts_val(ex["updated_at"]):
            conn.execute(
                "UPDATE app_usage_logs SET minutes=?, late_night_minutes=?, category=?, source=?, updated_at=? WHERE id=?",
                (max(mins, int(ex["minutes"] or 0)), max(late, int(ex["late_night_minutes"] or 0)), cat, src, upd, ex["id"]),
            )
            stats["pushed_to_server"] += 1

    # 8) App Limits (LWW by updated_at + tombstones)
    _apply_server_tombstones("app_limits", "app_limits")
    for lim in (payload.get("app_limits") or []):
        if not isinstance(lim, dict) or not str(lim.get("app_name", "")).strip():
            continue
        lid = str(lim.get("id") or uuid4())[:36]
        aname = str(lim["app_name"]).strip()[:80]
        c_upd_raw = lim.get("updated_at") or lim.get("created_at")
        c_ts = _clamped_ts_val(c_upd_raw)
        c_upd = _clamped_iso(c_upd_raw, now)
        del_ts = tombs.get("app_limits", {}).get(lid)
        if del_ts and _clamped_ts_val(del_ts) >= c_ts:
            continue
        lim_min = _safe_int(lim.get("daily_limit_minutes"), 30, 5, 480)
        en = 1 if lim.get("enabled", True) else 0
        ex = conn.execute("SELECT * FROM app_limits WHERE LOWER(app_name)=LOWER(?)", (aname,)).fetchone()
        if not ex:
            conn.execute(
                "INSERT INTO app_limits (id, app_name, daily_limit_minutes, mode, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (lid, aname, lim_min, str(lim.get("mode", "gentle_nudge"))[:24], en, str(lim.get("created_at") or now)[:40], c_upd),
            )
            stats["pushed_to_server"] += 1
        elif c_ts > _row_ts(ex):
            conn.execute(
                "UPDATE app_limits SET daily_limit_minutes=?, enabled=?, updated_at=? WHERE id=?",
                (lim_min, en, c_upd, ex["id"]),
            )
            stats["pushed_to_server"] += 1

    # 9) Health Metrics (safe range clamping + field-level merge by metric_date)
    for hm in (payload.get("health_metrics") or []):
        if not isinstance(hm, dict) or not str(hm.get("metric_date", "")).strip():
            continue
        md = str(hm["metric_date"]).strip()[:10]
        if not _DATE_RE.match(md):
            continue
        upd = _clamped_iso(hm.get("updated_at"), now)
        sh = _safe_opt_float(hm.get("sleep_hours"), 0.0, 24.0)
        ss = _safe_opt_int(hm.get("sleep_score"), 0, 100)
        steps_v = _safe_opt_int(hm.get("steps"), 0, 200000)
        rhr = _safe_opt_int(hm.get("resting_hr"), 30, 220)
        stress = _safe_opt_int(hm.get("stress_score"), 0, 100)
        hrv = _safe_opt_int(hm.get("hrv_ms"), 5, 300)
        act_m = _safe_opt_int(hm.get("active_minutes"), 0, 1440)
        ex = conn.execute("SELECT * FROM health_metrics WHERE metric_date=?", (md,)).fetchone()
        if not ex:
            conn.execute(
                """INSERT INTO health_metrics
                (id, metric_date, sleep_hours, sleep_score, steps, resting_hr, stress_score, hrv_ms, active_minutes, source, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (str(hm.get("id") or uuid4())[:36], md, sh, ss, steps_v, rhr, stress, hrv, act_m, str(hm.get("source", "sync"))[:24], upd),
            )
            stats["pushed_to_server"] += 1
        else:
            cli_newer = _clamped_ts_val(upd) >= _ts_val(ex["updated_at"])
            def _pick(cv, sv):
                if cv is None:
                    return sv
                return cv if (sv is None or cli_newer) else sv
            merged_steps = max(steps_v, int(ex["steps"])) if (steps_v is not None and ex["steps"] is not None) else _pick(steps_v, ex["steps"])
            conn.execute(
                """UPDATE health_metrics SET
                   sleep_hours=?, sleep_score=?, steps=?, resting_hr=?, stress_score=?,
                   hrv_ms=?, active_minutes=?, updated_at=? WHERE id=?""",
                (
                    _pick(sh, ex["sleep_hours"]), _pick(ss, ex["sleep_score"]),
                    merged_steps, _pick(rhr, ex["resting_hr"]), _pick(stress, ex["stress_score"]),
                    _pick(hrv, ex["hrv_ms"]), _pick(act_m, ex["active_minutes"]),
                    upd if cli_newer else ex["updated_at"], ex["id"],
                ),
            )
            stats["pushed_to_server"] += 1

    prof_row = get_or_create_profile(conn)
    prof_dict = profile_to_dict(prof_row)
    prof_dict["updated_at"] = prof_row["updated_at"]

    merged = {
        "profile": prof_dict,
        "rules": [rule_to_dict(r) for r in conn.execute("SELECT * FROM user_rules ORDER BY created_at DESC").fetchall()],
        "tasks": [task_to_dict(t) for t in conn.execute("SELECT * FROM tasks ORDER BY created_at DESC").fetchall()],
        "task_events": [dict(r) for r in conn.execute("SELECT * FROM task_events ORDER BY created_at DESC LIMIT 500").fetchall()],
        "focus_sessions": [focus_to_dict(s) for s in conn.execute("SELECT * FROM focus_sessions ORDER BY started_at DESC").fetchall()],
        "checkins": [checkin_to_dict(c) for c in conn.execute("SELECT * FROM checkins ORDER BY created_at DESC").fetchall()],
        "care_checkins": [care_to_dict(c) for c in conn.execute("SELECT * FROM care_checkins ORDER BY created_at DESC").fetchall()],
        "routines": [routine_to_dict(r) for r in conn.execute("SELECT * FROM routines ORDER BY title ASC").fetchall()],
        "medications": [med_to_dict(m) for m in conn.execute("SELECT * FROM medication_reminders ORDER BY name ASC").fetchall()],
        "medication_logs": [med_log_to_dict(m) for m in conn.execute("SELECT * FROM medication_logs ORDER BY logged_at DESC").fetchall()],
        "support_logs": [
            {
                **dict(r),
                "used_ai": bool(r["used_ai"]),
                "helpful": None if r["helpful"] is None else bool(r["helpful"]),
            }
            for r in conn.execute("SELECT * FROM support_logs ORDER BY created_at DESC LIMIT 200").fetchall()
        ],
        "app_usage_logs": [dict(r) for r in conn.execute("SELECT * FROM app_usage_logs ORDER BY log_date DESC, minutes DESC").fetchall()],
        "app_limits": [
            {**dict(r), "enabled": bool(r["enabled"]), "updated_at": r["updated_at"] or r["created_at"]}
            for r in conn.execute("SELECT * FROM app_limits ORDER BY app_name ASC").fetchall()
        ],
        "health_metrics": [dict(r) for r in conn.execute("SELECT * FROM health_metrics ORDER BY metric_date DESC").fetchall()],
        "tombstones": _export_tombstones_list(tombs),
    }
    stats["merged_records"] = len(merged["tasks"]) + len(merged["routines"]) + len(merged["medications"]) + len(merged["health_metrics"])
    return {
        "synced": True,
        "server_time": now,
        "stats": stats,
        "merged": merged,
    }
