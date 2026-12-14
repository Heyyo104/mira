(() => {
  "use strict";

  const BOOKMARK_KEY = "mira_article_bookmarks_v21";
  let state = {
    era: "all", query: "", onlySaved: false,
    articles: [...(window.MIRA_ARTICLES_LIBRARY || [])],
    cloudLoaded: false, openArticleId: null,
  };

  function $(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function loadBookmarks() {
    try { const arr = JSON.parse(localStorage.getItem(BOOKMARK_KEY) || "[]"); return new Set(Array.isArray(arr) ? arr : []); }
    catch { return new Set(); }
  }
  function toggleBookmark(id) {
    const bm = loadBookmarks();
    if (bm.has(id)) bm.delete(id); else bm.add(id);
    localStorage.setItem(BOOKMARK_KEY, JSON.stringify([...bm]));
    render();
  }

  async function tryFetchCloudArticles() {
    if (state.cloudLoaded || !window.MiraCloudSync?.supabaseRest) return;
    state.cloudLoaded = true;
    try {
      const rows = await window.MiraCloudSync.supabaseRest("mira_articles", {
        method: "GET",
        query: "select=*&order=year.desc,published_at.desc&limit=50",
        allowAnon: true,
      });
      if (Array.isArray(rows) && rows.length) {
        const existingIds = new Set(state.articles.map((a) => a.id));
        rows.forEach((r) => {
          if (!r?.id || existingIds.has(r.id)) return;
          state.articles.unshift({
            id: String(r.id), era: r.era || "current",
            eraLabel: r.era === "classic" ? `Tarihsel · ${r.year || ""}` : `Güncel · ${r.year || ""}`,
            category: r.category || "Araştırma", year: Number(r.year || 2026),
            readMinutes: Number(r.read_minutes || 3), title: String(r.title || ""),
            authors: String(r.authors || ""), journal: String(r.journal || ""),
            sourceUrl: String(r.source_url || ""), summary30s: String(r.summary_30s || ""),
            body: String(r.body || "").split(/\n\n+/).filter(Boolean),
            dailyTakeaway: String(r.daily_takeaway || ""),
          });
        });
        render();
      }
    } catch {}
  }

  function getFiltered() {
    const bm = loadBookmarks();
    const q = state.query.trim().toLowerCase();
    return state.articles.filter((a) => {
      if (state.onlySaved && !bm.has(a.id)) return false;
      if (state.era !== "all" && a.era !== state.era) return false;
      if (q) {
        const hay = `${a.title} ${a.authors} ${a.journal} ${a.category} ${a.summary30s} ${a.year}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render() {
    const root = $("adhdArticlesRoot");
    if (!root) return;
    const bm = loadBookmarks();
    const list = getFiltered();

    if (state.openArticleId) {
      const art = state.articles.find((a) => a.id === state.openArticleId);
      if (art) {
        const isSaved = bm.has(art.id);
        root.innerHTML = `
          <div class="panel-card article-reader-card">
            <div class="btn-row" style="justify-content:space-between;margin-bottom:10px;">
              <button type="button" class="light-pill-btn sm" id="articleBackBtn">← Tüm Makaleler</button>
              <button type="button" class="mini-btn" id="articleReaderSaveBtn">${isSaved ? "★ Kaydedildi" : "☆ Kaydet"}</button>
            </div>
            <div class="article-meta-row" style="margin-bottom:6px;">
              <span class="soft-badge">${escapeHtml(art.eraLabel)}</span>
              <span class="mini-muted">${escapeHtml(art.category)} · ${art.readMinutes} dk okuma</span>
            </div>
            <h3 class="article-reader-title">${escapeHtml(art.title)}</h3>
            <div class="mini-muted" style="margin-bottom:12px;">${escapeHtml(art.authors)} — <em>${escapeHtml(art.journal)}</em></div>
            <div class="article-tldr-box">
              <div class="tldr-label">⚡ 30 Saniyelik Hızlı Özet</div>
              <p>${escapeHtml(art.summary30s)}</p>
            </div>
            <div class="article-body">
              ${(Array.isArray(art.body) ? art.body : [art.body]).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
            </div>
            ${art.dailyTakeaway ? `
              <div class="article-takeaway-box">
                <div class="tldr-label">🎯 Günlük Hayata Yansıması</div>
                <p>${escapeHtml(art.dailyTakeaway)}</p>
              </div>
            ` : ""}
            ${/^https?:\/\//i.test(String(art.sourceUrl || "").trim()) ? `
              <div style="margin-top:12px;">
                <a class="light-pill-btn sm full-width" href="${escapeHtml(art.sourceUrl)}" target="_blank" rel="noopener noreferrer" style="display:block;text-align:center;text-decoration:none;">
                  🔗 Orijinal Akademik Kaynağı Aç
                </a>
              </div>
            ` : ""}
          </div>
        `;
        root.querySelector("#articleBackBtn")?.addEventListener("click", () => { state.openArticleId = null; render(); });
        root.querySelector("#articleReaderSaveBtn")?.addEventListener("click", () => toggleBookmark(art.id));
        return;
      }
      state.openArticleId = null;
    }

    root.innerHTML = `
      <div class="panel-card">
        <div class="panel-title-row">
          <h3>📚 DEHB Bilimsel Kütüphanesi</h3>
          <span class="soft-badge">${state.articles.length} Makale</span>
        </div>
        <p class="mini-muted" style="margin-bottom:10px;">
          1902'deki ilk klinik kayıtlardan 2026 güncel meta-analizlerine kadar hakemli DEHB araştırmaları. Çevrimdışı da okunabilir.
        </p>
        <input type="search" id="articleSearchInput" class="text-input" style="margin-top:0;margin-bottom:10px;font-size:13px;" placeholder="Makale, yazar, yıl veya konu ara (örn. dopamin, 2026, Barkley)..." value="${escapeHtml(state.query)}" />
        <div class="filter-row" style="margin-bottom:4px;">
          <button type="button" class="filter-pill ${state.era === "all" && !state.onlySaved ? "active" : ""}" data-art-era="all">Tümü</button>
          <button type="button" class="filter-pill ${state.era === "current" && !state.onlySaved ? "active" : ""}" data-art-era="current">Güncel (2025–2026)</button>
          <button type="button" class="filter-pill ${state.era === "classic" && !state.onlySaved ? "active" : ""}" data-art-era="classic">Tarihsel / Temel</button>
          <button type="button" class="filter-pill ${state.era === "turkey" && !state.onlySaved ? "active" : ""}" data-art-era="turkey">Türkiye</button>
          <button type="button" class="filter-pill ${state.onlySaved ? "active" : ""}" id="artSavedFilterBtn">★ Kayıtlı (${bm.size})</button>
        </div>
      </div>

      <div class="articles-grid">
        ${list.length ? list.map((a) => `
          <article class="panel-card article-card" data-open-article="${escapeHtml(a.id)}">
            <div class="article-meta-row">
              <span class="soft-badge ${a.era === "current" ? "badge-current" : ""}">${escapeHtml(a.eraLabel)}</span>
              <span class="mini-muted">${escapeHtml(a.category)} · ${a.readMinutes} dk</span>
              <button type="button" class="article-bm-btn" data-bm-id="${escapeHtml(a.id)}" aria-label="Kaydet">${bm.has(a.id) ? "★" : "☆"}</button>
            </div>
            <h4 class="article-card-title">${escapeHtml(a.title)}</h4>
            <p class="article-card-summary">${escapeHtml(a.summary30s)}</p>
            <div class="article-card-foot">
              <span class="mini-muted">${escapeHtml(a.journal)}</span>
              <span class="article-read-cta">Oku →</span>
            </div>
          </article>
        `).join("") : `
          <div class="panel-card"><p class="mini-muted" style="text-align:center;padding:12px 0;">Aramana uygun makale bulunamadı.</p></div>
        `}
      </div>
    `;

    root.querySelector("#articleSearchInput")?.addEventListener("input", (e) => {
      state.query = e.target.value; render();
      const inp = $("articleSearchInput");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    root.querySelectorAll("[data-art-era]").forEach((btn) => {
      btn.addEventListener("click", () => { state.onlySaved = false; state.era = btn.dataset.artEra; render(); });
    });
    root.querySelector("#artSavedFilterBtn")?.addEventListener("click", () => { state.onlySaved = !state.onlySaved; render(); });
    root.querySelectorAll("[data-bm-id]").forEach((btn) => {
      btn.addEventListener("click", (e) => { e.stopPropagation(); toggleBookmark(btn.dataset.bmId); });
    });
    root.querySelectorAll("[data-open-article]").forEach((card) => {
      card.addEventListener("click", () => { state.openArticleId = card.dataset.openArticle; render(); });
    });
  }

  window.MiraArticles = { init() { render(); tryFetchCloudArticles(); }, render };
})();
