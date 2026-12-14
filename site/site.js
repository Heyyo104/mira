(() => {
  "use strict";

  const THEME_KEY = "mira_theme_v14";
  const cfg = window.MIRA_SITE_CONFIG || {};

  function applyTheme(mode) {
    const isDark = mode === "dark";
    document.body.classList.toggle("dark-theme", isDark);
    localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
    const icon = document.getElementById("siteThemeIcon");
    if (icon) icon.textContent = isDark ? "☀️" : "🌙";
  }

  applyTheme(localStorage.getItem(THEME_KEY) || "light");
  document.getElementById("siteThemeBtn")?.addEventListener("click", () => {
    const next = document.body.classList.contains("dark-theme") ? "light" : "dark";
    applyTheme(next);
  });

  if (cfg.version) {
    document.querySelectorAll("[data-mira-version]").forEach((el) => {
      el.textContent = cfg.version;
    });
  }

  // Auto-detect GitHub owner & repo from *.github.io/<repo>/ URL!
  function resolveGithubRepo() {
    let owner = (cfg.githubOwner || "").trim();
    let repo = (cfg.githubRepo || "").trim();
    const host = (window.location.hostname || "").toLowerCase();
    if ((!owner || !repo) && host.endsWith(".github.io")) {
      const autoOwner = host.slice(0, -".github.io".length);
      const segments = (window.location.pathname || "/").split("/").filter(Boolean);
      const autoRepo = segments.length > 0 ? segments[0] : `${autoOwner}.github.io`;
      owner = owner || autoOwner;
      repo = repo || autoRepo;
    }
    if (owner && repo) return { owner, repo };
    return null;
  }

  const detected = resolveGithubRepo();
  const baseRepoUrl = detected
    ? `https://github.com/${detected.owner}/${detected.repo}`
    : (cfg.fallbackGithubUrl || "https://github.com");

  const directReleaseUrl = (assetName) =>
    detected
      ? `${baseRepoUrl}/releases/latest/download/${assetName}`
      : baseRepoUrl;

  const winUrl = directReleaseUrl(cfg.windowsAssetName || "MIRA-Windows.exe");
  const andUrl = directReleaseUrl(cfg.androidAssetName || "MIRA-Android.apk");
  const iosUrl = directReleaseUrl(cfg.iosAssetName || "MIRA-iPhone.ipa");

  const bindHref = (selector, url, openNewTab = false) => {
    document.querySelectorAll(selector).forEach((el) => {
      el.setAttribute("href", url);
      if (openNewTab) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    });
  };

  bindHref("[data-link='windows']", winUrl, true);
  bindHref("[data-link='android']", andUrl, true);
  bindHref("[data-link='ios']", iosUrl, true);
  bindHref("[data-link='github']", detected ? `${baseRepoUrl}/releases` : baseRepoUrl, true);
  bindHref("[data-link='webapp']", cfg.webAppUrl || "./app/index.html", false);

  const noteEl = document.getElementById("githubStatusNote");
  if (noteEl && detected) {
    noteEl.innerHTML = `<strong>Doğrudan İndirme Aktif:</strong> Tüm platform paketleri <code>${detected.owner}/${detected.repo}</code> GitHub Releases üzerinden tek tıkla doğrudan indirilir.`;
  }

  // Interactive ADHD Presentation Tabs
  const tabBtns = document.querySelectorAll("[data-adhd-tab]");
  const tabPanels = document.querySelectorAll("[data-adhd-panel]");
  tabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.adhdTab;
      tabBtns.forEach((b) => {
        const active = b.dataset.adhdTab === target;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      tabPanels.forEach((p) => {
        p.classList.toggle("active", p.dataset.adhdPanel === target);
      });
    });
  });
})();
