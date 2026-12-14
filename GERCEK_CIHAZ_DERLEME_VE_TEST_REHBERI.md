# MİRA v1.9 — Gerçek Cihaz Derleme ve Doğrulama Rehberi (Android & iOS)

Bu rehber, MİRA Android (Kotlin/Gradle) ve iPhone (Swift/XcodeGen) projelerini gerçek cihazda sorunsuz derlemek ve platforma özgü izin/API akışlarını doğrulamak için hazırlanmıştır.

> **Not:** Bu projeler yerel Android SDK / macOS Xcode ortamı gerektirdiğinden APK/IPA çıktıları doğrudan kendi bilgisayarındaki Android Studio veya macOS Xcode üzerinden derlenmelidir.

---

## 1. Android (Android Studio — Windows / macOS / Linux)

### Ön Koşullar
- **Android Studio Ladybug (2024.2+)** veya üzeri
- **JDK 17** (Android Studio içindeki gömülü JBR 17 yeterlidir)
- **Android SDK 35** (Compile/Target SDK 35, Min SDK 26 / Android 8.0+)

### Adım Adım Derleme
1. `MIRA_Android_Studio` klasörünü Android Studio ile aç (`File → Open`).
2. `gradle/wrapper/gradle-wrapper.properties` dosyası **Gradle 8.9** sürümüne sabitlenmiştir (AGP `8.5.2` + Kotlin `2.0.20` ile uyumludur). Android Studio ilk açılışta eksik `gradle-wrapper.jar` dosyasını otomatik indirip senkronize eder. Terminalden derleyeceksen bir kez `gradle wrapper` çalıştırman yeterlidir.
3. **Health Connect SDK:** `app/build.gradle.kts` içinde alfa yerine kararlı **`androidx.health.connect:connect-client:1.1.0`** sürümü tanımlıdır.
4. **Release / R8 Koruması:** `app/proguard-rules.pro` dosyası `@JavascriptInterface` (`MiraJsBridge`) ve arka plan bileşenlerini koruyacak şekilde eklendi.
5. `Build → Build Bundle(s) / APK(s) → Build APK(s)` veya USB hata ayıklama açık telefonuna **Run (▶)** ile kur.

### Gerçek Android Cihaz Test Listesi
- [ ] **Çevrimdışı Açılış:** Uçak modunda açıldığında görev ekleme, odak sayacı ve hızlı destek çalışıyor mu?
- [ ] **Kullanım Erişimi (Dijital Sağlık):** İzin verildikten sonra `Bugünkü Uygulamalar` listesi doluyor mu ve `FocusGuardService` arka planda pil tüketmeden (45 sn önbellekli) çalışıyor mu?
- [ ] **Health Connect (Samsung Health / Galaxy Watch):** Samsung Health → Ayarlar → Health Connect açıkken kısmi izin (sadece Uyku + Adım) verildiğinde rozet `Bağlı · Otomatik ✓` oluyor mu?
- [ ] **Wi-Fi Eşleştirme & Otomatik Eşitleme:** Bilgisayarda `python start_mira.py` çalışırken Ayarlar → Gelişmiş → `Bilgisayar ↔ Telefon Otomatik Eşitleme` alanına PC LAN adresini + 6 haneli PIN'i gir → görev/odak verileri iki yönlü birleşiyor mu?
- [ ] **Bildirimden "Aldım ✓":** İlaç bildirimi geldiğinde uygulama kapalıyken `Aldım ✓` tuşuna bas → uygulamayı açınca kayıt otomatik eklendi mi?

---

## 2. iPhone / iOS (Xcode — macOS)

### Ön Koşullar
- **macOS + Xcode 15.4 / 16+**
- **XcodeGen:** `brew install xcodegen`
- **Apple Developer Hesabı** (Family Controls / Screen Time yetkisi için ücretli Developer hesabı + Apple'dan Family Controls distribution onayı gerekir; yerel geliştirme testlerinde Xcode Personal Team sınırlı izin verebilir).

### Adım Adım Derleme
1. Terminalde `MIRA_iOS_Xcode` klasörüne gir ve projeyi üret:
   ```bash
   xcodegen generate
   open MIRA.xcodeproj
   ```
2. Xcode'da **4 hedefin tamamı** için **Signing & Capabilities** sekmesinden kendi **Team** hesabını ve benzersiz Bundle ID ön ekini (örn. `com.seninadin.mira`) seç.

### 4 Hedefin Yetki Matrisi (Doğrulama)
| Hedef (Target) | `.entitlements` Dosyası | Gerekli Yetkiler |
|---|---|---|
| `MIRA` (Ana Uygulama) | `MIRA/MIRA.entitlements` | App Groups (`group.com.mira.adhd`), HealthKit (+ Background Delivery), Family Controls |
| `ShieldConfigurationExtension` | `ShieldConfigurationExtension/ShieldConfiguration.entitlements` | App Groups, Family Controls (**HealthKit YOK**) |
| `DeviceActivityMonitorExtension` | `DeviceActivityMonitorExtension/DeviceActivityMonitor.entitlements` | App Groups, Family Controls (**HealthKit YOK**) |
| `MiraWidgetExtension` | `MiraWidgetExtension/MiraWidget.entitlements` | Yalnızca App Groups (**HealthKit ve Family Controls YOK**) |

> Önemli: Bundle ID ön ekini değiştirirsen tüm `.swift` ve `.entitlements` dosyalarındaki `group.com.mira.adhd` App Group adını da aynı yeni adla eşleştir.

### Gerçek iPhone Test Listesi
- [ ] **iOS 17+ WidgetKit:** Ana ekrana MİRA widget'ı eklendiğinde sarı `containerBackground` uyarısı olmadan temiz görünüyor mu?
- [ ] **Mikrofon İzni (`WKUIDelegate`):** Sesle görev ekle tuşuna basıldığında iOS mikrofon izin penceresi açılıyor mu?
- [ ] **Screen Time (Family Controls):** `Screen Time İzni Ver` → `Uygulama Seç (iOS)` ile seçilen uygulamalar odak sırasında ve günlük sınır dolduğunda kalkan ekranını gösteriyor mu?
- [ ] **Apple Sağlık (HealthKit):** İzin sonrası uyku/adım/nabız/HRV verileri çekiliyor ve uygulama kapatılıp açıldığında izin durumu korunuyor mu?
- [ ] **Koyu Mod & Wi-Fi Eşleştirme:** Tema değişince sistem durum çubuğu güncelleniyor mu? Bilgisayardaki 6 haneli PIN ile otomatik eşitleme çalışıyor mu?
