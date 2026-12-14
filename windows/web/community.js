(() => {
  "use strict";

  const AVATAR_COLORS = ["#9F82F5", "#5B8DEF", "#E879B9", "#F59E0B", "#10B981", "#EF4444", "#141418"];
  const FORUM_CATEGORIES = ["Genel", "Odak & Ders", "İş & Kariyer", "Tedavi & Terapi", "İlişkiler"];

  let state = {
    seg: "feed",
    user: null,
    myProfile: null,
    profilesById: new Map(),
    blockedUserIds: new Set(),
    forums: [],
    joinedForumIds: new Set(),
    posts: [],
    likedPostIds: new Set(),
    feedFilter: "all",
    activeForumId: null,
    activeThreadPost: null,
    threadReplies: [],
    activeProfileUserId: null,
    activeProfilePosts: [],
    forumSearch: "",
    forumCatFilter: "Tümü",
    showCreateForum: false,
    showEditProfile: false,
    draftAvatarUrl: null,
    dmMessages: [],
    activeDmPartnerId: null,
    dmSearchQuery: "",
    dmSearchResults: [],
    loading: false,
    error: "",
  };
  let _dmPollTimer = null;

  function $(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function formatPostText(text) {
    return escapeHtml(text)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="comm-ext-link">$1</a>')
      .replace(/(#[a-zA-Z0-9_çğıöşüÇĞİÖŞÜ]+)/g, '<span class="comm-hashtag">$1</span>')
      .replace(/\n/g, "<br/>");
  }
  function isSafeAvatarUrl(url) {
    const s = String(url || "").trim();
    return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
  }
  function relTime(iso) {
    const ms = Date.now() - Date.parse(iso || "");
    if (Number.isNaN(ms) || ms < 45000) return "az önce";
    const mins = Math.floor(ms / 60000);
    if (mins < 60) return `${mins} dk`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs} sa`;
    const days = Math.floor(hrs / 24);
    if (days < 14) return `${days} g`;
    return new Date(iso).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
  }
  function slugify(str) {
    const map = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", İ: "i", Ö: "o", Ş: "s", Ü: "u" };
    return String(str || "").replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => map[ch] || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 38);
  }
  function sanitizeHandle(raw) {
    const map = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u", Ç: "c", Ğ: "g", İ: "i", Ö: "o", Ş: "s", Ü: "u" };
    return String(raw || "").replace(/[çğıöşüÇĞİÖŞÜ]/g, (ch) => map[ch] || "").toLowerCase().replace(/[^a-z0-9_]+/g, "").slice(0, 22);
  }
  function compressProfilePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        reject(new Error("Lütfen geçerli bir fotoğraf dosyası (JPG, PNG, WebP) seç."));
        return;
      }
      if (file.size > 12 * 1024 * 1024) {
        reject(new Error("Fotoğraf boyutu 12 MB'den küçük olmalı."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Fotoğraf okunamadı."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Fotoğraf işlenemedi."));
        img.onload = () => {
          try {
            const size = 180;
            const canvas = document.createElement("canvas");
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext("2d");
            const side = Math.min(img.width, img.height);
            const sx = Math.max(0, (img.width - side) / 2);
            const sy = Math.max(0, (img.height - side) / 2);
            ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
            let dataUrl = canvas.toDataURL("image/jpeg", 0.80);
            if (dataUrl.length > 52000) dataUrl = canvas.toDataURL("image/jpeg", 0.62);
            if (dataUrl.length > 62000) dataUrl = canvas.toDataURL("image/jpeg", 0.45);
            if (dataUrl.length > 64500) {
              reject(new Error("Fotoğraf sıkıştırılamadı; daha sade bir görsel dene."));
              return;
            }
            resolve(dataUrl);
          } catch {
            reject(new Error("Fotoğraf kırpılırken hata oluştu."));
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function api(table, opts) { return window.MiraCloudSync.supabaseRest(table, opts); }
  function getProfile(uid) {
    if (!uid) return { display_name: "MİRA Üyesi", handle: "uye", bio: "", avatar_color: "#9F82F5", avatar_url: "" };
    return state.profilesById.get(uid) || { user_id: uid, display_name: "MİRA Üyesi", handle: `uye_${String(uid).slice(0, 5)}`, bio: "", avatar_color: "#9F82F5", avatar_url: "" };
  }
  async function fetchProfilesFor(userIds) {
    const missing = [...new Set((userIds || []).filter((id) => id && !state.profilesById.has(id)))];
    if (!missing.length) return;
    try {
      const inList = missing.map((id) => encodeURIComponent(id)).join(",");
      const rows = await api("mira_profiles", { method: "GET", query: `select=*&user_id=in.(${inList})` });
      (rows || []).forEach((p) => { if (p?.user_id) state.profilesById.set(p.user_id, p); });
    } catch {}
  }
  async function ensureMyProfile() {
    if (!state.user?.user_id) return null;
    const uid = state.user.user_id;
    const rows = await api("mira_profiles", { method: "GET", query: `select=*&user_id=eq.${encodeURIComponent(uid)}&limit=1` });
    if (Array.isArray(rows) && rows.length) {
      state.myProfile = rows[0]; state.profilesById.set(uid, rows[0]); return rows[0];
    }
    // Privacy guard: NEVER derive public @handle or display_name from private email, phone, or private_username!
    const pubName = String(state.user.public_display_name || "").trim();
    const displayName = (pubName || "MİRA Üyesi").slice(0, 48);
    const handleBase = sanitizeHandle(pubName) || "mira";
    const handle = `${handleBase.slice(0, 15)}_${Math.floor(1000 + Math.random() * 8999)}`;
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const created = await api("mira_profiles", {
      method: "POST",
      body: { user_id: uid, handle, display_name: displayName, bio: "", avatar_color: color, avatar_url: "" },
      prefer: "return=representation",
    });
    const prof = Array.isArray(created) ? created[0] : created;
    if (prof?.user_id) { state.myProfile = prof; state.profilesById.set(uid, prof); }
    return prof;
  }
  async function loadBlockedUsers() {
    try {
      const rows = await api("mira_user_blocks", {
        method: "GET",
        query: `select=blocked_id&blocker_id=eq.${encodeURIComponent(state.user.user_id)}`,
      });
      state.blockedUserIds = new Set((rows || []).map((r) => r.blocked_id).filter(Boolean));
      if (state.blockedUserIds.size) await fetchProfilesFor([...state.blockedUserIds]);
    } catch {
      state.blockedUserIds = new Set();
    }
  }
  async function blockUser(targetUid) {
    if (!targetUid || targetUid === state.user?.user_id) return;
    const target = getProfile(targetUid);
    if (!confirm(`@${target.handle} kullanıcısını engellemek istiyor musun? Artık sana özel mesaj atamayacak ve paylaşımları akışında gizlenecek.`)) return;
    try {
      await api("mira_user_blocks", {
        method: "POST",
        body: { blocker_id: state.user.user_id, blocked_id: targetUid },
        prefer: "return=minimal",
      });
      state.blockedUserIds.add(targetUid);
      if (state.activeDmPartnerId === targetUid) state.activeDmPartnerId = null;
      if (state.activeThreadPost?.author_id === targetUid) state.activeThreadPost = null;
      window.MiraUI?.showToast?.(`@${target.handle} engellendi.`);
      render();
    } catch (err) {
      window.MiraUI?.showToast?.(err.message || "Engelleme işlemi tamamlanamadı.");
    }
  }
  async function unblockUser(targetUid) {
    if (!targetUid) return;
    const target = getProfile(targetUid);
    try {
      await api("mira_user_blocks", {
        method: "DELETE",
        query: `blocker_id=eq.${encodeURIComponent(state.user.user_id)}&blocked_id=eq.${encodeURIComponent(targetUid)}`,
        prefer: "return=minimal",
      });
      state.blockedUserIds.delete(targetUid);
      window.MiraUI?.showToast?.(`@${target.handle} engeli kaldırıldı ✓`);
      render();
    } catch (err) {
      window.MiraUI?.showToast?.(err.message || "Engel kaldırılamadı.");
    }
  }

  async function loadForumsAndMemberships() {
    const [forums, memberships] = await Promise.all([
      api("mira_forums", { method: "GET", query: "select=*&order=is_official.desc,members_count.desc,created_at.desc&limit=100" }),
      api("mira_forum_members", { method: "GET", query: `select=forum_id,role&user_id=eq.${encodeURIComponent(state.user.user_id)}` }),
    ]);
    state.forums = Array.isArray(forums) ? forums : [];
    state.joinedForumIds = new Set((memberships || []).map((m) => m.forum_id));
  }
  async function loadPosts(forumId = null) {
    const query = forumId
      ? `select=*&forum_id=eq.${encodeURIComponent(forumId)}&parent_id=is.null&order=created_at.desc&limit=60`
      : "select=*&parent_id=is.null&order=created_at.desc&limit=60";
    const rows = await api("mira_posts", { method: "GET", query });
    state.posts = Array.isArray(rows) ? rows : [];
    await fetchProfilesFor(state.posts.map((p) => p.author_id));
    if (state.posts.length) {
      const ids = state.posts.map((p) => encodeURIComponent(p.id)).join(",");
      const likes = await api("mira_post_likes", {
        method: "GET", query: `select=post_id&user_id=eq.${encodeURIComponent(state.user.user_id)}&post_id=in.(${ids})`,
      }).catch(() => []);
      state.likedPostIds = new Set((likes || []).map((l) => l.post_id));
    } else state.likedPostIds = new Set();
  }
  async function openUserProfile(uid) {
    if (!uid) return;
    state.activeProfileUserId = uid;
    state.activeThreadPost = null;
    state.loading = true;
    render();
    try {
      const [profRows, postRows] = await Promise.all([
        api("mira_profiles", { method: "GET", query: `select=*&user_id=eq.${encodeURIComponent(uid)}&limit=1` }),
        api("mira_posts", { method: "GET", query: `select=*&author_id=eq.${encodeURIComponent(uid)}&parent_id=is.null&order=created_at.desc&limit=30` }),
      ]);
      if (Array.isArray(profRows) && profRows[0]) state.profilesById.set(uid, profRows[0]);
      state.activeProfilePosts = Array.isArray(postRows) ? postRows : [];
    } catch (err) {
      state.activeProfilePosts = [];
      window.MiraUI?.showToast?.(err.message || "Profil yüklenemedi.");
    } finally {
      state.loading = false;
      render();
    }
  }
  async function loadThread(post) {
    state.activeThreadPost = post;
    const rows = await api("mira_posts", { method: "GET", query: `select=*&parent_id=eq.${encodeURIComponent(post.id)}&order=created_at.asc&limit=100` });
    state.threadReplies = Array.isArray(rows) ? rows : [];
    await fetchProfilesFor([post.author_id, ...state.threadReplies.map((r) => r.author_id)]);
    render();
  }
  async function loadDms(silent = false) {
    if (!state.user?.user_id) return;
    const uid = encodeURIComponent(state.user.user_id);
    try {
      const rows = await api("mira_dm_messages", {
        method: "GET", query: `select=*&or=(sender_id.eq.${uid},recipient_id.eq.${uid})&order=created_at.desc&limit=150`,
      });
      state.dmMessages = Array.isArray(rows) ? rows : [];
      const partnerIds = [];
      state.dmMessages.forEach((m) => {
        if (m.sender_id !== state.user.user_id) partnerIds.push(m.sender_id);
        if (m.recipient_id !== state.user.user_id) partnerIds.push(m.recipient_id);
      });
      if (state.activeDmPartnerId) partnerIds.push(state.activeDmPartnerId);
      await fetchProfilesFor(partnerIds);
      if (state.activeDmPartnerId) {
        const unread = state.dmMessages.some((m) => m.sender_id === state.activeDmPartnerId && m.recipient_id === state.user.user_id && !m.read_at);
        if (unread) {
          api("mira_dm_messages", {
            method: "PATCH",
            query: `sender_id=eq.${encodeURIComponent(state.activeDmPartnerId)}&recipient_id=eq.${uid}&read_at=is.null`,
            body: { read_at: new Date().toISOString() }, prefer: "return=minimal",
          }).catch(() => {});
          state.dmMessages.forEach((m) => {
            if (m.sender_id === state.activeDmPartnerId && m.recipient_id === state.user.user_id && !m.read_at) m.read_at = new Date().toISOString();
          });
        }
      }
      if (!silent) render();
      else if (state.seg === "dms" && $("tab-community")?.classList.contains("active")) render();
    } catch (err) {
      if (!silent) { state.error = err.message || "Mesajlar yüklenemedi."; render(); }
    }
  }
  function startDmPolling() {
    stopDmPolling();
    _dmPollTimer = setInterval(() => {
      if (state.seg === "dms" && $("tab-community")?.classList.contains("active") && state.user?.logged_in) loadDms(true);
    }, 8000);
  }
  function stopDmPolling() { if (_dmPollTimer) { clearInterval(_dmPollTimer); _dmPollTimer = null; } }

  async function refreshAll() {
    if (!window.MiraCloudSync?.getCurrentUser) return;
    state.loading = true; state.error = ""; render();
    try {
      state.user = await window.MiraCloudSync.getCurrentUser();
      if (!state.user?.logged_in || !state.user?.user_id) { state.loading = false; render(); return; }
      await ensureMyProfile();
      await Promise.all([loadBlockedUsers(), loadForumsAndMemberships()]);
      if (state.seg === "dms") { await loadDms(true); startDmPolling(); }
      else { stopDmPolling(); await loadPosts(state.seg === "forums" ? state.activeForumId : null); }
    } catch (err) {
      state.error = err.message || "Topluluk verileri yüklenemedi. Supabase şemasının güncel (v2.2) olduğundan emin ol.";
    } finally { state.loading = false; render(); }
  }

  function forumById(fid) { return state.forums.find((f) => f.id === fid) || null; }

  function renderAvatar(profile, size = "md", clickableUid = null) {
    const clickAttr = clickableUid ? ` data-open-profile="${escapeHtml(clickableUid)}" role="button" tabindex="0"` : "";
    const clickCls = clickableUid ? " comm-clickable" : "";
    if (isSafeAvatarUrl(profile?.avatar_url)) {
      return `<img class="comm-avatar-img ${size}${clickCls}" src="${escapeHtml(profile.avatar_url)}" alt="${escapeHtml(profile.display_name || "Profil")}"${clickAttr} />`;
    }
    const ch = (profile?.display_name || profile?.handle || "M").trim().charAt(0).toUpperCase();
    return `<div class="comm-avatar ${size}${clickCls}" style="background:${escapeHtml(profile?.avatar_color || "#9F82F5")};"${clickAttr}>${escapeHtml(ch)}</div>`;
  }

  function renderPostCard(p, opts = {}) {
    const author = getProfile(p.author_id);
    const forum = p.forum_id ? forumById(p.forum_id) : null;
    const liked = state.likedPostIds.has(p.id);
    const isMine = p.author_id === state.user?.user_id;
    const isReply = Boolean(opts.isReply);
    return `
      <div class="panel-card comm-post-card ${isReply ? "comm-reply-card" : ""}">
        <div class="comm-post-head">
          ${renderAvatar(author, "sm", p.author_id)}
          <div style="flex:1;min-width:0;">
            <div class="comm-author-line">
              <strong class="comm-author-name comm-clickable" data-open-profile="${escapeHtml(p.author_id)}">${escapeHtml(author.display_name)}</strong>
              <span class="mini-muted comm-clickable" data-open-profile="${escapeHtml(p.author_id)}">@${escapeHtml(author.handle)}</span>
              <span class="mini-muted">· ${relTime(p.created_at)}</span>
            </div>
            ${forum && !opts.hideForumBadge ? `<button type="button" class="comm-forum-chip" data-open-forum="${escapeHtml(forum.id)}"># ${escapeHtml(forum.name)}</button>` : ""}
          </div>
          ${!isMine ? `
            <div style="display:flex;gap:4px;">
              <button type="button" class="mini-btn" data-dm-user="${escapeHtml(p.author_id)}" title="Özel Mesaj">✉️</button>
              <button type="button" class="mini-btn danger" data-block-user="${escapeHtml(p.author_id)}" title="Kullanıcıyı Engelle">🚫</button>
            </div>
          ` : `<button type="button" class="mini-btn danger" data-del-post="${escapeHtml(p.id)}" title="Sil">🗑️</button>`}
        </div>
        <div class="comm-post-body">${formatPostText(p.content)}</div>
        ${!isReply ? `
          <div class="comm-post-actions">
            <button type="button" class="comm-act-btn ${liked ? "liked" : ""}" data-like-post="${escapeHtml(p.id)}">${liked ? "❤️" : "🤍"} <span>${p.likes_count || 0}</span></button>
            <button type="button" class="comm-act-btn" data-open-thread="${escapeHtml(p.id)}">💬 <span>${p.replies_count || 0} Yanıt</span></button>
            <button type="button" class="comm-act-btn" data-translate-post="${escapeHtml(p.id)}" title="Bu gönderiyi seçili diline çevir">🌐</button>
            ${!isMine ? `<button type="button" class="comm-act-btn" data-report-post="${escapeHtml(p.id)}" style="margin-left:auto;">🚩 Bildir</button>` : ""}
          </div>
        ` : ""}
      </div>
    `;
  }

  function getUnreadDmCount() {
    if (!state.user?.user_id) return 0;
    return state.dmMessages.filter((m) =>
      m.recipient_id === state.user.user_id
      && !m.read_at
      && !state.blockedUserIds.has(m.sender_id)
    ).length;
  }

  function renderLoggedOutGate(root) {
    root.innerHTML = `
      <div class="panel-card" style="border-color:rgba(159,130,245,0.45);text-align:center;padding:22px 16px;">
        <div style="font-size:34px;margin-bottom:8px;">💬</div>
        <h3 style="margin-bottom:6px;">MİRA DEHB Topluluğu</h3>
        <p class="mini-muted" style="margin-bottom:14px;line-height:1.5;">
          DEHB'li bireylerin deneyimlerini paylaştığı Twitter tarzı <strong>Ana Akış</strong>, kendi <strong>Forumunu</strong> kurup katılma, <strong>Profil Fotoğrafı &amp; Biyografi</strong> ve <strong>Özel Mesajlaşma (DM)</strong> özellikleri MİRA Bulut Hesabınla çalışır.
        </p>
        <div class="comm-gate-features">
          <div>📝 <strong>Ana Akış:</strong> Deneyim paylaş, beğen, yanıtla</div>
          <div>🏛️ <strong>Forumlar:</strong> Kendi forumunu kur, topluluklara katıl</div>
          <div>🖼️ <strong>Profil &amp; Biyografi:</strong> Fotoğraf ekle, kendini tanıt</div>
          <div>🔒 <strong>Özel Sohbet (DM):</strong> Güvenli sohbet ve kullanıcı engelleme</div>
        </div>
        <button type="button" class="google-auth-btn full-width" id="commGoogleLoginBtn" style="margin-top:14px;">
          <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
            <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
            <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
            <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
          </svg>
          <span>Google ile Devam Et</span>
        </button>
        <div class="two-col-row" style="margin-top:8px;">
          <button type="button" class="social-auth-btn x-btn" id="commTwitterLoginBtn"><span style="font-weight:900;">𝕏</span> <span>X (Twitter)</span></button>
          <button type="button" class="social-auth-btn meta-btn" id="commMetaLoginBtn"><span style="font-weight:900;">∞</span> <span>Meta</span></button>
        </div>
        <button type="button" class="light-pill-btn full-width" id="commGoLoginBtn" style="margin-top:8px;">📱 Telefon veya ✉️ E-posta ile Giriş / Kayıt</button>
        <p class="mini-muted" style="margin-top:8px;">Not: Görevler, DEHB Testleri ve Makale Kütüphanesi giriş yapmadan çevrimdışı da çalışır.</p>
      </div>
    `;
    const bindCommOAuth = (id, prov) => {
      root.querySelector(id)?.addEventListener("click", async () => {
        try { await window.MiraCloudSync?.signInWithProvider(prov); }
        catch (err) { window.MiraUI?.showToast?.(err.message); window.MiraUI?.openCloudSettings?.(); }
      });
    };
    bindCommOAuth("#commGoogleLoginBtn", "google");
    bindCommOAuth("#commTwitterLoginBtn", "twitter");
    bindCommOAuth("#commMetaLoginBtn", "facebook");
    root.querySelector("#commGoLoginBtn")?.addEventListener("click", () => window.MiraUI?.openCloudSettings?.());
  }

  function renderProfileHeader() {
    const me = state.myProfile || { display_name: "MİRA Üyesi", handle: "uye", bio: "", avatar_color: "#9F82F5", avatar_url: "" };
    const previewProfile = {
      ...me,
      avatar_url: state.draftAvatarUrl !== null ? state.draftAvatarUrl : (me.avatar_url || ""),
    };
    const blockedArr = [...state.blockedUserIds];

    return `
      <div class="panel-card comm-me-bar">
        <div style="display:flex;align-items:center;gap:10px;">
          ${renderAvatar(me, "md", state.user?.user_id)}
          <div style="flex:1;min-width:0;cursor:pointer;" data-open-profile="${escapeHtml(state.user?.user_id || "")}">
            <strong style="display:block;font-size:14.5px;">${escapeHtml(me.display_name)}</strong>
            <span class="mini-muted">@${escapeHtml(me.handle)}</span>
            ${me.bio ? `<div class="comm-me-bio-preview">${escapeHtml(me.bio.split("\n")[0])}</div>` : ""}
          </div>
          <button type="button" class="mini-btn" id="commToggleEditProfBtn">${state.showEditProfile ? "Kapat" : "Profili Düzenle"}</button>
          <button type="button" class="mini-btn" id="commRefreshBtn" title="Yenile">↻</button>
        </div>

        ${state.showEditProfile ? `
          <div class="comm-edit-prof-box">
            <div class="comm-photo-edit-row">
              ${renderAvatar(previewProfile, "lg")}
              <div style="flex:1;min-width:0;">
                <input type="file" id="commAvatarFileInput" accept="image/*" class="hidden" />
                <div class="btn-row" style="flex-wrap:wrap;">
                  <button type="button" class="dark-pill-btn sm" id="commPickAvatarBtn">📷 Fotoğraf Seç</button>
                  ${isSafeAvatarUrl(previewProfile.avatar_url) ? `<button type="button" class="mini-btn danger" id="commRemoveAvatarBtn">Kaldır</button>` : ""}
                </div>
                <div class="mini-muted" style="margin-top:5px;">Kare olarak otomatik kırpılır ve sıkıştırılır.</div>
              </div>
            </div>

            <label class="field-label">👤 Görünen İsim <span class="mini-muted">(Diğer insanlara gözüken isim)</span>
              <input type="text" id="commEditName" class="text-input" maxlength="48" value="${escapeHtml(me.display_name)}" />
            </label>
            <label class="field-label">🔒 Gizli Kullanıcı Adı <span class="mini-muted">(Diğer insanlara kesinlikle gözükmez)</span>
              <input type="text" id="commEditPrivUser" class="text-input" maxlength="30" placeholder="sadece_sana_ozel_ad" value="${escapeHtml(state.user?.private_username || "")}" />
            </label>
            <label class="field-label">🏷️ Topluluk Etiketi (@handle — aramada görünen kısa etiket)
              <input type="text" id="commEditHandle" class="text-input" maxlength="24" value="${escapeHtml(me.handle)}" />
            </label>
            <label class="field-label">
              <span style="display:flex;justify-content:space-between;">
                <span>Biyografi (Instagram tarzı — satır başı, emoji, bağlantı yazabilirsin)</span>
                <span class="mini-muted" id="commBioCharCount">${(me.bio || "").length}/500</span>
              </span>
              <textarea id="commEditBio" class="text-input comm-textarea" maxlength="500" rows="4" placeholder="Kendinden, ilgi alanlarından, DEHB yolculuğundan veya paylaşmak istediğin her şeyden bahset...">${escapeHtml(me.bio || "")}</textarea>
            </label>

            <div class="field-label">Fotoğraf Yoksa Avatar Rengi</div>
            <div class="comm-color-row">
              ${AVATAR_COLORS.map((c) => `<button type="button" class="comm-color-dot ${me.avatar_color === c ? "active" : ""}" data-pick-color="${c}" style="background:${c};"></button>`).join("")}
            </div>

            <button type="button" class="dark-pill-btn full-width" id="commSaveProfBtn" style="margin-top:12px;">Profili Kaydet</button>

            ${blockedArr.length ? `
              <div class="comm-blocked-section">
                <div class="field-label" style="margin-bottom:6px;">🚫 Engellenen Kullanıcılar (${blockedArr.length})</div>
                ${blockedArr.map((bid) => {
                  const bp = getProfile(bid);
                  return `
                    <div class="comm-user-row">
                      ${renderAvatar(bp, "sm")}
                      <div style="flex:1;min-width:0;">
                        <strong>${escapeHtml(bp.display_name)}</strong>
                        <div class="mini-muted">@${escapeHtml(bp.handle)}</div>
                      </div>
                      <button type="button" class="mini-btn" data-unblock-user="${escapeHtml(bid)}">Engeli Kaldır</button>
                    </div>
                  `;
                }).join("")}
              </div>
            ` : ""}
          </div>
        ` : ""}
      </div>
    `;
  }

  function renderUserProfileView() {
    const uid = state.activeProfileUserId;
    const prof = getProfile(uid);
    const isMe = uid === state.user?.user_id;
    const isBlocked = state.blockedUserIds.has(uid);
    const joinedDate = prof.created_at
      ? new Date(prof.created_at).toLocaleDateString("tr-TR", { month: "long", year: "numeric" })
      : "MİRA Üyesi";

    return `
      <div class="btn-row" style="margin-bottom:8px;">
        <button type="button" class="light-pill-btn sm" id="commCloseProfileViewBtn">← Geri Dön</button>
        <span class="mini-muted" style="align-self:center;">@${escapeHtml(prof.handle)}</span>
      </div>

      <div class="panel-card comm-ig-profile-card">
        <div class="comm-ig-top">
          ${renderAvatar(prof, "xl")}
          <div class="comm-ig-stats">
            <div class="comm-ig-stat"><strong>${state.activeProfilePosts.length}</strong><span>Gönderi</span></div>
            <div class="comm-ig-stat"><strong>${escapeHtml(joinedDate)}</strong><span>Katılım</span></div>
          </div>
        </div>
        <div class="comm-ig-identity">
          <h3>${escapeHtml(prof.display_name)}</h3>
          <div class="mini-muted">@${escapeHtml(prof.handle)}</div>
        </div>
        ${prof.bio
          ? `<div class="comm-ig-bio">${formatPostText(prof.bio)}</div>`
          : `<div class="mini-muted" style="margin-top:8px;font-style:italic;">Henüz biyografi eklenmemiş.</div>`
        }

        <div class="btn-row" style="margin-top:12px;">
          ${isMe ? `
            <button type="button" class="dark-pill-btn sm" style="flex:1;" id="commEditOwnFromViewBtn">✏️ Profili &amp; Fotoğrafı Düzenle</button>
          ` : `
            ${!isBlocked ? `<button type="button" class="dark-pill-btn sm" style="flex:1;" data-dm-user="${escapeHtml(uid)}">✉️ Özel Mesaj Gönder</button>` : ""}
            ${isBlocked
              ? `<button type="button" class="light-pill-btn sm" style="flex:1;" data-unblock-user="${escapeHtml(uid)}">✓ Engeli Kaldır</button>`
              : `<button type="button" class="mini-btn danger" data-block-user="${escapeHtml(uid)}">🚫 Engelle</button>`
            }
          `}
        </div>
      </div>

      ${isBlocked ? `
        <div class="panel-card">
          <p class="mini-muted" style="text-align:center;padding:10px 0;">Bu kullanıcıyı engellediğin için gönderileri gizlendi.</p>
        </div>
      ` : (state.activeProfilePosts.length
          ? state.activeProfilePosts.map((p) => renderPostCard(p)).join("")
          : `<div class="panel-card"><p class="mini-muted" style="text-align:center;padding:12px 0;">Henüz paylaşım yok.</p></div>`
      )}
    `;
  }

  function renderComposer(forcedForumId = null) {
    const joinedForums = state.forums.filter((f) => state.joinedForumIds.has(f.id));
    const forcedForum = forcedForumId ? forumById(forcedForumId) : null;
    return `
      <div class="panel-card comm-composer-card">
        <textarea id="commPostInput" class="text-input comm-textarea" maxlength="500" rows="3" placeholder="${forcedForum ? `#${escapeHtml(forcedForum.name)} forumunda paylaş...` : "DEHB deneyimini, taktiğini veya aklındakini paylaş... (#odak #dehb)"}"></textarea>
        <div class="comm-composer-foot">
          ${forcedForum ? `<span class="soft-badge"># ${escapeHtml(forcedForum.name)}</span>` : `
            <select id="commPostForumSelect" class="comm-forum-select">
              <option value="">🌐 Ana Akış (Herkese Açık)</option>
              ${joinedForums.map((f) => `<option value="${escapeHtml(f.id)}"># ${escapeHtml(f.name)}</option>`).join("")}
            </select>
          `}
          <span class="mini-muted" id="commCharCount">0/500</span>
          <button type="button" class="dark-pill-btn sm" id="commPublishPostBtn">Paylaş</button>
        </div>
      </div>
    `;
  }

  function renderFeedSegment() {
    if (state.activeThreadPost) {
      const visibleReplies = state.threadReplies.filter((r) => !state.blockedUserIds.has(r.author_id));
      return `
        <div class="btn-row" style="margin-bottom:8px;">
          <button type="button" class="light-pill-btn sm" id="commBackFromThreadBtn">← Akışa Dön</button>
          <span class="mini-muted" style="align-self:center;">Gönderi Yanıtları</span>
        </div>
        ${renderPostCard(state.activeThreadPost)}
        <div class="panel-card">
          <textarea id="commReplyInput" class="text-input comm-textarea" maxlength="500" rows="2" placeholder="Yanıtını yaz..."></textarea>
          <div class="btn-row" style="justify-content:flex-end;margin-top:8px;">
            <button type="button" class="dark-pill-btn sm" id="commSendReplyBtn">Yanıtla</button>
          </div>
        </div>
        <div class="comm-replies-list">
          ${visibleReplies.length ? visibleReplies.map((r) => renderPostCard(r, { isReply: true, hideForumBadge: true })).join("") : `<div class="panel-card"><p class="mini-muted" style="text-align:center;">Henüz yanıt yok. İlk yanıtı sen yaz.</p></div>`}
        </div>
      `;
    }
    let visible = state.posts.filter((p) => !state.blockedUserIds.has(p.author_id));
    if (state.feedFilter === "joined") visible = visible.filter((p) => p.forum_id && state.joinedForumIds.has(p.forum_id));
    else if (state.feedFilter === "mine") visible = visible.filter((p) => p.author_id === state.user?.user_id);

    return `
      ${renderComposer(null)}
      <div class="filter-row" style="margin-bottom:10px;">
        <button type="button" class="filter-pill ${state.feedFilter === "all" ? "active" : ""}" data-feed-filter="all">🌐 Tümü</button>
        <button type="button" class="filter-pill ${state.feedFilter === "joined" ? "active" : ""}" data-feed-filter="joined">🏛️ Forumlarım</button>
        <button type="button" class="filter-pill ${state.feedFilter === "mine" ? "active" : ""}" data-feed-filter="mine">👤 Paylaşımlarım</button>
      </div>
      ${visible.length ? visible.map((p) => renderPostCard(p)).join("") : `<div class="panel-card"><p class="mini-muted" style="text-align:center;padding:14px 0;">Henüz burada gönderi yok. İlk paylaşımı sen yap!</p></div>`}
    `;
  }

  function renderForumsSegment() {
    if (state.activeThreadPost) return renderFeedSegment();
    if (state.activeForumId) {
      const f = forumById(state.activeForumId);
      if (f) {
        const isJoined = state.joinedForumIds.has(f.id);
        const visibleForumPosts = state.posts.filter((p) => !state.blockedUserIds.has(p.author_id));
        return `
          <div class="panel-card" style="border-color:rgba(159,130,245,0.45);">
            <div class="btn-row" style="justify-content:space-between;margin-bottom:8px;">
              <button type="button" class="light-pill-btn sm" id="commBackToForumsBtn">← Tüm Forumlar</button>
              <button type="button" class="${isJoined ? "mini-btn" : "dark-pill-btn sm"}" data-toggle-join="${escapeHtml(f.id)}">${isJoined ? "✓ Katıldın (Ayrıl)" : "+ Foruma Katıl"}</button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
              <h3 style="margin:0;"># ${escapeHtml(f.name)}</h3>
              ${f.is_official ? `<span class="soft-badge">Resmi</span>` : ""}
            </div>
            <p class="mini-muted" style="margin-bottom:6px;">${escapeHtml(f.description || "Açıklama yok.")}</p>
            <div class="mini-muted">${escapeHtml(f.category)} · ${f.members_count || 0} üye · ${f.posts_count || 0} gönderi</div>
          </div>
          ${isJoined ? renderComposer(f.id) : `<div class="panel-card"><p class="mini-muted" style="text-align:center;">Bu forumda paylaşım yapmak için yukarıdan <strong>Foruma Katıl</strong> butonuna dokun.</p></div>`}
          ${visibleForumPosts.length ? visibleForumPosts.map((p) => renderPostCard(p, { hideForumBadge: true })).join("") : `<div class="panel-card"><p class="mini-muted" style="text-align:center;padding:12px 0;">Bu forumda henüz gönderi yok.</p></div>`}
        `;
      }
      state.activeForumId = null;
    }

    const q = state.forumSearch.trim().toLowerCase();
    const filtered = state.forums.filter((f) => {
      if (state.forumCatFilter !== "Tümü" && f.category !== state.forumCatFilter) return false;
      if (q && !`${f.name} ${f.description} ${f.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return `
      <div class="panel-card">
        <div class="panel-title-row">
          <h3>🏛️ DEHB Forumları</h3>
          <button type="button" class="dark-pill-btn sm" id="commToggleCreateForumBtn">${state.showCreateForum ? "Vazgeç" : "+ Forum Kur"}</button>
        </div>
        ${state.showCreateForum ? `
          <div class="comm-create-forum-box">
            <label class="field-label">Forum Adı<input type="text" id="newForumName" class="text-input" maxlength="60" placeholder="Örn. Gece Çalışanlar, Sınav & YKS/KPSS" /></label>
            <label class="field-label">Kategori<select id="newForumCat" class="text-input">${FORUM_CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("")}</select></label>
            <label class="field-label">Kısa Açıklama<textarea id="newForumDesc" class="text-input" maxlength="280" rows="2" placeholder="Bu forumda neler paylaşılacak?"></textarea></label>
            <button type="button" class="dark-pill-btn full-width" id="createForumSubmitBtn" style="margin-top:8px;">Forumu Oluştur ve Katıl</button>
          </div>
        ` : ""}
        <input type="search" id="commForumSearchInput" class="text-input" style="margin-top:8px;margin-bottom:8px;font-size:13px;" placeholder="Forum ara..." value="${escapeHtml(state.forumSearch)}" />
        <div class="filter-row">${["Tümü", ...FORUM_CATEGORIES].map((c) => `<button type="button" class="filter-pill ${state.forumCatFilter === c ? "active" : ""}" data-forum-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>
      </div>
      ${filtered.length ? filtered.map((f) => {
        const joined = state.joinedForumIds.has(f.id);
        return `
          <div class="panel-card comm-forum-card">
            <div style="display:flex;align-items:flex-start;gap:10px;">
              <div style="flex:1;min-width:0;cursor:pointer;" data-open-forum="${escapeHtml(f.id)}">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><strong># ${escapeHtml(f.name)}</strong><span class="soft-badge">${escapeHtml(f.category)}</span></div>
                <p class="mini-muted" style="margin:4px 0 6px;">${escapeHtml(f.description || "")}</p>
                <div class="mini-muted">${f.members_count || 0} üye · ${f.posts_count || 0} gönderi</div>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px;">
                <button type="button" class="${joined ? "mini-btn" : "dark-pill-btn sm"}" data-toggle-join="${escapeHtml(f.id)}">${joined ? "✓ Üye" : "Katıl"}</button>
                <button type="button" class="light-pill-btn sm" data-open-forum="${escapeHtml(f.id)}">Aç →</button>
              </div>
            </div>
          </div>
        `;
      }).join("") : `<div class="panel-card"><p class="mini-muted" style="text-align:center;">Aramana uygun forum bulunamadı.</p></div>`}
    `;
  }

  function renderDmsSegment() {
    const uid = state.user.user_id;
    if (state.activeDmPartnerId) {
      const partner = getProfile(state.activeDmPartnerId);
      const isBlocked = state.blockedUserIds.has(state.activeDmPartnerId);
      const msgs = state.dmMessages
        .filter((m) => (m.sender_id === uid && m.recipient_id === state.activeDmPartnerId) || (m.sender_id === state.activeDmPartnerId && m.recipient_id === uid))
        .slice().reverse();
      return `
        <div class="panel-card comm-dm-header">
          <button type="button" class="light-pill-btn sm" id="commDmBackBtn">←</button>
          ${renderAvatar(partner, "sm", state.activeDmPartnerId)}
          <div style="flex:1;min-width:0;cursor:pointer;" data-open-profile="${escapeHtml(state.activeDmPartnerId)}">
            <strong style="display:block;font-size:14px;">${escapeHtml(partner.display_name)}</strong>
            <span class="mini-muted">@${escapeHtml(partner.handle)} · 🔒 Özel Sohbet</span>
          </div>
          <button type="button" class="mini-btn" id="commDmRefreshBtn" title="Yenile">↻</button>
          ${isBlocked
            ? `<button type="button" class="mini-btn" data-unblock-user="${escapeHtml(state.activeDmPartnerId)}">Engeli Kaldır</button>`
            : `<button type="button" class="mini-btn danger" data-block-user="${escapeHtml(state.activeDmPartnerId)}" title="Kullanıcıyı Engelle">🚫</button>`
          }
        </div>
        <div class="panel-card comm-dm-thread" id="commDmThreadBox">
          ${msgs.length ? msgs.map((m) => {
            const mine = m.sender_id === uid;
            return `<div class="dm-bubble-wrap ${mine ? "mine" : "theirs"}"><div class="dm-bubble ${mine ? "mine" : "theirs"}"><div>${escapeHtml(m.content).replace(/\n/g, "<br/>")}</div><div class="dm-time">${relTime(m.created_at)}</div></div></div>`;
          }).join("") : `<p class="mini-muted" style="text-align:center;padding:18px 0;">Henüz mesaj yok. Merhaba diyerek sohbeti başlat!</p>`}
        </div>
        ${isBlocked ? `
          <div class="panel-card" style="text-align:center;">
            <p class="mini-muted" style="margin-bottom:8px;">Bu kullanıcıyı engelledin. Mesaj göndermek için önce engeli kaldır.</p>
            <button type="button" class="light-pill-btn sm" data-unblock-user="${escapeHtml(state.activeDmPartnerId)}">Engeli Kaldır</button>
          </div>
        ` : `
          <div class="panel-card comm-dm-input-bar">
            <input type="text" id="commDmInput" class="text-input" style="margin:0;flex:1;" maxlength="1000" placeholder="Özel mesaj yaz..." />
            <button type="button" class="dark-pill-btn sm" id="commDmSendBtn">Gönder</button>
          </div>
        `}
      `;
    }

    const convMap = new Map();
    state.dmMessages.forEach((m) => {
      const pid = m.sender_id === uid ? m.recipient_id : m.sender_id;
      if (state.blockedUserIds.has(pid)) return;
      if (!convMap.has(pid)) convMap.set(pid, { partnerId: pid, lastMsg: m, unread: 0 });
      if (m.recipient_id === uid && !m.read_at) convMap.get(pid).unread += 1;
    });
    const convs = [...convMap.values()];
    const visibleSearch = state.dmSearchResults.filter((u) => !state.blockedUserIds.has(u.user_id));

    return `
      <div class="panel-card">
        <div class="panel-title-row"><h3>✉️ Özel Mesajlar (DM)</h3><span class="soft-badge">🔒 Kişiye Özel</span></div>
        <p class="mini-muted" style="margin-bottom:8px;">Mesajlar satır güvenliği (RLS) ile korunur; engellediğin kişiler sana mesaj gönderemez.</p>
        <div class="btn-row">
          <input type="search" id="commDmUserSearch" class="text-input" style="margin:0;flex:1;font-size:13px;" placeholder="@kullaniciadi veya isim ara..." value="${escapeHtml(state.dmSearchQuery)}" />
          <button type="button" class="dark-pill-btn sm" id="commDmUserSearchBtn">Ara</button>
        </div>
        ${visibleSearch.length ? `<div class="comm-search-results">${visibleSearch.map((u) => `
          <div class="comm-user-row">
            ${renderAvatar(u, "sm", u.user_id)}
            <div style="flex:1;min-width:0;cursor:pointer;" data-open-profile="${escapeHtml(u.user_id)}">
              <strong>${escapeHtml(u.display_name)}</strong>
              <div class="mini-muted">@${escapeHtml(u.handle)}</div>
            </div>
            <button type="button" class="dark-pill-btn sm" data-dm-user="${escapeHtml(u.user_id)}">Sohbet Et</button>
          </div>
        `).join("")}</div>` : ""}
      </div>
      ${convs.length ? convs.map((c) => {
        const p = getProfile(c.partnerId);
        return `
          <div class="panel-card comm-conv-card" data-dm-user="${escapeHtml(c.partnerId)}">
            ${renderAvatar(p, "sm")}
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:6px;"><strong>${escapeHtml(p.display_name)}</strong><span class="mini-muted">${relTime(c.lastMsg.created_at)}</span></div>
              <div class="mini-muted comm-conv-preview">${c.lastMsg.sender_id === uid ? "Sen: " : ""}${escapeHtml(c.lastMsg.content)}</div>
            </div>
            ${c.unread > 0 ? `<span class="comm-unread-badge">${c.unread}</span>` : ""}
          </div>
        `;
      }).join("") : `<div class="panel-card"><p class="mini-muted" style="text-align:center;padding:14px 0;">Henüz özel sohbetin yok. Yukarıdan kullanıcı arayabilir veya Ana Akış'tan ✉️ butonuna basarak sohbet başlatabilirsin.</p></div>`}
    `;
  }

  function render() {
    const root = $("communityRoot");
    if (!root) return;
    if (!state.user?.logged_in) { renderLoggedOutGate(root); return; }
    const unreadDms = getUnreadDmCount();

    root.innerHTML = `
      ${renderProfileHeader()}
      <div class="seg-control" style="margin-bottom:10px;">
        <button type="button" class="seg-btn ${state.seg === "feed" && !state.activeProfileUserId ? "active" : ""}" data-comm-seg="feed">Ana Akış</button>
        <button type="button" class="seg-btn ${state.seg === "forums" && !state.activeProfileUserId ? "active" : ""}" data-comm-seg="forums">Forumlar (${state.forums.length})</button>
        <button type="button" class="seg-btn ${state.seg === "dms" && !state.activeProfileUserId ? "active" : ""}" data-comm-seg="dms">Mesajlar${unreadDms > 0 ? ` (${unreadDms})` : ""}</button>
      </div>
      ${state.error ? `<div class="panel-card" style="border-color:var(--danger);color:var(--danger);font-size:13px;">⚠️ ${escapeHtml(state.error)}</div>` : ""}
      ${state.loading ? `<div class="panel-card"><p class="mini-muted" style="text-align:center;">Yükleniyor...</p></div>` : ""}
      <div id="commSegBody">
        ${state.activeProfileUserId
          ? renderUserProfileView()
          : (state.seg === "feed" ? renderFeedSegment() : state.seg === "forums" ? renderForumsSegment() : renderDmsSegment())
        }
      </div>
    `;
    bindEvents(root);
    const box = $("commDmThreadBox");
    if (box) box.scrollTop = box.scrollHeight;
  }

  function bindEvents(root) {
    root.querySelectorAll("[data-comm-seg]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const next = btn.dataset.commSeg;
        state.seg = next;
        state.activeThreadPost = null;
        state.activeProfileUserId = null;
        if (next === "feed") state.activeForumId = null;
        if (next === "dms") { await loadDms(false); startDmPolling(); }
        else { stopDmPolling(); await loadPosts(next === "forums" ? state.activeForumId : null); render(); }
      });
    });

    root.querySelector("#commRefreshBtn")?.addEventListener("click", () => refreshAll());
    root.querySelector("#commToggleEditProfBtn")?.addEventListener("click", () => {
      state.showEditProfile = !state.showEditProfile;
      if (!state.showEditProfile) state.draftAvatarUrl = null;
      render();
    });

    root.querySelector("#commEditOwnFromViewBtn")?.addEventListener("click", () => {
      state.activeProfileUserId = null;
      state.showEditProfile = true;
      render();
    });

    root.querySelector("#commCloseProfileViewBtn")?.addEventListener("click", () => {
      state.activeProfileUserId = null;
      render();
    });

    root.querySelectorAll("[data-open-profile]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const uid = el.dataset.openProfile;
        if (uid) openUserProfile(uid);
      });
    });

    // Profile photo upload & bio counter
    root.querySelector("#commPickAvatarBtn")?.addEventListener("click", () => {
      root.querySelector("#commAvatarFileInput")?.click();
    });
    root.querySelector("#commAvatarFileInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressProfilePhoto(file);
        state.draftAvatarUrl = dataUrl;
        window.MiraUI?.showToast?.("Fotoğraf hazır! Kaydetmek için 'Profili Kaydet'e bas.");
        render();
      } catch (err) {
        window.MiraUI?.showToast?.(err.message);
      }
    });
    root.querySelector("#commRemoveAvatarBtn")?.addEventListener("click", () => {
      state.draftAvatarUrl = "";
      render();
    });
    const bioInp = root.querySelector("#commEditBio");
    const bioCount = root.querySelector("#commBioCharCount");
    bioInp?.addEventListener("input", () => {
      if (bioCount) bioCount.textContent = `${bioInp.value.length}/500`;
    });

    root.querySelectorAll("[data-pick-color]").forEach((btn) => {
      btn.addEventListener("click", () => { if (state.myProfile) state.myProfile.avatar_color = btn.dataset.pickColor; render(); });
    });

    root.querySelector("#commSaveProfBtn")?.addEventListener("click", async () => {
      const display_name = ($("commEditName")?.value || "").trim();
      const privUser = ($("commEditPrivUser")?.value || "").trim();
      const handle = sanitizeHandle($("commEditHandle")?.value || "");
      const bio = ($("commEditBio")?.value || "").trim();
      const avatar_color = state.myProfile?.avatar_color || "#9F82F5";
      const avatar_url = state.draftAvatarUrl !== null ? state.draftAvatarUrl : (state.myProfile?.avatar_url || "");
      if (!display_name) return window.MiraUI?.showToast?.("Görünen ad boş olamaz.");
      if (handle.length < 3) return window.MiraUI?.showToast?.("Kullanıcı adı en az 3 karakter olmalı (a-z, 0-9, _).");
      const btn = $("commSaveProfBtn");
      if (btn) { btn.disabled = true; btn.textContent = "Kaydediliyor..."; }
      try {
        const res = await api("mira_profiles", {
          method: "PATCH",
          query: `user_id=eq.${encodeURIComponent(state.user.user_id)}`,
          body: { display_name, handle, bio, avatar_color, avatar_url, updated_at: new Date().toISOString() },
          prefer: "return=representation",
        });
        if (Array.isArray(res) && res[0]) {
          state.myProfile = res[0];
          state.profilesById.set(state.user.user_id, res[0]);
        }
        if (privUser || display_name) {
          await window.MiraCloudSync?.updateAccountIdentity?.(privUser, display_name).catch((e) => {
            if (privUser) throw e;
          });
          state.user = await window.MiraCloudSync?.getCurrentUser?.();
        }
        state.draftAvatarUrl = null;
        state.showEditProfile = false;
        window.MiraUI?.showToast?.("Profil bilgilerin ve gizli kullanıcı adın kaydedildi ✓");
        render();
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = "Profili Kaydet"; }
        window.MiraUI?.showToast?.(err.message.includes("duplicate") ? "Bu @kullanıcı adı alınmış." : err.message);
      }
    });

    // Block / Unblock controls
    root.querySelectorAll("[data-block-user]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        blockUser(btn.dataset.blockUser);
      });
    });
    root.querySelectorAll("[data-unblock-user]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        unblockUser(btn.dataset.unblockUser);
      });
    });

    const postInput = root.querySelector("#commPostInput");
    const charCount = root.querySelector("#commCharCount");
    postInput?.addEventListener("input", () => { if (charCount) charCount.textContent = `${postInput.value.length}/500`; });
    root.querySelector("#commPublishPostBtn")?.addEventListener("click", async () => {
      const content = (postInput?.value || "").trim();
      if (!content) return window.MiraUI?.showToast?.("Paylaşmak için bir şeyler yaz.");
      const forumId = state.activeForumId || ($("commPostForumSelect")?.value || "") || null;
      const btn = $("commPublishPostBtn"); btn.disabled = true; btn.textContent = "Gönderiliyor...";
      try {
        await api("mira_posts", { method: "POST", body: { author_id: state.user.user_id, forum_id: forumId, content }, prefer: "return=representation" });
        await loadForumsAndMemberships();
        await loadPosts(state.seg === "forums" ? state.activeForumId : null);
        window.MiraUI?.showToast?.("Paylaşıldı ✓");
        render();
      } catch (err) { window.MiraUI?.showToast?.(err.message); btn.disabled = false; btn.textContent = "Paylaş"; }
    });
    root.querySelectorAll("[data-feed-filter]").forEach((btn) => { btn.addEventListener("click", () => { state.feedFilter = btn.dataset.feedFilter; render(); }); });

    root.querySelectorAll("[data-like-post]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const postId = btn.dataset.likePost;
        const post = state.posts.find((x) => x.id === postId)
          || state.activeProfilePosts.find((x) => x.id === postId)
          || (state.activeThreadPost?.id === postId ? state.activeThreadPost : null);
        const already = state.likedPostIds.has(postId);
        try {
          if (already) {
            state.likedPostIds.delete(postId); if (post) post.likes_count = Math.max(0, (post.likes_count || 1) - 1); render();
            await api("mira_post_likes", { method: "DELETE", query: `post_id=eq.${encodeURIComponent(postId)}&user_id=eq.${encodeURIComponent(state.user.user_id)}`, prefer: "return=minimal" });
          } else {
            state.likedPostIds.add(postId); if (post) post.likes_count = (post.likes_count || 0) + 1; render();
            await api("mira_post_likes", { method: "POST", body: { post_id: postId, user_id: state.user.user_id }, prefer: "return=minimal" });
          }
        } catch (err) { window.MiraUI?.showToast?.(err.message); }
      });
    });

    root.querySelectorAll("[data-open-thread]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const post = state.posts.find((x) => x.id === btn.dataset.openThread)
          || state.activeProfilePosts.find((x) => x.id === btn.dataset.openThread);
        if (post) {
          state.activeProfileUserId = null;
          loadThread(post);
        }
      });
    });
    root.querySelector("#commBackFromThreadBtn")?.addEventListener("click", () => { state.activeThreadPost = null; render(); });
    root.querySelector("#commSendReplyBtn")?.addEventListener("click", async () => {
      const txt = ($("commReplyInput")?.value || "").trim();
      if (!txt || !state.activeThreadPost) return;
      try {
        await api("mira_posts", {
          method: "POST",
          body: { author_id: state.user.user_id, forum_id: state.activeThreadPost.forum_id || null, parent_id: state.activeThreadPost.id, content: txt },
          prefer: "return=representation",
        });
        state.activeThreadPost.replies_count = (state.activeThreadPost.replies_count || 0) + 1;
        await loadThread(state.activeThreadPost);
        window.MiraUI?.showToast?.("Yanıt gönderildi ✓");
      } catch (err) { window.MiraUI?.showToast?.(err.message); }
    });

    root.querySelectorAll("[data-translate-post]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pid = btn.dataset.translatePost;
        const post = state.posts.find((x) => x.id === pid)
          || state.activeProfilePosts.find((x) => x.id === pid)
          || (state.activeThreadPost?.id === pid ? state.activeThreadPost : null);
        if (!post || !window.MiraI18n?.translateFreeText) return;
        const card = btn.closest(".comm-post-card");
        const bodyEl = card?.querySelector(".comm-post-body");
        if (!bodyEl) return;
        if (bodyEl.dataset.translated === "1") {
          bodyEl.innerHTML = formatPostText(post.content);
          bodyEl.dataset.translated = "0";
          return;
        }
        btn.disabled = true;
        try {
          const target = window.MiraI18n.getLanguage();
          const tr = await window.MiraI18n.translateFreeText(post.content, target);
          bodyEl.innerHTML = formatPostText(tr) + `<div class="mini-muted" style="margin-top:6px;font-size:11px;">🌐 (${escapeHtml(target.toUpperCase())})</div>`;
          bodyEl.dataset.translated = "1";
        } catch {
          window.MiraUI?.showToast?.("Çeviri için internet bağlantısı gerekli.");
        } finally {
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll("[data-del-post]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("Bu gönderi silinsin mi?")) return;
        const pid = btn.dataset.delPost;
        try {
          await api("mira_posts", { method: "DELETE", query: `id=eq.${encodeURIComponent(pid)}`, prefer: "return=minimal" });
          if (state.activeThreadPost?.id === pid) state.activeThreadPost = null;
          state.posts = state.posts.filter((p) => p.id !== pid);
          state.activeProfilePosts = state.activeProfilePosts.filter((p) => p.id !== pid);
          state.threadReplies = state.threadReplies.filter((r) => r.id !== pid);
          window.MiraUI?.showToast?.("Gönderi silindi."); render();
        } catch (err) { window.MiraUI?.showToast?.(err.message); }
      });
    });

    root.querySelectorAll("[data-report-post]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const reason = prompt("Bildirme nedenin (örn. spam, uygunsuz içerik, tıbbi doz tavsiyesi):");
        if (!reason || reason.trim().length < 3) return;
        try {
          await api("mira_community_reports", { method: "POST", body: { reporter_id: state.user.user_id, post_id: btn.dataset.reportPost, reason: reason.trim().slice(0, 240) }, prefer: "return=minimal" });
          window.MiraUI?.showToast?.("Bildirimin kaydedildi.");
        } catch (err) { window.MiraUI?.showToast?.(err.message); }
      });
    });

    root.querySelector("#commToggleCreateForumBtn")?.addEventListener("click", () => { state.showCreateForum = !state.showCreateForum; render(); });
    root.querySelector("#createForumSubmitBtn")?.addEventListener("click", async () => {
      const name = ($("newForumName")?.value || "").trim();
      const category = $("newForumCat")?.value || "Genel";
      const description = ($("newForumDesc")?.value || "").trim();
      if (name.length < 3) return window.MiraUI?.showToast?.("Forum adı en az 3 karakter olmalı.");
      const slug = `${slugify(name) || "forum"}-${Math.floor(100 + Math.random() * 899)}`;
      try {
        const created = await api("mira_forums", { method: "POST", body: { slug, name, description, category, creator_id: state.user.user_id, is_official: false }, prefer: "return=representation" });
        const f = Array.isArray(created) ? created[0] : created;
        if (f?.id) {
          await api("mira_forum_members", { method: "POST", body: { forum_id: f.id, user_id: state.user.user_id, role: "owner" }, prefer: "return=minimal" });
          state.showCreateForum = false;
          await loadForumsAndMemberships();
          state.activeForumId = f.id;
          await loadPosts(f.id);
          window.MiraUI?.showToast?.(`#${f.name} forumu kuruldu ✓`);
          render();
        }
      } catch (err) { window.MiraUI?.showToast?.(err.message); }
    });

    root.querySelector("#commForumSearchInput")?.addEventListener("input", (e) => {
      state.forumSearch = e.target.value; render();
      const inp = $("commForumSearchInput");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    root.querySelectorAll("[data-forum-cat]").forEach((btn) => { btn.addEventListener("click", () => { state.forumCatFilter = btn.dataset.forumCat; render(); }); });
    root.querySelectorAll("[data-toggle-join]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const fid = btn.dataset.toggleJoin;
        const joined = state.joinedForumIds.has(fid);
        try {
          if (joined) {
            await api("mira_forum_members", { method: "DELETE", query: `forum_id=eq.${encodeURIComponent(fid)}&user_id=eq.${encodeURIComponent(state.user.user_id)}`, prefer: "return=minimal" });
            state.joinedForumIds.delete(fid); window.MiraUI?.showToast?.("Forumdan ayrıldın.");
          } else {
            await api("mira_forum_members", { method: "POST", body: { forum_id: fid, user_id: state.user.user_id, role: "member" }, prefer: "return=minimal" });
            state.joinedForumIds.add(fid); window.MiraUI?.showToast?.("Foruma katıldın ✓");
          }
          await loadForumsAndMemberships(); render();
        } catch (err) { window.MiraUI?.showToast?.(err.message); }
      });
    });
    root.querySelectorAll("[data-open-forum]").forEach((el) => {
      el.addEventListener("click", async () => {
        state.seg = "forums"; state.activeThreadPost = null; state.activeProfileUserId = null; state.activeForumId = el.dataset.openForum;
        await loadPosts(state.activeForumId); render();
      });
    });
    root.querySelector("#commBackToForumsBtn")?.addEventListener("click", async () => { state.activeForumId = null; await loadForumsAndMemberships(); render(); });

    root.querySelectorAll("[data-dm-user]").forEach((el) => {
      el.addEventListener("click", async (e) => {
        e.stopPropagation();
        const targetUid = el.dataset.dmUser;
        if (!targetUid || targetUid === state.user.user_id) return;
        state.seg = "dms"; state.activeThreadPost = null; state.activeProfileUserId = null; state.activeDmPartnerId = targetUid;
        await fetchProfilesFor([targetUid]); await loadDms(false); startDmPolling();
      });
    });
    root.querySelector("#commDmBackBtn")?.addEventListener("click", () => { state.activeDmPartnerId = null; render(); });
    root.querySelector("#commDmRefreshBtn")?.addEventListener("click", () => loadDms(false));

    const runUserSearch = async () => {
      const q = ($("commDmUserSearch")?.value || "").trim().replace(/^@/, "");
      state.dmSearchQuery = q;
      if (q.length < 2) { state.dmSearchResults = []; render(); return; }
      try {
        const enc = encodeURIComponent(`*${q}*`);
        const rows = await api("mira_profiles", { method: "GET", query: `select=*&or=(handle.ilike.${enc},display_name.ilike.${enc})&limit=12` });
        state.dmSearchResults = (rows || []).filter((u) => u.user_id !== state.user.user_id);
        state.dmSearchResults.forEach((u) => state.profilesById.set(u.user_id, u));
        render();
      } catch (err) { window.MiraUI?.showToast?.(err.message); }
    };
    root.querySelector("#commDmUserSearchBtn")?.addEventListener("click", runUserSearch);
    root.querySelector("#commDmUserSearch")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); runUserSearch(); } });

    const sendDm = async () => {
      const inp = $("commDmInput");
      const content = (inp?.value || "").trim();
      if (!content || !state.activeDmPartnerId) return;
      const btn = $("commDmSendBtn"); if (btn) btn.disabled = true;
      try {
        await api("mira_dm_messages", { method: "POST", body: { sender_id: state.user.user_id, recipient_id: state.activeDmPartnerId, content }, prefer: "return=representation" });
        if (inp) inp.value = "";
        await loadDms(false);
      } catch (err) {
        const msg = String(err.message || "");
        if (msg.toLowerCase().includes("row-level security") || msg.toLowerCase().includes("policy")) {
          window.MiraUI?.showToast?.("Bu kullanıcıyla mesajlaşma engellenmiş.");
        } else {
          window.MiraUI?.showToast?.(msg || "Mesaj gönderilemedi.");
        }
      } finally { if (btn) btn.disabled = false; }
    };
    root.querySelector("#commDmSendBtn")?.addEventListener("click", sendDm);
    root.querySelector("#commDmInput")?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); sendDm(); } });
  }

  window.MiraCommunity = { init: refreshAll, refresh: refreshAll, stopPolling: stopDmPolling };
})();
