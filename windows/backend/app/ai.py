from __future__ import annotations

import json
import logging
import random
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from .config import get_bundle_root, settings
from .safety import ensure_medication_safety, normalize_turkish, tokenize_turkish

logger = logging.getLogger("mira.ai")

_DATA_PATH = (get_bundle_root() / "app" / "data" / "support_banks.json") if not (Path(__file__).resolve().parent / "data" / "support_banks.json").is_file() else (Path(__file__).resolve().parent / "data" / "support_banks.json")
_SUPPORT_DATA: dict[str, Any] = json.loads(_DATA_PATH.read_text(encoding="utf-8"))

VALID_MODES = set(_SUPPORT_DATA["banks"].keys())

_STOPWORDS_TR = {
    "ve", "veya", "ama", "fakat", "cunku", "gibi", "icin", "ile", "bir", "bu", "su", "o",
    "ben", "sen", "biz", "cok", "az", "daha", "en", "hem", "ya", "da", "de", "ki", "mi",
    "mu", "suan", "simdi", "bugun", "yarin", "dun", "hic", "hep", "artik", "zaten", "bile",
    "olarak", "kadar", "sonra", "once", "gerek", "lazim", "istiyorum", "istemiyorum",
    "yapamiyorum", "edemiyorum", "oluyor", "olmuyor", "var", "yok", "nasil", "neden",
    "biraz", "asiri", "fazla", "gercekten", "sadece", "galiba", "sanirim", "kendimi",
    "hissediyorum", "zor", "zorlaniyorum", "bunaldim", "yorgunum", "bana", "asla", "onerme",
    "soyleme", "yapma", "deme", "isteme", "olmasin", "yerine",
}


class GeminiClient:
    """Optional Gemini REST client using pure Python standard library (zero external DLLs)."""

    @property
    def enabled(self) -> bool:
        return bool(settings.gemini_api_key.strip())

    def generate_json(self, prompt: str, temperature: float = 0.25) -> dict[str, Any] | None:
        if not self.enabled:
            return None
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{settings.gemini_model}:generateContent"
        )
        payload = json.dumps({
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": temperature,
                "responseMimeType": "application/json",
            },
        }).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": settings.gemini_api_key,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(text)
            return parsed if isinstance(parsed, dict) else None
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="ignore")[:200]
            logger.warning("Gemini HTTP error %s: %s", exc.code, body)
            return None
        except Exception as exc:
            logger.warning("Gemini request failed, falling back to local engine: %s", exc)
            return None


gemini = GeminiClient()


def _has_term(tokens: list[str], term: str) -> bool:
    return any(tok == term or (len(term) >= 4 and tok.startswith(term)) for tok in tokens)


def _guess_category(text: str) -> str:
    tokens = tokenize_turkish(text)
    mapping = {
        "study": ["tez", "tezi", "tezim", "odev", "ders", "sinav", "kaynak", "makale", "universite", "proje", "sunum"],
        "work": ["is", "isi", "iste", "isim", "toplanti", "musteri", "ofis", "staj", "mail", "rapor", "fatura"],
        "health": ["doktor", "ilac", "spor", "yuruyus", "randevu", "saglik", "uyku", "eczane"],
        "home": ["temizlik", "camasir", "bulasik", "alisveris", "ev", "evi", "evde", "evim", "oda", "odayi", "odam", "odada", "mutfak", "market"],
    }
    for category, words in mapping.items():
        if any(_has_term(tokens, word) for word in words):
            return category
    return "personal"


def _estimate_minutes(text: str) -> int:
    words = len(text.split())
    if words <= 5:
        return 10
    if words <= 12:
        return 20
    if words <= 24:
        return 30
    return 45


def _estimate_energy(minutes: int, text: str) -> str:
    tokens = tokenize_turkish(text)
    if minutes >= 30 or any(_has_term(tokens, w) for w in ("tez", "tezi", "tezim", "sunum", "proje", "rapor", "temizlik", "sinav")):
        return "high"
    if minutes <= 10 or any(_has_term(tokens, w) for w in ("su", "ilac", "mesaj", "mail", "ara", "randevu")):
        return "low"
    return "medium"


def _default_substeps(title: str, category: str) -> list[str]:
    templates = {
        "study": [
            f"'{title[:60]}' için ilgili dosya veya kaynağı sadece aç.",
            "Kaldığın veya başlayacağın tek başlığı/paragrafı işaretle.",
            "5 dakikalık odak sayacı başlatıp sadece ilk taslağı yaz.",
        ],
        "work": [
            f"'{title[:60]}' için gereken belgeyi veya kişiyi ekranda aç.",
            "Yapılacak ilk somut işlemi tek cümleyle netleştir.",
            "Sadece ilk 5 dakikalık parçayı tamamla.",
        ],
        "health": [
            "Gerekli bilgi, numara veya malzemeyi elinin altına al.",
            "Uygun zamanı kontrol edip tek bir adım at.",
            "Tamamladıktan sonra kaydını işaretle.",
        ],
        "home": [
            "Sadece ilk kullanacağın tek malzemeyi çıkar.",
            "Bütün alan yerine yalnızca en görünür küçük parçayı 3 dakika yap.",
            "Süre bitince dur veya istersen devam et.",
        ],
        "personal": [
            f"'{title[:60]}' için gereken tek nesneyi veya sayfayı önüne al.",
            "2 dakikada bitecek en küçük başlangıç hareketini yap.",
            "Sonraki adımı bitirmek zorunda olmadan 5 dakika dene.",
        ],
    }
    return templates.get(category, templates["personal"])


def local_capture(text: str) -> list[dict[str, Any]]:
    cleaned = re.sub(r"\s+", " ", text).strip()
    chunks = [
        part.strip(" .;,-")
        for part in re.split(r"\n+|(?<=[.!?])\s+|,\s+|\s+bir\s+de\s+|\s+ayrica\s+", cleaned)
        if part.strip(" .;,-")
    ]
    if not chunks:
        chunks = [cleaned]
    result = []
    for chunk in chunks[:8]:
        title = chunk[:240]
        title = title[0].upper() + title[1:] if title else "Yeni görev"
        category = _guess_category(chunk)
        minutes = _estimate_minutes(chunk)
        steps = _default_substeps(title, category)
        result.append({
            "title": title,
            "notes": "",
            "category": category,
            "estimated_minutes": minutes,
            "energy_level": _estimate_energy(minutes, chunk),
            "priority": 2,
            "next_step": steps[0],
            "substeps": [{"text": s, "done": False} for s in steps],
        })
    return result


