# MIRA v2.0 — Android Kalici Imza Anahtari (Keystore) Tek Seferlik Olusturucu (Windows PowerShell)
# Kullanim: PowerShell'de klasor icinde `.\scripts\android_keystore_olustur.ps1` calistir.

$ErrorActionPreference = "Stop"

function Find-Keytool {
    $cmd = Get-Command keytool -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        "$env:ProgramFiles\Android\Android Studio\jbr\bin\keytool.exe",
        "$env:ProgramFiles\Android\Android Studio\jre\bin\keytool.exe",
        "$env:LOCALAPPDATA\Programs\Android Studio\jbr\bin\keytool.exe"
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    throw "keytool bulunamadi. JDK 17 veya Android Studio kurulu olmali."
}

$keytool = Find-Keytool
$outDir = Join-Path $env:USERPROFILE "MIRA_Keystore_Yedek"
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$ksPath = Join-Path $outDir "mira-release.jks"
$alias = "mira"

if (Test-Path $ksPath) {
    Write-Host "[UYARI] Kalici keystore zaten var: $ksPath" -ForegroundColor Yellow
    Write-Host "Mevcut anahtari EZMIYORUZ. Base64 ciktisini yeniden kopyaliyoruz..." -ForegroundColor Yellow
    $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($ksPath))
    $b64 | Set-Clipboard
    Write-Host "[OK] Tek satir Base64 panoya kopyalandi (ANDROID_KEYSTORE_BASE64)." -ForegroundColor Green
    exit 0
}

Write-Host "=== MIRA Android Kalici Imza Anahtari Olusturma ===" -ForegroundColor Cyan
$secPass = Read-Host "Guclu bir keystore sifresi belirle (en az 8 karakter)" -AsSecureString
$BSTR = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPass)
$pass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($BSTR)
if ($pass.Length -lt 6) { throw "Sifre en az 6 karakter olmali." }

$ownerName = Read-Host "Gelistirici adin (orn. Kasif Han)"
if ([string]::IsNullOrWhiteSpace($ownerName)) { $ownerName = "MIRA Developer" }

& $keytool -genkeypair -v `
    -keystore $ksPath `
    -storetype PKCS12 `
    -alias $alias `
    -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $pass -keypass $pass `
    -dname "CN=$ownerName, OU=Mobile, O=MIRA, L=Istanbul, C=TR"

if (-not (Test-Path $ksPath)) { throw "Keystore olusturulamadi." }

$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes($ksPath))
$b64 | Set-Clipboard

Write-Host ""
Write-Host "=================================================================" -ForegroundColor Green
Write-Host "[OK] Kalici keystore olusturuldu: $ksPath" -ForegroundColor Green
Write-Host "[OK] Tek satir Base64 metni PANOYA KOPYALANDI!" -ForegroundColor Green
Write-Host "=================================================================" -ForegroundColor Green
Write-Host "Simdi GitHub deponda: Settings -> Secrets and variables -> Actions -> New repository secret"
Write-Host "Asagidaki 4 secret'i birebir ayni isimle ekle:"
Write-Host "  1) ANDROID_KEYSTORE_BASE64   -> Ctrl+V ile yapistir (su an panoda)"
Write-Host "  2) ANDROID_KEYSTORE_PASSWORD -> Az once girdigin sifre"
Write-Host "  3) ANDROID_KEY_ALIAS         -> mira"
Write-Host "  4) ANDROID_KEY_PASSWORD      -> Ayni sifre (PKCS12 icin ayni olmali)"
Write-Host ""
Write-Host "Sertifika SHA-256 parmak izin (dogrulama icin):" -ForegroundColor Cyan
& $keytool -list -v -keystore $ksPath -storepass $pass -alias $alias | Select-String "SHA256:"
Write-Host ""
Write-Host "[ONEMLI] $ksPath dosyasini ve sifreni harici/bulut yedegine kaydet. ASLA GitHub reposuna yukleme!" -ForegroundColor Yellow
