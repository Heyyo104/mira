from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


def is_frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


def get_bundle_root() -> Path:
    """Read-only resource root (PyInstaller _MEIPASS when frozen, project folder otherwise)."""
    if is_frozen() and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)
    return Path(__file__).resolve().parents[2]


def get_data_dir() -> Path:
    """Writable persistent directory for mira.db and auth state (survives .exe restarts)."""
    if is_frozen():
        if os.name == "nt":
            base = Path(os.getenv("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
            target = base / "MIRA"
        else:
            target = Path.home() / ".mira"
        target.mkdir(parents=True, exist_ok=True)
        return target
    return Path(__file__).resolve().parents[1]


def _load_dotenv(env_path: Path) -> None:
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_DATA_DIR = get_data_dir()
if is_frozen():
    _EXE_DIR = Path(sys.executable).resolve().parent
    _load_dotenv(_EXE_DIR / ".env")
    _load_dotenv(_DATA_DIR / ".env")
else:
    _PROJECT_DIR = Path(__file__).resolve().parents[2]
    _load_dotenv(_PROJECT_DIR / ".env")
    _load_dotenv(_DATA_DIR / ".env")


@dataclass(frozen=True)
class Settings:
    api_host: str = os.getenv("MIRA_HOST", "0.0.0.0")
    api_port: int = int(os.getenv("MIRA_PORT", "8000"))
    db_path: str = os.getenv("MIRA_DB_PATH", str(_DATA_DIR / "mira.db"))
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
    api_token: str = os.getenv("MIRA_API_TOKEN", "").strip()
    require_auth_local: bool = os.getenv("MIRA_REQUIRE_AUTH_LOCAL", "0").strip().lower() in {"1", "true", "yes"}
    allowed_origins: str = os.getenv("MIRA_ALLOWED_ORIGINS", "").strip()
    supabase_url: str = os.getenv("MIRA_SUPABASE_URL", "").strip().rstrip("/")
    supabase_anon_key: str = os.getenv("MIRA_SUPABASE_ANON_KEY", "").strip()


settings = Settings()
