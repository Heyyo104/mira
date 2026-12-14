from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import date, timedelta
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from app.server import create_server


class MiraV12LiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls._tmpdir.name) / "test_mira_v12.db"
        cls.server = create_server(host="127.0.0.1", port=0, db_path=cls.db_path)
        cls.port = cls.server.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls._tmpdir.cleanup()

    def setUp(self):
        self.req("DELETE", "/api/data")

    def req(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        r = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(r, timeout=5) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, json.loads(raw) if raw.startswith(("{", "[")) else raw
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read().decode("utf-8"))

    def test_v12_health_and_static_assets(self):
        st, h = self.req("GET", "/api/health")
        self.assertEqual(st, 200)
        self.assertEqual(h["version"], "2.11.0-stdlib")
        for page in ["/", "/widget.html", "/styles.css", "/app.js", "/manifest.json", "/sw.js", "/icon.svg"]:
            stp, _ = self.req("GET", page)
            self.assertEqual(stp, 200, f"Static fail: {page}")

    def test_local_time_and_all_schedule_rules_work(self):
        # Morning heavy-work rule should block heavy task at 09:30 local time!
        self.req("POST", "/api/rules", {"rule_type": "schedule", "text": "Sabahları ağır iş planlama"})
        self.req("POST", "/api/tasks", {"title": "Ağır tez bölümü", "estimated_minutes": 45, "energy_level": "high"})
        self.req("POST", "/api/tasks", {"title": "Kısa mail at", "estimated_minutes": 10, "energy_level": "low"})

        st, plan = self.req("POST", "/api/plan/generate", {
            "date": "2026-11-29",
            "local_now": "2026-11-29T09:30:00",
            "tz_offset_minutes": -180,
            "max_tasks": 3,
        })
        self.assertEqual(st, 200)
        self.assertEqual(plan["items"][0]["suggested_start"], "09:30")
        self.assertEqual(plan["items"][0]["task"]["title"], "Kısa mail at")
        self.assertIsNotNone(plan["rule_applied"])

        # Explicit hour rule: "11:00 öncesi ağır iş planlama"
        self.req("DELETE", "/api/data")
        self.req("POST", "/api/rules", {"rule_type": "schedule", "text": "11:00 öncesi ağır iş planlama"})
        self.req("POST", "/api/tasks", {"title": "Ağır proje", "estimated_minutes": 40, "energy_level": "high"})
        self.req("POST", "/api/tasks", {"title": "Su al", "estimated_minutes": 5, "energy_level": "low"})
        _, p_morning = self.req("POST", "/api/plan/generate", {"date": "2026-11-29", "local_now": "2026-11-29T10:15:00"})
        self.assertEqual(p_morning["items"][0]["task"]["title"], "Su al")
        _, p_noon = self.req("POST", "/api/plan/generate", {"date": "2026-11-29", "local_now": "2026-11-29T13:00:00"})
        self.assertIsNone(p_noon["rule_applied"])

    def test_calendar_past_and_future_day_behavior(self):
        today = date(2026, 11, 29)
        yesterday = (today - timedelta(days=1)).isoformat()
        tomorrow = (today + timedelta(days=1)).isoformat()

        self.req("POST", "/api/tasks", {"title": "Yarınki özel iş", "scheduled_at": tomorrow})
        self.req("POST", "/api/tasks", {"title": "Genel iş"})

        # Past day returns real past_summary (not fake future plan)
        _, p_past = self.req("POST", "/api/plan/generate", {"date": yesterday, "local_now": "2026-11-29T10:00:00", "tz_offset_minutes": -180})
        self.assertTrue(p_past["is_past_day"])
        self.assertEqual(p_past["items"], [])
        self.assertIsNotNone(p_past["past_summary"])

        # Future day prioritizes explicitly scheduled task for that exact day
        _, p_fut = self.req("POST", "/api/plan/generate", {"date": tomorrow, "local_now": "2026-11-29T10:00:00", "tz_offset_minutes": -180})
        self.assertFalse(p_fut["is_past_day"])
        self.assertEqual(len(p_fut["items"]), 1)
        self.assertEqual(p_fut["items"][0]["task"]["title"], "Yarınki özel iş")

    def test_adaptive_self_tuning_habit_engine(self):
        # Set default focus to 20 min, then simulate 3 early pauses around 8 min
        self.req("PUT", "/api/profile", {
            "display_name": "Kâşif", "main_difficulties": ["starting"],
            "preferred_focus_minutes": 20, "onboarding_completed": True,
        })
        for mins in (7, 8, 9):
            _, f = self.req("POST", "/api/focus", {"planned_minutes": 20})
            self.req("PATCH", f"/api/focus/{f['id']}/finish", {
                "actual_minutes": mins, "outcome": "paused", "barrier": "distractions",
            })

        _, dash = self.req("GET", "/api/dashboard")
        sugs = dash["adaptive_suggestions"]
        self.assertTrue(any(s["action_type"] == "set_focus_minutes" and s["value"] == 8 for s in sugs))

        # 1-tap apply updates profile directly
        st, adapted = self.req("PATCH", "/api/profile/adapt", {"action_type": "set_focus_minutes", "value": 8})
        self.assertEqual(st, 200)
        self.assertEqual(adapted["profile"]["preferred_focus_minutes"], 8)

    def test_multi_time_meds_adherence_and_energy_mood_scores(self):
        st, med = self.req("POST", "/api/medications", {
            "name": "İlaç X",
            "prescribed_instructions": "Tok karnına",
            "times": ["08:30", "14:00"],
            "weekdays": [0, 1, 2, 3, 4],
        })
        self.assertEqual(st, 201)
        self.assertEqual(med["times"], ["08:30", "14:00"])
        self.assertEqual(med["weekdays"], [0, 1, 2, 3, 4])

        self.req("POST", f"/api/medications/{med['id']}/log", {"scheduled_time": "08:30", "action": "taken"})
        st_s, summary = self.req("GET", "/api/medications/summary")
        self.assertEqual(st_s, 200)
        self.assertEqual(summary["taken_last_7_days"], 1)

        # Care check-in with optional 1-5 energy & mood scores
        self.req("POST", "/api/care-checkins", {
            "mood_state": "steady", "sleep_hours": 7, "energy_score": 4, "mood_score": 5,
        })
        _, rep = self.req("GET", "/api/insights?period=7d")
        self.assertEqual(rep["average_energy"], 4.0)
        self.assertEqual(rep["average_mood"], 5.0)

    def test_backup_export_and_import_restore(self):
        self.req("PUT", "/api/profile", {"display_name": "Kâşif", "main_difficulties": ["time"], "onboarding_completed": True})
        self.req("POST", "/api/rules", {"rule_type": "avoid", "text": "Bana yürüyüş önerme"})
        self.req("POST", "/api/tasks", {"title": "Önemli görev", "due_at": "2026-12-10", "substeps": [{"text": "Adım 1", "done": True}]})
        self.req("POST", "/api/routines", {"title": "Su", "times": ["10:00", "15:00"]})

        _, backup = self.req("GET", "/api/data/export")
        self.req("DELETE", "/api/data")
        _, empty_tasks = self.req("GET", "/api/tasks")
        self.assertEqual(len(empty_tasks), 0)

        st_imp, res = self.req("POST", "/api/data/import", backup)
        self.assertEqual(st_imp, 200)
        self.assertTrue(res["restored"])
        self.assertEqual(res["counts"]["tasks"], 1)
        self.assertEqual(res["counts"]["rules"], 1)
        self.assertEqual(res["counts"]["routines"], 1)

        _, tasks = self.req("GET", "/api/tasks")
        self.assertEqual(tasks[0]["title"], "Önemli görev")
        self.assertTrue(tasks[0]["substeps"][0]["done"])


    def test_v13_start_hour_adapt_and_habit_driven_support(self):
        # Adapt preferred_start_hour via 1-tap /api/profile/adapt
        st, res = self.req("PATCH", "/api/profile/adapt", {"action_type": "set_start_hour", "value": 14})
        self.assertEqual(st, 200)
        self.assertEqual(res["profile"]["preferred_start_hour"], 14)

        # Heavy task avoidance + avoided category should smoothly run inside support engine
        for i in range(3):
            _, t = self.req("POST", "/api/tasks", {"title": f"Kısa iş {i}", "estimated_minutes": 10, "status": "done"})
        for i in range(2):
            _, th = self.req("POST", "/api/tasks", {"title": f"Ağır tez {i}", "category": "study", "estimated_minutes": 40})
            self.req("PATCH", f"/api/tasks/{th['id']}", {"scheduled_at": "2026-12-01"})
            self.req("PATCH", f"/api/tasks/{th['id']}", {"scheduled_at": "2026-12-02"})

        st_sup, sup = self.req("POST", "/api/support", {
            "selected_difficulty": "starting",
            "situation": "tez dosyasını açamıyorum",
            "tz_offset_minutes": -180,
        })
        self.assertEqual(st_sup, 200)
        self.assertTrue(len(sup["one_step"]) > 10)

    def test_v14_theme_mode_and_integration_settings(self):
        st, prof = self.req("PATCH", "/api/profile/theme", {"theme_mode": "dark"})
        self.assertEqual(st, 200)
        self.assertEqual(prof["theme_mode"], "dark")

        st2, prof2 = self.req("PATCH", "/api/profile/integrations", {
            "digital_wellbeing_enabled": True,
            "watch_sync_enabled": True,
            "focus_leave_nudge_sec": 30,
        })
        self.assertEqual(st2, 200)
        self.assertEqual(prof2["focus_leave_nudge_sec"], 30)

    def test_v14_digital_wellbeing_limits_and_guilt_free_insights(self):
        self.req("POST", "/api/tasks", {"title": "Tez girişini yaz", "estimated_minutes": 20})
        st_l, lim = self.req("POST", "/api/digital-wellbeing/limits", {"app_name": "Instagram", "daily_limit_minutes": 30})
        self.assertEqual(st_l, 201)
        self.assertEqual(lim["daily_limit_minutes"], 30)

        st_u, dw = self.req("POST", "/api/digital-wellbeing/usage", {
            "app_name": "Instagram", "category": "social", "minutes": 42, "late_night_minutes": 30, "tz_offset_minutes": -180
        })
        self.assertEqual(st_u, 200)
        self.assertEqual(dw["total_today_minutes"], 42)
        self.assertEqual(dw["today_apps"][0]["status"], "over")
        self.assertTrue(any("yargı yok" in ins for ins in dw["insights"]))
        self.assertTrue(any("23:00" in ins for ins in dw["insights"]))

        # Batch sync endpoint ready for Android bridge
        st_s, sres = self.req("POST", "/api/digital-wellbeing/sync", {
            "entries": [{"app_name": "YouTube", "category": "video", "minutes": 25}],
            "tz_offset_minutes": -180,
        })
        self.assertEqual(st_s, 200)
        self.assertEqual(sres["synced"], 1)

    def test_v14_smartwatch_adhd_signals_and_backup_roundtrip(self):
        self.req("POST", "/api/tasks", {"title": "Planlama analizi", "estimated_minutes": 30})
        st_w, w = self.req("POST", "/api/health-metrics", {
            "sleep_hours": 5.0,
            "sleep_score": 52,
            "steps": 900,
            "resting_hr": 82,
            "stress_score": 76,
            "hrv_ms": 34,
            "tz_offset_minutes": -180,
        })
        self.assertEqual(st_w, 200)
        self.assertEqual(w["readiness"]["level"], "low")
        kinds = {s["kind"] for s in w["adhd_signals"]}
        self.assertIn("sleep", kinds)
        self.assertIn("stress", kinds)
        self.assertTrue(any(s["action_type"] == "enable_low_battery" for s in w["watch_adaptive_suggestions"]))

        # Verify watch suggestion surfaces in /api/dashboard & backup roundtrips new tables
        _, dash = self.req("GET", "/api/dashboard?tz_offset_minutes=-180")
        self.assertIsNotNone(dash["watch_readiness"])
        self.assertTrue(any(s["action_type"] == "enable_low_battery" for s in dash["adaptive_suggestions"]))

        self.req("POST", "/api/digital-wellbeing/limits", {"app_name": "Instagram", "daily_limit_minutes": 30})
        self.req("POST", "/api/digital-wellbeing/usage", {"app_name": "Instagram", "minutes": 20, "tz_offset_minutes": -180})
        _, bkp = self.req("GET", "/api/data/export")
        self.assertEqual(bkp["mira_backup_version"], "1.9")
        self.assertEqual(len(bkp["health_metrics"]), 1)
        self.assertEqual(len(bkp["app_limits"]), 1)

        self.req("DELETE", "/api/data")
        st_imp, imp = self.req("POST", "/api/data/import", bkp)
        self.assertEqual(st_imp, 200)
        self.assertTrue(imp["restored"])
        _, w_after = self.req("GET", "/api/health-metrics?tz_offset_minutes=-180")
        self.assertIsNotNone(w_after["latest"])
        self.assertEqual(w_after["latest"]["sleep_hours"], 5.0)

    def test_v15_android_bootstrap_and_cors(self):
        self.req("POST", "/api/tasks", {"title": "Android test görevi"})
        self.req("POST", "/api/digital-wellbeing/limits", {"app_name": "Instagram", "daily_limit_minutes": 30})
        self.req("POST", "/api/routines", {"title": "Su iç", "times": ["10:00"]})
        self.req("POST", "/api/medications", {"name": "İlaç A", "times": ["08:30"]})

        st, boot = self.req("GET", "/api/android/bootstrap?tz_offset_minutes=-180")
        self.assertEqual(st, 200)
        self.assertEqual(boot["version"], "2.11.0-stdlib")
        self.assertEqual(len(boot["limits"]), 1)
        self.assertEqual(len(boot["routines"]), 1)
        self.assertEqual(len(boot["medications"]), 1)
        self.assertEqual(boot["next_task"]["title"], "Android test görevi")

    def test_v18_backup_import_preserves_all_profile_fields(self):
        self.req("PUT", "/api/profile", {
            "display_name": "Kâşif",
            "main_difficulties": ["starting", "time"],
            "preferred_focus_minutes": 20,
            "preferred_start_hour": 11,
            "focus_leave_nudge_sec": 20,
            "theme_mode": "dark",
            "digital_wellbeing_enabled": False,
            "watch_sync_enabled": False,
            "onboarding_completed": True,
        })
        st_exp, bkp = self.req("GET", "/api/data/export")
        self.assertEqual(st_exp, 200)
        self.assertEqual(bkp["mira_backup_version"], "1.9")

        self.req("DELETE", "/api/data")
        st_imp, imp = self.req("POST", "/api/data/import", bkp)
        self.assertEqual(st_imp, 200)
        self.assertTrue(imp["restored"])

        _, prof = self.req("GET", "/api/profile")
        self.assertEqual(prof["theme_mode"], "dark")
        self.assertEqual(prof["focus_leave_nudge_sec"], 20)
        self.assertFalse(prof["digital_wellbeing_enabled"])
        self.assertFalse(prof["watch_sync_enabled"])

    def test_v19_wifi_auth_pin_pairing_rate_limit_and_rotation(self):
        # Launch an auth-enforced server instance simulating shared Wi-Fi / LAN access
        tmp_dir = tempfile.TemporaryDirectory()
        db_lan = Path(tmp_dir.name) / "lan_auth.db"
        lan_srv = create_server(host="127.0.0.1", port=0, db_path=db_lan, require_auth_local=True)
        lan_port = lan_srv.server_address[1]
        lan_base = f"http://127.0.0.1:{lan_port}"
        th = threading.Thread(target=lan_srv.serve_forever, daemon=True)
        th.start()

        def lan_req(method: str, path: str, body=None, headers=None):
            data = json.dumps(body).encode("utf-8") if body is not None else None
            hdrs = dict(headers or {})
            if data is not None:
                hdrs["Content-Type"] = "application/json"
            r = urllib.request.Request(lan_base + path, data=data, method=method, headers=hdrs)
            try:
                with urllib.request.urlopen(r, timeout=5) as resp:
                    raw = resp.read().decode("utf-8")
                    return resp.status, json.loads(raw) if raw.startswith(("{", "[")) else raw, dict(resp.headers)
            except urllib.error.HTTPError as e:
                raw = e.read().decode("utf-8")
                return e.code, (json.loads(raw) if raw.startswith(("{", "[")) else raw), dict(e.headers)

        try:
            # 1) /api/health is public and declares auth_required=True
            st_h, h_body, _ = lan_req("GET", "/api/health")
            self.assertEqual(st_h, 200)
            self.assertTrue(h_body["auth_required"])

            # 2) Sensitive endpoints MUST reject unauthenticated requests with 401
            for ep in ("/api/tasks", "/api/medications", "/api/health-metrics", "/api/data/export"):
                st_u, _, _ = lan_req("GET", ep)
                self.assertEqual(st_u, 401, f"Expected 401 for unauthenticated {ep}")

            # 3) Brute-force protection: 5 wrong PINs -> 401, 6th -> 429
            for _ in range(5):
                st_bad, _, _ = lan_req("POST", "/api/auth/pair", {"pin": "000000", "device_name": "Attacker"})
                self.assertEqual(st_bad, 401)
            st_rl, _, _ = lan_req("POST", "/api/auth/pair", {"pin": "000000", "device_name": "Attacker"})
            self.assertEqual(st_rl, 429)

            # 4) Rotate resets rate-limit and gives fresh PIN (allowed from loopback)
            st_rot, rot_body, _ = lan_req("POST", "/api/auth/rotate")
            self.assertEqual(st_rot, 200)
            fresh_pin = rot_body["pin"]
            self.assertEqual(len(fresh_pin), 6)

            # 5) Pair with valid 6-digit PIN -> get Bearer token -> access granted
            st_ok, pair_body, _ = lan_req("POST", "/api/auth/pair", {"pin": fresh_pin, "device_name": "Samsung A55"})
            self.assertEqual(st_ok, 200)
            token = pair_body["token"]
            self.assertTrue(len(token) >= 20)

            st_tasks, tasks_body, _ = lan_req("GET", "/api/tasks", headers={"Authorization": f"Bearer {token}"})
            self.assertEqual(st_tasks, 200)
            self.assertIsInstance(tasks_body, list)

            # 6) Rotate invalidates old Bearer token immediately
            lan_req("POST", "/api/auth/rotate", headers={"Authorization": f"Bearer {token}"})
            st_revoked, _, _ = lan_req("GET", "/api/tasks", headers={"Authorization": f"Bearer {token}"})
            self.assertEqual(st_revoked, 401)
        finally:
            lan_srv.shutdown()
            lan_srv.server_close()
            tmp_dir.cleanup()

    def test_v19_strict_cors_blocks_untrusted_origins(self):
        # Untrusted third-party site Origin must get 403 and NEVER ACAO: *
        req_evil = urllib.request.Request(
            self.base + "/api/tasks",
            method="GET",
            headers={"Origin": "https://evil-site.example"},
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req_evil, timeout=5)
        self.assertEqual(ctx.exception.code, 403)
        self.assertNotEqual(ctx.exception.headers.get("Access-Control-Allow-Origin"), "*")

        # Bundled Android & iOS WebView origins are explicitly allowed (exact echo, not *)
        for trusted in ("https://appassets.androidplatform.net", "mira-app://localhost"):
            req_ok = urllib.request.Request(
                self.base + "/api/health",
                method="GET",
                headers={"Origin": trusted},
            )
            with urllib.request.urlopen(req_ok, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                self.assertEqual(resp.headers.get("Access-Control-Allow-Origin"), trusted)

    def test_v19_bidirectional_sync_merge_and_tombstones(self):
        # 1) Create two tasks on PC
        _, pc_keep = self.req("POST", "/api/tasks", {"title": "PC görevi", "estimated_minutes": 15})
        _, pc_to_delete_on_phone = self.req("POST", "/api/tasks", {"title": "Telefonda silinecek", "estimated_minutes": 10})
        _, pc_deleted_on_pc = self.req("POST", "/api/tasks", {"title": "PCde silinen", "estimated_minutes": 10})
        self.req("DELETE", f"/api/tasks/{pc_deleted_on_pc['id']}")

        # 2) Simulate Phone offline state with:
        #    - a brand-new phone task
        #    - a newer update to pc_keep
        #    - a tombstone deleting pc_to_delete_on_phone
        #    - a smartwatch health metric + app usage entry
        future_ts = "2099-01-01T12:00:00+00:00"
        phone_payload = {
            "profile": {
                "display_name": "Kâşif Telefon",
                "theme_mode": "dark",
                "onboarding_completed": True,
                "updated_at": future_ts,
            },
            "tasks": [
                {
                    "id": pc_keep["id"],
                    "title": "PC görevi (Telefonda güncellendi)",
                    "status": "done",
                    "estimated_minutes": 15,
                    "created_at": pc_keep["created_at"],
                    "updated_at": future_ts,
                    "completed_at": future_ts,
                },
                {
                    "id": "phone-only-task-001",
                    "title": "Telefonda çevrimdışı eklenen görev",
                    "status": "inbox",
                    "estimated_minutes": 10,
                    "created_at": future_ts,
                    "updated_at": future_ts,
                },
            ],
            "tombstones": {
                "tasks": [{"id": pc_to_delete_on_phone["id"], "deleted_at": future_ts}]
            },
            "app_usage_logs": [
                {"log_date": "2026-11-29", "app_name": "Instagram", "category": "social", "minutes": 28, "source": "android_usage_stats"}
            ],
            "health_metrics": [
                {"metric_date": "2026-11-29", "sleep_hours": 7.4, "steps": 7200, "source": "health_connect"}
            ],
        }

        st, res = self.req("POST", "/api/sync/merge", phone_payload)
        self.assertEqual(st, 200)
        self.assertTrue(res["synced"])
        merged = res["merged"]

        # Verify profile updated from newer phone timestamp
        self.assertEqual(merged["profile"]["display_name"], "Kâşif Telefon")
        self.assertEqual(merged["profile"]["theme_mode"], "dark")

        # Verify task merge & tombstones
        task_by_id = {t["id"]: t for t in merged["tasks"]}
        self.assertIn(pc_keep["id"], task_by_id)
        self.assertEqual(task_by_id[pc_keep["id"]]["title"], "PC görevi (Telefonda güncellendi)")
        self.assertEqual(task_by_id[pc_keep["id"]]["status"], "done")
        self.assertIn("phone-only-task-001", task_by_id)
        self.assertNotIn(pc_to_delete_on_phone["id"], task_by_id)
        self.assertNotIn(pc_deleted_on_pc["id"], task_by_id)

        # Verify PC's tombstone is sent back to phone
        tomb_ids = {x["id"] for x in merged["tombstones"].get("tasks", [])}
        self.assertIn(pc_deleted_on_pc["id"], tomb_ids)
        self.assertIn(pc_to_delete_on_phone["id"], tomb_ids)

        # Verify health & usage merged onto PC DB
        self.assertEqual(len(merged["health_metrics"]), 1)
        self.assertEqual(merged["health_metrics"][0]["steps"], 7200)
        self.assertEqual(len(merged["app_usage_logs"]), 1)
        self.assertEqual(merged["app_usage_logs"][0]["minutes"], 28)


    def test_v20_supabase_cloud_auth_and_bidirectional_sync(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        mock_store = {"items": {}, "tombstones": {}}

        class MockSupabaseHandler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _send(self, code, obj):
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0") or "0")
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                if self.headers.get("apikey") != "test-anon-key-1234567890":
                    return self._send(401, {"msg": "Invalid apikey"})

                if self.path == "/auth/v1/signup":
                    return self._send(200, {
                        "access_token": "jwt-access-v20",
                        "refresh_token": "jwt-refresh-v20",
                        "user": {"id": "user-uuid-1", "email": body["email"]},
                    })
                if self.path.startswith("/auth/v1/token"):
                    return self._send(200, {
                        "access_token": "jwt-access-v20",
                        "refresh_token": "jwt-refresh-v20",
                        "user": {"id": "user-uuid-1", "email": body.get("email", "test@mira.app")},
                    })
                if self.path == "/auth/v1/logout":
                    return self._send(200, {})
                if self.path == "/rest/v1/rpc/mira_sync_merge":
                    if self.headers.get("Authorization") != "Bearer jwt-access-v20":
                        return self._send(401, {"msg": "Unauthorized"})
                    for ch in body.get("p_changes", []):
                        key = (ch["collection"], ch["item_id"])
                        mock_store["items"][key] = ch
                    for tb in body.get("p_tombstones", []):
                        key = (tb["collection"], tb["item_id"])
                        mock_store["tombstones"][key] = tb
                        mock_store["items"].pop(key, None)
                    # Inject a remote task coming from Android/iPhone to prove bidirectional pull!
                    remote_task = {
                        "collection": "tasks",
                        "item_id": "mobile-cloud-task-99",
                        "updated_at": "2099-05-01T10:00:00+00:00",
                        "payload": {
                            "id": "mobile-cloud-task-99",
                            "title": "Telefondan bulutla gelen görev",
                            "status": "inbox",
                            "estimated_minutes": 15,
                            "created_at": "2099-05-01T10:00:00+00:00",
                            "updated_at": "2099-05-01T10:00:00+00:00",
                        },
                    }
                    mock_store["items"][("tasks", "mobile-cloud-task-99")] = remote_task
                    return self._send(200, {
                        "server_time": "2026-11-29T18:00:00+00:00",
                        "items": list(mock_store["items"].values()),
                        "tombstones": list(mock_store["tombstones"].values()),
                    })
                return self._send(404, {"msg": "Not found"})

        mock_srv = ThreadingHTTPServer(("127.0.0.1", 0), MockSupabaseHandler)
        mock_port = mock_srv.server_address[1]
        mock_th = threading.Thread(target=mock_srv.serve_forever, daemon=True)
        mock_th.start()
        try:
            # 1) Configure Supabase URL & Anon Key on PC backend
            st_c, res_c = self.req("POST", "/api/cloud/config", {
                "supabase_url": f"http://127.0.0.1:{mock_port}",
                "supabase_anon_key": "test-anon-key-1234567890",
            })
            self.assertEqual(st_c, 200)
            self.assertTrue(res_c["configured"])

            # 2) Sign up & create a local PC task
            st_su, res_su = self.req("POST", "/api/cloud/auth/signup", {
                "email": "kasif@mira.app", "password": "strongpassword123"
            })
            self.assertEqual(st_su, 200)
            self.assertTrue(res_su["logged_in"])

            _, pc_t = self.req("POST", "/api/tasks", {"title": "PCden buluta giden görev", "estimated_minutes": 20})

            # 3) Run bidirectional cloud sync
            st_sy, res_sy = self.req("POST", "/api/cloud/sync", {})
            self.assertEqual(st_sy, 200)
            self.assertTrue(res_sy["synced"])

            # Verify PC task reached mock Supabase AND remote mobile task merged into PC SQLite!
            self.assertIn(("tasks", pc_t["id"]), mock_store["items"])
            _, all_tasks = self.req("GET", "/api/tasks")
            titles = {t["title"] for t in all_tasks}
            self.assertIn("PCden buluta giden görev", titles)
            self.assertIn("Telefondan bulutla gelen görev", titles)

            # 4) Logout cleans session
            st_lo, res_lo = self.req("POST", "/api/cloud/auth/logout", {})
            self.assertEqual(st_lo, 200)
            self.assertFalse(res_lo["status"]["logged_in"])
        finally:
            mock_srv.shutdown()
            mock_srv.server_close()


    def test_v21_community_forum_dm_and_articles_rest_proxy(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        mock_posts = []
        mock_dms = []

        class MockCommunitySupabase(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _send(self, code, obj):
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_GET(self):
                if self.headers.get("apikey") != "test-anon-key-v21-000000":
                    return self._send(401, {"message": "Invalid apikey"})
                if self.path.startswith("/rest/v1/mira_articles"):
                    return self._send(200, [{"id": "cloud-art-1", "title": "Yeni 2026 Bulut Makalesi", "year": 2026}])
                if self.headers.get("Authorization") != "Bearer jwt-v21":
                    return self._send(401, {"message": "Unauthorized"})
                if self.path.startswith("/rest/v1/mira_posts"):
                    return self._send(200, mock_posts)
                if self.path.startswith("/rest/v1/mira_dm_messages"):
                    return self._send(200, mock_dms)
                return self._send(200, [])

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0") or "0")
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                if self.path.startswith("/auth/v1/token"):
                    return self._send(200, {
                        "access_token": "jwt-v21",
                        "refresh_token": "ref-v21",
                        "user": {"id": "u-111", "email": body.get("email", "u@mira.app")},
                    })
                if self.headers.get("Authorization") != "Bearer jwt-v21":
                    return self._send(401, {"message": "Unauthorized"})
                if self.path.startswith("/rest/v1/mira_posts"):
                    row = {"id": "post-1", **body}
                    mock_posts.append(row)
                    return self._send(201, [row])
                if self.path.startswith("/rest/v1/mira_dm_messages"):
                    row = {"id": "dm-1", **body}
                    mock_dms.append(row)
                    return self._send(201, [row])
                return self._send(404, {"message": "Not found"})

        srv = ThreadingHTTPServer(("127.0.0.1", 0), MockCommunitySupabase)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            self.req("POST", "/api/cloud/config", {
                "supabase_url": f"http://127.0.0.1:{port}",
                "supabase_anon_key": "test-anon-key-v21-000000",
            })
            # 1) Disallowed table MUST be blocked with 403
            st_forb, _ = self.req("POST", "/api/cloud/rest", {"method": "GET", "table": "auth.users"})
            self.assertEqual(st_forb, 403)

            # 2) Public anon GET on mira_articles works without login
            st_art, res_art = self.req("POST", "/api/cloud/rest", {
                "method": "GET", "table": "mira_articles", "allow_anon": True
            })
            self.assertEqual(st_art, 200)
            self.assertEqual(res_art["data"][0]["id"], "cloud-art-1")

            # 3) Community posts require login (401 before login)
            st_unauth, _ = self.req("POST", "/api/cloud/rest", {"method": "GET", "table": "mira_posts"})
            self.assertEqual(st_unauth, 401)

            # 4) Login -> create post -> send DM -> read back via proxy
            st_li, res_li = self.req("POST", "/api/cloud/auth/login", {"email": "u@mira.app", "password": "password123"})
            self.assertEqual(st_li, 200)
            self.assertEqual(res_li["status"]["user_id"], "u-111")

            st_p, res_p = self.req("POST", "/api/cloud/rest", {
                "method": "POST", "table": "mira_posts",
                "body": {"author_id": "u-111", "content": "İlk topluluk paylaşımım #dehb"}
            })
            self.assertEqual(st_p, 200)
            self.assertEqual(res_p["data"][0]["id"], "post-1")

            st_dm, res_dm = self.req("POST", "/api/cloud/rest", {
                "method": "POST", "table": "mira_dm_messages",
                "body": {"sender_id": "u-111", "recipient_id": "u-222", "content": "Selam nasılsın?"}
            })
            self.assertEqual(st_dm, 200)
            self.assertEqual(res_dm["data"][0]["id"], "dm-1")
        finally:
            srv.shutdown()
            srv.server_close()


    def test_v22_user_blocking_and_profile_avatar_bio_proxy(self):
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        mock_blocks = []
        mock_profile = {"user_id": "u-111", "handle": "kasif", "display_name": "Kâşif", "bio": "", "avatar_url": ""}

        class MockV22Supabase(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def _send(self, code, obj):
                raw = json.dumps(obj).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0") or "0")
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                if self.path.startswith("/auth/v1/token"):
                    return self._send(200, {
                        "access_token": "jwt-v22",
                        "refresh_token": "ref-v22",
                        "user": {"id": "u-111", "email": "k@mira.app"},
                    })
                if self.headers.get("Authorization") != "Bearer jwt-v22":
                    return self._send(401, {"message": "Unauthorized"})
                if self.path.startswith("/rest/v1/mira_user_blocks"):
                    mock_blocks.append(body)
                    return self._send(201, [body])
                return self._send(404, {"message": "Not found"})

            def do_PATCH(self):
                length = int(self.headers.get("Content-Length", "0") or "0")
                body = json.loads(self.rfile.read(length).decode("utf-8")) if length else {}
                if self.headers.get("Authorization") != "Bearer jwt-v22":
                    return self._send(401, {"message": "Unauthorized"})
                if self.path.startswith("/rest/v1/mira_profiles"):
                    mock_profile.update(body)
                    return self._send(200, [mock_profile])
                return self._send(404, {"message": "Not found"})

            def do_DELETE(self):
                if self.headers.get("Authorization") != "Bearer jwt-v22":
                    return self._send(401, {"message": "Unauthorized"})
                if self.path.startswith("/rest/v1/mira_user_blocks"):
                    mock_blocks.clear()
                    return self._send(200, [])
                return self._send(404, {"message": "Not found"})

        srv = ThreadingHTTPServer(("127.0.0.1", 0), MockV22Supabase)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            self.req("POST", "/api/cloud/config", {
                "supabase_url": f"http://127.0.0.1:{port}",
                "supabase_anon_key": "test-anon-key-v22-000000",
            })
            self.req("POST", "/api/cloud/auth/login", {"email": "k@mira.app", "password": "password123"})

            # 1) Block a user via /api/cloud/rest
            st_b, _ = self.req("POST", "/api/cloud/rest", {
                "method": "POST", "table": "mira_user_blocks",
                "body": {"blocker_id": "u-111", "blocked_id": "u-999"}
            })
            self.assertEqual(st_b, 200)
            self.assertEqual(len(mock_blocks), 1)

            # 2) Unblock user
            st_ub, _ = self.req("POST", "/api/cloud/rest", {
                "method": "DELETE", "table": "mira_user_blocks",
                "query": "blocker_id=eq.u-111&blocked_id=eq.u-999"
            })
            self.assertEqual(st_ub, 200)
            self.assertEqual(len(mock_blocks), 0)

            # 3) Save profile photo (data URL) + multiline bio
            st_p, res_p = self.req("POST", "/api/cloud/rest", {
                "method": "PATCH", "table": "mira_profiles",
                "query": "user_id=eq.u-111",
                "body": {
                    "bio": "Satır 1\nDEHB ile üretim #odak",
                    "avatar_url": "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
                }
            })
            self.assertEqual(st_p, 200)
            self.assertIn("Satır 1", res_p["data"][0]["bio"])
            self.assertTrue(res_p["data"][0]["avatar_url"].startswith("data:image/jpeg;base64,"))
        finally:
            srv.shutdown()
            srv.server_close()


    def test_v23_translate_endpoint_handles_empty_and_same_lang(self):
        st1, r1 = self.req("POST", "/api/translate", {"texts": [], "target": "de", "source": "tr"})
        self.assertEqual(st1, 200)
        self.assertEqual(r1["translations"], {})
        st2, r2 = self.req("POST", "/api/translate", {"texts": ["Merhaba"], "target": "tr", "source": "tr"})
        self.assertEqual(st2, 200)
        self.assertEqual(r2["translations"], {})


    def test_v24_quick_support_step_by_step_task_breakdown(self):
        # 1) Thesis/writing task -> supportive conversation + concrete 5-step study breakdown
        st1, r1 = self.req("POST", "/api/support", {
            "situation": "Tezimi yazmam lazım ama ekranı açamıyorum",
            "selected_difficulty": "starting",
        })
        self.assertEqual(st1, 200)
        self.assertTrue(r1["reflection"])
        self.assertTrue(r1["one_step"])
        tb1 = r1.get("task_breakdown")
        self.assertIsInstance(tb1, dict)
        self.assertEqual(tb1["category"], "study")
        self.assertGreaterEqual(len(tb1["steps"]), 4)
        self.assertGreater(tb1["total_minutes"], 0)
        self.assertTrue(all(s.get("title") and s.get("detail") and s.get("minutes") for s in tb1["steps"]))

        # 2) Room cleaning task -> home breakdown
        st2, r2 = self.req("POST", "/api/support", {
            "situation": "Odayı toplamam gerekiyor çok dağınık",
            "selected_difficulty": "overwhelm",
        })
        self.assertEqual(st2, 200)
        self.assertIsInstance(r2.get("task_breakdown"), dict)
        self.assertEqual(r2["task_breakdown"]["category"], "home")

        # 3) Arbitrary custom task -> extracts task title & builds 5 simple steps
        st3, r3 = self.req("POST", "/api/support", {
            "situation": "Bisikletin zincirini yağlamam lazım ama üşeniyorum",
            "selected_difficulty": "starting",
        })
        self.assertEqual(st3, 200)
        tb3 = r3.get("task_breakdown")
        self.assertIsInstance(tb3, dict)
        self.assertIn("Bisikletin zincirini", tb3["task_title"])
        self.assertEqual(len(tb3["steps"]), 5)

        # 4) Pure emotional vent with no job -> stays purely supportive without forced task breakdown
        st4, r4 = self.req("POST", "/api/support", {
            "situation": "Çok yorgunum ve bunaldım",
            "selected_difficulty": "overwhelm",
        })
        self.assertEqual(st4, 200)
        self.assertIsNone(r4.get("task_breakdown"))

        # 5) Medication change safety mode NEVER produces task breakdown
        st5, r5 = self.req("POST", "/api/support", {
            "situation": "İlacımın etkisini takip etmem lazım",
            "selected_difficulty": "medication_change",
        })
        self.assertEqual(st5, 200)
        self.assertIsNone(r5.get("task_breakdown"))


    def test_v251_task_substeps_union_merge_prevents_silent_overwrite(self):
        # Create task on PC with 2 substeps, mark substep 1 done on PC
        st, created = self.req("POST", "/api/tasks", {
            "title": "Tez bölümü",
            "notes": "",
            "substeps": [
                {"text": "Dosyayı aç", "done": True},
                {"text": "İlk paragrafı yaz", "done": False},
            ],
        })
        self.assertEqual(st, 201)
        tid = created["id"]

        # Simulate Phone syncing offline edit where Phone ticked substep 2 (with older or newer timestamp)
        # AND added a note, without having PC's substep 1 checkmark yet!
        st_m, merged = self.req("POST", "/api/sync/merge", {
            "tasks": [{
                "id": tid,
                "title": "Tez bölümü",
                "notes": "Telefondan eklenen not",
                "status": "inbox",
                "substeps": [
                    {"text": "Dosyayı aç", "done": False},
                    {"text": "İlk paragrafı yaz", "done": True},
                ],
                "start_count": 2,
                "updated_at": "2020-01-01T00:00:00+00:00",  # even older timestamp!
            }]
        })
        self.assertEqual(st_m, 200)
        tasks_after = [t for t in merged["merged"]["tasks"] if t["id"] == tid]
        self.assertEqual(len(tasks_after), 1)
        subs_after = {s["text"]: s["done"] for s in tasks_after[0]["substeps"]}
        self.assertTrue(subs_after["Dosyayı aç"], "PC substep 1 checkmark must NOT be lost")
        self.assertTrue(subs_after["İlk paragrafı yaz"], "Phone substep 2 checkmark must NOT be lost")
        self.assertEqual(tasks_after[0]["notes"], "Telefondan eklenen not")
        self.assertEqual(tasks_after[0]["start_count"], 2)


    def test_v26_rules_routines_meds_limits_edits_survive_sync_via_updated_at(self):
        # Create rule, routine, med, limit on PC
        _, r = self.req("POST", "/api/rules", {"rule_type": "avoid", "text": "Eski kural"})
        _, rt = self.req("POST", "/api/routines", {"title": "Eski rutin", "times": ["09:00"], "weekdays": [0, 1, 2]})
        _, med = self.req("POST", "/api/medications", {"name": "Eski ilac", "times": ["08:00"], "weekdays": [0, 1, 2, 3, 4]})
        _, lim = self.req("POST", "/api/digital-wellbeing/limits", {"app_name": "Instagram", "daily_limit_minutes": 45})

        # Simulate phone editing all 4 records 30 seconds later with newer updated_at
        from datetime import datetime, timezone
        future_ts = (datetime.now(timezone.utc) + timedelta(seconds=30)).isoformat()
        st, out = self.req("POST", "/api/sync/merge", {
            "rules": [{"id": r["id"], "rule_type": "avoid", "text": "Yeni kural", "enabled": True, "created_at": r["created_at"], "updated_at": future_ts}],
            "routines": [{"id": rt["id"], "title": "Yeni rutin", "times": ["10:30"], "weekdays": [0, 2, 4], "enabled": True, "created_at": rt["created_at"], "updated_at": future_ts}],
            "medications": [{"id": med["id"], "name": "Yeni ilac", "times": ["08:30"], "weekdays": [0, 1, 2, 3, 4], "enabled": True, "created_at": med["created_at"], "updated_at": future_ts}],
            "app_limits": [{"id": lim["id"], "app_name": "Instagram", "daily_limit_minutes": 25, "enabled": True, "created_at": r["created_at"], "updated_at": future_ts}],
        })
        self.assertEqual(st, 200)
        m = out["merged"]
        self.assertEqual(next(x for x in m["rules"] if x["id"] == r["id"])["text"], "Yeni kural")
        self.assertEqual(next(x for x in m["routines"] if x["id"] == rt["id"])["title"], "Yeni rutin")
        self.assertEqual(next(x for x in m["medications"] if x["id"] == med["id"])["name"], "Yeni ilac")
        self.assertEqual(next(x for x in m["app_limits"] if x["app_name"] == "Instagram")["daily_limit_minutes"], 25)

    def test_v26_dns_rebinding_foreign_host_header_blocked(self):
        # Even from 127.0.0.1 loopback, a foreign Host header (evil.com) MUST be rejected with 403!
        req = urllib.request.Request(
            self.base + "/api/auth/pairing-info",
            method="GET",
            headers={"Host": "evil.com:8000", "Origin": "http://evil.com:8000"},
        )
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            urllib.request.urlopen(req, timeout=5)
        self.assertEqual(ctx.exception.code, 403)

    def test_v26_cloud_config_rejects_arbitrary_non_supabase_url(self):
        st, body = self.req("POST", "/api/cloud/config", {
            "supabase_url": "https://attacker.example.com",
            "supabase_anon_key": "valid-length-dummy-key-123456",
        })
        self.assertEqual(st, 422)
        self.assertIn("supabase.co", body["detail"])

    def test_v26_sync_and_health_batch_sanitize_malformed_types_and_bad_times(self):
        # Malformed non-numeric fields + invalid times ("25:99") MUST NOT crash merge with 500
        st, out = self.req("POST", "/api/sync/merge", {
            "tasks": [{"id": "t-bad-1", "title": "Test", "priority": "not-a-num", "estimated_minutes": "bad", "due_at": "2026-12-01" + "x" * 100}],
            "routines": [{"id": "r-bad-1", "title": "Rutin", "times": ["25:99", "07:45"], "weekdays": ["bad", 99, 1]}],
            "health_metrics": [{"metric_date": "2026-11-29", "sleep_hours": "nan-bad", "steps": -9999, "resting_hr": 500}],
        })
        self.assertEqual(st, 200)
        t = next(x for x in out["merged"]["tasks"] if x["id"] == "t-bad-1")
        self.assertEqual(t["priority"], 2)
        self.assertLessEqual(len(t["due_at"]), 40)
        r = next(x for x in out["merged"]["routines"] if x["id"] == "r-bad-1")
        self.assertEqual(r["times"], ["07:45"])
        self.assertEqual(r["weekdays"], [1])
        hm = next(x for x in out["merged"]["health_metrics"] if x["metric_date"] == "2026-11-29")
        self.assertIsNone(hm["sleep_hours"])
        self.assertIsNone(hm["steps"])
        self.assertIsNone(hm["resting_hr"])

        # Also verify /api/health-metrics/sync rejects out-of-range values cleanly
        st_h, res_h = self.req("POST", "/api/health-metrics/sync", {
            "entries": [{"metric_date": "2026-11-28", "sleep_hours": 99999, "steps": -500, "resting_hr": 72}]
        })
        self.assertEqual(st_h, 200)
        row28 = next(x for x in res_h["summary"]["history"] if x["metric_date"] == "2026-11-28")
        self.assertIsNone(row28["sleep_hours"])
        self.assertIsNone(row28["steps"])
        self.assertEqual(row28["resting_hr"], 72)



    def test_26_pet_companion_persistence_and_cloud_pack(self) -> None:
        from app.cloud_sync import pack_snapshot_to_cloud_rpc, unpack_cloud_rpc_to_merge_payload
        st_empty, empty_pet = self.req("GET", "/api/pet")
        self.assertEqual(st_empty, 200)
        self.assertEqual(empty_pet, {})

        payload = {
            "species": "dog",
            "breedId": "dog_anadolu_coban_kopegi_kangal_coban_kopegi",
            "petName": "Karabaş",
            "coins": 120,
            "xp": 90,
            "ownedItems": ["helmet_t1", "weapon_sword_t1"],
            "equipped": {"helmet": "helmet_t1", "weapon": "weapon_sword_t1"},
            "updated_at": "2026-12-01T00:00:00Z",
        }
        st_put, saved = self.req("PUT", "/api/pet", payload)
        self.assertEqual(st_put, 200)
        self.assertEqual(saved["petName"], "Karabaş")

        st_get, got = self.req("GET", "/api/pet")
        self.assertEqual(st_get, 200)
        self.assertEqual(got["breedId"], payload["breedId"])
        self.assertIn("weapon_sword_t1", got["ownedItems"])

        changes, _ = pack_snapshot_to_cloud_rpc({"pet_companion": got})
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["collection"], "pet_companion")
        unpacked = unpack_cloud_rpc_to_merge_payload({"items": changes, "tombstones": []})
        self.assertEqual(unpacked["pet_companion"]["petName"], "Karabaş")

    def test_27_feedback_reports_allowlist(self) -> None:
        from app.cloud_sync import ALLOWED_REST_TABLES, cloud_rest_proxy
        self.assertIn("mira_feedback_reports", ALLOWED_REST_TABLES)
        # Unconfigured Supabase should return 400 (NOT 403/401) for anon POST feedback
        code, resp = cloud_rest_proxy(
            "POST", "mira_feedback_reports",
            payload={"kind": "bug", "subject": "Test", "message": "Deneme raporu"},
            allow_anon=True,
            db_path=self.db_path,
        )
        self.assertEqual(code, 400)
        self.assertIn("yapılandırılmamış", resp["detail"])




    def test_28_google_oauth_pkce_and_email_2fa_flow(self) -> None:
        from unittest.mock import patch
        from app import cloud_sync as cs

        cs.configure_cloud("https://demo-mira.supabase.co", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_demo", db_path=self.db_path)

        # 1) Start Google OAuth PKCE
        st_start, out_start = self.req("POST", "/api/cloud/auth/oauth/google", {"redirect_base": "http://127.0.0.1:8000"})
        self.assertEqual(st_start, 200)
        auth_url = out_start["authorize_url"]
        self.assertIn("provider=google", auth_url)
        self.assertIn("code_challenge_method=S256", auth_url)
        self.assertIn("mira_state%3D", auth_url)

        # 2) Mock Supabase login when user has mira_email_2fa=true -> MUST NOT save session yet!
        def fake_http(method, full_url, anon_key, payload=None, bearer_token=None, timeout=18):
            if "/auth/v1/token?grant_type=password" in full_url:
                return 200, {
                    "access_token": "prelim_tok",
                    "refresh_token": "prelim_ref",
                    "user": {"id": "u-2fa", "email": "k@gmail.com", "user_metadata": {"mira_email_2fa": True}},
                }
            if "/auth/v1/otp" in full_url:
                return 200, {}
            if "/auth/v1/verify" in full_url:
                if payload.get("token") == "654321":
                    return 200, {
                        "access_token": "final_jwt_tok",
                        "refresh_token": "final_ref_tok",
                        "user": {"id": "u-2fa", "email": "k@gmail.com", "user_metadata": {"mira_email_2fa": True}},
                    }
                return 401, {"msg": "Token has expired or is invalid"}
            if "/auth/v1/user" in full_url and method == "PUT":
                return 200, {"id": "u-2fa", "user_metadata": payload.get("data", {})}
            return 400, {"msg": "unexpected"}

        with patch.object(cs, "_http_json", side_effect=fake_http):
            st_l, res_l = self.req("POST", "/api/cloud/auth/login", {"email": "k@gmail.com", "password": "secret123"})
            self.assertEqual(st_l, 200)
            self.assertFalse(res_l["logged_in"])
            self.assertTrue(res_l["requires_2fa"])
            # Session must still be logged out before 6-digit code!
            _, cur_st = self.req("GET", "/api/cloud/status")
            self.assertFalse(cur_st["logged_in"])

            # Wrong 6-digit code fails cleanly
            st_bad, _ = self.req("POST", "/api/cloud/auth/2fa/verify", {"email": "k@gmail.com", "code": "000000"})
            self.assertEqual(st_bad, 401)

            # Valid 6-digit code completes login & marks email_2fa_enabled=True
            st_ok, res_ok = self.req("POST", "/api/cloud/auth/2fa/verify", {"email": "k@gmail.com", "code": "654321"})
            self.assertEqual(st_ok, 200)
            self.assertTrue(res_ok["logged_in"])
            self.assertTrue(res_ok["status"]["email_2fa_enabled"])

            # Disable 2FA cleanly
            st_dis, res_dis = self.req("POST", "/api/cloud/auth/2fa/disable", {})
            self.assertEqual(st_dis, 200)
            self.assertFalse(res_dis["enabled"])
            self.assertFalse(res_dis["status"]["email_2fa_enabled"])




    def test_29_multi_oauth_phone_otp_and_private_username_identity(self) -> None:
        from unittest.mock import patch
        from app import cloud_sync as cs

        cs.configure_cloud("https://demo-mira.supabase.co", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9_demo", db_path=self.db_path)

        # 1) X (Twitter) & Meta (Facebook) PKCE authorize URLs
        for prov in ("twitter", "facebook"):
            st_o, out_o = self.req("POST", f"/api/cloud/auth/oauth/{prov}", {"redirect_base": "http://127.0.0.1:8000"})
            self.assertEqual(st_o, 200)
            self.assertIn(f"provider={prov}", out_o["authorize_url"])
            self.assertIn("code_challenge_method=S256", out_o["authorize_url"])

        # 2) TR phone normalization
        self.assertEqual(cs.normalize_phone_e164("0532 123 45 67"), "+905321234567")
        self.assertEqual(cs.normalize_phone_e164("5321234567"), "+905321234567")
        self.assertEqual(cs.normalize_phone_e164("+49 151 2345678"), "+491512345678")
        self.assertEqual(cs.normalize_phone_e164("abc"), "")

        # 3) Mock Phone OTP send + verify + owner-only private username & public display name
        def fake_http(method, full_url, anon_key, payload=None, bearer_token=None, timeout=18):
            if "/auth/v1/otp" in full_url:
                return 200, {}
            if "/auth/v1/verify" in full_url and payload.get("type") == "sms":
                return 200, {
                    "access_token": "sms_jwt_tok",
                    "refresh_token": "sms_ref_tok",
                    "user": {"id": "u-phone-1", "email": "", "phone": payload["phone"], "user_metadata": {}},
                }
            if "/auth/v1/user" in full_url and method == "PUT":
                return 200, {"id": "u-phone-1", "user_metadata": payload.get("data", {})}
            return 400, {"msg": "unexpected"}

        def fake_rest(method, full_url, anon_key, payload=None, bearer_token=None, prefer=None, timeout=18):
            return 200, [payload or {}]

        with patch.object(cs, "_http_json", side_effect=fake_http), patch.object(cs, "_http_rest_raw", side_effect=fake_rest):
            st_s, res_s = self.req("POST", "/api/cloud/auth/phone/send", {"phone": "0532 123 45 67"})
            self.assertEqual(st_s, 200)
            self.assertEqual(res_s["phone"], "+905321234567")

            st_v, res_v = self.req("POST", "/api/cloud/auth/phone/verify", {
                "phone": "0532 123 45 67",
                "code": "123456",
                "private_username": "Gizli_Hesabim_99",
                "public_display_name": "Mavi Kartal",
            })
            self.assertEqual(st_v, 200)
            self.assertTrue(res_v["logged_in"])
            self.assertEqual(res_v["status"]["user_phone"], "+905321234567")
            self.assertEqual(res_v["status"]["private_username"], "gizli_hesabim_99")
            self.assertEqual(res_v["status"]["public_display_name"], "Mavi Kartal")

            st_id, res_id = self.req("POST", "/api/cloud/auth/identity", {
                "private_username": "Yeni_Gizli_Ad",
                "public_display_name": "Kuzey Yıldızı",
            })
            self.assertEqual(st_id, 200)
            self.assertEqual(res_id["status"]["private_username"], "yeni_gizli_ad")
            self.assertEqual(res_id["status"]["public_display_name"], "Kuzey Yıldızı")


if __name__ == "__main__":
    unittest.main()
