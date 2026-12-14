from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta, timezone
from typing import Any

from .db import parse_dt

APP_CAT_LABELS = {
    "social": "Sosyal Medya",
    "video": "Video / Yayın",
    "game": "Oyun",
    "messaging": "Mesajlaşma",
    "work": "Çalışma / Üretkenlik",
    "other": "Diğer",
}


def _today_local_iso(tz_offset_minutes: int = 0) -> tuple[str, int]:
    now_local = datetime.now(timezone.utc) - timedelta(minutes=tz_offset_minutes)
    return now_local.date().isoformat(), now_local.hour


def build_digital_wellbeing_summary(conn: sqlite3.Connection, tz_offset_minutes: int = 0) -> dict[str, Any]:
    """Guilt-free Digital Wellbeing summary tied to user goals, limits, and ADHD energy dynamics."""
    today_iso, local_hour = _today_local_iso(tz_offset_minutes)
    since_7 = (datetime.now(timezone.utc) - timedelta(minutes=tz_offset_minutes) - timedelta(days=6)).date().isoformat()

    today_rows = conn.execute(
        "SELECT * FROM app_usage_logs WHERE log_date = ? ORDER BY minutes DESC",
        (today_iso,),
    ).fetchall()
    week_rows = conn.execute(
        "SELECT * FROM app_usage_logs WHERE log_date >= ? ORDER BY log_date DESC, minutes DESC",
        (since_7,),
    ).fetchall()
    limits_rows = conn.execute("SELECT * FROM app_limits ORDER BY app_name ASC").fetchall()

    limits_by_lower = {
        str(r["app_name"]).strip().casefold(): dict(r)
        for r in limits_rows
    }

    today_apps: list[dict[str, Any]] = []
    total_today_min = 0
    total_distraction_min = 0
    total_late_night_min = 0
    over_limit_apps: list[dict[str, Any]] = []
    near_limit_apps: list[dict[str, Any]] = []

    for r in today_rows:
        mins = int(r["minutes"] or 0)
        late = int(r["late_night_minutes"] or 0)
        total_today_min += mins
        total_late_night_min += late
        cat = r["category"] or "other"
        if cat in {"social", "video", "game"}:
            total_distraction_min += mins

        lim = limits_by_lower.get(str(r["app_name"]).strip().casefold())
        limit_min = int(lim["daily_limit_minutes"]) if (lim and lim["enabled"]) else None
        status = "normal"
        pct = None
        if limit_min and limit_min > 0:
            pct = min(200, round((mins / limit_min) * 100))
            if mins > limit_min:
                status = "over"
                over_limit_apps.append({"app_name": r["app_name"], "minutes": mins, "limit": limit_min})
            elif mins >= round(limit_min * 0.8):
                status = "near"
                near_limit_apps.append({"app_name": r["app_name"], "minutes": mins, "limit": limit_min})

        today_apps.append({
            "id": r["id"],
            "app_name": r["app_name"],
            "category": cat,
            "category_label": APP_CAT_LABELS.get(cat, "Diğer"),
            "minutes": mins,
            "late_night_minutes": late,
            "limit_minutes": limit_min,
            "limit_pct": pct,
            "status": status,
            "source": r["source"],
        })

    # Active top task for gentle, non-stressful goal connection
    top_task = conn.execute(
        """SELECT title, next_step, estimated_minutes FROM tasks
           WHERE status IN ('inbox','planned','in_progress')
           ORDER BY (due_at IS NULL) ASC, due_at ASC, priority DESC, created_at ASC LIMIT 1"""
    ).fetchone()

    # Guilt-free supportive insights (NEVER shaming!)
    insights: list[str] = []
    if not today_apps:
        insights.append(
            "Bugün için ekran süresi kaydı yok. Mobil uygulamada Dijital Sağlık izni verdiğinde otomatik akar veya alttaki '+ Elle Süre Gir' bölümünden ekleyebilirsin."
        )
    else:
        if over_limit_apps:
            a = over_limit_apps[0]
            task_hint = f" İstersen '{top_task['title'][:36]}' için sadece 2 dakikalık ilk adımla dönelim." if top_task else ""
            insights.append(
                f"{a['app_name']} için {a['limit']} dk hedefin vardı (şu an {a['minutes']} dk). Beynin biraz mola aramış olabilir; yargı yok.{task_hint}"
            )
        elif near_limit_apps:
            a = near_limit_apps[0]
            rem = max(0, a["limit"] - a["minutes"])
            insights.append(
                f"{a['app_name']} hedefine yaklaştın ({rem} dk kaldı). Süre bitince kendine yumuşak bir kapanış noktası seçebilirsin."
            )
        elif total_distraction_min >= 60 and top_task:
            insights.append(
                f"Bugün dinlenme/sosyal uygulamalarda {total_distraction_min} dk geçmiş. Bazen ağır işler gözde büyüyünce zihin hızlı dopamin arar; '{top_task['title'][:36]}' işini 5 dakikalık küçük bir blokla deneyelim mi?"
            )
        else:
            insights.append(
                f"Bugün toplam {total_today_min} dk uygulama kullanımı görünüyor; hedeflerinle dengeli gidiyorsun."
            )

        if total_late_night_min >= 25:
            insights.append(
                f"23:00 sonrası {total_late_night_min} dk ekran süresi kaydedilmiş. Gece ekranı DEHB'de uyku geçişini geciktirebilir; bu akşam 15 dk erken bırakmak ertesi gün odağını rahatlatır."
            )

    # 7-day average screen time
    by_day: dict[str, int] = {}
    for r in week_rows:
        by_day[r["log_date"]] = by_day.get(r["log_date"], 0) + int(r["minutes"] or 0)
    avg_7d = round(sum(by_day.values()) / len(by_day)) if by_day else 0

    return {
        "date": today_iso,
        "total_today_minutes": total_today_min,
        "distraction_today_minutes": total_distraction_min,
        "late_night_today_minutes": total_late_night_min,
        "avg_7d_minutes": avg_7d,
        "today_apps": today_apps,
        "limits": [
            {
                "id": r["id"],
                "app_name": r["app_name"],
                "daily_limit_minutes": int(r["daily_limit_minutes"]),
                "mode": r["mode"],
                "enabled": bool(r["enabled"]),
                "today_minutes": next((a["minutes"] for a in today_apps if a["app_name"].casefold() == str(r["app_name"]).casefold()), 0),
            }
            for r in limits_rows
        ],
        "insights": insights,
        "note": "Bu ekran suçluluk üretmek için değil, dikkat akışını ve hedeflerini sakinçe dengelemek içindir.",
    }