def structure_capture(
    text: str,
    difficulties: list[str],
    user_rules: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], bool]:
    rules_txt = " | ".join(r["text"] for r in (user_rules or []) if r.get("enabled"))
    prompt = f"""Aşağıdaki serbest (veya sesli dikte edilmiş) metni DEHB dostu görevlere dönüştür. Türkçe yanıt ver.
Aktif zorluklar: {", ".join(difficulties) or "belirtilmedi"}.
Kullanıcı kuralları: {rules_txt or "yok"}.
En fazla 8 görev çıkar. Her görev için 2-3 tane çok küçük, somut, 2-5 dakikalık alt adım (substeps) üret.
Sadece şu JSON şemasına uy:
{{"items":[{{"title":"...","notes":"...","category":"study|work|health|home|personal","estimated_minutes":15,"energy_level":"low|medium|high","priority":2,"next_step":"ilk somut hareket","substeps":["adım 1","adım 2","adım 3"]}}]}}
Metinde olmayan tarih uydurma.
Metin: {text}
"""
    data = gemini.generate_json(prompt)
    if data and isinstance(data.get("items"), list):
        items = []
        for raw in data["items"][:8]:
            if not isinstance(raw, dict) or not str(raw.get("title", "")).strip():
                continue
            try:
                minutes = max(1, min(600, int(raw.get("estimated_minutes", 15))))
                priority = max(1, min(3, int(raw.get("priority", 2))))
            except (TypeError, ValueError):
                minutes, priority = 15, 2
            category = str(raw.get("category", "personal"))
            if category not in {"study", "work", "health", "home", "personal"}:
                category = "personal"
            energy = str(raw.get("energy_level", "medium"))
            if energy not in {"low", "medium", "high"}:
                energy = _estimate_energy(minutes, str(raw["title"]))
            raw_subs = raw.get("substeps") or []
            substeps = [{"text": str(s).strip()[:240], "done": False} for s in raw_subs[:4] if str(s).strip()]
            first = str(raw.get("next_step", "")).strip()[:400]
            if not substeps:
                fallback = _default_substeps(str(raw["title"]), category)
                substeps = [{"text": s, "done": False} for s in fallback]
            if not first:
                first = substeps[0]["text"]
            items.append({
                "title": str(raw["title"]).strip()[:240],
                "notes": str(raw.get("notes", "")).strip()[:5000],
                "category": category,
                "estimated_minutes": minutes,
                "energy_level": energy,
                "priority": priority,
                "next_step": first,
                "substeps": substeps,
            })
        if items:
            return items, True
    return local_capture(text), False


def suggest_next_step(
    title: str,
    notes: str,
    difficulties: list[str],
    user_rules: list[dict[str, Any]] | None = None,
) -> tuple[str, list[str], str]:
    rules_txt = " | ".join(r["text"] for r in (user_rules or []) if r.get("enabled"))
    prompt = f"""DEHB'li bir kullanıcının görevi başlatmasına yardımcı ol. Türkçe, çok sade, kısa, yargılamayan dil kullan.
Görev: {title}
Notlar: {notes}
Aktif zorluklar: {", ".join(difficulties) or "belirtilmedi"}
Kişisel kurallar: {rules_txt or "yok"}
Görevi tik atılabilecek 3 çok küçük, somut mikro adıma böl (her biri 2-5 dakika).
Sadece JSON: {{"next_step":"...","smaller_steps":["adım 1","adım 2","adım 3"],"encouragement":"..."}}
"""
    data = gemini.generate_json(prompt)
    if data and isinstance(data.get("next_step"), str) and data["next_step"].strip():
        steps = [str(x).strip()[:240] for x in (data.get("smaller_steps") or [])[:4] if str(x).strip()]
        first = data["next_step"].strip()[:400]
        if not steps:
            steps = [first]
        return first, steps, str(data.get("encouragement", "Küçük bir başlangıç yeterli.")).strip()[:300]
    cat = _guess_category(title + " " + notes)
    steps = _default_substeps(title, cat)
    return steps[0], steps, "Bitirmek zorunda değilsin; sadece ilk kutucuğu işaretle."


def _extract_situation_context(situation: str) -> tuple[str, str, str]:
    if not situation or not situation.strip():
        return "", "", ""
    tokens = tokenize_turkish(situation)
    groups = [
        ("study", ["tez", "tezi", "tezim", "ders", "odev", "sinav", "sunum", "proje", "makale", "kaynak", "okul"], "çalışma/ders"),
        ("communication", ["mesaj", "mail", "telefon", "arama", "aramak", "yazmak", "donus", "konusma"], "mesaj/iletişim"),
        ("home", ["oda", "odayi", "odam", "ev", "evi", "evde", "bulasik", "camasir", "toparlamak", "temizlik", "mutfak", "alisveris"], "ev işi"),
        ("work", ["is", "isi", "iste", "ofis", "toplanti", "musteri", "rapor", "staj", "patron"], "iş görevi"),
    ]
    domain_key, domain_label = "", ""
    for key, words, label in groups:
        if any(_has_term(tokens, w) for w in words):
            domain_key, domain_label = key, label
            break

    orig_words = re.findall(r"[A-Za-zÇçĞğİıÖöŞşÜü0-9]+", situation)
    meaningful = []
    for w in orig_words:
        norm = normalize_turkish(w)
        if len(norm) >= 4 and norm not in _STOPWORDS_TR and not norm.isdigit():
            if norm not in [normalize_turkish(x) for x in meaningful]:
                meaningful.append(w)
        if len(meaningful) >= 2:
            break
    topic_phrase = " ".join(meaningful) if meaningful else ""
    return domain_key, domain_label, topic_phrase


def _extract_rule_terms(user_rules: list[dict[str, Any]] | None) -> tuple[set[str], set[str], bool]:
    avoid_terms: set[str] = set()
    prefer_terms: set[str] = set()
    wants_short = False
    for rule in (user_rules or []):
        if not rule.get("enabled", True):
            continue
        rtype = rule.get("rule_type", "prefer")
        tokens = [t for t in tokenize_turkish(str(rule.get("text", ""))) if len(t) >= 3 and t not in _STOPWORDS_TR]
        norm_text = normalize_turkish(str(rule.get("text", "")))
        if any(w in norm_text for w in ("uzun aciklama", "kisa tut", "az yazi", "ozet")):
            wants_short = True
        if rtype == "avoid":
            avoid_terms.update(tokens)
        elif rtype == "prefer":
            prefer_terms.update(tokens)
    return avoid_terms, prefer_terms, wants_short


