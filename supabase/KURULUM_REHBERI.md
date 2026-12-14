# MİRA v2.11 — Supabase Kurulum Rehberi (Google · X · Meta · Telefon SMS · 2FA)

Bu adımları **yalnızca bir kez** yaptığında 4 platformun tamamında çoklu giriş, gizli kullanıcı adı, e-posta 2FA, topluluk/DM, Yoldaşım ve hata raporları çalışır.

## 1) Veritabanı Şeması
- **SQL Editor → New query** içine `supabase/schema.sql` içeriğini yapıştırıp **Run** de.
  *(Gizli kullanıcı adları yalnızca hesap sahibinin görebileceği `mira_private_accounts` tablosunda RLS ile korunur.)*

## 2) E-posta Onayı & Gmail 2FA (6 Haneli Kod)
1. **Authentication → Providers → Email** içinde **"Confirm email"** seçeneğini **AÇIK** bırak.
2. **Authentication → Email Templates → Magic Link** şablonuna ekle:
   ```html
   <p>MİRA 6 haneli doğrulama kodun: <strong>{{ .Token }}</strong></p>
   ```

## 3) Redirect URLs (Tüm OAuth Sağlayıcıları İçin Ortak)
**Authentication → URL Configuration → Redirect URLs** listesine şu 3 adresi ekle:
- `https://KULLANICI_ADIN.github.io/DEPO_ADIN/app/index.html` *(Web / PWA)*
- `http://127.0.0.1:8000/api/cloud/auth/oauth/callback` *(Windows PC)*
- `mira://auth/callback` *(Android & iPhone)*

## 4) Sosyal Giriş Sağlayıcıları (Supabase Callback: `https://PROJE_ID.supabase.co/auth/v1/callback`)
- **Google:** Google Cloud Console → OAuth Client ID → Supabase **Providers → Google**.
- **X (Twitter):** X Developer Portal → OAuth 2.0 Client ID & Secret → Supabase **Providers → Twitter**.
- **Meta (Facebook):** Meta for Developers → Facebook Login App ID & Secret → Supabase **Providers → Facebook**.
  *(Not: Meta, Aralık 2024'te kişisel Instagram hesapları için Instagram Basic Display girişini kapattığı için Meta ekosistemi üzerinden resmi olarak Facebook Login desteklenir.)*

## 5) Telefon Numarasıyla Giriş (SMS OTP — İsteğe Bağlı)
- **Authentication → Providers → Phone** bölümünü açıp bir SMS sağlayıcı (Twilio, Vonage veya MessageBird) bağla.
- *Ücret notu:* E-posta, Google, X ve Meta ücretsizdir; SMS gönderimi seçtiğin SMS operatörünün mesaj başına ücretlendirmesine tabidir.

## 6) GitHub Secrets
`MIRA_SUPABASE_URL` ve `MIRA_SUPABASE_ANON_KEY` değerlerini GitHub → **Settings → Secrets and variables → Actions** altına ekle.