def build_health_watch_summary(conn: sqlite3.Connection, tz_offset_minutes: int = 0) -> dict[str, Any]:
    """Translate Smartwatch / Health Connect signals into practical, non-medical ADHD daily support."""
    today_iso, local_hour = _today_local_iso(tz_offset_minutes)
    rows = conn.execute("SELECT * FROM health_metrics ORDER BY metric_date DESC LIMIT 30").fetchall()

    today_row = next((r for r in rows if r["metric_date"] == today_iso), None)
    latest_row = today_row or (rows[0] if rows else None)

    def _row_to_dict(r: sqlite3.Row | None) -> dict[str, Any] | None:
        if r is None:
            return None
        return {
            "id": r["id"],
            "metric_date": r["metric_date"],
            "sleep_hours": float(r["sleep_hours"]) if r["sleep_hours"] is not None else None,
            "sleep_score": int(r["sleep_score"]) if r["sleep_score"] is not None else None,
            "steps": int(r["steps"]) if r["steps"] is not None else None,
            "resting_hr": int(r["resting_hr"]) if r["resting_hr"] is not None else None,
            "stress_score": int(r["stress_score"]) if r["stress_score"] is not None else None,
            "hrv_ms": int(r["hrv_ms"]) if r["hrv_ms"] is not None else None,
            "active_minutes": int(r["active_minutes"]) if r["active_minutes"] is not None else None,
            "source": r["source"],
            "updated_at": r["updated_at"],
        }

    today_dict = _row_to_dict(today_row)
    latest_dict = _row_to_dict(latest_row)

    # Personal baselines from last 30 days
    hr_vals = [int(r["resting_hr"]) for r in rows if r["resting_hr"] is not None]
    sleep_vals = [float(r["sleep_hours"]) for r in rows if r["sleep_hours"] is not None]
    step_vals = [int(r["steps"]) for r in rows if r["steps"] is not None]
    avg_hr = round(sum(hr_vals) / len(hr_vals)) if hr_vals else None
    avg_sleep = round(sum(sleep_vals) / len(sleep_vals), 1) if sleep_vals else None
    avg_steps = round(sum(step_vals) / len(step_vals)) if step_vals else None

    # Compute Cognitive Readiness Band (strictly lifestyle/planning cue, NOT medical!)
    readiness = {"level": "unknown", "label": "Veri bekleniyor", "advice": "Saat verisi girdiğinde günlük temponu beden sinyallerine göre uyarlayabilirim."}
    adhd_signals: list[dict[str, Any]] = []
    watch_adaptive_suggestions: list[dict[str, Any]] = []

    prof = conn.execute("SELECT low_battery_mode, preferred_focus_minutes FROM user_profile WHERE id = 1").fetchone()
    low_bat = bool(prof["low_battery_mode"]) if prof else False
    active_task_count = conn.execute("SELECT COUNT(*) AS c FROM tasks WHERE status IN ('inbox','planned','in_progress')").fetchone()["c"]

    if today_dict:
        score = 75
        slp = today_dict["sleep_hours"]
        slp_sc = today_dict["sleep_score"]
        st = today_dict["stress_score"]
        hr = today_dict["resting_hr"]
        steps = today_dict["steps"]

        if slp is not None:
            if slp < 6.0:
                score -= 28
                adhd_signals.append({
                    "kind": "sleep",
                    "title": "Bilişsel Pil Düşük (Uyku)",
                    "body": f"Bugün {slp} saat uyku görünüyor. Az uykuda DEHB'de başlama eşiği yükselir; 10 dakikalık mikro adımlarla gitmek daha gerçekçi.",
                    "action_mode": "low_battery",
                })
                if not low_bat:
                    watch_adaptive_suggestions.append({
                        "id": f"watch_low_bat_{today_iso}",
                        "action_type": "enable_low_battery",
                        "value": True,
                        "title": f"Uyku {slp} saat — Düşük Pil Modunu açalım mı?",
                        "reason": "Akıllı saat uyku kaydın 6 saatin altında. Ağır işleri geçici gizleyip sadece kısa adımları bırakabilirim.",
                        "button_label": "Düşük Pil Modunu Aç",
                    })
            elif slp >= 7.0:
                score += 10

        if slp_sc is not None and slp_sc < 60:
            score -= 15
            adhd_signals.append({
                "kind": "sleep_quality",
                "title": "Uyku Kalitesi Düşük",
                "body": f"Uyku skoru {slp_sc}/100. Kendinden tam tempo beklemeden gün içine kısa nefes araları ekle.",
                "action_mode": "basic_needs",
            })

        hr_elevated = bool(hr is not None and avg_hr is not None and len(hr_vals) >= 3 and hr >= avg_hr + 8)
        if (st is not None and st >= 68) or hr_elevated:
            score -= 20
            reason_bit = f"stres skoru {st}/100" if (st is not None and st >= 68) else f"dinlenme nabzı ortalamanın üstünde ({hr} bpm)"
            adhd_signals.append({
                "kind": "stress",
                "title": "Yüksek Uyarılma Sinyali",
                "body": f"Saat verisinde {reason_bit} görünüyor. Zorlu bir işe kendini itmek yerine önce 3 dakikalık uyaran azaltma molası işe yarayabilir.",
                "action_mode": "overstimulated",
            })

        if steps is not None and steps < 1800 and local_hour >= 13 and active_task_count > 0:
            adhd_signals.append({
                "kind": "movement",
                "title": "DEHB Kilidi Açıcı (Hareket Sıfırlaması)",
                "body": f"Bugün henüz {steps} adım görünüyor. Uzun süre hareketsiz kalmak DEHB'de başlama felcini artırır; 3 dk ayağa kalkıp su almak zihni açabilir.",
                "action_mode": "starting",
            })
        elif steps is not None and steps >= 5000:
            score += 8
            adhd_signals.append({
                "kind": "movement_good",
                "title": "Hareket Desteği İyi",
                "body": f"Bugün {steps} adım atmışsın; fiziksel hareket dikkat düzenlemesine doğal destek sağlar.",
                "action_mode": None,
            })

        score = max(15, min(100, score))
        if score >= 75:
            readiness = {"level": "high", "label": "Dengeli Tempo", "score": score, "advice": "Beden sinyallerin bugün dengeli görünüyor; normal odak bloklarınla ilerleyebilirsin."}
        elif score >= 50:
            readiness = {"level": "medium", "label": "Orta Tempo", "score": score, "advice": "Kısa bloklar ve aralara küçük molalar koymak bugün daha verimli olur."}
        else:
            readiness = {"level": "low", "label": "Nazik Tempo Önerilir", "score": score, "advice": "Uyku veya stres sinyalleri yüksek yük gösteriyor; bugün beklentini küçült."}

    # Focus × Watch Correlations (strictly objective historical trends when data exists)
    correlations: list[str] = []
    if len(rows) >= 3:
        focus_by_day: dict[str, int] = {}
        for s in conn.execute("SELECT started_at, actual_minutes FROM focus_sessions WHERE actual_minutes IS NOT NULL").fetchall():
            dt = parse_dt(s["started_at"])
            if dt:
                d_iso = (dt - timedelta(minutes=tz_offset_minutes)).date().isoformat()
                focus_by_day[d_iso] = focus_by_day.get(d_iso, 0) + int(s["actual_minutes"] or 0)

        good_sleep_focus = [focus_by_day[r["metric_date"]] for r in rows if r["sleep_hours"] is not None and float(r["sleep_hours"]) >= 7.0 and r["metric_date"] in focus_by_day]
        low_sleep_focus = [focus_by_day[r["metric_date"]] for r in rows if r["sleep_hours"] is not None and float(r["sleep_hours"]) < 6.5 and r["metric_date"] in focus_by_day]
        if good_sleep_focus and low_sleep_focus:
            g_avg = round(sum(good_sleep_focus) / len(good_sleep_focus))
            l_avg = round(sum(low_sleep_focus) / len(low_sleep_focus))
            correlations.append(f"7+ saat uyuduğun günlerde ortalama {g_avg} dk, 6.5 saat altı günlerde {l_avg} dk odaklanmışsın.")

        active_step_focus = [focus_by_day[r["metric_date"]] for r in rows if r["steps"] is not None and int(r["steps"]) >= 4000 and r["metric_date"] in focus_by_day]
        low_step_focus = [focus_by_day[r["metric_date"]] for r in rows if r["steps"] is not None and int(r["steps"]) < 4000 and r["metric_date"] in focus_by_day]
        if active_step_focus and low_step_focus:
            a_avg = round(sum(active_step_focus) / len(active_step_focus))
            ls_avg = round(sum(low_step_focus) / len(low_step_focus))
            correlations.append(f"4.000+ adım attığın günlerde ortalama {a_avg} dk, daha az hareketli günlerde {ls_avg} dk odaklanmışsın.")

    return {
        "date": today_iso,
        "today": today_dict,
        "latest": latest_dict,
        "baselines": {"avg_resting_hr": avg_hr, "avg_sleep_hours": avg_sleep, "avg_steps": avg_steps},
        "readiness": readiness,
        "adhd_signals": adhd_signals,
        "watch_adaptive_suggestions": watch_adaptive_suggestions,
        "correlations": correlations,
        "history": [_row_to_dict(r) for r in rows[:14]],
        "caution": "Akıllı saat verileri yalnızca günlük tempoyu uyarlamak içindir; tıbbi tanı, kalp/uyku teşhisi veya ilaç doz kararı yerine geçmez.",
    }