def _care_candidates(mode: str, care_context: dict | None) -> list[tuple[str, str, list[str], str]]:
    if not care_context or mode not in {"crash", "low_mood", "basic_needs", "overstimulated"}:
        return []
    care_steps = _SUPPORT_DATA["care_steps"]
    candidates: list[tuple[str, str, list[str], str]] = []
    if care_context.get("ate_recently") is False:
        for text, approach, links in care_steps["food"]:
            candidates.append((text, approach, links, "care"))
    if care_context.get("drank_water") is False:
        for text, approach, links in care_steps["water"]:
            candidates.append((text, approach, links, "care"))
    sleep_hours = care_context.get("sleep_hours")
    if isinstance(sleep_hours, int) and sleep_hours < 6:
        for text, approach, links in care_steps["sleep"]:
            candidates.append((text.format(sleep_hours=sleep_hours), approach, links, "care"))
    return candidates




# ==================== v2.4: QUICK SUPPORT STEP-BY-STEP TASK BREAKDOWN ====================
_TASK_INTENT_CUES = (
    "lazim", "gerek", "gerekiyor", "gerekli", "maliyim", "meliyim", "yapmam", "yapacagim",
    "bitirmem", "hazirlamam", "yazmam", "calismam", "toplamam", "temizlemem", "gondermem",
    "atmam", "aramam", "odemem", "baslamam", "halletmem", "yetistirmem", "teslim", "tamamlamam",
    "duzenlemem", "okumam", "cizmem", "kodlamam", "paketlemem", "katlamam", "yikamam",
    "need to", "have to", "must", "should do", "need help with",
)

_TASK_NOUN_CUES = (
    "tez", "rapor", "makale", "deneme", "yazi", "odev", "proje", "cizim", "tasarim", "autocad",
    "sketchup", "sinav", "ders", "vize", "final", "kpss", "yks", "sunum", "slayt", "powerpoint",
    "kod", "yazilim", "hata", "bug", "site", "uygulama", "mail", "eposta", "mesaj", "telefon",
    "oda", "masa", "ev", "temizlik", "supur", "bulasik", "mutfak", "yemek", "camasir", "utu",
    "market", "alisveris", "fatura", "banka", "dilekce", "basvuru", "evrak", "vergi", "kargo",
    "cv", "ozgecmis", "staj", "mulakat", "doktor", "randevu", "hastane", "eczane", "spor",
    "egzersiz", "antrenman", "yuruyus", "bavul", "valiz", "canta", "kitap", "not", "tablo",
    "homework", "essay", "thesis", "report", "project", "exam", "study", "presentation",
    "email", "clean", "room", "dishes", "laundry", "grocery", "workout", "packing",
)


def _clean_task_title_from_situation(situation: str) -> str:
    raw = re.sub(r"\s+", " ", (situation or "").strip())
    if not raw:
        return ""
    # Split off complaint / blocker tail ("ama ...", "fakat ...", "ancak ...", "çünkü ...")
    head = re.split(
        r"\b(?:ama|fakat|ancak|lakin|cunku|çünkü|fakat|but|however|though)\b|[,.;!?]",
        raw,
        maxsplit=1,
        flags=re.IGNORECASE,
    )[0].strip()
    if len(head) < 4:
        head = raw
    # Strip trailing obligation boilerplate cleanly while keeping the core action
    cleaned = re.sub(
        r"\b(?:yapmam\s+laz[ıi]m|yapmam\s+gerekiyor|yapmam\s+gerek|etmem\s+laz[ıi]m|laz[ıi]m|gerekiyor|gerekli|gerek|zorunday[ıi]m|istiyorum|var|need\s+to|have\s+to)\b\.?$",
        "",
        head,
        flags=re.IGNORECASE,
    ).strip(" ,.-:")
    if len(cleaned) < 4:
        cleaned = head.strip(" ,.-:")
    cleaned = cleaned[:72]
    return cleaned[0].upper() + cleaned[1:] if cleaned else ""


def _detect_task_in_situation(situation: str, mode: str) -> bool:
    if mode == "medication_change":
        return False
    raw = (situation or "").strip()
    if len(raw) < 6:
        return False
    norm = normalize_turkish(raw)
    tokens = tokenize_turkish(raw)

    # Pure emotion-only short vents without any job/action cue should stay purely conversational
    has_intent = any(cue in norm for cue in _TASK_INTENT_CUES)
    has_noun = any(_has_term(tokens, cue) for cue in _TASK_NOUN_CUES)
    if has_intent or has_noun:
        return True
    # Also detect Turkish "-mam/-mem/-mali/-meli" obligation suffixes when sentence has >= 3 words
    if len(tokens) >= 3 and re.search(r"\b[a-z]{3,}(?:mam|mem|maliyim|meliyim|acagim|ecegim)\b", norm):
        return True
    return False


