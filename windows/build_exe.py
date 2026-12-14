"""Builds standalone MIRA-Windows.exe via PyInstaller (used locally and in GitHub Actions)."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def generate_icon(ico_path: Path) -> bool:
    """Generate a crisp multi-resolution Windows .ico matching MİRA's brand icon."""
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return False

    size = 256
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Lilac rounded square background
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=64, fill=(164, 136, 245, 255))
    # Amber circle (top-left)
    draw.ellipse([54, 48, 118, 112], fill=(249, 191, 94, 255))
    # Dark rounded pill (top-right)
    draw.rounded_rectangle([130, 48, 202, 112], radius=24, fill=(20, 20, 24, 255))
    # White bottom pill
    draw.rounded_rectangle([64, 136, 192, 200], radius=32, fill=(255, 255, 255, 255))

    img.save(ico_path, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    return ico_path.is_file()


def main() -> None:
    sep = ";" if os.name == "nt" else ":"
    ico_path = ROOT / "mira.ico"
    has_ico = generate_icon(ico_path)

    cmd = [
        sys.executable, "-m", "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--name", "MIRA-Windows",
        "--paths", str(ROOT / "backend"),
        "--add-data", f"{ROOT / 'web'}{sep}web",
        "--add-data", f"{ROOT / 'backend' / 'app' / 'data' / 'support_banks.json'}{sep}app/data",
        "--hidden-import", "app.server",
        "--hidden-import", "app.auth",
        "--hidden-import", "app.sync_engine",
        "--hidden-import", "app.cloud_sync",
        "--hidden-import", "app.ai",
        "--hidden-import", "app.db",
        "--hidden-import", "app.habit_engine",
        "--hidden-import", "app.wellbeing_engine",
        "--hidden-import", "app.safety",
        "--hidden-import", "app.shortcut_helper",
    ]
    if has_ico:
        cmd.extend(["--icon", str(ico_path)])
    cmd.append(str(ROOT / "start_mira.py"))

    print("Running PyInstaller:", " ".join(cmd))
    subprocess.run(cmd, cwd=str(ROOT), check=True)
    out_exe = ROOT / "dist" / ("MIRA-Windows.exe" if os.name == "nt" else "MIRA-Windows")
    print(f"Built successfully: {out_exe} ({out_exe.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
