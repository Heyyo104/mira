(() => {
  "use strict";

  const NEXT_AT_KEY = "mira_creator_sup_next_v25";
  const NEVER_KEY = "mira_creator_sup_never_v25";
  const SITE_PILL_HIDE_UNTIL_KEY = "mira_site_sup_pill_hide_v25";

  function getCfg() {
    const raw = window.MIRA_CREATOR_SUPPORT || {};
    const bmc = String(raw.buyMeACoffeeUrl || "").trim();
    const sec = String(raw.secondaryUrl || "").trim();
    const days = Math.max(1, Number(raw.intervalDays || 7));
    return {
      bmcUrl: /^https?:\/\//i.test(bmc) ? bmc : "",
      secUrl: /^https?:\/\//i.test(sec) ? sec : "",
      secLabel: String(raw.secondaryLabel || "Alternatif Destek").trim(),
      intervalMs: days * 86400000,
    };
  }

  function isLandingSite() {
    return !document.getElementById("tab-home") && Boolean(document.querySelector("footer"));
  }

  function notify(msg) {
    if (window.MiraUI?.showToast) {
      window.MiraUI.showToast(msg);
      return;
    }
    let toast = document.getElementById("miraCreatorToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "miraCreatorToast";
      toast.className = "creator-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(notify._t);
    notify._t = setTimeout(() => toast.classList.remove("show"), 3600);
  }

  function snoozeDays(days) {
    try {
      localStorage.setItem(NEXT_AT_KEY, String(Date.now() + Math.max(1, days) * 86400000));
    } catch {}
  }

  function dismissForever() {
    try {
      localStorage.setItem(NEVER_KEY, "1");
    } catch {}
  }

  function openSupportLink(url, fallbackNoteEl) {
    if (url) {
      snoozeDays(30);
      closePopup();
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    const msg = "Buy Me a Coffee destek sayfam çok yakında açılıyor. Şimdilik MİRA'yı ücretsiz kullanıp çevrenle paylaşarak destek olabilirsin.";
    if (fallbackNoteEl) {
      fallbackNoteEl.textContent = msg;
      fallbackNoteEl.classList.remove("hidden");
    }
    notify(msg);
  }

  function closePopup() {
    document.getElementById("creatorSupportModal")?.classList.add("hidden");
  }

  function ensureModal() {
    let modal = document.getElementById("creatorSupportModal");
    if (modal) return modal;
    const cfg = getCfg();

    modal = document.createElement("div");
    modal.id = "creatorSupportModal";
    modal.className = "creator-sup-backdrop hidden";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "creatorSupTitle");

    modal.innerHTML = `
      <div class="creator-sup-card">
        <div class="creator-sup-head">
          <div class="creator-sup-badge-wrap">
            <span class="creator-sup-icon">☕</span>
            <div>
              <h3 id="creatorSupTitle">Bağımsız Geliştiriciye Destek</h3>
              <span class="creator-sup-tag">${cfg.bmcUrl ? "Reklamsız · Gizlilik Odaklı" : "Buy Me a Coffee · Yakında"}</span>
            </div>
          </div>
          <button type="button" class="creator-sup-x" id="creatorSupCloseX" aria-label="Kapat" title="Kapat">✕</button>
        </div>
        <p class="creator-sup-text">
          MİRA'yı tek başıma, reklamsız ve <strong>kimsenin verisini satmadan</strong> geliştiriyorum. Uygulama günlük hayatında işine yarıyorsa sunucu ve geliştirme giderlerine dilediğin tutarda katkıda bulunabilirsin. Destek olmadan da tüm özellikler tamamen ücretsiz kalır.
        </p>
        <p class="creator-sup-coming hidden" id="creatorSupComingNote"></p>
        <div class="creator-sup-actions">
          <button type="button" class="creator-sup-bmc-btn" id="creatorSupBmcBtn">☕ Buy Me a Coffee ile Destek Ol</button>
          ${cfg.secUrl ? `<button type="button" class="creator-sup-sec-btn" id="creatorSupSecBtn">${cfg.secLabel}</button>` : ""}
        </div>
        <div class="creator-sup-foot">
          <button type="button" class="creator-sup-link" id="creatorSupLaterBtn">7 gün sonra hatırlat</button>
          <button type="button" class="creator-sup-link muted" id="creatorSupNeverBtn">Bir daha gösterme</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const comingNote = modal.querySelector("#creatorSupComingNote");

    const closeAndSnooze = () => {
      snoozeDays(getCfg().intervalMs / 86400000);
      closePopup();
    };

    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeAndSnooze();
    });
    modal.querySelector("#creatorSupCloseX")?.addEventListener("click", closeAndSnooze);
    modal.querySelector("#creatorSupLaterBtn")?.addEventListener("click", closeAndSnooze);
    modal.querySelector("#creatorSupNeverBtn")?.addEventListener("click", () => {
      dismissForever();
      closePopup();
      notify("Anlaşıldı — bu hatırlatma bir daha açılmayacak. İstediğinde Ayarlar'dan ulaşabilirsin.");
    });
    modal.querySelector("#creatorSupBmcBtn")?.addEventListener("click", () => {
      openSupportLink(getCfg().bmcUrl, comingNote);
    });
    modal.querySelector("#creatorSupSecBtn")?.addEventListener("click", () => {
      openSupportLink(getCfg().secUrl, comingNote);
    });

    return modal;
  }

  function openModal() {
    const modal = ensureModal();
    modal.querySelector("#creatorSupComingNote")?.classList.add("hidden");
    modal.classList.remove("hidden");
    window.MiraI18n?.refreshDom?.();
  }

  function initSettingsCard() {
    const badge = document.getElementById("settingsCreatorBadge");
    const bmcBtn = document.getElementById("settingsCreatorBmcBtn");
    const secBtn = document.getElementById("settingsCreatorSecBtn");
    const noteEl = document.getElementById("settingsCreatorComingNote");
    if (!bmcBtn) return;

    const cfg = getCfg();
    if (badge) badge.textContent = cfg.bmcUrl ? "Reklamsız · Ücretsiz" : "Buy Me a Coffee · Yakında";
    if (secBtn) {
      if (cfg.secUrl) {
        secBtn.textContent = cfg.secLabel;
        secBtn.classList.remove("hidden");
        secBtn.addEventListener("click", () => openSupportLink(cfg.secUrl, noteEl));
      } else {
        secBtn.classList.add("hidden");
      }
    }
    bmcBtn.addEventListener("click", () => openSupportLink(cfg.bmcUrl, noteEl));
  }

  function initLandingCornerPill() {
    if (!isLandingSite()) return;

    // Bind optional footer link if present
    document.getElementById("footerCreatorSupportLink")?.addEventListener("click", (e) => {
      e.preventDefault();
      openModal();
    });

    let hideUntil = 0;
    try { hideUntil = Number(localStorage.getItem(SITE_PILL_HIDE_UNTIL_KEY) || 0); } catch {}
    if (Date.now() < hideUntil) return;

    if (document.getElementById("siteSupportCornerPill")) return;
    const pill = document.createElement("div");
    pill.id = "siteSupportCornerPill";
    pill.className = "site-sup-corner";
    pill.innerHTML = `
      <button type="button" class="site-sup-open" id="siteSupOpenBtn">☕ Destek Ol</button>
      <button type="button" class="site-sup-close" id="siteSupDismissBtn" aria-label="Gizle" title="Gizle">✕</button>
    `;
    document.body.appendChild(pill);

    pill.querySelector("#siteSupOpenBtn")?.addEventListener("click", openModal);
    pill.querySelector("#siteSupDismissBtn")?.addEventListener("click", () => {
      try {
        localStorage.setItem(SITE_PILL_HIDE_UNTIL_KEY, String(Date.now() + getCfg().intervalMs));
      } catch {}
      pill.remove();
    });
  }

  function scheduleWeeklyAppReminder() {
    if (isLandingSite()) return;
    try {
      if (localStorage.getItem(NEVER_KEY) === "1") return;
      const nextAt = Number(localStorage.getItem(NEXT_AT_KEY) || 0);
      if (Date.now() < nextAt) return;
    } catch {}

    // Gentle delay so app UI settles first; never overlap onboarding or PIN gate
    setTimeout(() => {
      const onboardingOpen = !document.getElementById("onboardingSheet")?.classList.contains("hidden");
      const pinGateOpen = !document.getElementById("lanAuthSheet")?.classList.contains("hidden");
      if (onboardingOpen || pinGateOpen) return;
      openModal();
    }, 2200);
  }

  function init() {
    initSettingsCard();
    initLandingCornerPill();
    scheduleWeeklyAppReminder();
  }

  window.MiraCreatorSupport = {
    init,
    openModal,
    closeModal: closePopup,
    getConfig: getCfg,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
