from __future__ import annotations

import sqlite3
from collections import Counter
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any

from .db import parse_dt
from .wellbeing_engine import build_health_watch_summary

PERIOD_MAP: dict[str, tuple[int, str]] = {
    "7d": (7, "Son 7 Gün"),
    "30d": (30, "Son 1 Ay"),
    "60d": (60, "Son 2 Ay"),
    "90d": (90, "Son 3 Ay"),
    "180d": (180, "Son 6 Ay"),
    "365d": (365, "Son 1 Yıl"),
    "730d": (730, "Son 2 Yıl"),
}

BARRIER_LABELS: dict[str, str] = {
    "starting": "İşe başlamak",
    "sustaining": "İşi sürdürmek",
    "distractions": "Dikkat dağılması",
    "time": "Zaman yönetimi",
    "overwhelm": "Bunalmışlık",
    "transitions": "Görev geçişi",
    "fatigue": "Yorgunluk",
}

CATEGORY_LABELS: dict[str, str] = {
    "study": "Ders / Tez",
    "work": "İş",
    "health": "Sağlık",
    "home": "Ev işleri",
    "personal": "Kişisel",
}

APPROACH_LABELS: dict[str, str] = {
    "micro_start": "2 dakikalık küçük başlangıç",
    "reduce_demands": "Günün yükünü azaltmak",
    "externalize": "Aklındakileri dışarı dökmek",
    "single_task": "Tek işe odaklanmak",
    "sensory_reduce": "Uyaranları azaltmak",
    "body_water": "Su molası",
    "body_food": "Pratik atıştırmalık",
    "body_rest": "Kısa dinlenme",
    "pause": "Kısa mola ve duraklama",
    "visible_time": "Görsel zamanlayıcı",
    "connection": "Güvendiğin biriyle temas",
    "environment": "Ortamı sadeleştirmek",
    "delay_decision": "Kararı bekletmek",
    "resume_marker": "Kaldığın yeri işaretlemek",
    "short_block": "Kısa çalışma bloğu",
    "custom_ai": "Kişiye özel analiz",
}


def _window_label(hour: int) -> str:
    if 6 <= hour < 12:
        return "Sabah"
    if 12 <= hour < 17:
        return "Öğleden sonra"
    if 17 <= hour < 22:
        return "Akşam"
    return "Gece"


def _rows_since(rows: list[sqlite3.Row], col: str, since: datetime, until: datetime | None = None) -> list[sqlite3.Row]:
    out = []
    for r in rows:
        dt = parse_dt(r[col])
        if dt is None:
            continue
        if dt >= since and (until is None or dt < until):
            out.append(r)
    return out


