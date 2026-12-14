(() => {
  "use strict";

  const STORAGE_KEY = "mira_pet_companion_v28";

  const POPULAR_CAT_IDS = ["cat_turkish_van_van_kedisi", "cat_turkish_angora_ankara_kedisi", "cat_domestic_shorthair_kisa_tuylu_ev_kedisi", "cat_british_shorthair", "cat_scottish_fold", "cat_maine_coon", "cat_siamese_siyam", "cat_bengal"];
  const POPULAR_DOG_IDS = ["dog_anadolu_coban_kopegi_kangal_coban_kopegi", "dog_golden_retriever", "dog_sibirya_kurdu_siberian_husky", "dog_alman_coban_kopegi_german_shepherd", "dog_shiba_inu", "dog_alman_spitz_cuce_pomeranian", "dog_welsh_corgi_pembroke", "dog_border_collie"];

  const TIERS = [
    { id: 1,  key: "leather",   name: "Deri / Ahşap",    rarity: "Sıradan",   rCls: "r-common",    main: "#8B5A2B", light: "#BD8854", dark: "#4F2F12", trim: "#DFBE92", gem: "#E8C391", glow: "" },
    { id: 2,  key: "copper",    name: "Bakır / Taş",     rarity: "Sıradan",   rCls: "r-common",    main: "#C46D2E", light: "#E89B60", dark: "#733910", trim: "#F5CDA0", gem: "#F9B872", glow: "" },
    { id: 3,  key: "iron",      name: "Demir",           rarity: "Nadir",     rCls: "r-rare",      main: "#8A99AD", light: "#CBD5E1", dark: "#435163", trim: "#E2E8F0", gem: "#93C5FD", glow: "" },
    { id: 4,  key: "silver",    name: "Çelik & Gümüş",   rarity: "Nadir",     rCls: "r-rare",      main: "#B8C7DC", light: "#F1F5F9", dark: "#52627A", trim: "#FFFFFF", gem: "#60A5FA", glow: "rgba(147,197,253,0.32)" },
    { id: 5,  key: "gold",      name: "Kraliyet Altını", rarity: "Destansı",  rCls: "r-epic",      main: "#E5A80B", light: "#FEF08A", dark: "#8C5803", trim: "#FFFBEB", gem: "#EF4444", glow: "rgba(250,204,21,0.42)" },
    { id: 6,  key: "emerald",   name: "Zümrüt Muhafız",  rarity: "Destansı",  rCls: "r-epic",      main: "#10B981", light: "#6EE7B7", dark: "#065F46", trim: "#FDE68A", gem: "#A7F3D0", glow: "rgba(52,211,153,0.48)" },
    { id: 7,  key: "ruby",      name: "Yakut & Alev",    rarity: "Efsanevi",  rCls: "r-legendary", main: "#DC2626", light: "#FB923C", dark: "#7F1D1D", trim: "#FDE047", gem: "#FEF08A", glow: "rgba(249,115,22,0.58)" },
    { id: 8,  key: "diamond",   name: "Elmas Kristal",   rarity: "Efsanevi",  rCls: "r-legendary", main: "#0284C7", light: "#7DD3FC", dark: "#075985", trim: "#F0F9FF", gem: "#BAE6FD", glow: "rgba(56,189,248,0.65)" },
    { id: 9,  key: "obsidian",  name: "Obsidyen Gölge",  rarity: "Mitik",     rCls: "r-mythic",    main: "#3B1F5E", light: "#A855F7", dark: "#170C29", trim: "#E9D5FF", gem: "#F43F5E", glow: "rgba(168,85,247,0.72)" },
    { id: 10, key: "celestial", name: "Göksel Ejderha",  rarity: "Kozmik",    rCls: "r-cosmic",    main: "#4338CA", light: "#FDE047", dark: "#1E1B4B", trim: "#FEF9C3", gem: "#38BDF8", glow: "rgba(250,204,21,0.82)" },
  ];

  const SLOTS = [
    { key: "helmet", label: "Kask",    icon: "🪖" },
    { key: "chest",  label: "Zırh",    icon: "🛡️" },
    { key: "wings",  label: "Kanat",   icon: "🪽" },
    { key: "cape",   label: "Pelerin", icon: "🧣" },
    { key: "boots",  label: "Çizme",   icon: "🥾" },
    { key: "shield", label: "Kalkan",  icon: "🔰" },
    { key: "weapon", label: "Silah",   icon: "⚔️" },
  ];

  const WEAPON_FAMILIES = [
    { key: "sword",   label: "Kılıç",       icon: "⚔️" },
    { key: "axe",     label: "Savaş Baltası", icon: "🪓" },
    { key: "bow",     label: "Yay & Ok",    icon: "🏹" },
    { key: "spear",   label: "Mızrak / Asâ", icon: "🔱" },
    { key: "daggers", label: "Çift Hançer", icon: "🗡️" },
    { key: "hammer",  label: "Savaş Çekici", icon: "🔨" },
  ];

  function buildCatalog() {
    const items = [];
    const armorSlots = [
      {
        slot: "helmet",
        names: [
          "Deri Başlık", "Bakır Miğfer", "Demir Şövalye Kaskı", "Gümüş Siperli Miğfer",
          "Altın Kraliyet Tacı", "Zümrüt Muhafız Miğferi", "Yakut Alev Boynuzlu Kask",
          "Elmas Kristal Miğfer", "Obsidyen Gölge Tacı", "Göksel Ejderha Miğferi"
        ],
        costs: [25, 55, 105, 175, 270, 390, 540, 740, 1020, 1400],
        stats: [4, 8, 14, 22, 32, 45, 62, 84, 112, 150],
      },
      {
        slot: "chest",
        names: [
          "Deri Yelek", "Bakır Göğüslük", "Demir Plaka Zırh", "Gümüş Şövalye Zırhı",
          "Altın İşlemeli Zırh", "Zümrüt Rünlü Zırh", "Yakut Alev Zırhı",
          "Elmas Kristal Zırh", "Obsidyen Ejder Pulu", "Göksel İmparator Zırhı"
        ],
        costs: [35, 75, 140, 225, 340, 480, 660, 890, 1200, 1650],
        stats: [6, 12, 20, 30, 44, 62, 85, 114, 152, 205],
      },
      {
        slot: "wings",
        names: [
          "Yaprak Kanatçık", "Bakır Mekanik Kanat", "Demir Şahin Kanadı", "Gümüş Melek Kanadı",
          "Altın Serafim Kanadı", "Zümrüt Orman Kanadı", "Alevli Anka Kanadı",
          "Elmas Kristal Kanat", "Gölge Ejderha Kanadı", "Kozmik Yıldız Kanatları"
        ],
        costs: [40, 85, 155, 250, 380, 540, 750, 1020, 1380, 1900],
        stats: [5, 11, 19, 29, 43, 60, 84, 115, 156, 220],
      },
      {
        slot: "cape",
        names: [
          "Yolcu Pelerini", "Bakır Omuzluk", "Şövalye Pelerini", "Gümüş Asil Pelerin",
          "Altın Kraliyet Pelerini", "Zümrüt Bilge Pelerini", "Kor Alev Pelerini",
          "Elmas Yıldız Pelerini", "Gölge Boşluk Pelerini", "Kozmik Nebula Pelerini"
        ],
        costs: [25, 55, 100, 165, 250, 360, 500, 680, 930, 1280],
        stats: [3, 7, 12, 19, 28, 40, 56, 76, 102, 140],
      },
      {
        slot: "boots",
        names: [
          "Deri Çizme", "Bakır Pati Zırhı", "Demir Çizme", "Gümüş Zırhlı Çizme",
          "Altın Kanatlı Çizme", "Zümrüt Avcı Çizmesi", "Alev Mahmuzlu Çizme",
          "Elmas Kristal Çizme", "Obsidyen Pençe Çizme", "Göksel Işık Çizmeleri"
        ],
        costs: [20, 50, 95, 155, 235, 340, 470, 640, 870, 1200],
        stats: [3, 6, 11, 18, 26, 38, 52, 70, 95, 130],
      },
      {
        slot: "shield",
        names: [
          "Meşe Kalkan", "Bakır Yuvarlak Kalkan", "Demir Şövalye Kalkanı", "Gümüş Aslan Kalkanı",
          "Altın Armalı Kalkan", "Zümrüt Muhafız Kalkanı", "Anka Alev Kalkanı",
          "Elmas Prizma Kalkanı", "Obsidyen Ejder Kalkanı", "Göksel Yıldız Kalkanı"
        ],
        costs: [30, 65, 125, 200, 305, 435, 600, 820, 1120, 1520],
        stats: [5, 10, 17, 26, 38, 54, 74, 100, 134, 182],
      },
    ];

    armorSlots.forEach((s) => {
      TIERS.forEach((tier, idx) => {
        items.push({
          id: `${s.slot}_t${tier.id}`,
          slot: s.slot,
          family: s.slot,
          tier: tier.id,
          name: s.names[idx],
          cost: s.costs[idx],
          power: s.stats[idx],
          reqId: idx > 0 ? `${s.slot}_t${tier.id - 1}` : null,
        });
      });
    });

    const weaponDefs = [
      {
        fam: "sword",
        names: [
          "Ahşap Kılıç", "Taş Kılıç", "Demir Kılıç", "Gümüş Büyük Kılıç",
          "Altın Şövalye Kılıcı", "Zümrüt Rün Kılıcı", "Yakut Alev Kılıcı",
          "Elmas Kristal Kılıç", "Obsidyen Gölge Kılıcı", "Göksel Yıldız Kılıcı"
        ],
      },
      {
        fam: "axe",
        names: [
          "Ahşap Balta", "Taş Balta", "Demir Savaş Baltası", "Gümüş Çift Balta",
          "Altın Hilal Balta", "Zümrüt Keskin Balta", "Magma Alev Baltası",
          "Elmas Buz Baltası", "Obsidyen Biçici Balta", "Ejderha Kıran Balta"
        ],
      },
      {
        fam: "bow",
        names: [
          "Ahşap Yay & Ok", "Kompozit Yay", "Demir Uzun Yay", "Gümüş Avcı Yayı",
          "Altın Anka Yayı", "Zümrüt Elf Yayı", "Alev Oklu Yay",
          "Elmas Buzul Yayı", "Gölge Boşluk Yayı", "Kozmik Yıldız Yayı"
        ],
      },
      {
        fam: "spear",
        names: [
          "Meşe Mızrak", "Bakır Kargı", "Demir Tebeşir Mızrak", "Gümüş Şövalye Mızrağı",
          "Altın Kraliyet Asâsı", "Zümrüt Kristal Asâ", "Yakut Üç Dişli Mızrak",
          "Elmas Prizma Mızrağı", "Obsidyen Uçurum Mızrağı", "Göksel Astral Asâ"
        ],
      },
      {
        fam: "daggers",
        names: [
          "Ahşap Çift Hançer", "Bakır Çift Hançer", "Demir Çift Hançer", "Gümüş İkiz Hançer",
          "Altın Kıvrık Hançer", "Zümrüt Diş Hançerler", "Alev İkiz Hançerleri",
          "Elmas Parça Hançerler", "Gölge Suikast Hançeri", "Yıldız İkiz Hançerleri"
        ],
      },
      {
        fam: "hammer",
        names: [
          "Ahşap Tokmak", "Taş Balyoz", "Demir Savaş Çekici", "Gümüş Paladin Çekici",
          "Altın Yıldırım Çekici", "Zümrüt Titan Çekici", "Volkanik Alev Çekici",
          "Elmas Prizma Çekici", "Obsidyen Kıyamet Çekici", "Kozmik Yıldız Çekici"
        ],
      },
    ];

    const wCosts = [30, 68, 130, 210, 320, 460, 640, 880, 1180, 1600];
    const wStats = [6, 13, 22, 34, 49, 68, 94, 126, 168, 230];
    weaponDefs.forEach((w) => {
      TIERS.forEach((tier, idx) => {
        items.push({
          id: `weapon_${w.fam}_t${tier.id}`,
          slot: "weapon",
          family: w.fam,
          tier: tier.id,
          name: w.names[idx],
          cost: wCosts[idx],
          power: wStats[idx],
          reqId: idx > 0 ? `weapon_${w.fam}_t${tier.id - 1}` : null,
        });
      });
    });

    return items;
  }

  const ITEM_CATALOG = buildCatalog();
  const ITEM_BY_ID = new Map(ITEM_CATALOG.map((it) => [it.id, it]));
  const TIER_BY_ID = new Map(TIERS.map((t) => [t.id, t]));

  function defaultState() {
    return {
      species: "cat",
      breedId: "cat_turkish_van_van_kedisi",
      petName: "Mira Pati",
      catPattern: "breed",
      coins: 55,
      xp: 0,
      tasksRewardedCount: 0,
      ownedItems: [],
      equipped: { helmet: null, chest: null, wings: null, cape: null, boots: null, shield: null, weapon: null },
      rewardedTasks: [],
      rewardedSubsteps: [],
      rewardedFocus: [],
      dailyCareRewards: {},
      updated_at: new Date().toISOString(),
    };
  }

  let uiState = {
    view: "armory",       // "armory" | "breeds"
    activeSlot: "helmet",
    activeWeaponFam: "sword",
    previewItemId: null,  // Live try-on preview before buying!
    pickerSpecies: "cat",
    pickerGroup: null,    // null = show calm Popular 8 + collapsed groups
    pickerQuery: "",
    pickerLimit: 24,
    showAllGroups: false,
    showCustomize: false,
  };

  function $(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!raw || typeof raw !== "object") return defaultState();
      return {
        ...defaultState(),
        ...raw,
        equipped: { ...defaultState().equipped, ...(raw.equipped || {}) },
        ownedItems: Array.isArray(raw.ownedItems) ? raw.ownedItems : [],
        rewardedTasks: Array.isArray(raw.rewardedTasks) ? raw.rewardedTasks : [],
        rewardedSubsteps: Array.isArray(raw.rewardedSubsteps) ? raw.rewardedSubsteps : [],
        rewardedFocus: Array.isArray(raw.rewardedFocus) ? raw.rewardedFocus : [],
        dailyCareRewards: raw.dailyCareRewards && typeof raw.dailyCareRewards === "object" ? raw.dailyCareRewards : {},
      };
    } catch {
      return defaultState();
    }
  }

  function saveState(st, pushSync = true) {
    st.updated_at = new Date().toISOString();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(st)); } catch {}
    updateHomeBanner(st);
    if (pushSync) {
      persistToLocalServerIfAvailable(st);
      window.MiraCloudSync?.scheduleAutoSync?.(2500);
    }
  }

  function persistToLocalServerIfAvailable(st) {
    const isStatic = Boolean(window.MIRA_STATIC_WEB_MODE)
      || location.protocol === "mira-app:"
      || location.hostname === "appassets.androidplatform.net"
      || localStorage.getItem("mira_storage_mode_v16") === "offline";
    if (isStatic) return;
    if (location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return;
    fetch("/api/pet", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(st),
    }).catch(() => {});
  }

  async function hydrateFromLocalServer() {
    const isStatic = Boolean(window.MIRA_STATIC_WEB_MODE)
      || location.protocol === "mira-app:"
      || location.hostname === "appassets.androidplatform.net"
      || localStorage.getItem("mira_storage_mode_v16") === "offline";
    if (isStatic) return;
    if (location.hostname !== "127.0.0.1" && location.hostname !== "localhost") return;
    try {
      const res = await fetch("/api/pet");
      if (!res.ok) return;
      const srv = await res.json();
      if (srv && srv.updated_at) applyCloudState(srv);
    } catch {}
  }

  function applyCloudState(incoming) {
    if (!incoming || typeof incoming !== "object") return false;
    const cur = loadState();
    const curTs = Date.parse(cur.updated_at || "") || 0;
    const incTs = Date.parse(incoming.updated_at || "") || 0;
    const ownedUnion = [...new Set([...(cur.ownedItems || []), ...(incoming.ownedItems || [])])];
    const rtUnion = [...new Set([...(cur.rewardedTasks || []), ...(incoming.rewardedTasks || [])])].slice(-400);
    const rsUnion = [...new Set([...(cur.rewardedSubsteps || []), ...(incoming.rewardedSubsteps || [])])].slice(-600);
    const rfUnion = [...new Set([...(cur.rewardedFocus || []), ...(incoming.rewardedFocus || [])])].slice(-300);

    const base = incTs >= curTs ? { ...cur, ...incoming } : { ...incoming, ...cur };
    const merged = {
      ...defaultState(),
      ...base,
      ownedItems: ownedUnion,
      rewardedTasks: rtUnion,
      rewardedSubsteps: rsUnion,
      rewardedFocus: rfUnion,
      coins: incTs >= curTs ? Number(incoming.coins ?? cur.coins) : Math.max(Number(cur.coins || 0), Number(incoming.coins || 0)),
      xp: Math.max(Number(cur.xp || 0), Number(incoming.xp || 0)),
      tasksRewardedCount: Math.max(Number(cur.tasksRewardedCount || 0), Number(incoming.tasksRewardedCount || 0)),
      equipped: { ...defaultState().equipped, ...(base.equipped || {}) },
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(merged)); } catch {}
    updateHomeBanner(merged);
    if ($("petCompanionRoot") && $("dseg-pet")?.classList.contains("active")) render();
    return true;
  }

  function getBreed(breedId) {
    const db = window.MIRA_PET_BREEDS || { cats: [], dogs: [] };
    return db.cats.find((b) => b.id === breedId)
      || db.dogs.find((b) => b.id === breedId)
      || db.cats[0]
      || { id: "cat_default", sp: "cat", name: "Van Kedisi", group: "Kedi", c1: "#F5F5F7", c2: "#FFFFFF", acc: "#C97A42", ears: "pointy", fur: "fluffy", tail: "normal", pat: "van" };
  }

  function computeTotalPower(st) {
    let total = 0;
    Object.values(st.equipped || {}).forEach((iid) => {
      if (iid && ITEM_BY_ID.has(iid)) total += ITEM_BY_ID.get(iid).power;
    });
    return total;
  }

  function computeLevel(xp) {
    return Math.max(1, Math.floor(Math.sqrt(Math.max(0, Number(xp || 0)) / 35)) + 1);
  }

  function maxEquippedTier(eq) {
    let m = 0;
    Object.values(eq || {}).forEach((iid) => {
      const it = iid ? ITEM_BY_ID.get(iid) : null;
      if (it && it.tier > m) m = it.tier;
    });
    return m;
  }

  // ==================== ORNATE LAYERED SVG RENDERER (10 TIERS × 7 SLOTS × 6 WEAPONS) ====================
  function renderCompanionSvg(st, size = 230, previewItem = null) {
    const b = getBreed(st.breedId);
    const db = window.MIRA_PET_BREEDS || { catCoatPatterns: [] };
    let c1 = b.c1, c2 = b.c2, acc = b.acc, pat = b.pat;
    if (b.sp === "cat" && st.catPattern && st.catPattern !== "breed") {
      const cp = (db.catCoatPatterns || []).find((x) => x.id === st.catPattern);
      if (cp && cp.c1) { c1 = cp.c1; c2 = cp.c2; acc = cp.acc; pat = cp.pat; }
    }

    const eq = { ...(st.equipped || {}) };
    if (previewItem) eq[previewItem.slot] = previewItem.id;

    const helm   = eq.helmet ? ITEM_BY_ID.get(eq.helmet) : null;
    const chest  = eq.chest  ? ITEM_BY_ID.get(eq.chest)  : null;
    const wings  = eq.wings  ? ITEM_BY_ID.get(eq.wings)  : null;
    const cape   = eq.cape   ? ITEM_BY_ID.get(eq.cape)   : null;
    const boots  = eq.boots  ? ITEM_BY_ID.get(eq.boots)  : null;
    const shield = eq.shield ? ITEM_BY_ID.get(eq.shield) : null;
    const weapon = eq.weapon ? ITEM_BY_ID.get(eq.weapon) : null;

    const tc = (item) => (item ? TIER_BY_ID.get(item.tier) : null);
    const topTier = maxEquippedTier(eq);
    const topT = topTier > 0 ? TIER_BY_ID.get(topTier) : null;
    const uid = `p${Math.floor(Math.random() * 99999)}`;

    // Metallic / Radiant SVG Gradients
    let defs = `<defs>`;
    if (topT && topT.glow) {
      defs += `
        <radialGradient id="${uid}_aura" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="${topT.light}" stop-opacity="0.55"/>
          <stop offset="65%" stop-color="${topT.main}" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="${topT.main}" stop-opacity="0"/>
        </radialGradient>
      `;
    }
    [["h", helm], ["c", chest], ["w", wings], ["k", cape], ["b", boots], ["s", shield], ["wp", weapon]].forEach(([k, item]) => {
      if (!item) return;
      const t = tc(item);
      defs += `
        <linearGradient id="${uid}_${k}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${t.light}"/>
          <stop offset="52%" stop-color="${t.main}"/>
          <stop offset="100%" stop-color="${t.dark}"/>
        </linearGradient>
      `;
    });
    defs += `</defs>`;

    // 1) Aura + Wings + Cape (behind body)
    let backLayer = "";
    if (topT && topT.glow) {
      backLayer += `<circle cx="120" cy="126" r="${topTier >= 9 ? 96 : 84}" fill="url(#${uid}_aura)"/>`;
      if (topTier >= 8) {
        backLayer += `<circle cx="120" cy="126" r="${topTier === 10 ? 86 : 76}" fill="none" stroke="${topT.trim}" stroke-width="${topTier === 10 ? 2 : 1.3}" stroke-dasharray="6 7" opacity="0.55"/>`;
      }
    }

    // Wings slot (visually evolves dramatically across tiers 1..10!)
    if (wings) {
      const wt = tc(wings);
      const wg = `url(#${uid}_w)`;
      if (wings.tier <= 2) {
        // Small cute glider / mechanical wings
        backLayer += `
          <path d="M84 128 Q42 104 34 136 Q52 152 84 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>
          <path d="M156 128 Q198 104 206 136 Q188 152 156 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>
        `;
      } else if (wings.tier <= 6) {
        // Layered feathered angel / seraphim / forest wings
        backLayer += `
          <g>
            <path d="M84 124 Q34 80 18 110 Q30 124 44 122 Q24 136 32 150 Q52 152 82 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M82 128 Q46 98 34 114 M80 136 Q48 122 40 138" stroke="${wt.trim}" stroke-width="2" fill="none" stroke-linecap="round"/>
            <path d="M156 124 Q206 80 222 110 Q210 124 196 122 Q216 136 208 150 Q188 152 158 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M158 128 Q194 98 206 114 M160 136 Q192 122 200 138" stroke="${wt.trim}" stroke-width="2" fill="none" stroke-linecap="round"/>
          </g>
        `;
      } else if (wings.tier <= 8) {
        // Fiery Phoenix / Diamond Crystalline Grand Wings
        backLayer += `
          <g>
            <path d="M86 126 L26 68 L44 106 L14 108 L46 132 L24 156 L84 148 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.3" stroke-linejoin="round"/>
            <path d="M84 128 L44 92 L54 120 L38 140 L82 142 Z" fill="${wt.trim}" opacity="0.42"/>
            <path d="M154 126 L214 68 L196 106 L226 108 L194 132 L216 156 L156 148 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.3" stroke-linejoin="round"/>
            <path d="M156 128 L196 92 L186 120 L202 140 L158 142 Z" fill="${wt.trim}" opacity="0.42"/>
          </g>
        `;
      } else {
        // Tier 9-10: Shadow Dragon / Cosmic Celestial Twin-Wings + Floating Halo!
        backLayer += `
          <g>
            <path d="M86 124 Q44 56 12 72 Q28 96 42 104 Q14 114 20 144 Q42 140 54 134 Q36 160 56 168 Q74 156 88 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M154 124 Q196 56 228 72 Q212 96 198 104 Q226 114 220 144 Q198 140 186 134 Q204 160 184 168 Q166 156 152 146 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M84 126 Q42 82 22 80 M82 134 Q44 118 28 134 M156 126 Q198 82 218 80 M158 134 Q196 118 212 134" stroke="${wt.trim}" stroke-width="2.2" fill="none" stroke-linecap="round"/>
            ${wings.tier === 10 ? `<ellipse cx="120" cy="34" rx="28" ry="6.5" fill="none" stroke="#FDE047" stroke-width="3.2" opacity="0.95"/>` : ""}
          </g>
        `;
      }
    }

    // Cape slot (ornate royal mantle at higher tiers)
    if (cape) {
      const ct = tc(cape);
      const cg = `url(#${uid}_k)`;
      const flare = cape.tier >= 7 ? 10 : 0;
      backLayer += `
        <path d="M82 122 Q${58 - flare} 160 ${54 - flare} 194 Q120 ${208 + (cape.tier >= 5 ? 4 : 0)} ${186 + flare} 194 Q${182 + flare} 160 158 122 Z" fill="${cg}" stroke="${ct.dark}" stroke-width="2.4"/>
        <path d="M88 126 Q72 160 70 188 Q120 198 170 188 Q168 160 152 126 Z" fill="${ct.light}" opacity="0.28"/>
        <path d="M82 122 Q120 134 158 122" fill="none" stroke="${ct.trim}" stroke-width="${cape.tier >= 5 ? 4.5 : 3}" stroke-linecap="round"/>
        ${cape.tier >= 5 ? `<path d="M66 190 Q120 202 174 190" fill="none" stroke="${ct.trim}" stroke-width="3" stroke-dasharray="${cape.tier >= 8 ? "8 4" : "none"}"/>` : ""}
      `;
    }

    // Quiver when Bow equipped
    if (weapon && weapon.family === "bow") {
      const wt = tc(weapon);
      backLayer += `
        <g transform="rotate(18 160 116)">
          <rect x="154" y="100" width="15" height="38" rx="4" fill="#6E401F" stroke="#361E0D" stroke-width="2"/>
          <line x1="158" y1="100" x2="158" y2="85" stroke="${wt.trim}" stroke-width="2"/>
          <line x1="164" y1="100" x2="164" y2="83" stroke="${wt.trim}" stroke-width="2"/>
          <polygon points="155,86 158,80 161,86" fill="${wt.light}"/>
          <polygon points="161,84 164,78 167,84" fill="${wt.light}"/>
        </g>
      `;
    }

    // 2) Tail
    let tailSvg = "";
    if (b.tail === "bob") {
      tailSvg = `<circle cx="162" cy="162" r="10" fill="${c1}" stroke="${acc}" stroke-width="2"/>`;
    } else if (b.tail === "curled") {
      tailSvg = `<path d="M154 164 Q188 156 186 130 Q183 114 168 120" fill="none" stroke="${c1}" stroke-width="${b.fur === "fluffy" ? 13 : 9}" stroke-linecap="round"/>`;
    } else {
      tailSvg = `<path d="M154 166 Q188 164 194 136 Q196 126 188 122" fill="none" stroke="${c1}" stroke-width="${b.fur === "fluffy" ? 12 : 8}" stroke-linecap="round"/>`;
    }

    // 3) Body & Coat Pattern (centered at x=120)
    const bodyRx = b.fur === "fluffy" ? 40 : (b.fur === "hairless" ? 31 : 35);
    let bodySvg = `
      ${tailSvg}
      <ellipse cx="120" cy="156" rx="${bodyRx}" ry="38" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
      <ellipse cx="120" cy="161" rx="${Math.round(bodyRx * 0.62)}" ry="26" fill="${c2}" opacity="0.92"/>
    `;
    if (pat === "spotted") {
      bodySvg += `<circle cx="102" cy="148" r="5" fill="${acc}" opacity="0.75"/><circle cx="138" cy="154" r="6" fill="${acc}" opacity="0.75"/><circle cx="112" cy="170" r="4" fill="${acc}" opacity="0.7"/>`;
    } else if (pat === "striped") {
      bodySvg += `<path d="M92 146 Q102 143 108 148 M132 146 Q140 143 148 148 M94 160 Q102 158 107 162" stroke="${acc}" stroke-width="3" stroke-linecap="round" fill="none" opacity="0.65"/>`;
    } else if (pat === "calico") {
      bodySvg += `<ellipse cx="99" cy="150" rx="11" ry="9" fill="${c2}" opacity="0.88"/><ellipse cx="139" cy="160" rx="10" ry="8" fill="${acc}" opacity="0.85"/>`;
    }

    // 4) Paws + Ornate Boots
    let pawsSvg = "";
    if (boots) {
      const bt = tc(boots);
      const bg = `url(#${uid}_b)`;
      const spurs = boots.tier >= 5
        ? `<polygon points="82,184 74,180 82,190" fill="${bt.trim}"/><polygon points="158,184 166,180 158,190" fill="${bt.trim}"/>`
        : "";
      pawsSvg = `
        <g>
          ${spurs}
          <rect x="85" y="178" width="23" height="21" rx="7" fill="${bg}" stroke="${bt.dark}" stroke-width="2.2"/>
          <rect x="85" y="178" width="23" height="5.5" rx="2.5" fill="${bt.trim}"/>
          <rect x="132" y="178" width="23" height="21" rx="7" fill="${bg}" stroke="${bt.dark}" stroke-width="2.2"/>
          <rect x="132" y="178" width="23" height="5.5" rx="2.5" fill="${bt.trim}"/>
          <ellipse cx="106" cy="193" rx="10.5" ry="7" fill="${bt.light}" stroke="${bt.dark}" stroke-width="1.8"/>
          <ellipse cx="134" cy="193" rx="10.5" ry="7" fill="${bt.light}" stroke="${bt.dark}" stroke-width="1.8"/>
          ${boots.tier >= 7 ? `<circle cx="96" cy="188" r="2.5" fill="${bt.gem}"/><circle cx="144" cy="188" r="2.5" fill="${bt.gem}"/>` : ""}
        </g>
      `;
    } else {
      pawsSvg = `
        <ellipse cx="98" cy="190" rx="12" ry="8" fill="${c2}" stroke="#1E1E28" stroke-width="2"/>
        <ellipse cx="142" cy="190" rx="12" ry="8" fill="${c2}" stroke="#1E1E28" stroke-width="2"/>
      `;
    }

    // 5) Ornate Chestplate Armor (scales up visually with pauldrons, spikes, filigree & glowing gem core!)
    let chestSvg = "";
    if (chest) {
      const ct = tc(chest);
      const cg = `url(#${uid}_c)`;
      const shoulderSpikes = chest.tier >= 6
        ? `<polygon points="75,134 64,122 84,126" fill="${ct.trim}" stroke="${ct.dark}" stroke-width="1.6"/>
           <polygon points="165,134 176,122 156,126" fill="${ct.trim}" stroke="${ct.dark}" stroke-width="1.6"/>`
        : "";
      const pauldrons = chest.tier >= 3
        ? `<path d="M72 142 Q72 124 94 128 L90 146 Z" fill="${cg}" stroke="${ct.dark}" stroke-width="2.2"/>
           <path d="M168 142 Q168 124 146 128 L150 146 Z" fill="${cg}" stroke="${ct.dark}" stroke-width="2.2"/>
           <path d="M76 135 Q84 129 92 133 M164 135 Q156 129 148 133" stroke="${ct.trim}" stroke-width="2" fill="none"/>`
        : `<ellipse cx="86" cy="136" rx="10" ry="7" fill="${ct.light}" stroke="${ct.dark}" stroke-width="1.8"/>
           <ellipse cx="154" cy="136" rx="10" ry="7" fill="${ct.light}" stroke="${ct.dark}" stroke-width="1.8"/>`;
      const coreGem = chest.tier >= 5
        ? `<polygon points="120,136 129,149 120,162 111,149" fill="${ct.trim}" stroke="${ct.dark}" stroke-width="1.8"/>
           <polygon points="120,140 125,149 120,158 115,149" fill="${ct.gem}"/>`
        : `<polygon points="120,140 126,149 120,158 114,149" fill="${ct.trim}" stroke="${ct.dark}" stroke-width="1.5"/>`;
      const filigree = chest.tier >= 7
        ? `<path d="M94 136 Q120 146 146 136 M96 164 Q120 174 144 164" fill="none" stroke="${ct.trim}" stroke-width="2.2" stroke-linecap="round"/>`
        : "";

      chestSvg = `
        <g>
          ${shoulderSpikes}
          <path d="M85 130 Q120 121 155 130 L150 176 Q120 189 90 176 Z" fill="${cg}" stroke="${ct.dark}" stroke-width="2.4"/>
          <path d="M93 135 Q120 128 147 135 L143 166 Q120 175 97 166 Z" fill="${ct.light}" opacity="0.34"/>
          <line x1="120" y1="128" x2="120" y2="180" stroke="${ct.dark}" stroke-width="1.8"/>
          ${filigree}
          ${coreGem}
          <rect x="92" y="168" width="56" height="6.5" rx="3" fill="${ct.dark}"/>
          <rect x="114" y="166.5" width="12" height="9.5" rx="2.5" fill="${ct.trim}" stroke="${ct.dark}" stroke-width="1.4"/>
          ${pauldrons}
        </g>
      `;
    }

    // 6) Head & Ears
    let earsSvg = "";
    if (b.sp === "cat") {
      if (b.ears === "folded") {
        earsSvg = `
          <path d="M86 82 Q84 66 102 72 Z" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
          <path d="M154 82 Q156 66 138 72 Z" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
        `;
      } else if (b.ears === "curled") {
        earsSvg = `
          <path d="M88 82 L80 54 Q94 50 104 72 Z" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
          <path d="M152 82 L160 54 Q146 50 136 72 Z" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
        `;
      } else {
        const earTop = b.ears === "tall" ? 44 : 52;
        earsSvg = `
          <polygon points="88,84 83,${earTop} 109,72" fill="${pat === "pointed" || pat === "van" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2" stroke-linejoin="round"/>
          <polygon points="91,79 88,${earTop + 8} 104,73" fill="#F4A8B8" opacity="0.72"/>
          <polygon points="152,84 157,${earTop} 131,72" fill="${pat === "pointed" || pat === "van" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2" stroke-linejoin="round"/>
          <polygon points="149,79 152,${earTop + 8} 136,73" fill="#F4A8B8" opacity="0.72"/>
        `;
      }
    } else {
      if (b.ears === "pointy") {
        earsSvg = `
          <polygon points="88,84 82,48 110,70" fill="${pat === "saddle" || pat === "mask" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2" stroke-linejoin="round"/>
          <polygon points="91,79 88,57 105,71" fill="#E8B4B8" opacity="0.55"/>
          <polygon points="152,84 158,48 130,70" fill="${pat === "saddle" || pat === "mask" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2" stroke-linejoin="round"/>
          <polygon points="149,79 152,57 135,71" fill="#E8B4B8" opacity="0.55"/>
        `;
      } else {
        const dropY = b.ears === "long_floppy" ? 130 : 112;
        earsSvg = `
          <path d="M90 76 Q72 80 74 ${dropY} Q84 ${dropY + 6} 92 102 Z" fill="${pat === "mask" || pat === "tricolor" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2"/>
          <path d="M150 76 Q168 80 166 ${dropY} Q156 ${dropY + 6} 148 102 Z" fill="${pat === "mask" || pat === "tricolor" ? acc : c1}" stroke="#1E1E28" stroke-width="2.2"/>
        `;
      }
    }

    const headRx = b.fur === "fluffy" ? 37 : 33;
    let faceMarks = "";
    if (pat === "pointed" || pat === "mask") {
      faceMarks = `<ellipse cx="120" cy="104" rx="18" ry="14" fill="${acc}" opacity="0.72"/>`;
    } else if (pat === "husky" || pat === "tuxedo" || pat === "tricolor") {
      faceMarks = `<path d="M100 94 Q120 82 140 94 Q144 122 120 124 Q96 122 100 94 Z" fill="${c2}" opacity="0.92"/>`;
    } else if (pat === "striped") {
      faceMarks = `<path d="M114 74 L114 83 M120 72 L120 83 M126 74 L126 83" stroke="${acc}" stroke-width="2.5" stroke-linecap="round" opacity="0.65"/>`;
    }

    let snoutSvg = "";
    if (b.sp === "cat") {
      snoutSvg = `
        <polygon points="116,104 124,104 120,109" fill="#EA8FA3"/>
        <path d="M120 109 Q115 114 111 111 M120 109 Q125 114 129 111" fill="none" stroke="#1E1E28" stroke-width="2" stroke-linecap="round"/>
        <path d="M84 102 L99 104 M84 109 L99 108 M156 102 L141 104 M156 109 L141 108" stroke="#1E1E28" stroke-width="1.4" opacity="0.55" stroke-linecap="round"/>
      `;
    } else {
      snoutSvg = `
        <ellipse cx="120" cy="108" rx="15" ry="11" fill="${pat === "mask" ? acc : c2}" opacity="0.95"/>
        <ellipse cx="120" cy="103" rx="6.5" ry="4.8" fill="#1E1E28"/>
        <path d="M120 108 Q114 114 109 111 M120 108 Q126 114 131 111" fill="none" stroke="#1E1E28" stroke-width="2" stroke-linecap="round"/>
        <path d="M117 112 Q120 119 123 112" fill="#F27A94" stroke="#1E1E28" stroke-width="1.3"/>
      `;
    }

    const headSvg = `
      ${earsSvg}
      <ellipse cx="120" cy="96" rx="${headRx}" ry="30" fill="${c1}" stroke="#1E1E28" stroke-width="2.2"/>
      ${faceMarks}
      <circle cx="106" cy="94" r="4.6" fill="#141418"/><circle cx="104.5" cy="92.5" r="1.6" fill="#FFFFFF"/>
      <circle cx="134" cy="94" r="4.6" fill="#141418"/><circle cx="132.5" cy="92.5" r="1.6" fill="#FFFFFF"/>
      ${snoutSvg}
    `;

    // 7) Ornate Helmets & Crowns (evolves dramatically from leather cap to horned/winged dragon crown!)
    let helmSvg = "";
    if (helm) {
      const ht = tc(helm);
      const hg = `url(#${uid}_h)`;
      let ornament = "";
      let sideWingsOrHorns = "";
      let noseGuard = "";

      if (helm.tier >= 3 && helm.tier <= 6) {
        noseGuard = `<path d="M117 78 L123 78 L122 93 L120 96 L118 93 Z" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="1.3"/>`;
      }
      if (helm.tier === 4 || helm.tier === 6) {
        // Winged Paladin Helm!
        sideWingsOrHorns = `
          <path d="M88 78 Q72 62 66 50 Q80 56 92 68 Z" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="1.7"/>
          <path d="M152 78 Q168 62 174 50 Q160 56 148 68 Z" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="1.7"/>
        `;
      } else if (helm.tier === 5) {
        // Royal Gold Crown Spires
        ornament = `<polygon points="96,64 103,44 112,58 120,38 128,58 137,44 144,64" fill="${ht.light}" stroke="${ht.dark}" stroke-width="2" stroke-linejoin="round"/>`;
      } else if (helm.tier === 7 || helm.tier === 9) {
        // Fierce Curved Dragon / Flame / Shadow Horns!
        sideWingsOrHorns = `
          <path d="M90 74 Q68 64 62 36 Q78 52 98 62 Z" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="2"/>
          <path d="M150 74 Q172 64 178 36 Q162 52 142 62 Z" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="2"/>
        `;
        ornament = `<polygon points="113,60 120,38 127,60" fill="${ht.gem}" stroke="${ht.dark}" stroke-width="1.8"/>`;
      } else if (helm.tier === 8) {
        // Diamond Crystal Spire Crown
        sideWingsOrHorns = `
          <polygon points="88,74 72,44 98,64" fill="${ht.light}" stroke="${ht.dark}" stroke-width="1.8"/>
          <polygon points="152,74 168,44 142,64" fill="${ht.light}" stroke="${ht.dark}" stroke-width="1.8"/>
        `;
        ornament = `<polygon points="111,62 120,34 129,62" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="2"/>`;
      } else if (helm.tier === 10) {
        // Cosmic Celestial Dragon-Winged Crown!
        sideWingsOrHorns = `
          <path d="M88 76 Q62 56 54 34 Q72 44 82 54 Q72 40 76 30 Q90 48 100 62 Z" fill="${ht.light}" stroke="${ht.dark}" stroke-width="1.9" stroke-linejoin="round"/>
          <path d="M152 76 Q178 56 186 34 Q168 44 158 54 Q168 40 164 30 Q150 48 140 62 Z" fill="${ht.light}" stroke="${ht.dark}" stroke-width="1.9" stroke-linejoin="round"/>
        `;
        ornament = `<polygon points="108,62 114,42 120,30 126,42 132,62" fill="${ht.light}" stroke="${ht.dark}" stroke-width="2" stroke-linejoin="round"/>`;
      } else if (helm.tier >= 2) {
        ornament = `<path d="M115 62 Q120 48 125 62" fill="${ht.trim}" stroke="${ht.dark}" stroke-width="1.6"/>`;
      }

      helmSvg = `
        <g>
          ${sideWingsOrHorns}
          ${ornament}
          <path d="M85 88 Q88 57 120 57 Q152 57 155 88 Q136 81 120 84 Q104 81 85 88 Z" fill="${hg}" stroke="${ht.dark}" stroke-width="2.4"/>
          <path d="M92 81 Q120 70 148 81" fill="none" stroke="${ht.trim}" stroke-width="3.2" stroke-linecap="round"/>
          ${noseGuard}
          <polygon points="120,63 126,72 120,81 114,72" fill="${ht.gem}" stroke="${ht.dark}" stroke-width="1.5"/>
        </g>
      `;
    }

    // 8) Ornate Shield (evolves from round wood buckler -> kite shield -> spiked dragon/prism aegis!)
    let shieldSvg = "";
    if (shield) {
      const stc = tc(shield);
      const sg = `url(#${uid}_s)`;
      if (shield.tier <= 2) {
        shieldSvg = `
          <g transform="translate(50, 134)">
            <circle cx="20" cy="22" r="17" fill="${sg}" stroke="${stc.dark}" stroke-width="2.4"/>
            <circle cx="20" cy="22" r="11" fill="none" stroke="${stc.trim}" stroke-width="2"/>
            <circle cx="20" cy="22" r="5" fill="${stc.trim}" stroke="${stc.dark}" stroke-width="1.5"/>
          </g>
        `;
      } else if (shield.tier <= 6) {
        shieldSvg = `
          <g transform="translate(48, 132)">
            <path d="M4 4 L36 4 L36 28 Q20 46 4 28 Z" fill="${sg}" stroke="${stc.dark}" stroke-width="2.4" stroke-linejoin="round"/>
            <path d="M9 9 L31 9 L31 26 Q20 39 9 26 Z" fill="${stc.light}" opacity="0.38"/>
            <polygon points="20,12 26,22 20,32 14,22" fill="${stc.gem}" stroke="${stc.dark}" stroke-width="1.5"/>
          </g>
        `;
      } else {
        // Legendary / Mythic / Cosmic Winged Tower Aegis
        shieldSvg = `
          <g transform="translate(44, 128)">
            <path d="M2 8 L22 0 L42 8 L39 34 L22 50 L5 34 Z" fill="${sg}" stroke="${stc.dark}" stroke-width="2.5" stroke-linejoin="round"/>
            <path d="M8 12 L22 6 L36 12 L34 31 L22 43 L10 31 Z" fill="none" stroke="${stc.trim}" stroke-width="2"/>
            <polygon points="22,12 29,24 22,36 15,24" fill="${stc.gem}" stroke="${stc.dark}" stroke-width="1.6"/>
            <circle cx="22" cy="24" r="3" fill="#FFFFFF" opacity="0.85"/>
          </g>
        `;
      }
    }

    // 9) Ornate Weapons (6 families × 10 tiers!)
    let weaponSvg = "";
    if (weapon) {
      const wt = tc(weapon);
      const wg = `url(#${uid}_wp)`;
      const epicGlow = weapon.tier >= 7;
      if (weapon.family === "sword") {
        const bladeW = weapon.tier >= 7 ? 24 : 20;
        weaponSvg = `
          <g transform="translate(164, 86) rotate(16 14 60)">
            ${epicGlow ? `<polygon points="14,-6 25,14 23,58 5,58 3,14" fill="${wt.glow}" opacity="0.55"/>` : ""}
            <polygon points="14,-2 ${14 + bladeW/2},14 ${14 + bladeW/2 - 2},58 ${14 - bladeW/2 + 2},58 ${14 - bladeW/2},14" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>
            <line x1="14" y1="6" x2="14" y2="55" stroke="${wt.trim}" stroke-width="2.4"/>
            ${weapon.tier >= 5 ? `<path d="M0 54 Q14 64 28 54 L26 61 Q14 67 2 61 Z" fill="${wt.trim}" stroke="${wt.dark}" stroke-width="1.8"/>` : `<rect x="2" y="55" width="24" height="6" rx="2.5" fill="${wt.main}" stroke="${wt.dark}" stroke-width="1.8"/>`}
            <rect x="11" y="61" width="6" height="17" rx="2" fill="#523018" stroke="#241308" stroke-width="1.6"/>
            <circle cx="14" cy="80" r="4.8" fill="${wt.gem}" stroke="${wt.dark}" stroke-width="1.5"/>
          </g>
        `;
      } else if (weapon.family === "axe") {
        const doubleHead = weapon.tier >= 4;
        weaponSvg = `
          <g transform="translate(160, 88) rotate(18 16 60)">
            <rect x="13" y="8" width="6" height="72" rx="2.5" fill="#5E381B" stroke="#261408" stroke-width="1.8"/>
            <path d="M18 10 Q42 4 42 28 Q42 48 18 40 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>
            <path d="M35 12 Q40 27 35 40" fill="none" stroke="${wt.trim}" stroke-width="2.6" stroke-linecap="round"/>
            ${doubleHead
              ? `<path d="M14 10 Q-10 4 -10 28 Q-10 48 14 40 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>
                 <path d="M-3 12 Q-8 27 -3 40" fill="none" stroke="${wt.trim}" stroke-width="2.4" stroke-linecap="round"/>`
              : `<path d="M13 18 L5 22 L5 31 L13 34 Z" fill="${wt.light}" stroke="${wt.dark}" stroke-width="1.6"/>`
            }
            <circle cx="16" cy="25" r="4.2" fill="${wt.gem}" stroke="${wt.dark}" stroke-width="1.5"/>
          </g>
        `;
      } else if (weapon.family === "bow") {
        weaponSvg = `
          <g transform="translate(162, 92) rotate(8 14 48)">
            <path d="M12 2 Q40 48 12 94" fill="none" stroke="${wg}" stroke-width="${weapon.tier >= 6 ? 7.5 : 6}" stroke-linecap="round"/>
            <path d="M12 4 Q36 48 12 92" fill="none" stroke="${wt.trim}" stroke-width="2.2" stroke-linecap="round"/>
            <line x1="12" y1="5" x2="12" y2="91" stroke="#F3F4F6" stroke-width="1.6"/>
            <line x1="2" y1="48" x2="40" y2="48" stroke="${epicGlow ? wt.trim : "#8B5A2B"}" stroke-width="2.6"/>
            <polygon points="36,42 46,48 36,54" fill="${wt.gem}" stroke="${wt.dark}" stroke-width="1.5"/>
          </g>
        `;
      } else if (weapon.family === "spear") {
        const isTrident = weapon.tier >= 7;
        weaponSvg = `
          <g transform="translate(168, 72) rotate(14 12 68)">
            <rect x="9" y="24" width="5.5" height="82" rx="2.5" fill="#5E381B" stroke="#261408" stroke-width="1.6"/>
            ${isTrident
              ? `<path d="M2 22 L2 4 L7 16 L12 -4 L17 16 L22 4 L22 22 Q12 30 2 22 Z" fill="${wg}" stroke="${wt.dark}" stroke-width="2.1" stroke-linejoin="round"/>`
              : `<polygon points="12,-2 21,22 12,30 3,22" fill="${wg}" stroke="${wt.dark}" stroke-width="2.2"/>`
            }
            <circle cx="12" cy="21" r="4" fill="${wt.gem}" stroke="${wt.dark}" stroke-width="1.4"/>
          </g>
        `;
      } else if (weapon.family === "daggers") {
        // Twin assassin daggers (both sides when no shield, or paired right flourish!)
        weaponSvg = `
          <g transform="translate(162, 114) rotate(22 14 34)">
            <polygon points="14,0 21,16 17,40 11,40 7,16" fill="${wg}" stroke="${wt.dark}" stroke-width="2"/>
            <line x1="14" y1="5" x2="14" y2="38" stroke="${wt.trim}" stroke-width="1.8"/>
            <rect x="5" y="39" width="18" height="4.5" rx="2" fill="${wt.trim}" stroke="${wt.dark}" stroke-width="1.4"/>
            <rect x="11.5" y="43.5" width="5" height="12" rx="2" fill="#4A2B14"/>
          </g>
          ${!shield ? `
          <g transform="translate(52, 118) rotate(-24 14 34)">
            <polygon points="14,0 21,16 17,40 11,40 7,16" fill="${wg}" stroke="${wt.dark}" stroke-width="2"/>
            <line x1="14" y1="5" x2="14" y2="38" stroke="${wt.trim}" stroke-width="1.8"/>
            <rect x="5" y="39" width="18" height="4.5" rx="2" fill="${wt.trim}" stroke="${wt.dark}" stroke-width="1.4"/>
            <rect x="11.5" y="43.5" width="5" height="12" rx="2" fill="#4A2B14"/>
          </g>` : ""}
        `;
      } else {
        // Warhammer
        weaponSvg = `
          <g transform="translate(160, 88) rotate(18 16 58)">
            <rect x="13" y="22" width="6.5" height="62" rx="2.5" fill="#5E381B" stroke="#261408" stroke-width="1.8"/>
            <rect x="-2" y="6" width="36" height="22" rx="5" fill="${wg}" stroke="${wt.dark}" stroke-width="2.3"/>
            <rect x="2" y="9" width="28" height="4" rx="2" fill="${wt.trim}" opacity="0.8"/>
            <polygon points="16,10 21,17 16,24 11,17" fill="${wt.gem}" stroke="${wt.dark}" stroke-width="1.4"/>
            ${weapon.tier >= 7 ? `<polygon points="12,6 16,-4 20,6" fill="${wt.trim}" stroke="${wt.dark}" stroke-width="1.5"/>` : ""}
          </g>
        `;
      }
    }

    // 10) Sparkles & Cosmic Stars for Legendary / Mythic / Cosmic tiers (7..10)
    let sparkles = "";
    if (topTier >= 7 && topT) {
      const spCol = topT.trim;
      sparkles = `
        <g class="pet-sparkle" fill="${spCol}">
          <polygon points="36,54 39,62 47,65 39,68 36,76 33,68 25,65 33,62"/>
          <polygon points="204,50 206,56 212,58 206,60 204,66 202,60 196,58 202,56"/>
          ${topTier >= 9 ? `<polygon points="52,182 54,187 59,189 54,191 52,196 50,191 45,189 50,187" fill="${topT.gem}"/>` : ""}
        </g>
      `;
    }

    return `
      <svg viewBox="0 0 240 218" width="${size}" height="${Math.round(size * 0.91)}" class="pet-stage-svg" role="img" aria-label="${escapeHtml(st.petName)}">
        ${defs}
        <ellipse cx="120" cy="200" rx="62" ry="10" fill="rgba(20,20,35,0.16)"/>
        <g class="pet-idle-bob">
          ${backLayer}
          ${bodySvg}
          ${pawsSvg}
          ${chestSvg}
          ${headSvg}
          ${helmSvg}
          ${shieldSvg}
          ${weaponSvg}
        </g>
        ${sparkles}
      </svg>
    `;
  }

  // ==================== REWARDS (IDEMPOTENT) ====================
  function awardTaskComplete(task) {
    if (!task || !task.id) return;
    const st = loadState();
    const tid = String(task.id);
    if (st.rewardedTasks.includes(tid)) return;
    const mins = Number(task.estimated_minutes || 15);
    const energy = String(task.energy_level || "medium");
    let reward = 35;
    if (energy === "high" || mins >= 25) reward = 55;
    else if (energy === "low" || mins <= 10) reward = 25;
    st.rewardedTasks.push(tid);
    if (st.rewardedTasks.length > 400) st.rewardedTasks = st.rewardedTasks.slice(-400);
    st.tasksRewardedCount = Number(st.tasksRewardedCount || 0) + 1;
    st.coins = Number(st.coins || 0) + reward;
    st.xp = Number(st.xp || 0) + reward;
    saveState(st, true);
    if ($("dseg-pet")?.classList.contains("active")) render();
    window.MiraUI?.showToast?.(`Görev tamamlandı! 🐾 ${st.petName} +${reward} 🪙 kazandı`);
  }

  function awardSubstepDone(taskId, substepText) {
    if (!taskId) return;
    const st = loadState();
    const key = `${taskId}::${String(substepText || "").slice(0, 40)}`;
    if (st.rewardedSubsteps.includes(key)) return;
    st.rewardedSubsteps.push(key);
    if (st.rewardedSubsteps.length > 600) st.rewardedSubsteps = st.rewardedSubsteps.slice(-600);
    st.coins = Number(st.coins || 0) + 6;
    st.xp = Number(st.xp || 0) + 6;
    saveState(st, true);
    if ($("dseg-pet")?.classList.contains("active")) render();
  }

  function awardFocusSession(sessionId, actualMinutes) {
    if (!sessionId) return;
    const st = loadState();
    const sid = String(sessionId);
    if (st.rewardedFocus.includes(sid)) return;
    const mins = Math.max(1, Number(actualMinutes || 5));
    const reward = Math.min(50, Math.max(15, Math.round(mins * 1.6)));
    st.rewardedFocus.push(sid);
    if (st.rewardedFocus.length > 300) st.rewardedFocus = st.rewardedFocus.slice(-300);
    st.coins = Number(st.coins || 0) + reward;
    st.xp = Number(st.xp || 0) + reward;
    saveState(st, true);
    if ($("dseg-pet")?.classList.contains("active")) render();
    window.MiraUI?.showToast?.(`Odak kaydedildi! 🐾 ${st.petName} +${reward} 🪙 kazandı`);
  }

  function awardCareCheckin() {
    const st = loadState();
    const today = new Date().toISOString().slice(0, 10);
    const cnt = Number(st.dailyCareRewards[today] || 0);
    if (cnt >= 3) return;
    st.dailyCareRewards[today] = cnt + 1;
    const keys = Object.keys(st.dailyCareRewards).sort();
    while (keys.length > 14) delete st.dailyCareRewards[keys.shift()];
    st.coins = Number(st.coins || 0) + 6;
    st.xp = Number(st.xp || 0) + 6;
    saveState(st, true);
  }

  function updateHomeBanner(st = loadState()) {
    const card = $("homePetCard");
    if (!card) return;
    const breed = getBreed(st.breedId);
    const power = computeTotalPower(st);
    const lvl = computeLevel(st.xp);
    const av = $("homePetMiniAvatar");
    if (av) av.innerHTML = renderCompanionSvg(st, 60);
    if ($("homePetName")) $("homePetName").textContent = st.petName || "Yoldaşım";
    if ($("homePetMeta")) $("homePetMeta").textContent = `${breed.name} · Sv.${lvl} · Güç ${power}`;
    if ($("homePetCoins")) $("homePetCoins").textContent = `🪙 ${st.coins}`;
  }

  // ==================== CLEAN, CALM BREED PICKER VIEW ====================
  function renderBreedsView(st, db) {
    const isCat = uiState.pickerSpecies === "cat";
    const list = isCat ? db.cats : db.dogs;
    const groups = isCat ? db.catGroups : db.dogGroups;
    const popIds = isCat ? POPULAR_CAT_IDS : POPULAR_DOG_IDS;
    const popularBreeds = popIds.map((id) => list.find((b) => b.id === id)).filter(Boolean);
    const q = uiState.pickerQuery.trim().toLowerCase();

    let resultsSection = "";
    if (q) {
      const hits = list.filter((b) => `${b.name} ${b.group}`.toLowerCase().includes(q));
      resultsSection = `
        <div class="pet-sub-head">Arama Sonuçları (${hits.length})</div>
        <div class="pet-breed-list">
          ${hits.slice(0, uiState.pickerLimit).map((b) => renderBreedRow(b, st.breedId)).join("")
            || `<p class="mini-muted" style="text-align:center;padding:14px 0;">Aramana uygun ırk bulunamadı.</p>`}
          ${hits.length > uiState.pickerLimit ? `<button type="button" class="light-pill-btn sm full-width" id="petShowMoreBreedsBtn">Daha Fazla Göster (${hits.length - uiState.pickerLimit} kaldı)</button>` : ""}
        </div>
      `;
    } else if (uiState.pickerGroup) {
      const inGroup = list.filter((b) => b.group === uiState.pickerGroup);
      resultsSection = `
        <div class="panel-title-row" style="margin:6px 0 8px;">
          <strong style="font-size:12.5px;">${escapeHtml(uiState.pickerGroup)} (${inGroup.length})</strong>
          <button type="button" class="mini-btn" id="petClearGroupBtn">← Popülerlere Dön</button>
        </div>
        <div class="pet-breed-list">
          ${inGroup.slice(0, uiState.pickerLimit).map((b) => renderBreedRow(b, st.breedId)).join("")}
          ${inGroup.length > uiState.pickerLimit ? `<button type="button" class="light-pill-btn sm full-width" id="petShowMoreBreedsBtn">Daha Fazla Göster (${inGroup.length - uiState.pickerLimit} kaldı)</button>` : ""}
        </div>
      `;
    } else {
      // Calm default view: 8 Popular cards + 1 clean collapsible "Tüm Irklara Göz At"
      resultsSection = `
        <div class="pet-sub-head">⭐ En Popüler ${isCat ? "Kediler" : "Köpekler"}</div>
        <div class="pet-pop-grid">
          ${popularBreeds.map((b) => {
            const sel = b.id === st.breedId;
            return `
              <button type="button" class="pet-pop-card ${sel ? "selected" : ""}" data-pick-breed="${b.id}">
                <span class="pet-breed-swatch" style="background:linear-gradient(135deg,${b.c1} 55%,${b.c2} 55%);border-color:${b.acc};"></span>
                <span class="pet-pop-name">${escapeHtml(b.name.split(" (")[0])}</span>
                ${sel ? `<span class="pet-pop-check">✓</span>` : ""}
              </button>
            `;
          }).join("")}
        </div>

        <details class="adv-details" style="margin-top:10px;margin-bottom:8px;" ${uiState.showAllGroups ? "open" : ""} id="petAllGroupsDetails">
          <summary class="adv-summary" style="padding:11px 13px;font-size:12.8px;">
            📂 Tüm ${list.length} ${isCat ? "Kedi" : "Köpek"} Irkına Gruplara Göre Göz At
          </summary>
          <div class="adv-body" style="padding:10px 12px 12px;">
            <div class="pet-group-list">
              ${groups.map((g) => {
                const cnt = list.filter((b) => b.group === g).length;
                return `
                  <button type="button" class="pet-group-btn" data-pick-group="${escapeHtml(g)}">
                    <span>${escapeHtml(g)}</span>
                    <span class="soft-badge">${cnt} →</span>
                  </button>
                `;
              }).join("")}
            </div>
          </div>
        </details>
      `;
    }

    return `
      <div class="panel-card">
        <div class="panel-title-row" style="margin-bottom:10px;">
          <h3>🐾 Yoldaşını Seç</h3>
          <button type="button" class="light-pill-btn sm" id="petBackToArmoryBtn">← Zırhlara Dön</button>
        </div>

        <div class="seg-control" style="grid-template-columns:1fr 1fr;margin-bottom:10px;">
          <button type="button" class="seg-btn ${isCat ? "active" : ""}" data-pet-sp="cat">🐱 Kedi (${db.cats.length})</button>
          <button type="button" class="seg-btn ${!isCat ? "active" : ""}" data-pet-sp="dog">🐶 Köpek (${db.dogs.length})</button>
        </div>

        <input type="search" id="petBreedSearch" class="text-input" style="margin-top:0;margin-bottom:10px;font-size:13px;" placeholder="🔍 Irk adı yaz (örn. ${isCat ? "Van, Scottish, Siyam, Sfenks" : "Kangal, Golden, Husky, Shiba"})..." value="${escapeHtml(uiState.pickerQuery)}" />

        ${resultsSection}

        <details class="adv-details" style="margin-top:8px;margin-bottom:0;" ${uiState.showCustomize ? "open" : ""} id="petCustomizeDetails">
          <summary class="adv-summary" style="padding:11px 13px;font-size:12.8px;">
            ✏️ İsim &amp; ${isCat ? "Kürk Deseni" : "Özelleştirme"}
          </summary>
          <div class="adv-body" style="padding:10px 12px 12px;">
            <label class="field-label" style="margin-bottom:${isCat ? "10px" : "0"};">Yoldaşının Adı
              <div class="btn-row" style="margin-top:4px;">
                <input type="text" id="petNameInput" class="text-input" style="margin:0;flex:1;" maxlength="28" value="${escapeHtml(st.petName)}" placeholder="Örn. Pamuk, Karabaş..." />
                <button type="button" class="dark-pill-btn sm" id="petSaveNameBtn">Kaydet</button>
              </div>
            </label>
            ${isCat ? `
              <div class="field-label" style="margin-bottom:0;">Kedi Kürk Deseni
                <div class="chip-wrap compact" style="margin-top:6px;">
                  ${(db.catCoatPatterns || []).map((cp) => `
                    <button type="button" class="chip-opt sm ${st.catPattern === cp.id ? "active" : ""}" data-cat-pat="${cp.id}">${escapeHtml(cp.label)}</button>
                  `).join("")}
                </div>
              </div>
            ` : ""}
          </div>
        </details>
      </div>
    `;
  }

  function renderBreedRow(b, selectedId) {
    const sel = b.id === selectedId;
    return `
      <button type="button" class="pet-breed-row ${sel ? "selected" : ""}" data-pick-breed="${b.id}">
        <span class="pet-breed-swatch" style="background:linear-gradient(135deg,${b.c1} 55%,${b.c2} 55%);border-color:${b.acc};"></span>
        <span style="flex:1;min-width:0;text-align:left;">
          <strong style="display:block;font-size:13px;">${escapeHtml(b.name)}</strong>
        </span>
        <span class="soft-badge">${sel ? "Seçili ✓" : "Seç"}</span>
      </button>
    `;
  }

  // ==================== MAIN RENDER ====================
  function render() {
    const root = $("petCompanionRoot");
    if (!root) return;
    const st = loadState();
    const breed = getBreed(st.breedId);
    const db = window.MIRA_PET_BREEDS || { cats: [], dogs: [], catGroups: [], dogGroups: [], catCoatPatterns: [] };
    const totalBreeds = db.cats.length + db.dogs.length;
    const lvl = computeLevel(st.xp);
    const power = computeTotalPower(st);
    const ownedSet = new Set(st.ownedItems);
    const previewItem = uiState.previewItemId ? ITEM_BY_ID.get(uiState.previewItemId) : null;

    const equippedSummary = SLOTS.map((s) => {
      const iid = st.equipped[s.key];
      const it = iid ? ITEM_BY_ID.get(iid) : null;
      const tier = it ? TIER_BY_ID.get(it.tier) : null;
      return `<button type="button" class="pet-eq-chip ${uiState.activeSlot === s.key && uiState.view === "armory" ? "active" : ""}" data-jump-slot="${s.key}" ${tier ? `style="border-color:${tier.main};"` : ""}>${s.icon} ${it ? escapeHtml(it.name) : "Boş"}</button>`;
    }).join("");

    let bodyHtml = "";
    if (uiState.view === "breeds") {
      bodyHtml = renderBreedsView(st, db);
    } else {
      const slotItems = ITEM_CATALOG.filter((it) => {
        if (it.slot !== uiState.activeSlot) return false;
        if (uiState.activeSlot === "weapon") return it.family === uiState.activeWeaponFam;
        return true;
      });
      const currentEqId = st.equipped[uiState.activeSlot];

      bodyHtml = `
        <div class="panel-card">
          <div class="panel-title-row">
            <h3>⚒️ Zırh &amp; Silah Atölyesi</h3>
            <span class="soft-badge">10 Kademe · ${ITEM_CATALOG.length} Parça</span>
          </div>
          <p class="mini-muted" style="margin-bottom:10px;">
            Her parçayı tek tek al ve yükselt: <em>Deri → Bakır → Demir → Gümüş → Altın → Zümrüt → Yakut → Elmas → Obsidyen → Göksel Ejderha</em>. İstediğin parçayı <strong>👁️ Dene</strong> ile yoldaşının üzerinde önceden görebilirsin!
          </p>

          <div class="pet-slot-tabs">
            ${SLOTS.map((s) => `
              <button type="button" class="pet-slot-tab ${uiState.activeSlot === s.key ? "active" : ""}" data-arm-slot="${s.key}">
                <span>${s.icon}</span><span>${s.label}</span>
              </button>
            `).join("")}
          </div>

          ${uiState.activeSlot === "weapon" ? `
            <div class="chip-wrap" style="margin-bottom:10px;">
              ${WEAPON_FAMILIES.map((wf) => `
                <button type="button" class="chip-opt sm ${uiState.activeWeaponFam === wf.key ? "active" : ""}" data-weap-fam="${wf.key}">${wf.icon} ${wf.label}</button>
              `).join("")}
            </div>
          ` : ""}

          ${currentEqId ? `
            <div style="margin-bottom:8px;display:flex;justify-content:flex-end;">
              <button type="button" class="mini-btn" id="petUnequipSlotBtn">Bu Slotu Çıkar</button>
            </div>
          ` : ""}

          <div class="pet-items-grid">
            ${slotItems.map((it) => {
              const tier = TIER_BY_ID.get(it.tier);
              const owned = ownedSet.has(it.id);
              const equipped = currentEqId === it.id;
              const isPreviewing = uiState.previewItemId === it.id;
              const prevOwned = !it.reqId || ownedSet.has(it.reqId);
              const prevName = it.reqId ? ITEM_BY_ID.get(it.reqId)?.name : "";
              const canAfford = st.coins >= it.cost;

              let btnHtml = "";
              if (equipped) {
                btnHtml = `<button type="button" class="mini-btn primary" disabled>Kuşanıldı ✓</button>`;
              } else if (owned) {
                btnHtml = `<button type="button" class="dark-pill-btn sm" data-equip-item="${it.id}">Kuşan</button>`;
              } else if (!prevOwned) {
                btnHtml = `
                  <div style="display:flex;gap:5px;align-items:center;">
                    <button type="button" class="mini-btn ${isPreviewing ? "primary" : ""}" data-preview-item="${it.id}" title="Üzerinde dene">👁️ ${isPreviewing ? "Kapat" : "Dene"}</button>
                    <button type="button" class="mini-btn" disabled title="Önce ${escapeHtml(prevName)} alınmalı">🔒 K.${it.tier - 1}</button>
                  </div>
                `;
              } else {
                btnHtml = `
                  <div style="display:flex;gap:5px;align-items:center;">
                    <button type="button" class="mini-btn ${isPreviewing ? "primary" : ""}" data-preview-item="${it.id}" title="Üzerinde dene">👁️</button>
                    <button type="button" class="${canAfford ? "dark-pill-btn sm" : "light-pill-btn sm"}" data-buy-item="${it.id}" ${canAfford ? "" : "disabled"}>🪙 ${it.cost}</button>
                  </div>
                `;
              }

              return `
                <div class="pet-item-card ${equipped ? "equipped" : ""} ${!owned && !prevOwned ? "locked" : ""} ${isPreviewing ? "previewing" : ""}">
                  <div class="pet-tier-bar" style="background:linear-gradient(180deg,${tier.light},${tier.main},${tier.dark});"></div>
                  <div style="flex:1;min-width:0;">
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                      <strong style="font-size:13.2px;">${escapeHtml(it.name)}</strong>
                      <span class="pet-rarity-pill ${tier.rCls}">${escapeHtml(tier.rarity)}</span>
                    </div>
                    <div class="mini-muted" style="margin-top:2px;font-size:11.3px;">
                      K.${tier.id} · ${escapeHtml(tier.name)} · +${it.power} Güç${!owned && !prevOwned ? ` · Önce ${escapeHtml(prevName)}` : ""}
                    </div>
                  </div>
                  ${btnHtml}
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;
    }

    root.innerHTML = `
      <div class="panel-card pet-hero-stage">
        <div class="pet-stage-top">
          <div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong style="font-size:16px;">${escapeHtml(st.petName)}</strong>
              <span class="soft-badge">Sv. ${lvl}</span>
              <span class="soft-badge">⚡ Güç ${power}</span>
            </div>
            <div class="mini-muted" style="margin-top:2px;">${escapeHtml(breed.name)}</div>
          </div>
          <div class="pet-coin-pill">🪙 ${st.coins}</div>
        </div>

        ${previewItem ? `
          <div class="pet-preview-banner">
            <span>👁️ Önizleme: <strong>${escapeHtml(previewItem.name)}</strong> (${escapeHtml(TIER_BY_ID.get(previewItem.tier)?.rarity || "")})</span>
            <button type="button" class="mini-btn" id="petClearPreviewBtn">Kapat</button>
          </div>
        ` : ""}

        <div class="pet-canvas-wrap">
          ${renderCompanionSvg(st, 224, previewItem)}
        </div>

        <div class="pet-equipped-strip">${equippedSummary}</div>

        <div class="btn-row" style="margin-top:10px;">
          <button type="button" class="${uiState.view === "armory" ? "dark-pill-btn sm" : "light-pill-btn sm"}" style="flex:1;" id="petTabArmoryBtn">⚔️ Zırh &amp; Silah (${st.ownedItems.length}/${ITEM_CATALOG.length})</button>
          <button type="button" class="${uiState.view === "breeds" ? "dark-pill-btn sm" : "light-pill-btn sm"}" style="flex:1;" id="petTabBreedsBtn">🐾 Irk &amp; İsim (${totalBreeds})</button>
        </div>
      </div>

      ${bodyHtml}
    `;

    bindEvents(root, st);
  }

  function bindEvents(root, st) {
    root.querySelector("#petTabArmoryBtn")?.addEventListener("click", () => { uiState.view = "armory"; render(); });
    root.querySelector("#petTabBreedsBtn")?.addEventListener("click", () => {
      uiState.view = "breeds";
      uiState.pickerSpecies = st.species || "cat";
      uiState.pickerGroup = null;
      uiState.pickerQuery = "";
      uiState.pickerLimit = 24;
      render();
    });
    root.querySelector("#petBackToArmoryBtn")?.addEventListener("click", () => { uiState.view = "armory"; render(); });
    root.querySelector("#petClearPreviewBtn")?.addEventListener("click", () => { uiState.previewItemId = null; render(); });

    root.querySelectorAll("[data-jump-slot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.view = "armory";
        uiState.activeSlot = btn.dataset.jumpSlot;
        render();
      });
    });

    root.querySelectorAll("[data-arm-slot]").forEach((btn) => {
      btn.addEventListener("click", () => { uiState.activeSlot = btn.dataset.armSlot; render(); });
    });

    root.querySelectorAll("[data-weap-fam]").forEach((btn) => {
      btn.addEventListener("click", () => { uiState.activeWeaponFam = btn.dataset.weapFam; render(); });
    });

    root.querySelector("#petUnequipSlotBtn")?.addEventListener("click", () => {
      const cur = loadState();
      cur.equipped[uiState.activeSlot] = null;
      saveState(cur, true);
      render();
    });

    root.querySelectorAll("[data-preview-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.previewItem;
        uiState.previewItemId = (uiState.previewItemId === id) ? null : id;
        render();
        if (uiState.previewItemId) {
          root.querySelector(".pet-hero-stage")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
    });

    root.querySelectorAll("[data-buy-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = ITEM_BY_ID.get(btn.dataset.buyItem);
        if (!it) return;
        const cur = loadState();
        if (cur.ownedItems.includes(it.id)) return;
        if (it.reqId && !cur.ownedItems.includes(it.reqId)) {
          window.MiraUI?.showToast?.("Önce bir önceki kademeyi açmalısın.");
          return;
        }
        if (cur.coins < it.cost) {
          window.MiraUI?.showToast?.(`Yeterli Pati Altının yok (${it.cost - cur.coins} 🪙 daha lazım).`);
          return;
        }
        cur.coins -= it.cost;
        cur.ownedItems.push(it.id);
        cur.equipped[it.slot] = it.id;
        uiState.previewItemId = null;
        saveState(cur, true);
        window.MiraUI?.showToast?.(`${it.name} alındı ve kuşanıldı! ✨`);
        render();
      });
    });

    root.querySelectorAll("[data-equip-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = ITEM_BY_ID.get(btn.dataset.equipItem);
        if (!it) return;
        const cur = loadState();
        if (!cur.ownedItems.includes(it.id)) return;
        cur.equipped[it.slot] = it.id;
        uiState.previewItemId = null;
        saveState(cur, true);
        window.MiraUI?.showToast?.(`${it.name} kuşanıldı ✓`);
        render();
      });
    });

    // Breed picker events
    root.querySelector("#petAllGroupsDetails")?.addEventListener("toggle", (e) => {
      uiState.showAllGroups = e.target.open;
    });
    root.querySelector("#petCustomizeDetails")?.addEventListener("toggle", (e) => {
      uiState.showCustomize = e.target.open;
    });

    root.querySelector("#petSaveNameBtn")?.addEventListener("click", () => {
      const name = ($("petNameInput")?.value || "").trim().slice(0, 28);
      if (!name) return;
      const cur = loadState();
      cur.petName = name;
      saveState(cur, true);
      window.MiraUI?.showToast?.(`Yoldaşının adı '${name}' olarak kaydedildi 🐾`);
      render();
    });

    root.querySelectorAll("[data-pet-sp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.pickerSpecies = btn.dataset.petSp;
        uiState.pickerGroup = null;
        uiState.pickerQuery = "";
        uiState.pickerLimit = 24;
        uiState.showAllGroups = false;
        render();
      });
    });

    root.querySelectorAll("[data-pick-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.pickerGroup = btn.dataset.pickGroup;
        uiState.pickerLimit = 24;
        render();
      });
    });

    root.querySelector("#petClearGroupBtn")?.addEventListener("click", () => {
      uiState.pickerGroup = null;
      uiState.pickerLimit = 24;
      render();
    });

    root.querySelector("#petShowMoreBreedsBtn")?.addEventListener("click", () => {
      uiState.pickerLimit += 30;
      render();
    });

    root.querySelectorAll("[data-cat-pat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = loadState();
        cur.catPattern = btn.dataset.catPat;
        saveState(cur, true);
        render();
      });
    });

    root.querySelector("#petBreedSearch")?.addEventListener("input", (e) => {
      uiState.pickerQuery = e.target.value;
      uiState.pickerLimit = 24;
      render();
      const inp = $("petBreedSearch");
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });

    root.querySelectorAll("[data-pick-breed]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = getBreed(btn.dataset.pickBreed);
        const cur = loadState();
        cur.species = b.sp;
        cur.breedId = b.id;
        saveState(cur, true);
        window.MiraUI?.showToast?.(`${b.name} yoldaşın olarak seçildi! 🐾`);
        render();
      });
    });
  }

  function init() {
    updateHomeBanner();
    hydrateFromLocalServer();
  }

  window.MiraPetCompanion = {
    init,
    render,
    updateHomeBanner,
    awardTaskComplete,
    awardSubstepDone,
    awardFocusSession,
    awardCareCheckin,
    getState: loadState,
    applyCloudState,
    openInDiscover() {
      window.MiraUI?.switchTab?.("discover");
      setTimeout(() => {
        document.querySelector('#discoverSegControl [data-dseg="pet"]')?.click();
      }, 30);
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
