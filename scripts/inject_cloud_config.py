"""Injects Supabase config & optional Creator Support (Buy Me a Coffee) URLs into all 4 platforms."""
from __future__ import annotations

import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLOUD_TARGETS = [
    ROOT / "site" / "app" / "cloud-config.js",
    ROOT / "windows" / "web" / "cloud-config.js",
    ROOT / "android" / "app" / "src" / "main" / "assets" / "web" / "cloud-config.js",
    ROOT / "ios" / "MIRA" / "WebAssets" / "cloud-config.js",
]
SUPPORT_TARGETS = [
    ROOT / "site" / "app" / "support-config.js",
    ROOT / "windows" / "web" / "support-config.js",
    ROOT / "android" / "app" / "src" / "main" / "assets" / "web" / "support-config.js",
    ROOT / "ios" / "MIRA" / "WebAssets" / "support-config.js",
]


def inject_cloud() -> None:
    url = os.getenv("MIRA_SUPABASE_URL", "").strip().rstrip("/")
    anon = os.getenv("MIRA_SUPABASE_ANON_KEY", "").strip()
    if not url or not anon:
        print("[INFO] MIRA_SUPABASE_URL / MIRA_SUPABASE_ANON_KEY tanimli degil; mevcut cloud-config.js korundu.")
        return

    content = (
        "// Auto-generated during build/deploy from GitHub Secrets (safe public anon key; protected by Supabase RLS)\n"
        f"window.MIRA_CLOUD_CONFIG = {json.dumps({'supabaseUrl': url, 'supabaseAnonKey': anon}, ensure_ascii=False, indent=2)};\n"
    )
    for target in CLOUD_TARGETS:
        if target.parent.is_dir():
            target.write_text(content, encoding="utf-8")
            print(f"[OK] Updated {target.relative_to(ROOT)}")


def inject_creator_support() -> None:
    bmc = os.getenv("MIRA_BUYMEACOFFEE_URL", "").strip()
    sec = os.getenv("MIRA_SUPPORT_SECONDARY_URL", "").strip()
    sec_label = os.getenv("MIRA_SUPPORT_SECONDARY_LABEL", "Alternatif Destek").strip() or "Alternatif Destek"
    if not bmc and not sec:
        print("[INFO] MIRA_BUYMEACOFFEE_URL tanimli degil; mevcut support-config.js korundu.")
        return

    cfg = {
        "buyMeACoffeeUrl": bmc,
        "secondaryUrl": sec,
        "secondaryLabel": sec_label,
        "intervalDays": 7,
    }
    content = (
        "// Auto-generated during build/deploy from GitHub Secrets\n"
        f"window.MIRA_CREATOR_SUPPORT = {json.dumps(cfg, ensure_ascii=False, indent=2)};\n"
    )
    for target in SUPPORT_TARGETS:
        if target.parent.is_dir():
            target.write_text(content, encoding="utf-8")
            print(f"[OK] Updated {target.relative_to(ROOT)}")


def main() -> None:
    inject_cloud()
    inject_creator_support()


if __name__ == "__main__":
    main()