def build_habit_profile(conn: sqlite3.Connection, tz_offset_minutes: int = 0) -> dict[str, Any]:
    now_utc = datetime.now(timezone.utc)
    since = now_utc - timedelta(days=90)
    since_14 = now_utc - timedelta(days=14)
    since_3 = now_utc - timedelta(days=3)

    prof = conn.execute("SELECT * FROM user_profile WHERE id = 1").fetchone()
    pref_focus = int(prof["preferred_focus_minutes"]) if prof else 15
    drift_min = int(prof["drift_nudge_minutes"]) if prof and prof["drift_nudge_minutes"] is not None else 10
    low_bat = bool(prof["low_battery_mode"]) if prof else False

    all_focus = conn.execute("SELECT * FROM focus_sessions ORDER BY started_at DESC").fetchall()
    focus_rows = _rows_since(all_focus, "started_at", since)
    recent_focus_14 = _rows_since(all_focus, "started_at", since_14)

    support_rows = _rows_since(conn.execute("SELECT * FROM support_logs").fetchall(), "created_at", since)
    all_care = conn.execute("SELECT * FROM care_checkins ORDER BY created_at DESC").fetchall()
    care_rows = _rows_since(all_care, "created_at", since)
    recent_care_3 = _rows_since(all_care, "created_at", since_3)

    events = _rows_since(conn.execute("SELECT * FROM task_events").fetchall(), "created_at", since)
    recent_tasks = _rows_since(conn.execute("SELECT * FROM tasks").fetchall(), "created_at", since)
    active_rules = conn.execute("SELECT * FROM user_rules WHERE enabled = 1").fetchall()

    hour_counts: Counter[int] = Counter()
    barrier_counts: Counter[str] = Counter()
    completed_durations: list[int] = []
    all_finished_durations: list[int] = []
    early_stop_durations: list[int] = []
    total_drifts = 0

    for s in focus_rows:
        total_drifts += int(s["drift_count"] or 0)
        if s["barrier"]:
            barrier_counts[s["barrier"]] += 1
        actual = int(s["actual_minutes"]) if s["actual_minutes"] is not None else 0
        planned = int(s["planned_minutes"] or 15)
        if s["ended_at"] and actual > 0:
            all_finished_durations.append(actual)
            if s["outcome"] in {"paused", "interrupted"} and actual < planned:
                early_stop_durations.append(actual)
        if s["outcome"] == "completed":
            started = parse_dt(s["started_at"])
            if started:
                local_hour = (started - timedelta(minutes=tz_offset_minutes)).hour
                hour_counts[local_hour] += 1
            if actual > 0:
                completed_durations.append(actual)

    best_hour = hour_counts.most_common(1)[0][0] if hour_counts else None
    avg_focus_min = round(sum(completed_durations) / len(completed_durations)) if completed_durations else None

    # Category avoidance & completion pattern analysis
    cat_postponed: Counter[str] = Counter()
    cat_completed: Counter[str] = Counter()
    short_done = short_total = heavy_done = heavy_total = 0

    for t in recent_tasks:
        cat = t["category"] or "personal"
        if int(t["postpone_count"] or 0) > 0:
            cat_postponed[cat] += int(t["postpone_count"])
        if t["status"] == "done":
            cat_completed[cat] += 1
        est = int(t["estimated_minutes"] or 15)
        if est <= 15:
            short_total += 1
            if t["status"] == "done":
                short_done += 1
        elif est >= 25:
            heavy_total += 1
            if t["status"] == "done":
                heavy_done += 1

    most_avoided_category = None
    if cat_postponed:
        top_cat, cnt = cat_postponed.most_common(1)[0]
        if cnt >= 2:
            most_avoided_category = {"key": top_cat, "label": CATEGORY_LABELS.get(top_cat, top_cat), "count": cnt}

    strongest_category = None
    if cat_completed:
        top_c, cnt = cat_completed.most_common(1)[0]
        if cnt >= 2:
            strongest_category = {"key": top_c, "label": CATEGORY_LABELS.get(top_c, top_c), "count": cnt}

    heavy_task_avoidance = False
    if short_total >= 3 and heavy_total >= 2:
        if (short_done / short_total) >= (heavy_done / heavy_total) + 0.25:
            heavy_task_avoidance = True

    approach_scores: dict[str, int] = {}
    for row in support_rows:
        if not row["approach_key"] or row["helpful"] is None:
            continue
        approach_scores[row["approach_key"]] = approach_scores.get(row["approach_key"], 0) + (2 if row["helpful"] else -2)

    helpful_approaches = [k for k, v in sorted(approach_scores.items(), key=lambda kv: -kv[1]) if v > 0][:3]
    unhelpful_approaches = [k for k, v in sorted(approach_scores.items(), key=lambda kv: kv[1]) if v < 0][:3]

    sleep_vals = [int(c["sleep_hours"]) for c in care_rows if c["sleep_hours"] is not None]
    avg_sleep = round(sum(sleep_vals) / len(sleep_vals), 1) if sleep_vals else None

    recent_sleep_vals = [int(c["sleep_hours"]) for c in recent_care_3 if c["sleep_hours"] is not None]
    recent_avg_sleep = round(sum(recent_sleep_vals) / len(recent_sleep_vals), 1) if recent_sleep_vals else None

    postpone_events = sum(1 for e in events if e["event_type"] == "postponed")
    start_events = sum(1 for e in events if e["event_type"] == "started")

    top_barriers = [
        {"key": k, "label": BARRIER_LABELS.get(k, k), "count": count}
        for k, count in barrier_counts.most_common(3)
    ]

    # --- Self-Tuning Adaptive Suggestions (1-tap actionable!) ---
    adaptive_suggestions: list[dict[str, Any]] = []

    recent_finished = [
        int(s["actual_minutes"]) for s in recent_focus_14[:8]
        if s["ended_at"] and s["actual_minutes"] is not None and int(s["actual_minutes"]) > 0
    ]
    recent_early = [
        int(s["actual_minutes"]) for s in recent_focus_14[:8]
        if s["ended_at"] and s["outcome"] in {"paused", "interrupted"}
        and s["actual_minutes"] is not None and int(s["actual_minutes"]) > 0
        and int(s["actual_minutes"]) < int(s["planned_minutes"] or pref_focus)
    ]

    if len(recent_early) >= 3:
        med_dur = max(5, min(45, int(round(median(recent_early)))))
        if med_dur <= pref_focus - 3:
            adaptive_suggestions.append({
                "id": "adapt_focus_shorter",
                "action_type": "set_focus_minutes",
                "value": med_dur,
                "title": f"İdeal odak bloğunu {med_dur} dk yapalım mı?",
                "reason": f"Son oturumlarında çoğunlukla {med_dur}. dakika civarında durmuşsun. Varsayılan süreyi {med_dur} dakikaya çekmek başlama direncini düşürür.",
                "button_label": f"{med_dur} dk yap",
            })
    elif len(recent_finished) >= 4 and len(completed_durations) >= 4:
        med_comp = max(5, min(45, int(round(median(recent_finished)))))
        if med_comp >= pref_focus + 5 and med_comp <= 45:
            adaptive_suggestions.append({
                "id": "adapt_focus_longer",
                "action_type": "set_focus_minutes",
                "value": med_comp,
                "title": f"Odak bloğunu {med_comp} dk'ya çıkaralım mı?",
                "reason": f"Son oturumlarını rahatlıkla ortalama {med_comp} dakikada tamamlamışsın.",
                "button_label": f"{med_comp} dk yap",
            })

    distraction_hits = sum(
        1 for s in recent_focus_14
        if s["barrier"] == "distractions" or s["outcome"] == "interrupted"
    )
    if distraction_hits >= 2 and drift_min == 0:
        adaptive_suggestions.append({
            "id": "adapt_drift_on",
            "action_type": "set_drift_nudge",
            "value": 10,
            "title": "Kopma dürtmesini 10 dk olarak açalım mı?",
            "reason": "Son oturumlarında dikkat bölünmesi sık tekrarlamış. 10 dakikada bir yumuşak yoklama kopmayı erken yakalar.",
            "button_label": "10 dk dürtmeyi aç",
        })

    if recent_avg_sleep is not None and recent_avg_sleep < 6.0 and not low_bat:
        adaptive_suggestions.append({
            "id": "adapt_low_battery",
            "action_type": "enable_low_battery",
            "value": True,
            "title": "Bugün Düşük Pil Modu ile başlayalım mı?",
            "reason": f"Son 3 gündeki ortalama uykun {recent_avg_sleep} saat görünüyor. Ağır işleri geçici gizleyip sadece kısa adımları bırakabilirim.",
            "button_label": "Düşük Pil Modunu Aç",
        })

    pref_start = int(prof["preferred_start_hour"]) if prof and prof["preferred_start_hour"] is not None else 9
    if best_hour is not None and hour_counts[best_hour] >= 3 and abs(best_hour - pref_start) >= 2:
        adaptive_suggestions.append({
            "id": f"adapt_start_hour_{best_hour}",
            "action_type": "set_start_hour",
            "value": best_hour,
            "title": f"Plan başlangıcını verimli saatine ({best_hour:02d}:00) çekelim mi?",
            "reason": f"Tamamlanan odakların en sık {best_hour:02d}:00 civarında gerçekleşmiş. Gelecek gün planlarını {best_hour:02d}:00'dan başlatabilirim.",
            "button_label": f"{best_hour:02d}:00 yap",
        })

    summary_bullets: list[str] = []
    if best_hour is not None:
        summary_bullets.append(
            f"Tamamlanan odak oturumların en sık {best_hour:02d}:00 civarında ({_window_label(best_hour)}) yoğunlaşıyor."
        )
    if avg_focus_min is not None:
        summary_bullets.append(
            f"Sürdürülebilir ortalama odak bloğun şu an yaklaşık {avg_focus_min} dakika görünüyor."
        )
    if heavy_task_avoidance:
        summary_bullets.append(
            "15 dk ve altı kısa görevleri kolay bitirirken 25+ dk ağır işleri bekletme eğilimin var; büyük işleri alt adımlara bölmek sana daha iyi uyuyor."
        )
    if most_avoided_category:
        summary_bullets.append(
            f"En sık ertelenen kategori: {most_avoided_category['label']} ({most_avoided_category['count']} kez). Bu alanda 2 dakikalık ilk adım eşiği önceliklendiriliyor."
        )
    if helpful_approaches:
        readable = ", ".join(APPROACH_LABELS.get(k, k) for k in helpful_approaches[:2])
        summary_bullets.append(f"Sana en çok uyan destek yaklaşımları: {readable}.")
    if top_barriers:
        summary_bullets.append(f"Odaklanırken en sık karşılaştığın engel: {top_barriers[0]['label']}.")
    if total_drifts >= 3 and len(focus_rows) > 0:
        summary_bullets.append(
            f"Odak sırasında toplam {total_drifts} kez kopma dürtmesiyle geri döndün; kopma dürtmesini açık tutmak senin için işe yarıyor."
        )
    if avg_sleep is not None and avg_sleep < 6.5:
        summary_bullets.append(
            f"Kayıtlı ortalama uyku süren {avg_sleep} saat; az uykulu günlerde Düşük Pil Modu ile ilerlemek daha gerçekçi olur."
        )
    if active_rules:
        summary_bullets.append(
            f"Kişisel Kullanım Kılavuzunda {len(active_rules)} aktif kuralın önerilere doğrudan uygulanıyor."
        )
    if postpone_events >= 3 and postpone_events > start_events and not most_avoided_category:
        summary_bullets.append(
            "Görevleri planlayıp erteleme eğilimin artmış; Temiz Sayfa ile listeyi hafifletmek başlangıcı kolaylaştırır."
        )

    if not summary_bullets:
        summary_bullets.append(
            "Kullandıkça verimli saatlerin, ertelediğin iş türleri, odak süren ve sana uyan yaklaşımlar burada otomatik öğrenilecek."
        )

    # Merge smartwatch-derived ADHD suggestions & correlations cleanly
    try:
        watch_sum = build_health_watch_summary(conn, tz_offset_minutes=tz_offset_minutes)
        for ws in watch_sum.get("watch_adaptive_suggestions", []):
            if not any(x["action_type"] == ws["action_type"] for x in adaptive_suggestions):
                adaptive_suggestions.append(ws)
        for corr in watch_sum.get("correlations", [])[:2]:
            summary_bullets.append(corr)
    except Exception:
        pass

    return {
        "best_focus_hour": best_hour,
        "best_focus_window": _window_label(best_hour) if best_hour is not None else None,
        "avg_completed_focus_minutes": avg_focus_min,
        "most_avoided_category": most_avoided_category,
        "strongest_category": strongest_category,
        "heavy_task_avoidance": heavy_task_avoidance,
        "top_barriers": top_barriers,
        "total_drifts": total_drifts,
        "helpful_approaches": helpful_approaches,
        "helpful_approach_labels": [APPROACH_LABELS.get(k, k) for k in helpful_approaches],
        "unhelpful_approaches": unhelpful_approaches,
        "avg_sleep_hours": avg_sleep,
        "active_rules_count": len(active_rules),
        "adaptive_suggestions": adaptive_suggestions,
        "summary_bullets": summary_bullets,
        "data_points": len(focus_rows) + len(support_rows) + len(care_rows) + len(events),
    }


