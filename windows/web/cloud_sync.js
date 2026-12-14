(() => {
  "use strict";

  const CFG_OVERRIDE_KEY = "mira_cloud_cfg_override_v20";
  const SESSION_KEY = "mira_cloud_session_v20";
  const PKCE_KEY = "mira_oauth_pkce_v29";
  const COLLECTIONS = [
    "rules", "tasks", "task_events", "focus_sessions", "checkins",
    "care_checkins", "routines", "medications", "medication_logs",
    "support_logs", "app_usage_logs", "app_limits", "health_metrics"
  ];

  let _debounceTimer = null;
  let _inFlight = false;
  let _modeChecker = () => true;
  let _onSyncedCallback = null;

  function getBundledConfig() {
    const raw = window.MIRA_CLOUD_CONFIG || {};
    return {
      supabaseUrl: String(raw.supabaseUrl || "").trim().replace(/\/+$/, ""),
      supabaseAnonKey: String(raw.supabaseAnonKey || "").trim(),
    };
  }

  function getConfig() {
    const bundled = getBundledConfig();
    if (bundled.supabaseUrl && bundled.supabaseAnonKey) {
      return { ...bundled, bundledConfigured: true };
    }
    try {
      const saved = JSON.parse(localStorage.getItem(CFG_OVERRIDE_KEY) || "{}");
      return {
        supabaseUrl: String(saved.supabaseUrl || "").trim().replace(/\/+$/, ""),
        supabaseAnonKey: String(saved.supabaseAnonKey || "").trim(),
        bundledConfigured: false,
      };
    } catch {
      return { supabaseUrl: "", supabaseAnonKey: "", bundledConfigured: false };
    }
  }

  function saveManualConfig(url, anonKey) {
    const cleanUrl = String(url || "").trim().replace(/\/+$/, "");
    const cleanKey = String(anonKey || "").trim();
    let parsed;
    try { parsed = new URL(cleanUrl); } catch {
      throw new Error("Geçerli bir Supabase Project URL gir (örn. https://PROJE.supabase.co).");
    }
    const host = (parsed.hostname || "").toLowerCase();
    const isLocalHttp = parsed.protocol === "http:" && (host === "127.0.0.1" || host === "localhost");
    const isOfficialHttps = parsed.protocol === "https:" && (host.endsWith(".supabase.co") || host.endsWith(".supabase.in"));
    if (!isOfficialHttps && !isLocalHttp) {
      throw new Error("Güvenlik nedeniyle yalnızca resmi HTTPS (*.supabase.co) adresleri kabul edilir.");
    }
    if (cleanKey.length < 16) {
      throw new Error("Geçerli bir Supabase Anon Key gir.");
    }
    const prev = getConfig();
    if (prev.supabaseUrl && prev.supabaseUrl !== cleanUrl) {
      saveSession(null);
      window.MiraOfflineEngine?.setLastCloudSync?.(null);
    }
    localStorage.setItem(CFG_OVERRIDE_KEY, JSON.stringify({ supabaseUrl: cleanUrl, supabaseAnonKey: cleanKey }));
  }

  function loadSession() {
    try {
      const s = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
      return s && s.access_token ? s : null;
    } catch {
      return null;
    }
  }

  function saveSession(session) {
    if (!session) localStorage.removeItem(SESSION_KEY);
    else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function isUsingLocalPythonServer() {
    return !_modeChecker();
  }

  function friendlyErr(raw, fallback) {
    const msg = String(raw?.error_description || raw?.msg || raw?.message || raw?.detail || "").trim();
    const low = msg.toLowerCase();
    if (low.includes("invalid login credentials")) return "E-posta veya şifre hatalı.";
    if (low.includes("email not confirmed")) return "E-posta adresini henüz doğrulamamışsın. Gelen kutunu kontrol et.";
    if (low.includes("user already registered")) return "Bu e-posta zaten kayıtlı; Giriş Yap seçeneğini kullan.";
    if (low.includes("password should be at least")) return "Şifre en az 6 karakter olmalı.";
    if (low.includes("token has expired") || low.includes("expired or is invalid") || (low.includes("invalid") && low.includes("otp"))) return "6 haneli doğrulama kodu hatalı veya süresi dolmuş. Yeni kod iste.";
    if (low.includes("rate limit") || low.includes("security purposes")) return "Çok sık kod istendi — lütfen 60 saniye bekleyip tekrar dene.";
    return msg || fallback;
  }

  function itemIdFor(col, row) {
    if (col === "app_usage_logs") return `${String(row.log_date || "").slice(0, 10)}::${String(row.app_name || "").trim().toLowerCase()}`;
    if (col === "app_limits") return String(row.app_name || row.id || "").trim().toLowerCase();
    if (col === "health_metrics") return String(row.metric_date || row.id || "").slice(0, 10);
    return String(row.id || "");
  }

  function itemTsFor(row, fallback) {
    return String(row.updated_at || row.ended_at || row.logged_at || row.started_at || row.created_at || fallback);
  }

  function packOfflineStateToRpc() {
    const snap = window.MiraOfflineEngine.getSyncPayload();
    const now = new Date().toISOString();
    const changes = [];
    if (snap.profile && typeof snap.profile === "object") {
      changes.push({
        collection: "profile",
        item_id: "profile",
        payload: snap.profile,
        updated_at: String(snap.profile.updated_at || now),
      });
    }
    const petSt = window.MiraPetCompanion?.getState?.();
    if (petSt && typeof petSt === "object" && petSt.breedId) {
      changes.push({
        collection: "pet_companion",
        item_id: "companion",
        payload: petSt,
        updated_at: String(petSt.updated_at || now),
      });
    }
    COLLECTIONS.forEach((col) => {
      (snap[col] || []).forEach((row) => {
        if (!row || typeof row !== "object") return;
        const iid = itemIdFor(col, row);
        if (!iid) return;
        changes.push({ collection: col, item_id: iid, payload: row, updated_at: itemTsFor(row, now) });
      });
    });
    const tombstones = [];
    Object.entries(snap.tombstones || {}).forEach(([col, arr]) => {
      (arr || []).forEach((t) => {
        const iid = typeof t === "string" ? t : String(t?.id || "");
        const dt = typeof t === "string" ? now : String(t?.deleted_at || now);
        if (iid) tombstones.push({ collection: col, item_id: iid, deleted_at: dt });
      });
    });
    return { changes, tombstones };
  }

  async function refreshJwtIfNeeded(cfg, sess) {
    if (!sess?.refresh_token) return null;
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: sess.refresh_token }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.access_token) {
      const next = {
        ...sess,
        access_token: data.access_token,
        refresh_token: data.refresh_token || sess.refresh_token,
      };
      saveSession(next);
      return next;
    }
    return null;
  }

  async function getStatus() {
    if (isUsingLocalPythonServer()) {
      try {
        const res = await fetch("/api/cloud/status");
        if (res.ok) return await res.json();
      } catch {}
    }
    const cfg = getConfig();
    const sess = loadSession();
    const hasIdentity = Boolean(sess?.user_email || sess?.user_phone || sess?.user_id);
    return {
      configured: Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey),
      bundled_configured: Boolean(cfg.bundledConfigured),
      supabase_url: cfg.supabaseUrl,
      logged_in: Boolean(sess?.access_token && hasIdentity),
      user_id: sess?.user_id || null,
      user_email: sess?.user_email || null,
      user_phone: sess?.user_phone || null,
      private_username: sess?.private_username || "",
      public_display_name: sess?.public_display_name || "",
      email_2fa_enabled: Boolean(sess?.email_2fa_enabled),
      last_sync_at: window.MiraOfflineEngine?.getLastCloudSync?.() || null,
    };
  }

  async function saveConfig(url, anonKey) {
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supabase_url: url, supabase_anon_key: anonKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Yapılandırma kaydedilemedi.");
      return data.status;
    }
    saveManualConfig(url, anonKey);
    return await getStatus();
  }

  function sanitizePrivateUsername(raw) {
    const map = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", İ: "i", Ö: "o", Ş: "s", Ü: "u" };
    return String(raw || "")
      .replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => map[ch] || "")
      .toLowerCase()
      .replace(/[^a-z0-9_.-]+/g, "")
      .slice(0, 30);
  }

  function normalizePhoneE164(raw) {
    let s = String(raw || "").trim().replace(/[\s().-]+/g, "");
    if (!s) return "";
    if (s.startsWith("00") && /^\d+$/.test(s.slice(2))) s = "+" + s.slice(2);
    else if (s.startsWith("0") && s.length === 11 && /^\d+$/.test(s)) s = "+90" + s.slice(1);
    else if (s.length === 10 && s.startsWith("5") && /^\d+$/.test(s)) s = "+90" + s;
    else if (!s.startsWith("+") && /^\d+$/.test(s)) s = "+" + s;
    return /^\+[1-9]\d{7,14}$/.test(s) ? s : "";
  }

  async function signUp(email, password, opts = {}) {
    const cleanEmail = String(email || "").trim();
    const cleanPriv = sanitizePrivateUsername(opts.privateUsername || "");
    const cleanPub = String(opts.publicDisplayName || "").trim().slice(0, 48);
    if (!cleanEmail || !password) throw new Error("E-posta ve şifre gerekli.");
    if (opts.privateUsername && cleanPriv.length < 3) {
      throw new Error("Gizli kullanıcı adı en az 3 karakter olmalı (a-z, 0-9, _, ., -).");
    }
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          password,
          private_username: cleanPriv,
          public_display_name: cleanPub,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Kayıt tamamlanamadı."));
      return data;
    }
    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("Bulut sunucusu henüz yapılandırılmamış.");
    const meta = {};
    if (cleanPriv) meta.private_username = cleanPriv;
    if (cleanPub) meta.public_display_name = cleanPub;
    const reqBody = { email: cleanEmail, password };
    if (Object.keys(meta).length) reqBody.data = meta;
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/signup`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify(reqBody),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(friendlyErr(data, "Kayıt tamamlanamadı."));

    if (data.access_token) {
      saveSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token || "",
        user_id: data.user?.id || "",
        user_email: data.user?.email || cleanEmail,
        user_phone: data.user?.phone || "",
        private_username: cleanPriv,
        public_display_name: cleanPub,
      });
      if (cleanPriv) {
        updateAccountIdentity(cleanPriv, cleanPub).catch(() => {});
      }
      window.MiraOfflineEngine?.setLastCloudSync?.(null);
      return { logged_in: true, needs_email_confirm: false, message: "Hesap oluşturuldu ve oturum açıldı ✓" };
    }
    return {
      logged_in: false,
      needs_email_confirm: true,
      message: "Kayıt alındı! E-posta kutundaki onay bağlantısına tıkladıktan sonra Giriş Yapabilirsin.",
    };
  }

  async function signIn(email, password) {
    const cleanEmail = String(email || "").trim();
    if (!cleanEmail || !password) throw new Error("E-posta ve şifre gerekli.");
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Giriş yapılamadı."));
      return data;
    }
    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("Önce Supabase URL ve Anon Key ayarını gir.");
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(friendlyErr(data, "Giriş yapılamadı."));
    const userEmail = data.user?.email || cleanEmail;
    const has2fa = Boolean(data.user?.user_metadata?.mira_email_2fa);
    if (has2fa) {
      const otpRes = await fetch(`${cfg.supabaseUrl}/auth/v1/otp`, {
        method: "POST",
        headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail, create_user: false }),
      });
      const otpData = await otpRes.json().catch(() => ({}));
      if (!otpRes.ok) throw new Error(friendlyErr(otpData, "2 Adımlı Doğrulama kodu gönderilemedi."));
      return {
        logged_in: false,
        requires_2fa: true,
        pending_email: userEmail,
        message: `2 Adımlı Doğrulama açık: ${userEmail} adresine 6 haneli kod gönderildi.`,
      };
    }
    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      user_id: data.user?.id || "",
      user_email: userEmail,
      user_phone: data.user?.phone || "",
      private_username: String(data.user?.user_metadata?.private_username || ""),
      public_display_name: String(data.user?.user_metadata?.public_display_name || ""),
      email_2fa_enabled: false,
    });
    // Reset last_cloud_sync to trigger full bootstrap pull on fresh device login
    window.MiraOfflineEngine?.setLastCloudSync?.(null);
    return { logged_in: true, message: "Bulut hesabına giriş yapıldı ✓" };
  }

  async function signOut() {
    if (isUsingLocalPythonServer()) {
      await fetch("/api/cloud/auth/logout", { method: "POST" }).catch(() => {});
      return;
    }
    const cfg = getConfig();
    const sess = loadSession();
    if (cfg.supabaseUrl && cfg.supabaseAnonKey && sess?.access_token) {
      fetch(`${cfg.supabaseUrl}/auth/v1/logout`, {
        method: "POST",
        headers: { "apikey": cfg.supabaseAnonKey, "Authorization": `Bearer ${sess.access_token}` },
      }).catch(() => {});
    }
    saveSession(null);
    window.MiraOfflineEngine?.setLastCloudSync?.(null);
  }

  const TAB_LOCK_KEY = "mira_cloud_sync_lock_v251";
  const TAB_ID = `t_${Math.random().toString(36).slice(2, 10)}`;

  function acquireCrossTabLock() {
    try {
      const cur = JSON.parse(localStorage.getItem(TAB_LOCK_KEY) || "null");
      if (cur && cur.tab !== TAB_ID && Date.now() - Number(cur.ts || 0) < 15000) return false;
      localStorage.setItem(TAB_LOCK_KEY, JSON.stringify({ tab: TAB_ID, ts: Date.now() }));
      return true;
    } catch { return true; }
  }
  function releaseCrossTabLock() {
    try {
      const cur = JSON.parse(localStorage.getItem(TAB_LOCK_KEY) || "null");
      if (cur && cur.tab === TAB_ID) localStorage.removeItem(TAB_LOCK_KEY);
    } catch {}
  }

  async function syncNow(silent = false) {
    if (_inFlight || !acquireCrossTabLock()) return null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (!silent) throw new Error("İnternet bağlantısı yok; değişikliklerin cihazında güvende.");
      return null;
    }
    _inFlight = true;
    try {
      if (isUsingLocalPythonServer()) {
        const st = await getStatus();
        if (!st.logged_in) {
          if (!silent) throw new Error("Önce bulut hesabına giriş yap.");
          return null;
        }
        const res = await fetch("/api/cloud/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) throw new Error(friendlyErr(data, "Bulut eşitleme tamamlanamadı."));
          return null;
        }
        if (_onSyncedCallback) _onSyncedCallback(data, silent);
        return data;
      }

      const cfg = getConfig();
      let sess = loadSession();
      if (!cfg.supabaseUrl || !cfg.supabaseAnonKey || !sess?.access_token) {
        if (!silent) throw new Error("Önce bulut hesabına giriş yap.");
        return null;
      }

      const { changes, tombstones } = packOfflineStateToRpc();
      const since = window.MiraOfflineEngine?.getLastCloudSync?.() || null;
      const callRpc = (token) =>
        fetch(`${cfg.supabaseUrl}/rest/v1/rpc/mira_sync_merge`, {
          method: "POST",
          headers: {
            "apikey": cfg.supabaseAnonKey,
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ p_changes: changes, p_tombstones: tombstones, p_since: since }),
        });

      let res = await callRpc(sess.access_token);
      if (res.status === 401) {
        const refreshed = await refreshJwtIfNeeded(cfg, sess);
        if (refreshed) {
          sess = refreshed;
          res = await callRpc(sess.access_token);
        }
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) saveSession(null);
        if (!silent) throw new Error(friendlyErr(data, "Bulut eşitleme tamamlanamadı."));
        return null;
      }

      window.MiraOfflineEngine.mergeFromCloud(data.items || [], data.tombstones || [], data.server_time);
      (data.items || []).forEach((it) => {
        if (it?.collection === "pet_companion" && it?.payload) {
          window.MiraPetCompanion?.applyCloudState?.(it.payload);
        }
      });
      const out = {
        synced: true,
        server_time: data.server_time,
        received_items: (data.items || []).length,
        pushed_items: changes.length,
      };
      if (_onSyncedCallback) _onSyncedCallback(out, silent);
      return out;
    } finally {
      _inFlight = false;
      releaseCrossTabLock();
    }
  }

  function scheduleAutoSync(delayMs = 2500) {
    clearTimeout(_debounceTimer);
    _debounceTimer = setTimeout(() => {
      syncNow(true).catch(() => {});
    }, delayMs);
  }

  async function getCurrentUser() {
    const st = await getStatus();
    return {
      configured: Boolean(st.configured),
      logged_in: Boolean(st.logged_in),
      user_id: st.user_id || null,
      email: st.user_email || null,
      phone: st.user_phone || null,
      private_username: st.private_username || "",
      public_display_name: st.public_display_name || "",
    };
  }

  async function supabaseRest(table, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    const query = String(options.query || "").replace(/^\?/, "");
    const body = options.body !== undefined ? options.body : undefined;
    const prefer = options.prefer || (method === "POST" || method === "PATCH" ? "return=representation" : "");
    const allowAnon = Boolean(options.allowAnon);

    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/rest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, table, query, body: body ?? null, prefer: prefer || null, allow_anon: allowAnon }),
      });
      const parsed = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(parsed, "Topluluk isteği tamamlanamadı."));
      return parsed.data;
    }

    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error("Önce Supabase bulut bağlantısını yapılandır.");
    }
    let sess = loadSession();
    const anonOk = allowAnon && (table === "mira_articles" && method === "GET");
    if (!sess?.access_token && !anonOk) {
      throw new Error("Bu özellik için bulut hesabına giriş yapmalısın.");
    }

    const fullUrl = `${cfg.supabaseUrl}/rest/v1/${table}` + (query ? `?${query}` : "");
    const doFetch = (tok) => {
      const headers = { "apikey": cfg.supabaseAnonKey, "Accept": "application/json" };
      if (tok) headers["Authorization"] = `Bearer ${tok}`;
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (prefer) headers["Prefer"] = prefer;
      return fetch(fullUrl, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    };

    let res = await doFetch(sess?.access_token || "");
    if (res.status === 401 && sess?.access_token) {
      const refreshed = await refreshJwtIfNeeded(cfg, sess);
      if (refreshed) {
        sess = refreshed;
        res = await doFetch(sess.access_token);
      }
    }
    if (res.status === 204) return [];
    const text = await res.text();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : []; } catch { parsed = { message: text }; }
    if (!res.ok) {
      if (res.status === 401) saveSession(null);
      throw new Error(friendlyErr(parsed, "İşlem tamamlanamadı."));
    }
    return parsed;
  }


  function _b64Url(bytes) {
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function _generatePkce() {
    const arr = new Uint8Array(40);
    crypto.getRandomValues(arr);
    const verifier = _b64Url(arr);
    if (crypto.subtle && crypto.subtle.digest) {
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
      return { verifier, challenge: _b64Url(new Uint8Array(hash)), method: "S256" };
    }
    return { verifier, challenge: verifier, method: "plain" };
  }

  function _savePkceVerifier(verifier) {
    const rec = JSON.stringify({ v: verifier, exp: Date.now() + 10 * 60 * 1000 });
    try { sessionStorage.setItem(PKCE_KEY, rec); } catch {}
    try { localStorage.setItem(PKCE_KEY, rec); } catch {}
  }

  function _consumePkceVerifier() {
    let raw = null;
    try { raw = sessionStorage.getItem(PKCE_KEY); sessionStorage.removeItem(PKCE_KEY); } catch {}
    try { if (!raw) raw = localStorage.getItem(PKCE_KEY); localStorage.removeItem(PKCE_KEY); } catch {}
    if (!raw) return null;
    try {
      const p = JSON.parse(raw);
      return p && p.v && Number(p.exp || 0) > Date.now() ? String(p.v) : null;
    } catch { return null; }
  }

  function _nativeBridge() {
    return window.MiraNativeBridge || window.MiraAndroidBridge || null;
  }

  async function signInWithProvider(provider = "google") {
    const prov = String(provider || "google").toLowerCase();
    const labels = { google: "Google", twitter: "X (Twitter)", facebook: "Meta (Facebook)" };
    if (!labels[prov]) throw new Error("Desteklenmeyen giriş sağlayıcısı.");

    if (isUsingLocalPythonServer()) {
      const res = await fetch(`/api/cloud/auth/oauth/${prov}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redirect_base: window.location.origin }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authorize_url) throw new Error(friendlyErr(data, `${labels[prov]} girişi başlatılamadı.`));
      window.location.href = data.authorize_url;
      return;
    }

    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
      throw new Error("Bulut girişi henüz aktif değil. Yönetici kurulumu tamamlandığında çalışacaktır.");
    }
    const { verifier, challenge, method } = await _generatePkce();
    _savePkceVerifier(verifier);

    const br = _nativeBridge();
    const isNativeMobile = Boolean(br && typeof br.openExternalAuthUrl === "function");
    const redirectTo = isNativeMobile
      ? "mira://auth/callback"
      : `${window.location.origin}${window.location.pathname}`;

    const promptPart = prov === "google" ? "&prompt=select_account" : "";
    const authUrl =
      `${cfg.supabaseUrl}/auth/v1/authorize?provider=${encodeURIComponent(prov)}` +
      `&redirect_to=${encodeURIComponent(redirectTo)}` +
      `&code_challenge=${encodeURIComponent(challenge)}` +
      `&code_challenge_method=${encodeURIComponent(method)}` +
      promptPart;

    if (isNativeMobile) {
      br.openExternalAuthUrl(authUrl);
    } else {
      window.location.href = authUrl;
    }
  }

  async function signInWithGoogle() {
    return signInWithProvider("google");
  }

  async function sendPhoneOtp(phoneRaw) {
    const phone = normalizePhoneE164(phoneRaw);
    if (!phone) throw new Error("Geçerli bir telefon numarası gir (örn. 05XX XXX XX XX veya +905XXXXXXXXX).");
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/phone/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "SMS kodu gönderilemedi."));
      return data;
    }
    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) throw new Error("Bulut sunucusu henüz yapılandırılmamış.");
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/otp`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ phone, channel: "sms" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = friendlyErr(data, "SMS doğrulama kodu gönderilemedi.");
      if (msg.toLowerCase().includes("phone") && (msg.toLowerCase().includes("provider") || msg.toLowerCase().includes("disabled"))) {
        throw new Error("SMS sağlayıcısı henüz Supabase panelinde etkinleştirilmemiş (Twilio/Vonage gerekli).");
      }
      throw new Error(msg);
    }
    return { sent: true, phone, message: `${phone} numarasına 6 haneli SMS kodu gönderildi.` };
  }

  async function verifyPhoneOtp(phoneRaw, codeInput, opts = {}) {
    const phone = normalizePhoneE164(phoneRaw);
    const cleanCode = String(codeInput || "").replace(/\D/g, "");
    const cleanPriv = sanitizePrivateUsername(opts.privateUsername || "");
    const cleanPub = String(opts.publicDisplayName || "").trim().slice(0, 48);
    if (!phone) throw new Error("Geçerli bir telefon numarası gir.");
    if (cleanCode.length < 6) throw new Error("6 haneli SMS kodunu eksiksiz gir.");

    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/phone/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          code: cleanCode,
          private_username: cleanPriv,
          public_display_name: cleanPub,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "SMS kodu hatalı veya süresi dolmuş."));
      return data;
    }

    const cfg = getConfig();
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ phone, token: cleanCode, type: "sms" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(friendlyErr(data, "SMS kodu hatalı veya süresi dolmuş."));

    const meta = data.user?.user_metadata || {};
    const finalPriv = cleanPriv || String(meta.private_username || "");
    const finalPub = cleanPub || String(meta.public_display_name || "");
    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      user_id: data.user?.id || "",
      user_email: data.user?.email || "",
      user_phone: data.user?.phone || phone,
      private_username: finalPriv,
      public_display_name: finalPub,
      email_2fa_enabled: Boolean(meta.mira_email_2fa),
    });
    if (finalPriv || finalPub) {
      await updateAccountIdentity(finalPriv, finalPub).catch(() => {});
    }
    window.MiraOfflineEngine?.setLastCloudSync?.(null);
    return { logged_in: true, message: "Telefon numarasıyla giriş yapıldı ✓" };
  }

  async function updateAccountIdentity(privateUsername, publicDisplayName) {
    const cleanPriv = sanitizePrivateUsername(privateUsername || "");
    const cleanPub = String(publicDisplayName || "").trim().slice(0, 48);
    if (privateUsername && cleanPriv.length < 3) {
      throw new Error("Gizli kullanıcı adı en az 3 karakter olmalı (a-z, 0-9, _, ., -).");
    }

    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/identity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ private_username: cleanPriv, public_display_name: cleanPub }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Kimlik bilgileri kaydedilemedi."));
      return data;
    }

    const cfg = getConfig();
    let sess = loadSession();
    if (!sess?.access_token || !sess?.user_id) throw new Error("Önce hesabına giriş yap.");

    if (cleanPriv) {
      try {
        await supabaseRest("mira_private_accounts", {
          method: "POST",
          query: "on_conflict=user_id",
          body: { user_id: sess.user_id, private_username: cleanPriv, updated_at: new Date().toISOString() },
          prefer: "resolution=merge-duplicates,return=representation",
        });
      } catch (err) {
        if (String(err.message || "").toLowerCase().includes("duplicate")) {
          throw new Error("Bu gizli kullanıcı adı başka bir hesapta kullanılıyor; farklı bir ad seç.");
        }
        throw err;
      }
    }

    const metaUpd = {};
    if (cleanPriv) metaUpd.private_username = cleanPriv;
    if (cleanPub) metaUpd.public_display_name = cleanPub;
    if (Object.keys(metaUpd).length) {
      const uRes = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
        method: "PUT",
        headers: {
          "apikey": cfg.supabaseAnonKey,
          "Authorization": `Bearer ${sess.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: metaUpd }),
      });
      if (uRes.status === 401) {
        const ref = await refreshJwtIfNeeded(cfg, sess);
        if (ref) sess = ref;
      }
    }

    if (cleanPub) {
      await supabaseRest("mira_profiles", {
        method: "PATCH",
        query: `user_id=eq.${encodeURIComponent(sess.user_id)}`,
        body: { display_name: cleanPub, updated_at: new Date().toISOString() },
        prefer: "return=minimal",
      }).catch(() => {});
    }

    saveSession({
      ...sess,
      private_username: cleanPriv || sess.private_username || "",
      public_display_name: cleanPub || sess.public_display_name || "",
    });
    return { saved: true, message: "Gizli kullanıcı adın ve görünen ismin kaydedildi ✓" };
  }

  async function _finalizeOAuthResponse(cfg, data) {
    const user = data?.user || {};
    let userEmail = user.email || "";
    let userId = user.id || "";
    let has2fa = Boolean(user.user_metadata?.mira_email_2fa);

    if (!userEmail && data?.access_token) {
      const uRes = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
        headers: { "apikey": cfg.supabaseAnonKey, "Authorization": `Bearer ${data.access_token}` },
      });
      const uObj = await uRes.json().catch(() => ({}));
      if (uRes.ok && uObj) {
        userEmail = uObj.email || "";
        userId = uObj.id || "";
        has2fa = Boolean(uObj.user_metadata?.mira_email_2fa);
      }
    }

    if (has2fa && userEmail) {
      const otpRes = await fetch(`${cfg.supabaseUrl}/auth/v1/otp`, {
        method: "POST",
        headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail, create_user: false }),
      });
      const otpData = await otpRes.json().catch(() => ({}));
      if (!otpRes.ok) throw new Error(friendlyErr(otpData, "2 Adımlı Doğrulama kodu gönderilemedi."));
      return {
        logged_in: false,
        requires_2fa: true,
        pending_email: userEmail,
        message: `2 Adımlı Doğrulama açık: ${userEmail} adresine 6 haneli kod gönderildi.`,
      };
    }

    const meta = user.user_metadata || {};
    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      user_id: userId,
      user_email: userEmail,
      user_phone: user.phone || "",
      private_username: String(meta.private_username || ""),
      public_display_name: String(meta.public_display_name || meta.full_name || meta.name || "").slice(0, 48),
      email_2fa_enabled: false,
    });
    window.MiraOfflineEngine?.setLastCloudSync?.(null);
    return { logged_in: true, message: "Hesabına giriş yapıldı ✓" };
  }

  async function handleOAuthPayload(payload) {
    if (!payload || typeof payload !== "object") return null;
    if (payload.error) throw new Error(String(payload.error));
    const cfg = getConfig();
    if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;

    if (payload.code) {
      const verifier = _consumePkceVerifier();
      if (!verifier) throw new Error("Google giriş oturumu zaman aşımına uğradı; lütfen tekrar dene.");
      const res = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=pkce`, {
        method: "POST",
        headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ auth_code: String(payload.code), code_verifier: verifier }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token) throw new Error(friendlyErr(data, "Google girişi tamamlanamadı."));
      return await _finalizeOAuthResponse(cfg, data);
    }

    // Guvenlik: Implicit flow (#access_token) reddedilir; yalnizca PKCE code akisi gecerlidir.
    return null;
  }

  async function handleOAuthReturnFromUrl() {
    const params = new URLSearchParams(window.location.search || "");
    const hashParams = new URLSearchParams((window.location.hash || "").replace(/^#/, ""));

    // PC backend redirect flags
    if (params.get("cloud_auth") === "ok") {
      history.replaceState({}, document.title, window.location.pathname);
      return { logged_in: true, message: "Google ile giriş yapıldı ✓" };
    }
    if (params.get("cloud_2fa") === "1" && params.get("email")) {
      const em = params.get("email");
      history.replaceState({}, document.title, window.location.pathname);
      return { logged_in: false, requires_2fa: true, pending_email: em, message: `2 Adımlı Doğrulama açık: ${em} adresine 6 haneli kod gönderildi.` };
    }
    if (params.get("cloud_auth_err")) {
      const errMsg = params.get("cloud_auth_err");
      history.replaceState({}, document.title, window.location.pathname);
      throw new Error(errMsg);
    }

    // Direct Web / PWA PKCE return only (implicit #access_token rejected)
    const code = params.get("code");
    const err = params.get("error_description") || params.get("error") || hashParams.get("error_description");
    if (!code && !err) {
      if (hashParams.get("access_token")) {
        history.replaceState({}, document.title, window.location.pathname);
      }
      return null;
    }

    history.replaceState({}, document.title, window.location.pathname);
    return await handleOAuthPayload({
      code: code || undefined,
      error: err || undefined,
    });
  }

  async function verifyEmail2FALogin(email, codeInput) {
    const cleanEmail = String(email || "").trim();
    const cleanCode = String(codeInput || "").replace(/\D/g, "");
    if (cleanCode.length < 6) throw new Error("6 haneli doğrulama kodunu eksiksiz gir.");

    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, code: cleanCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Doğrulama kodu geçersiz."));
      return data;
    }

    const cfg = getConfig();
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail, token: cleanCode, type: "email" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) throw new Error(friendlyErr(data, "Doğrulama kodu hatalı veya süresi dolmuş."));

    saveSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token || "",
      user_id: data.user?.id || "",
      user_email: data.user?.email || cleanEmail,
      email_2fa_enabled: Boolean(data.user?.user_metadata?.mira_email_2fa ?? true),
    });
    window.MiraOfflineEngine?.setLastCloudSync?.(null);
    return { logged_in: true, message: "2 Adımlı Doğrulama tamamlandı — giriş yapıldı ✓" };
  }

  async function resendEmail2FA(email) {
    const cleanEmail = String(email || "").trim();
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/2fa/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Kod gönderilemedi."));
      return data;
    }
    const cfg = getConfig();
    const res = await fetch(`${cfg.supabaseUrl}/auth/v1/otp`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: cleanEmail, create_user: false }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(friendlyErr(data, "Yeni kod gönderilemedi."));
    return { sent: true, message: `${cleanEmail} adresine yeni 6 haneli kod gönderildi.` };
  }

  async function startEnableEmail2FA() {
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/2fa/enable/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "Doğrulama kodu gönderilemedi."));
      return data;
    }
    const sess = loadSession();
    if (!sess?.user_email) throw new Error("Önce bulut hesabına giriş yap.");
    return await resendEmail2FA(sess.user_email);
  }

  async function confirmEnableEmail2FA(codeInput) {
    const cleanCode = String(codeInput || "").replace(/\D/g, "");
    if (cleanCode.length < 6) throw new Error("6 haneli kodu eksiksiz gir.");

    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/2fa/enable/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: cleanCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "2FA doğrulanamadı."));
      return data;
    }

    const cfg = getConfig();
    const sess = loadSession();
    if (!sess?.user_email) throw new Error("Önce bulut hesabına giriş yap.");

    const vRes = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, {
      method: "POST",
      headers: { "apikey": cfg.supabaseAnonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: sess.user_email, token: cleanCode, type: "email" }),
    });
    const vData = await vRes.json().catch(() => ({}));
    if (!vRes.ok || !vData.access_token) throw new Error(friendlyErr(vData, "Doğrulama kodu hatalı veya süresi dolmuş."));

    const uRes = await fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      method: "PUT",
      headers: {
        "apikey": cfg.supabaseAnonKey,
        "Authorization": `Bearer ${vData.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: { mira_email_2fa: true } }),
    });
    const uData = await uRes.json().catch(() => ({}));
    if (!uRes.ok) throw new Error(friendlyErr(uData, "2FA ayarı kaydedilemedi."));

    saveSession({
      ...sess,
      access_token: vData.access_token,
      refresh_token: vData.refresh_token || sess.refresh_token,
      email_2fa_enabled: true,
    });
    return { enabled: true, message: "E-posta (Gmail) ile 2 Adımlı Doğrulama açıldı ✓" };
  }

  async function disableEmail2FA() {
    if (isUsingLocalPythonServer()) {
      const res = await fetch("/api/cloud/auth/2fa/disable", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyErr(data, "2FA kapatılamadı."));
      return data;
    }
    const cfg = getConfig();
    let sess = loadSession();
    if (!sess?.access_token) throw new Error("Önce bulut hesabına giriş yap.");
    const callPut = (tok) => fetch(`${cfg.supabaseUrl}/auth/v1/user`, {
      method: "PUT",
      headers: { "apikey": cfg.supabaseAnonKey, "Authorization": `Bearer ${tok}`, "Content-Type": "application/json" },
      body: JSON.stringify({ data: { mira_email_2fa: false } }),
    });
    let res = await callPut(sess.access_token);
    if (res.status === 401) {
      const refreshed = await refreshJwtIfNeeded(cfg, sess);
      if (refreshed) { sess = refreshed; res = await callPut(sess.access_token); }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(friendlyErr(data, "2FA kapatılamadı."));
    saveSession({ ...sess, email_2fa_enabled: false });
    return { enabled: false, message: "E-posta ile 2 Adımlı Doğrulama kapatıldı." };
  }

  window.MiraCloudSync = {
    configureHooks({ isOfflineFn, onSynced }) {
      if (typeof isOfflineFn === "function") _modeChecker = isOfflineFn;
      if (typeof onSynced === "function") _onSyncedCallback = onSynced;
    },
    getStatus,
    saveConfig,
    signUp,
    signIn,
    signInWithProvider,
    signInWithGoogle,
    sendPhoneOtp,
    verifyPhoneOtp,
    updateAccountIdentity,
    sanitizePrivateUsername,
    handleOAuthPayload,
    handleOAuthReturnFromUrl,
    verifyEmail2FALogin,
    resendEmail2FA,
    startEnableEmail2FA,
    confirmEnableEmail2FA,
    disableEmail2FA,
    signOut,
    syncNow,
    scheduleAutoSync,
    getCurrentUser,
    supabaseRest,
  };
})();