def build_task_breakdown(situation: str, mode: str = "starting", support_style: str = "gentle") -> dict[str, Any] | None:
    """When user mentions a job/task in Quick Support, break it into 4-5 ultra-simple steps."""
    if not _detect_task_in_situation(situation, mode):
        return None

    tokens = tokenize_turkish(situation)
    norm = normalize_turkish(situation)
    title = _clean_task_title_from_situation(situation) or "Yapılacak iş"

    def _hit(*terms: str) -> bool:
        return any(_has_term(tokens, t) or (len(t) >= 4 and t in norm) for t in terms)

    # 16 concrete ADHD-friendly blueprints (each step: title, detail, minutes)
    if _hit("tez", "tezi", "tezim", "rapor", "makale", "deneme", "kompozisyon", "essay", "thesis", "report"):
        category = "study"
        steps = [
            {"title": "Sadece belgeyi aç ve başlığı gör", "detail": "Henüz mükemmel cümle kurma; sadece yazacağın dosyayı açıp bugünkü alt başlığı ekranda bırak.", "minutes": 2},
            {"title": "3 maddelik kaba iskelet dök", "detail": "Bu bölümde değineceğin 3 ana fikri bozuk cümlelerle, madde işareti olarak alt alta yaz.", "minutes": 3},
            {"title": "İlk maddeyi 'çirkin taslak' olarak yaz", "detail": "Dilbilgisi ve akıcılığı umursamadan, sadece 1. madde için 3–4 cümle çıkar.", "minutes": 5},
            {"title": "5 dakika daha ilerle veya kaynak ekle", "detail": "Akış geldiyse 2. maddeye geç; takıldıysan yalnızca ilgili tek bir kaynağı/notu açıp kopyala.", "minutes": 5},
            {"title": "Kaldığın yeri işaretle ve kaydet", "detail": "Cümlenin ortasına '[DEVAM]' yazıp kaydet; bir sonraki oturumda başlama sürtünmen sıfır olur.", "minutes": 1},
        ]
    elif _hit("sunum", "slayt", "powerpoint", "canva", "presentation", "slides"):
        category = "study"
        steps = [
            {"title": "Boş sunumu aç ve kapak başlığını yaz", "detail": "Tasarım, font veya renk seçmekle uğraşma; sadece boş dosya açıp başlığı yaz.", "minutes": 2},
            {"title": "Slayt başlıklarını sırayla diz", "detail": "Her boş slayta sadece 1 kısa başlık koy (Giriş, Ana Fikir, Örnekler, Sonuç).", "minutes": 4},
            {"title": "Her slayta en fazla 3 kısa madde ekle", "detail": "Uzun paragraf yazma; her slayta konuşurken hatırlatacak 2–3 anahtar kelime yaz.", "minutes": 6},
            {"title": "Görselleri en sona bırakıp ekle", "detail": "Metinler bittikten sonra yalnızca en önemli 2–3 slayta görsel/grafik yerleştir.", "minutes": 5},
            {"title": "Baştan sona 2 dakikalık hızlı gözden geçirme", "detail": "Slaytları hızlıca çevir, bariz yazım hatası varsa düzelt ve dosyayı yedekle.", "minutes": 2},
        ]
    elif _hit("sinav", "ders", "vize", "final", "kpss", "yks", "konu", "tekrar", "exam", "study"):
        category = "study"
        steps = [
            {"title": "Sadece tek bir konu veya ünite seç", "detail": "Tüm müfredata bakıp gözünü korkutma; masada yalnızca bugün bakacağın tek başlık kalsın.", "minutes": 2},
            {"title": "Notları/sayfaları 3 dakika hızlıca tara", "detail": "Derin ezber yapmadan sadece kalın başlıkları ve alt konuları göz gezdirerek zihnini ısıt.", "minutes": 3},
            {"title": "10 dakikalık kısa odak bloğu başlat", "detail": "Telefonu ters çevir; sadece 2–3 sayfayı okuyup en önemli 3 noktayı kendi cümlenle kenara yaz.", "minutes": 10},
            {"title": "2–3 örnek soru veya kendi kendine özet", "detail": "Pasif okumada dikkat kolay dağılır; konudan 2–3 soru çöz ya da defteri kapatıp yüksek sesle özetle.", "minutes": 5},
            {"title": "Kısa su/esnemeyle mola ver", "detail": "5 dakika ekrandan uzaklaş; enerjin varsa sıradaki küçük başlığa geç.", "minutes": 3},
        ]
    elif _hit("kod", "yazilim", "hata", "bug", "python", "javascript", "flutter", "react", "github", "coding"):
        category = "work"
        steps = [
            {"title": "İlgili dosyayı aç ve sorunu 1 cümleye indir", "detail": "Tüm projeyi düşünme; tam olarak hangi fonksiyon veya hataya bakacağını tek satırda netleştir.", "minutes": 2},
            {"title": "Sorunu en küçük örnekte yeniden üret", "detail": "Beklenen çıktıyı ve şu anki hatayı yan yana gör; log/hata mesajının ilk satırını oku.", "minutes": 4},
            {"title": "Tek bir küçük değişiklik yap ve test et", "detail": "Aynı anda 5 yeri değiştirme; tek hipotezi uygulayıp hemen çalıştır.", "minutes": 6},
            {"title": "Çalışan hâlini kaydet / commit at", "detail": "Küçük de olsa çalışan aşamayı kaydet ki ilerlediğini somut olarak gör.", "minutes": 2},
        ]
    elif _hit("odev", "proje", "cizim", "tasarim", "autocad", "sketchup", "lumion", "qgis", "arcmap", "photoshop", "homework", "project"):
        category = "study"
        steps = [
            {"title": "İstenen şartları 3 maddede özetle", "detail": "Ödev/proje yönergesini aç ve 'tam olarak ne teslim edilecek?' sorusunu 3 kısa maddeye indir.", "minutes": 3},
            {"title": "Çalışma dosyasını ve malzemeyi aç", "detail": "Programı veya dosyayı aç, gereksiz tüm tarayıcı sekmelerini kapat.", "minutes": 2},
            {"title": "En kolay görünen ilk parçadan başla", "detail": "En zor kısımdan başlamak zorunda değilsin; 5 dakikada ilerleyeceğin en net parçayı yap.", "minutes": 5},
            {"title": "Ana gövde için 10 dakikalık tek blok", "detail": "Mükemmel olması gerekmiyor; önce kaba hâlini ortaya çıkar, ince ayarı sona bırak.", "minutes": 10},
            {"title": "Kaydet ve bir sonraki küçük adımı not et", "detail": "Dosyayı kaydet, bitmediyse sıradaki tek parçayı bir satır not olarak bırak.", "minutes": 2},
        ]
    elif _hit("mail", "eposta", "mesaj", "whatsapp", "telefon", "arama", "aramak", "donus", "hocaya", "email"):
        category = "work"
        steps = [
            {"title": "Sadece mesaj ekranını aç (henüz gönderme)", "detail": "Alıcıyı seç ve konu satırını yaz; taslakta kalacağını bilmek baskıyı düşürür.", "minutes": 1},
            {"title": "Ana isteğini 2 kısa cümleyle yaz", "detail": "Uzun açıklamalar veya özürler yazma: 'Merhaba, [konu] hakkında [net soru/bilgi]. Teşekkürler.'", "minutes": 3},
            {"title": "Ek dosya/tarih varsa son kez kontrol et", "detail": "Mesajı hızlıca 1 kez oku; mükemmeliyetçiliğe kapılıp 10 kez düzenleme.", "minutes": 1},
            {"title": "Gönder'e bas ve zihninden düş", "detail": "Gönderdikten sonra ekranı kapat; cevabı beklerken kendini meşgul etme.", "minutes": 1},
        ]
    elif _hit("bulasik", "mutfak", "yemek", "pisir", "kahvalti", "dishes", "kitchen", "cook"):
        category = "home"
        steps = [
            {"title": "Sadece tezgâhtaki çöpleri ve artıkları at", "detail": "Tüm mutfağa değil, yalnızca çöplere odaklan; alan anında ferahlar.", "minutes": 2},
            {"title": "Bulaşıkları/malzemeleri tek grupta topla", "detail": "Bardakları bir yana, tabakları bir yana ayır (veya yemek için sadece kullanacağın malzemeyi çıkar).", "minutes": 3},
            {"title": "5 dakikalık tek parça yap (süre koy)", "detail": "Sevdiğin bir müzik veya podcast aç; sadece 5 dakika yıkama/doğrama yap.", "minutes": 5},
            {"title": "Tezgâhı tek bezle silip bitir", "detail": "Süre bitince durabilirsin; geri kalanı istersen ikinci bir kısa turda tamamlarsın.", "minutes": 2},
        ]
    elif _hit("camasir", "utu", "katla", "laundry"):
        category = "home"
        steps = [
            {"title": "Yalnızca tek bir sepeti/yığını önüne al", "detail": "Tüm dolabı boşaltma; sadece makineye girecek veya katlanacak tek yığını seç.", "minutes": 2},
            {"title": "Renk veya tür ayırmasını 2 dakikada yap", "detail": "Koyular / açıklar (veya üstler / altlar) diye hızlıca ikiye böl.", "minutes": 2},
            {"title": "Makineyi çalıştır veya ilk 10 parçayı katla", "detail": "Hepsini bitirmek zorunda değilsin; sadece ilk 10 parçayı katlayıp kenara koy.", "minutes": 5},
            {"title": "Yerleştirme için alarm veya görünür not koy", "detail": "Makine çalışıyorsa bitiş saatine hemen kısa bir hatırlatıcı kur ki çamaşır içeride unutulmasın.", "minutes": 1},
        ]
    elif _hit("oda", "odayi", "odam", "masa", "ev", "evi", "temizlik", "toparla", "duzenle", "supur", "clean", "room"):
        category = "home"
        steps = [
            {"title": "Sadece çöpleri topla (2 dk)", "detail": "Eline bir poşet al, odadaki/masadaki sadece çöpleri topla; başka şeye dokunma.", "minutes": 2},
            {"title": "Yalnızca kıyafetleri veya bardakları topla", "detail": "Tek kategori kuralı: Kıyafetleri sepete, bardak/tabakları mutfağa bırak.", "minutes": 3},
            {"title": "Görünür tek bir yüzeyi boşalt (masa veya yatak)", "detail": "Tüm odayı değil, sadece masanın üstünü veya yatağı aç; beyin anında rahatlar.", "minutes": 4},
            {"title": "Sahipsiz eşyaları tek bir kutuya/sepete topla", "detail": "Nereye koyacağına karar veremediklerini tek sepette topla; yerleştirmeyi sonraya bırakabilirsin.", "minutes": 3},
            {"title": "Hızlıca sil veya süpür (isteğe bağlı)", "detail": "Enerjin kaldıysa sadece ortayı 3 dakika süpür; kalmadıysa bugünlük bu kadarı fazlasıyla yeter.", "minutes": 3},
        ]
    elif _hit("market", "alisveris", "manav", "grocery", "shopping"):
        category = "home"
        steps = [
            {"title": "Buzdolabı/dolaba 1 dakika bakıp eksik 5 şeyi yaz", "detail": "Her şeyi eksiksiz hatırlamaya çalışma; en temel 5 ihtiyacı telefona yaz.", "minutes": 2},
            {"title": "Poşet/kart/anahtarını kapı önüne koy", "detail": "Çıkarken geri dönmemek için gereken 3 eşyayı şimdiden hazırla.", "minutes": 1},
            {"title": "Sadece listedekileri alarak hızlı tur at", "detail": "Reyonlarda dağılmamak için listedeki sıraya göre sepeti doldur.", "minutes": 10},
            {"title": "Eve gelince önce bozulacakları yerleştir", "detail": "Tüm poşetleri yerleştirmek ağır gelirse önce sadece buzdolabı ürünlerini koy.", "minutes": 3},
        ]
    elif _hit("cv", "ozgecmis", "staj", "mulakat", "is basvuru"):
        category = "work"
        steps = [
            {"title": "Mevcut CV dosyanı veya boş şablonu aç", "detail": "Tasarım aramaya dalma; elindeki en güncel belgeyi ekrana getir.", "minutes": 2},
            {"title": "Sadece tek bir bölümü güncelle (İletişim veya Deneyim)", "detail": "Tüm CV'yi baştan yazma; sadece en son projeyi veya eğitimi 2 maddeyle ekle.", "minutes": 6},
            {"title": "Başvuracağın ilanın 3 anahtar kelimesini kontrol et", "detail": "İlandaki en önemli 2–3 beceri sende varsa CV'de görünür olduğundan emin ol.", "minutes": 3},
            {"title": "PDF olarak dışa aktar ve tek başvuru gönder", "detail": "Mükemmel olmasını bekleme; PDF'i kaydedip bugünlük tek bir başvuruyu tamamla.", "minutes": 3},
        ]
    elif _hit("fatura", "banka", "dilekce", "basvuru", "evrak", "vergi", "kargo", "edevlet", "resmi"):
        category = "work"
        steps = [
            {"title": "Gerekli tek bilgiyi/belgeyi önüne al", "detail": "TC/müşteri numarası, kart veya ilgili belgeyi elinin altına koy ki yarıda kalkma.", "minutes": 2},
            {"title": "İlgili uygulamayı veya web sayfasını aç", "detail": "Sadece giriş ekranını geç; bu en yüksek sürtünmeli adımdır.", "minutes": 2},
            {"title": "Formu/ödemeyi tek seferde tamamla", "detail": "Ekranda başka sekmeye geçmeden sadece bu tek işlemi onayla.", "minutes": 4},
            {"title": "Dekont veya onay ekranının görüntüsünü al", "detail": "Sonradan 'yaptım mıydı?' stresi yaşamamak için ekran görüntüsü kaydet.", "minutes": 1},
        ]
    elif _hit("doktor", "randevu", "hastane", "eczane", "tahlil", "mhrs"):
        category = "health"
        steps = [
            {"title": "MHRS / hastane uygulamasını veya numarayı aç", "detail": "Şimdi sadece ekranı açmak bile işin yarısıdır.", "minutes": 1},
            {"title": "Bölüm ve uygun tarih/saati seçip onayla", "detail": "En ideal saati arayıp vazgeçme; gidebileceğin ilk uygun slotu al.", "minutes": 3},
            {"title": "Takvime veya MİRA'ya hatırlatıcı ekle", "detail": "Randevu saatinden 1 gün ve 2 saat önceye hemen alarm kur.", "minutes": 1},
            {"title": "Doktora soracağın 2 kısa soruyu not et", "detail": "Muayenede unutmamak için aklındaki 2 maddeyi telefona yaz.", "minutes": 2},
        ]
    elif _hit("spor", "egzersiz", "antrenman", "yuruyus", "kosu", "sinav cek", "workout", "gym"):
        category = "health"
        steps = [
            {"title": "Sadece spor kıyafetini / ayakkabını giy", "detail": "1 saatlik antrenman düşünme; sadece üstünü değiştirmek başlama kilidini açar.", "minutes": 2},
            {"title": "Bir bardak su iç ve 2 dakika ısın", "detail": "Omuzları çevir, hafifçe esne; vücuda 'harekete geçiyoruz' sinyali ver.", "minutes": 2},
            {"title": "Sadece ilk 5 dakikalık seti yap", "detail": "5 dakika sonunda hâlâ istemiyorsan durma hakkın var; çoğu zaman 5. dakikada devam etmek kolaylaşır.", "minutes": 5},
            {"title": "Bittiğinde kısa esneme yap ve kaydet", "detail": "Miktarı küçük bile olsa yaptığını işaretle; süreklilik şiddetten önemlidir.", "minutes": 2},
        ]
    elif _hit("bavul", "valiz", "canta", "yolculuk", "packing"):
        category = "personal"
        steps = [
            {"title": "Valizi/çantayı açıp yatağın üstüne koy", "detail": "Açık çanta görmek zihni otomatik olarak hazırlığa geçirir.", "minutes": 1},
            {"title": "Önce 'olmazsa olmaz 4'lüyü' koy", "detail": "Kimlik/cüzdan, şarj aleti, varsa düzenli ilaçlar ve anahtar.", "minutes": 2},
            {"title": "Gün sayısı kadar kıyafet seçip tek seferde at", "detail": "Kombin düşünmeden sadece gün sayısı kadar temel parça ekle.", "minutes": 5},
            {"title": "Kişisel bakım poşetini ekleyip fermuarı kapat", "detail": "Diş fırçası ve temel ürünleri tek küçük poşete koyup çantayı kapat.", "minutes": 3},
        ]
    else:
        category = _guess_category(situation)
        steps = [
            {"title": "İşi tek bir net cümleye indir", "detail": f"'{title}' işinin tamamını değil, bugün bitmiş sayacağın en küçük sonucunu kafanda netleştir.", "minutes": 1},
            {"title": "Sadece gerekli 1–2 eşyayı/dosyayı aç", "detail": "Ekrandaki veya masadaki ilgisiz şeyleri kenara it; sadece bu işin malzemesi önünde kalsın.", "minutes": 2},
            {"title": "2 dakikalık 'ısınma hareketi' yap", "detail": "Mükemmel başlamak zorunda değilsin; sadece ilk kaba parçayı başlat.", "minutes": 2},
            {"title": "5–10 dakikalık kısa odak bloğu kur", "detail": "Sayacı açıp yalnızca tek bir alt parçayı ilerlet; sürenin bitişi belli olunca beyin daha az direnir.", "minutes": 8},
            {"title": "Kaldığın yeri not et ve dur", "detail": "Bittiyse kutla; bitmediyse yarın kaldığın yerden 10 saniyede devam etmek için 1 satır not bırak.", "minutes": 1},
        ]

    total_min = sum(int(s["minutes"]) for s in steps)
    intro_map = {
        "gentle": f"'{title}' gözünde büyük bir blok gibi durabilir; bunu {len(steps)} minik ve basit aşamaya böldüm. Hepsini birden düşünme, sadece 1. kutucuğa bak:",
        "direct": f"'{title}' için {len(steps)} adımlık sade yol haritası (~{total_min} dk). Sırayla ilerle, bitenleri işaretle:",
        "minimal": f"'{title}' — {len(steps)} küçük adım (~{total_min} dk):",
    }
    return {
        "task_title": title,
        "category": category,
        "total_minutes": total_min,
        "intro": intro_map.get(support_style, intro_map["gentle"]),
        "steps": steps,
    }