def _build_chart_series(
    days: int,
    now_local: datetime,
    focus_rows: list[sqlite3.Row],
    completed_tasks: list[sqlite3.Row],
    tz_offset_minutes: int,
) -> list[dict[str, Any]]:
    buckets: list[dict[str, Any]] = []
    if days <= 7:
        day_names = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"]
        start_day = (now_local - timedelta(days=6)).date()
        for i in range(7):
            d = start_day + timedelta(days=i)
            buckets.append({
                "key": d.isoformat(), "label": day_names[d.weekday()],
                "focus_minutes": 0, "tasks_completed": 0, "_start": d, "_end": d,
            })
    elif days <= 90:
        num_weeks = max(4, min(12, round(days / 7)))
        span = days / num_weeks
        base_date = (now_local - timedelta(days=days - 1)).date()
        for i in range(num_weeks):
            s_day = base_date + timedelta(days=int(round(i * span)))
            e_day = base_date + timedelta(days=min(days - 1, int(round((i + 1) * span)) - 1))
            buckets.append({
                "key": f"w{i+1}", "label": f"{s_day.day}/{s_day.month}",
                "focus_minutes": 0, "tasks_completed": 0, "_start": s_day, "_end": e_day,
            })
    else:
        month_names = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"]
        num_buckets = 6 if days == 180 else 12
        span = days / num_buckets
        base_date = (now_local - timedelta(days=days - 1)).date()
        for i in range(num_buckets):
            s_day = base_date + timedelta(days=int(round(i * span)))
            e_day = base_date + timedelta(days=min(days - 1, int(round((i + 1) * span)) - 1))
            label = month_names[s_day.month - 1]
            if days >= 730:
                label = f"{month_names[s_day.month - 1]} '{str(s_day.year)[2:]}"
            buckets.append({
                "key": f"m{i+1}", "label": label,
                "focus_minutes": 0, "tasks_completed": 0, "_start": s_day, "_end": e_day,
            })

    for s in focus_rows:
        started = parse_dt(s["started_at"])
        if not started:
            continue
        local_d = (started - timedelta(minutes=tz_offset_minutes)).date()
        mins = int(s["actual_minutes"] or 0)
        for b in buckets:
            if b["_start"] <= local_d <= b["_end"]:
                b["focus_minutes"] += mins
                break

    for t in completed_tasks:
        comp = parse_dt(t["completed_at"])
        if not comp:
            continue
        local_d = (comp - timedelta(minutes=tz_offset_minutes)).date()
        for b in buckets:
            if b["_start"] <= local_d <= b["_end"]:
                b["tasks_completed"] += 1
                break

    for b in buckets:
        b.pop("_start", None)
        b.pop("_end", None)
    return buckets


