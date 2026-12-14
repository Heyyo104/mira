#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="${HOME}/MIRA_Keystore_Yedek"
mkdir -p "$OUT_DIR"
KS_PATH="${OUT_DIR}/mira-release.jks"
ALIAS="mira"

if ! command -v keytool >/dev/null 2>&1; then
  echo "HATA: keytool bulunamadi. JDK 17 kurulu olmali."
  exit 1
fi

if [ -f "$KS_PATH" ]; then
  echo "[UYARI] Kalici keystore zaten var: $KS_PATH (uzerine yazilmadi)"
  echo "Tek satir Base64:"
  base64 "$KS_PATH" | tr -d '\r\n '
  echo ""
  exit 0
fi

read -r -s -p "Guclu bir keystore sifresi gir (en az 6 karakter): " PASS
echo ""
if [ "${#PASS}" -lt 6 ]; then
  echo "HATA: Sifre en az 6 karakter olmali."
  exit 1
fi
read -r -p "Gelistirici adin (orn. Kasif Han): " OWNER
OWNER="${OWNER:-MIRA Developer}"

keytool -genkeypair -v \
  -keystore "$KS_PATH" \
  -storetype PKCS12 \
  -alias "$ALIAS" \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass "$PASS" -keypass "$PASS" \
  -dname "CN=${OWNER}, OU=Mobile, O=MIRA, L=Istanbul, C=TR"

echo ""
echo "================================================================="
echo "[OK] Kalici keystore olusturuldu: $KS_PATH"
echo "================================================================="
echo "GitHub -> Settings -> Secrets and variables -> Actions altina su 4 kaydi ekle:"
echo "  1) ANDROID_KEYSTORE_BASE64   -> Asagidaki tek satir metin"
echo "  2) ANDROID_KEYSTORE_PASSWORD -> Girdigin sifre"
echo "  3) ANDROID_KEY_ALIAS         -> mira"
echo "  4) ANDROID_KEY_PASSWORD      -> Ayni sifre"
echo ""
echo "--- ANDROID_KEYSTORE_BASE64 BASLANGIC ---"
base64 "$KS_PATH" | tr -d '\r\n '
echo ""
echo "--- ANDROID_KEYSTORE_BASE64 BITIS ---"
echo ""
keytool -list -v -keystore "$KS_PATH" -storepass "$PASS" -alias "$ALIAS" | grep "SHA256:" || true