def _try_personalized_ai_support(
    *,
    situation: str,
    mode: str,
    support_style: str,
    display_name: str,
    effective_difficulties: list[str],
    habit_profile: dict[str, Any] | None,
    care_context: dict | None,
    user_rules: list[dict[str, Any]] | None,
    recent_steps: set[str],
) -> tuple[str, str, str, str, str, dict[str, Any] | None] | None:
    if not gemini.enabled:
        return None

    diff_labels = _SUPPORT_DATA["difficulty_labels"]
    readable_diffs = [diff_labels.get(d, d) for d in effective_difficulties]
    habit_lines = (habit_profile or {}).get("summary_bullets", [])
    helpful_labels = (habit_profile or {}).get("helpful_approach_labels", [])
    rules_lines = [
        f"[{r.get('rule_type')}] {r.get('text')}"
        for r in (user_rules or []) if r.get("enabled", True)
    ]

    care_bits = []
    if care_context:
        if care_context.get("ate_recently") is False:
            care_bits.append("yakın zamanda yemek yemediğini belirtti")
        if care_context.get("drank_water") is False:
            care_bits.append("su içmediğini belirtti")
        if isinstance(care_context.get("sleep_hours"), int):
            care_bits.append(f"uyku kaydı: {care_context['sleep_hours']} saat")

    style_desc = {
        "gentle": "yumuşak, yargılamayan, destekleyici ama boş motivasyondan uzak",
        "direct": "doğrudan, net, kısa ve gerçekçi",
        "minimal": "ultra kısa, az kelimeli, sade",
    }.get(support_style, "sade ve gerçekçi")

    med_rule = (
        "KRİTİK: Bu mod ilaç etkisi değişimiyle ilgili. ASLA doz, saat veya ilaç bırakma/değiştirme önerisi verme; "
        "gözlemi not etmeye ve reçeteleyen hekim/eczacıya danışmaya yönlendir."
        if mode == "medication_change"
        else "Klinik tanı veya tıbbi/ilaç doz tavsiyesi verme."
    )

    avoid_snippet = "; ".join(list(recent_steps)[:4]) if recent_steps else "yok"

    prompt = f"""Sen MİRA'sın; DEHB'li bir bireye o anki durumuna, alışkanlıklarına ve kişisel kullanım kılavuzuna özel pratik destek veren bir asistansın.
Üslup: {style_desc}. Türkçe yanıt ver.
Kullanıcı adı: {display_name or "Kullanıcı"}
Seçilen durum modu: {mode}
Şu an aktif zorluklar: {", ".join(readable_diffs) or "belirtilmedi"}
KİŞİSEL KULLANIM KILAVUZU (KESİN UYULACAK): {" | ".join(rules_lines) or "özel kural yok"}
Öğrenilen alışkanlıklar: {" | ".join(habit_lines) or "henüz sınırlı veri"}
Daha önce işe yarayan yaklaşımlar: {", ".join(helpful_labels) or "henüz yok"}
Son öz bakım durumu: {", ".join(care_bits) or "belirtilmedi"}
Kullanıcının yazdığı durum: "{situation or "Kullanıcı metin yazmadan hızlı destek istedi."}"
Son verilen adımları tekrarlama: {avoid_snippet}

Kurallar:
- Yazıya boğma! reflection en fazla 1-2 kısa cümle, one_step 2-5 dakikada uygulanabilir somut tek adım olsun.
- Kullanıcının Kişisel Kullanım Kılavuzundaki [avoid] yasaklarını KESİNLİKLE önerme.
- Boş motivasyon veya klişe kullanma.
- {med_rule}
- Kullanıcı belirli bir işi/görevi yapması gerektiğini yazdıysa (ve mod medication_change değilse), hem destekleyici konuşmanı sürdür HEM DE o işi 4-5 çok küçük, basit ve somut aşamaya bölerek "task_breakdown" alanını doldur. Sadece duygu/durum yazdıysa "task_breakdown": null döndür.
- Sadece şu JSON formatını döndür:
{{"reflection":"...","one_step":"...","optional_followup":"...","personalized_note":"Bu öneriyi hangi gerçek verilere göre şekillendirdiğinin dürüst 1 cümlelik açıklaması","approach_key":"micro_start|reduce_demands|externalize|single_task|sensory_reduce|body_check|pause|visible_time|connection|environment|delay_decision|custom_ai","task_breakdown":null|{{"task_title":"kısa iş adı","intro":"destekleyici 1 cümlelik giriş","steps":[{{"title":"kısa aşama başlığı","detail":"nasıl yapılacağının çok basit 1 cümlelik anlatımı","minutes":3}}]}}}}
"""
    data = gemini.generate_json(prompt, temperature=0.45)
    if not data:
        return None
    reflection = str(data.get("reflection", "")).strip()
    one_step = str(data.get("one_step", "")).strip()
    followup = str(data.get("optional_followup", "")).strip()
    note = str(data.get("personalized_note", "")).strip()
    approach_key = str(data.get("approach_key", "custom_ai")).strip()[:48] or "custom_ai"
    if not reflection or not one_step:
        return None
    if mode == "medication_change":
        one_step, followup = ensure_medication_safety(one_step, followup)
        ai_breakdown = None
    else:
        raw_tb = data.get("task_breakdown")
        ai_breakdown = None
        if isinstance(raw_tb, dict) and isinstance(raw_tb.get("steps"), list):
            clean_steps = []
            for st in raw_tb["steps"][:6]:
                if not isinstance(st, dict):
                    continue
                st_title = str(st.get("title") or "").strip()[:140]
                st_detail = str(st.get("detail") or "").strip()[:260]
                if not st_title:
                    continue
                try:
                    st_min = max(1, min(30, int(st.get("minutes", 3))))
                except (TypeError, ValueError):
                    st_min = 3
                clean_steps.append({"title": st_title, "detail": st_detail or st_title, "minutes": st_min})
            if len(clean_steps) >= 2:
                ai_breakdown = {
                    "task_title": str(raw_tb.get("task_title") or _clean_task_title_from_situation(situation) or "Yapılacak iş").strip()[:80],
                    "category": _guess_category(situation),
                    "total_minutes": sum(x["minutes"] for x in clean_steps),
                    "intro": str(raw_tb.get("intro") or "Bunu küçük aşamalara böldüm; sadece 1. adıma odaklan:").strip()[:240],
                    "steps": clean_steps,
                }
        if ai_breakdown is None:
            ai_breakdown = build_task_breakdown(situation, mode=mode, support_style=support_style)
    return reflection[:400], one_step[:450], (followup or "Bu adım ağır gelirse daha küçük bir seçenek deneyebiliriz.")[:350], (note or "Durumuna, alışkanlıklarına ve kılavuzuna göre kişiselleştirildi.")[:300], approach_key, ai_breakdown


