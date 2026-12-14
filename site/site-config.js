/**
 * MİRA Web Sitesi — Otomatik GitHub Releases Bağlantı Yapılandırması
 *
 * Site GitHub Pages üzerinde (https://KULLANICI_ADIN.github.io/DEPO_ADIN/) açıldığında
 * kullanıcı adını ve depo adını OTOMATİK algılar; Windows (.exe), Android (.apk) ve
 * iPhone (.ipa) butonları doğrudan GitHub Releases indirme dosyalarına bağlanır.
 *
 * Özel alan adı (custom domain) kullanırsan yalnızca githubOwner ve githubRepo alanlarını doldur.
 */
window.MIRA_SITE_CONFIG = {
  version: "v2.11.0",

  // Özel alan adı kullanıyorsan bunları doldur (GitHub Pages'te boş bırakınca otomatik bulunur):
  githubOwner: "",
  githubRepo: "",

  // GitHub Actions tarafından Releases'a otomatik yüklenen dosya adları:
  windowsAssetName: "MIRA-Windows.exe",
  androidAssetName: "MIRA-Android.apk",
  iosAssetName: "MIRA-iPhone.ipa",

  // Henüz GitHub'a yüklenmeden yerel önizlemede açılırsa yedek adres:
  fallbackGithubUrl: "https://github.com",

  // Site içindeki canlı çalışan MİRA Web Sürümü
  webAppUrl: "./app/index.html",
};
