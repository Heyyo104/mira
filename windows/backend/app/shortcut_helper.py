from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

from .config import is_frozen


def _ps_escape(val: str) -> str:
    return val.replace("'", "''")


def _get_windows_desktop() -> Path | None:
    if os.name != "nt":
        return None
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode == 0 and res.stdout.strip():
            p = Path(res.stdout.strip())
            if p.is_dir():
                return p
    except Exception:
        pass
    home = Path.home()
    for cand in (home / "Desktop", home / "OneDrive" / "Desktop", home / "OneDrive" / "Masaüstü"):
        if cand.is_dir():
            return cand
    return None


def desktop_shortcut_exists() -> bool:
    desk = _get_windows_desktop()
    return bool(desk and (desk / "MIRA.lnk").is_file())


def desktop_shortcut_matches_root(project_root: Path | None = None) -> bool:
    if os.name != "nt":
        return False
    desk = _get_windows_desktop()
    if not desk:
        return False
    lnk = desk / "MIRA.lnk"
    if not lnk.is_file():
        return False

    ps_script = (
        "$ws = New-Object -ComObject WScript.Shell; "
        f"$sc = $ws.CreateShortcut('{_ps_escape(str(lnk))}'); "
        "Write-Output ($sc.TargetPath + '|' + $sc.WorkingDirectory + '|' + $sc.Arguments)"
    )
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if res.returncode != 0:
            return False
        parts = res.stdout.strip().split("|", 2)
        if len(parts) != 3:
            return False
        target_raw, wd_raw, args_raw = parts
        if is_frozen():
            exe = Path(sys.executable).resolve()
            return bool(target_raw.strip()) and Path(target_raw.strip()).resolve() == exe
        root = (project_root or Path(__file__).resolve().parents[2]).resolve()
        starter = (root / "start_mira.py").resolve()
        wd_ok = Path(wd_raw.strip()).resolve() == root if wd_raw.strip() else False
        arg_clean = args_raw.strip().strip('"').strip("'")
        arg_ok = Path(arg_clean).resolve() == starter if arg_clean else False
        return wd_ok and arg_ok
    except Exception:
        return False


def create_desktop_shortcut(project_root: Path | None = None) -> tuple[bool, str]:
    if os.name != "nt":
        return False, "Masaüstü kısayolu otomatik oluşturma yalnızca Windows içindir."

    existed = desktop_shortcut_exists()
    if is_frozen():
        exe = Path(sys.executable).resolve()
        target_path = str(exe)
        arguments = ""
        work_dir = str(exe.parent)
        targets_expr = "@((Join-Path $desk 'MIRA.lnk'))"
    else:
        root = (project_root or Path(__file__).resolve().parents[2]).resolve()
        starter = root / "start_mira.py"
        if not starter.is_file():
            return False, "start_mira.py dosyası bulunamadı."
        target_path = str(Path(sys.executable).resolve())
        arguments = f'"{starter}"'
        work_dir = str(root)
        local_lnk = root / "MIRA_Ac.lnk"
        targets_expr = "@((Join-Path $desk 'MIRA.lnk'), '" + _ps_escape(str(local_lnk)) + "')"

    ps_script = (
        "$ws = New-Object -ComObject WScript.Shell; "
        "$desk = [Environment]::GetFolderPath('Desktop'); "
        f"$targets = {targets_expr}; "
        "foreach ($lnk in $targets) { "
        "  $sc = $ws.CreateShortcut($lnk); "
        f"  $sc.TargetPath = '{_ps_escape(target_path)}'; "
        f"  $sc.Arguments = '{_ps_escape(arguments)}'; "
        f"  $sc.WorkingDirectory = '{_ps_escape(work_dir)}'; "
        "  $sc.WindowStyle = 7; "
        "  $sc.Description = 'MIRA v1.9 — DEHB Gunluk Destek Uygulamasi'; "
        "  $sc.Save(); "
        "} "
        "Write-Output (Join-Path $desk 'MIRA.lnk')"
    )
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if res.returncode == 0:
            path_out = res.stdout.strip() or "Masaüstü\\MIRA.lnk"
            verb = "güncellendi (v1.9)" if existed else "oluşturuldu"
            return True, f"Masaüstündeki 'MIRA' kısayolu {verb} ({path_out}). Artık çift tıklayarak açabilirsin."
        return False, f"Kısayol oluşturulamadı: {(res.stderr or '').strip()[:160]}"
    except Exception as exc:
        return False, f"Kısayol oluşturulamadı: {exc}"
