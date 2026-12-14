(() => {
  "use strict";

  const STORAGE_KEY = "mira_lang_v23";
  const CACHE_PREFIX = "mira_tr_cache_v23_";
  const DATA = window.MIRA_I18N_DATA || { keys: [], catalog: [], dicts: {}, enExtra: {} };

  const POPULAR_CODES = ["tr", "en", "de", "fr", "es", "it", "pt", "nl", "pl", "ru", "ar", "zh-CN", "hi", "ja", "ko"];
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "CODE", "PRE", "TEXTAREA", "INPUT"]);
  const SKIP_SELECTOR = "[data-no-i18n], .comm-post-body, .dm-bubble, .comm-ig-bio, .comm-author-name, .comm-conv-preview, #langModalList, #taskList, #homeNextTaskCard, #medList, #medHistoryList, #routineList, #rulesList, #cloudStatusSub, #greetingTitle, #profileHeroName, #dwAppsList, #dwLimitsList, #homePetName, #homePetMeta, #petCompanionRoot, #focusTaskLabel, #scTaskTitle, #scSubstepsBox, #capturePreviewList, #supportResultBox, #pcPairPinBadge, #pcPairInfoText, #syncStatusSub";

  const origNodeMap = new WeakMap();
  let currentLang = "tr";
  let observer = null;
  let isApplying = false;
  let debounceTimer = null;
  let pendingOnlineQueue = new Set();
  let onlineFlushTimer = null;
  let onlineCache = {};

  function catalogMap() {
    if (!catalogMap._m) {
      catalogMap._m = new Map();
      (DATA.catalog || []).forEach((item) => catalogMap._m.set(item.code, item));
    }
    return catalogMap._m;
  }

  function findLangEntry(code) {
    const m = catalogMap();
    if (m.has(code)) return m.get(code);
    const short = String(code || "").split("-")[0].toLowerCase();
    for (const item of DATA.catalog || []) {
      if (item.code.toLowerCase() === String(code || "").toLowerCase()) return item;
      if (item.code.toLowerCase() === short) return item;
    }
    return m.get("tr") || { code: "tr", native: "Türkçe", tr: "Türkçe", en: "Turkish", rtl: false, offline: true };
  }

  function loadOnlineCache(lang) {
    try {
      const parsed = JSON.parse(localStorage.getItem(CACHE_PREFIX + lang) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch { return {}; }
  }

  function saveOnlineCache(lang, obj) {
    try {
      const entries = Object.entries(obj);
      const trimmed = entries.length > 600 ? Object.fromEntries(entries.slice(-600)) : obj;
      localStorage.setItem(CACHE_PREFIX + lang, JSON.stringify(trimmed));
    } catch {}
  }

  function buildExactMap(lang) {
    const map = new Map();
    if (lang === "tr") return map;
    const keys = DATA.keys || [];
    const arr = DATA.dicts?.[lang];
    if (Array.isArray(arr)) {
      keys.forEach((k, i) => {
        if (arr[i]) map.set(k, arr[i]);
      });
    }
    if (lang === "en" && DATA.enExtra) {
      Object.entries(DATA.enExtra).forEach(([k, v]) => map.set(k, v));
    }
    Object.entries(onlineCache || {}).forEach(([k, v]) => {
      if (v && !map.has(k)) map.set(k, v);
    });
    return map;
  }

  // Strip leading emoji/symbols so "🧪 DEHB Testleri" matches "DEHB Testleri" cleanly!
  const PREFIX_RE = /^([\s\u2600-\u27BF\uD83C-\uDBFF\uDC00-\uDFFF•·+↻←→✓✗✨🧪📚☁️📱🎙️🎯🔒✉️🚫🏛️🌐👤📜📋🔗⚙️⚡🛡️❤️🤍💬🚩📷✏️\uFE0F-]+)(.+)$/;

  function lookupExact(rawText, exactMap) {
    const trimmed = String(rawText || "").replace(/\s+/g, " ").trim();
    if (!trimmed) return null;
    if (exactMap.has(trimmed)) return exactMap.get(trimmed);
    const m = trimmed.match(PREFIX_RE);
    if (m) {
      const body = m[2].trim();
      if (exactMap.has(body)) return m[1] + exactMap.get(body);
    }
    // Count suffixes like "Forumlar (5)" or "Mesajlar (2)"
    const countM = trimmed.match(/^(.+?)\s*(\(\d+\))$/);
    if (countM && exactMap.has(countM[1].trim())) {
      return `${exactMap.get(countM[1].trim())} ${countM[2]}`;
    }
    return null;
  }

  function shouldQueueOnline(text) {
    if (currentLang === "tr") return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    const s = String(text || "").replace(/\s+/g, " ").trim();
    if (s.length < 2 || s.length > 450) return false;
    if (!/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(s)) return false;
    if (/^https?:\/\//i.test(s) || /^@[a-z0-9_]+$/i.test(s) || /@|\+?\d{6,}|PIN:/i.test(s)) return false;
    if (s === "MİRA" || s === "MIRA" || /^v\d+\.\d+/i.test(s)) return false;
    return true;
  }

  async function translateBatchOnline(texts, targetLang) {
    if (!texts.length || targetLang === "tr") return {};
    const sep = "\n§§§\n";
    const joined = texts.join(sep);

    // 1) If running on Windows local Python server, prefer backend proxy (avoids browser CORS issues)
    const isStatic = Boolean(window.MIRA_STATIC_WEB_MODE) || location.protocol === "mira-app:" || location.hostname === "appassets.androidplatform.net";
    if (!isStatic && (location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
      try {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ texts, target: targetLang, source: "tr" }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.translations) return data.translations;
        }
      } catch {}
    }

    // 2) Direct browser/WebView translation endpoint (cached locally in localStorage)
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=tr&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(joined)}`;
      const res = await fetch(url);
      if (res.ok) {
        const arr = await res.json();
        const combined = Array.isArray(arr?.[0]) ? arr[0].map((seg) => seg?.[0] || "").join("") : "";
        const parts = combined.split(/\s*§§§\s*/);
        const out = {};
        if (parts.length === texts.length) {
          texts.forEach((src, idx) => {
            if (parts[idx] && parts[idx].trim()) out[src] = parts[idx].trim();
          });
          return out;
        }
      }
    } catch {}

    // Guvenlik: 3. taraf acik ceviri bellegi (MyMemory) gizlilik nedeniyle kaldirildi.
    return {};
  }

  async function flushOnlineQueue() {
    if (currentLang === "tr" || !pendingOnlineQueue.size) return;
    const langSnapshot = currentLang;
    const batch = [];
    let charBudget = 0;
    for (const item of [...pendingOnlineQueue]) {
      pendingOnlineQueue.delete(item);
      if (onlineCache[item]) continue;
      if (charBudget + item.length > 2600 && batch.length > 0) {
        pendingOnlineQueue.add(item);
        break;
      }
      batch.push(item);
      charBudget += item.length + 6;
    }
    if (!batch.length) return;
    const translated = await translateBatchOnline(batch, langSnapshot);
    if (langSnapshot !== currentLang) return;
    let added = 0;
    Object.entries(translated).forEach(([k, v]) => {
      if (v && v !== k) { onlineCache[k] = v; added += 1; }
    });
    if (added > 0) {
      saveOnlineCache(langSnapshot, onlineCache);
      applyTranslationsToDom(document.body);
    }
    if (pendingOnlineQueue.size > 0) {
      onlineFlushTimer = setTimeout(flushOnlineQueue, 450);
    }
  }

  function scheduleOnlineFlush() {
    clearTimeout(onlineFlushTimer);
    onlineFlushTimer = setTimeout(flushOnlineQueue, 320);
  }

  function applyTranslationsToDom(rootEl = document.body) {
    if (!rootEl || isApplying) return;
    isApplying = true;
    try {
      const exactMap = buildExactMap(currentLang);
      const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent || SKIP_TAGS.has(parent.tagName)) continue;
        if (parent.closest(SKIP_SELECTOR)) continue;
        const raw = node.nodeValue || "";
        if (!raw.trim()) continue;

        if (!origNodeMap.has(node)) origNodeMap.set(node, raw);
        const orig = origNodeMap.get(node);

        if (currentLang === "tr") {
          if (node.nodeValue !== orig) node.nodeValue = orig;
          continue;
        }

        const lead = (orig.match(/^\s*/) || [""])[0];
        const trail = (orig.match(/\s*$/) || [""])[0];
        const hit = lookupExact(orig, exactMap);
        if (hit) {
          const next = lead + hit + trail;
          if (node.nodeValue !== next) node.nodeValue = next;
        } else {
          const norm = orig.replace(/\s+/g, " ").trim();
          if (shouldQueueOnline(norm)) pendingOnlineQueue.add(norm);
        }
      }

      // Attributes: placeholder, title, aria-label
      rootEl.querySelectorAll("[placeholder], [title], [aria-label]").forEach((el) => {
        if (el.closest(SKIP_SELECTOR)) return;
        ["placeholder", "title", "aria-label"].forEach((attr) => {
          const val = el.getAttribute(attr);
          if (!val) return;
          const origAttr = "data-i18n-orig-" + attr;
          if (!el.hasAttribute(origAttr)) el.setAttribute(origAttr, val);
          const orig = el.getAttribute(origAttr);
          if (currentLang === "tr") {
            if (val !== orig) el.setAttribute(attr, orig);
            return;
          }
          const hit = lookupExact(orig, exactMap);
          if (hit) {
            if (val !== hit) el.setAttribute(attr, hit);
          } else if (shouldQueueOnline(orig)) {
            pendingOnlineQueue.add(orig.trim());
          }
        });
      });

      if (pendingOnlineQueue.size > 0) scheduleOnlineFlush();
    } finally {
      isApplying = false;
    }
  }

  function updateBadges() {
    const entry = findLangEntry(currentLang);
    const shortCode = entry.code.split("-")[0].toUpperCase();
    const hdrCode = document.getElementById("headerLangCode");
    if (hdrCode) hdrCode.textContent = shortCode;
    const setVal = document.getElementById("settingsCurrentLangName");
    if (setVal) setVal.textContent = `${entry.native} (${entry.code.toUpperCase()})`;
    const siteBtn = document.getElementById("siteLangCode");
    if (siteBtn) siteBtn.textContent = shortCode;
  }

  function setLanguage(code, persist = true) {
    const entry = findLangEntry(code);
    currentLang = entry.code;
    onlineCache = currentLang === "tr" ? {} : loadOnlineCache(currentLang);
    pendingOnlineQueue.clear();
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, currentLang); } catch {}
    }
    document.documentElement.lang = currentLang;
    document.documentElement.dir = entry.rtl ? "rtl" : "ltr";
    document.body.classList.toggle("rtl-layout", Boolean(entry.rtl));
    updateBadges();
    applyTranslationsToDom(document.body);
  }

  function t(trText) {
    if (currentLang === "tr") return trText;
    const exactMap = buildExactMap(currentLang);
    return lookupExact(trText, exactMap) || trText;
  }

  async function translateFreeText(text, targetCode = currentLang) {
    const clean = String(text || "").trim();
    if (!clean || targetCode === "tr") return clean;
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetCode)}&dt=t&q=${encodeURIComponent(clean)}`;
      const res = await fetch(url);
      if (res.ok) {
        const arr = await res.json();
        const combined = Array.isArray(arr?.[0]) ? arr[0].map((seg) => seg?.[0] || "").join("") : "";
        if (combined.trim()) return combined.trim();
      }
    } catch {}
    const map = await translateBatchOnline([clean], targetCode);
    return map[clean] || clean;
  }

  // ==================== SEARCHABLE LANGUAGE MODAL (105 LANGUAGES) ====================
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function ensureModalExists() {
    if (document.getElementById("langPickerModal")) return;
    const div = document.createElement("div");
    div.id = "langPickerModal";
    div.className = "sheet-backdrop hidden";
    div.setAttribute("data-no-i18n", "1");
    div.innerHTML = `
      <div class="sheet-card" style="max-height:86vh;display:flex;flex-direction:column;">
        <div class="sheet-handle"></div>
        <div class="panel-title-row" style="margin-bottom:8px;">
          <h3>🌐 Dil / Language (${(DATA.catalog || []).length})</h3>
          <button type="button" class="mini-btn" id="langModalCloseBtn">✕</button>
        </div>
        <input type="search" id="langSearchInput" class="text-input" style="margin-top:0;margin-bottom:8px;font-size:13.5px;" placeholder="Dil ara: Türkçe, English, Deutsch, العربية, 中文..." />
        <div class="lang-quick-row" id="langQuickRow"></div>
        <div class="lang-modal-list" id="langModalList"></div>
      </div>
    `;
    document.body.appendChild(div);

    div.addEventListener("click", (e) => {
      if (e.target === div) closeLanguageModal();
    });
    div.querySelector("#langModalCloseBtn")?.addEventListener("click", closeLanguageModal);
    div.querySelector("#langSearchInput")?.addEventListener("input", (e) => renderLanguageList(e.target.value));
  }

  function renderLanguageList(query = "") {
    const q = String(query || "").trim().toLowerCase();
    const listEl = document.getElementById("langModalList");
    const quickEl = document.getElementById("langQuickRow");
    if (!listEl) return;

    if (quickEl && !quickEl.dataset.built) {
      quickEl.dataset.built = "1";
      quickEl.innerHTML = POPULAR_CODES.map((c) => {
        const it = findLangEntry(c);
        return `<button type="button" class="lang-quick-pill" data-pick-lang="${escapeHtml(it.code)}">${escapeHtml(it.native)}</button>`;
      }).join("");
      quickEl.querySelectorAll("[data-pick-lang]").forEach((btn) => {
        btn.addEventListener("click", () => {
          setLanguage(btn.dataset.pickLang, true);
          closeLanguageModal();
          window.MiraUI?.showToast?.(`🌐 ${findLangEntry(currentLang).native}`);
        });
      });
    }

    const all = DATA.catalog || [];
    const filtered = all.filter((l) => {
      if (!q) return true;
      return `${l.native} ${l.tr} ${l.en} ${l.code}`.toLowerCase().includes(q);
    });

    const groups = [
      { key: "europe", title: "🇪🇺 Avrupa Dilleri (Çevrimdışı Hazır · 40)" },
      { key: "world", title: "🌍 Dünya Geneli En Çok Konuşulanlar (Çevrimdışı Hazır · 16)" },
      { key: "extended", title: "🌐 Diğer Dünya Dilleri (Çevrimiçi Otomatik Çeviri · 49)" },
    ];

    let html = "";
    groups.forEach((g) => {
      const items = filtered.filter((x) => x.group === g.key);
      if (!items.length) return;
      html += `<div class="lang-group-head">${g.title}</div>`;
      html += items.map((l) => {
        const active = l.code === currentLang;
        return `
          <button type="button" class="lang-item-btn ${active ? "active" : ""}" data-pick-lang="${escapeHtml(l.code)}">
            <div style="text-align:left;">
              <strong>${escapeHtml(l.native)}</strong>
              <span class="mini-muted" style="margin-left:6px;">${escapeHtml(l.en)} · ${escapeHtml(l.tr)}</span>
            </div>
            <span class="soft-badge">${active ? "✓" : escapeHtml(l.code.toUpperCase())}</span>
          </button>
        `;
      }).join("");
    });

    if (!html) {
      html = `<p class="mini-muted" style="text-align:center;padding:16px 0;">Eşleşen dil bulunamadı.</p>`;
    }
    listEl.innerHTML = html;
    listEl.querySelectorAll("[data-pick-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setLanguage(btn.dataset.pickLang, true);
        closeLanguageModal();
        const entry = findLangEntry(currentLang);
        window.MiraUI?.showToast?.(`🌐 ${entry.native} (${entry.offline ? "Çevrimdışı hazır" : "Çevrimiçi çeviri"})`);
      });
    });
  }

  function openLanguageModal() {
    ensureModalExists();
    renderLanguageList("");
    const modal = document.getElementById("langPickerModal");
    modal?.classList.remove("hidden");
    const inp = document.getElementById("langSearchInput");
    if (inp) { inp.value = ""; setTimeout(() => inp.focus(), 60); }
  }

  function closeLanguageModal() {
    document.getElementById("langPickerModal")?.classList.add("hidden");
  }

  function startObserver() {
    if (observer || typeof MutationObserver === "undefined") return;
    observer = new MutationObserver(() => {
      if (isApplying || currentLang === "tr") return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => applyTranslationsToDom(document.body), 45);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function init() {
    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch {}
    if (!saved) {
      const navLang = (navigator.language || "tr").trim();
      const matched = findLangEntry(navLang);
      saved = matched ? matched.code : "tr";
    }
    setLanguage(saved, false);
    startObserver();

    document.getElementById("headerLangBtn")?.addEventListener("click", openLanguageModal);
    document.getElementById("settingsOpenLangBtn")?.addEventListener("click", openLanguageModal);
    document.getElementById("siteLangBtn")?.addEventListener("click", openLanguageModal);
  }

  window.MiraI18n = {
    init,
    setLanguage,
    getLanguage: () => currentLang,
    getCatalog: () => DATA.catalog || [],
    t,
    translateFreeText,
    openModal: openLanguageModal,
    closeModal: closeLanguageModal,
    refreshDom: () => applyTranslationsToDom(document.body),
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