def normalize_mode(selected_difficulty: str) -> str:
    return selected_difficulty if selected_difficulty in VALID_MODES else "other"


def support_response(
    situation: str,
    selected_difficulty: str,
    support_style: str = "gentle",
    display_name: str = "",
    profile_difficulties: list[str] | None = None,
    active_difficulties: list[str] | None = None,
    recent_responses: list[dict[str, Any]] | None = None,
    care_context: dict | None = None,
    habit_profile: dict[str, Any] | None = None,
    user_rules: list[dict[str, Any]] | None = None,
    use_ai: bool = False,
) -> tuple[str, str, str, str, str, bool, dict[str, Any] | None]:
    mode = normalize_mode(selected_difficulty)
    base_diffs = [d for d in (profile_difficulties or []) if d in _SUPPORT_DATA["difficulty_labels"]]
    moment_diffs = [d for d in (active_difficulties or []) if d in _SUPPORT_DATA["difficulty_labels"]]
    effective_diffs = list(dict.fromkeys(moment_diffs + base_diffs))

    recent = recent_responses or []
    same_mode_history = [item for item in recent if normalize_mode(str(item.get("mode", ""))) == mode]
    recent_reflections = {item.get("reflection") for item in same_mode_history[:24]}
    recent_steps = {item.get("one_step") for item in same_mode_history[:24]}
    recent_followups = {item.get("optional_followup") for item in same_mode_history[:12]}

    avoid_terms, prefer_terms, wants_short = _extract_rule_terms(user_rules)
    effective_style = "minimal" if wants_short else support_style

    if use_ai and gemini.enabled:
        ai_result = _try_personalized_ai_support(
            situation=situation,
            mode=mode,
            support_style=effective_style,
            display_name=display_name,
            effective_difficulties=effective_diffs,
            habit_profile=habit_profile,
            care_context=care_context,
            user_rules=user_rules,
            recent_steps=recent_steps,
        )
        if ai_result is not None:
            reflection, step, followup, personal_note, approach_key, ai_breakdown = ai_result
            return reflection, step, followup, personal_note, approach_key, True, ai_breakdown

    rng = random.SystemRandom()
    bank = _SUPPORT_DATA["banks"][mode]
    diff_labels = _SUPPORT_DATA["difficulty_labels"]
    mode_links = set(_SUPPORT_DATA["mode_links"].get(mode, []))

    approach_feedback_score: dict[str, float] = {}
    for idx, item in enumerate(same_mode_history):
        akey = item.get("approach_key")
        helpful = item.get("helpful")
        if not akey or helpful is None:
            continue
        decay = 1.0 / (1.0 + idx * 0.25)
        if helpful is False:
            approach_feedback_score[akey] = approach_feedback_score.get(akey, 0.0) + (12.0 * decay)
        else:
            approach_feedback_score[akey] = approach_feedback_score.get(akey, 0.0) - (5.0 * decay)

    if habit_profile:
        for akey in habit_profile.get("helpful_approaches", []):
            approach_feedback_score[akey] = approach_feedback_score.get(akey, 0.0) - 2.0
        for akey in habit_profile.get("unhelpful_approaches", []):
            approach_feedback_score[akey] = approach_feedback_score.get(akey, 0.0) + 3.0

    candidates: list[tuple[str, str, list[str], str]] = [
        (text, akey, links, "bank") for text, akey, links in bank["steps"]
    ]
    care_opts = _care_candidates(mode, care_context)
    candidates = care_opts + candidates

    domain_key, domain_label, topic_phrase = _extract_situation_context(situation)
    context_steps: list[tuple[str, str, list[str], str]] = []
    if mode != "medication_change":
        if domain_key == "study" and mode in {"starting", "sustaining", "overwhelm", "transitions", "time", "other"}:
            context_steps = [
                ("Çalışma/ders dosyanı aç ve sadece kaldığın başlığı bul; henüz yazmaya başlama.", "micro_start", ["starting", "overwhelm"], "context"),
                ("Ders/tez çalışman için yalnızca 5 dakikalık sayaç açıp tek bir paragrafı gözden geçir.", "short_block", ["sustaining", "time"], "context"),
            ]
        elif domain_key == "communication" and mode in {"starting", "overwhelm", "impulsivity", "other"}:
            context_steps = [
                ("Göndereceğin mesajın yalnızca ilk cümlesini taslak olarak yaz; hemen göndermek zorunda değilsin.", "communication_draft", ["starting", "impulsivity"], "context"),
            ]
        elif domain_key == "home" and mode in {"starting", "overwhelm", "organization", "other"}:
            context_steps = [
                ("Ev işi için sadece ilk kullanacağın malzemeyi çıkar; bütün alanı toplama hedefi koyma.", "one_area", ["starting", "organization"], "context"),
            ]
        elif domain_key == "work" and mode in {"starting", "sustaining", "overwhelm", "time", "other"}:
            context_steps = [
                ("İş görevin için ilgili belgeyi aç ve sıradaki tek adımı bir cümleyle yaz.", "micro_start", ["starting", "organization"], "context"),
            ]
        elif topic_phrase and mode in {"starting", "sustaining", "overwhelm", "time", "transitions", "other"}:
            context_steps = [
                (f"'{topic_phrase}' konusunda bütün resmi çözmeye çalışma; sadece 2 dakikada yapabileceğin ilk küçük hareketi seç ve dene.", "micro_start", ["starting", "overwhelm"], "context"),
                (f"'{topic_phrase}' ile ilgili aklındakileri tek satırda yazıp kenara koy; ardından 5 dakikalık kısa bir adım seç.", "externalize", ["overwhelm", "memory"], "context"),
            ]
    candidates = context_steps + candidates

    prefixes = _SUPPORT_DATA["style_prefixes"].get(effective_style, _SUPPORT_DATA["style_prefixes"]["gentle"])
    all_reflections = [p + r for p in prefixes for r in bank["reflections"]]
    scored_reflections = [(10 if r in recent_reflections else 0, r) for r in all_reflections]
    min_r = min(x[0] for x in scored_reflections)
    reflection = rng.choice([r for sc, r in scored_reflections if sc == min_r])

    rule_applied_avoid = False
    rule_applied_prefer = False
    scored_steps: list[tuple[float, str, str, str, list[str], bool]] = []
    for text, akey, links, origin in candidates:
        score = 0.0
        step_tokens = tokenize_turkish(text)
        if text in recent_steps:
            score += 25.0
        score += approach_feedback_score.get(akey, 0.0)

        if avoid_terms and any(_has_term(step_tokens, term) for term in avoid_terms):
            score += 100.0
            rule_applied_avoid = True
        matched_prefer = bool(prefer_terms and any(_has_term(step_tokens, term) for term in prefer_terms))
        if matched_prefer:
            score -= 5.0

        matched_links = [d for d in effective_diffs if d in links]
        for d in matched_links:
            score -= 3.0 if d in moment_diffs else 1.5

        if origin == "context":
            score -= 4.0
        elif origin == "care":
            score -= 4.5

        if habit_profile:
            if habit_profile.get("heavy_task_avoidance") and akey in {"micro_start", "short_block", "reduce_demands"}:
                score -= 2.0
            avoided_cat = (habit_profile.get("most_avoided_category") or {}).get("key")
            if avoided_cat and domain_key == avoided_cat and akey in {"micro_start", "short_block"}:
                score -= 2.5

        scored_steps.append((score, text, akey, origin, matched_links, matched_prefer))

    min_s = min(x[0] for x in scored_steps)
    best_steps = [x for x in scored_steps if x[0] <= min_s + 0.5]
    _, step, approach_key, chosen_origin, chosen_diff_links, chosen_prefer = rng.choice(best_steps)
    if chosen_prefer:
        rule_applied_prefer = True

    scored_followups = [(10 if f in recent_followups else 0, f) for f in bank["followups"]]
    min_f = min(x[0] for x in scored_followups)
    followup = rng.choice([f for sc, f in scored_followups if sc == min_f])
    if wants_short:
        followup = ""

    if mode == "medication_change":
        step, followup = ensure_medication_safety(step, followup)

    matching_keys = [d for d in effective_diffs if d in mode_links or d in chosen_diff_links]
    reasons: list[str] = []
    if chosen_origin == "care":
        reasons.append("son öz bakım kaydındaki ihtiyacı önceliklendirdim")
    if chosen_origin == "context":
        if domain_label:
            reasons.append(f"yazdığın {domain_label} konusuna doğrudan bağladım")
        elif topic_phrase:
            reasons.append(f"bahsettiğin '{topic_phrase}' konusuna göre daralttım")
    if rule_applied_avoid or rule_applied_prefer or wants_short:
        reasons.append("Kişisel Kullanım Kılavuzundaki kurallarını uyguladım")
    if matching_keys:
        tr_names = ", ".join(diff_labels[k] for k in matching_keys[:2])
        source_label = "şu an işaretlediğin" if any(k in moment_diffs for k in matching_keys[:2]) else "profilindeki"
        reasons.append(f"{source_label} {tr_names} zorluğunu gözeterek eşiği düşük tuttum")
    elif habit_profile and approach_key in habit_profile.get("helpful_approaches", []):
        reasons.append("daha önce sana iyi geldiğini işaretlediğin yaklaşıma öncelik verdim")

    if reasons:
        personal_note = "Bu öneride " + " ve ".join(reasons[:2]) + "."
    else:
        personal_note = "Seçtiğin duruma göre şu an uygulanabilecek en küçük adımı seçtim."

    if display_name and effective_style == "gentle" and not same_mode_history:
        personal_note = f"{display_name.strip()[:40]}, " + personal_note[0].lower() + personal_note[1:]

    task_breakdown = build_task_breakdown(situation, mode=mode, support_style=effective_style)
    if task_breakdown and mode != "medication_change":
        # Keep supportive conversation AND align the first micro-step cleanly with step 1 when appropriate
        if not reasons:
            personal_note = f"Yazdığın '{task_breakdown['task_title']}' işini küçük parçalara bölüp aşama aşama sadeleştirdim."
    return reflection, step, followup, personal_note, approach_key, False, task_breakdown
