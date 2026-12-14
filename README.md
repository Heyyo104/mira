# MİRA v2.11.0 — Çoklu Dil (105 Dil), DEHB Testleri, Topluluk/Forum/DM & Bulut Eşitleme

MİRA v2.11.0; **Windows (`.exe`), Web (PWA), Android (kalıcı imzalı `.apk`) ve iPhone (PWA + sideload `.ipa`)** sürümlerinin tamamında çoklu dil desteğiyle çalışır:

- **Adım Adım İş Bölücü Hızlı Destek:** Kullanıcı Hızlı Destek'te yapması gereken herhangi bir işi yazdığında MİRA destekleyici konuşmasını sürdürür, işi 4–5 basit aşamaya bölüp nasıl yapılacağını gösterir, işaretlenebilir ilerleme çubuğu sunar ve tek tıkla Görevler listesine alt adımlarıyla ekler.
- **105 Dil Desteği + RTL:** Avrupa'da konuşulan tüm diller (40) ve dünya genelinde en çok konuşulan diller (16) **çevrimdışı gömülü arayüz sözlüğüyle** hazırdır; ek 49 dünya dili ile toplam **105 dil** desteklenir (Arapça, Urduca, Farsça, İbranice vb. için otomatik sağdan sola `RTL` düzeni ve çevrimiçi önbellekli tam metin + gönderi çevirisi dahil).
- **Bilimsel DEHB Ön Tarama Testleri:** Yetişkin (18+ · DSÖ WHO ASRS-v1.1), Ergen (13–17 · ASRS-v1.1 Ergen) ve Çocuk (6–12 · Ebeveyn SNAP-IV).
- **DEHB Topluluğu (Ana Akış · Forumlar · DM · Engelleme · Instagram Tarzı Profil Fotoğrafı & Biyografi):** Gönderi paylaşma, tek tıkla gönderi çevirme (`🌐`), forum kurma/katılma, RLS korumalı özel sohbet ve engelleme.
- **Bilimsel DEHB Makale Kütüphanesi:** 1902–2026 arası 12 hakemli makale.

- **Bağımsız Geliştirici Destek Kartı (Buy Me a Coffee):** Uygulama içinde haftada en fazla 1 kez çıkan kapatılabilir nazik pencere, Profil → Ayarlar'da sabit destek kartı ve tanıtım sitesinin sağ alt köşesinde kapatılabilir destek butonu. Buy Me a Coffee hesabını açtığında tek yapman gereken GitHub Secrets'a `MIRA_BUYMEACOFFEE_URL` eklemek (veya `support-config.js` dosyasını doldurmak).

## Yayına Alma (Kalan Adımlar)
1. **Supabase (2. Adım):** `supabase/schema.sql` içeriğini Supabase **SQL Editor**'da çalıştır.
2. **GitHub & 6 Secret (3–4. Adım):** Klasör içeriğini GitHub depona yükle (`main`), 6 Secret'ı ekle.
3. **Yayınla (5. Adım):** Actions sekmesinden önce **Deploy MİRA Website & PWA to GitHub Pages**, ardından **Build & Publish MİRA v2.11.0** (`v2.11.0`) iş akışlarını başlat.
