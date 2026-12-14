from __future__ import annotations

import logging
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from .config import settings

logger = logging.getLogger("mira.db")


def utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_dt(raw: str | None) -> datetime | None:
    if not raw:
        return None
    txt = str(raw).strip()
    if txt.endswith("Z"):
        txt = txt[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(txt)
    except ValueError:
        try:
            dt = datetime.strptime(txt[:19], "%Y-%m-%d %H:%M:%S")
        except ValueError:
            return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def get_db_path() -> Path:
    return Path(settings.db_path)


def connect(db_path: str | Path | None = None) -> sqlite3.Connection:
    path = Path(db_path) if db_path is not None else get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def db_session(db_path: str | Path | None = None) -> Iterator[sqlite3.Connection]:
    conn = connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS user_profile (
    id INTEGER PRIMARY KEY,
    display_name VARCHAR(80) NOT NULL DEFAULT 'Kullanıcı',
    main_difficulties TEXT NOT NULL DEFAULT '["starting"]',
    active_difficulties TEXT NOT NULL DEFAULT '[]',
    support_style VARCHAR(32) NOT NULL DEFAULT 'gentle',
    preferred_focus_minutes INTEGER NOT NULL DEFAULT 15,
    preferred_start_hour INTEGER NOT NULL DEFAULT 9,
    reminder_enabled BOOLEAN NOT NULL DEFAULT 0,
    ai_support_enabled BOOLEAN NOT NULL DEFAULT 0,
    low_battery_mode BOOLEAN NOT NULL DEFAULT 0,
    drift_nudge_minutes INTEGER NOT NULL DEFAULT 10,
    focus_leave_nudge_sec INTEGER NOT NULL DEFAULT 45,
    theme_mode VARCHAR(16) NOT NULL DEFAULT 'light',
    digital_wellbeing_enabled BOOLEAN NOT NULL DEFAULT 1,
    watch_sync_enabled BOOLEAN NOT NULL DEFAULT 1,
    onboarding_completed BOOLEAN NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_rules (
    id VARCHAR(36) PRIMARY KEY,
    rule_type VARCHAR(24) NOT NULL DEFAULT 'prefer',
    text VARCHAR(280) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS tasks (
    id VARCHAR(36) PRIMARY KEY,
    title VARCHAR(240) NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    category VARCHAR(48) NOT NULL DEFAULT 'personal',
    status VARCHAR(24) NOT NULL DEFAULT 'inbox',
    priority INTEGER NOT NULL DEFAULT 2,
    estimated_minutes INTEGER NOT NULL DEFAULT 15,
    energy_level VARCHAR(16) NOT NULL DEFAULT 'medium',
    due_at VARCHAR(40),
    scheduled_at VARCHAR(40),
    next_step VARCHAR(400) NOT NULL DEFAULT '',
    substeps_json TEXT NOT NULL DEFAULT '[]',
    parent_id VARCHAR(36) REFERENCES tasks(id) ON DELETE SET NULL,
    start_count INTEGER NOT NULL DEFAULT 0,
    postpone_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS task_events (
    id VARCHAR(36) PRIMARY KEY,
    task_id VARCHAR(36) REFERENCES tasks(id) ON DELETE SET NULL,
    event_type VARCHAR(24) NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS focus_sessions (
    id VARCHAR(36) PRIMARY KEY,
    task_id VARCHAR(36) REFERENCES tasks(id) ON DELETE SET NULL,
    planned_minutes INTEGER NOT NULL,
    actual_minutes INTEGER,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    outcome VARCHAR(32) NOT NULL DEFAULT 'in_progress',
    barrier VARCHAR(80) NOT NULL DEFAULT '',
    drift_count INTEGER NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS checkins (
    id VARCHAR(36) PRIMARY KEY,
    energy INTEGER NOT NULL,
    mood INTEGER NOT NULL,
    difficulty VARCHAR(80) NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS routines (
    id VARCHAR(36) PRIMARY KEY,
    title VARCHAR(160) NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    category VARCHAR(40) NOT NULL DEFAULT 'personal',
    times_json TEXT NOT NULL DEFAULT '["09:00"]',
    weekdays_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    enabled BOOLEAN NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS medication_reminders (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    prescribed_instructions TEXT NOT NULL DEFAULT '',
    times_json TEXT NOT NULL DEFAULT '["09:00"]',
    weekdays_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
    transition_enabled BOOLEAN NOT NULL DEFAULT 1,
    enabled BOOLEAN NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS medication_logs (
    id VARCHAR(36) PRIMARY KEY,
    medication_id VARCHAR(36) NOT NULL REFERENCES medication_reminders(id) ON DELETE CASCADE,
    scheduled_time VARCHAR(5) NOT NULL,
    action VARCHAR(16) NOT NULL,
    logged_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS care_checkins (
    id VARCHAR(36) PRIMARY KEY,
    mood_state VARCHAR(32) NOT NULL DEFAULT 'steady',
    ate_recently BOOLEAN,
    drank_water BOOLEAN,
    sleep_hours INTEGER,
    effect_change VARCHAR(32) NOT NULL DEFAULT 'none',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_logs (
    id VARCHAR(36) PRIMARY KEY,
    selected_difficulty VARCHAR(40) NOT NULL DEFAULT 'other',
    support_style VARCHAR(32) NOT NULL DEFAULT 'gentle',
    approach_key VARCHAR(48) NOT NULL DEFAULT 'small_step',
    used_ai BOOLEAN NOT NULL DEFAULT 0,
    reflection TEXT NOT NULL DEFAULT '',
    one_step TEXT NOT NULL DEFAULT '',
    optional_followup TEXT NOT NULL DEFAULT '',
    personalized_note TEXT NOT NULL DEFAULT '',
    helpful BOOLEAN,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_usage_logs (
    id VARCHAR(36) PRIMARY KEY,
    log_date VARCHAR(10) NOT NULL,
    app_name VARCHAR(80) NOT NULL,
    category VARCHAR(32) NOT NULL DEFAULT 'social',
    minutes INTEGER NOT NULL,
    late_night_minutes INTEGER NOT NULL DEFAULT 0,
    source VARCHAR(24) NOT NULL DEFAULT 'manual',
    updated_at TEXT NOT NULL,
    UNIQUE(log_date, app_name)
);

CREATE TABLE IF NOT EXISTS app_limits (
    id VARCHAR(36) PRIMARY KEY,
    app_name VARCHAR(80) NOT NULL UNIQUE,
    daily_limit_minutes INTEGER NOT NULL,
    mode VARCHAR(24) NOT NULL DEFAULT 'gentle_nudge',
    enabled BOOLEAN NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS health_metrics (
    id VARCHAR(36) PRIMARY KEY,
    metric_date VARCHAR(10) NOT NULL UNIQUE,
    sleep_hours REAL,
    sleep_score INTEGER,
    steps INTEGER,
    resting_hr INTEGER,
    stress_score INTEGER,
    hrv_ms INTEGER,
    active_minutes INTEGER,
    source VARCHAR(24) NOT NULL DEFAULT 'manual',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_tombstones (
    entity_type VARCHAR(32) NOT NULL,
    entity_id VARCHAR(64) NOT NULL,
    deleted_at TEXT NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS pet_companion (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    state_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
);
"""

_MIGRATIONS = [
    ("user_profile", "active_difficulties", "ALTER TABLE user_profile ADD COLUMN active_difficulties TEXT NOT NULL DEFAULT '[]'"),
    ("user_profile", "ai_support_enabled", "ALTER TABLE user_profile ADD COLUMN ai_support_enabled BOOLEAN NOT NULL DEFAULT 0"),
    ("user_profile", "low_battery_mode", "ALTER TABLE user_profile ADD COLUMN low_battery_mode BOOLEAN NOT NULL DEFAULT 0"),
    ("user_profile", "drift_nudge_minutes", "ALTER TABLE user_profile ADD COLUMN drift_nudge_minutes INTEGER NOT NULL DEFAULT 10"),
    ("user_profile", "focus_leave_nudge_sec", "ALTER TABLE user_profile ADD COLUMN focus_leave_nudge_sec INTEGER NOT NULL DEFAULT 45"),
    ("user_profile", "theme_mode", "ALTER TABLE user_profile ADD COLUMN theme_mode VARCHAR(16) NOT NULL DEFAULT 'light'"),
    ("user_profile", "digital_wellbeing_enabled", "ALTER TABLE user_profile ADD COLUMN digital_wellbeing_enabled BOOLEAN NOT NULL DEFAULT 1"),
    ("user_profile", "watch_sync_enabled", "ALTER TABLE user_profile ADD COLUMN watch_sync_enabled BOOLEAN NOT NULL DEFAULT 1"),
    ("tasks", "energy_level", "ALTER TABLE tasks ADD COLUMN energy_level VARCHAR(16) NOT NULL DEFAULT 'medium'"),
    ("tasks", "substeps_json", "ALTER TABLE tasks ADD COLUMN substeps_json TEXT NOT NULL DEFAULT '[]'"),
    ("focus_sessions", "drift_count", "ALTER TABLE focus_sessions ADD COLUMN drift_count INTEGER NOT NULL DEFAULT 0"),
    ("support_logs", "used_ai", "ALTER TABLE support_logs ADD COLUMN used_ai BOOLEAN NOT NULL DEFAULT 0"),
    ("user_rules", "updated_at", "ALTER TABLE user_rules ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"),
    ("routines", "updated_at", "ALTER TABLE routines ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"),
    ("medication_reminders", "updated_at", "ALTER TABLE medication_reminders ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"),
    ("app_limits", "updated_at", "ALTER TABLE app_limits ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''"),
]


def init_db(db_path: str | Path | None = None) -> None:
    with db_session(db_path) as conn:
        conn.executescript(_SCHEMA_SQL)
        for table_name, col_name, ddl in _MIGRATIONS:
            cols = {row["name"] for row in conn.execute(f"PRAGMA table_info({table_name})").fetchall()}
            if cols and col_name not in cols:
                logger.info("Migrating DB: adding %s.%s", table_name, col_name)
                conn.execute(ddl)
        for tbl_backfill in ("user_rules", "routines", "medication_reminders", "app_limits"):
            conn.execute(f"UPDATE {tbl_backfill} SET updated_at = created_at WHERE updated_at IS NULL OR updated_at = ''")
