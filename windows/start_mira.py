"""MİRA v2.11.0 Başlatıcı — Windows (.exe veya Python) + Güvenli Wi-Fi + Otomatik Eşitleme."""
from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))
ROOT = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent
if not IS_FROZEN:
    BACKEND = ROOT / "backend"
    if str(BACKEND) not in sys.path:
        sys.path.insert(0, str(BACKEND))


def is_port_open(host: str, port: int) -> bool:
    target = "127.0.0.1" if host == "0.0.0.0" else host
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.4)
        return s.connect_ex((target, port)) == 0


def get_local_lan_ip() -> str | None:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return None


def open_browser_when_ready(url: str) -> None:
    health_url = f"{url}/api/health"
    for _ in range(30):
        try:
            with urllib.request.urlopen(health_url, timeout=1) as resp:
                if resp.status == 200:
                    webbrowser.open(url)
                    return
        except Exception:
            time.sleep(0.25)
    webbrowser.open(url)


def main() -> None:
    print("===========================================================")
    print("  MİRA v2.11.0 — Güvenli Wi-Fi + Otomatik Telefon↔PC Eşitleme")
    print("===========================================================")

    from app.auth import get_or_create_auth_state
    from app.config import settings
    from app.server import create_server
    from app.shortcut_helper import create_desktop_shortcut, desktop_shortcut_matches_root

    if os.name == "nt" and not desktop_shortcut_matches_root(ROOT):
        ok, msg = create_desktop_shortcut(ROOT)
        if ok:
            print(f"[✓] {msg}")

    host = settings.api_host
    port = settings.api_port
    browser_host = "127.0.0.1" if host == "0.0.0.0" else host
    url = f"http://{browser_host}:{port}"
    lan_ip = get_local_lan_ip() if host == "0.0.0.0" else None
    auth_st = get_or_create_auth_state()

    if is_port_open(host, port):
        print(f"MİRA zaten {url} adresinde çalışıyor! Tarayıcı açılıyor...")
        if lan_ip:
            print(f"Telefon eşleştirme adresi -> http://{lan_ip}:{port}")
            print(f"6 Haneli Eşleştirme PIN   -> {auth_st['pin']}")
        webbrowser.open(url)
        return

    httpd = create_server(host=host, port=port)
    print(f"Bilgisayar adresi          -> {url}")
    print(f"Veritabanı konumu          -> {settings.db_path}")
    if lan_ip:
        print(f"Telefon eşleştirme adresi  -> http://{lan_ip}:{port}")
        print(f"6 Haneli Eşleştirme PIN    -> {auth_st['pin']}")
        print("  [Güvenlik] Ortak Wi-Fi ağlarında tüm dış API istekleri Bearer token ile korunur.")
    print("Kapatmak için bu pencereyi kapatabilir, Ctrl+C basabilir veya Ayarlar'dan kapatabilirsin.\n")

    threading.Thread(target=open_browser_when_ready, args=(url,), daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nMİRA kapatıldı.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"\n[HATA] MİRA başlatılırken beklenmeyen bir sorun oluştu: {exc}")
        try:
            input("Pencereyi kapatmak için Enter'a bas...")
        except EOFError:
            pass