def build_period_insights(conn: sqlite3.Connection, period: str = "7d", tz_offset_minutes: int = 0) -> dict[str, Any]:
    days, period_label = PERIOD_MAP.get(period, PERIOD_MAP["7d"])
    now_utc = datetime.now(timezone.utc)
    now_local = now_utc - timedelta(minutes=tz_offset_minutes)
    since = now_utc - timedelta(days=days)
    prev_since = since - timedelta(days=days)

    all_tasks = conn.execute("SELECT * FROM tasks").fetchall()
    all_focus = conn.execute("SELECT * FROM focus_sessions").fetchall()
    all_checkins = conn.execute("SELECT * FROM checkins").fetchall()
    all_care = conn.execute("SELECT * FROM care_checkins").fetchall()
    all_events = conn.execute("SELECT * FROM task_events").fetchall()
    all_support = conn.execute("SELECT * FROM support_logs").fetchall()
    all_med_logs = conn.execute("SELECT * FROM medication_logs").fetchall()

    tasks_created = _rows_since(all_tasks, "created_at", since)
    completed = _rows_since(all_tasks, "completed_at", since)
    prev_completed_count = len(_rows_since(all_tasks, "completed_at", prev_since, since))

    focus = _rows_since(all_focus, "started_at", since)
    prev_focus = _rows_since(all_focus, "started_at", prev_since, since)

    checkins = _rows_since(all_checkins, "created_at", since)
    care = _rows_since(all_care, "created_at", since)
    period_events = _rows_since(all_events, "created_at", since)
    support_rows = _rows_since(all_support, "created_at", since)
    med_logs = _rows_since(all_med_logs, "logged_at", since)

    barrier_counts: Counter[str] = Counter()
    hour_counts: Counter[int] = Counter()
    period_drifts = 0
    for session in focus:
        period_drifts += int(session["drift_count"] or 0)
        if session["barrier"]:
            barrier_counts[session["barrier"]] += 1
        if session["outcome"] == "completed":
            started = parse_dt(session["started_at"])
            if started:
                local_hour = (started - timedelta(minutes=tz_offset_minutes)).hour
                hour_counts[local_hour] += 1

    common_barrier = barrier_counts.most_common(1)[0][0] if barrier_counts else None
    common_barrier_label = BARRIER_LABELS.get(common_barrier, common_barrier) if common_barrier else None
    best_hour = hour_counts.most_common(1)[0][0] if hour_counts else None

    avg_energy = round(sum(int(c["energy"]) for c in checkins) / len(checkins), 1) if checkins else None
    avg_mood = round(sum(int(c["mood"]) for c in checkins) / len(checkins), 1) if checkins else None
    sleep_vals = [int(c["sleep_hours"]) for c in care if c["sleep_hours"] is not None]
    avg_sleep = round(sum(sleep_vals) / len(sleep_vals), 1) if sleep_vals else None

    meals = sum(1 for c in care if c["ate_recently"] == 1)
    water = sum(1 for c in care if c["drank_water"] == 1)
    meds_taken = sum(1 for m in med_logs if m["action"] == "taken")

    focus_minutes = sum(int(s["actual_minutes"] or 0) for s in focus)
    prev_focus_minutes = sum(int(s["actual_minutes"] or 0) for s in prev_focus)
    completed_focus = sum(1 for s in focus if s["outcome"] == "completed")

    started_in_period = sum(1 for e in period_events if e["event_type"] == "started")
    postponed_in_period = sum(1 for e in period_events if e["event_type"] == "postponed")
    parked_in_period = sum(1 for e in period_events if e["event_type"] == "parked")

    helpful_support = sum(1 for r in support_rows if r["helpful"] == 1)
    rated_support = sum(1 for r in support_rows if r["helpful"] is not None)

    if not tasks_created and not completed and not focus and not checkins and not care and not support_rows:
        observation = f"{period_label} için henüz yeterli kayıt yok. Birkaç gün kullandıkça kişisel örüntülerin oluşacak."
    elif common_barrier_label:
        observation = f"{period_label} içinde odak oturumlarında en sık karşılaşılan zorlanma: {common_barrier_label}."
    elif best_hour is not None:
        observation = f"{period_label} içinde tamamlanan odakların en sık {best_hour:02d}:00 civarında ({_window_label(best_hour)}) gerçekleşmiş."
    elif len(completed) > 0:
        observation = f"{period_label} içinde {len(completed)} görev tamamladın. Kayıtların arttıkça zaman ve engel örüntüleri netleşecek."
    else:
        observation = f"{period_label} kayıtların birikiyor; kesin bir örüntü için birkaç oturum daha gerekli."

    habit_profile = build_habit_profile(conn, tz_offset_minutes=tz_offset_minutes)
    chart_series = _build_chart_series(days, now_local, focus, completed, tz_offset_minutes)

    return {
        "period": period,
        "period_days": days,
        "period_label": period_label,
        "tasks_created": len(tasks_created),
        "tasks_completed": len(completed),
        "tasks_completed_prev": prev_completed_count,
        "focus_sessions": len(focus),
        "focus_minutes": focus_minutes,
        "focus_minutes_prev": prev_focus_minutes,
        "completed_focus_sessions": completed_focus,
        "average_energy": avg_energy,
        "average_mood": avg_mood,
        "average_sleep_hours": avg_sleep,
        "care_checkins": len(care),
        "meals_logged": meals,
        "water_logged": water,
        "meds_taken_count": meds_taken,
        "support_sessions": len(support_rows),
        "support_helpful_rate": round((helpful_support / rated_support) * 100) if rated_support else None,
        "most_reported_barrier": common_barrier_label,
        "most_common_completed_focus_hour": best_hour,
        "task_start_count": started_in_period,
        "task_postpone_count": postponed_in_period,
        "task_parked_count": parked_in_period,
        "focus_drift_count": period_drifts,
        "chart_series": chart_series,
        "habit_profile": habit_profile,
        "observation": observation,
        "caution": "Bu rapor yalnızca girdiğin kayıtların özetidir; klinik değerlendirme veya DEHB şiddeti ölçümü değildir.",
    }
