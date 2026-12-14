(() => {
  "use strict";

  const OUTBOX_KEY = "mira_feedback_outbox_v28";
  const SENT_KEY = "mira_feedback_sent_v28";
  const APP_VERSION = "2.11.0";

  function $(id) { return document.getElementById(id); }

  function detectPlatform() {
    try {
      const br = window.MiraNativeBridge || window.MiraAndroidBridge;
      if (br && typeof br.getPlatform === "function") return String(br.getPlatform() || "android");
      if (br) return "android";
    } catch {}
    if (window.MIRA_STATIC_WEB_MODE) return "web_pwa";
    if (location.hostname === "127.0.0.1" || location.hostname === "localhost") return "windows_pc";
    return "web";
  }

  function loadJson(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? fallback; } catch { return fallback; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function updateOutboxBadge() {
    const outbox = loadJson(OUTBOX_KEY, []);
    const el = $("fbOutboxStatus");
    if (!el) return;
    if (outbox.length > 0) {
      el.textContent = `${outbox.length} rapor çevrimdışı kuyrukta bekliyor — internet/bulut hazır olduğunda otomatik gönderilecek.`;
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  }

  async function sendOneToCloud(item) {
    if (!window.MiraCloudSync?.supabaseRest) throw new Error("Bulut modülü hazır değil.");
    const user = await window.MiraCloudSync.getCurrentUser().catch(() => ({ logged_in: false }));
    if (!user?.logged_in || !user?.user_id) {
      throw new Error("Spam koruması gereği rapor göndermek için önce bulut hesabına giriş yapmalısın.");
    }
    const payload = {
      user_id: user.user_id,
      kind: item.kind,
      subject: item.subject,
      message: item.message,
      contact_info: item.contact_info || "",
      platform: item.platform,
      app_version: item.app_version,
    };
    await window.MiraCloudSync.supabaseRest("mira_feedback_reports", {
      method: "POST",
      body: payload,
      prefer: "return=minimal",
      allowAnon: false,
    });
  }

  async function flushOutbox(silent = true) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const outbox = loadJson(OUTBOX_KEY, []);
    if (!outbox.length) return;
    const remaining = [];
    let sentCount = 0;
    for (const item of outbox) {
      try {
        await sendOneToCloud(item);
        sentCount += 1;
        const sent = loadJson(SENT_KEY, []);
        sent.unshift({ ...item, sent_at: new Date().toISOString() });
        saveJson(SENT_KEY, sent.slice(0, 20));
      } catch {
        remaining.push(item);
      }
    }
    saveJson(OUTBOX_KEY, remaining);
    updateOutboxBadge();
    if (!silent && sentCount > 0) {
      window.MiraUI?.showToast?.(`${sentCount} bekleyen rapor geliştiriciye iletildi ✓`);
    }
  }

  async function handleSubmit() {
    const kind = $("fbKindSelect")?.value || "bug";
    const subject = ($("fbSubjectInput")?.value || "").trim().slice(0, 120);
    const message = ($("fbMessageInput")?.value || "").trim().slice(0, 2000);
    const contact_info = ($("fbContactInput")?.value || "").trim().slice(0, 120);

    if (subject.length < 3) {
      window.MiraUI?.showToast?.("Lütfen kısa bir başlık yaz (en az 3 karakter).");
      return;
    }
    if (message.length < 8) {
      window.MiraUI?.showToast?.("Lütfen sorunu veya isteğini birkaç kelimeyle açıkla.");
      return;
    }

    const item = {
      kind: ["bug", "feature", "other"].includes(kind) ? kind : "other",
      subject,
      message,
      contact_info,
      platform: detectPlatform(),
      app_version: APP_VERSION,
      created_at: new Date().toISOString(),
    };

    const btn = $("fbSubmitBtn");
    if (btn) { btn.disabled = true; btn.textContent = "Gönderiliyor..."; }
    try {
      await sendOneToCloud(item);
      const sent = loadJson(SENT_KEY, []);
      sent.unshift({ ...item, sent_at: new Date().toISOString() });
      saveJson(SENT_KEY, sent.slice(0, 20));
      if ($("fbSubjectInput")) $("fbSubjectInput").value = "";
      if ($("fbMessageInput")) $("fbMessageInput").value = "";
      window.MiraUI?.showToast?.("Raporun / isteğin geliştiriciye iletildi — teşekkürler ✓");
    } catch {
      const outbox = loadJson(OUTBOX_KEY, []);
      outbox.push(item);
      saveJson(OUTBOX_KEY, outbox.slice(-20));
      if ($("fbSubjectInput")) $("fbSubjectInput").value = "";
      if ($("fbMessageInput")) $("fbMessageInput").value = "";
      updateOutboxBadge();
      window.MiraUI?.showToast?.("Şu an gönderilemedi — kuyruğa kaydedildi, bağlantı kurulunca otomatik iletilecek.");
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "📩 Geliştiriciye Gönder"; }
    }
  }

  async function copyFormattedReport() {
    const kind = $("fbKindSelect")?.value || "bug";
    const subject = ($("fbSubjectInput")?.value || "").trim() || "(Başlık yok)";
    const message = ($("fbMessageInput")?.value || "").trim() || "(Açıklama yok)";
    const contact = ($("fbContactInput")?.value || "").trim();
    const txt = `[MİRA v${APP_VERSION} · ${detectPlatform()} · ${kind}]\nKonu: ${subject}\n${contact ? "İletişim: " + contact + "\n" : ""}\n${message}`;
    try {
      await navigator.clipboard.writeText(txt);
      window.MiraUI?.showToast?.("Rapor metni panoya kopyalandı ✓");
    } catch {
      window.MiraUI?.showToast?.("Panoya kopyalanamadı.");
    }
  }

  function init() {
    $("fbSubmitBtn")?.addEventListener("click", handleSubmit);
    $("fbCopyBtn")?.addEventListener("click", copyFormattedReport);
    updateOutboxBadge();
    setTimeout(() => flushOutbox(true), 4500);
    window.addEventListener("online", () => flushOutbox(false));
  }

  window.MiraFeedback = { init, flushOutbox };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
