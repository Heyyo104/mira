(() => {
  "use strict";

  const DIFFICULTIES = [
    { key: "starting", label: "İşe başlama" },
    { key: "sustaining", label: "Sürdürme" },
    { key: "overwhelm", label: "Bunalmışlık" },
    { key: "time", label: "Zaman yönetimi" },
    { key: "transitions", label: "Geçiş zorluğu" },
    { key: "impulsivity", label: "Dürtüsellik" },
    { key: "organization", label: "Organizasyon" },
    { key: "memory", label: "Unutkanlık" },
  ];

  const PRIMARY_MODES = [
    { key: "starting", label: "Başlayamıyorum" },
    { key: "overwhelm", label: "Bunalmışım" },
    { key: "sustaining", label: "Dağıldım" },
    { key: "crash", label: "Çöküş / Tükendim" },
    { key: "low_mood", label: "Keyifsizim" },
    { key: "overstimulated", label: "Aşırı uyarıldım" },
  ];

  const EXTRA_MODES = [
    { key: "time", label: "Zaman karıştı" },
    { key: "transitions", label: "Geçiş yapamıyorum" },
    { key: "high_energy", label: "Çok hızlıyım" },
    { key: "impulsivity", label: "Dürtüsel hissediyorum" },
    { key: "basic_needs", label: "Temel ihtiyaçlar" },
    { key: "medication_change", label: "İlaç etkisi değişti" },
    { key: "organization", label: "Dağınıklık" },
    { key: "memory", label: "Unutuyorum" },
    { key: "other", label: "Diğer" },
  ];

  const RULE_TYPE_LABELS = {
    avoid: "Önerme",
    prefer: "Tercih",
    schedule: "Saat",
    trigger: "Tetikleyici",
  };

  const STYLE_LABELS = {
    gentle: "Yumuşak ton",
    direct: "Net & kısa",
    minimal: "Minimal",
  };


  const FRIENDLY_LEAVE_NUDGES = [
    "Psst! Başka bir yere dalmış gibisin — yargı yok ama masada seni bekleyen ufak bir iş vardı 🙂",
    "Odağın küçük bir tatile çıkmış gibi görünüyor; istersen 2 dakikalığına geri çağıralım mı? 🧭",
    "Hey, sayaç hâlâ çalışıyor! Mola vermek istiyorsan duraklatıp gönül rahatlığıyla dinlen, yoksa kaldığın yere dönelim ☕",
    "Küçük dost hatırlatması: dikkat gezintisi güzel ama şu anki mini adımı bitirince çok rahatlayacaksın ✨",
    "Odağın yan sekmede kahve içiyor olabilir — suçluluk yok, ne zaman hazırsan buradayım 🌿",
  ];

  const WEEKDAY_NAMES = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
  const RING_CIRCUMFERENCE = 2 * Math.PI * 50;
  const FOCUS_STORAGE_KEY = "mira_focus_state_v14";
  const DISMISSED_ADAPT_KEY = "mira_dismissed_adapt_v14";
  const THEME_STORAGE_KEY = "mira_theme_v14";
  const NOTIF_FIRED_KEY = "mira_notif_fired_v14";

  const state = {
    profile: null,
    dashboard: null,
    plan: null,
    tasks: [],
    routines: [],
    medications: [],
    rules: [],
    taskFilter: "active",
    reportPeriod: "7d",
    selectedDate: null,
    supportMode: "starting",
    lastSupportResponse: null,
    dismissedAdaptIds: new Set((() => { try { return JSON.parse(localStorage.getItem("mira_dismissed_adapt_v14") || "[]"); } catch { return []; } })()),
    activeProfileSeg: "guide",
    activeReportSeg: "overview",
    themeMode: localStorage.getItem("mira_theme_v14") || "light",
    leaveNudgeSec: 45,
    leaveTimer: null,
    leaveNudgeIndex: 0,
    // Background-safe Focus Timer
    focusTaskId: null,
    focusTaskObj: null,
    focusTaskTitle: "Serbest odak oturumu",
    focusPlannedMinutes: 15,
    focusSessionId: null,
    focusRunning: false,
    focusEndMs: null,
    focusRemainingSec: 15 * 60,
    focusElapsedBeforePauseSec: 0,
    focusSegmentStartMs: null,
    focusTicker: null,
    focusOutcome: "completed",
    focusBarrier: "",
    focusDriftCount: 0,
    driftIntervalMin: 10,
    nextDriftMs: null,
    pendingFocusSwitch: null,
    // Editors
    editingTaskId: null,
    editingTaskSubsteps: [],
    editingTaskEnergy: "medium",
    remEditorKind: "routine", // "routine" | "med"
    remEditorId: null,
    remEditorTimes: ["09:00"],
    remEditorDays: [0, 1, 2, 3, 4, 5, 6],
    // Care scores
    careEnergyScore: null,
    careMoodScore: null,
    // Sound & Speech
    soundMode: "off",
    audioCtx: null,
    soundNodes: [],
    recognition: null,
    recordingTarget: null,
    activeReminderAction: null,
  };

  const $ = (id) => document.getElementById(id);
  const tzOffset = () => new Date().getTimezoneOffset();

  /* ---------- Accurate Local Time Helpers (Fixes UTC +3h shift!) ---------- */
  function pad2(n) { return String(n).padStart(2, "0"); }

  function localIsoDate(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function localIsoNow(d = new Date()) {
    return `${localIsoDate(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  const STORAGE_MODE_KEY = "mira_storage_mode_v16"; // "auto" | "offline" | "server"
  const SYNC_SERVER_KEY = "mira_sync_server_url_v19";
  const SYNC_TOKEN_KEY = "mira_sync_token_v19";
  let _syncDebounceTimer = null;
  let _syncInFlight = false;

  function isBundledLocalOrigin() {
    const h = window.location.hostname || "";
    const p = window.location.protocol || "";
    return h === "appassets.androidplatform.net" || p === "mira-app:" || p === "file:";
  }

  function isLoopbackHost() {
    const h = (window.location.hostname || "").toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  }

  function getSavedSyncServer() {
    return (localStorage.getItem(SYNC_SERVER_KEY) || "").trim().replace(/\/+$/, "");
  }

  function getSavedAuthToken() {
    return (localStorage.getItem(SYNC_TOKEN_KEY) || "").trim();
  }

  function saveSyncCredentials(serverUrl, token) {
    const cleanUrl = String(serverUrl || "").trim().replace(/\/+$/, "");
    const cleanTok = String(token || "").trim();
    if (cleanUrl) localStorage.setItem(SYNC_SERVER_KEY, cleanUrl);
    else localStorage.removeItem(SYNC_SERVER_KEY);
    if (cleanTok) localStorage.setItem(SYNC_TOKEN_KEY, cleanTok);
    else localStorage.removeItem(SYNC_TOKEN_KEY);
    try { nativeBridge()?.saveSyncCredentials?.(cleanUrl, cleanTok); } catch {}
    refreshSyncUI();
  }

  function shouldUseOfflineEngine() {
    if (window.MIRA_STATIC_WEB_MODE) return true;
    const pref = localStorage.getItem(STORAGE_MODE_KEY) || "auto";
    if (pref === "offline") return true;
    if (isBundledLocalOrigin()) return true;
    return false;
  }

  function updateStorageModeBadge(activeOffline) {
    const t = $("storageModeTitle");
    const s = $("storageModeSub");
    const btn = $("toggleOfflineModeBtn");
    if (!t || !s) return;
    if (activeOffline) {
      t.textContent = "Mod: 📱 Yerel (İnternetsiz)";
      s.textContent = "Tüm veriler doğrudan cihazında tutulur; bilgisayar veya internet gerekmez.";
      if (btn) btn.textContent = isBundledLocalOrigin() ? "Sunucu Adresi" : "Sunucu Modu";
    } else {
      t.textContent = "Mod: 🌐 Sunucuya Bağlı";
      s.textContent = "Bilgisayar veya kişisel sunucunla canlı çalışıyor; bağlantı koparsa çevrimdışıya geçer.";
      if (btn) btn.textContent = "Yerel Moda Geç";
    }
  }

  function mirrorOfflineStateToNative() {
    const br = nativeBridge();
    if (!br || !br.mirrorOfflineState || !window.MiraOfflineEngine) return;
    try {
      const payload = window.MiraOfflineEngine.getNativeMirrorPayload();
      br.mirrorOfflineState(JSON.stringify(payload));
    } catch {}
  }

  function scheduleAutoSync(delayMs = 4000) {
    if (!shouldUseOfflineEngine()) return;
    if (!getSavedSyncServer() || !getSavedAuthToken()) return;
    clearTimeout(_syncDebounceTimer);
    _syncDebounceTimer = setTimeout(() => {
      syncWithPairedServer(true);
    }, delayMs);
  }


  /* ---------- v2.0 4-Platform Supabase Cloud Sync UI ---------- */
  async function refreshCloudSyncUI() {
    if (!window.MiraCloudSync) return;
    try {
      const st = await window.MiraCloudSync.getStatus();
      const badge = $("cloudStatusBadge");
      const sub = $("cloudStatusSub");
      const authBox = $("cloudAuthFormBox");
      const inBox = $("cloudLoggedInBox");
      const cfgDetails = $("cloudManualCfgDetails");
      if (!badge || !sub) return;

      if (st.supabase_url && $("cloudUrlInput") && !$("cloudUrlInput").value) {
        $("cloudUrlInput").value = st.supabase_url;
      }
      if (cfgDetails) {
        // Hide developer config drawer completely once deployed with GitHub Secrets
        cfgDetails.classList.toggle("hidden", Boolean(st.bundled_configured));
      }

      const twoFaLoginOpen = !$("cloud2faLoginBox")?.classList.contains("hidden");
      if (st.logged_in) {
        badge.textContent = "Eşitleniyor ✓";
        const lastTxt = st.last_sync_at ? ` · Son: ${String(st.last_sync_at).slice(11, 16)}` : "";
        const acctLabel = st.private_username
          ? `🔒 ${st.private_username} (${st.user_email || st.user_phone || "Bağlı"})`
          : (st.user_email || st.user_phone || "Aktif hesap");
        sub.textContent = `Hesap: ${acctLabel}${lastTxt} · Verilerin 4 cihazında güvenle eşitlenir.`;
        if ($("cloudLoggedPrivUser") && document.activeElement !== $("cloudLoggedPrivUser")) {
          $("cloudLoggedPrivUser").value = st.private_username || "";
        }
        if ($("cloudLoggedPubName") && document.activeElement !== $("cloudLoggedPubName")) {
          $("cloudLoggedPubName").value = st.public_display_name || "";
        }
        // Guvenlik: Sunucu tarafli TOTP MFA (aal2) gecisine kadar istemci tarafli e-posta 2FA paneli gizli tutulur.
        $("cloud2faSettingsBox")?.classList.add("hidden");
        authBox?.classList.add("hidden");
        $("cloud2faLoginBox")?.classList.add("hidden");
        inBox?.classList.remove("hidden");

        const is2fa = Boolean(st.email_2fa_enabled);
        if ($("cloud2faStatusBadge")) $("cloud2faStatusBadge").textContent = is2fa ? "Açık ✓" : "Kapalı";
        if ($("cloud2faStatusDesc")) {
          $("cloud2faStatusDesc").textContent = is2fa
            ? "Koruma aktif: her yeni girişte e-postana (Gmail) 6 haneli doğrulama kodu istenir."
            : "Ekstra güvenlik istersen açabilirsin: her girişte e-postana (Gmail) tek kullanımlık 6 haneli doğrulama kodu istenir.";
        }
        $("cloud2faEnableStartBtn")?.classList.toggle("hidden", is2fa);
        $("cloud2faDisableBtn")?.classList.toggle("hidden", !is2fa);
        if (is2fa) $("cloud2faEnrollVerifyBox")?.classList.add("hidden");
      } else if (st.configured) {
        badge.textContent = twoFaLoginOpen ? "2FA Kodu Bekleniyor" : "Giriş Bekliyor";
        sub.textContent = "Google hesabınla tek tıkla veya doğrulanmış e-posta adresinle giriş yap.";
        authBox?.classList.toggle("hidden", twoFaLoginOpen);
        inBox?.classList.add("hidden");
      } else {
        badge.textContent = "Çevrimdışı";
        sub.textContent = "Uygulama şu an tamamen yerel (çevrimdışı) çalışıyor. Bulut sunucusu bağlandığında Google ve e-posta girişi aktif olur.";
        authBox?.classList.toggle("hidden", twoFaLoginOpen);
        inBox?.classList.add("hidden");
      }
    } catch {}
  }

  function refreshSyncUI() {
    const isPcLocal = !isBundledLocalOrigin() && isLoopbackHost() && !shouldUseOfflineEngine();
    $("pcPairingSection")?.classList.toggle("hidden", !isPcLocal);
    $("syncBridgeSection")?.classList.toggle("hidden", isPcLocal);

    const url = getSavedSyncServer();
    const tok = getSavedAuthToken();
    const inp = $("syncServerUrlInput");
    if (inp && !inp.value && url) inp.value = url;

    const badge = $("syncStatusBadge");
    const sub = $("syncStatusSub");
    const nowBtn = $("syncNowBtn");
    const unpairBtn = $("unpairSyncBtn");
    if (!badge || !sub) return;
    if (url && tok) {
      const last = window.MiraOfflineEngine?.getLastServerSync?.();
      badge.textContent = "Eşli · Otomatik ✓";
      sub.textContent = `Bağlı sunucu: ${url}${last ? " · Son eşitleme: " + String(last).slice(11, 16) : ""}`;
      nowBtn?.classList.remove("hidden");
      unpairBtn?.classList.remove("hidden");
    } else {
      badge.textContent = "Eşleşmedi";
      sub.textContent = "Bilgisayarındaki MİRA adresini ve 6 haneli PIN kodunu bir kez gir; görev, odak ve sağlık kayıtları otomatik birleşsin.";
      nowBtn?.classList.add("hidden");
      unpairBtn?.classList.add("hidden");
    }
  }

  async function loadPcPairingInfo() {
    if (isBundledLocalOrigin() || !isLoopbackHost()) return;
    try {
      const res = await fetch("/api/auth/pairing-info");
      if (!res.ok) return;
      const data = await res.json();
      const badge = $("pcPairPinBadge");
      if (badge) badge.textContent = `PIN: ${data.pin}`;
      const info = $("pcPairInfoText");
      if (info) {
        const cnt = (data.paired_devices || []).length;
        info.textContent = `Ortak Wi-Fi'de tüm dış istekler Bearer token ile korunur. Eşli cihaz sayısı: ${cnt}. Telefondaki MİRA'ya bu 6 haneli PIN kodunu girerek otomatik eşitlemeyi başlatabilirsin.`;
      }
    } catch {}
  }

  async function pairWithServer(serverUrl, pin, deviceLabel) {
    const cleanUrl = String(serverUrl || "").trim().replace(/\/+$/, "");
    const cleanPin = String(pin || "").replace(/\D/g, "");
    if (!cleanUrl.startsWith("http://") && !cleanUrl.startsWith("https://")) {
      throw new Error("Sunucu adresi http:// veya https:// ile başlamalı.");
    }
    if (cleanPin.length !== 6) {
      throw new Error("6 haneli PIN kodunu eksiksiz gir.");
    }
    const res = await fetch(`${cleanUrl}/api/auth/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: cleanPin, device_name: deviceLabel || `MİRA (${getNativePlatform()})` }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      throw new Error(data.detail || "Eşleştirme başarısız.");
    }
    saveSyncCredentials(cleanUrl, data.token);
    return data;
  }

  async function syncWithPairedServer(silent = false) {
    if (_syncInFlight) return;
    const serverUrl = getSavedSyncServer();
    const token = getSavedAuthToken();
    if (!serverUrl || !token || !window.MiraOfflineEngine) {
      if (!silent) showToast("Önce bilgisayar adresi ve 6 haneli PIN ile eşleştir.");
      return;
    }
    _syncInFlight = true;
    try {
      const localPayload = window.MiraOfflineEngine.getSyncPayload();
      const res = await fetch(`${serverUrl}/api/sync/merge`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify(localPayload),
      });
      if (res.status === 401) {
        localStorage.removeItem(SYNC_TOKEN_KEY);
        try { nativeBridge()?.saveSyncCredentials?.("", ""); } catch {}
        refreshSyncUI();
        if (!silent) showToast("Eşleştirme anahtarı geçersiz veya yenilenmiş. PIN ile tekrar eşleştir.");
        return;
      }
      if (!res.ok) throw new Error("Sunucu eşitlemeyi tamamlayamadı.");
      const data = await res.json();
      if (data.merged) {
        window.MiraOfflineEngine.applyMergedState(data.merged, data.server_time);
        mirrorOfflineStateToNative();
        refreshSyncUI();
        if (!silent) {
          showToast(`Eşitleme tamamlandı ✓ (${data.stats?.merged_records || 0} kayıt güncel)`);
          loadHome();
          if ($("tab-tasks")?.classList.contains("active")) loadTasks();
          if ($("tab-profile")?.classList.contains("active")) loadProfileTab();
        }
      }
    } catch (err) {
      if (!silent) showToast(err.message || "Bilgisayara ulaşılamadı; çevrimdışı devam ediliyor.");
    } finally {
      _syncInFlight = false;
    }
  }

  async function api(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    let parsedBody = {};
    if (typeof options.body === "string" && options.body) {
      try { parsedBody = JSON.parse(options.body); } catch {}
    }

    const runLocal = () => {
      if (!window.MiraOfflineEngine) throw new Error("Çevrimdışı motor yüklenemedi.");
      const out = window.MiraOfflineEngine.dispatch(method, path, parsedBody);
      updateStorageModeBadge(true);
      if (method !== "GET") {
        mirrorOfflineStateToNative();
        scheduleAutoSync(4000);
        window.MiraCloudSync?.scheduleAutoSync?.(2500);
      }
      return out;
    };

    if (shouldUseOfflineEngine()) {
      return runLocal();
    }

    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    const tok = getSavedAuthToken();
    if (tok) headers["Authorization"] = `Bearer ${tok}`;

    let res;
    try {
      res = await fetch(path, { ...options, headers });
    } catch (netErr) {
      // Fall back to offline engine ONLY when fetch() itself fails (network/server unreachable)
      if (window.MiraOfflineEngine) {
        return runLocal();
      }
      throw netErr;
    }

    if (res.status === 401) {
      openSheet("lanAuthSheet");
      throw new Error("Bu ağ bağlantısı için 6 haneli MİRA eşleştirme PIN kodu gerekli.");
    }
    if (!res.ok) {
      let detail = "Bir hata oluştu.";
      try {
        const err = await res.json();
        detail = err.detail || (Array.isArray(err.detail) ? err.detail[0]?.msg : detail);
      } catch {}
      throw new Error(typeof detail === "string" ? detail : "İstek tamamlanamadı.");
    }
    updateStorageModeBadge(false);
    if (method !== "GET" && !path.startsWith("/api/cloud/")) window.MiraCloudSync?.scheduleAutoSync?.(2500);
    return await res.json();
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 3000);
  }

  function diffLabel(key) {
    return DIFFICULTIES.find((d) => d.key === key)?.label || key;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function formatDaysShort(days) {
    if (!days || days.length === 7) return "Her gün";
    if (days.length === 5 && [0, 1, 2, 3, 4].every((d) => days.includes(d))) return "Hafta içi";
    return days.map((d) => WEEKDAY_NAMES[d] || "").filter(Boolean).join(", ");
  }

  /* ---------- Web Audio: Chimes & Offline Focus Sounds ---------- */
  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!state.audioCtx) state.audioCtx = new Ctx();
    if (state.audioCtx.state === "suspended") state.audioCtx.resume().catch(() => {});
    return state.audioCtx;
  }

  function playChime(kind = "soft") {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = kind === "done" ? [523.25, 659.25, 783.99] : kind === "alert" ? [440, 587.33] : [392, 493.88];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.6);
    });
  }

  function stopFocusSound() {
    state.soundNodes.forEach((n) => {
      try { if (n.stop) n.stop(); } catch {}
      try { if (n.disconnect) n.disconnect(); } catch {}
    });
    state.soundNodes = [];
  }

  function setFocusSound(mode) {
    state.soundMode = mode;
    document.querySelectorAll("[data-sound], [data-sc-sound]").forEach((b) => {
      const val = b.dataset.sound || b.dataset.scSound;
      b.classList.toggle("active", val === mode);
    });
    stopFocusSound();
    if (mode === "off") return;

    const ctx = ensureAudioCtx();
    if (!ctx) return showToast("Tarayıcı ses motorunu başlatamadı.");

    if (mode === "brown" || mode === "rain") {
      const bufferSize = ctx.sampleRate * 3;
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      if (mode === "brown") {
        let lastOut = 0.0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          data[i] = (lastOut + 0.02 * white) / 1.02;
          lastOut = data[i];
          data[i] *= 3.2;
        }
      } else {
        let b0 = 0, b1 = 0, b2 = 0;
        for (let i = 0; i < bufferSize; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.997 * b0 + white * 0.029;
          b1 = 0.985 * b1 + white * 0.032;
          b2 = 0.950 * b2 + white * 0.048;
          data[i] = (b0 + b1 + b2 + white * 0.02) * 1.4;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = mode === "brown" ? "lowpass" : "bandpass";
      filter.frequency.value = mode === "brown" ? 360 : 950;
      filter.Q.value = mode === "brown" ? 0.7 : 0.45;
      const gain = ctx.createGain();
      gain.gain.value = mode === "brown" ? 0.18 : 0.12;
      src.connect(filter); filter.connect(gain); gain.connect(ctx.destination);
      src.start();
      state.soundNodes = [src, filter, gain];
    } else if (mode === "warm") {
      const gain = ctx.createGain();
      gain.gain.value = 0.045;
      gain.connect(ctx.destination);
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = "sine"; osc1.frequency.value = 174;
      osc2.type = "triangle"; osc2.frequency.value = 261.63;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass"; filter.frequency.value = 320;
      osc1.connect(filter); osc2.connect(filter); filter.connect(gain);
      osc1.start(); osc2.start();
      state.soundNodes = [osc1, osc2, filter, gain];
    }
  }

  /* ---------- Real Notifications + 15-Minute Catch-Up Grace Window ---------- */
  function updateNotifStatusUI() {
    const badge = $("notifStatusBadge");
    if (!badge) return;
    if (!("Notification" in window)) {
      badge.textContent = "Desteklenmiyor";
      return;
    }
    const perm = Notification.permission;
    badge.textContent = perm === "granted" ? "Açık ✓" : perm === "denied" ? "Engelli" : "İzin Bekliyor";
  }

  async function requestNotificationPermission() {
    if (!("Notification" in window)) {
      showToast("Bu tarayıcı bildirim desteklemiyor.");
      return false;
    }
    const perm = await Notification.requestPermission();
    updateNotifStatusUI();
    if (perm === "granted") {
      showToast("Gerçek bildirimler açıldı!");
      return true;
    }
    showToast("Bildirim izni verilmedi. Tarayıcı adres çubuğundan açabilirsin.");
    return false;
  }

  function showInAppReminder(title, body, actionLabel = "Tamam", onAction = null) {
    $("reminderBannerTitle").textContent = title;
    $("reminderBannerBody").textContent = body;
    $("reminderBannerActionBtn").textContent = actionLabel;
    state.activeReminderAction = onAction;
    $("reminderBanner").classList.remove("hidden");
  }

  async function sendRealNotification(title, body, options = {}) {
    playChime(options.chime || "alert");
    showInAppReminder(title, body, options.actionLabel || "Tamam", options.onAction || null);

    if ("Notification" in window && Notification.permission === "granted") {
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        if (reg && reg.showNotification) {
          await reg.showNotification(title, { body, icon: "./icon.svg", badge: "./icon.svg", tag: options.tag || "mira-alert" });
        } else {
          new Notification(title, { body, icon: "./icon.svg" });
        }
      } catch {
        try { new Notification(title, { body }); } catch {}
      }
    }
  }

  function getFiredMap() {
    try { return JSON.parse(localStorage.getItem(NOTIF_FIRED_KEY) || "{}"); } catch { return {}; }
  }

  function markFired(key) {
    const map = getFiredMap();
    map[key] = Date.now();
    const cutoff = Date.now() - 2 * 86400000;
    Object.keys(map).forEach((k) => { if (map[k] < cutoff) delete map[k]; });
    localStorage.setItem(NOTIF_FIRED_KEY, JSON.stringify(map));
  }

  function timeToMinutes(hhmm) {
    const [h, m] = String(hhmm || "00:00").split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  function checkScheduledReminders() {
    const now = new Date();
    const todayKey = localIsoDate(now);
    const pyWeekday = (now.getDay() + 6) % 7;
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const fired = getFiredMap();
    const GRACE_MIN = 15; // 15-minute catch-up window if PC woke from sleep!

    (state.routines || []).forEach((r) => {
      if (!r.enabled || !(r.weekdays || []).includes(pyWeekday)) return;
      (r.times || []).forEach((tStr) => {
        const diff = nowMins - timeToMinutes(tStr);
        if (diff < 0 || diff > GRACE_MIN) return;
        const fKey = `${todayKey}_routine_${r.id}_${tStr}`;
        if (fired[fKey]) return;
        markFired(fKey);
        const prefix = diff > 1 ? `(${tStr} hatırlatıcısı) ` : "";
        sendRealNotification(`Rutin: ${r.title}`, prefix + (r.details || "Şimdi küçük bir adım atma zamanı."), {
          tag: fKey,
          actionLabel: "Yaptım ✓",
        });
      });
    });

    (state.medications || []).forEach((m) => {
      if (!m.enabled || !(m.weekdays || []).includes(pyWeekday)) return;
      (m.times || []).forEach((tStr) => {
        const diff = nowMins - timeToMinutes(tStr);
        if (diff < 0 || diff > GRACE_MIN) return;
        const fKey = `${todayKey}_med_${m.id}_${tStr}`;
        if (fired[fKey]) return;
        markFired(fKey);
        const prefix = diff > 1 ? `(${tStr} hatırlatıcısı) ` : "";
        sendRealNotification(`İlaç: ${m.name}`, prefix + (m.prescribed_instructions || "Reçetelediğin saatin geldi."), {
          tag: fKey,
          actionLabel: "Aldım ✓",
          onAction: async () => {
            await api(`/api/medications/${m.id}/log`, {
              method: "POST",
              body: JSON.stringify({ scheduled_time: tStr, action: "taken" }),
            });
            showToast(`${m.name} alındı olarak kaydedildi.`);
          },
        });
      });
    });
  }

  /* ---------- 1-Tap Turkish Voice Recognition ---------- */
  function toggleVoiceRecording(target) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("Sesle yazma Chrome veya Edge'de çalışır; burada yazarak devam edebilirsin.");
      if (target === "capture") openSheet("captureSheet");
      return;
    }

    if (state.recognition && state.recordingTarget === target) {
      try { state.recognition.stop(); } catch {}
      return;
    }
    if (state.recognition) {
      try { state.recognition.stop(); } catch {}
    }

    if (target === "capture") {
      openSheet("captureSheet");
      $("voiceStatusBar").classList.remove("hidden");
      $("voiceStatusText").textContent = "Dinliyorum... Konuşmayı bitirince tekrar dokun.";
    }

    const rec = new SpeechRec();
    rec.lang = "tr-TR";
    rec.continuous = false;
    rec.interimResults = true;
    state.recognition = rec;
    state.recordingTarget = target;

    const inputEl = target === "support" ? $("supportSituationInput") : $("captureInput");
    const baseText = inputEl.value.trim();

    $("voiceCaptureBtn").classList.add("recording");
    if (target === "capture") $("captureMicBtn").textContent = "⏹ Durdur";
    if (target === "support") $("supportMicBtn").textContent = "⏹ Durdur";

    rec.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      inputEl.value = (baseText ? baseText + " " : "") + transcript.trim();
    };

    rec.onerror = (e) => {
      showToast(e.error === "not-allowed" ? "Mikrofon izni reddedildi." : "Ses algılanamadı, tekrar deneyebilirsin.");
    };

    rec.onend = () => {
      state.recognition = null;
      const endedTarget = state.recordingTarget;
      state.recordingTarget = null;
      $("voiceCaptureBtn").classList.remove("recording");
      $("voiceStatusBar").classList.add("hidden");
      $("captureMicBtn").textContent = "🎙️ Konuş";
      $("supportMicBtn").textContent = "🎙️ Konuş";
      if (endedTarget === "capture" && $("captureInput").value.trim()) {
        runCapture(false);
      }
    };

    try { rec.start(); } catch { showToast("Mikrofon başlatılamadı."); }
  }

  /* ---------- Navigation & Modals ---------- */
  function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach((s) => s.classList.remove("active"));
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
    $(`tab-${tabName}`)?.classList.add("active");
    document.querySelector(`.nav-item[data-tab="${tabName}"]`)?.classList.add("active");
    if (tabName === "home") loadHome();
    if (tabName === "tasks") loadTasks();
    if (tabName !== "community") window.MiraCommunity?.stopPolling?.();
    if (tabName === "community") window.MiraCommunity?.init?.();
    if (tabName === "discover") switchDiscoverSeg(state.activeDiscoverSeg || "tests");
    if (tabName === "reports") switchReportSeg(state.activeReportSeg);
    if (tabName === "profile") loadProfileTab();
  }

  function switchDiscoverSeg(segName) {
    state.activeDiscoverSeg = segName || "tests";
    document.querySelectorAll("#discoverSegControl .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.dseg === state.activeDiscoverSeg);
    });
    document.querySelectorAll(".dseg-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `dseg-${state.activeDiscoverSeg}`);
    });
    if (state.activeDiscoverSeg === "tests") window.MiraAdhdTests?.init?.();
    if (state.activeDiscoverSeg === "articles") window.MiraArticles?.init?.();
    if (state.activeDiscoverSeg === "pet") window.MiraPetCompanion?.render?.();
  }

  function openCloudSettings() {
    switchTab("profile");
    switchProfileSeg("settings");
    setTimeout(() => $("cloudSyncCard")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  }

  function switchProfileSeg(segName) {
    state.activeProfileSeg = segName;
    document.querySelectorAll("#profileSegControl .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.pseg === segName);
    });
    document.querySelectorAll(".pseg-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `pseg-${segName}`);
    });
  }

  function openSheet(id) { $(id)?.classList.remove("hidden"); }
  function closeSheet(id) { $(id)?.classList.add("hidden"); }

  /* ---------- Mini Widget ---------- */
  async function openMiniWidget() {
    if ("documentPictureInPicture" in window) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({ width: 350, height: 520 });
        pipWin.document.body.style.margin = "0";
        const iframe = pipWin.document.createElement("iframe");
        iframe.src = "./widget.html";
        iframe.style.width = "100vw";
        iframe.style.height = "100vh";
        iframe.style.border = "none";
        pipWin.document.body.appendChild(iframe);
        return;
      } catch {}
    }
    const w = window.open("./widget.html", "mira_mini_widget", "width=360,height=530,menubar=no,toolbar=no,location=no,status=no");
    if (!w) showToast("Açılır pencere engellendi; /widget.html adresini yeni sekmede açabilirsin.");
  }

  /* ---------- Adaptive Suggestions Apply ---------- */
  async function applyAdaptiveSuggestion(sug) {
    try {
      const res = await api("/api/profile/adapt", {
        method: "PATCH",
        body: JSON.stringify({ action_type: sug.action_type, value: sug.value }),
      });
      state.profile = res.profile;
      state.dismissedAdaptIds.add(sug.id);
      localStorage.setItem(DISMISSED_ADAPT_KEY, JSON.stringify([...state.dismissedAdaptIds]));
      showToast(res.message || "Ayarın güncellendi.");
      loadHome();
      if ($("tab-reports").classList.contains("active")) loadReports(state.reportPeriod);
    } catch (err) {
      showToast(err.message);
    }
  }



  /* ---------- Unified Cross-Platform Native Bridge (Android Kotlin + iOS Swift) ---------- */
  function nativeBridge() {
    if (typeof window === "undefined") return null;
    return window.MiraNativeBridge || window.MiraAndroidBridge || null;
  }
  function androidBridge() { return nativeBridge(); }

  function getNativePlatform() {
    const br = nativeBridge();
    if (!br) return "web";
    try { return (br.getPlatform && br.getPlatform()) || "android"; } catch { return "android"; }
  }

  function getNativePermissions() {
    const br = nativeBridge();
    if (!br || !br.getPermissionStatusJson) return { usage: false, health: false, overlay: false, notifications: false };
    try { return JSON.parse(br.getPermissionStatusJson() || "{}"); } catch { return {}; }
  }

  function notifyAndroidFocusState() {
    const br = nativeBridge();
    if (!br) return;
    try {
      br.onFocusStateChanged(Boolean(state.focusRunning), String(state.focusTaskTitle || "Odak"), Number(state.leaveNudgeSec || 45));
    } catch {}
  }

  function notifyAndroidAlarms() {
    const br = nativeBridge();
    if (!br) return;
    if (shouldUseOfflineEngine()) { mirrorOfflineStateToNative(); syncWithPairedServer(true); }
    refreshSyncUI();
    try { if (br.syncAlarmsNow) br.syncAlarmsNow(); } catch {}
  }

  function refreshConnectCards() {
    const plat = getNativePlatform();
    const perms = getNativePermissions();

    // Digital Wellbeing Connect Card
    const dwCard = $("dwConnectCard");
    const dwBadge = $("dwPermBadge");
    const dwTitle = $("dwConnectTitle");
    const dwSub = $("dwConnectSub");
    const dwBtn = $("dwConnectActionBtn");
    const dwSyncBtn = $("nativeSyncUsageBtn");
    const iosPickBtn = $("iosScreenTimePickBtn");

    if (dwCard) {
      if (plat === "android") {
        dwTitle.textContent = "📱 Android Dijital Sağlık";
        if (perms.usage) {
          dwCard.classList.add("connected");
          dwBadge.textContent = "Bağlı · Otomatik ✓";
          dwSub.textContent = "Uygulama sürelerin ve odak kayması arka planda otomatik eşitleniyor (30 dk'da bir).";
          dwBtn.textContent = "İzin Ayarları";
          dwSyncBtn?.classList.remove("hidden");
        } else {
          dwCard.classList.remove("connected");
          dwBadge.textContent = "İzin Bekliyor";
          dwSub.textContent = "Kullanım Erişimi iznini bir kez açtığında tüm uygulama sürelerin otomatik akar.";
          dwBtn.textContent = "İzin Ver ve Bağla";
          dwSyncBtn?.classList.add("hidden");
        }
        iosPickBtn?.classList.add("hidden");
      } else if (plat === "ios") {
        dwTitle.textContent = "📱 iPhone Ekran Süresi (Screen Time)";
        if (perms.usage) {
          dwCard.classList.add("connected");
          dwBadge.textContent = "Bağlı ✓";
          dwSub.textContent = "Apple Screen Time bağlı. Aşağıdan sınırlamak istediğin uygulamaları seçebilirsin.";
          dwBtn.textContent = "Yeniden Yetkilendir";
          iosPickBtn?.classList.remove("hidden");
        } else {
          dwCard.classList.remove("connected");
          dwBadge.textContent = "İzin Bekliyor";
          dwSub.textContent = "Apple Screen Time izniyle Instagram vb. uygulamalara nazik sınır ve odak kalkanı kurabilirsin.";
          dwBtn.textContent = "Screen Time İzni Ver";
          iosPickBtn?.classList.add("hidden");
        }
        dwSyncBtn?.classList.add("hidden");
      } else {
        dwCard.classList.remove("connected");
        dwTitle.textContent = "📱 Telefon Dijital Sağlık Bağlantısı";
        dwBadge.textContent = "Mobil Uygulamada Otomatik";
        dwSub.textContent = "Android veya iPhone MİRA uygulamasında izin verdiğinde otomatik akar. Bilgisayarda test için alttan elle ekleyebilirsin.";
        dwBtn.textContent = "Nasıl Bağlanır?";
        dwSyncBtn?.classList.add("hidden");
        iosPickBtn?.classList.add("hidden");
      }
    }

    // Smartwatch / Health Connect / Apple HealthKit Card
    const wCard = $("watchConnectCard");
    const wBadge = $("watchPermBadge");
    const wTitle = $("watchConnectTitle");
    const wSub = $("watchConnectSub");
    const wBtn = $("watchConnectActionBtn");
    const wSyncBtn = $("nativeSyncWatchBtn");

    if (wCard) {
      if (plat === "android") {
        wTitle.textContent = "⌚ Health Connect (Samsung Health / Saatler)";
        if (perms.health) {
          wCard.classList.add("connected");
          wBadge.textContent = "Bağlı · Otomatik ✓";
          wSub.textContent = "Uyku, adım, dinlenme nabzı ve HRV arka planda otomatik çekiliyor.";
          wBtn.textContent = "İzinleri Yönet";
          wSyncBtn?.classList.remove("hidden");
        } else {
          wCard.classList.remove("connected");
          wBadge.textContent = "İzin Bekliyor";
          wSub.textContent = "Samsung Health → Ayarlar → Health Connect açık olduğunda MİRA tüm saat verilerini tek izinle otomatik çeker.";
          wBtn.textContent = "Health Connect'e Bağla";
          wSyncBtn?.classList.add("hidden");
        }
      } else if (plat === "ios") {
        wTitle.textContent = "⌚ Apple Sağlık (Apple Watch / HealthKit)";
        if (perms.health) {
          wCard.classList.add("connected");
          wBadge.textContent = "İzin İstendi ✓";
          wSub.textContent = "Apple gizlilik kuralı gereği okuma izni iptali uygulamaya bildirilmez; veri akmıyorsa Ayarlar → Sağlık → MİRA izinlerini kontrol et.";
          wBtn.textContent = "İzinleri Yenile";
          wSyncBtn?.classList.remove("hidden");
        } else {
          wCard.classList.remove("connected");
          wBadge.textContent = "İzin Bekliyor";
          wSub.textContent = "Apple Sağlık iznini açtığında Apple Watch ve telefon verilerin otomatik olarak DEHB önerilerine yansır.";
          wBtn.textContent = "Apple Sağlık'a Bağla";
          wSyncBtn?.classList.add("hidden");
        }
      } else {
        wCard.classList.remove("connected");
        wTitle.textContent = "⌚ Sağlık & Akıllı Saat Bağlantısı";
        wBadge.textContent = "Mobil Uygulamada Otomatik";
        wSub.textContent = "Android (Health Connect / Samsung Health) ve iPhone (Apple Sağlık) uygulamalarında tek izinle otomatik çekilir.";
        wBtn.textContent = "Nasıl Bağlanır?";
        wSyncBtn?.classList.add("hidden");
      }
    }
  }

  function initAndroidBridgeUI() {
    const br = nativeBridge();
    refreshConnectCards();
    if (!br) return;
    $("androidBridgeSection")?.classList.remove("hidden");
    $("createShortcutBtn")?.classList.add("hidden");
    $("shutdownServerBtn")?.classList.add("hidden");
    if (getNativePlatform() === "ios") {
      $("andPermOverlayBtn")?.classList.add("hidden");
    }

    // Native Kotlin / Swift callbacks after background or manual sync!
    window.onMiraNativeSynced = (kind, msg) => {
      refreshConnectCards();
      if (msg) showToast(msg);
      if (kind === "usage") loadDigitalWellbeing();
      if (kind === "health") { loadWatchMetrics(); loadHome(); }
      if (kind === "meds") { loadProfileTab(); loadHome(); }
      if (kind === "all") { loadHome(); loadDigitalWellbeing(); loadWatchMetrics(); }
    };

    // Allows native Android/iOS to push UsageStats, HealthConnect/HealthKit & offline Med-Taken logs into Offline Engine!
    window.onMiraNativePayload = (jsonStr) => {
      try {
        const parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
        let medAdded = 0;
        if (window.MiraOfflineEngine && parsed) {
          const r = window.MiraOfflineEngine.ingestNativeBundle(parsed);
          medAdded = r?.medLogsAdded || 0;
        }
        if (Array.isArray(parsed?.usage) && parsed.usage.length) {
          try { (nativeBridge()?.clearPendingUsageSnapshot || nativeBridge()?.clearPendingSnapshots)?.call(nativeBridge()); } catch {}
        }
        if (Array.isArray(parsed?.health) && parsed.health.length) {
          try { (nativeBridge()?.clearPendingHealthSnapshot || nativeBridge()?.clearPendingSnapshots)?.call(nativeBridge()); } catch {}
        }
        if (Array.isArray(parsed?.med_logs) && parsed.med_logs.length) {
          try { nativeBridge()?.clearPendingMedLogs?.(); } catch {}
          if (medAdded > 0) showToast(`${medAdded} ilaç kaydı bildirimden aktarıldı ✓`);
          if ($("tab-profile")?.classList.contains("active")) loadProfileTab();
        }
        refreshConnectCards();
        if (state.activeReportSeg === "wellbeing") loadDigitalWellbeing();
        if (state.activeReportSeg === "watch") loadWatchMetrics();
        loadHome();
      } catch {}
    };
  }

  /* ---------- Light / Dark Theme Mode ---------- */
  function applyTheme(mode, persistServer = false) {
    const clean = mode === "dark" ? "dark" : "light";
    state.themeMode = clean;
    document.body.classList.toggle("dark-theme", clean === "dark");
    localStorage.setItem(THEME_STORAGE_KEY, clean);
    const icon = $("themeToggleIcon");
    if (icon) icon.textContent = clean === "dark" ? "☀️" : "🌙";
    const darkToggle = $("profDarkToggle");
    if (darkToggle) darkToggle.checked = clean === "dark";
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute("content", clean === "dark" ? "#111118" : "#141418");
    try { androidBridge()?.setThemeMode(clean); } catch {}
    if (persistServer) {
      api("/api/profile/theme", { method: "PATCH", body: JSON.stringify({ theme_mode: clean }) }).catch(() => {});
    }
  }

  function syncLeaveChips() {
    document.querySelectorAll("#leaveNudgeChips .chip-opt").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.leave) === Number(state.leaveNudgeSec));
    });
  }

  function cancelLeaveNudgeTimer() {
    if (state.leaveTimer) {
      clearTimeout(state.leaveTimer);
      state.leaveTimer = null;
    }
  }

  function scheduleLeaveNudgeIfFocused() {
    cancelLeaveNudgeTimer();
    if (!state.focusRunning || !state.leaveNudgeSec || state.leaveNudgeSec <= 0) return;
    state.leaveTimer = setTimeout(() => {
      if (!state.focusRunning || !document.hidden) return;
      const msg = FRIENDLY_LEAVE_NUDGES[state.leaveNudgeIndex % FRIENDLY_LEAVE_NUDGES.length];
      state.leaveNudgeIndex += 1;
      state.focusDriftCount += 1;
      saveFocusStorage();
      sendRealNotification(`MİRA — ${state.focusTaskTitle}`, msg, {
        chime: "soft",
        tag: "mira-focus-leave",
        actionLabel: "Döndüm ✓",
      });
    }, state.leaveNudgeSec * 1000);
  }

  function switchReportSeg(segName) {
    state.activeReportSeg = segName;
    document.querySelectorAll("#reportSegControl .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.rseg === segName);
    });
    document.querySelectorAll(".rseg-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `rseg-${segName}`);
    });
    if (segName === "overview") loadReports(state.reportPeriod);
    if (segName === "wellbeing") loadDigitalWellbeing();
    if (segName === "watch") loadWatchMetrics();
  }

  /* ---------- Digital Wellbeing UI (Guilt-Free) ---------- */
  async function loadDigitalWellbeing() {
    try {
      const data = await api(`/api/digital-wellbeing?tz_offset_minutes=${tzOffset()}`);
      $("dwTotalToday").textContent = `${data.total_today_minutes} dk`;
      $("dwAvgBadge").textContent = `7g ort: ${data.avg_7d_minutes} dk`;
      $("dwMainInsight").textContent = (data.insights || []).join(" ");
      $("dwLastSyncText").textContent = data.last_sync ? "Son: " + String(data.last_sync).slice(11, 16) : "";
      refreshConnectCards();

      const appsWrap = $("dwAppsList");
      if (!data.today_apps.length) {
        appsWrap.innerHTML = `<p class="mini-muted">Bugün için uygulama kaydı yok. Yukarıdan izin verdiğinde otomatik dolar veya alttaki "+ Elle Süre Gir" bölümünden ekleyebilirsin.</p>`;
      } else {
        appsWrap.innerHTML = data.today_apps.map((a) => {
          const pct = a.limit_pct != null ? Math.min(100, a.limit_pct) : Math.min(100, Math.round((a.minutes / Math.max(60, data.total_today_minutes)) * 100));
          const limTxt = a.limit_minutes ? ` / ${a.limit_minutes} dk hedef` : "";
          return `
            <div class="usage-card">
              <div class="usage-top">
                <div>
                  <div class="list-row-title">${escapeHtml(a.app_name)}</div>
                  <div class="list-row-sub">${escapeHtml(a.category_label)}${a.late_night_minutes ? ` · 23:00+ ${a.late_night_minutes} dk` : ""}</div>
                </div>
                <span class="soft-badge">${a.minutes} dk${limTxt}</span>
              </div>
              <div class="usage-bar-track">
                <div class="usage-bar-fill ${a.status}" style="width:${Math.max(5, pct)}%"></div>
              </div>
            </div>
          `;
        }).join("");
      }

      const limWrap = $("dwLimitsList");
      if (!data.limits.length) {
        limWrap.innerHTML = `<p class="mini-muted">Henüz uygulama sınırı yok. Yukarıdan tek tıkla ekleyebilirsin.</p>`;
      } else {
        limWrap.innerHTML = "";
        data.limits.forEach((lim) => {
          const row = document.createElement("div");
          row.className = "list-row";
          row.innerHTML = `
            <div>
              <div class="list-row-title">${escapeHtml(lim.app_name)} · ${lim.daily_limit_minutes} dk / gün</div>
              <div class="list-row-sub">Bugün: ${lim.today_minutes} dk · ${lim.enabled ? "Aktif" : "Pasif"}</div>
            </div>
            <div class="btn-row">
              <button class="mini-btn" data-act="toggle">${lim.enabled ? "Kapat" : "Aç"}</button>
              <button class="mini-btn danger" data-act="del">Sil</button>
            </div>
          `;
          row.querySelector('[data-act="toggle"]').onclick = async () => {
            await api(`/api/digital-wellbeing/limits/${lim.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !lim.enabled }) });
            try { nativeBridge()?.syncLimitsNow?.(); } catch {}
            loadDigitalWellbeing();
          };
          row.querySelector('[data-act="del"]').onclick = async () => {
            await api(`/api/digital-wellbeing/limits/${lim.id}`, { method: "DELETE" });
            try { nativeBridge()?.syncLimitsNow?.(); } catch {}
            loadDigitalWellbeing();
          };
          limWrap.appendChild(row);
        });
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Smartwatch & Body Signals UI ---------- */
  async function loadWatchMetrics() {
    try {
      const data = await api(`/api/health-metrics?tz_offset_minutes=${tzOffset()}`);
      $("watchReadinessBadge").textContent = data.readiness?.label || "Beden Sinyali";
      $("watchReadinessAdvice").textContent = data.readiness?.advice || "";
      $("watchCaution").textContent = data.caution || "";
      $("watchLastSyncText").textContent = data.last_sync ? "Son: " + String(data.last_sync).slice(11, 16) : "";
      refreshConnectCards();

      const cur = data.today || data.latest;
      if (cur) {
        $("wStatSleep").textContent = cur.sleep_hours != null ? `${cur.sleep_hours} sa${cur.sleep_score != null ? " · " + cur.sleep_score : ""}` : "—";
        $("wStatSteps").textContent = cur.steps != null ? cur.steps.toLocaleString("tr-TR") : "—";
        $("wStatHr").textContent = cur.resting_hr != null ? `${cur.resting_hr} bpm` : "—";
        $("wStatStress").textContent = cur.stress_score != null ? `${cur.stress_score}/100${cur.hrv_ms != null ? " · " + cur.hrv_ms + "ms" : ""}` : (cur.hrv_ms != null ? `${cur.hrv_ms} ms` : "—");
      } else {
        $("wStatSleep").textContent = "—";
        $("wStatSteps").textContent = "—";
        $("wStatHr").textContent = "—";
        $("wStatStress").textContent = "—";
      }

      const sigWrap = $("watchSignalsList");
      const signals = data.adhd_signals || [];
      if (!signals.length) {
        sigWrap.innerHTML = `<p class="mini-muted">Yukarıdan sağlık iznini bağladığında veya alttaki "+ Elle Veri Gir" bölümünden kaydettiğinde uyku, stres/nabız ve harekete göre DEHB'ye özel çıkarımlar burada görünür.</p>`;
      } else {
        sigWrap.innerHTML = "";
        signals.forEach((sig) => {
          const card = document.createElement("div");
          card.className = "signal-card";
          card.innerHTML = `
            <div class="signal-title">${escapeHtml(sig.title)}</div>
            <div class="signal-body">${escapeHtml(sig.body)}</div>
            ${sig.action_mode ? `<div><button class="dark-pill-btn sm" style="margin-top:4px;">${sig.action_mode === "low_battery" ? "Düşük Pil Modunu Aç" : "Şimdi Hızlı Destek Al"}</button></div>` : ""}
          `;
          const btn = card.querySelector("button");
          if (btn) {
            btn.onclick = async () => {
              if (sig.action_mode === "low_battery") {
                await api("/api/profile/low-battery", { method: "PATCH", body: JSON.stringify({ enabled: true }) });
                showToast("Düşük Pil Modu açıldı.");
                loadHome();
              } else {
                openSupportModal(sig.action_mode, true);
              }
            };
          }
          sigWrap.appendChild(card);
        });
      }

      const corrWrap = $("watchCorrList");
      const corrs = data.correlations || [];
      corrWrap.innerHTML = corrs.length
        ? corrs.map((c) => `<li>${escapeHtml(c)}</li>`).join("")
        : `<li>3+ günlük saat ve odak verisi biriktiğinde uyku/adım ile odak süren arasındaki kişisel ilişkiler burada otomatik hesaplanacak.</li>`;
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Home Dashboard ---------- */
  function formatTodayTR() {
    return new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "short" }).format(new Date());
  }

  function applyLowBatteryUI(enabled) {
    document.body.classList.toggle("low-battery-theme", Boolean(enabled));
    $("homeLowBatteryBtn").classList.toggle("active", Boolean(enabled));
    $("homeLowBatteryText").textContent = enabled ? "Düşük Pil: Açık" : "Düşük Pil: Kapalı";
  }

  async function loadHome() {
    try {
      const [dash, plan] = await Promise.all([
        api(`/api/dashboard?tz_offset_minutes=${tzOffset()}`),
        api("/api/plan/generate", {
          method: "POST",
          body: JSON.stringify({
            date: state.selectedDate || undefined,
            local_now: localIsoNow(),
            tz_offset_minutes: tzOffset(),
            max_tasks: 3,
          }),
        }),
      ]);
      state.dashboard = dash;
      state.profile = dash.profile;
      state.plan = plan;
      state.routines = dash.routines || [];
      state.medications = dash.medications || [];

      if (dash.profile?.drift_nudge_minutes != null && !state.focusRunning) {
        state.driftIntervalMin = dash.profile.drift_nudge_minutes;
        syncDriftChips();
      }
      if (dash.profile?.theme_mode) applyTheme(dash.profile.theme_mode, false);
      if (dash.profile?.focus_leave_nudge_sec != null) {
        state.leaveNudgeSec = dash.profile.focus_leave_nudge_sec;
        syncLeaveChips();
      }
      if (!state.focusRunning && !state.focusSessionId && dash.profile?.preferred_focus_minutes) {
        state.focusPlannedMinutes = dash.profile.preferred_focus_minutes;
        state.focusRemainingSec = state.focusPlannedMinutes * 60;
        updateFocusDisplay();
      }

      applyLowBatteryUI(dash.profile.low_battery_mode);
      renderHeader();
      renderWeekStrip(dash.week_days);
      renderHomeBento();
      renderHomeAdaptive(dash.adaptive_suggestions || []);

      const waitingBtn = $("waitingFilterBtn");
      if (waitingBtn) {
        waitingBtn.textContent = dash.waiting_room_count > 0 ? `Bekleme (${dash.waiting_room_count})` : "Bekleme Odası";
      }

      if (dash.overdue_or_stale_count > 0 && plan.is_today) {
        $("cleanSlateNudgeText").textContent = `${dash.overdue_or_stale_count} birikmiş/gecikmiş iş var. Suçluluk duymadan Bekleme Odasına alabiliriz.`;
        $("cleanSlateNudge").classList.remove("hidden");
      } else {
        $("cleanSlateNudge").classList.add("hidden");
      }

      if (!dash.profile.onboarding_completed) {
        renderOnboarding();
        openSheet("onboardingSheet");
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderHeader() {
    const name = state.profile?.display_name || "Kullanıcı";
    $("greetingTitle").textContent = `Merhaba, ${name}`;
    $("greetingDate").textContent = formatTodayTR();
    $("headerAvatarText").textContent = name.trim().charAt(0).toUpperCase() || "M";
  }

  function renderWeekStrip(days) {
    const wrap = $("weekStrip");
    wrap.innerHTML = "";
    const todayStr = localIsoDate();
    days.forEach((d) => {
      const isSelected = state.selectedDate ? state.selectedDate === d.date : d.is_today;
      const btn = document.createElement("button");
      btn.className = `day-pill${isSelected ? " active" : ""}${d.has_activity ? " has-act" : ""}`;
      btn.innerHTML = `<span class="d-dot"></span><span class="d-name">${d.label}</span><span class="d-num">${d.day_num}</span>`;
      btn.onclick = () => {
        state.selectedDate = d.date === todayStr ? null : d.date;
        loadHome();
      };
      wrap.appendChild(btn);
    });
  }

  function renderHomeAdaptive(list) {
    const card = $("homeAdaptiveCard");
    const first = (list || []).find((s) => !state.dismissedAdaptIds.has(s.id));
    if (!first) {
      card.classList.add("hidden");
      return;
    }
    $("homeAdaptiveTitle").textContent = first.title;
    $("homeAdaptiveReason").textContent = first.reason;
    $("homeAdaptiveApplyBtn").textContent = first.button_label || "Uygula";
    $("homeAdaptiveApplyBtn").onclick = () => applyAdaptiveSuggestion(first);
    $("homeAdaptiveDismissBtn").onclick = () => {
      state.dismissedAdaptIds.add(first.id);
      localStorage.setItem(DISMISSED_ADAPT_KEY, JSON.stringify([...state.dismissedAdaptIds]));
      card.classList.add("hidden");
    };
    card.classList.remove("hidden");
  }

  function renderHomeBento() {
    const plan = state.plan;
    const isToday = !state.selectedDate || plan?.is_today;
    const selectedDayObj = (state.dashboard?.week_days || []).find((d) => d.date === state.selectedDate);

    $("backToTodayBtn").classList.toggle("hidden", isToday);
    if (plan?.is_past_day) {
      $("homePlanHeading").textContent = `${selectedDayObj ? selectedDayObj.label + " " + selectedDayObj.day_num : plan.date} özeti`;
    } else if (!isToday) {
      $("homePlanHeading").textContent = `${selectedDayObj ? selectedDayObj.label + " " + selectedDayObj.day_num : plan.date} planı`;
    } else {
      $("homePlanHeading").textContent = "Bugünün planı";
    }

    // Past day view: show honest real history instead of misleading future tasks!
    if (plan?.is_past_day) {
      const ps = plan.past_summary || { completed_count: 0, focus_minutes: 0, completed_tasks: [] };
      $("homeTaskBadge").textContent = `${ps.focus_minutes} dk odak`;
      $("homeTaskTime").textContent = `${ps.completed_count} biten`;
      $("homeTaskTitle").textContent = ps.completed_count > 0
        ? `${ps.completed_count} görev tamamlandı`
        : "Kayıtlı aktivite yok";
      $("homeTaskStep").textContent = ps.completed_tasks.length
        ? ps.completed_tasks.map((t) => "• " + t.title).slice(0, 3).join("  ")
        : plan.note;
      $("homeStartFocusBtn").textContent = "Bugüne dön";
      $("homeStartFocusBtn").onclick = () => { state.selectedDate = null; loadHome(); };
      $("homeCompleteTaskBtn").classList.add("hidden");
    } else {
      const firstPlan = plan?.items?.[0] || null;
      if (firstPlan) {
        const t = firstPlan.task;
        const openSub = (t.substeps || []).find((s) => !s.done);
        $("homeTaskBadge").textContent = plan.low_battery_applied ? `🔋 ${t.estimated_minutes} dk` : `${t.estimated_minutes} dk`;
        $("homeTaskTime").textContent = `${firstPlan.suggested_start}–${firstPlan.suggested_end}`;
        $("homeTaskTitle").textContent = t.title;
        $("homeTaskStep").textContent = openSub ? openSub.text : (t.next_step || firstPlan.rationale);
        $("homeStartFocusBtn").textContent = "Odaklan";
        $("homeStartFocusBtn").onclick = () => {
          requestFocusForTask(t, Math.min(t.estimated_minutes, state.profile?.preferred_focus_minutes || 15), true);
        };
        $("homeCompleteTaskBtn").classList.remove("hidden");
        $("homeCompleteTaskBtn").onclick = async () => {
          await api(`/api/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify({ status: "done" }) });
          if (window.MiraPetCompanion?.awardTaskComplete) window.MiraPetCompanion.awardTaskComplete(t);
          else showToast("Görev tamamlandı!");
          loadHome();
        };
      } else {
        $("homeTaskBadge").textContent = state.profile?.low_battery_mode ? "🔋 Sakin" : "Hazır";
        $("homeTaskTime").textContent = "Serbest";
        $("homeTaskTitle").textContent = "Planlanmış görev yok";
        $("homeTaskStep").textContent = "Mikrofonla konuş veya + tuşuyla aklındakini dök.";
        $("homeStartFocusBtn").textContent = "+ Görev Ekle";
        $("homeStartFocusBtn").onclick = () => openSheet("captureSheet");
        $("homeCompleteTaskBtn").classList.add("hidden");
      }
    }

    const activeDiffs = state.profile?.active_difficulties || [];
    const baseDiffs = state.profile?.main_difficulties || [];
    const shown = activeDiffs.length ? activeDiffs : baseDiffs;
    $("homeActiveDiffText").textContent = shown.length
      ? shown.slice(0, 3).map(diffLabel).join(" · ")
      : "Şu an zorlandığın alanı seç";

    const care = state.dashboard?.today_care || {};
    $("quickWaterBtn").classList.toggle("logged", Boolean(care.water));
    $("quickFoodBtn").classList.toggle("logged", Boolean(care.food));
    $("quickCareModalBtn").classList.toggle("logged", care.sleep_hours !== null && care.sleep_hours !== undefined);

    $("homeHabitText").textContent = plan?.rule_applied
      ? plan.note
      : (state.dashboard?.habit_summary || "Kullandıkça çalışma ritmini burada özetleyeceğim.");
  }

  /* ---------- Clean Slate ("Temiz Sayfa") ---------- */
  async function runCleanSlate() {
    try {
      const res = await api("/api/tasks/clean-slate", {
        method: "POST",
        body: JSON.stringify({ scope: "overdue_and_stale", keep_top_n: 1, tz_offset_minutes: tzOffset() }),
      });
      showToast(res.message);
      loadHome();
      loadTasks();
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Quick Support Sheet ---------- */
  function renderSupportChips() {
    const renderGroup = (containerId, list) => {
      const wrap = $(containerId);
      wrap.innerHTML = "";
      list.forEach((m) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `chip-opt${state.supportMode === m.key ? " active" : ""}`;
        b.textContent = m.label;
        b.onclick = () => {
          state.supportMode = m.key;
          renderSupportChips();
        };
        wrap.appendChild(b);
      });
    };
    renderGroup("supportModeChips", PRIMARY_MODES);
    renderGroup("supportMoreModeChips", EXTRA_MODES);

    const activeWrap = $("supportActiveDiffChips");
    const activeSet = new Set(state.profile?.active_difficulties || []);
    activeWrap.innerHTML = "";
    DIFFICULTIES.slice(0, 6).forEach((d) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip-opt${activeSet.has(d.key) ? " active" : ""}`;
      b.textContent = d.label;
      b.onclick = () => {
        if (activeSet.has(d.key)) activeSet.delete(d.key);
        else activeSet.add(d.key);
        if (state.profile) state.profile.active_difficulties = [...activeSet];
        b.classList.toggle("active");
      };
      activeWrap.appendChild(b);
    });
  }

  function openSupportModal(presetMode = null, autoFetch = false) {
    if (presetMode) state.supportMode = presetMode;
    renderSupportChips();
    $("supportResultBox").classList.add("hidden");
    openSheet("supportSheet");
    if (autoFetch) requestSupport();
  }

  async function requestSupport() {
    const btn = $("requestSupportBtn");
    btn.disabled = true;
    btn.textContent = "Hazırlanıyor...";
    try {
      const payload = {
        situation: $("supportSituationInput").value.trim(),
        selected_difficulty: state.supportMode,
        active_difficulties: state.profile?.active_difficulties || [],
        tz_offset_minutes: tzOffset(),
      };
      const res = await api("/api/support", { method: "POST", body: JSON.stringify(payload) });
      state.lastSupportResponse = res;

      $("supportUrgentBanner").classList.toggle("hidden", !res.urgent);
      $("supportSourceBadge").textContent = res.used_ai ? "Kişisel YZ Önerisi" : "Akıllı Yerel Motor";
      $("supportReflection").textContent = res.reflection;
      $("supportStep").textContent = res.one_step;
      $("supportFollowup").textContent = res.optional_followup || "";
      $("supportWhy").textContent = res.personalized_note || "";
      renderSupportBreakdown(res.task_breakdown);
      $("supportFeedbackRow").classList.toggle("hidden", Boolean(res.urgent || !res.response_id));
      $("supportResultBox").classList.remove("hidden");
    } catch (err) {
      showToast(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Bana Özel Adım Öner";
    }
  }

  
  function renderSupportBreakdown(tb) {
    const box = $("supportBreakdownBox");
    if (!box) return;
    if (!tb || !Array.isArray(tb.steps) || !tb.steps.length) {
      box.classList.add("hidden");
      state.supportBreakdownDone = [];
      return;
    }
    state.supportBreakdownDone = tb.steps.map(() => false);
    const saveBtn = $("supportSaveAsTaskBtn");
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "+ Görevlerime Ekle (Alt Adımlarıyla)";
    }
    $("supportBreakdownIntro").textContent = tb.intro || "Bunu küçük parçalara böldüm; sadece 1. adımdan başla:";
    drawSupportBreakdownSteps(tb);
    box.classList.remove("hidden");
  }

  function drawSupportBreakdownSteps(tb) {
    const list = $("supportBreakdownSteps");
    if (!list || !tb) return;
    const total = tb.steps.length;
    const doneArr = state.supportBreakdownDone || [];
    const doneCount = doneArr.filter(Boolean).length;
    const pct = total ? Math.round((doneCount / total) * 100) : 0;
    const metaEl = $("supportBreakdownMeta");
    if (metaEl) metaEl.textContent = `${doneCount}/${total} · ~${tb.total_minutes || 10} dk`;
    const barEl = $("supportBreakdownBar");
    if (barEl) barEl.style.width = `${pct}%`;

    list.innerHTML = "";
    tb.steps.forEach((st, idx) => {
      const done = Boolean(doneArr[idx]);
      const row = document.createElement("button");
      row.type = "button";
      row.className = `breakdown-step-item${done ? " done" : ""}`;
      row.innerHTML = `
        <span class="breakdown-num">${done ? "✓" : idx + 1}</span>
        <span class="breakdown-body">
          <span class="breakdown-step-head">
            <strong>${escapeHtml(st.title)}</strong>
            <span class="breakdown-min">${Number(st.minutes || 3)} dk</span>
          </span>
          <span class="breakdown-step-detail">${escapeHtml(st.detail || "")}</span>
        </span>
      `;
      row.addEventListener("click", () => {
        doneArr[idx] = !doneArr[idx];
        drawSupportBreakdownSteps(tb);
        const nowDone = doneArr.filter(Boolean).length;
        if (doneArr[idx]) {
          if (nowDone === total) {
            showToast("Harika! Tüm küçük aşamaları tamamladın 🎉");
          } else {
            showToast(`Süper! ${idx + 1}. aşama bitti — istersen sıradakine geç veya burada dur.`);
          }
        }
      });
      list.appendChild(row);
    });
  }

  async function saveSupportBreakdownAsTask() {
    const tb = state.lastSupportResponse?.task_breakdown;
    if (!tb || !Array.isArray(tb.steps) || !tb.steps.length) return;
    const btn = $("supportSaveAsTaskBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Ekleniyor..."; }
    try {
      const doneArr = state.supportBreakdownDone || [];
      const substeps = tb.steps.map((st, idx) => ({
        text: `${st.title} — ${st.detail}`.slice(0, 220),
        done: Boolean(doneArr[idx]),
      }));
      const firstOpen = substeps.find((s) => !s.done)?.text || substeps[0].text;
      await api("/api/tasks", {
        method: "POST",
        body: JSON.stringify({
          title: tb.task_title || "Yeni görev",
          notes: tb.intro || "",
          category: tb.category || "personal",
          estimated_minutes: Math.max(5, Number(tb.total_minutes || 15)),
          energy_level: (tb.total_minutes || 15) >= 20 ? "medium" : "low",
          priority: 2,
          next_step: firstOpen,
          substeps,
        }),
      });
      if (btn) btn.textContent = "✓ Görevlerime Eklendi";
      showToast(`'${tb.task_title}' ${substeps.length} alt adımıyla görevlerine eklendi ✓`);
      loadHome();
      if ($("tab-tasks")?.classList.contains("active")) loadTasks();
    } catch (err) {
      if (btn) { btn.disabled = false; btn.textContent = "+ Görevlerime Ekle (Alt Adımlarıyla)"; }
      showToast(err.message || "Görev eklenemedi.");
    }
  }

  async function sendSupportFeedback(helpful) {
    const rid = state.lastSupportResponse?.response_id;
    if (!rid) return;
    try {
      await api(`/api/support/${rid}/feedback`, { method: "PATCH", body: JSON.stringify({ helpful }) });
      if (helpful) {
        showToast("Kaydedildi — bu yaklaşım öne çıkarılacak.");
      } else {
        showToast("Başka bir yaklaşım seçiliyor...");
        await requestSupport();
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Tasks, Checkable Substeps & Task Edit Modal ---------- */
  async function loadTasks() {
    try {
      const lowBat = Boolean(state.profile?.low_battery_mode && state.taskFilter === "active");
      const all = await api(`/api/tasks?low_battery=${lowBat}&tz_offset_minutes=${tzOffset()}`);
      state.tasks = all;
      if (state.focusTaskId) {
        if (!lowBat) {
          reconcileFocusTaskWithList(all);
        } else {
          const refreshed = all.find((x) => x.id === state.focusTaskId);
          if (refreshed) state.focusTaskObj = refreshed;
        }
      }
      renderTaskList();
      if (!$("singleCardOverlay").classList.contains("hidden")) {
        renderSingleCardSubsteps();
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  async function toggleSubstep(task, idx) {
    const subs = (task.substeps || []).map((s, i) => (i === idx ? { ...s, done: !s.done } : s));
    const updated = await api(`/api/tasks/${task.id}`, { method: "PATCH", body: JSON.stringify({ substeps: subs }) });
    if (subs[idx]?.done) window.MiraPetCompanion?.awardSubstepDone?.(task.id, subs[idx].text);
    if (state.focusTaskId === task.id) {
      state.focusTaskObj = updated;
      saveFocusStorage();
      renderSingleCardSubsteps();
    }
    await loadTasks();
    loadHome();
  }

  function renderTaskEditSubsteps() {
    const wrap = $("teSubstepsList");
    if (!state.editingTaskSubsteps.length) {
      wrap.innerHTML = `<p class="mini-muted">Henüz alt adım yok. Aşağıdan ekleyebilirsin.</p>`;
      return;
    }
    wrap.innerHTML = "";
    state.editingTaskSubsteps.forEach((s, idx) => {
      const row = document.createElement("div");
      row.className = "list-row";
      row.innerHTML = `
        <label style="display:flex;align-items:center;gap:8px;flex:1;font-size:12.5px;cursor:pointer;">
          <input type="checkbox" ${s.done ? "checked" : ""} />
          <span style="${s.done ? "text-decoration:line-through;opacity:0.55;" : ""}">${escapeHtml(s.text)}</span>
        </label>
        <button type="button" class="mini-btn danger">Sil</button>
      `;
      row.querySelector("input").onchange = () => {
        state.editingTaskSubsteps[idx].done = !state.editingTaskSubsteps[idx].done;
        renderTaskEditSubsteps();
      };
      row.querySelector("button").onclick = () => {
        state.editingTaskSubsteps.splice(idx, 1);
        renderTaskEditSubsteps();
      };
      wrap.appendChild(row);
    });
  }

  function openTaskEditModal(task = null, prefillTitle = "") {
    state.editingTaskId = task ? task.id : null;
    state.editingTaskSubsteps = task ? (task.substeps || []).map((s) => ({ text: s.text, done: Boolean(s.done) })) : [];
    state.editingTaskEnergy = task ? (task.energy_level || "medium") : "medium";
    $("taskEditHeading").textContent = task ? "Görevi Düzenle" : "Detaylı Görev Ekle";
    $("teTitle").value = task ? (task.title || "") : prefillTitle;
    $("teDue").value = task && task.due_at ? task.due_at.slice(0, 10) : "";
    $("teScheduled").value = task && task.scheduled_at ? task.scheduled_at.slice(0, 10) : (state.selectedDate || "");
    $("teMinutes").value = task ? (task.estimated_minutes || 15) : (state.profile?.preferred_focus_minutes || 15);
    $("teCategory").value = task ? (task.category || "personal") : "personal";
    $("teNotes").value = task ? (task.notes || "") : "";
    $("teNewSubstepInput").value = "";
    document.querySelectorAll("#teEnergyChips .chip-opt").forEach((b) => {
      b.classList.toggle("active", b.dataset.teEnergy === state.editingTaskEnergy);
    });
    renderTaskEditSubsteps();
    openSheet("taskEditSheet");
  }

  async function saveTaskEdit() {
    const title = $("teTitle").value.trim();
    if (!title) return showToast("Görev başlığı boş olamaz.");
    const payload = {
      title,
      due_at: $("teDue").value || null,
      scheduled_at: $("teScheduled").value || null,
      estimated_minutes: Number($("teMinutes").value) || 15,
      category: $("teCategory").value,
      energy_level: state.editingTaskEnergy,
      notes: $("teNotes").value.trim(),
      substeps: state.editingTaskSubsteps,
    };
    try {
      if (state.editingTaskId) {
        const updated = await api(`/api/tasks/${state.editingTaskId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        if (state.focusTaskId === updated.id) {
          state.focusTaskObj = updated;
          state.focusTaskTitle = updated.title;
          saveFocusStorage();
        }
        showToast("Görev güncellendi.");
      } else {
        await api("/api/tasks", { method: "POST", body: JSON.stringify(payload) });
        showToast("Görev eklendi.");
      }
      closeSheet("taskEditSheet");
      loadTasks();
      loadHome();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderTaskList() {
    const list = $("taskList");
    const filtered = state.tasks.filter((t) => {
      if (state.taskFilter === "done") return t.status === "done";
      if (state.taskFilter === "waiting_room") return t.status === "waiting_room";
      return t.status === "inbox" || t.status === "planned" || t.status === "in_progress";
    });
    if (!filtered.length) {
      const emptyMsg = state.taskFilter === "waiting_room"
        ? "Bekleme Odası boş. Temiz Sayfa kullandığında birikmiş işler burada güvenle bekler."
        : state.profile?.low_battery_mode && state.taskFilter === "active"
          ? "Düşük Pil Modu açık — hafif görev kalmadı. Dinlenebilir veya Düşük Pil Modunu kapatabilirsin."
          : "Bu listede henüz görev yok.";
      list.innerHTML = `<div class="panel-card"><p class="mini-muted">${emptyMsg}</p></div>`;
      return;
    }

    const energyLabels = { low: "Düşük efor", medium: "Orta", high: "Ağır" };
    list.innerHTML = "";
    filtered.forEach((t) => {
      const card = document.createElement("div");
      card.className = "task-item";
      const subs = t.substeps || [];
      const subHtml = subs.length
        ? `<div class="substep-list">${subs.map((s, idx) => `
            <label class="substep-row ${s.done ? "done" : ""}" data-sub-idx="${idx}">
              <input type="checkbox" ${s.done ? "checked" : ""} />
              <span>${escapeHtml(s.text)}</span>
            </label>
          `).join("")}</div>`
        : (t.next_step ? `<div class="task-next-step">İlk adım: ${escapeHtml(t.next_step)}</div>` : "");

      const dateBits = [];
      if (t.due_at) dateBits.push("Son: " + escapeHtml(t.due_at.slice(0, 10)));
      if (t.scheduled_at) dateBits.push("Plan: " + escapeHtml(t.scheduled_at.slice(0, 10)));

      card.innerHTML = `
        <div class="task-item-top">
          <div>
            <div class="task-item-title ${t.status === "done" ? "done" : ""}">${escapeHtml(t.title)}</div>
            <div class="task-meta">
              <span>${t.estimated_minutes} dk</span>
              <span class="energy-tag energy-${t.energy_level || "medium"}">${energyLabels[t.energy_level] || "Orta"}</span>
              <span>${dateBits.length ? dateBits.join(" · ") : "Tarihsiz"}</span>
            </div>
          </div>
        </div>
        ${subHtml}
        <div class="task-actions">
          ${t.status === "waiting_room"
            ? `<button class="mini-btn primary" data-act="restore">Bugüne Geri Al</button>`
            : (t.status !== "done" ? `<button class="mini-btn primary" data-act="focus">Odaklan</button>` : "")}
          ${t.status !== "done" && t.status !== "waiting_room" ? `<button class="mini-btn" data-act="step">3 Adıma Böl</button>` : ""}
          <button class="mini-btn" data-act="edit">Düzenle</button>
          ${t.status !== "waiting_room" ? `<button class="mini-btn" data-act="toggle">${t.status === "done" ? "Geri al" : "Bitti ✓"}</button>` : ""}
          <button class="mini-btn danger" data-act="del">Sil</button>
        </div>
      `;

      card.querySelectorAll(".substep-row").forEach((row) => {
        row.querySelector("input").addEventListener("change", () => toggleSubstep(t, Number(row.dataset.subIdx)));
      });
      card.querySelector('[data-act="focus"]')?.addEventListener("click", () => {
        requestFocusForTask(t, Math.min(t.estimated_minutes, state.profile?.preferred_focus_minutes || 15), true);
      });
      card.querySelector('[data-act="step"]')?.addEventListener("click", async () => {
        const res = await api(`/api/tasks/${t.id}/next-step`, { method: "POST" });
        showToast(res.encouragement || "3 küçük adım eklendi.");
        loadTasks();
      });
      card.querySelector('[data-act="edit"]')?.addEventListener("click", () => openTaskEditModal(t));
      card.querySelector('[data-act="restore"]')?.addEventListener("click", async () => {
        await api(`/api/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify({ status: "inbox" }) });
        showToast("Görev aktif listeye geri alındı.");
        loadTasks();
        loadHome();
      });
      card.querySelector('[data-act="toggle"]')?.addEventListener("click", async () => {
        const nextStatus = t.status === "done" ? "inbox" : "done";
        await api(`/api/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) });
        if (nextStatus === "done") window.MiraPetCompanion?.awardTaskComplete?.(t);
        loadTasks();
        loadHome();
      });
      card.querySelector('[data-act="del"]')?.addEventListener("click", async () => {
        await api(`/api/tasks/${t.id}`, { method: "DELETE" });
        if (state.focusTaskId === t.id) {
          state.focusTaskId = null;
          state.focusTaskObj = null;
          state.focusTaskTitle = "Serbest odak oturumu";
          if (!state.focusRunning) {
            state.focusSessionId = null;
            clearFocusStorage();
          } else {
            saveFocusStorage();
          }
          $("focusTaskLabel").textContent = state.focusTaskTitle;
          updateFocusDisplay();
        }
        showToast("Görev silindi.");
        loadTasks();
        loadHome();
      });
      list.appendChild(card);
    });
  }

  async function runCapture(saveDirect) {
    const text = $("captureInput").value.trim();
    if (!text) return showToast("Önce birkaç kelime yaz veya mikrofonla konuş.");
    try {
      const res = await api("/api/capture", { method: "POST", body: JSON.stringify({ text, save: saveDirect }) });
      if (res.safety_alert) {
        closeSheet("captureSheet");
        openSupportModal("low_mood", false);
        $("supportSituationInput").value = text;
        await requestSupport();
        return;
      }
      if (saveDirect) {
        $("captureInput").value = "";
        $("capturePreviewList").innerHTML = "";
        $("confirmCaptureSaveBtn").classList.add("hidden");
        closeSheet("captureSheet");
        showToast(`${res.saved_tasks.length} görev ve alt adımları eklendi.`);
        loadHome();
        loadTasks();
      } else {
        const wrap = $("capturePreviewList");
        wrap.innerHTML = res.items.map((it) => `
          <div class="list-row">
            <div>
              <div class="list-row-title">${escapeHtml(it.title)}</div>
              <div class="list-row-sub">${it.estimated_minutes} dk · 1. adım: ${escapeHtml(it.next_step)}</div>
            </div>
          </div>
        `).join("");
        $("confirmCaptureSaveBtn").classList.remove("hidden");
      }
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Focus Timer + Switch Guard + Persistent Substeps in Single-Card Mode ---------- */
  function saveFocusStorage() {
    localStorage.setItem(FOCUS_STORAGE_KEY, JSON.stringify({
      focusTaskId: state.focusTaskId,
      focusTaskObj: state.focusTaskObj,
      focusTaskTitle: state.focusTaskTitle,
      focusPlannedMinutes: state.focusPlannedMinutes,
      focusSessionId: state.focusSessionId,
      focusRunning: state.focusRunning,
      focusEndMs: state.focusEndMs,
      focusRemainingSec: state.focusRemainingSec,
      focusElapsedBeforePauseSec: state.focusElapsedBeforePauseSec,
      focusSegmentStartMs: state.focusSegmentStartMs,
      focusDriftCount: state.focusDriftCount,
      driftIntervalMin: state.driftIntervalMin,
      nextDriftMs: state.nextDriftMs,
    }));
  }

  function clearFocusStorage() { localStorage.removeItem(FOCUS_STORAGE_KEY); }

  function restoreFocusFromStorage() {
    try {
      const raw = JSON.parse(localStorage.getItem(FOCUS_STORAGE_KEY) || "null");
      if (!raw || !raw.focusSessionId) return;
      Object.assign(state, raw);
      $("focusTaskLabel").textContent = state.focusTaskTitle;
      if (state.focusRunning && state.focusEndMs) {
        $("focusStartBtn").classList.add("hidden");
        $("focusPauseBtn").classList.remove("hidden");
        $("focusFinishBtn").classList.remove("hidden");
        startTimerLoop();
      } else {
        $("focusStartBtn").textContent = "Devam et";
        $("focusFinishBtn").classList.remove("hidden");
      }
      updateFocusDisplay();
    } catch {}
  }

  function reconcileFocusTaskWithList(allUnfilteredTasks) {
    if (!state.focusTaskId || !Array.isArray(allUnfilteredTasks)) return;
    const found = allUnfilteredTasks.find((x) => x.id === state.focusTaskId);
    if (found) {
      state.focusTaskObj = found;
      state.focusTaskTitle = found.title;
      $("focusTaskLabel").textContent = state.focusTaskTitle;
      saveFocusStorage();
      return;
    }
    state.focusTaskId = null;
    state.focusTaskObj = null;
    state.focusTaskTitle = "Serbest odak oturumu";
    $("focusTaskLabel").textContent = state.focusTaskTitle;
    if (state.focusSessionId) saveFocusStorage();
    else clearFocusStorage();
    updateFocusDisplay();
    if (!$("singleCardOverlay")?.classList.contains("hidden")) {
      renderSingleCardSubsteps();
    }
  }

  function requestFocusForTask(taskObj, minutes, openOverlay = true) {
    // Same active task? Just open Single-Card Mode cleanly!
    if (state.focusSessionId && state.focusTaskId === taskObj.id) {
      state.focusTaskObj = taskObj;
      if (!state.focusRunning) startFocusSession();
      if (openOverlay) openSingleCardFocus();
      return;
    }
    // Different session currently active? Ask the user explicitly instead of silently ignoring!
    if (state.focusSessionId) {
      state.pendingFocusSwitch = { taskObj, minutes, openOverlay };
      $("switchFocusText").textContent = `Şu an "${state.focusTaskTitle}" odak oturumu açık. Mevcut oturumu kaydedip "${taskObj.title}" görevine geçmek ister misin?`;
      openSheet("switchFocusSheet");
      return;
    }
    setFocusTask(taskObj, minutes);
    startFocusSession();
    if (openOverlay) openSingleCardFocus();
  }

  async function confirmFocusSwitch() {
    const pending = state.pendingFocusSwitch;
    state.pendingFocusSwitch = null;
    closeSheet("switchFocusSheet");
    if (!pending) return;

    // Gracefully close previous session as paused
    if (state.focusSessionId) {
      const totalElapsed = state.focusElapsedBeforePauseSec + (state.focusRunning && state.focusSegmentStartMs ? Math.round((Date.now() - state.focusSegmentStartMs) / 1000) : 0);
      pauseFocusSession(true);
      try {
        await api(`/api/focus/${state.focusSessionId}/finish`, {
          method: "PATCH",
          body: JSON.stringify({
            actual_minutes: Math.max(1, Math.round(totalElapsed / 60)),
            outcome: "paused",
            barrier: "",
            drift_count: state.focusDriftCount,
            note: "Yeni göreve geçildi",
          }),
        });
      } catch {}
      state.focusSessionId = null;
      state.focusElapsedBeforePauseSec = 0;
      clearFocusStorage();
    }
    setFocusTask(pending.taskObj, pending.minutes);
    await startFocusSession();
    if (pending.openOverlay) openSingleCardFocus();
  }

  function setFocusTask(taskOrNull, minutes) {
    if (state.focusRunning) return;
    state.focusTaskObj = taskOrNull || null;
    state.focusTaskId = taskOrNull ? taskOrNull.id : null;
    state.focusTaskTitle = taskOrNull ? taskOrNull.title : "Serbest odak oturumu";
    state.focusPlannedMinutes = Math.max(5, Math.min(60, minutes || 15));
    state.focusRemainingSec = state.focusPlannedMinutes * 60;
    state.focusElapsedBeforePauseSec = 0;
    state.focusDriftCount = 0;
    $("focusTaskLabel").textContent = state.focusTaskTitle;
    updateFocusDisplay();
  }

  function updateFocusDisplay() {
    const totalSec = Math.max(1, state.focusPlannedMinutes * 60);
    const rem = Math.max(0, state.focusRemainingSec);
    const formatted = `${pad2(Math.floor(rem / 60))}:${pad2(rem % 60)}`;
    $("focusTimerDisplay").textContent = formatted;
    $("scTimerDisplay").textContent = formatted;
    $("scTaskTitle").textContent = state.focusTaskTitle;
    $("scStartPauseBtn").textContent = state.focusRunning ? "Duraklat" : (state.focusSessionId ? "Devam et" : "Başlat");

    const customBtn = $("customFocusPresetBtn");
    if (customBtn) {
      const stdMins = [5, 15, 25];
      if (!stdMins.includes(state.focusPlannedMinutes)) {
        customBtn.dataset.min = String(state.focusPlannedMinutes);
        customBtn.textContent = `${state.focusPlannedMinutes} dk`;
        customBtn.classList.remove("hidden");
      }
      document.querySelectorAll(".preset-btn").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.min) === Number(state.focusPlannedMinutes));
      });
    }
    const ratio = rem / totalSec;
    const offset = RING_CIRCUMFERENCE * (1 - ratio);
    $("focusRingProgress").style.strokeDasharray = String(RING_CIRCUMFERENCE);
    $("focusRingProgress").style.strokeDashoffset = String(offset);
    $("scRingProgress").style.strokeDasharray = String(RING_CIRCUMFERENCE);
    $("scRingProgress").style.strokeDashoffset = String(offset);
  }

  function tickFocusTimer() {
    if (!state.focusRunning || !state.focusEndMs) return;
    const now = Date.now();
    const remSec = Math.max(0, Math.ceil((state.focusEndMs - now) / 1000));
    state.focusRemainingSec = remSec;
    updateFocusDisplay();

    if (state.driftIntervalMin > 0 && state.nextDriftMs && now >= state.nextDriftMs && remSec > 20) {
      state.nextDriftMs = now + state.driftIntervalMin * 60 * 1000;
      saveFocusStorage();
      sendRealNotification("MİRA Kopma Dürtmesi", "Hâlâ seçtiğin işte misin? Kısa bir yoklama.", {
        chime: "soft",
        tag: "mira-drift",
        actionLabel: "Evet, devam",
      });
      openSheet("driftNudgeSheet");
    }

    if (remSec <= 0) {
      pauseFocusSession(true);
      $("focusBarrierBox").classList.remove("hidden");
      closeSingleCardFocus();
      switchTab("tasks");
      sendRealNotification("Odak Süresi Tamamlandı!", `${state.focusTaskTitle} oturumu bitti. Kısa bir mola verebilirsin.`, {
        chime: "done",
        tag: "mira-focus-done",
      });
    }
  }

  function startTimerLoop() {
    clearInterval(state.focusTicker);
    tickFocusTimer();
    state.focusTicker = setInterval(tickFocusTimer, 500);
  }

  async function startFocusSession() {
    if (state.focusRunning) return;
    if (!state.focusSessionId) {
      try {
        const res = await api("/api/focus", {
          method: "POST",
          body: JSON.stringify({ task_id: state.focusTaskId, planned_minutes: state.focusPlannedMinutes }),
        });
        state.focusSessionId = res.id;
        state.focusDriftCount = 0;
      } catch (err) {
        return showToast(err.message);
      }
    }
    const now = Date.now();
    state.focusRunning = true;
    state.focusSegmentStartMs = now;
    state.focusEndMs = now + state.focusRemainingSec * 1000;
    state.nextDriftMs = state.driftIntervalMin > 0 ? now + state.driftIntervalMin * 60 * 1000 : null;
    saveFocusStorage();

    $("focusStartBtn").classList.add("hidden");
    $("focusPauseBtn").classList.remove("hidden");
    $("focusFinishBtn").classList.remove("hidden");
    $("focusBarrierBox").classList.add("hidden");
    startTimerLoop();
    notifyAndroidFocusState();
  }

  function pauseFocusSession(isDone = false) {
    cancelLeaveNudgeTimer();
    if (state.focusRunning && state.focusSegmentStartMs) {
      state.focusElapsedBeforePauseSec += Math.round((Date.now() - state.focusSegmentStartMs) / 1000);
    }
    state.focusRunning = false;
    state.focusSegmentStartMs = null;
    state.focusEndMs = null;
    clearInterval(state.focusTicker);
    state.focusTicker = null;
    if (!isDone) saveFocusStorage();

    $("focusStartBtn").classList.remove("hidden");
    $("focusStartBtn").textContent = "Devam et";
    $("focusPauseBtn").classList.add("hidden");
    updateFocusDisplay();
    notifyAndroidFocusState();
  }

  async function saveFocusLog() {
    if (!state.focusSessionId) return;
    const totalElapsed = state.focusElapsedBeforePauseSec + (state.focusRunning && state.focusSegmentStartMs ? Math.round((Date.now() - state.focusSegmentStartMs) / 1000) : 0);
    const actualMinutes = Math.max(1, Math.round(totalElapsed / 60));
    try {
      const finishedSid = state.focusSessionId;
      await api(`/api/focus/${finishedSid}/finish`, {
        method: "PATCH",
        body: JSON.stringify({
          actual_minutes: actualMinutes,
          outcome: state.focusOutcome,
          barrier: state.focusBarrier,
          drift_count: state.focusDriftCount,
          note: "",
        }),
      });
      window.MiraPetCompanion?.awardFocusSession?.(finishedSid, actualMinutes);
      state.focusSessionId = null;
      state.focusRunning = false;
      state.focusElapsedBeforePauseSec = 0;
      state.focusDriftCount = 0;
      state.focusRemainingSec = state.focusPlannedMinutes * 60;
      clearFocusStorage();
      stopFocusSound();
      setFocusSound("off");

      $("focusStartBtn").textContent = "Başlat";
      $("focusStartBtn").classList.remove("hidden");
      $("focusPauseBtn").classList.add("hidden");
      $("focusFinishBtn").classList.add("hidden");
      $("focusBarrierBox").classList.add("hidden");
      updateFocusDisplay();
      showToast("Odak oturumu kaydedildi.");
      loadHome();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderSingleCardSubsteps() {
    const box = $("scSubstepsBox");
    // Fixes Home->Focus missing substeps bug by checking focusTaskObj as well as state.tasks!
    const task = state.tasks.find((t) => t.id === state.focusTaskId) || state.focusTaskObj;
    if (!task || !(task.substeps || []).length) {
      box.innerHTML = task && task.next_step
        ? `<div class="sc-substep-item"><span>İlk adım: ${escapeHtml(task.next_step)}</span></div>`
        : "";
      return;
    }
    box.innerHTML = "";
    task.substeps.forEach((s, idx) => {
      const el = document.createElement("label");
      el.className = `sc-substep-item${s.done ? " done" : ""}`;
      el.innerHTML = `<input type="checkbox" ${s.done ? "checked" : ""} /> <span>${escapeHtml(s.text)}</span>`;
      el.querySelector("input").addEventListener("change", () => toggleSubstep(task, idx));
      box.appendChild(el);
    });
  }

  function openSingleCardFocus() {
    updateFocusDisplay();
    renderSingleCardSubsteps();
    $("singleCardOverlay").classList.remove("hidden");
  }

  function closeSingleCardFocus() { $("singleCardOverlay").classList.add("hidden"); }

  function syncDriftChips() {
    document.querySelectorAll("#driftIntervalChips .chip-opt").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.drift) === Number(state.driftIntervalMin));
    });
  }

  /* ---------- Multi-Period Reports (7d -> 2y) ---------- */
  async function loadReports(period) {
    state.reportPeriod = period;
    document.querySelectorAll(".period-pill").forEach((p) => {
      p.classList.toggle("active", p.dataset.period === period);
    });
    try {
      const data = await api(`/api/insights?period=${period}&tz_offset_minutes=${tzOffset()}`);
      $("reportPeriodLabel").textContent = data.period_label;
      $("reportObservation").textContent = data.observation;
      $("statFocusMin").textContent = `${data.focus_minutes} dk`;
      $("statTasksDone").textContent = String(data.tasks_completed);
      $("statSleep").textContent = data.average_sleep_hours != null ? `${data.average_sleep_hours} sa` : "—";

      if (data.average_energy != null || data.average_mood != null) {
        $("statEnergyMood").textContent = `${data.average_energy ?? "—"} / ${data.average_mood ?? "—"}`;
      } else {
        $("statEnergyMood").textContent = "—";
      }

      const fDiff = data.focus_minutes - data.focus_minutes_prev;
      $("statFocusDelta").textContent = data.focus_minutes_prev > 0 ? `${fDiff >= 0 ? "+" : ""}${fDiff} dk önceki döneme göre` : "";
      const tDiff = data.tasks_completed - data.tasks_completed_prev;
      $("statTasksDelta").textContent = data.tasks_completed_prev > 0 ? `${tDiff >= 0 ? "+" : ""}${tDiff} önceki döneme göre` : "";

      // Render self-tuning suggestions in Reports too
      const adaptWrap = $("reportAdaptiveList");
      const sugs = (data.habit_profile?.adaptive_suggestions || []).filter((s) => !state.dismissedAdaptIds.has(s.id));
      adaptWrap.innerHTML = "";
      sugs.forEach((s) => {
        const card = document.createElement("div");
        card.className = "adaptive-card";
        card.innerHTML = `
          <div>
            <div class="adaptive-title">${escapeHtml(s.title)}</div>
            <div class="adaptive-reason">${escapeHtml(s.reason)}</div>
          </div>
          <div class="adaptive-actions">
            <button class="dark-pill-btn sm">${escapeHtml(s.button_label || "Uygula")}</button>
          </div>
        `;
        card.querySelector("button").onclick = () => applyAdaptiveSuggestion(s);
        adaptWrap.appendChild(card);
      });

      const chart = $("reportBarChart");
      const series = data.chart_series || [];
      const useTasks = series.every((b) => b.focus_minutes === 0) && series.some((b) => b.tasks_completed > 0);
      $("chartUnitLabel").textContent = useTasks ? "görev" : "odak dk";
      const maxVal = Math.max(1, ...series.map((x) => (useTasks ? x.tasks_completed : x.focus_minutes)));
      chart.innerHTML = series.map((b) => {
        const val = useTasks ? b.tasks_completed : b.focus_minutes;
        const pct = Math.max(6, Math.round((val / maxVal) * 100));
        return `
          <div class="bar-col">
            <span class="bar-val">${val > 0 ? val : ""}</span>
            <div class="bar-fill" style="height:${val > 0 ? pct : 6}%;opacity:${val > 0 ? 1 : 0.2}"></div>
            <span class="bar-lbl">${escapeHtml(b.label)}</span>
          </div>
        `;
      }).join("");

      const bullets = data.habit_profile?.summary_bullets || [];
      $("reportHabitList").innerHTML = bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join("");

      $("reportExtraMetrics").innerHTML = `
        <span class="mini-metric-chip">Başlatılan: ${data.task_start_count}</span>
        <span class="mini-metric-chip">Ertelenen: ${data.task_postpone_count}</span>
        <span class="mini-metric-chip">Temiz Sayfa: ${data.task_parked_count || 0}</span>
        <span class="mini-metric-chip">Geri dönüş: ${data.focus_drift_count || 0}</span>
        <span class="mini-metric-chip">İlaç kaydı: ${data.meds_taken_count || 0}</span>
        <span class="mini-metric-chip">Su kaydı: ${data.water_logged}</span>
      `;
      $("reportCaution").textContent = data.caution;
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Simplified Profile, Guide, Multi-Time Routines/Meds & Adherence History ---------- */
  async function loadProfileTab() {
    updateNotifStatusUI();
    try {
      const [profile, routines, meds, rules, medSummary] = await Promise.all([
        api("/api/profile"),
        api("/api/routines"),
        api("/api/medications"),
        api("/api/rules"),
        api("/api/medications/summary"),
      ]);
      state.profile = profile;
      state.routines = routines;
      state.medications = meds;
      state.rules = rules;

      $("profileBigAvatar").textContent = (profile.display_name || "M").trim().charAt(0).toUpperCase() || "M";
      $("profileHeroName").textContent = profile.display_name || "Kullanıcı";
      $("profileHeroMeta").textContent = `${profile.preferred_focus_minutes} dk odak · ${STYLE_LABELS[profile.support_style] || "Yumuşak ton"}`;

      $("profName").value = profile.display_name;
      $("profFocusMin").value = profile.preferred_focus_minutes;
      $("profStartHour").value = profile.preferred_start_hour ?? 9;
      $("profAiToggle").checked = Boolean(profile.ai_support_enabled);
      $("profDarkToggle").checked = profile.theme_mode === "dark";
      $("profDwToggle").checked = Boolean(profile.digital_wellbeing_enabled);
      $("profWatchToggle").checked = Boolean(profile.watch_sync_enabled);
      $("aiToggleHint").textContent = profile.gemini_configured
        ? "Gemini anahtarı hazır. Açarsan durumuna ve kılavuzuna göre sıfırdan öneri üretir."
        : "Kişisel YZ modu için .env dosyasına GEMINI_API_KEY ekleyebilirsin; şu an Akıllı Yerel Motor aktif.";

      document.querySelectorAll("#profStyleChips .chip-opt").forEach((b) => {
        b.classList.toggle("active", b.dataset.style === profile.support_style);
      });

      const wrap = $("profMainDiffChips");
      const chosen = new Set(profile.main_difficulties || []);
      wrap.innerHTML = "";
      DIFFICULTIES.forEach((d) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `chip-opt${chosen.has(d.key) ? " active" : ""}`;
        b.textContent = d.label;
        b.onclick = () => b.classList.toggle("active");
        b.dataset.diff = d.key;
        wrap.appendChild(b);
      });

      renderRules(rules);
      renderRoutines(routines);
      renderMeds(meds, medSummary);
      renderMedHistory(medSummary);
      refreshSyncUI();
      refreshCloudSyncUI();
      loadPcPairingInfo();
    } catch (err) {
      showToast(err.message);
    }
  }

  function renderRules(list) {
    const wrap = $("rulesList");
    if (!list.length) {
      wrap.innerHTML = `<div class="panel-card"><p class="mini-muted">Henüz kişisel kural eklemedin. Yukarıdan tek tıkla ekleyebilirsin.</p></div>`;
      return;
    }
    wrap.innerHTML = "";
    list.forEach((r) => {
      const row = document.createElement("div");
      row.className = "list-row";
      row.innerHTML = `
        <div>
          <div class="list-row-title">${escapeHtml(r.text)}</div>
          <div class="list-row-sub">${RULE_TYPE_LABELS[r.rule_type] || r.rule_type} · ${r.enabled ? "Aktif" : "Pasif"}</div>
        </div>
        <div class="btn-row">
          <button class="mini-btn" data-act="toggle">${r.enabled ? "Kapat" : "Aç"}</button>
          <button class="mini-btn danger" data-act="del">Sil</button>
        </div>
      `;
      row.querySelector('[data-act="toggle"]').onclick = async () => {
        await api(`/api/rules/${r.id}`, { method: "PATCH", body: JSON.stringify({ enabled: !r.enabled }) });
        loadProfileTab();
      };
      row.querySelector('[data-act="del"]').onclick = async () => {
        await api(`/api/rules/${r.id}`, { method: "DELETE" });
        loadProfileTab();
      };
      wrap.appendChild(row);
    });
  }

  function renderRoutines(list) {
    const wrap = $("routineList");
    if (!list.length) {
      wrap.innerHTML = `<p class="mini-muted">Henüz rutin eklenmedi.</p>`;
      return;
    }
    wrap.innerHTML = "";
    list.forEach((r) => {
      const row = document.createElement("div");
      row.className = "list-row";
      row.innerHTML = `
        <div>
          <div class="list-row-title">${escapeHtml(r.title)}</div>
          <div class="list-row-sub">🔔 ${escapeHtml((r.times || []).join(", "))} · ${formatDaysShort(r.weekdays)}</div>
        </div>
        <div class="btn-row">
          <button class="mini-btn" data-act="edit">Düzenle</button>
          <button class="mini-btn danger" data-act="del">Sil</button>
        </div>
      `;
      row.querySelector('[data-act="edit"]').onclick = () => openReminderEditor("routine", r);
      row.querySelector('[data-act="del"]').onclick = async () => {
        await api(`/api/routines/${r.id}`, { method: "DELETE" });
        loadProfileTab();
      };
      wrap.appendChild(row);
    });
  }

  function renderMeds(list, summary) {
    const wrap = $("medList");
    if (!list.length) {
      wrap.innerHTML = `<p class="mini-muted">Henüz ilaç hatırlatıcısı eklenmedi.</p>`;
      return;
    }
    const perMed = summary?.per_medication_taken_7d || {};
    wrap.innerHTML = "";
    list.forEach((m) => {
      const takenCount = perMed[m.id] || 0;
      const row = document.createElement("div");
      row.className = "list-row";
      row.innerHTML = `
        <div>
          <div class="list-row-title">${escapeHtml(m.name)}</div>
          <div class="list-row-sub">🔔 ${escapeHtml((m.times || []).join(", "))} · ${formatDaysShort(m.weekdays)}${takenCount ? ` · 7 günde ${takenCount} kez alındı` : ""}</div>
        </div>
        <div class="btn-row">
          <button class="mini-btn primary" data-act="taken">Aldım</button>
          <button class="mini-btn" data-act="edit">Düzenle</button>
          <button class="mini-btn danger" data-act="del">Sil</button>
        </div>
      `;
      row.querySelector('[data-act="taken"]').onclick = async () => {
        await api(`/api/medications/${m.id}/log`, {
          method: "POST",
          body: JSON.stringify({ scheduled_time: (m.times && m.times[0]) || "09:00", action: "taken" }),
        });
        showToast("İlaç alındı olarak kaydedildi.");
        loadProfileTab();
      };
      row.querySelector('[data-act="edit"]').onclick = () => openReminderEditor("med", m);
      row.querySelector('[data-act="del"]').onclick = async () => {
        await api(`/api/medications/${m.id}`, { method: "DELETE" });
        loadProfileTab();
      };
      wrap.appendChild(row);
    });
  }

  function renderMedHistory(summary) {
    const badge = $("medAdherenceBadge");
    const list = $("medHistoryList");
    const taken = summary?.taken_last_7_days || 0;
    badge.textContent = `${taken} kez alındı`;
    const logs = summary?.recent_logs || [];
    if (!logs.length) {
      list.innerHTML = `<p class="mini-muted">Henüz ilaç kullanım kaydı yok.</p>`;
      return;
    }
    const actLabels = { taken: "Alındı ✓", snoozed: "Ertelendi", skipped: "Atlandı" };
    list.innerHTML = logs.slice(0, 6).map((l) => `
      <div class="list-row">
        <div>
          <div class="list-row-title">${escapeHtml(l.medication_name)} · ${escapeHtml(l.scheduled_time)}</div>
          <div class="list-row-sub">${escapeHtml(String(l.logged_at || "").slice(0, 10))}</div>
        </div>
        <span class="soft-badge">${actLabels[l.action] || l.action}</span>
      </div>
    `).join("");
  }

  /* ---------- Multi-Time & Weekdays Reminder Editor ---------- */
  function renderRemEditorTimes() {
    const wrap = $("remTimesChips");
    wrap.innerHTML = "";
    state.remEditorTimes.forEach((tStr, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "time-chip-rm";
      b.innerHTML = `${escapeHtml(tStr)} <span>✕</span>`;
      b.onclick = () => {
        if (state.remEditorTimes.length <= 1) return showToast("En az bir saat kalmalı.");
        state.remEditorTimes.splice(idx, 1);
        renderRemEditorTimes();
      };
      wrap.appendChild(b);
    });
  }

  function renderRemEditorDays() {
    const wrap = $("remWeekdaysChips");
    wrap.innerHTML = "";
    WEEKDAY_NAMES.forEach((lbl, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip-opt sm${state.remEditorDays.includes(idx) ? " active" : ""}`;
      b.textContent = lbl;
      b.onclick = () => {
        if (state.remEditorDays.includes(idx)) {
          if (state.remEditorDays.length <= 1) return showToast("En az bir gün seçili olmalı.");
          state.remEditorDays = state.remEditorDays.filter((d) => d !== idx);
        } else {
          state.remEditorDays = [...state.remEditorDays, idx].sort((a, b) => a - b);
        }
        renderRemEditorDays();
      };
      wrap.appendChild(b);
    });
  }

  function openReminderEditor(kind, existing = null) {
    state.remEditorKind = kind;
    state.remEditorId = existing ? existing.id : null;
    state.remEditorTimes = existing && existing.times?.length ? [...existing.times] : [kind === "med" ? "08:30" : "09:00"];
    state.remEditorDays = existing && existing.weekdays?.length ? [...existing.weekdays] : [0, 1, 2, 3, 4, 5, 6];

    $("remEditHeading").textContent = existing
      ? (kind === "med" ? "İlacı Düzenle" : "Rutini Düzenle")
      : (kind === "med" ? "İlaç Hatırlatıcısı Ekle" : "Rutin Ekle");
    $("remTitleInput").placeholder = kind === "med" ? "İlaç adı" : "Örn. Su iç, Akşam yürüyüşü";
    $("remDetailsInput").placeholder = kind === "med" ? "Hekim talimatı (isteğe bağlı)" : "Kısa not (isteğe bağlı)";
    $("remTitleInput").value = existing ? (kind === "med" ? existing.name : existing.title) : "";
    $("remDetailsInput").value = existing ? (kind === "med" ? existing.prescribed_instructions : existing.details) : "";

    renderRemEditorTimes();
    renderRemEditorDays();
    openSheet("reminderEditSheet");
  }

  async function saveReminderEditor() {
    const title = $("remTitleInput").value.trim();
    const details = $("remDetailsInput").value.trim();
    if (!title) return showToast("İsim/başlık boş olamaz.");
    const isMed = state.remEditorKind === "med";
    const payload = isMed
      ? { name: title, prescribed_instructions: details, times: state.remEditorTimes, weekdays: state.remEditorDays }
      : { title, details, times: state.remEditorTimes, weekdays: state.remEditorDays };

    const base = isMed ? "/api/medications" : "/api/routines";
    const url = state.remEditorId ? `${base}/${state.remEditorId}` : base;
    const method = state.remEditorId ? "PATCH" : "POST";

    try {
      await api(url, { method, body: JSON.stringify(payload) });
      closeSheet("reminderEditSheet");
      notifyAndroidAlarms();
      showToast(state.remEditorId ? "Hatırlatıcı güncellendi." : "Hatırlatıcı eklendi.");
      if ("Notification" in window && Notification.permission === "default") requestNotificationPermission();
      loadProfileTab();
    } catch (err) {
      showToast(err.message);
    }
  }

  /* ---------- Onboarding & Active Diff Modal ---------- */
  function renderOnboarding() {
    $("onbNameInput").value = state.profile?.display_name === "Kullanıcı" ? "" : (state.profile?.display_name || "");
    const wrap = $("onbDiffChips");
    wrap.innerHTML = "";
    DIFFICULTIES.forEach((d) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip-opt${d.key === "starting" ? " active" : ""}`;
      b.dataset.diff = d.key;
      b.textContent = d.label;
      b.onclick = () => b.classList.toggle("active");
      wrap.appendChild(b);
    });
  }

  function openActiveDiffModal() {
    const wrap = $("activeDiffModalChips");
    const active = new Set(state.profile?.active_difficulties || []);
    wrap.innerHTML = "";
    DIFFICULTIES.forEach((d) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `chip-opt${active.has(d.key) ? " active" : ""}`;
      b.dataset.diff = d.key;
      b.textContent = d.label;
      b.onclick = () => b.classList.toggle("active");
      wrap.appendChild(b);
    });
    openSheet("activeDiffSheet");
  }

  /* ---------- Event Bindings ---------- */
  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((b) => {
      b.addEventListener("click", () => switchTab(b.dataset.tab));
    });
    document.querySelectorAll("#profileSegControl .seg-btn").forEach((b) => {
      b.addEventListener("click", () => switchProfileSeg(b.dataset.pseg));
    });

    $("headerAvatarBtn").addEventListener("click", () => switchTab("profile"));
    $("quickAddBtn").addEventListener("click", () => openSheet("captureSheet"));
    $("openCaptureFromTasksBtn").addEventListener("click", () => openSheet("captureSheet"));
    $("voiceCaptureBtn").addEventListener("click", () => toggleVoiceRecording("capture"));
    $("tasksVoiceBtn").addEventListener("click", () => toggleVoiceRecording("capture"));
    $("captureMicBtn").addEventListener("click", () => toggleVoiceRecording("capture"));
    $("supportMicBtn").addEventListener("click", () => toggleVoiceRecording("support"));

    $("openWidgetBtn").addEventListener("click", openMiniWidget);
    $("profileOpenWidgetBtn").addEventListener("click", openMiniWidget);
    $("backToTodayBtn").addEventListener("click", () => { state.selectedDate = null; loadHome(); });

    $("homeLowBatteryBtn").addEventListener("click", async () => {
      const next = !state.profile?.low_battery_mode;
      const updated = await api("/api/profile/low-battery", { method: "PATCH", body: JSON.stringify({ enabled: next }) });
      state.profile = updated;
      applyLowBatteryUI(next);
      showToast(next ? "Düşük Pil Modu açıldı — sadece hafif işler gösteriliyor." : "Normal moda dönüldü.");
      loadHome();
    });

    $("homeCleanSlateBtn").addEventListener("click", runCleanSlate);
    $("nudgeCleanSlateBtn").addEventListener("click", runCleanSlate);
    $("tasksCleanSlateBtn").addEventListener("click", runCleanSlate);
    $("refreshPlanBtn").addEventListener("click", () => { loadHome(); showToast("Plan önerisi yenilendi."); });
    $("openSupportSheetBtn").addEventListener("click", () => openSupportModal("starting", false));
    $("openActiveDiffBtn").addEventListener("click", openActiveDiffModal);
    $("homePetCard")?.addEventListener("click", () => window.MiraPetCompanion?.openInDiscover?.());

    document.querySelectorAll("[data-quick-mode]").forEach((btn) => {
      btn.addEventListener("click", () => openSupportModal(btn.dataset.quickMode, true));
    });
    document.querySelectorAll("[data-close-sheet]").forEach((btn) => {
      btn.addEventListener("click", () => closeSheet(btn.dataset.closeSheet));
    });
    document.querySelectorAll(".sheet-backdrop").forEach((bg) => {
      bg.addEventListener("click", (e) => {
        if (e.target === bg && bg.id !== "onboardingSheet") closeSheet(bg.id);
      });
    });

    // Switch Focus confirmation
    $("confirmSwitchFocusBtn").addEventListener("click", confirmFocusSwitch);
    $("cancelSwitchFocusBtn").addEventListener("click", () => {
      state.pendingFocusSwitch = null;
      closeSheet("switchFocusSheet");
      openSingleCardFocus();
    });

    // Task Edit sheet
    document.querySelectorAll("#teEnergyChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#teEnergyChips .chip-opt").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.editingTaskEnergy = b.dataset.teEnergy;
      });
    });
    $("teAddSubstepBtn").addEventListener("click", () => {
      const txt = $("teNewSubstepInput").value.trim();
      if (!txt) return;
      state.editingTaskSubsteps.push({ text: txt, done: false });
      $("teNewSubstepInput").value = "";
      renderTaskEditSubsteps();
    });
    $("saveTaskEditBtn").addEventListener("click", saveTaskEdit);

    // Multi-time Routine/Med editor
    $("openNewRoutineBtn").addEventListener("click", () => openReminderEditor("routine", null));
    $("openNewMedBtn").addEventListener("click", () => openReminderEditor("med", null));
    $("remAddTimeBtn").addEventListener("click", () => {
      const t = $("remAddTimeInput").value;
      if (!t) return;
      if (!state.remEditorTimes.includes(t)) {
        state.remEditorTimes = [...state.remEditorTimes, t].sort();
        renderRemEditorTimes();
      }
    });
    $("remEveryDayBtn").addEventListener("click", () => { state.remEditorDays = [0, 1, 2, 3, 4, 5, 6]; renderRemEditorDays(); });
    $("remWeekdaysBtn").addEventListener("click", () => { state.remEditorDays = [0, 1, 2, 3, 4]; renderRemEditorDays(); });
    $("saveRemEditBtn").addEventListener("click", saveReminderEditor);

    // Reminder banner
    $("reminderBannerActionBtn").addEventListener("click", async () => {
      if (state.activeReminderAction) { try { await state.activeReminderAction(); } catch {} }
      $("reminderBanner").classList.add("hidden");
    });
    $("reminderBannerCloseBtn").addEventListener("click", () => $("reminderBanner").classList.add("hidden"));

    // Support
    $("toggleMoreModesBtn").addEventListener("click", () => {
      const box = $("supportMoreModeChips");
      const hidden = box.classList.toggle("hidden");
      $("toggleMoreModesBtn").textContent = hidden ? "Diğer durumları göster" : "Daha az göster";
    });
    $("requestSupportBtn").addEventListener("click", requestSupport);
    $("feedbackYesBtn").addEventListener("click", () => sendSupportFeedback(true));
    $("feedbackNoBtn").addEventListener("click", () => sendSupportFeedback(false));
    $("supportSaveAsTaskBtn")?.addEventListener("click", saveSupportBreakdownAsTask);

    // Quick Care + 1-5 Energy & Mood Scores
    $("quickWaterBtn").addEventListener("click", async () => {
      await api("/api/care-checkins", { method: "POST", body: JSON.stringify({ drank_water: true }) });
      window.MiraPetCompanion?.awardCareCheckin?.();
      showToast("Su içildi olarak kaydedildi 💧");
      loadHome();
    });
    $("quickFoodBtn").addEventListener("click", async () => {
      await api("/api/care-checkins", { method: "POST", body: JSON.stringify({ ate_recently: true }) });
      window.MiraPetCompanion?.awardCareCheckin?.();
      showToast("Yemek kaydedildi 🍽️");
      loadHome();
    });
    $("quickCareModalBtn").addEventListener("click", () => {
      state.careEnergyScore = null;
      state.careMoodScore = null;
      $("careSleepInput").value = "";
      $("careFoodToggle").dataset.tri = "null";
      $("careFoodToggle").textContent = "Yemek: Belirtilmedi";
      $("careFoodToggle").classList.remove("active");
      $("careWaterToggle").dataset.tri = "null";
      $("careWaterToggle").textContent = "Su: Belirtilmedi";
      $("careWaterToggle").classList.remove("active");
      document.querySelectorAll("#careMoodChips .chip-opt").forEach((x) => x.classList.toggle("active", x.dataset.mood === "steady"));
      document.querySelectorAll("#careEnergyScoreRow .score-dot, #careMoodScoreRow .score-dot").forEach((x) => x.classList.remove("active"));
      openSheet("careSheet");
    });

    document.querySelectorAll("#careEnergyScoreRow .score-dot").forEach((b) => {
      b.addEventListener("click", () => {
        const v = Number(b.dataset.es);
        state.careEnergyScore = state.careEnergyScore === v ? null : v;
        document.querySelectorAll("#careEnergyScoreRow .score-dot").forEach((x) => {
          x.classList.toggle("active", Number(x.dataset.es) === state.careEnergyScore);
        });
      });
    });
    document.querySelectorAll("#careMoodScoreRow .score-dot").forEach((b) => {
      b.addEventListener("click", () => {
        const v = Number(b.dataset.ms);
        state.careMoodScore = state.careMoodScore === v ? null : v;
        document.querySelectorAll("#careMoodScoreRow .score-dot").forEach((x) => {
          x.classList.toggle("active", Number(x.dataset.ms) === state.careMoodScore);
        });
      });
    });

    const cycleTri = (btn, label) => {
      const cur = btn.dataset.tri;
      const next = cur === "null" ? "true" : cur === "true" ? "false" : "null";
      btn.dataset.tri = next;
      btn.textContent = `${label}: ${next === "true" ? "Evet" : next === "false" ? "Hayır" : "Belirtilmedi"}`;
      btn.classList.toggle("active", next !== "null");
    };
    $("careFoodToggle").addEventListener("click", () => cycleTri($("careFoodToggle"), "Yemek"));
    $("careWaterToggle").addEventListener("click", () => cycleTri($("careWaterToggle"), "Su"));
    document.querySelectorAll("#careMoodChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#careMoodChips .chip-opt").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
      });
    });
    $("saveCareBtn").addEventListener("click", async () => {
      const parseTri = (val) => (val === "true" ? true : val === "false" ? false : null);
      const mood = document.querySelector("#careMoodChips .chip-opt.active")?.dataset.mood || "steady";
      const sleepRaw = $("careSleepInput").value.trim();
      await api("/api/care-checkins", {
        method: "POST",
        body: JSON.stringify({
          mood_state: mood,
          ate_recently: parseTri($("careFoodToggle").dataset.tri),
          drank_water: parseTri($("careWaterToggle").dataset.tri),
          sleep_hours: sleepRaw !== "" ? Number(sleepRaw) : null,
          energy_score: state.careEnergyScore,
          mood_score: state.careMoodScore,
        }),
      });
      closeSheet("careSheet");
      showToast("Öz bakım kaydın alındı.");
      loadHome();
    });

    // Active difficulties modal
    $("saveActiveDiffModalBtn").addEventListener("click", async () => {
      const selected = [...document.querySelectorAll("#activeDiffModalChips .chip-opt.active")].map((b) => b.dataset.diff);
      await api("/api/profile/active-difficulties", {
        method: "PATCH",
        body: JSON.stringify({ active_difficulties: selected }),
      });
      closeSheet("activeDiffSheet");
      showToast("Anlık modun güncellendi.");
      loadHome();
    });

    // Capture
    $("capturePreviewBtn").addEventListener("click", () => runCapture(false));
    $("captureDirectSaveBtn").addEventListener("click", () => runCapture(true));
    $("confirmCaptureSaveBtn").addEventListener("click", () => runCapture(true));

    // Focus timer
    document.querySelectorAll(".preset-btn").forEach((b) => {
      b.addEventListener("click", () => {
        if (state.focusRunning) return;
        document.querySelectorAll(".preset-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        setFocusTask(state.focusTaskObj, Number(b.dataset.min));
      });
    });
    $("focusStartBtn").addEventListener("click", startFocusSession);
    $("focusPauseBtn").addEventListener("click", () => pauseFocusSession(false));
    $("focusFinishBtn").addEventListener("click", () => {
      pauseFocusSession(false);
      $("focusBarrierBox").classList.remove("hidden");
    });

    $("openSingleCardBtn").addEventListener("click", openSingleCardFocus);
    $("closeSingleCardBtn").addEventListener("click", closeSingleCardFocus);
    $("scStartPauseBtn").addEventListener("click", () => {
      if (state.focusRunning) pauseFocusSession(false);
      else startFocusSession();
    });
    $("scFinishBtn").addEventListener("click", () => {
      pauseFocusSession(false);
      closeSingleCardFocus();
      switchTab("tasks");
      $("focusBarrierBox").classList.remove("hidden");
    });

    document.querySelectorAll("[data-sound]").forEach((b) => b.addEventListener("click", () => setFocusSound(b.dataset.sound)));
    document.querySelectorAll("[data-sc-sound]").forEach((b) => b.addEventListener("click", () => setFocusSound(b.dataset.scSound)));
    document.querySelectorAll("#driftIntervalChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        state.driftIntervalMin = Number(b.dataset.drift);
        syncDriftChips();
        if (state.focusRunning) {
          state.nextDriftMs = state.driftIntervalMin > 0 ? Date.now() + state.driftIntervalMin * 60 * 1000 : null;
          saveFocusStorage();
        }
      });
    });

    $("driftStayBtn").addEventListener("click", () => { closeSheet("driftNudgeSheet"); showToast("Harika, akıştasın."); });
    $("driftRefocusBtn").addEventListener("click", () => {
      state.focusDriftCount += 1;
      saveFocusStorage();
      closeSheet("driftNudgeSheet");
      showToast("Fark etmek zaten başarmanın yarısı — devam!");
    });
    $("driftBreakBtn").addEventListener("click", () => {
      pauseFocusSession(false);
      closeSheet("driftNudgeSheet");
      showToast("Sayaç duraklatıldı; su içip dönebilirsin.");
    });

    document.querySelectorAll("#focusOutcomeChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#focusOutcomeChips .chip-opt").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.focusOutcome = b.dataset.outcome;
      });
    });
    document.querySelectorAll("#focusBarrierChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#focusBarrierChips .chip-opt").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.focusBarrier = b.dataset.barrier;
      });
    });
    $("saveFocusLogBtn").addEventListener("click", saveFocusLog);

    document.querySelectorAll(".filter-pill").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll(".filter-pill").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.taskFilter = b.dataset.taskFilter;
        loadTasks();
      });
    });

    document.querySelectorAll(".period-pill").forEach((b) => {
      b.addEventListener("click", () => loadReports(b.dataset.period));
    });

    // Notifications
    $("enableNotifBtn").addEventListener("click", requestNotificationPermission);
    $("testNotifBtn").addEventListener("click", async () => {
      if ("Notification" in window && Notification.permission !== "granted") {
        const ok = await requestNotificationPermission();
        if (!ok) return;
      }
      sendRealNotification("MİRA Test Bildirimi", "Rutin ve ilaç saatlerin geldiğinde bu şekilde haber vereceğim.", {
        chime: "alert",
        tag: "mira-test",
      });
    });

    // Rules
    document.querySelectorAll("#rulePresetChips .chip-opt").forEach((b) => {
      b.addEventListener("click", async () => {
        await api("/api/rules", {
          method: "POST",
          body: JSON.stringify({ rule_type: b.dataset.ruleType, text: b.dataset.ruleText }),
        });
        showToast("Kural kılavuzuna eklendi.");
        loadProfileTab();
      });
    });
    $("toggleCustomRuleBtn").addEventListener("click", () => {
      $("customRuleFormBox").classList.toggle("hidden");
    });
    $("openNewTaskModalBtn").addEventListener("click", () => openTaskEditModal(null));
    $("captureOpenDetailBtn").addEventListener("click", () => {
      const pre = $("captureInput").value.trim();
      closeSheet("captureSheet");
      openTaskEditModal(null, pre);
    });
    $("shutdownServerBtn").addEventListener("click", async () => {
      if (!confirm("MİRA sunucusu kapatılacak. Tekrar açmak için Masaüstündeki MIRA simgesine tıklayabilirsin. Kapatılsın mı?")) return;
      try {
        await api("/api/system/shutdown", { method: "POST" });
        showToast("MİRA kapatıldı. Bu sekmeyi kapatabilirsin.");
      } catch {
        showToast("Sunucu kapatıldı.");
      }
    });
    $("addRuleBtn").addEventListener("click", async () => {
      const txt = $("ruleTextInput").value.trim();
      if (!txt) return showToast("Bir kural cümlesi yaz.");
      await api("/api/rules", {
        method: "POST",
        body: JSON.stringify({ rule_type: $("ruleTypeSelect").value, text: txt }),
      });
      $("ruleTextInput").value = "";
      $("customRuleFormBox").classList.add("hidden");
      showToast("Kural kaydedildi.");
      loadProfileTab();
    });

    // Profile save
    document.querySelectorAll("#profStyleChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll("#profStyleChips .chip-opt").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
      });
    });
    $("saveProfileBtn").addEventListener("click", async () => {
      const mainDiffs = [...document.querySelectorAll("#profMainDiffChips .chip-opt.active")].map((b) => b.dataset.diff);
      const style = document.querySelector("#profStyleChips .chip-opt.active")?.dataset.style || "gentle";
      try {
        await api("/api/profile", {
          method: "PUT",
          body: JSON.stringify({
            display_name: $("profName").value.trim() || "Kullanıcı",
            main_difficulties: mainDiffs,
            active_difficulties: state.profile?.active_difficulties || [],
        tz_offset_minutes: tzOffset(),
            support_style: style,
            preferred_focus_minutes: Number($("profFocusMin").value) || 15,
            preferred_start_hour: Number($("profStartHour").value ?? 9),
            reminder_enabled: state.profile?.reminder_enabled ?? false,
            ai_support_enabled: $("profAiToggle").checked,
            low_battery_mode: Boolean(state.profile?.low_battery_mode),
            drift_nudge_minutes: state.driftIntervalMin,
            focus_leave_nudge_sec: state.leaveNudgeSec,
            theme_mode: state.themeMode,
            digital_wellbeing_enabled: $("profDwToggle").checked,
            watch_sync_enabled: $("profWatchToggle").checked,
            onboarding_completed: true,
          }),
        });
        showToast("Ayarlar kaydedildi.");
        loadProfileTab();
        loadHome();
      } catch (err) {
        showToast(err.message);
      }
    });

    // Desktop Shortcut Creator
    $("createShortcutBtn").addEventListener("click", async () => {
      try {
        const res = await api("/api/system/create-shortcut", { method: "POST" });
        showToast(res.message);
      } catch (err) {
        showToast(err.message);
      }
    });

    // Backup Export & Restore (Import)
    $("exportDataBtn").addEventListener("click", async () => {
      const data = await api("/api/data/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mira_yedek_${localIsoDate()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Yedek indirildi.");
    });

    $("importDataBtn").addEventListener("click", () => $("importFileInput").click());
    $("importFileInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if (!confirm("Seçtiğin yedek yüklenecek ve mevcut yerel verilerin yerine geçecek. Devam edilsin mi?")) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const res = await api("/api/data/import", { method: "POST", body: JSON.stringify(parsed) });
        clearFocusStorage();
        showToast(res.message || "Yedek geri yüklendi.");
        loadProfileTab();
        loadHome();
      } catch (err) {
        showToast(err.message || "Yedek dosyası okunamadı.");
      }
    });

    $("profAiToggle").addEventListener("change", () => $("saveProfileBtn").click());
    $("resetDataBtn").addEventListener("click", async () => {
      if (!confirm("Tüm yerel MİRA verilerin silinecek. Emin misin?")) return;
      await api("/api/data", { method: "DELETE" });
      clearFocusStorage();
      localStorage.removeItem("mira_pet_companion_v28");
      window.MiraPetCompanion?.updateHomeBanner?.();
      showToast("Veriler silindi.");
      loadHome();
    });

    // Onboarding
    $("finishOnboardingBtn").addEventListener("click", async () => {
      const name = $("onbNameInput").value.trim() || "Kullanıcı";
      const diffs = [...document.querySelectorAll("#onbDiffChips .chip-opt.active")].map((b) => b.dataset.diff);
      await api("/api/profile", {
        method: "PUT",
        body: JSON.stringify({
          display_name: name,
          main_difficulties: diffs.length ? diffs : ["starting"],
          active_difficulties: diffs.slice(0, 2),
          support_style: "gentle",
          preferred_focus_minutes: 15,
          onboarding_completed: true,
        }),
      });
      closeSheet("onboardingSheet");
      showToast("Hazırsın!");
      loadHome();
    });


    // Permission-First Connect Card Buttons & Offline Mode Toggle
    $("dwConnectActionBtn")?.addEventListener("click", () => {
      const br = nativeBridge();
      if (!br) return showToast("Otomatik çekim için Android veya iPhone MİRA uygulamasını kurup izin vermen yeterli.");
      try { br.requestUsagePermission(); } catch {}
    });
    $("iosScreenTimePickBtn")?.addEventListener("click", () => {
      try { nativeBridge()?.openScreenTimePicker(); } catch {}
    });
    $("watchConnectActionBtn")?.addEventListener("click", () => {
      const br = nativeBridge();
      if (!br) return showToast("Samsung Health (Health Connect) veya Apple Sağlık otomatik çekimi telefon uygulamasında çalışır.");
      try { (br.requestHealthPermission || br.requestHealthConnectPermission).call(br); } catch {}
    });
    $("toggleOfflineModeBtn")?.addEventListener("click", () => {
      if (isBundledLocalOrigin()) {
        try { nativeBridge()?.openServerUrlDialog(); } catch {}
        return;
      }
      const cur = localStorage.getItem(STORAGE_MODE_KEY) || "auto";
      const next = cur === "offline" ? "auto" : "offline";
      localStorage.setItem(STORAGE_MODE_KEY, next);
      showToast(next === "offline" ? "Yerel (internetsiz) moda geçildi." : "Sunucu moduna geçildi.");
      loadHome();
      loadProfileTab();
    });

    // Native Android/iOS Bridge Buttons
    $("nativeSyncUsageBtn")?.addEventListener("click", () => {
      const br = androidBridge();
      if (!br) return;
      showToast("Telefon ekran süresi çekiliyor...");
      try { br.syncDigitalWellbeingNow(); } catch {}
    });
    $("nativeSyncWatchBtn")?.addEventListener("click", () => {
      const br = androidBridge();
      if (!br) return;
      showToast("Health Connect saat verileri çekiliyor...");
      try { (br.syncHealthNow || br.syncHealthConnectNow).call(br); } catch {}
    });
    $("andPermUsageBtn")?.addEventListener("click", () => { try { androidBridge()?.requestUsagePermission(); } catch {} });
    $("andPermHealthBtn")?.addEventListener("click", () => { try { const b = nativeBridge(); (b?.requestHealthPermission || b?.requestHealthConnectPermission)?.call(b); } catch {} });
    $("andPermOverlayBtn")?.addEventListener("click", () => { try { androidBridge()?.requestOverlayPermission(); } catch {} });
    $("andPermNotifBtn")?.addEventListener("click", () => { try { androidBridge()?.requestNotificationPermission(); } catch {} });
    $("andServerUrlBtn")?.addEventListener("click", () => { try { androidBridge()?.openServerUrlDialog(); } catch {} });

    // Theme toggle button & Advanced drawer toggles
    $("themeToggleBtn").addEventListener("click", () => {
      applyTheme(state.themeMode === "dark" ? "light" : "dark", true);
    });
    $("profDarkToggle").addEventListener("change", () => {
      applyTheme($("profDarkToggle").checked ? "dark" : "light", true);
    });
    const saveIntegrations = async () => {
      try {
        await api("/api/profile/integrations", {
          method: "PATCH",
          body: JSON.stringify({
            digital_wellbeing_enabled: $("profDwToggle").checked,
            watch_sync_enabled: $("profWatchToggle").checked,
            focus_leave_nudge_sec: state.leaveNudgeSec,
          }),
        });
        showToast("Entegrasyon tercihleri güncellendi.");
      } catch (err) { showToast(err.message); }
    };
    $("profDwToggle").addEventListener("change", saveIntegrations);
    $("profWatchToggle").addEventListener("change", saveIntegrations);

    // Focus-Leave Friendly Nudge chips
    document.querySelectorAll("#leaveNudgeChips .chip-opt").forEach((b) => {
      b.addEventListener("click", () => {
        state.leaveNudgeSec = Number(b.dataset.leave);
        syncLeaveChips();
        api("/api/profile/integrations", {
          method: "PATCH",
          body: JSON.stringify({ focus_leave_nudge_sec: state.leaveNudgeSec }),
        }).catch(() => {});
        if (state.leaveNudgeSec > 0 && "Notification" in window && Notification.permission === "default") {
          requestNotificationPermission();
        }
        showToast(state.leaveNudgeSec > 0 ? `Başka yere dalınca ${state.leaveNudgeSec} sn sonra nazikçe dürteceğim.` : "Sekme dışına çıkma dürtmesi kapatıldı.");
      });
    });

    // Reports 3-tab sub-navigation
    document.querySelectorAll("#reportSegControl .seg-btn").forEach((b) => {
      b.addEventListener("click", () => switchReportSeg(b.dataset.rseg));
    });

    // Digital Wellbeing modals & presets
    $("openAddUsageBtn").addEventListener("click", () => {
      $("auNameInput").value = "";
      $("auMinInput").value = "25";
      $("auLateInput").value = "0";
      openSheet("appUsageSheet");
    });
    $("saveAppUsageBtn").addEventListener("click", async () => {
      const appName = $("auNameInput").value.trim();
      if (!appName) return showToast("Uygulama adını yaz.");
      try {
        await api("/api/digital-wellbeing/usage", {
          method: "POST",
          body: JSON.stringify({
            app_name: appName,
            minutes: Number($("auMinInput").value) || 0,
            late_night_minutes: Number($("auLateInput").value) || 0,
            category: $("auCatSelect").value,
            tz_offset_minutes: tzOffset(),
          }),
        });
        closeSheet("appUsageSheet");
        showToast(`${appName} süresi kaydedildi.`);
        loadDigitalWellbeing();
      } catch (err) { showToast(err.message); }
    });

    $("openAddLimitBtn").addEventListener("click", () => {
      $("alNameInput").value = "";
      $("alMinInput").value = "30";
      openSheet("appLimitSheet");
    });
    $("saveAppLimitBtn").addEventListener("click", async () => {
      const appName = $("alNameInput").value.trim();
      if (!appName) return showToast("Uygulama adını yaz.");
      try {
        await api("/api/digital-wellbeing/limits", {
          method: "POST",
          body: JSON.stringify({ app_name: appName, daily_limit_minutes: Number($("alMinInput").value) || 30 }),
        });
        closeSheet("appLimitSheet");
        try { androidBridge()?.syncLimitsNow(); } catch {}
        showToast(`${appName} için günlük sınır kaydedildi.`);
        loadDigitalWellbeing();
      } catch (err) { showToast(err.message); }
    });

    document.querySelectorAll("#limitPresetChips .chip-opt").forEach((b) => {
      b.addEventListener("click", async () => {
        await api("/api/digital-wellbeing/limits", {
          method: "POST",
          body: JSON.stringify({ app_name: b.dataset.limApp, daily_limit_minutes: Number(b.dataset.limMin) }),
        });
        try { nativeBridge()?.syncLimitsNow?.(); } catch {}
        showToast(`${b.dataset.limApp} (${b.dataset.limMin} dk) sınırı eklendi.`);
        loadDigitalWellbeing();
      });
    });

    $("importUsageJsonBtn").addEventListener("click", () => $("usageJsonFileInput").click());
    $("usageJsonFileInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const entries = Array.isArray(parsed) ? parsed : (parsed.entries || parsed.apps || []);
        const res = await api("/api/digital-wellbeing/sync", {
          method: "POST",
          body: JSON.stringify({ entries, source: "import", tz_offset_minutes: tzOffset() }),
        });
        showToast(`${res.synced} uygulama kaydı aktarıldı.`);
        loadDigitalWellbeing();
      } catch (err) { showToast(err.message || "JSON okunamadı."); }
    });

    // Smartwatch / Health Metrics modals & JSON import
    $("openAddWatchBtn").addEventListener("click", () => {
      ["wmSleepHours", "wmSleepScore", "wmSteps", "wmHr", "wmStress", "wmHrv"].forEach((id) => { $(id).value = ""; });
      openSheet("watchMetricSheet");
    });
    $("saveWatchMetricBtn").addEventListener("click", async () => {
      const numOrNull = (id) => {
        const v = $(id).value.trim();
        return v === "" ? null : Number(v);
      };
      try {
        await api("/api/health-metrics", {
          method: "POST",
          body: JSON.stringify({
            sleep_hours: numOrNull("wmSleepHours"),
            sleep_score: numOrNull("wmSleepScore"),
            steps: numOrNull("wmSteps"),
            resting_hr: numOrNull("wmHr"),
            stress_score: numOrNull("wmStress"),
            hrv_ms: numOrNull("wmHrv"),
            tz_offset_minutes: tzOffset(),
          }),
        });
        closeSheet("watchMetricSheet");
        showToast("Saat verileri kaydedildi ve DEHB önerileri güncellendi.");
        loadWatchMetrics();
        loadHome();
      } catch (err) { showToast(err.message); }
    });

    $("importWatchJsonBtn").addEventListener("click", () => $("watchJsonFileInput").click());
    $("watchJsonFileInput").addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      e.target.value = "";
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const entries = Array.isArray(parsed) ? parsed : (parsed.entries || parsed.days || []);
        const res = await api("/api/health-metrics/sync", {
          method: "POST",
          body: JSON.stringify({ entries, source: "import", tz_offset_minutes: tzOffset() }),
        });
        showToast(`${res.synced} günlük saat verisi aktarıldı.`);
        loadWatchMetrics();
        loadHome();
      } catch (err) { showToast(err.message || "JSON okunamadı."); }
    });



    // v2.0 4-Platform Supabase Cloud Sync Controls
    $("cloudSaveCfgBtn")?.addEventListener("click", async () => {
      const url = $("cloudUrlInput")?.value.trim() || "";
      const key = $("cloudAnonKeyInput")?.value.trim() || "";
      try {
        await window.MiraCloudSync?.saveConfig(url, key);
        if ($("cloudManualCfgDetails")) $("cloudManualCfgDetails").open = false;
        showToast("Supabase bulut bağlantısı kaydedildi ✓");
        refreshCloudSyncUI();
      } catch (err) { showToast(err.message); }
    });
    const show2FALoginStep = (email, msg) => {
      state.pending2faEmail = String(email || "").trim();
      $("cloudAuthFormBox")?.classList.add("hidden");
      $("cloud2faLoginBox")?.classList.remove("hidden");
      if ($("cloud2faLoginHint")) {
        $("cloud2faLoginHint").textContent = `${state.pending2faEmail} adresine (Gmail) gönderilen 6 haneli doğrulama kodunu gir.`;
      }
      if ($("cloud2faCodeInput")) { $("cloud2faCodeInput").value = ""; $("cloud2faCodeInput").focus(); }
      refreshCloudSyncUI();
      if (msg) showToast(msg);
    };

    const handleOAuthFlowResult = async (res) => {
      if (!res) return;
      if (res.requires_2fa) {
        openCloudSettings();
        show2FALoginStep(res.pending_email, res.message);
        return;
      }
      if (res.logged_in) {
        showToast(res.message || "Google ile giriş yapıldı ✓");
        refreshCloudSyncUI();
        await window.MiraCloudSync?.syncNow(true).catch(() => {});
        if ($("tab-community")?.classList.contains("active")) window.MiraCommunity?.refresh?.();
      }
    };

    window.onMiraOAuthCallback = async (rawPayload) => {
      try {
        const parsed = typeof rawPayload === "string" ? JSON.parse(rawPayload) : rawPayload;
        const res = await window.MiraCloudSync?.handleOAuthPayload?.(parsed);
        await handleOAuthFlowResult(res);
      } catch (err) {
        showToast(err.message || "Google girişi tamamlanamadı.");
      }
    };
    window._miraHandleOAuthFlowResult = handleOAuthFlowResult;

    const bindOAuthBtn = (btnId, provider, label) => {
      $(btnId)?.addEventListener("click", async () => {
        const btn = $(btnId);
        if (btn) btn.disabled = true;
        try {
          await window.MiraCloudSync?.signInWithProvider(provider);
        } catch (err) {
          showToast(err.message || `${label} girişi başlatılamadı.`);
          if (btn) btn.disabled = false;
        }
      });
    };
    bindOAuthBtn("cloudGoogleBtn", "google", "Google");
    bindOAuthBtn("cloudTwitterBtn", "twitter", "X (Twitter)");
    bindOAuthBtn("cloudMetaBtn", "facebook", "Meta (Facebook)");

    document.querySelectorAll("#cloudMethodSeg [data-auth-method]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.authMethod;
        document.querySelectorAll("#cloudMethodSeg [data-auth-method]").forEach((b) => b.classList.toggle("active", b === btn));
        $("cloudEmailPanel")?.classList.toggle("hidden", m !== "email");
        $("cloudPhonePanel")?.classList.toggle("hidden", m !== "phone");
      });
    });

    $("cloudPhoneSendBtn")?.addEventListener("click", async () => {
      const phone = $("cloudPhoneInput")?.value.trim() || "";
      const btn = $("cloudPhoneSendBtn");
      btn.disabled = true; btn.textContent = "Gönderiliyor...";
      try {
        const res = await window.MiraCloudSync?.sendPhoneOtp(phone);
        $("cloudPhoneVerifyRow")?.classList.remove("hidden");
        if ($("cloudPhoneCodeInput")) { $("cloudPhoneCodeInput").value = ""; $("cloudPhoneCodeInput").focus(); }
        showToast(res?.message || "6 haneli SMS kodu gönderildi.");
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "SMS Kodu Gönder"; }
    });

    $("cloudPhoneVerifyBtn")?.addEventListener("click", async () => {
      const phone = $("cloudPhoneInput")?.value.trim() || "";
      const code = $("cloudPhoneCodeInput")?.value.trim() || "";
      const privateUsername = $("cloudSignupPrivUser")?.value.trim() || "";
      const publicDisplayName = $("cloudSignupPubName")?.value.trim() || "";
      const btn = $("cloudPhoneVerifyBtn");
      btn.disabled = true; btn.textContent = "Kontrol...";
      try {
        const res = await window.MiraCloudSync?.verifyPhoneOtp(phone, code, { privateUsername, publicDisplayName });
        $("cloudPhoneVerifyRow")?.classList.add("hidden");
        showToast(res?.message || "Telefon numarasıyla giriş yapıldı ✓");
        await window.MiraCloudSync?.syncNow(true).catch(() => {});
        refreshCloudSyncUI();
        if ($("tab-community")?.classList.contains("active")) window.MiraCommunity?.refresh?.();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Doğrula & Gir"; }
    });

    $("cloudSaveIdentityBtn")?.addEventListener("click", async () => {
      const priv = $("cloudLoggedPrivUser")?.value.trim() || "";
      const pub = $("cloudLoggedPubName")?.value.trim() || "";
      if (!priv && !pub) return showToast("Kaydetmek için en az bir alanı doldur.");
      const btn = $("cloudSaveIdentityBtn");
      btn.disabled = true; btn.textContent = "Kaydediliyor...";
      try {
        const res = await window.MiraCloudSync?.updateAccountIdentity(priv, pub);
        showToast(res?.message || "Kimlik bilgilerin kaydedildi ✓");
        refreshCloudSyncUI();
        if ($("tab-community")?.classList.contains("active")) window.MiraCommunity?.refresh?.();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Kimlik Bilgilerini Kaydet"; }
    });

    $("cloudLoginBtn")?.addEventListener("click", async () => {
      const email = $("cloudEmailInput")?.value.trim() || "";
      const pass = $("cloudPassInput")?.value || "";
      const btn = $("cloudLoginBtn");
      btn.disabled = true; btn.textContent = "Giriş yapılıyor...";
      try {
        const res = await window.MiraCloudSync?.signIn(email, pass);
        if ($("cloudPassInput")) $("cloudPassInput").value = "";
        if (res?.requires_2fa) {
          show2FALoginStep(res.pending_email || email, res.message);
          return;
        }
        showToast(res?.message || "Giriş yapıldı ✓");
        await window.MiraCloudSync?.syncNow(false);
        refreshCloudSyncUI();
        if ($("tab-community")?.classList.contains("active")) window.MiraCommunity?.refresh?.();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Giriş Yap"; }
    });

    $("cloud2faVerifyBtn")?.addEventListener("click", async () => {
      const code = $("cloud2faCodeInput")?.value.trim() || "";
      const btn = $("cloud2faVerifyBtn");
      btn.disabled = true; btn.textContent = "Kontrol...";
      try {
        const res = await window.MiraCloudSync?.verifyEmail2FALogin(state.pending2faEmail, code);
        state.pending2faEmail = "";
        $("cloud2faLoginBox")?.classList.add("hidden");
        showToast(res?.message || "2FA doğrulandı ✓");
        await window.MiraCloudSync?.syncNow(false).catch(() => {});
        refreshCloudSyncUI();
        if ($("tab-community")?.classList.contains("active")) window.MiraCommunity?.refresh?.();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Doğrula"; }
    });
    $("cloud2faResendBtn")?.addEventListener("click", async () => {
      if (!state.pending2faEmail) return;
      try {
        const res = await window.MiraCloudSync?.resendEmail2FA(state.pending2faEmail);
        showToast(res?.message || "Yeni 6 haneli kod gönderildi.");
      } catch (err) { showToast(err.message); }
    });
    $("cloud2faCancelBtn")?.addEventListener("click", () => {
      state.pending2faEmail = "";
      $("cloud2faLoginBox")?.classList.add("hidden");
      $("cloudAuthFormBox")?.classList.remove("hidden");
      refreshCloudSyncUI();
    });

    $("cloud2faEnableStartBtn")?.addEventListener("click", async () => {
      const btn = $("cloud2faEnableStartBtn");
      btn.disabled = true; btn.textContent = "Kod gönderiliyor...";
      try {
        const res = await window.MiraCloudSync?.startEnableEmail2FA();
        $("cloud2faEnrollVerifyBox")?.classList.remove("hidden");
        if ($("cloud2faEnrollCodeInput")) { $("cloud2faEnrollCodeInput").value = ""; $("cloud2faEnrollCodeInput").focus(); }
        showToast(res?.message || "E-postana (Gmail) 6 haneli onay kodu gönderildi.");
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "🛡️ 2FA'yı Aç (Gmail Kodu)"; }
    });
    $("cloud2faEnrollConfirmBtn")?.addEventListener("click", async () => {
      const code = $("cloud2faEnrollCodeInput")?.value.trim() || "";
      const btn = $("cloud2faEnrollConfirmBtn");
      btn.disabled = true; btn.textContent = "Açılıyor...";
      try {
        const res = await window.MiraCloudSync?.confirmEnableEmail2FA(code);
        $("cloud2faEnrollVerifyBox")?.classList.add("hidden");
        showToast(res?.message || "2 Adımlı Doğrulama açıldı ✓");
        refreshCloudSyncUI();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Onayla & Aç"; }
    });
    $("cloud2faEnrollCancelBtn")?.addEventListener("click", () => {
      $("cloud2faEnrollVerifyBox")?.classList.add("hidden");
    });
    $("cloud2faDisableBtn")?.addEventListener("click", async () => {
      if (!confirm("E-posta (Gmail) ile 2 Adımlı Doğrulama kapatılsın mı?")) return;
      try {
        const res = await window.MiraCloudSync?.disableEmail2FA();
        showToast(res?.message || "2 Adımlı Doğrulama kapatıldı.");
        refreshCloudSyncUI();
      } catch (err) { showToast(err.message); }
    });
    $("cloudSignupBtn")?.addEventListener("click", async () => {
      const email = $("cloudEmailInput")?.value.trim() || "";
      const pass = $("cloudPassInput")?.value || "";
      const privateUsername = $("cloudSignupPrivUser")?.value.trim() || "";
      const publicDisplayName = $("cloudSignupPubName")?.value.trim() || "";
      const btn = $("cloudSignupBtn");
      btn.disabled = true; btn.textContent = "Kaydediliyor...";
      try {
        const res = await window.MiraCloudSync?.signUp(email, pass, { privateUsername, publicDisplayName });
        if ($("cloudPassInput")) $("cloudPassInput").value = "";
        showToast(res?.message || "Kayıt tamamlandı.");
        if (res?.logged_in) await window.MiraCloudSync?.syncNow(false);
        refreshCloudSyncUI();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "Kayıt Ol"; }
    });
    $("cloudSyncNowBtn")?.addEventListener("click", async () => {
      const btn = $("cloudSyncNowBtn");
      btn.disabled = true; btn.textContent = "Eşitleniyor...";
      try {
        const out = await window.MiraCloudSync?.syncNow(false);
        showToast(`Bulut eşitleme tamamlandı ✓ (${out?.received_items ?? 0} kayıt güncel)`);
        refreshCloudSyncUI();
      } catch (err) { showToast(err.message); }
      finally { btn.disabled = false; btn.textContent = "↻ Şimdi Eşitle"; }
    });
    $("cloudLogoutBtn")?.addEventListener("click", async () => {
      if (!confirm("Bulut oturumu kapatılacak (cihazındaki mevcut veriler silinmez). Çıkış yapılsın mı?")) return;
      await window.MiraCloudSync?.signOut();
      showToast("Bulut hesabından çıkış yapıldı.");
      refreshCloudSyncUI();
      window.MiraCommunity?.stopPolling?.();
    });
    window.addEventListener("online", () => {
      window.MiraCloudSync?.scheduleAutoSync?.(1000);
    });
    window.addEventListener("storage", (ev) => {
      if (ev.key === "mira_offline_db_v16") {
        loadHome();
        if ($("tab-tasks")?.classList.contains("active")) loadTasks();
      }
    });

    // v1.9 Wi-Fi Pairing & Automatic Phone <-> PC Sync Controls
    $("refreshPinInfoBtn")?.addEventListener("click", () => {
      loadPcPairingInfo();
      showToast("Eşleştirme PIN bilgisi yenilendi.");
    });
    $("rotatePinTokenBtn")?.addEventListener("click", async () => {
      if (!confirm("Yeni PIN ve güvenlik anahtarı üretilecek; eski eşleştirilmiş telefonların tekrar eşleşmesi gerekecek. Devam edilsin mi?")) return;
      try {
        const res = await fetch("/api/auth/rotate", { method: "POST" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Yenilenemedi.");
        loadPcPairingInfo();
        showToast(data.message || "Yeni PIN oluşturuldu.");
      } catch (err) { showToast(err.message); }
    });
    $("pairAndSyncBtn")?.addEventListener("click", async () => {
      const url = $("syncServerUrlInput")?.value.trim() || "";
      const pin = $("syncPinInput")?.value.trim() || "";
      try {
        await pairWithServer(url, pin);
        if ($("syncPinInput")) $("syncPinInput").value = "";
        showToast("Eşleştirme başarılı! Veriler birleştiriliyor...");
        await syncWithPairedServer(false);
      } catch (err) { showToast(err.message); }
    });
    $("syncNowBtn")?.addEventListener("click", () => syncWithPairedServer(false));
    $("unpairSyncBtn")?.addEventListener("click", () => {
      saveSyncCredentials("", "");
      showToast("Bilgisayar eşleştirmesi kaldırıldı.");
    });
    $("lanGateSubmitBtn")?.addEventListener("click", async () => {
      const pin = $("lanGatePinInput")?.value.trim() || "";
      try {
        await pairWithServer(window.location.origin, pin, "LAN Tarayıcı");
        if ($("lanGatePinInput")) $("lanGatePinInput").value = "";
        closeSheet("lanAuthSheet");
        showToast("Güvenli bağlantı kuruldu ✓");
        loadHome();
      } catch (err) { showToast(err.message); }
    });

    // Tab/Window Leave Focus Guard (Friendly, playful nudge when leaving active focus without pausing!)
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        scheduleLeaveNudgeIfFocused();
      } else {
        cancelLeaveNudgeTimer();
        if (state.focusRunning) tickFocusTimer();
        scheduleAutoSync(1500);
        window.MiraCloudSync?.scheduleAutoSync?.(1200);
      }
    });
    window.addEventListener("focus", cancelLeaveNudgeTimer);
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  if (window.MIRA_STATIC_WEB_MODE) { $("createShortcutBtn")?.classList.add("hidden"); $("shutdownServerBtn")?.classList.add("hidden"); }
  applyTheme(state.themeMode, false);
  window.MiraCloudSync?.configureHooks({
    isOfflineFn: shouldUseOfflineEngine,
    onSynced: (res, silent) => {
      if (shouldUseOfflineEngine()) mirrorOfflineStateToNative();
      refreshCloudSyncUI();
      loadHome();
      if ($("tab-tasks")?.classList.contains("active")) loadTasks();
      if ($("tab-profile")?.classList.contains("active")) loadProfileTab();
      if (!silent && res?.synced) showToast("Tüm cihazlarla bulut eşitlemesi tamamlandı ✓");
    }
  });
  window.MiraUI = { showToast, openCloudSettings, switchTab };
  document.querySelectorAll("#discoverSegControl .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchDiscoverSeg(btn.dataset.dseg));
  });
  bindEvents();
  initAndroidBridgeUI();
  (async () => {
    try {
      const recovered = await window.MiraOfflineEngine?.hydrateFromIndexedDB?.();
      if (recovered) showToast("Yerel yedek IndexedDB'den kurtarıldı ✓");
    } catch {}
    restoreFocusFromStorage();
    updateFocusDisplay();
    await loadHome();
    if (state.focusTaskId) {
      try {
        const liveTasks = await api(`/api/tasks?low_battery=false&tz_offset_minutes=${tzOffset()}`);
        reconcileFocusTaskWithList(liveTasks);
      } catch {}
    }
    if (shouldUseOfflineEngine()) mirrorOfflineStateToNative();
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "voice") toggleVoiceRecording("capture");
    if (params.get("action") === "support") openSupportModal("starting", false);
    checkScheduledReminders();
    try {
      const oauthRes = await window.MiraCloudSync?.handleOAuthReturnFromUrl?.();
      if (oauthRes) await window._miraHandleOAuthFlowResult?.(oauthRes);
    } catch (oauthErr) {
      showToast(oauthErr.message || "Google ile giriş tamamlanamadı.");
    }
    refreshCloudSyncUI();
    window.MiraCloudSync?.syncNow?.(true).catch(() => {});
  })();

  setInterval(checkScheduledReminders, 20000);
  setInterval(() => syncWithPairedServer(true), 300000);
  setInterval(() => window.MiraCloudSync?.syncNow?.(true).catch(() => {}), 180000);
})();
