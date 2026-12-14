(() => {
  "use strict";

  const DB_KEY = "mira_offline_db_v16";
  const IDB_NAME = "mira_offline_idb";
  const IDB_STORE = "kv";

  const PERIOD_MAP = {
    "7d": [7, "Son 7 Gün"],
    "30d": [30, "Son 1 Ay"],
    "60d": [60, "Son 2 Ay"],
    "90d": [90, "Son 3 Ay"],
    "180d": [180, "Son 6 Ay"],
    "365d": [365, "Son 1 Yıl"],
    "730d": [730, "Son 2 Yıl"],
  };

  const APP_CAT_LABELS = {
    social: "Sosyal Medya",
    video: "Video / Yayın",
    game: "Oyun",
    messaging: "Mesajlaşma",
    work: "Çalışma / Üretkenlik",
    other: "Diğer",
  };

  const BARRIER_LABELS = {
    starting: "İşe başlamak",
    sustaining: "İşi sürdürmek",
    distractions: "Dikkat dağılması",
    time: "Zaman yönetimi",
    overwhelm: "Bunalmışlık",
    transitions: "Görev geçişi",
    fatigue: "Yorgunluk",
  };

  const CATEGORY_LABELS = {
    study: "Ders / Tez",
    work: "İş",
    health: "Sağlık",
    home: "Ev işleri",
    personal: "Kişisel",
  };

  const APPROACH_LABELS = {
    micro_start: "2 dakikalık küçük başlangıç",
    reduce_demands: "Günün yükünü azaltmak",
    externalize: "Aklındakileri dışarı dökmek",
    single_task: "Tek işe odaklanmak",
    sensory_reduce: "Uyaranları azaltmak",
    body_water: "Su molası",
    body_food: "Pratik atıştırmalık",
    body_rest: "Kısa dinlenme",
    pause: "Kısa mola ve duraklama",
    visible_time: "Görsel zamanlayıcı",
    connection: "Güvendiğin biriyle temas",
    environment: "Ortamı sadeleştirmek",
    delay_decision: "Kararı bekletmek",
    resume_marker: "Kaldığın yeri işaretlemek",
    short_block: "Kısa çalışma bloğu",
  };

  const STOPWORDS_TR = new Set([
    "ve", "veya", "ama", "fakat", "cunku", "gibi", "icin", "ile", "bir", "bu", "su", "o",
    "ben", "sen", "biz", "cok", "az", "daha", "en", "hem", "ya", "da", "de", "ki", "mi",
    "mu", "suan", "simdi", "bugun", "yarin", "dun", "hic", "hep", "artik", "zaten", "bile",
    "olarak", "kadar", "sonra", "once", "gerek", "lazim", "istiyorum", "istemiyorum",
    "yapamiyorum", "edemiyorum", "oluyor", "olmuyor", "var", "yok", "nasil", "neden",
    "biraz", "asiri", "fazla", "gercekten", "sadece", "galiba", "sanirim", "kendimi",
    "hissediyorum", "zor", "zorlaniyorum", "bunaldim", "yorgunum", "bana", "asla", "onerme",
    "soyleme", "yapma", "deme", "isteme", "olmasin", "yerine",
  ]);

  const URGENT_RE = [
    /\bintihar\b/, /kendimi\s+oldur/, /kendime\s+zarar/, /yasamak\s+istemiyorum/,
    /olmek\s+istiyorum/, /canima\s+kiy/, /hayatima\s+son/, /her\s+seyi\s+bitirmek\s+istiyorum/,
    /\bkill\s+myself\b/, /\bsuicide\b/, /\bself\s*harm\b/,
  ];

  function uuid() {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function utcIso() { return new Date().toISOString(); }
  function pad2(n) { return String(n).padStart(2, "0"); }

  function localDateFromTz(tzOffsetMin = 0, baseDate = new Date()) {
    const ms = baseDate.getTime() - tzOffsetMin * 60000;
    const d = new Date(ms);
    return {
      iso: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
      hour: d.getUTCHours(),
      minute: d.getUTCMinutes(),
      weekdayPy: (d.getUTCDay() + 6) % 7,
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
      utcDate: d,
    };
  }

  function normalizeTr(text) {
    return String(text || "")
      .replace(/[çÇ]/g, "c").replace(/[ğĞ]/g, "g").replace(/[ıIİ]/g, "i")
      .replace(/[öÖ]/g, "o").replace(/[şŞ]/g, "s").replace(/[üÜ]/g, "u")
      .toLowerCase().replace(/\s+/g, " ").trim();
  }

  function tokenizeTr(text) {
    return normalizeTr(text).match(/[a-z0-9]+/g) || [];
  }

  function hasTerm(tokens, term) {
    return tokens.some((t) => t === term || (term.length >= 4 && t.startsWith(term)));
  }

  function hasUrgentSignal(text) {
    if (!text || !text.trim()) return false;
    const norm = normalizeTr(text);
    return URGENT_RE.some((re) => re.test(norm));
  }

  function defaultProfile() {
    return {
      id: 1,
      display_name: "Kullanıcı",
      main_difficulties: ["starting"],
      active_difficulties: [],
      support_style: "gentle",
      preferred_focus_minutes: 15,
      preferred_start_hour: 9,
      reminder_enabled: false,
      ai_support_enabled: false,
      low_battery_mode: false,
      drift_nudge_minutes: 10,
      focus_leave_nudge_sec: 45,
      theme_mode: "light",
      digital_wellbeing_enabled: true,
      watch_sync_enabled: true,
      onboarding_completed: false,
      gemini_configured: false,
      shortcut_exists: false,
      updated_at: null,
    };
  }

  function emptyDb() {
    return {
      profile: defaultProfile(),
      rules: [],
      tasks: [],
      task_events: [],
      focus_sessions: [],
      checkins: [],
      care_checkins: [],
      routines: [],
      medications: [],
      medication_logs: [],
      support_logs: [],
      app_usage_logs: [],
      app_limits: [],
      health_metrics: [],
      tombstones: { tasks: [], rules: [], routines: [], medications: [], app_limits: [] },
      sync_meta: { last_native_usage_sync: null, last_native_health_sync: null, last_server_sync: null, last_cloud_sync: null },
    };
  }

  function openIdb() {
    return new Promise((resolve) => {
      try {
        if (typeof indexedDB === "undefined") return resolve(null);
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(IDB_STORE)) {
            req.result.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  function mirrorToIndexedDB(rawStr) {
    openIdb().then((idb) => {
      if (!idb) return;
      try {
        const tx = idb.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(rawStr, DB_KEY);
      } catch {}
    });
  }

  let _hydratePromise = null;
  function hydrateFromIndexedDB() {
    if (_hydratePromise) return _hydratePromise;
    _hydratePromise = new Promise((resolve) => {
      try {
        const existing = localStorage.getItem(DB_KEY);
        if (existing) {
          JSON.parse(existing);
          return resolve(false);
        }
      } catch {
        // Corrupted localStorage -> attempt IndexedDB recovery
      }
      openIdb().then((idb) => {
        if (!idb) return resolve(false);
        try {
          const tx = idb.transaction(IDB_STORE, "readonly");
          const getReq = tx.objectStore(IDB_STORE).get(DB_KEY);
          getReq.onsuccess = () => {
            try {
              const raw = getReq.result;
              if (typeof raw === "string" && raw.trim()) {
                JSON.parse(raw);
                localStorage.setItem(DB_KEY, raw);
                return resolve(true);
              }
            } catch {}
            resolve(false);
          };
          getReq.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    });
    return _hydratePromise;
  }

  function loadDb() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return emptyDb();
      const parsed = JSON.parse(raw);
      return { ...emptyDb(), ...parsed, profile: { ...defaultProfile(), ...(parsed.profile || {}) } };
    } catch {
      return emptyDb();
    }
  }

  function saveDb(db) {
    const raw = JSON.stringify(db);
    localStorage.setItem(DB_KEY, raw);
    mirrorToIndexedDB(raw);
  }

  const TOMBSTONE_MAX_AGE_MS = 90 * 86400000;

  function pruneTombstonesByAge(list) {
    const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
    const arr = (list || []).filter((x) => {
      const ts = Date.parse(typeof x === "string" ? "" : (x?.deleted_at || ""));
      return Number.isNaN(ts) ? true : ts >= cutoff;
    });
    return arr.length > 2000 ? arr.slice(-2000) : arr;
  }

  function addTombstone(db, entityType, id) {
    if (!id) return;
    if (!db.tombstones || typeof db.tombstones !== "object") {
      db.tombstones = { tasks: [], rules: [], routines: [], medications: [], app_limits: [] };
    }
    const list = Array.isArray(db.tombstones[entityType]) ? db.tombstones[entityType] : [];
    const filtered = list.filter((x) => (typeof x === "string" ? x : x.id) !== id);
    filtered.push({ id: String(id), deleted_at: utcIso() });
    db.tombstones[entityType] = pruneTombstonesByAge(filtered);
  }

  function guessCategory(text) {
    const tokens = tokenizeTr(text);
    const map = {
      study: ["tez", "tezi", "tezim", "odev", "ders", "sinav", "kaynak", "makale", "universite", "proje", "sunum"],
      work: ["is", "isi", "iste", "isim", "toplanti", "musteri", "ofis", "staj", "mail", "rapor", "fatura"],
      health: ["doktor", "ilac", "spor", "yuruyus", "randevu", "saglik", "uyku", "eczane"],
      home: ["temizlik", "camasir", "bulasik", "alisveris", "ev", "evi", "evde", "evim", "oda", "odayi", "odam", "mutfak", "market"],
    };
    for (const [cat, words] of Object.entries(map)) {
      if (words.some((w) => hasTerm(tokens, w))) return cat;
    }
    return "personal";
  }

  function defaultSubsteps(title, category) {
    const t = String(title || "").slice(0, 60);
    const map = {
      study: [`'${t}' için ilgili dosya veya kaynağı sadece aç.`, "Kaldığın veya başlayacağın tek başlığı işaretle.", "5 dakikalık sayaç başlatıp sadece ilk taslağı yaz."],
      work: [`'${t}' için gereken belgeyi veya kişiyi ekranda aç.`, "Yapılacak ilk somut işlemi tek cümleyle netleştir.", "Sadece ilk 5 dakikalık parçayı tamamla."],
      health: ["Gerekli bilgi, numara veya malzemeyi elinin altına al.", "Uygun zamanı kontrol edip tek bir adım at.", "Tamamladıktan sonra kaydını işaretle."],
      home: ["Sadece ilk kullanacağın tek malzemeyi çıkar.", "Bütün alan yerine yalnızca en görünür küçük parçayı 3 dakika yap.", "Süre bitince dur veya istersen devam et."],
      personal: [`'${t}' için gereken tek nesneyi veya sayfayı önüne al.`, "2 dakikada bitecek en küçük başlangıç hareketini yap.", "Bitirme zorunluluğu olmadan 5 dakika dene."],
    };
    return map[category] || map.personal;
  }

  function matchScheduleRule(rules, hour) {
    const heavyKw = ["agir", "zor", "yuksek", "uzun", "karmasik", "buyuk", "tez", "proje", "sinav"];
    for (const r of rules) {
      if (!r.enabled || (r.rule_type !== "schedule" && r.rule_type !== "avoid")) continue;
      const norm = normalizeTr(r.text);
      if (!heavyKw.some((w) => norm.includes(w))) continue;
      const mAfter = norm.match(/\b([01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:ten|tan|den|dan)?\s*sonra/);
      if (mAfter && hour >= Number(mAfter[1])) return r.text;
      const mBefore = norm.match(/\b([01]?\d|2[0-3])(?::[0-5]\d)?\s*(?:ten|tan|den|dan)?\s*once/);
      if (mBefore && hour < Number(mBefore[1])) return r.text;
      if (norm.includes("sabah") && hour >= 6 && hour < 12) return r.text;
      if ((norm.includes("ogle") || norm.includes("oglen")) && hour >= 12 && hour < 17) return r.text;
      if (norm.includes("aksam") && hour >= 17 && hour < 22) return r.text;
      if (norm.includes("gece") && (hour >= 22 || hour < 6)) return r.text;
    }
    return null;
  }

  function activeTaskSort(a, b) {
    const aDue = a.due_at ? 0 : 1;
    const bDue = b.due_at ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;
    if (a.due_at && b.due_at && a.due_at !== b.due_at) return a.due_at.localeCompare(b.due_at);
    if ((b.priority || 2) !== (a.priority || 2)) return (b.priority || 2) - (a.priority || 2);
    return String(a.created_at || "").localeCompare(String(b.created_at || ""));
  }

  function isOverdueOrStale(task, todayIso, staleMs) {
    if (task.due_at && String(task.due_at).slice(0, 10) < todayIso) return true;
    const cMs = Date.parse(task.created_at || "");
    if (!Number.isNaN(cMs) && cMs < staleMs && (task.status === "inbox" || task.status === "planned")) return true;
    return false;
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  function windowLabel(h) {
    if (h >= 6 && h < 12) return "Sabah";
    if (h >= 12 && h < 17) return "Öğleden sonra";
    if (h >= 17 && h < 22) return "Akşam";
    return "Gece";
  }

  function buildDigitalWellbeing(db, tz = 0) {
    const loc = localDateFromTz(tz);
    const todayIso = loc.iso;
    const cutoff7 = localDateFromTz(tz, new Date(Date.now() - 6 * 86400000)).iso;

    const todayRows = db.app_usage_logs.filter((r) => r.log_date === todayIso).sort((a, b) => b.minutes - a.minutes);
    const weekRows = db.app_usage_logs.filter((r) => r.log_date >= cutoff7);
    const limitsByLower = new Map(db.app_limits.map((l) => [String(l.app_name).toLowerCase(), l]));

    let totalToday = 0, totalDist = 0, totalLate = 0;
    const over = [], near = [];
    const todayApps = todayRows.map((r) => {
      const mins = Number(r.minutes || 0);
      const late = Number(r.late_night_minutes || 0);
      totalToday += mins;
      totalLate += late;
      if (["social", "video", "game"].includes(r.category)) totalDist += mins;
      const lim = limitsByLower.get(String(r.app_name).toLowerCase());
      const limitMin = lim && lim.enabled ? Number(lim.daily_limit_minutes) : null;
      let status = "normal", pct = null;
      if (limitMin) {
        pct = Math.min(200, Math.round((mins / limitMin) * 100));
        if (mins > limitMin) { status = "over"; over.push({ app_name: r.app_name, minutes: mins, limit: limitMin }); }
        else if (mins >= Math.round(limitMin * 0.8)) { status = "near"; near.push({ app_name: r.app_name, minutes: mins, limit: limitMin }); }
      }
      return {
        ...r,
        category_label: APP_CAT_LABELS[r.category] || "Diğer",
        limit_minutes: limitMin,
        limit_pct: pct,
        status,
      };
    });

    const topTask = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort)[0];
    const insights = [];
    if (!todayApps.length) {
      insights.push("Henüz bugünkü ekran süresi verisi yok. Telefon uygulamasında Dijital Sağlık iznini verdiğinde veriler burada otomatik akar.");
    } else {
      if (over.length) {
        const a = over[0];
        const hint = topTask ? ` İstersen '${topTask.title.slice(0, 36)}' için sadece 2 dakikalık ilk adımla dönelim.` : "";
        insights.push(`${a.app_name} için ${a.limit} dk hedefin vardı (şu an ${a.minutes} dk). Beynin biraz mola aramış olabilir; yargı yok.${hint}`);
      } else if (near.length) {
        const a = near[0];
        insights.push(`${a.app_name} hedefine yaklaştın (${Math.max(0, a.limit - a.minutes)} dk kaldı). Süre bitince yumuşak bir kapanış noktası seçebilirsin.`);
      } else if (totalDist >= 60 && topTask) {
        insights.push(`Bugün sosyal/video uygulamalarında ${totalDist} dk geçmiş. '${topTask.title.slice(0, 36)}' işini 5 dakikalık küçük bir blokla deneyelim mi?`);
      } else {
        insights.push(`Bugün toplam ${totalToday} dk uygulama kullanımı görünüyor; hedeflerinle dengeli gidiyorsun.`);
      }
      if (totalLate >= 25) {
        insights.push(`23:00 sonrası ${totalLate} dk ekran süresi var. Bu akşam 15 dk erken bırakmak yarınki odağını rahatlatır.`);
      }
    }

    const byDay = {};
    weekRows.forEach((r) => { byDay[r.log_date] = (byDay[r.log_date] || 0) + Number(r.minutes || 0); });
    const daysCnt = Object.keys(byDay).length;
    const avg7d = daysCnt ? Math.round(Object.values(byDay).reduce((a, b) => a + b, 0) / daysCnt) : 0;

    return {
      date: todayIso,
      total_today_minutes: totalToday,
      distraction_today_minutes: totalDist,
      late_night_today_minutes: totalLate,
      avg_7d_minutes: avg7d,
      today_apps: todayApps,
      limits: db.app_limits.map((l) => ({
        ...l,
        today_minutes: todayApps.find((a) => a.app_name.toLowerCase() === l.app_name.toLowerCase())?.minutes || 0,
      })),
      insights,
      last_sync: db.sync_meta?.last_native_usage_sync || null,
      note: "Bu ekran suçluluk üretmek için değil, dikkat akışını ve hedeflerini sakinçe dengelemek içindir.",
    };
  }

  function buildHealthWatch(db, tz = 0) {
    const loc = localDateFromTz(tz);
    const todayIso = loc.iso;
    const rows = [...db.health_metrics].sort((a, b) => String(b.metric_date).localeCompare(String(a.metric_date))).slice(0, 30);
    const today = rows.find((r) => r.metric_date === todayIso) || null;
    const latest = today || rows[0] || null;

    const hrs = rows.map((r) => r.resting_hr).filter((v) => v != null);
    const avgHr = hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null;
    const sleeps = rows.map((r) => r.sleep_hours).filter((v) => v != null);
    const avgSleep = sleeps.length ? Math.round((sleeps.reduce((a, b) => a + b, 0) / sleeps.length) * 10) / 10 : null;
    const stepsArr = rows.map((r) => r.steps).filter((v) => v != null);
    const avgSteps = stepsArr.length ? Math.round(stepsArr.reduce((a, b) => a + b, 0) / stepsArr.length) : null;

    let readiness = { level: "unknown", label: "Veri bekleniyor", advice: "Sağlık iznini bağladığında günlük temponu uyku, nabız ve harekete göre otomatik uyarlayacağım." };
    const signals = [];
    const watchSugs = [];
    const activeCount = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).length;

    if (today) {
      let score = 75;
      if (today.sleep_hours != null) {
        if (today.sleep_hours < 6.0) {
          score -= 28;
          signals.push({ kind: "sleep", title: "Bilişsel Pil Düşük (Uyku)", body: `Bugün ${today.sleep_hours} saat uyku görünüyor. 10 dakikalık mikro adımlarla gitmek daha gerçekçi.`, action_mode: "low_battery" });
          if (!db.profile.low_battery_mode) {
            watchSugs.push({
              id: `watch_low_bat_${todayIso}`,
              action_type: "enable_low_battery",
              value: true,
              title: `Uyku ${today.sleep_hours} saat — Düşük Pil Modunu açalım mı?`,
              reason: "Akıllı saat uyku verin 6 saatin altında. Ağır işleri geçici gizleyip sadece kısa adımları bırakabilirim.",
              button_label: "Düşük Pil Modunu Aç",
            });
          }
        } else if (today.sleep_hours >= 7.0) score += 10;
      }
      if (today.sleep_score != null && today.sleep_score < 60) {
        score -= 15;
        signals.push({ kind: "sleep_quality", title: "Uyku Kalitesi Düşük", body: `Uyku skoru ${today.sleep_score}/100. Gün içine kısa nefes araları ekle.`, action_mode: "basic_needs" });
      }
      const hrUp = today.resting_hr != null && avgHr != null && hrs.length >= 3 && today.resting_hr >= avgHr + 8;
      if ((today.stress_score != null && today.stress_score >= 68) || hrUp) {
        score -= 20;
        const why = today.stress_score >= 68 ? `stres skoru ${today.stress_score}/100` : `dinlenme nabzı ortalamanın üstünde (${today.resting_hr} bpm)`;
        signals.push({ kind: "stress", title: "Yüksek Uyarılma Sinyali", body: `Saat verisinde ${why} görünüyor. Zorlu işe itmek yerine önce 3 dakikalık uyaran azaltma molası işe yarayabilir.`, action_mode: "overstimulated" });
      }
      if (today.steps != null && today.steps < 1800 && loc.hour >= 13 && activeCount > 0) {
        signals.push({ kind: "movement", title: "DEHB Kilidi Açıcı (Hareket)", body: `Bugün henüz ${today.steps} adım görünüyor. 3 dk ayağa kalkıp su almak başlama felcini kırabilir.`, action_mode: "starting" });
      } else if (today.steps != null && today.steps >= 5000) {
        score += 8;
        signals.push({ kind: "movement_good", title: "Hareket Desteği İyi", body: `Bugün ${today.steps.toLocaleString("tr-TR")} adım atmışsın; fiziksel hareket dikkat düzenlemesine doğal destek sağlar.`, action_mode: null });
      }
      score = Math.max(15, Math.min(100, score));
      readiness = score >= 75
        ? { level: "high", label: "Dengeli Tempo", score, advice: "Beden sinyallerin bugün dengeli görünüyor; normal odak bloklarınla ilerleyebilirsin." }
        : score >= 50
          ? { level: "medium", label: "Orta Tempo", score, advice: "Kısa bloklar ve aralara küçük molalar koymak bugün daha verimli olur." }
          : { level: "low", label: "Nazik Tempo Önerilir", score, advice: "Uyku veya stres sinyalleri yüksek yük gösteriyor; bugün beklentini küçült." };
    }

    const correlations = [];
    if (rows.length >= 3) {
      const focusByDay = {};
      db.focus_sessions.forEach((s) => {
        if (!s.actual_minutes) return;
        const dIso = localDateFromTz(tz, new Date(s.started_at)).iso;
        focusByDay[dIso] = (focusByDay[dIso] || 0) + Number(s.actual_minutes || 0);
      });
      const goodSleep = rows.filter((r) => r.sleep_hours >= 7 && focusByDay[r.metric_date]).map((r) => focusByDay[r.metric_date]);
      const lowSleep = rows.filter((r) => r.sleep_hours != null && r.sleep_hours < 6.5 && focusByDay[r.metric_date]).map((r) => focusByDay[r.metric_date]);
      if (goodSleep.length && lowSleep.length) {
        const g = Math.round(goodSleep.reduce((a, b) => a + b, 0) / goodSleep.length);
        const l = Math.round(lowSleep.reduce((a, b) => a + b, 0) / lowSleep.length);
        correlations.push(`7+ saat uyuduğun günlerde ortalama ${g} dk, 6.5 saat altı günlerde ${l} dk odaklanmışsın.`);
      }
    }

    return {
      date: todayIso,
      today,
      latest,
      baselines: { avg_resting_hr: avgHr, avg_sleep_hours: avgSleep, avg_steps: avgSteps },
      readiness,
      adhd_signals: signals,
      watch_adaptive_suggestions: watchSugs,
      correlations,
      history: rows.slice(0, 14),
      last_sync: db.sync_meta?.last_native_health_sync || null,
      caution: "Akıllı saat verileri yalnızca günlük tempoyu uyarlamak içindir; tıbbi tanı, kalp/uyku teşhisi veya ilaç doz kararı yerine geçmez.",
    };
  }

  function buildHabitProfile(db, tz = 0) {
    const nowMs = Date.now();
    const since90 = nowMs - 90 * 86400000;
    const since14 = nowMs - 14 * 86400000;
    const since3 = nowMs - 3 * 86400000;
    const prof = db.profile;
    const prefFocus = Number(prof.preferred_focus_minutes || 15);
    const driftMin = prof.drift_nudge_minutes != null ? Number(prof.drift_nudge_minutes) : 10;
    const prefStart = prof.preferred_start_hour != null ? Number(prof.preferred_start_hour) : 9;

    const focusRows = db.focus_sessions.filter((s) => Date.parse(s.started_at) >= since90);
    const recent14 = focusRows.filter((s) => Date.parse(s.started_at) >= since14);
    const supportRows = db.support_logs.filter((s) => Date.parse(s.created_at) >= since90);
    const careRows = db.care_checkins.filter((c) => Date.parse(c.created_at) >= since90);
    const recentCare3 = careRows.filter((c) => Date.parse(c.created_at) >= since3);
    const events = db.task_events.filter((e) => Date.parse(e.created_at) >= since90);
    const recentTasks = db.tasks.filter((t) => Date.parse(t.created_at) >= since90);

    const hourCounts = {};
    const barrierCounts = {};
    const completedDurs = [];
    let totalDrifts = 0;

    focusRows.forEach((s) => {
      totalDrifts += Number(s.drift_count || 0);
      if (s.barrier) barrierCounts[s.barrier] = (barrierCounts[s.barrier] || 0) + 1;
      if (s.outcome === "completed") {
        const h = localDateFromTz(tz, new Date(s.started_at)).hour;
        hourCounts[h] = (hourCounts[h] || 0) + 1;
        if (s.actual_minutes > 0) completedDurs.push(Number(s.actual_minutes));
      }
    });

    const bestHourEntry = Object.entries(hourCounts).sort((a, b) => b[1] - a[1])[0];
    const bestHour = bestHourEntry ? Number(bestHourEntry[0]) : null;
    const avgFocus = completedDurs.length ? Math.round(completedDurs.reduce((a, b) => a + b, 0) / completedDurs.length) : null;

    // Category avoidance & heavy-task completion pattern analysis (parity with habit_engine.py)
    const catPostponed = {};
    const catCompleted = {};
    let shortDone = 0, shortTotal = 0, heavyDone = 0, heavyTotal = 0;
    recentTasks.forEach((t) => {
      const cat = t.category || "personal";
      const pCount = Number(t.postpone_count || 0);
      if (pCount > 0) catPostponed[cat] = (catPostponed[cat] || 0) + pCount;
      if (t.status === "done") catCompleted[cat] = (catCompleted[cat] || 0) + 1;
      const est = Number(t.estimated_minutes || 15);
      if (est <= 15) {
        shortTotal += 1;
        if (t.status === "done") shortDone += 1;
      } else if (est >= 25) {
        heavyTotal += 1;
        if (t.status === "done") heavyDone += 1;
      }
    });

    let mostAvoidedCategory = null;
    const topPostponed = Object.entries(catPostponed).sort((a, b) => b[1] - a[1])[0];
    if (topPostponed && topPostponed[1] >= 2) {
      mostAvoidedCategory = { key: topPostponed[0], label: CATEGORY_LABELS[topPostponed[0]] || topPostponed[0], count: topPostponed[1] };
    }

    let strongestCategory = null;
    const topCompleted = Object.entries(catCompleted).sort((a, b) => b[1] - a[1])[0];
    if (topCompleted && topCompleted[1] >= 2) {
      strongestCategory = { key: topCompleted[0], label: CATEGORY_LABELS[topCompleted[0]] || topCompleted[0], count: topCompleted[1] };
    }

    const heavyTaskAvoidance = shortTotal >= 3 && heavyTotal >= 2 && (shortDone / shortTotal) >= (heavyDone / heavyTotal) + 0.25;

    const approachScores = {};
    supportRows.forEach((r) => {
      if (!r.approach_key || r.helpful == null) return;
      approachScores[r.approach_key] = (approachScores[r.approach_key] || 0) + (r.helpful ? 2 : -2);
    });
    const helpfulApproaches = Object.entries(approachScores).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k);
    const unhelpfulApproaches = Object.entries(approachScores).filter(([, v]) => v < 0).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([k]) => k);

    const allSleeps = careRows.map((c) => c.sleep_hours).filter((v) => v != null).map(Number);
    const avgSleep = allSleeps.length ? Math.round((allSleeps.reduce((a, b) => a + b, 0) / allSleeps.length) * 10) / 10 : null;
    const recentSleeps = recentCare3.map((c) => c.sleep_hours).filter((v) => v != null).map(Number);
    const recAvgSleep = recentSleeps.length ? Math.round((recentSleeps.reduce((a, b) => a + b, 0) / recentSleeps.length) * 10) / 10 : null;

    const postponeEvents = events.filter((e) => e.event_type === "postponed").length;
    const startEvents = events.filter((e) => e.event_type === "started").length;
    const topBarriers = Object.entries(barrierCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, count]) => ({ key: k, label: BARRIER_LABELS[k] || k, count }));

    // --- Self-Tuning Adaptive Suggestions (parity with habit_engine.py) ---
    const adaptive = [];
    const recentFinished = recent14.slice(0, 8)
      .filter((s) => s.ended_at && s.actual_minutes != null && Number(s.actual_minutes) > 0)
      .map((s) => Number(s.actual_minutes));
    const earlyStops = recent14.slice(0, 8)
      .filter((s) => s.ended_at && (s.outcome === "paused" || s.outcome === "interrupted") && Number(s.actual_minutes) > 0 && Number(s.actual_minutes) < Number(s.planned_minutes || prefFocus))
      .map((s) => Number(s.actual_minutes));

    if (earlyStops.length >= 3) {
      const med = Math.max(5, Math.min(45, Math.round(median(earlyStops))));
      if (med <= prefFocus - 3) {
        adaptive.push({
          id: "adapt_focus_shorter",
          action_type: "set_focus_minutes",
          value: med,
          title: `İdeal odak bloğunu ${med} dk yapalım mı?`,
          reason: `Son oturumlarında çoğunlukla ${med}. dakika civarında durmuşsun. Varsayılan süreyi ${med} dakikaya çekmek başlama direncini düşürür.`,
          button_label: `${med} dk yap`,
        });
      }
    } else if (recentFinished.length >= 4 && completedDurs.length >= 4) {
      const medComp = Math.max(5, Math.min(45, Math.round(median(recentFinished))));
      if (medComp >= prefFocus + 5 && medComp <= 45) {
        adaptive.push({
          id: "adapt_focus_longer",
          action_type: "set_focus_minutes",
          value: medComp,
          title: `Odak bloğunu ${medComp} dk'ya çıkaralım mı?`,
          reason: `Son oturumlarını rahatlıkla ortalama ${medComp} dakikada tamamlamışsın.`,
          button_label: `${medComp} dk yap`,
        });
      }
    }

    const distractionHits = recent14.filter((s) => s.barrier === "distractions" || s.outcome === "interrupted").length;
    if (distractionHits >= 2 && driftMin === 0) {
      adaptive.push({
        id: "adapt_drift_on",
        action_type: "set_drift_nudge",
        value: 10,
        title: "Kopma dürtmesini 10 dk olarak açalım mı?",
        reason: "Son oturumlarında dikkat bölünmesi sık tekrarlamış. 10 dakikada bir yumuşak yoklama kopmayı erken yakalar.",
        button_label: "10 dk dürtmeyi aç",
      });
    }

    if (recAvgSleep != null && recAvgSleep < 6 && !prof.low_battery_mode) {
      adaptive.push({
        id: "adapt_low_battery",
        action_type: "enable_low_battery",
        value: true,
        title: "Bugün Düşük Pil Modu ile başlayalım mı?",
        reason: `Son 3 gündeki ortalama uykun ${recAvgSleep} saat görünüyor. Ağır işleri geçici gizleyip sadece kısa adımları bırakabilirim.`,
        button_label: "Düşük Pil Modunu Aç",
      });
    }

    if (bestHour != null && (hourCounts[bestHour] || 0) >= 3 && Math.abs(bestHour - prefStart) >= 2) {
      adaptive.push({
        id: `adapt_start_hour_${bestHour}`,
        action_type: "set_start_hour",
        value: bestHour,
        title: `Plan başlangıcını verimli saatine (${pad2(bestHour)}:00) çekelim mi?`,
        reason: `Tamamlanan odakların en sık ${pad2(bestHour)}:00 civarında gerçekleşmiş. Gelecek gün planlarını ${pad2(bestHour)}:00'dan başlatabilirim.`,
        button_label: `${pad2(bestHour)}:00 yap`,
      });
    }

    const watchSum = buildHealthWatch(db, tz);
    (watchSum.watch_adaptive_suggestions || []).forEach((ws) => {
      if (!adaptive.some((x) => x.action_type === ws.action_type)) adaptive.push(ws);
    });

    const bullets = [];
    if (bestHour != null) bullets.push(`Tamamlanan odak oturumların en sık ${pad2(bestHour)}:00 civarında (${windowLabel(bestHour)}) yoğunlaşıyor.`);
    if (avgFocus != null) bullets.push(`Sürdürülebilir ortalama odak bloğun şu an yaklaşık ${avgFocus} dakika görünüyor.`);
    if (heavyTaskAvoidance) bullets.push("15 dk ve altı kısa görevleri kolay bitirirken 25+ dk ağır işleri bekletme eğilimin var; büyük işleri alt adımlara bölmek sana daha iyi uyuyor.");
    if (mostAvoidedCategory) bullets.push(`En sık ertelenen kategori: ${mostAvoidedCategory.label} (${mostAvoidedCategory.count} kez). Bu alanda 2 dakikalık ilk adım eşiği önceliklendiriliyor.`);
    if (helpfulApproaches.length) bullets.push(`Sana en çok uyan destek yaklaşımları: ${helpfulApproaches.slice(0, 2).map((k) => APPROACH_LABELS[k] || k).join(", ")}.`);
    if (topBarriers.length) bullets.push(`Odaklanırken en sık karşılaştığın engel: ${topBarriers[0].label}.`);
    if (totalDrifts >= 3 && focusRows.length > 0) bullets.push(`Odak sırasında toplam ${totalDrifts} kez kopma dürtmesiyle geri döndün; kopma dürtmesini açık tutmak senin için işe yarıyor.`);
    if (avgSleep != null && avgSleep < 6.5) bullets.push(`Kayıtlı ortalama uyku süren ${avgSleep} saat; az uykulu günlerde Düşük Pil Modu ile ilerlemek daha gerçekçi olur.`);
    const activeRules = db.rules.filter((r) => r.enabled);
    if (activeRules.length) bullets.push(`Kişisel Kullanım Kılavuzunda ${activeRules.length} aktif kuralın önerilere doğrudan uygulanıyor.`);
    if (postponeEvents >= 3 && postponeEvents > startEvents && !mostAvoidedCategory) bullets.push("Görevleri planlayıp erteleme eğilimin artmış; Temiz Sayfa ile listeyi hafifletmek başlangıcı kolaylaştırır.");
    (watchSum.correlations || []).slice(0, 2).forEach((c) => bullets.push(c));
    if (!bullets.length) bullets.push("Kullandıkça verimli saatlerin, ertelediğin iş türleri, odak süren ve sana uyan yaklaşımlar burada otomatik öğrenilecek.");

    return {
      best_focus_hour: bestHour,
      best_focus_window: bestHour != null ? windowLabel(bestHour) : null,
      avg_completed_focus_minutes: avgFocus,
      most_avoided_category: mostAvoidedCategory,
      strongest_category: strongestCategory,
      heavy_task_avoidance: heavyTaskAvoidance,
      top_barriers: topBarriers,
      total_drifts: totalDrifts,
      helpful_approaches: helpfulApproaches,
      helpful_approach_labels: helpfulApproaches.map((k) => APPROACH_LABELS[k] || k),
      unhelpful_approaches: unhelpfulApproaches,
      avg_sleep_hours: avgSleep,
      active_rules_count: activeRules.length,
      adaptive_suggestions: adaptive,
      summary_bullets: bullets,
      data_points: focusRows.length + supportRows.length + careRows.length + events.length,
    };
  }

  function extractSituationContext(situation) {
    if (!situation || !situation.trim()) return { domainKey: "", domainLabel: "", topicPhrase: "" };
    const tokens = tokenizeTr(situation);
    const groups = [
      ["study", ["tez", "tezi", "tezim", "ders", "odev", "sinav", "sunum", "proje", "makale", "kaynak", "okul"], "çalışma/ders"],
      ["communication", ["mesaj", "mail", "telefon", "arama", "aramak", "yazmak", "donus", "konusma"], "mesaj/iletişim"],
      ["home", ["oda", "odayi", "odam", "ev", "evi", "evde", "bulasik", "camasir", "toparlamak", "temizlik", "mutfak", "alisveris"], "ev işi"],
      ["work", ["is", "isi", "iste", "ofis", "toplanti", "musteri", "rapor", "staj", "patron"], "iş görevi"],
    ];
    let domainKey = "", domainLabel = "";
    for (const [k, words, lbl] of groups) {
      if (words.some((w) => hasTerm(tokens, w))) { domainKey = k; domainLabel = lbl; break; }
    }
    const origWords = situation.match(/[A-Za-zÇçĞğİıÖöŞşÜü0-9]+/g) || [];
    const meaningful = [];
    for (const w of origWords) {
      const norm = normalizeTr(w);
      if (norm.length >= 4 && !STOPWORDS_TR.has(norm) && !/^\d+$/.test(norm)) {
        if (!meaningful.some((x) => normalizeTr(x) === norm)) meaningful.push(w);
      }
      if (meaningful.length >= 2) break;
    }
    return { domainKey, domainLabel, topicPhrase: meaningful.join(" ") };
  }

  function buildCareCandidates(mode, careContext, banksData) {
    if (!careContext || !["crash", "low_mood", "basic_needs", "overstimulated"].includes(mode)) return [];
    const careSteps = banksData.care_steps || {};
    const out = [];
    if (careContext.ate_recently === false) {
      (careSteps.food || []).forEach(([text, approach, links]) => out.push([text, approach, links || [], "care"]));
    }
    if (careContext.drank_water === false) {
      (careSteps.water || []).forEach(([text, approach, links]) => out.push([text, approach, links || [], "care"]));
    }
    if (typeof careContext.sleep_hours === "number" && careContext.sleep_hours < 6) {
      const sh = Math.round(careContext.sleep_hours);
      (careSteps.sleep || []).forEach(([text, approach, links]) => {
        out.push([String(text).replaceAll("{sleep_hours}", String(sh)), approach, links || [], "care"]);
      });
    }
    return out;
  }

  function ensureMedicationSafetyTr(step, followup) {
    const combined = `${step} ${followup}`.toLowerCase();
    if (!["doktor", "hekim", "eczacı", "eczaci"].some((w) => combined.includes(w))) {
      followup = `${followup.trim()} Doz veya kullanım saatini kendi başına değiştirme; gözlemini reçeteleyen hekim veya eczacınla paylaş.`.trim();
    }
    return [step, followup];
  }

  
  // ==================== v2.4: QUICK SUPPORT STEP-BY-STEP TASK BREAKDOWN ====================
  const TASK_INTENT_CUES = [
    "lazim", "gerek", "gerekiyor", "gerekli", "maliyim", "meliyim", "yapmam", "yapacagim",
    "bitirmem", "hazirlamam", "yazmam", "calismam", "toplamam", "temizlemem", "gondermem",
    "atmam", "aramam", "odemem", "baslamam", "halletmem", "yetistirmem", "teslim", "tamamlamam",
    "duzenlemem", "okumam", "cizmem", "kodlamam", "paketlemem", "katlamam", "yikamam",
    "need to", "have to", "must", "should do", "need help with",
  ];
  const TASK_NOUN_CUES = [
    "tez", "rapor", "makale", "deneme", "yazi", "odev", "proje", "cizim", "tasarim", "autocad",
    "sketchup", "sinav", "ders", "vize", "final", "kpss", "yks", "sunum", "slayt", "powerpoint",
    "kod", "yazilim", "hata", "bug", "site", "uygulama", "mail", "eposta", "mesaj", "telefon",
    "oda", "masa", "ev", "temizlik", "supur", "bulasik", "mutfak", "yemek", "camasir", "utu",
    "market", "alisveris", "fatura", "banka", "dilekce", "basvuru", "evrak", "vergi", "kargo",
    "cv", "ozgecmis", "staj", "mulakat", "doktor", "randevu", "hastane", "eczane", "spor",
    "egzersiz", "antrenman", "yuruyus", "bavul", "valiz", "canta", "kitap", "not", "tablo",
    "homework", "essay", "thesis", "report", "project", "exam", "study", "presentation",
    "email", "clean", "room", "dishes", "laundry", "grocery", "workout", "packing",
  ];

  function cleanTaskTitleFromSituation(situation) {
    const raw = String(situation || "").replace(/\s+/g, " ").trim();
    if (!raw) return "";
    let head = raw.split(/\b(?:ama|fakat|ancak|lakin|cunku|çünkü|but|however|though)\b|[,.;!?]/i)[0].trim();
    if (head.length < 4) head = raw;
    let cleaned = head
      .replace(/\b(?:yapmam\s+laz[ıi]m|yapmam\s+gerekiyor|yapmam\s+gerek|etmem\s+laz[ıi]m|laz[ıi]m|gerekiyor|gerekli|gerek|zorunday[ıi]m|istiyorum|var|need\s+to|have\s+to)\b\.?$/i, "")
      .replace(/^[\s,.\-:]+|[\s,.\-:]+$/g, "");
    if (cleaned.length < 4) cleaned = head.replace(/^[\s,.\-:]+|[\s,.\-:]+$/g, "");
    cleaned = cleaned.slice(0, 72);
    return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : "";
  }

  function detectTaskInSituation(situation, mode) {
    if (mode === "medication_change") return false;
    const raw = String(situation || "").trim();
    if (raw.length < 6) return false;
    const norm = normalizeTr(raw);
    const tokens = tokenizeTr(raw);
    if (TASK_INTENT_CUES.some((c) => norm.includes(c))) return true;
    if (TASK_NOUN_CUES.some((c) => hasTerm(tokens, c))) return true;
    if (tokens.length >= 3 && /\b[a-z]{3,}(?:mam|mem|maliyim|meliyim|acagim|ecegim)\b/.test(norm)) return true;
    return false;
  }

  function buildTaskBreakdown(situation, mode = "starting", supportStyle = "gentle") {
    if (!detectTaskInSituation(situation, mode)) return null;
    const tokens = tokenizeTr(situation);
    const norm = normalizeTr(situation);
    const title = cleanTaskTitleFromSituation(situation) || "Yapılacak iş";
    const hit = (...terms) => terms.some((t) => hasTerm(tokens, t) || (t.length >= 4 && norm.includes(t)));

    let category = "personal";
    let steps = [];

    if (hit("tez", "tezi", "tezim", "rapor", "makale", "deneme", "kompozisyon", "essay", "thesis", "report")) {
      category = "study";
      steps = [
        { title: "Sadece belgeyi aç ve başlığı gör", detail: "Henüz mükemmel cümle kurma; sadece yazacağın dosyayı açıp bugünkü alt başlığı ekranda bırak.", minutes: 2 },
        { title: "3 maddelik kaba iskelet dök", detail: "Bu bölümde değineceğin 3 ana fikri bozuk cümlelerle, madde işareti olarak alt alta yaz.", minutes: 3 },
        { title: "İlk maddeyi 'çirkin taslak' olarak yaz", detail: "Dilbilgisi ve akıcılığı umursamadan, sadece 1. madde için 3–4 cümle çıkar.", minutes: 5 },
        { title: "5 dakika daha ilerle veya kaynak ekle", detail: "Akış geldiyse 2. maddeye geç; takıldıysan yalnızca ilgili tek bir kaynağı/notu açıp kopyala.", minutes: 5 },
        { title: "Kaldığın yeri işaretle ve kaydet", detail: "Cümlenin ortasına '[DEVAM]' yazıp kaydet; bir sonraki oturumda başlama sürtünmen sıfır olur.", minutes: 1 },
      ];
    } else if (hit("sunum", "slayt", "powerpoint", "canva", "presentation", "slides")) {
      category = "study";
      steps = [
        { title: "Boş sunumu aç ve kapak başlığını yaz", detail: "Tasarım, font veya renk seçmekle uğraşma; sadece boş dosya açıp başlığı yaz.", minutes: 2 },
        { title: "Slayt başlıklarını sırayla diz", detail: "Her boş slayta sadece 1 kısa başlık koy (Giriş, Ana Fikir, Örnekler, Sonuç).", minutes: 4 },
        { title: "Her slayta en fazla 3 kısa madde ekle", detail: "Uzun paragraf yazma; her slayta konuşurken hatırlatacak 2–3 anahtar kelime yaz.", minutes: 6 },
        { title: "Görselleri en sona bırakıp ekle", detail: "Metinler bittikten sonra yalnızca en önemli 2–3 slayta görsel/grafik yerleştir.", minutes: 5 },
        { title: "Baştan sona 2 dakikalık hızlı gözden geçirme", detail: "Slaytları hızlıca çevir, bariz yazım hatası varsa düzelt ve dosyayı yedekle.", minutes: 2 },
      ];
    } else if (hit("sinav", "ders", "vize", "final", "kpss", "yks", "konu", "tekrar", "exam", "study")) {
      category = "study";
      steps = [
        { title: "Sadece tek bir konu veya ünite seç", detail: "Tüm müfredata bakıp gözünü korkutma; masada yalnızca bugün bakacağın tek başlık kalsın.", minutes: 2 },
        { title: "Notları/sayfaları 3 dakika hızlıca tara", detail: "Derin ezber yapmadan sadece kalın başlıkları ve alt konuları göz gezdirerek zihnini ısıt.", minutes: 3 },
        { title: "10 dakikalık kısa odak bloğu başlat", detail: "Telefonu ters çevir; sadece 2–3 sayfayı okuyup en önemli 3 noktayı kendi cümlenle kenara yaz.", minutes: 10 },
        { title: "2–3 örnek soru veya kendi kendine özet", detail: "Pasif okumada dikkat kolay dağılır; konudan 2–3 soru çöz ya da defteri kapatıp yüksek sesle özetle.", minutes: 5 },
        { title: "Kısa su/esnemeyle mola ver", detail: "5 dakika ekrandan uzaklaş; enerjin varsa sıradaki küçük başlığa geç.", minutes: 3 },
      ];
    } else if (hit("kod", "yazilim", "hata", "bug", "python", "javascript", "flutter", "react", "github", "coding")) {
      category = "work";
      steps = [
        { title: "İlgili dosyayı aç ve sorunu 1 cümleye indir", detail: "Tüm projeyi düşünme; tam olarak hangi fonksiyon veya hataya bakacağını tek satırda netleştir.", minutes: 2 },
        { title: "Sorunu en küçük örnekte yeniden üret", detail: "Beklenen çıktıyı ve şu anki hatayı yan yana gör; hata mesajının ilk satırını oku.", minutes: 4 },
        { title: "Tek bir küçük değişiklik yap ve test et", detail: "Aynı anda 5 yeri değiştirme; tek hipotezi uygulayıp hemen çalıştır.", minutes: 6 },
        { title: "Çalışan hâlini kaydet / commit at", detail: "Küçük de olsa çalışan aşamayı kaydet ki ilerlediğini somut olarak gör.", minutes: 2 },
      ];
    } else if (hit("odev", "proje", "cizim", "tasarim", "autocad", "sketchup", "lumion", "qgis", "arcmap", "photoshop", "homework", "project")) {
      category = "study";
      steps = [
        { title: "İstenen şartları 3 maddede özetle", detail: "Ödev/proje yönergesini aç ve 'tam olarak ne teslim edilecek?' sorusunu 3 kısa maddeye indir.", minutes: 3 },
        { title: "Çalışma dosyasını ve malzemeyi aç", detail: "Programı veya dosyayı aç, gereksiz tüm tarayıcı sekmelerini kapat.", minutes: 2 },
        { title: "En kolay görünen ilk parçadan başla", detail: "En zor kısımdan başlamak zorunda değilsin; 5 dakikada ilerleyeceğin en net parçayı yap.", minutes: 5 },
        { title: "Ana gövde için 10 dakikalık tek blok", detail: "Mükemmel olması gerekmiyor; önce kaba hâlini ortaya çıkar, ince ayarı sona bırak.", minutes: 10 },
        { title: "Kaydet ve bir sonraki küçük adımı not et", detail: "Dosyayı kaydet, bitmediyse sıradaki tek parçayı bir satır not olarak bırak.", minutes: 2 },
      ];
    } else if (hit("mail", "eposta", "mesaj", "whatsapp", "telefon", "arama", "aramak", "donus", "hocaya", "email")) {
      category = "work";
      steps = [
        { title: "Sadece mesaj ekranını aç (henüz gönderme)", detail: "Alıcıyı seç ve konu satırını yaz; taslakta kalacağını bilmek baskıyı düşürür.", minutes: 1 },
        { title: "Ana isteğini 2 kısa cümleyle yaz", detail: "Uzun açıklamalar veya özürler yazma: 'Merhaba, [konu] hakkında [net soru/bilgi]. Teşekkürler.'", minutes: 3 },
        { title: "Ek dosya/tarih varsa son kez kontrol et", detail: "Mesajı hızlıca 1 kez oku; mükemmeliyetçiliğe kapılıp 10 kez düzenleme.", minutes: 1 },
        { title: "Gönder'e bas ve zihninden düş", detail: "Gönderdikten sonra ekranı kapat; cevabı beklerken kendini meşgul etme.", minutes: 1 },
      ];
    } else if (hit("bulasik", "mutfak", "yemek", "pisir", "kahvalti", "dishes", "kitchen", "cook")) {
      category = "home";
      steps = [
        { title: "Sadece tezgâhtaki çöpleri ve artıkları at", detail: "Tüm mutfağa değil, yalnızca çöplere odaklan; alan anında ferahlar.", minutes: 2 },
        { title: "Bulaşıkları/malzemeleri tek grupta topla", detail: "Bardakları bir yana, tabakları bir yana ayır (veya yemek için sadece kullanacağın malzemeyi çıkar).", minutes: 3 },
        { title: "5 dakikalık tek parça yap (süre koy)", detail: "Sevdiğin bir müzik veya podcast aç; sadece 5 dakika yıkama/doğrama yap.", minutes: 5 },
        { title: "Tezgâhı tek bezle silip bitir", detail: "Süre bitince durabilirsin; geri kalanı istersen ikinci bir kısa turda tamamlarsın.", minutes: 2 },
      ];
    } else if (hit("camasir", "utu", "katla", "laundry")) {
      category = "home";
      steps = [
        { title: "Yalnızca tek bir sepeti/yığını önüne al", detail: "Tüm dolabı boşaltma; sadece makineye girecek veya katlanacak tek yığını seç.", minutes: 2 },
        { title: "Renk veya tür ayırmasını 2 dakikada yap", detail: "Koyular / açıklar (veya üstler / altlar) diye hızlıca ikiye böl.", minutes: 2 },
        { title: "Makineyi çalıştır veya ilk 10 parçayı katla", detail: "Hepsini bitirmek zorunda değilsin; sadece ilk 10 parçayı katlayıp kenara koy.", minutes: 5 },
        { title: "Yerleştirme için alarm veya görünür not koy", detail: "Makine çalışıyorsa bitiş saatine hemen kısa bir hatırlatıcı kur ki çamaşır içeride unutulmasın.", minutes: 1 },
      ];
    } else if (hit("oda", "odayi", "odam", "masa", "ev", "evi", "temizlik", "toparla", "duzenle", "supur", "clean", "room")) {
      category = "home";
      steps = [
        { title: "Sadece çöpleri topla (2 dk)", detail: "Eline bir poşet al, odadaki/masadaki sadece çöpleri topla; başka şeye dokunma.", minutes: 2 },
        { title: "Yalnızca kıyafetleri veya bardakları topla", detail: "Tek kategori kuralı: Kıyafetleri sepete, bardak/tabakları mutfağa bırak.", minutes: 3 },
        { title: "Görünür tek bir yüzeyi boşalt (masa veya yatak)", detail: "Tüm odayı değil, sadece masanın üstünü veya yatağı aç; beyin anında rahatlar.", minutes: 4 },
        { title: "Sahipsiz eşyaları tek bir kutuya/sepete topla", detail: "Nereye koyacağına karar veremediklerini tek sepette topla; yerleştirmeyi sonraya bırakabilirsin.", minutes: 3 },
        { title: "Hızlıca sil veya süpür (isteğe bağlı)", detail: "Enerjin kaldıysa sadece ortayı 3 dakika süpür; kalmadıysa bugünlük bu kadarı fazlasıyla yeter.", minutes: 3 },
      ];
    } else if (hit("market", "alisveris", "manav", "grocery", "shopping")) {
      category = "home";
      steps = [
        { title: "Buzdolabı/dolaba 1 dakika bakıp eksik 5 şeyi yaz", detail: "Her şeyi eksiksiz hatırlamaya çalışma; en temel 5 ihtiyacı telefona yaz.", minutes: 2 },
        { title: "Poşet/kart/anahtarını kapı önüne koy", detail: "Çıkarken geri dönmemek için gereken 3 eşyayı şimdiden hazırla.", minutes: 1 },
        { title: "Sadece listedekileri alarak hızlı tur at", detail: "Reyonlarda dağılmamak için listedeki sıraya göre sepeti doldur.", minutes: 10 },
        { title: "Eve gelince önce bozulacakları yerleştir", detail: "Tüm poşetleri yerleştirmek ağır gelirse önce sadece buzdolabı ürünlerini koy.", minutes: 3 },
      ];
    } else if (hit("cv", "ozgecmis", "staj", "mulakat", "is basvuru")) {
      category = "work";
      steps = [
        { title: "Mevcut CV dosyanı veya boş şablonu aç", detail: "Tasarım aramaya dalma; elindeki en güncel belgeyi ekrana getir.", minutes: 2 },
        { title: "Sadece tek bir bölümü güncelle (İletişim veya Deneyim)", detail: "Tüm CV'yi baştan yazma; sadece en son projeyi veya eğitimi 2 maddeyle ekle.", minutes: 6 },
        { title: "Başvuracağın ilanın 3 anahtar kelimesini kontrol et", detail: "İlandaki en önemli 2–3 beceri sende varsa CV'de görünür olduğundan emin ol.", minutes: 3 },
        { title: "PDF olarak dışa aktar ve tek başvuru gönder", detail: "Mükemmel olmasını bekleme; PDF'i kaydedip bugünlük tek bir başvuruyu tamamla.", minutes: 3 },
      ];
    } else if (hit("fatura", "banka", "dilekce", "basvuru", "evrak", "vergi", "kargo", "edevlet", "resmi")) {
      category = "work";
      steps = [
        { title: "Gerekli tek bilgiyi/belgeyi önüne al", detail: "TC/müşteri numarası, kart veya ilgili belgeyi elinin altına koy ki yarıda kalkma.", minutes: 2 },
        { title: "İlgili uygulamayı veya web sayfasını aç", detail: "Sadece giriş ekranını geç; bu en yüksek sürtünmeli adımdır.", minutes: 2 },
        { title: "Formu/ödemeyi tek seferde tamamla", detail: "Ekranda başka sekmeye geçmeden sadece bu tek işlemi onayla.", minutes: 4 },
        { title: "Dekont veya onay ekranının görüntüsünü al", detail: "Sonradan 'yaptım mıydı?' stresi yaşamamak için ekran görüntüsü kaydet.", minutes: 1 },
      ];
    } else if (hit("doktor", "randevu", "hastane", "eczane", "tahlil", "mhrs")) {
      category = "health";
      steps = [
        { title: "MHRS / hastane uygulamasını veya numarayı aç", detail: "Şimdi sadece ekranı açmak bile işin yarısıdır.", minutes: 1 },
        { title: "Bölüm ve uygun tarih/saati seçip onayla", detail: "En ideal saati arayıp vazgeçme; gidebileceğin ilk uygun slotu al.", minutes: 3 },
        { title: "Takvime veya MİRA'ya hatırlatıcı ekle", detail: "Randevu saatinden 1 gün ve 2 saat önceye hemen alarm kur.", minutes: 1 },
        { title: "Doktora soracağın 2 kısa soruyu not et", detail: "Muayenede unutmamak için aklındaki 2 maddeyi telefona yaz.", minutes: 2 },
      ];
    } else if (hit("spor", "egzersiz", "antrenman", "yuruyus", "kosu", "workout", "gym")) {
      category = "health";
      steps = [
        { title: "Sadece spor kıyafetini / ayakkabını giy", detail: "1 saatlik antrenman düşünme; sadece üstünü değiştirmek başlama kilidini açar.", minutes: 2 },
        { title: "Bir bardak su iç ve 2 dakika ısın", detail: "Omuzları çevir, hafifçe esne; vücuda 'harekete geçiyoruz' sinyali ver.", minutes: 2 },
        { title: "Sadece ilk 5 dakikalık seti yap", detail: "5 dakika sonunda hâlâ istemiyorsan durma hakkın var; çoğu zaman 5. dakikada devam etmek kolaylaşır.", minutes: 5 },
        { title: "Bittiğinde kısa esneme yap ve kaydet", detail: "Miktarı küçük bile olsa yaptığını işaretle; süreklilik şiddetten önemlidir.", minutes: 2 },
      ];
    } else if (hit("bavul", "valiz", "canta", "yolculuk", "packing")) {
      category = "personal";
      steps = [
        { title: "Valizi/çantayı açıp yatağın üstüne koy", detail: "Açık çanta görmek zihni otomatik olarak hazırlığa geçirir.", minutes: 1 },
        { title: "Önce 'olmazsa olmaz 4'lüyü' koy", detail: "Kimlik/cüzdan, şarj aleti, varsa düzenli ilaçlar ve anahtar.", minutes: 2 },
        { title: "Gün sayısı kadar kıyafet seçip tek seferde at", detail: "Kombin düşünmeden sadece gün sayısı kadar temel parça ekle.", minutes: 5 },
        { title: "Kişisel bakım poşetini ekleyip fermuarı kapat", detail: "Diş fırçası ve temel ürünleri tek küçük poşete koyup çantayı kapat.", minutes: 3 },
      ];
    } else {
      category = guessCategory(situation);
      steps = [
        { title: "İşi tek bir net cümleye indir", detail: `'${title}' işinin tamamını değil, bugün bitmiş sayacağın en küçük sonucunu kafanda netleştir.`, minutes: 1 },
        { title: "Sadece gerekli 1–2 eşyayı/dosyayı aç", detail: "Ekrandaki veya masadaki ilgisiz şeyleri kenara it; sadece bu işin malzemesi önünde kalsın.", minutes: 2 },
        { title: "2 dakikalık 'ısınma hareketi' yap", detail: "Mükemmel başlamak zorunda değilsin; sadece ilk kaba parçayı başlat.", minutes: 2 },
        { title: "5–10 dakikalık kısa odak bloğu kur", detail: "Sayacı açıp yalnızca tek bir alt parçayı ilerlet; sürenin bitişi belli olunca beyin daha az direnir.", minutes: 8 },
        { title: "Kaldığın yeri not et ve dur", detail: "Bittiyse kutla; bitmediyse yarın kaldığın yerden 10 saniyede devam etmek için 1 satır not bırak.", minutes: 1 },
      ];
    }

    const totalMinutes = steps.reduce((acc, s) => acc + s.minutes, 0);
    const introMap = {
      gentle: `'${title}' gözünde büyük bir blok gibi durabilir; bunu ${steps.length} minik ve basit aşamaya böldüm. Hepsini birden düşünme, sadece 1. kutucuğa bak:`,
      direct: `'${title}' için ${steps.length} adımlık sade yol haritası (~${totalMinutes} dk). Sırayla ilerle, bitenleri işaretle:`,
      minimal: `'${title}' — ${steps.length} küçük adım (~${totalMinutes} dk):`,
    };
    return {
      task_title: title,
      category,
      total_minutes: totalMinutes,
      intro: introMap[supportStyle] || introMap.gentle,
      steps,
    };
  }

  function runOfflineSupport(db, body, tz = 0) {
    const situation = String(body.situation || "").slice(0, 4000);
    if (hasUrgentSignal(situation)) {
      return {
        response_id: null, mode: "urgent", urgent: true, used_ai: false,
        reflection: "Şu anda güvenliğin, görevlerden ve bu uygulamadaki her adımdan önce geliyor.",
        one_step: "Kendine zarar verme ihtimalin varsa yalnız kalmamaya çalış; güvendiğin birinin yanına git ve Türkiye'de 112'yi ara ya da en yakın acil servise başvur.",
        optional_followup: "Güvendiğin birine: 'Şu an yalnız kalmamam gerekiyor. Yanıma gelebilir misin?' mesajı atabilirsin.",
        personalized_note: "Bu durumda otomatik öneri üretmiyoruz; önce gerçek bir kişiden destek almak önemli.",
        safety_note: "Acil tehlikede 112.",
      };
    }

    const banksData = window.MIRA_SUPPORT_BANKS || { banks: {}, style_prefixes: { gentle: [""] }, difficulty_labels: {}, mode_links: {}, care_steps: {} };
    const mode = banksData.banks[body.selected_difficulty] ? body.selected_difficulty : "other";
    const bank = banksData.banks[mode] || { reflections: ["Küçük bir adımla başlayalım."], steps: [["Sadece ilk 2 dakikalık hareketi yap.", "micro_start", ["starting"]]], followups: ["Bu ağır gelirse daha da küçültebiliriz."] };
    const diffLabels = banksData.difficulty_labels || {};
    const modeLinks = new Set((banksData.mode_links || {})[mode] || []);

    if (Array.isArray(body.active_difficulties)) {
      db.profile.active_difficulties = body.active_difficulties;
    }
    const momentDiffs = (db.profile.active_difficulties || []).filter((d) => diffLabels[d]);
    const baseDiffs = (db.profile.main_difficulties || []).filter((d) => diffLabels[d]);
    const effectiveDiffs = [...new Set([...momentDiffs, ...baseDiffs])];

    // 1) Care context from last 12h + today's smartwatch sleep fallback (parity with server.py)
    const sinceCareMs = Date.now() - 12 * 3600000;
    const recentCare = db.care_checkins.filter((c) => Date.parse(c.created_at) >= sinceCareMs).slice(0, 10);
    let careContext = null;
    if (recentCare.length) {
      const ateRow = recentCare.find((c) => c.ate_recently != null);
      const waterRow = recentCare.find((c) => c.drank_water != null);
      const sleepRow = recentCare.find((c) => c.sleep_hours != null);
      const ate = ateRow ? Boolean(ateRow.ate_recently) : null;
      const water = waterRow ? Boolean(waterRow.drank_water) : null;
      const sleep = sleepRow ? Math.round(Number(sleepRow.sleep_hours)) : null;
      if (ate != null || water != null || sleep != null) {
        careContext = { ate_recently: ate, drank_water: water, sleep_hours: sleep };
      }
    }
    if (db.profile.watch_sync_enabled && (!careContext || careContext.sleep_hours == null)) {
      const todayIso = localDateFromTz(tz).iso;
      const wRow = db.health_metrics.find((h) => h.metric_date === todayIso && h.sleep_hours != null);
      if (wRow) {
        careContext = careContext || { ate_recently: null, drank_water: null, sleep_hours: null };
        careContext.sleep_hours = Math.round(Number(wRow.sleep_hours));
      }
    }

    const habitProfile = buildHabitProfile(db, tz);

    // 2) Active user rules (avoid, prefer, short)
    const activeRules = db.rules.filter((r) => r.enabled);
    const avoidTerms = new Set();
    const preferTerms = new Set();
    let wantsShort = false;
    activeRules.forEach((r) => {
      const norm = normalizeTr(r.text);
      if (["uzun aciklama", "kisa tut", "az yazi", "ozet"].some((w) => norm.includes(w))) wantsShort = true;
      const toks = tokenizeTr(r.text).filter((t) => t.length >= 3 && !STOPWORDS_TR.has(t));
      if (r.rule_type === "avoid") toks.forEach((t) => avoidTerms.add(t));
      if (r.rule_type === "prefer") toks.forEach((t) => preferTerms.add(t));
    });

    const recentSame = db.support_logs.filter((x) => x.selected_difficulty === mode).slice(0, 24);
    const recentReflections = new Set(recentSame.map((x) => x.reflection));
    const recentSteps = new Set(recentSame.map((x) => x.one_step));
    const recentFollowups = new Set(recentSame.slice(0, 12).map((x) => x.optional_followup));

    // Decay-weighted approach feedback (parity with ai.py)
    const approachFeedback = {};
    recentSame.forEach((item, idx) => {
      if (!item.approach_key || item.helpful == null) return;
      const decay = 1.0 / (1.0 + idx * 0.25);
      approachFeedback[item.approach_key] = (approachFeedback[item.approach_key] || 0) + (item.helpful ? -5.0 * decay : 12.0 * decay);
    });
    (habitProfile.helpful_approaches || []).forEach((ak) => { approachFeedback[ak] = (approachFeedback[ak] || 0) - 2.0; });
    (habitProfile.unhelpful_approaches || []).forEach((ak) => { approachFeedback[ak] = (approachFeedback[ak] || 0) + 3.0; });

    // 3) Assemble candidates: situation context + care_steps + bank steps
    const { domainKey, domainLabel, topicPhrase } = extractSituationContext(situation);
    const contextSteps = [];
    if (mode !== "medication_change") {
      if (domainKey === "study" && ["starting", "sustaining", "overwhelm", "transitions", "time", "other"].includes(mode)) {
        contextSteps.push(
          ["Çalışma/ders dosyanı aç ve sadece kaldığın başlığı bul; henüz yazmaya başlama.", "micro_start", ["starting", "overwhelm"], "context"],
          ["Ders/tez çalışman için yalnızca 5 dakikalık sayaç açıp tek bir paragrafı gözden geçir.", "short_block", ["sustaining", "time"], "context"]
        );
      } else if (domainKey === "communication" && ["starting", "overwhelm", "impulsivity", "other"].includes(mode)) {
        contextSteps.push(["Göndereceğin mesajın yalnızca ilk cümlesini taslak olarak yaz; hemen göndermek zorunda değilsin.", "communication_draft", ["starting", "impulsivity"], "context"]);
      } else if (domainKey === "home" && ["starting", "overwhelm", "organization", "other"].includes(mode)) {
        contextSteps.push(["Ev işi için sadece ilk kullanacağın malzemeyi çıkar; bütün alanı toplama hedefi koyma.", "one_area", ["starting", "organization"], "context"]);
      } else if (domainKey === "work" && ["starting", "sustaining", "overwhelm", "time", "other"].includes(mode)) {
        contextSteps.push(["İş görevin için ilgili belgeyi aç ve sıradaki tek adımı bir cümleyle yaz.", "micro_start", ["starting", "organization"], "context"]);
      } else if (topicPhrase && ["starting", "sustaining", "overwhelm", "time", "transitions", "other"].includes(mode)) {
        contextSteps.push(
          [`'${topicPhrase}' konusunda bütün resmi çözmeye çalışma; sadece 2 dakikada yapabileceğin ilk küçük hareketi seç ve dene.`, "micro_start", ["starting", "overwhelm"], "context"],
          [`'${topicPhrase}' ile ilgili aklındakileri tek satırda yazıp kenara koy; ardından 5 dakikalık kısa bir adım seç.`, "externalize", ["overwhelm", "memory"], "context"]
        );
      }
    }
    const careSteps = buildCareCandidates(mode, careContext, banksData);
    const bankSteps = (bank.steps || []).map(([t, ak, l]) => [t, ak, l || [], "bank"]);
    const candidates = [...contextSteps, ...careSteps, ...bankSteps];

    const styleKey = wantsShort ? "minimal" : (db.profile.support_style || "gentle");
    const prefixes = (banksData.style_prefixes || {})[styleKey] || [""];
    const allRefls = [];
    prefixes.forEach((p) => (bank.reflections || []).forEach((r) => allRefls.push(p + r)));
    const freshRefls = allRefls.filter((r) => !recentReflections.has(r));
    const reflPool = freshRefls.length ? freshRefls : allRefls;
    const reflection = reflPool[Math.floor(Math.random() * reflPool.length)] || "Küçük bir adımla başlayalım.";

    let ruleAppliedAvoid = false;
    const scored = candidates.map(([text, akey, links, origin]) => {
      let sc = 0;
      const toks = tokenizeTr(text);
      if (recentSteps.has(text)) sc += 25;
      sc += approachFeedback[akey] || 0;
      if (avoidTerms.size && [...avoidTerms].some((term) => hasTerm(toks, term))) {
        sc += 100;
        ruleAppliedAvoid = true;
      }
      const matchedPrefer = preferTerms.size > 0 && [...preferTerms].some((term) => hasTerm(toks, term));
      if (matchedPrefer) sc -= 5;
      const matchedLinks = effectiveDiffs.filter((d) => (links || []).includes(d));
      matchedLinks.forEach((d) => { sc -= momentDiffs.includes(d) ? 3.0 : 1.5; });
      if (origin === "context") sc -= 4.0;
      else if (origin === "care") sc -= 4.5;
      if (habitProfile.heavy_task_avoidance && ["micro_start", "short_block", "reduce_demands"].includes(akey)) sc -= 2.0;
      const avoidedCat = habitProfile.most_avoided_category?.key;
      if (avoidedCat && domainKey === avoidedCat && ["micro_start", "short_block"].includes(akey)) sc -= 2.5;
      return { sc, text, akey, origin, matchedLinks, matchedPrefer };
    });

    const minS = Math.min(...scored.map((x) => x.sc));
    const topPool = scored.filter((x) => x.sc <= minS + 0.5);
    const chosen = topPool[Math.floor(Math.random() * topPool.length)] || scored[0];

    let step = chosen ? chosen.text : "Sadece ilk 2 dakikalık hareketi yap.";
    const akey = chosen ? chosen.akey : "micro_start";
    const freshFups = (bank.followups || []).filter((f) => !recentFollowups.has(f));
    const fupPool = freshFups.length ? freshFups : (bank.followups || [""]);
    let followup = wantsShort ? "" : (fupPool[Math.floor(Math.random() * fupPool.length)] || "");
    if (mode === "medication_change") {
      [step, followup] = ensureMedicationSafetyTr(step, followup);
    }

    const matchingKeys = effectiveDiffs.filter((d) => modeLinks.has(d) || (chosen?.matchedLinks || []).includes(d));
    const reasons = [];
    if (chosen?.origin === "care") reasons.push("son öz bakım kaydındaki ihtiyacı önceliklendirdim");
    if (chosen?.origin === "context") {
      if (domainLabel) reasons.push(`yazdığın ${domainLabel} konusuna doğrudan bağladım`);
      else if (topicPhrase) reasons.push(`bahsettiğin '${topicPhrase}' konusuna göre daralttım`);
    }
    if (ruleAppliedAvoid || chosen?.matchedPrefer || wantsShort) reasons.push("Kişisel Kullanım Kılavuzundaki kurallarını uyguladım");
    if (matchingKeys.length) {
      const trNames = matchingKeys.slice(0, 2).map((k) => diffLabels[k] || k).join(", ");
      const srcLbl = matchingKeys.slice(0, 2).some((k) => momentDiffs.includes(k)) ? "şu an işaretlediğin" : "profilindeki";
      reasons.push(`${srcLbl} ${trNames} zorluğunu gözeterek eşiği düşük tuttum`);
    } else if ((habitProfile.helpful_approaches || []).includes(akey)) {
      reasons.push("daha önce sana iyi geldiğini işaretlediğin yaklaşıma öncelik verdim");
    }

    const taskBreakdown = buildTaskBreakdown(situation, mode, styleKey);
    const note = reasons.length
      ? `Yerel motor · Bu öneride ${reasons.slice(0, 2).join(" ve ")}.`
      : (taskBreakdown
          ? `Yerel çevrimdışı motor · Yazdığın '${taskBreakdown.task_title}' işini küçük parçalara bölüp sadeleştirdim.`
          : "Yerel çevrimdışı motor · Şu an uygulanabilecek en küçük adımı seçtim.");

    const rid = uuid();
    db.support_logs.unshift({
      id: rid, selected_difficulty: mode, support_style: styleKey, approach_key: akey,
      used_ai: false, reflection, one_step: step, optional_followup: followup,
      personalized_note: note, helpful: null, created_at: utcIso(),
    });
    saveDb(db);

    return {
      response_id: rid, mode, reflection, one_step: step,
      optional_followup: followup, personalized_note: note,
      safety_note: "Kendini güvende hissetmiyorsan güvendiğin birine ulaş; acil tehlikede 112.",
      task_breakdown: taskBreakdown,
      used_ai: false, urgent: false,
    };
  }

  function dispatch(method, rawPath, body = {}) {
    const db = loadDb();
    const [path, queryStr] = rawPath.split("?");
    const params = new URLSearchParams(queryStr || "");
    const tz = Number(params.get("tz_offset_minutes") ?? body.tz_offset_minutes ?? new Date().getTimezoneOffset()) || 0;

    if (method === "GET" && path === "/api/health") {
      return { status: "ok", app: "MİRA", version: "2.11.0-offline", mode: "offline", gemini_configured: false };
    }
    if (method === "GET" && path === "/api/profile") return db.profile;
    if (method === "PUT" && path === "/api/profile") {
      db.profile = { ...db.profile, ...body, updated_at: utcIso() };
      saveDb(db);
      return db.profile;
    }
    if (method === "PATCH" && path === "/api/profile/theme") {
      db.profile.theme_mode = body.theme_mode === "dark" ? "dark" : "light"; db.profile.updated_at = utcIso();
      saveDb(db);
      return db.profile;
    }
    if (method === "PATCH" && path === "/api/profile/integrations") {
      if ("digital_wellbeing_enabled" in body) db.profile.digital_wellbeing_enabled = Boolean(body.digital_wellbeing_enabled);
      if ("watch_sync_enabled" in body) db.profile.watch_sync_enabled = Boolean(body.watch_sync_enabled);
      if ("focus_leave_nudge_sec" in body) db.profile.focus_leave_nudge_sec = Number(body.focus_leave_nudge_sec) || 0; db.profile.updated_at = utcIso();
      saveDb(db);
      return db.profile;
    }
    if (method === "PATCH" && path === "/api/profile/active-difficulties") {
      db.profile.active_difficulties = Array.isArray(body.active_difficulties) ? body.active_difficulties : []; db.profile.updated_at = utcIso();
      saveDb(db);
      return db.profile;
    }
    if (method === "PATCH" && path === "/api/profile/low-battery") {
      db.profile.low_battery_mode = Boolean(body.enabled); db.profile.updated_at = utcIso();
      saveDb(db);
      return db.profile;
    }
    if (method === "PATCH" && path === "/api/profile/adapt") {
      let msg = "Ayarın güncellendi.";
      if (body.action_type === "set_focus_minutes") { db.profile.preferred_focus_minutes = Number(body.value) || 15; msg = `Varsayılan odak bloğun ${db.profile.preferred_focus_minutes} dk yapıldı.`; }
      else if (body.action_type === "set_drift_nudge") { db.profile.drift_nudge_minutes = Number(body.value) || 10; msg = `Kopma dürtmesi ${db.profile.drift_nudge_minutes} dk yapıldı.`; }
      else if (body.action_type === "enable_low_battery") { db.profile.low_battery_mode = Boolean(body.value); msg = "Düşük Pil Modu açıldı."; }
      else if (body.action_type === "set_start_hour") { db.profile.preferred_start_hour = Number(body.value) || 9; msg = `Plan başlangıcı ${pad2(db.profile.preferred_start_hour)}:00 yapıldı.`; }
      db.profile.updated_at = utcIso();
      saveDb(db);
      return { profile: db.profile, message: msg };
    }

    // Rules
    if (method === "GET" && path === "/api/rules") return db.rules;
    if (method === "POST" && path === "/api/rules") {
      const nowR = utcIso(); const r = { id: uuid(), rule_type: body.rule_type || "prefer", text: String(body.text || "").trim(), enabled: true, created_at: nowR, updated_at: nowR };
      db.rules.unshift(r);
      saveDb(db);
      return r;
    }
    let m = path.match(/^\/api\/rules\/([^/]+)$/);
    if (m) {
      const idx = db.rules.findIndex((x) => x.id === m[1]);
      if (idx === -1) throw new Error("Kural bulunamadı.");
      if (method === "PATCH") { db.rules[idx] = { ...db.rules[idx], ...body, updated_at: utcIso() }; saveDb(db); return db.rules[idx]; }
      if (method === "DELETE") { addTombstone(db, "rules", db.rules[idx].id); db.rules.splice(idx, 1); saveDb(db); return { deleted: true }; }
    }

    // Dashboard & Widget & Android Bootstrap
    if (method === "GET" && path === "/api/dashboard") {
      const loc = localDateFromTz(tz);
      const staleMs = Date.now() - 3 * 86400000;
      const active = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort);
      const waitingCnt = db.tasks.filter((t) => t.status === "waiting_room").length;
      const overdueCnt = active.filter((t) => isOverdueOrStale(t, loc.iso, staleMs)).length;

      const todayCare = db.care_checkins.filter((c) => localDateFromTz(tz, new Date(c.created_at)).iso === loc.iso);
      const activeDays = new Set();
      db.focus_sessions.forEach((s) => activeDays.add(localDateFromTz(tz, new Date(s.started_at)).iso));
      db.tasks.filter((t) => t.completed_at).forEach((t) => activeDays.add(localDateFromTz(tz, new Date(t.completed_at)).iso));

      const dayNames = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
      const monMs = loc.utcDate.getTime() - loc.weekdayPy * 86400000;
      const weekDays = [];
      for (let i = 0; i < 7; i++) {
        const d = new Date(monMs + i * 86400000);
        const iso = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
        weekDays.push({ date: iso, label: dayNames[i], day_num: d.getUTCDate(), is_today: iso === loc.iso, has_activity: activeDays.has(iso) });
      }

      const habit = buildHabitProfile(db, tz);
      const watchSum = db.profile.watch_sync_enabled ? buildHealthWatch(db, tz) : null;
      const dwSum = db.profile.digital_wellbeing_enabled ? buildDigitalWellbeing(db, tz) : null;

      return {
        profile: db.profile,
        top_tasks: active.slice(0, 4),
        active_task_count: active.length,
        waiting_room_count: waitingCnt,
        overdue_or_stale_count: overdueCnt,
        today_care: {
          water: todayCare.some((c) => c.drank_water === true),
          food: todayCare.some((c) => c.ate_recently === true),
          sleep_hours: (todayCare.find((c) => c.sleep_hours != null) || {}).sleep_hours ?? null,
        },
        week_days: weekDays,
        routines: db.routines.filter((r) => r.enabled),
        medications: db.medications.filter((med) => med.enabled),
        watch_readiness: watchSum ? watchSum.readiness : null,
        watch_today: watchSum ? watchSum.today : null,
        wellbeing_today_minutes: dwSum ? dwSum.total_today_minutes : null,
        habit_summary: habit.summary_bullets[0] || "",
        adaptive_suggestions: habit.adaptive_suggestions,
      };
    }

    if (method === "GET" && path === "/api/widget") {
      const active = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort);
      const chosen = db.profile.low_battery_mode
        ? (active.find((t) => t.estimated_minutes <= 15 || t.energy_level === "low") || active[0] || null)
        : (active[0] || null);
      const activeStep = chosen ? ((chosen.substeps || []).find((s) => !s.done)?.text || chosen.next_step || chosen.title) : null;
      return {
        display_name: db.profile.display_name,
        low_battery_mode: db.profile.low_battery_mode,
        preferred_focus_minutes: db.profile.preferred_focus_minutes,
        next_task: chosen,
        active_micro_step: activeStep,
        active_count: active.length,
      };
    }

    // Tasks
    if (method === "GET" && path === "/api/tasks") {
      const lowBat = params.get("low_battery") === "true";
      const locIso = localDateFromTz(tz).iso;
      let list = [...db.tasks].sort(activeTaskSort);
      if (lowBat) list = list.filter((t) => t.estimated_minutes <= 15 || t.energy_level === "low" || (t.due_at && t.due_at.slice(0, 10) <= locIso));
      return list;
    }

    if (method === "POST" && path === "/api/tasks") {
      const now = utcIso();
      const subs = Array.isArray(body.substeps) ? body.substeps : [];
      const t = {
        id: uuid(), title: String(body.title || "").trim(), notes: String(body.notes || ""),
        category: body.category || "personal", status: body.status || "inbox", priority: Number(body.priority || 2),
        estimated_minutes: Number(body.estimated_minutes || 15), energy_level: body.energy_level || "medium",
        due_at: body.due_at || null, scheduled_at: body.scheduled_at || null,
        next_step: body.next_step || (subs[0]?.text || ""), substeps: subs,
        parent_id: null, start_count: 0, postpone_count: 0, created_at: now, updated_at: now,
        completed_at: body.status === "done" ? now : null,
      };
      db.tasks.unshift(t);
      db.task_events.push({ id: uuid(), task_id: t.id, event_type: "created", created_at: now });
      saveDb(db);
      return t;
    }

    if (method === "POST" && path === "/api/tasks/clean-slate") {
      const locIso = localDateFromTz(tz).iso;
      const staleMs = Date.now() - 3 * 86400000;
      const active = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort);
      let toPark = active.filter((t) => isOverdueOrStale(t, locIso, staleMs));
      if (!toPark.length && active.length > 1) toPark = active.slice(1);
      const now = utcIso();
      toPark.forEach((t) => {
        t.status = "waiting_room"; t.updated_at = now;
        db.task_events.push({ id: uuid(), task_id: t.id, event_type: "parked", created_at: now });
      });
      saveDb(db);
      return { parked_count: toPark.length, message: toPark.length ? `${toPark.length} görev Bekleme Odasına alındı.` : "Listen zaten hafif." };
    }

    m = path.match(/^\/api\/tasks\/([^/]+)\/next-step$/);
    if (m && method === "POST") {
      const t = db.tasks.find((x) => x.id === m[1]);
      if (!t) throw new Error("Görev bulunamadı.");
      const steps = defaultSubsteps(t.title, t.category);
      t.next_step = steps[0];
      t.substeps = steps.map((s) => ({ text: s, done: false }));
      t.updated_at = utcIso();
      saveDb(db);
      return { next_step: t.next_step, smaller_steps: steps, substeps: t.substeps, encouragement: "Sadece ilk kutucuğu işaretle." };
    }

    m = path.match(/^\/api\/tasks\/([^/]+)$/);
    if (m) {
      const idx = db.tasks.findIndex((x) => x.id === m[1]);
      if (idx === -1) throw new Error("Görev bulunamadı.");
      if (method === "PATCH") {
        const cur = db.tasks[idx];
        const now = utcIso();
        const upd = { ...cur, ...body, updated_at: now };
        if (upd.status === "done" && cur.status !== "done") {
          upd.completed_at = now;
          db.task_events.push({ id: uuid(), task_id: cur.id, event_type: "completed", created_at: now });
        } else if (upd.status !== "done" && "status" in body) {
          upd.completed_at = null;
        }
        if ("scheduled_at" in body && cur.scheduled_at && body.scheduled_at !== cur.scheduled_at) {
          upd.postpone_count = (cur.postpone_count || 0) + 1;
          db.task_events.push({ id: uuid(), task_id: cur.id, event_type: "postponed", created_at: now });
        }
        db.tasks[idx] = upd;
        saveDb(db);
        return upd;
      }
      if (method === "DELETE") {
        addTombstone(db, "tasks", db.tasks[idx].id);
        db.tasks.splice(idx, 1);
        saveDb(db);
        return { deleted: true };
      }
    }

    // Capture
    if (method === "POST" && path === "/api/capture") {
      const txt = String(body.text || "").trim();
      if (hasUrgentSignal(txt)) return { items: [], saved_tasks: [], used_ai: false, safety_alert: true };
      const chunks = txt.split(/\n+|(?<=[.!?])\s+|,\s+|\s+bir\s+de\s+|\s+ayrica\s+/).map((s) => s.replace(/^[ .;,-]+|[ .;,-]+$/g, "")).filter(Boolean).slice(0, 8);
      const items = (chunks.length ? chunks : [txt]).map((c) => {
        const title = c.charAt(0).toUpperCase() + c.slice(1);
        const cat = guessCategory(c);
        const mins = c.split(/\s+/).length <= 5 ? 10 : c.split(/\s+/).length <= 12 ? 20 : 30;
        const steps = defaultSubsteps(title, cat);
        return {
          title, notes: "", category: cat, estimated_minutes: mins,
          energy_level: mins >= 30 ? "high" : mins <= 10 ? "low" : "medium",
          priority: 2, next_step: steps[0], substeps: steps.map((s) => ({ text: s, done: false })),
        };
      });
      const saved = [];
      if (body.save) {
        const now = utcIso();
        items.forEach((it) => {
          const t = { id: uuid(), ...it, status: "inbox", due_at: null, scheduled_at: null, parent_id: null, start_count: 0, postpone_count: 0, created_at: now, updated_at: now, completed_at: null };
          db.tasks.unshift(t);
          saved.push(t);
        });
        saveDb(db);
      }
      return { items, saved_tasks: saved, used_ai: false, safety_alert: false };
    }

    // Plan Generate
    if (method === "POST" && path === "/api/plan/generate") {
      const loc = localDateFromTz(tz);
      const chosenIso = body.date ? String(body.date).slice(0, 10) : loc.iso;
      if (chosenIso < loc.iso) {
        const done = db.tasks.filter((t) => t.completed_at && localDateFromTz(tz, new Date(t.completed_at)).iso === chosenIso);
        const fMin = db.focus_sessions.filter((s) => localDateFromTz(tz, new Date(s.started_at)).iso === chosenIso).reduce((a, s) => a + Number(s.actual_minutes || 0), 0);
        return {
          date: chosenIso, is_past_day: true, is_today: false, items: [], low_battery_applied: false, rule_applied: null,
          past_summary: { completed_count: done.length, completed_tasks: done.slice(0, 5), focus_minutes: fMin },
          note: (done.length || fMin) ? `${chosenIso} özeti: ${done.length} görev, ${fMin} dk odak.` : `${chosenIso} için kayıtlı aktivite yok.`,
        };
      }
      const lowBat = body.low_battery != null ? Boolean(body.low_battery) : Boolean(db.profile.low_battery_mode);
      const startHour = chosenIso === loc.iso ? loc.hour : (db.profile.preferred_start_hour ?? 9);
      let cursorMin = chosenIso === loc.iso ? (loc.hour * 60 + loc.minute) : (startHour * 60);

      const active = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort);
      const forDay = active.filter((t) => (t.scheduled_at && t.scheduled_at.slice(0, 10) === chosenIso) || (t.due_at && t.due_at.slice(0, 10) === chosenIso));
      const others = active.filter((t) => !forDay.includes(t));
      let ordered = chosenIso > loc.iso ? (forDay.length ? forDay : others.slice(0, 2)) : [...forDay, ...others];

      const matchedRule = matchScheduleRule(db.rules, startHour);
      if (lowBat) {
        const easy = ordered.filter((t) => t.estimated_minutes <= 15 || t.energy_level === "low" || (t.due_at && t.due_at.slice(0, 10) <= chosenIso));
        if (easy.length) ordered = easy;
      } else if (matchedRule) {
        const light = ordered.filter((t) => t.energy_level !== "high");
        if (light.length) ordered = light;
      }

      const selected = ordered.slice(0, lowBat ? 2 : (body.max_tasks || 3));
      const idealBlock = lowBat ? Math.min(10, db.profile.preferred_focus_minutes || 15) : (db.profile.preferred_focus_minutes || 15);
      const items = selected.map((task, idx) => {
        const block = Math.max(5, Math.min(task.estimated_minutes || 15, idealBlock, 45));
        const sH = Math.floor(cursorMin / 60) % 24, sM = cursorMin % 60;
        const eTotal = cursorMin + block;
        const eH = Math.floor(eTotal / 60) % 24, eM = eTotal % 60;
        cursorMin = eTotal + (idx === 0 ? 10 : 15);
        return {
          task,
          suggested_start: `${pad2(sH)}:${pad2(sM)}`,
          suggested_end: `${pad2(eH)}:${pad2(eM)}`,
          rationale: lowBat ? "Düşük Pil Modu: kısa adım önerildi." : (matchedRule ? `Kılavuz kuralı uygulandı (${matchedRule.slice(0, 35)}).` : "Kısa ve yönetilebilir odak bloğu."),
        };
      });
      return {
        date: chosenIso, is_past_day: false, is_today: chosenIso === loc.iso, past_summary: null,
        items, low_battery_applied: lowBat, rule_applied: matchedRule,
        note: matchedRule ? `Kılavuz kuralın uygulandı: '${matchedRule}'.` : "Çevrimdışı yerel plan önerisi.",
      };
    }

    // Focus
    if (method === "POST" && path === "/api/focus") {
      const now = utcIso();
      if (body.task_id) {
        const t = db.tasks.find((x) => x.id === body.task_id);
        if (t && t.status !== "in_progress") { t.status = "in_progress"; t.start_count = (t.start_count || 0) + 1; db.task_events.push({ id: uuid(), task_id: t.id, event_type: "started", created_at: now }); }
      }
      const s = { id: uuid(), task_id: body.task_id || null, planned_minutes: Number(body.planned_minutes || 15), actual_minutes: null, started_at: now, ended_at: null, outcome: "in_progress", barrier: "", drift_count: 0, note: "" };
      db.focus_sessions.unshift(s);
      saveDb(db);
      return s;
    }
    m = path.match(/^\/api\/focus\/([^/]+)\/finish$/);
    if (m && method === "PATCH") {
      const s = db.focus_sessions.find((x) => x.id === m[1]);
      if (!s) throw new Error("Odak oturumu bulunamadı.");
      Object.assign(s, { actual_minutes: Number(body.actual_minutes || 1), outcome: body.outcome || "completed", barrier: body.barrier || "", drift_count: Number(body.drift_count || 0), note: body.note || "", ended_at: utcIso() });
      saveDb(db);
      return s;
    }

    // Care & Checkins
    if (method === "POST" && path === "/api/care-checkins") {
      const now = utcIso();
      const c = { id: uuid(), mood_state: body.mood_state || "steady", ate_recently: body.ate_recently ?? null, drank_water: body.drank_water ?? null, sleep_hours: body.sleep_hours ?? null, effect_change: body.effect_change || "none", note: body.note || "", created_at: now };
      db.care_checkins.unshift(c);
      if (body.energy_score != null || body.mood_score != null) {
        db.checkins.unshift({ id: uuid(), energy: Number(body.energy_score || 3), mood: Number(body.mood_score || 3), difficulty: "", note: body.note || "", created_at: now });
      }
      saveDb(db);
      return c;
    }

    // Support
    if (method === "POST" && path === "/api/support") return runOfflineSupport(db, body, tz);
    m = path.match(/^\/api\/support\/([^/]+)\/feedback$/);
    if (m && method === "PATCH") {
      const r = db.support_logs.find((x) => x.id === m[1]);
      if (r) { r.helpful = Boolean(body.helpful); saveDb(db); }
      return { saved: true, helpful: Boolean(body.helpful) };
    }

    // Routines
    if (method === "GET" && path === "/api/routines") return db.routines;
    if (method === "POST" && path === "/api/routines") {
      const nowRt = utcIso(); const r = { id: uuid(), title: String(body.title || "").trim(), details: body.details || "", category: body.category || "personal", times: body.times || ["09:00"], weekdays: body.weekdays || [0, 1, 2, 3, 4, 5, 6], enabled: true, created_at: nowRt, updated_at: nowRt };
      db.routines.push(r);
      saveDb(db);
      return r;
    }
    m = path.match(/^\/api\/routines\/([^/]+)$/);
    if (m) {
      const idx = db.routines.findIndex((x) => x.id === m[1]);
      if (idx === -1) throw new Error("Rutin bulunamadı.");
      if (method === "PATCH") { db.routines[idx] = { ...db.routines[idx], ...body, updated_at: utcIso() }; saveDb(db); return db.routines[idx]; }
      if (method === "DELETE") { addTombstone(db, "routines", db.routines[idx].id); db.routines.splice(idx, 1); saveDb(db); return { deleted: true }; }
    }

    // Medications
    if (method === "GET" && path === "/api/medications") return db.medications;
    if (method === "GET" && path === "/api/medications/summary") {
      const since7 = Date.now() - 7 * 86400000;
      const medMap = new Map(db.medications.map((x) => [x.id, x.name]));
      let taken7 = 0, skipped7 = 0;
      const perMed = {};
      db.medication_logs.forEach((l) => {
        if (Date.parse(l.logged_at) >= since7) {
          if (l.action === "taken") { taken7++; perMed[l.medication_id] = (perMed[l.medication_id] || 0) + 1; }
          if (l.action === "skipped") skipped7++;
        }
      });
      return {
        taken_last_7_days: taken7, skipped_last_7_days: skipped7, per_medication_taken_7d: perMed,
        recent_logs: db.medication_logs.slice(0, 12).map((l) => ({ ...l, medication_name: medMap.get(l.medication_id) || "İlaç" })),
      };
    }
    if (method === "POST" && path === "/api/medications") {
      const nowMed = utcIso(); const med = { id: uuid(), name: String(body.name || "").trim(), prescribed_instructions: body.prescribed_instructions || "", times: body.times || ["09:00"], weekdays: body.weekdays || [0, 1, 2, 3, 4, 5, 6], transition_enabled: true, enabled: true, created_at: nowMed, updated_at: nowMed };
      db.medications.push(med);
      saveDb(db);
      return med;
    }
    m = path.match(/^\/api\/medications\/([^/]+)\/log$/);
    if (m && method === "POST") {
      const log = { id: uuid(), medication_id: m[1], scheduled_time: body.scheduled_time || "09:00", action: body.action || "taken", logged_at: utcIso() };
      db.medication_logs.unshift(log);
      saveDb(db);
      return log;
    }
    m = path.match(/^\/api\/medications\/([^/]+)$/);
    if (m) {
      const idx = db.medications.findIndex((x) => x.id === m[1]);
      if (idx === -1) throw new Error("İlaç bulunamadı.");
      if (method === "PATCH") { db.medications[idx] = { ...db.medications[idx], ...body, updated_at: utcIso() }; saveDb(db); return db.medications[idx]; }
      if (method === "DELETE") { addTombstone(db, "medications", db.medications[idx].id); db.medications.splice(idx, 1); saveDb(db); return { deleted: true }; }
    }

    // Digital Wellbeing
    if (method === "GET" && path === "/api/digital-wellbeing") return buildDigitalWellbeing(db, tz);
    if (method === "POST" && path === "/api/digital-wellbeing/usage") {
      const logDate = body.log_date || localDateFromTz(tz).iso;
      const appName = String(body.app_name || "").trim();
      const idx = db.app_usage_logs.findIndex((x) => x.log_date === logDate && x.app_name.toLowerCase() === appName.toLowerCase());
      const entry = { id: idx >= 0 ? db.app_usage_logs[idx].id : uuid(), log_date: logDate, app_name: appName, category: body.category || "social", minutes: Number(body.minutes || 0), late_night_minutes: Number(body.late_night_minutes || 0), source: body.source || "manual", updated_at: utcIso() };
      if (idx >= 0) db.app_usage_logs[idx] = entry; else db.app_usage_logs.push(entry);
      saveDb(db);
      return buildDigitalWellbeing(db, tz);
    }
    if (method === "POST" && path === "/api/digital-wellbeing/sync") {
      const entries = body.entries || body.apps || [];
      const defDate = localDateFromTz(tz).iso;
      let synced = 0;
      entries.forEach((it) => {
        if (!it || !it.app_name) return;
        const ld = it.log_date || defDate;
        const idx = db.app_usage_logs.findIndex((x) => x.log_date === ld && x.app_name.toLowerCase() === String(it.app_name).toLowerCase());
        const row = { id: idx >= 0 ? db.app_usage_logs[idx].id : uuid(), log_date: ld, app_name: String(it.app_name), category: it.category || "social", minutes: Number(it.minutes || 0), late_night_minutes: Number(it.late_night_minutes || 0), source: it.source || body.source || "native", updated_at: utcIso() };
        if (idx >= 0) db.app_usage_logs[idx] = row; else db.app_usage_logs.push(row);
        synced++;
      });
      db.sync_meta.last_native_usage_sync = utcIso();
      saveDb(db);
      return { synced, summary: buildDigitalWellbeing(db, tz) };
    }
    if (method === "POST" && path === "/api/digital-wellbeing/limits") {
      const appName = String(body.app_name || "").trim();
      const idx = db.app_limits.findIndex((x) => x.app_name.toLowerCase() === appName.toLowerCase());
      const nowLim = utcIso(); const lim = { id: idx >= 0 ? db.app_limits[idx].id : uuid(), app_name: appName, daily_limit_minutes: Number(body.daily_limit_minutes || 30), mode: "gentle_nudge", enabled: true, created_at: idx >= 0 ? (db.app_limits[idx].created_at || nowLim) : nowLim, updated_at: nowLim };
      if (idx >= 0) db.app_limits[idx] = lim; else db.app_limits.push(lim);
      saveDb(db);
      return lim;
    }
    m = path.match(/^\/api\/digital-wellbeing\/limits\/([^/]+)$/);
    if (m) {
      const idx = db.app_limits.findIndex((x) => x.id === m[1]);
      if (idx === -1) throw new Error("Sınır bulunamadı.");
      if (method === "PATCH") { db.app_limits[idx] = { ...db.app_limits[idx], ...body, updated_at: utcIso() }; saveDb(db); return db.app_limits[idx]; }
      if (method === "DELETE") { addTombstone(db, "app_limits", db.app_limits[idx].id); db.app_limits.splice(idx, 1); saveDb(db); return { deleted: true }; }
    }

    // Health Metrics
    if (method === "GET" && path === "/api/health-metrics") return buildHealthWatch(db, tz);
    if (method === "POST" && path === "/api/health-metrics") {
      const md = body.metric_date || localDateFromTz(tz).iso;
      const idx = db.health_metrics.findIndex((x) => x.metric_date === md);
      const cur = idx >= 0 ? db.health_metrics[idx] : { id: uuid(), metric_date: md, sleep_hours: null, sleep_score: null, steps: null, resting_hr: null, stress_score: null, hrv_ms: null, active_minutes: null };
      const next = { ...cur, ...body, metric_date: md, updated_at: utcIso() };
      if (idx >= 0) db.health_metrics[idx] = next; else db.health_metrics.push(next);
      saveDb(db);
      return buildHealthWatch(db, tz);
    }
    if (method === "POST" && path === "/api/health-metrics/sync") {
      const entries = body.entries || body.days || [];
      let synced = 0;
      entries.forEach((it) => {
        if (!it || !it.metric_date) return;
        const idx = db.health_metrics.findIndex((x) => x.metric_date === it.metric_date);
        const row = { id: idx >= 0 ? db.health_metrics[idx].id : uuid(), ...it, source: it.source || body.source || "native", updated_at: utcIso() };
        if (idx >= 0) db.health_metrics[idx] = row; else db.health_metrics.push(row);
        synced++;
      });
      db.sync_meta.last_native_health_sync = utcIso();
      saveDb(db);
      return { synced, summary: buildHealthWatch(db, tz) };
    }

    // Insights
    if (method === "GET" && path === "/api/insights") {
      const period = params.get("period") || "7d";
      const [days, label] = PERIOD_MAP[period] || PERIOD_MAP["7d"];
      const nowMs = Date.now();
      const since = nowMs - days * 86400000;
      const prevSince = since - days * 86400000;

      const comp = db.tasks.filter((t) => t.completed_at && Date.parse(t.completed_at) >= since);
      const prevComp = db.tasks.filter((t) => t.completed_at && Date.parse(t.completed_at) >= prevSince && Date.parse(t.completed_at) < since);
      const foc = db.focus_sessions.filter((s) => Date.parse(s.started_at) >= since);
      const prevFoc = db.focus_sessions.filter((s) => Date.parse(s.started_at) >= prevSince && Date.parse(s.started_at) < since);
      const chks = db.checkins.filter((c) => Date.parse(c.created_at) >= since);
      const cares = db.care_checkins.filter((c) => Date.parse(c.created_at) >= since);
      const evs = db.task_events.filter((e) => Date.parse(e.created_at) >= since);
      const mLogs = db.medication_logs.filter((l) => Date.parse(l.logged_at) >= since);

      const fMin = foc.reduce((a, s) => a + Number(s.actual_minutes || 0), 0);
      const pfMin = prevFoc.reduce((a, s) => a + Number(s.actual_minutes || 0), 0);
      const avgE = chks.length ? Math.round((chks.reduce((a, c) => a + c.energy, 0) / chks.length) * 10) / 10 : null;
      const avgM = chks.length ? Math.round((chks.reduce((a, c) => a + c.mood, 0) / chks.length) * 10) / 10 : null;
      const slps = cares.map((c) => c.sleep_hours).filter((v) => v != null);
      const avgS = slps.length ? Math.round((slps.reduce((a, b) => a + b, 0) / slps.length) * 10) / 10 : null;

      // Build 7-day or bucketed series
      const dayNames = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
      const loc = localDateFromTz(tz);
      const chart = [];
      const bucketCount = days <= 7 ? 7 : 6;
      const spanDays = days / bucketCount;
      for (let i = 0; i < bucketCount; i++) {
        const sMs = loc.utcDate.getTime() - (days - 1 - Math.round(i * spanDays)) * 86400000;
        const eMs = loc.utcDate.getTime() - (days - 1 - Math.round((i + 1) * spanDays - 1)) * 86400000;
        const dS = new Date(sMs);
        const sIso = `${dS.getUTCFullYear()}-${pad2(dS.getUTCMonth() + 1)}-${pad2(dS.getUTCDate())}`;
        const dE = new Date(eMs);
        const eIso = `${dE.getUTCFullYear()}-${pad2(dE.getUTCMonth() + 1)}-${pad2(dE.getUTCDate())}`;
        const lbl = days <= 7 ? dayNames[(dS.getUTCDay() + 6) % 7] : `${dS.getUTCDate()}/${dS.getUTCMonth() + 1}`;
        const bf = foc.filter((s) => { const iso = localDateFromTz(tz, new Date(s.started_at)).iso; return iso >= sIso && iso <= eIso; }).reduce((a, s) => a + Number(s.actual_minutes || 0), 0);
        const bt = comp.filter((t) => { const iso = localDateFromTz(tz, new Date(t.completed_at)).iso; return iso >= sIso && iso <= eIso; }).length;
        chart.push({ key: `b${i}`, label: lbl, focus_minutes: bf, tasks_completed: bt });
      }

      const habit = buildHabitProfile(db, tz);
      return {
        period, period_days: days, period_label: label,
        tasks_completed: comp.length, tasks_completed_prev: prevComp.length,
        focus_minutes: fMin, focus_minutes_prev: pfMin,
        average_energy: avgE, average_mood: avgM, average_sleep_hours: avgS,
        water_logged: cares.filter((c) => c.drank_water === true).length,
        meds_taken_count: mLogs.filter((l) => l.action === "taken").length,
        task_start_count: evs.filter((e) => e.event_type === "started").length,
        task_postpone_count: evs.filter((e) => e.event_type === "postponed").length,
        task_parked_count: evs.filter((e) => e.event_type === "parked").length,
        focus_drift_count: foc.reduce((a, s) => a + Number(s.drift_count || 0), 0),
        chart_series: chart,
        habit_profile: habit,
        observation: (comp.length || fMin) ? `${label} içinde ${comp.length} görev tamamlandı, ${fMin} dk odaklanıldı.` : `${label} için henüz yeterli kayıt yok.`,
        caution: "Bu rapor yalnızca kendi kayıtlarının özetidir; klinik değerlendirme veya tanı değildir.",
      };
    }

    // Export / Import / Delete
    if (method === "GET" && path === "/api/data/export") {
      return { mira_backup_version: "1.9", ...db, exported_at: utcIso() };
    }
    if (method === "POST" && path === "/api/data/import") {
      const merged = { ...emptyDb(), ...body, profile: { ...defaultProfile(), ...(body.profile || {}) } };
      saveDb(merged);
      return { restored: true, message: `Yedek yerel telefona yüklendi (${(merged.tasks || []).length} görev).` };
    }
    if (method === "DELETE" && path === "/api/data") {
      saveDb(emptyDb());
      return { deleted: true, message: "Tüm yerel veriler silindi." };
    }

    throw new Error(`Çevrimdışı uç nokta desteklenmiyor: ${method} ${path}`);
  }

  // Automatically attempt IndexedDB recovery if localStorage was wiped
  hydrateFromIndexedDB();

  window.MiraOfflineEngine = {
    dispatch,
    hydrateFromIndexedDB,
    ingestNativeBundle(payload) {
      const tz = Number(payload?.tzOffsetMinutes ?? new Date().getTimezoneOffset()) || 0;
      let total = 0;
      let medLogsAdded = 0;
      if (Array.isArray(payload?.usage) && payload.usage.length) {
        const res = dispatch("POST", "/api/digital-wellbeing/sync", { entries: payload.usage, source: payload.source || "native", tz_offset_minutes: tz });
        total += res.synced || 0;
      }
      if (Array.isArray(payload?.health) && payload.health.length) {
        const res = dispatch("POST", "/api/health-metrics/sync", { entries: payload.health, source: payload.source || "native", tz_offset_minutes: tz });
        total += res.synced || 0;
      }
      if (Array.isArray(payload?.med_logs) && payload.med_logs.length) {
        const db = loadDb();
        const existingIds = new Set(db.medication_logs.map((x) => String(x.id)));
        const existingDoseKeys = new Set(
          db.medication_logs.map((x) => `${x.medication_id}|${x.scheduled_time}|${x.action}|${String(x.logged_at || "").slice(0, 10)}`)
        );
        payload.med_logs.forEach((ml) => {
          if (!ml || !ml.medication_id) return;
          const lid = String(ml.id || uuid());
          const stime = String(ml.scheduled_time || "09:00").slice(0, 5);
          const act = String(ml.action || "taken");
          const logAt = String(ml.logged_at || utcIso());
          const doseKey = `${ml.medication_id}|${stime}|${act}|${logAt.slice(0, 10)}`;
          if (existingIds.has(lid) || existingDoseKeys.has(doseKey)) return;
          existingIds.add(lid);
          existingDoseKeys.add(doseKey);
          db.medication_logs.unshift({
            id: lid,
            medication_id: String(ml.medication_id),
            scheduled_time: stime,
            action: act,
            logged_at: logAt,
          });
          medLogsAdded += 1;
          total += 1;
        });
        if (medLogsAdded > 0) saveDb(db);
      }
      return { ingested: total, medLogsAdded };
    },
    getSyncPayload() {
      const db = loadDb();
      return {
        profile: db.profile,
        rules: db.rules || [],
        tasks: db.tasks || [],
        task_events: db.task_events || [],
        focus_sessions: db.focus_sessions || [],
        checkins: db.checkins || [],
        care_checkins: db.care_checkins || [],
        routines: db.routines || [],
        medications: db.medications || [],
        medication_logs: db.medication_logs || [],
        support_logs: db.support_logs || [],
        app_usage_logs: db.app_usage_logs || [],
        app_limits: db.app_limits || [],
        health_metrics: db.health_metrics || [],
        tombstones: db.tombstones || { tasks: [], rules: [], routines: [], medications: [], app_limits: [] },
      };
    },
    applyMergedState(merged, serverTime) {
      if (!merged || typeof merged !== "object") return false;
      const cur = loadDb();
      const mergeByIdDesc = (localArr, serverArr, maxKeep) => {
        const byId = new Map();
        (localArr || []).forEach((x) => { if (x && x.id) byId.set(String(x.id), x); });
        (serverArr || []).forEach((x) => { if (x && x.id) byId.set(String(x.id), x); });
        return [...byId.values()]
          .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
          .slice(0, maxKeep);
      };
      const next = {
        ...emptyDb(),
        ...merged,
        task_events: mergeByIdDesc(cur.task_events, merged.task_events, 2000),
        support_logs: mergeByIdDesc(cur.support_logs, merged.support_logs, 1000),
        profile: { ...defaultProfile(), ...(merged.profile || {}) },
        tombstones: { tasks: [], rules: [], routines: [], medications: [], app_limits: [], ...(merged.tombstones || {}) },
        sync_meta: {
          ...(cur.sync_meta || {}),
          last_server_sync: serverTime || utcIso(),
        },
      };
      saveDb(next);
      return true;
    },
    getLastServerSync() {
      return loadDb().sync_meta?.last_server_sync || null;
    },
    getLastCloudSync() {
      return loadDb().sync_meta?.last_cloud_sync || null;
    },
    setLastCloudSync(ts) {
      const db = loadDb();
      db.sync_meta = { ...(db.sync_meta || {}), last_cloud_sync: ts || null };
      saveDb(db);
    },
    mergeFromCloud(serverItems, serverTombstones, serverTime) {
      const db = loadDb();
      const tsMs = (v) => { const t = Date.parse(v || ""); return Number.isNaN(t) ? 0 : t; };
      const keyOf = (col, row) => {
        if (col === "app_usage_logs") return `${String(row.log_date || "").slice(0, 10)}::${String(row.app_name || "").trim().toLowerCase()}`;
        if (col === "app_limits") return String(row.app_name || row.id || "").trim().toLowerCase();
        if (col === "health_metrics") return String(row.metric_date || row.id || "").slice(0, 10);
        return String(row.id || "");
      };
      const rowTs = (row) => tsMs(row.updated_at || row.ended_at || row.logged_at || row.started_at || row.created_at);

      // 1) Merge tombstones first
      db.tombstones = { tasks: [], rules: [], routines: [], medications: [], app_limits: [], ...(db.tombstones || {}) };
      const tombMap = {};
      Object.entries(db.tombstones).forEach(([col, list]) => {
        tombMap[col] = {};
        (list || []).forEach((x) => {
          const id = typeof x === "string" ? x : String(x.id || "");
          const dt = typeof x === "string" ? utcIso() : String(x.deleted_at || utcIso());
          if (id) tombMap[col][id] = dt;
        });
      });
      (serverTombstones || []).forEach((t) => {
        if (!t || !t.collection || !t.item_id) return;
        const col = String(t.collection);
        const iid = String(t.item_id);
        const dt = String(t.deleted_at || utcIso());
        tombMap[col] = tombMap[col] || {};
        if (!tombMap[col][iid] || tsMs(dt) >= tsMs(tombMap[col][iid])) {
          tombMap[col][iid] = dt;
        }
      });

      // 2) Apply server items via Last-Write-Wins
      const COLLECTIONS = [
        "rules", "tasks", "task_events", "focus_sessions", "checkins",
        "care_checkins", "routines", "medications", "medication_logs",
        "support_logs", "app_usage_logs", "app_limits", "health_metrics"
      ];
      const byColKey = {};
      COLLECTIONS.forEach((col) => {
        byColKey[col] = new Map();
        (db[col] || []).forEach((row) => {
          const k = keyOf(col, row);
          if (k) byColKey[col].set(k, row);
        });
      });

      (serverItems || []).forEach((it) => {
        if (!it || !it.collection || !it.payload || typeof it.payload !== "object") return;
        const col = String(it.collection);
        const payload = it.payload;
        const incTs = tsMs(it.updated_at || payload.updated_at || payload.created_at);

        if (col === "profile") {
          const curTs = tsMs(db.profile?.updated_at);
          if (incTs >= curTs || (payload.onboarding_completed && !db.profile?.onboarding_completed)) {
            db.profile = {
              ...defaultProfile(),
              ...db.profile,
              ...payload,
              onboarding_completed: Boolean(payload.onboarding_completed || db.profile?.onboarding_completed),
              updated_at: String(it.updated_at || payload.updated_at || serverTime || utcIso()),
            };
          }
          return;
        }
        if (!byColKey[col]) return;
        const k = String(it.item_id || keyOf(col, payload));
        if (!k) return;
        const delTs = tombMap[col]?.[k];
        if (delTs && tsMs(delTs) >= incTs) return;
        const existing = byColKey[col].get(k);
        if (col === "tasks" && existing) {
          const incWins = incTs >= rowTs(existing);
          const baseT = incWins ? { ...payload } : { ...existing };
          const otherT = incWins ? existing : payload;
          const otherDone = new Map();
          (otherT.substeps || []).forEach((s) => {
            const key = String(s?.text || "").trim().toLowerCase();
            if (key) otherDone.set(key, otherDone.get(key) || Boolean(s?.done));
          });
          const seen = new Set();
          const mergedSubs = [];
          (baseT.substeps || []).forEach((s) => {
            const txt = String(s?.text || "").trim();
            if (!txt) return;
            const key = txt.toLowerCase();
            seen.add(key);
            mergedSubs.push({ text: txt, done: Boolean(s?.done) || Boolean(otherDone.get(key)) });
          });
          (otherT.substeps || []).forEach((s) => {
            const txt = String(s?.text || "").trim();
            if (!txt) return;
            const key = txt.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              mergedSubs.push({ text: txt, done: Boolean(s?.done) });
            }
          });
          baseT.substeps = mergedSubs.slice(0, 12);
          baseT.start_count = Math.max(Number(baseT.start_count || 0), Number(otherT.start_count || 0));
          baseT.postpone_count = Math.max(Number(baseT.postpone_count || 0), Number(otherT.postpone_count || 0));
          if (!String(baseT.notes || "").trim() && String(otherT.notes || "").trim()) baseT.notes = otherT.notes;
          byColKey[col].set(k, baseT);
        } else if (!existing || incTs >= rowTs(existing)) {
          byColKey[col].set(k, payload);
        }
      });

      // 3) Remove locally any records superseded by tombstones
      COLLECTIONS.forEach((col) => {
        const colTombs = tombMap[col] || {};
        const arr = [];
        byColKey[col].forEach((row, k) => {
          const delTs = colTombs[k] || (row.id ? colTombs[String(row.id)] : null);
          if (delTs && tsMs(delTs) >= rowTs(row)) return;
          arr.push(row);
        });
        db[col] = arr;
      });

      // Persist merged tombstones
      Object.entries(tombMap).forEach(([col, mp]) => {
        db.tombstones[col] = pruneTombstonesByAge(Object.entries(mp).map(([id, deleted_at]) => ({ id, deleted_at })));
      });

      db.sync_meta = { ...(db.sync_meta || {}), last_cloud_sync: serverTime || utcIso() };
      saveDb(db);
      return true;
    },
    getNativeMirrorPayload() {
      const db = loadDb();
      const tz = new Date().getTimezoneOffset();
      const dw = buildDigitalWellbeing(db, tz);
      const top = db.tasks.filter((t) => ["inbox", "planned", "in_progress"].includes(t.status)).sort(activeTaskSort)[0] || null;
      return {
        profile: db.profile,
        limits: dw.limits,
        routines: db.routines.filter((r) => r.enabled),
        medications: db.medications.filter((m) => m.enabled),
        next_task: top,
      };
    },
  };
})();
