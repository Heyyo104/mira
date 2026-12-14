(() => {
  "use strict";

  const HISTORY_KEY = "mira_adhd_test_history_v21";

  const LIKERT_5 = [
    { val: 0, label: "Asla" },
    { val: 1, label: "Nadiren" },
    { val: 2, label: "Bazen" },
    { val: 3, label: "Sık" },
    { val: 4, label: "Çok Sık" },
  ];

  const LIKERT_4_CHILD = [
    { val: 0, label: "Hiç" },
    { val: 1, label: "Biraz" },
    { val: 2, label: "Oldukça Fazla" },
    { val: 3, label: "Çok Fazla" },
  ];

  const TESTS = {
    adult: {
      id: "adult",
      badge: "DSÖ (WHO) Resmi Ölçek",
      title: "Yetişkin DEHB Tarama Testi (18+)",
      shortTitle: "Yetişkin (18+)",
      instrument: "WHO ASRS-v1.1 (18 Madde — Bölüm A + B)",
      sourceNote:
        "Dünya Sağlık Örgütü (WHO) tarafından geliştirilen ASRS-v1.1 (Kessler ve ark., 2005; Türkçe geçerlilik: Doğan ve ark., Anadolu Psikiyatri Dergisi, 2009). Son 6 aydaki durumunu değerlendir.",
      scale: LIKERT_5,
      scoringType: "asrs",
      questions: [
        { id: 1, part: "A", domain: "IA", cutoff: 2, text: "Bir projenin zor kısımlarını hallettikten sonra, son ayrıntılarını tamamlamakta ne sıklıkla zorluk çekersin?" },
        { id: 2, part: "A", domain: "IA", cutoff: 2, text: "Düzenleme ve planlama gerektiren bir işi yaparken sıraya koymakta ne sıklıkla zorlanırsın?" },
        { id: 3, part: "A", domain: "IA", cutoff: 2, text: "Randevularını veya yapman gereken yükümlülükleri hatırlamakta ne sıklıkla sorun yaşarsın?" },
        { id: 4, part: "A", domain: "IA", cutoff: 3, text: "Çok fazla düşünme ve zihinsel çaba gerektiren bir görevin olduğunda, başlamaktan ne sıklıkla kaçınır veya ertelersin?" },
        { id: 5, part: "A", domain: "HI", cutoff: 3, text: "Uzun süre oturman gerektiğinde ellerini veya ayaklarını ne sıklıkla kıpırdatır ya da kıvranırsın?" },
        { id: 6, part: "A", domain: "HI", cutoff: 3, text: "Sanki bir motor tarafından sürülüyormuş gibi ne sıklıkla kendini aşırı hareketli ve sürekli bir şeyler yapma zorunluluğunda hissedersin?" },
        { id: 7, part: "B", domain: "IA", cutoff: 3, text: "Sıkıcı veya zor bir proje üzerinde çalışırken ne sıklıkla dikkatsizce hatalar yaparsın?" },
        { id: 8, part: "B", domain: "IA", cutoff: 3, text: "Tekrarlayan veya sıkıcı işleri yaparken dikkatini sürdürmekte ne sıklıkla zorlanırsın?" },
        { id: 9, part: "B", domain: "IA", cutoff: 2, text: "İnsanlar doğrudan seninle konuşurken bile söylediklerine odaklanmakta ne sıklıkla zorluk çekersin?" },
        { id: 10, part: "B", domain: "IA", cutoff: 3, text: "Evde ya da işte eşyalarını (anahtar, telefon, belge vb.) yanlış yere koymakta veya bulmakta ne sıklıkla zorlanırsın?" },
        { id: 11, part: "B", domain: "IA", cutoff: 3, text: "Çevrendeki hareketlilik veya gürültü nedeniyle dikkatin ne sıklıkla kolayca dağılır?" },
        { id: 12, part: "B", domain: "HI", cutoff: 2, text: "Toplantılarda veya oturman beklenen diğer durumlarda ne sıklıkla yerinden kalkarsın?" },
        { id: 13, part: "B", domain: "HI", cutoff: 3, text: "Kendini ne sıklıkla içten içe huzursuz veya kıpır kıpır hissedersin?" },
        { id: 14, part: "B", domain: "HI", cutoff: 3, text: "Kendine ait boş zamanın olduğunda gevşemekte ve sakinleşmekte ne sıklıkla zorlanırsın?" },
        { id: 15, part: "B", domain: "HI", cutoff: 3, text: "Sosyal ortamlarda kendini ne sıklıkla gereğinden fazla konuşurken bulursun?" },
        { id: 16, part: "B", domain: "HI", cutoff: 2, text: "Bir sohbet içindeyken, karşındaki kişiler cümlesini bitirmeden sözlerini ne sıklıkla tamamlarsın?" },
        { id: 17, part: "B", domain: "HI", cutoff: 3, text: "Sıra beklemen gereken durumlarda sıranın gelmesini beklemekte ne sıklıkla zorlanırsın?" },
        { id: 18, part: "B", domain: "HI", cutoff: 2, text: "Başkaları meşgulken ne sıklıkla sözlerini veya yaptıklarını bölersin?" },
      ],
    },
    adolescent: {
      id: "adolescent",
      badge: "DSÖ ASRS Ergen Uyarlaması",
      title: "Ergen DEHB Tarama Testi (13–17 Yaş)",
      shortTitle: "Ergen (13–17)",
      instrument: "WHO ASRS-v1.1 Ergen Uyarlaması (18 Madde)",
      sourceNote:
        "DSÖ ASRS-v1.1 ölçeğinin ergen örneklemlerinde doğrulanan (Adler ve ark., 2012; Somma ve ark., Psychiatry Research, 2019) okul, sınav ve sosyal yaşam uyarlamasıdır. Son 6 ayı düşünerek yanıtla.",
      scale: LIKERT_5,
      scoringType: "asrs",
      questions: [
        { id: 1, part: "A", domain: "IA", cutoff: 2, text: "Bir okul projesinin veya ödevin zor kısmını yaptıktan sonra son detaylarını toparlayıp teslim etmekte ne sıklıkla zorlanırsın?" },
        { id: 2, part: "A", domain: "IA", cutoff: 2, text: "Sınav hazırlığı veya planlama gerektiren ders/görevlerde işleri sıraya koymakta ne sıklıkla zorluk çekersin?" },
        { id: 3, part: "A", domain: "IA", cutoff: 2, text: "Ödev teslim tarihlerini, sınav günlerini veya söz verdiğin şeyleri unutmakta ne sıklıkla sorun yaşarsın?" },
        { id: 4, part: "A", domain: "IA", cutoff: 3, text: "Uzun süre odaklanma gerektiren bir ders veya ödev olduğunda başlamayı ne sıklıkla son ana kadar ertelersin?" },
        { id: 5, part: "A", domain: "HI", cutoff: 3, text: "Derste veya uzun süre oturman gereken ortamlarda ellerini/ayaklarını ne sıklıkla kıpırdatır, kalem çevirir ya da yerinde kıvranırsın?" },
        { id: 6, part: "A", domain: "HI", cutoff: 3, text: "Sanki içinde durmayan bir motor varmış gibi kendini ne sıklıkla sürekli hareket etme veya bir şeyle uğraşma dürtüsü içinde hissedersin?" },
        { id: 7, part: "B", domain: "IA", cutoff: 3, text: "Sınavlarda veya ödevlerde bildiğin sorularda bile ne sıklıkla dikkatsizlikten kaynaklı işlem/okuma hataları yaparsın?" },
        { id: 8, part: "B", domain: "IA", cutoff: 3, text: "İlginç gelmeyen bir dersi dinlerken veya tekdüze bir ödev yaparken dikkatini sürdürmekte ne sıklıkla zorlanırsın?" },
        { id: 9, part: "B", domain: "IA", cutoff: 2, text: "Öğretmenin, ailen veya arkadaşların doğrudan seninle konuşurken bile aklının başka yere kaydığı ne sıklıkla olur?" },
        { id: 10, part: "B", domain: "IA", cutoff: 3, text: "Defter, kulaklık, anahtar, kitap veya telefon gibi günlük eşyalarını ne sıklıkla kaybeder ya da koyduğun yeri unutursun?" },
        { id: 11, part: "B", domain: "IA", cutoff: 3, text: "Sınıftaki sesler, bildirimler veya etraftaki küçük hareketler nedeniyle dikkatin ne sıklıkla hemen dağılır?" },
        { id: 12, part: "B", domain: "HI", cutoff: 2, text: "Derste, yemekte veya oturman beklenen yerlerde ne sıklıkla bahaneyle ayağa kalkma ihtiyacı hissedersin?" },
        { id: 13, part: "B", domain: "HI", cutoff: 3, text: "Dışarıdan sakin görünsen bile içinde ne sıklıkla yoğun bir huzursuzluk veya yerinde duramama hissi yaşarsın?" },
        { id: 14, part: "B", domain: "HI", cutoff: 3, text: "Boş zamanlarında bile zihnini kapatıp sakinleşmekte ve dinlenmekte ne sıklıkla zorlanırsın?" },
        { id: 15, part: "B", domain: "HI", cutoff: 3, text: "Arkadaş ortamında veya sınıfta ne sıklıkla kendini aşırı ve hızlı konuşurken bulursun?" },
        { id: 16, part: "B", domain: "HI", cutoff: 2, text: "Birileri konuşurken veya öğretmen soruyu bitirmeden ne sıklıkla cevabı ya da cümleyi araya girerek tamamlarsın?" },
        { id: 17, part: "B", domain: "HI", cutoff: 3, text: "Kantin, oyun, konuşma veya sıra bekleme durumlarında sabırsızlanmakta ne sıklıkla zorlanırsın?" },
        { id: 18, part: "B", domain: "HI", cutoff: 2, text: "Başkaları konuşurken veya bir işle uğraşırken ne sıklıkla farkında olmadan sözlerini/işlerini bölersin?" },
      ],
    },
    child: {
      id: "child",
      badge: "DSM-5 & ICD-11 Uyumlu · Ebeveyn Formu",
      title: "Çocuk DEHB Tarama Testi (6–12 Yaş)",
      shortTitle: "Çocuk (6–12)",
      instrument: "SNAP-IV (18 Madde — Ebeveyn / Bakımveren Ölçeği)",
      sourceNote:
        "Şeffaf Bilimsel Not: DSÖ çocuklara özel ayrı bir öz-bildirim testi yayınlamadığı için, çocuk psikiyatrisinde DSM-5 ve DSÖ ICD-11 tanı ölçütleriyle birebir örtüşen uluslararası standart SNAP-IV (18 madde) ölçeği kullanılır. Bu form çocuk tarafından değil, ebeveyn veya bakımveren tarafından doldurulmalıdır.",
      scale: LIKERT_4_CHILD,
      scoringType: "snap4",
      questions: [
        { id: 1, part: "IA", domain: "IA", text: "Ayrıntılara yeterince dikkat edemez ya da okul ödevlerinde, diğer etkinliklerde dikkatsizce hatalar yapar." },
        { id: 2, part: "IA", domain: "IA", text: "Üzerine aldığı görevlerde veya oynadığı oyunlarda dikkatini sürdürmekte zorlanır." },
        { id: 3, part: "IA", domain: "IA", text: "Doğrudan kendisine konuşulduğunda dinlemiyor gibi görünür." },
        { id: 4, part: "IA", domain: "IA", text: "Yönergeleri izleyemez; okul ödevlerini veya kendisine verilen küçük ev sorumluluklarını bitiremez." },
        { id: 5, part: "IA", domain: "IA", text: "Görevlerini ve etkinliklerini (çanta toplama, ödev sırası vb.) düzenlemekte zorluk çeker." },
        { id: 6, part: "IA", domain: "IA", text: "Uzun süreli zihinsel çaba gerektiren işlerden (ders çalışma, okuma vb.) kaçınır, hoşlanmaz veya isteksiz davranır." },
        { id: 7, part: "IA", domain: "IA", text: "Görevler ve etkinlikler için gerekli eşyaları (kalem, silgi, kitap, oyuncak, ceket) sık sık kaybeder." },
        { id: 8, part: "IA", domain: "IA", text: "Dış uyaranlarla (ses, hareket, çevredeki nesneler) dikkati çok kolay dağılır." },
        { id: 9, part: "IA", domain: "IA", text: "Günlük etkinliklerde ve rutinlerde unutkandır." },
        { id: 10, part: "HI", domain: "HI", text: "Elleri ayakları kıpır kıpırdır ya da oturduğu yerde sürekli kıvranır." },
        { id: 11, part: "HI", domain: "HI", text: "Sınıfta veya oturması beklenen diğer durumlarda (yemek masası vb.) yerinden kalkar." },
        { id: 12, part: "HI", domain: "HI", text: "Uygunsuz durumlarda aşırı koşuşturur, zıplar ya da bir yerlere tırmanır." },
        { id: 13, part: "HI", domain: "HI", text: "Sakin bir biçimde oyun oynamakta veya boş zaman etkinlikleriyle uğraşmakta zorlanır." },
        { id: 14, part: "HI", domain: "HI", text: "Sürekli hareket halindedir ya da sanki bir motor takılmış gibi davranır." },
        { id: 15, part: "HI", domain: "HI", text: "Çok fazla ve durmaksızın konuşur." },
        { id: 16, part: "HI", domain: "HI", text: "Sorulan soru henüz tamamlanmadan cevabını yapıştırır." },
        { id: 17, part: "HI", domain: "HI", text: "Oyunlarda veya grup etkinliklerinde sırasını beklemekte güçlük çeker." },
        { id: 18, part: "HI", domain: "HI", text: "Başkalarının sözünü keser veya oyunlarına/konuşmalarına izinsiz araya girer." },
      ],
    },
  };

  let state = { category: "adult", answers: {}, stepMode: true, stepIdx: 0, lastResult: null };

  function $(id) { return document.getElementById(id); }
  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function loadHistory() {
    try { const arr = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); return Array.isArray(arr) ? arr : []; }
    catch { return []; }
  }
  function saveHistoryItem(entry) {
    const arr = loadHistory();
    arr.unshift(entry);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(arr.slice(0, 30)));
  }

  function computeResult(test, answers) {
    if (test.scoringType === "asrs") {
      let partAPositive = 0, iaScore = 0, hiScore = 0, iaPosCount = 0, hiPosCount = 0;
      test.questions.forEach((q) => {
        const val = Number(answers[q.id] ?? 0);
        if (q.domain === "IA") iaScore += val; else hiScore += val;
        if (val >= q.cutoff) {
          if (q.part === "A") partAPositive += 1;
          if (q.domain === "IA") iaPosCount += 1; else hiPosCount += 1;
        }
      });
      const total = iaScore + hiScore;
      const positiveScreen = partAPositive >= 4;
      let level = "Düşük Olasılık", tone = "low";
      let summary = "Bölüm A tarama eşiğinin (4/6) altındasın. Bu sonuç belirtilerin klinik eşik altında olduğunu düşündürür; ancak günlük işlevselliğinde belirgin zorlanma yaşıyorsan yine de bir uzmanla görüşebilirsin.";
      if (positiveScreen && total >= 40) {
        level = "Yüksek Uyum (Klinik Değerlendirme Önerilir)"; tone = "high";
        summary = "DSÖ ASRS-v1.1 Bölüm A taramasında 4 ve üzeri kritik eşik karşılandı ve toplam belirti yükün yüksek aralıkta. Bu bir tanı değildir; ancak bir psikiyatri uzmanıyla ayrıntılı değerlendirme yapman bilimsel olarak güçlü biçimde önerilir.";
      } else if (positiveScreen) {
        level = "Pozitif Tarama (Uzman Görüşü Önerilir)"; tone = "mid";
        summary = "DSÖ ASRS-v1.1 Bölüm A taramasında 4 ve üzeri kritik madde işaretlendi. Belirtilerin DEHB örüntüsüyle uyumlu görünüyor; uyku, anksiyete ve tiroit gibi ayırıcı etkenlerin de değerlendirilmesi için bir psikiyatri uzmanına başvurabilirsin.";
      } else if (total >= 30) {
        level = "Sınırda / Orta Belirti Yükü"; tone = "mid";
        summary = "Bölüm A resmi tarama eşiği (4/6) geçilmedi; ancak 18 maddelik toplam puanın (30+) günlük yaşamda dikkat veya dürtüsellik zorlukları yaşadığını gösteriyor. Belirtiler 2 veya daha fazla yaşam alanında sorun çıkarıyorsa uzman görüşü faydalı olur.";
      }
      let profileHint = "Dengeli / Düşük Belirti";
      if (iaScore >= 18 && hiScore >= 18) profileHint = "Bileşik (Dikkat Eksikliği + Hiperaktivite/Dürtüsellik) Örüntü";
      else if (iaScore >= 18) profileHint = "Ağırlıklı Dikkat Eksikliği Örüntüsü";
      else if (hiScore >= 18) profileHint = "Ağırlıklı Hiperaktivite / Dürtüsellik Örüntüsü";

      return {
        category: test.id, categoryLabel: test.shortTitle, instrument: test.instrument,
        date: new Date().toISOString(), positiveScreen, level, tone, summary, profileHint,
        metrics: [
          { label: "Bölüm A (DSÖ Kritik)", value: `${partAPositive} / 6`, pct: Math.round((partAPositive / 6) * 100), highlight: partAPositive >= 4 },
          { label: "Dikkat Eksikliği", value: `${iaScore} / 36`, pct: Math.round((iaScore / 36) * 100), highlight: iaScore >= 18 },
          { label: "Hiperaktivite / Dürtüsellik", value: `${hiScore} / 36`, pct: Math.round((hiScore / 36) * 100), highlight: hiScore >= 18 },
          { label: "Toplam Şiddet Puanı", value: `${total} / 72`, pct: Math.round((total / 72) * 100), highlight: total >= 30 },
        ],
        clinicianText:
          `MİRA Bilimsel DEHB Ön Tarama Özeti\nÖlçek: ${test.instrument} (${test.shortTitle})\nTarih: ${new Date().toLocaleDateString("tr-TR")}\n` +
          `Bölüm A Pozitif Madde: ${partAPositive}/6 (DSÖ Eşik >= 4)\nDikkat Eksikliği: ${iaScore}/36 (${iaPosCount}/9 eşik üstü)\n` +
          `Hiperaktivite/Dürtüsellik: ${hiScore}/36 (${hiPosCount}/9 eşik üstü)\nToplam Puan: ${total}/72\nSonuç: ${level}\n` +
          `Not: Öz-bildirim tarama sonucudur; kesin tanı klinik görüşme gerektirir.`,
      };
    }

    let iaSum = 0, hiSum = 0, iaHigh = 0, hiHigh = 0;
    test.questions.forEach((q) => {
      const val = Number(answers[q.id] ?? 0);
      if (q.domain === "IA") { iaSum += val; if (val >= 2) iaHigh += 1; }
      else { hiSum += val; if (val >= 2) hiHigh += 1; }
    });
    const iaMean = +(iaSum / 9).toFixed(2);
    const hiMean = +(hiSum / 9).toFixed(2);
    const combMean = +((iaSum + hiSum) / 18).toFixed(2);
    const iaCutoffHit = iaMean >= 1.78 || iaHigh >= 6;
    const hiCutoffHit = hiMean >= 1.44 || hiHigh >= 6;
    const positiveScreen = iaCutoffHit || hiCutoffHit || combMean >= 1.67;

    let level = "Eşik Altı (Düşük Risk)", tone = "low", profileHint = "Belirgin eşik aşımı yok";
    let summary = "Ebeveyn yanıtlarına göre SNAP-IV ortalama puanları klinik %95 eşiğinin altında görünüyor. Çocuğun okul başarısında veya davranışlarında süregelen bir zorluk varsa sınıf öğretmeni gözlemiyle birlikte çocuk psikiyatristine danışabilirsiniz.";
    if (iaCutoffHit && hiCutoffHit) {
      level = "Yüksek Risk — Bileşik Belirti Örüntüsü"; tone = "high";
      profileHint = "Dikkat Eksikliği + Hiperaktivite/Dürtüsellik (Bileşik)";
      summary = "Hem Dikkat Eksikliği hem de Hiperaktivite/Dürtüsellik alt ölçekleri klinik tarama eşiğini aşıyor. Bir Çocuk ve Ergen Psikiyatrisi uzmanından randevu almanız ve okul öğretmeninden de gözlem notu istemeniz önerilir.";
    } else if (iaCutoffHit) {
      level = "Tarama Eşiği Üstü — Dikkat Eksikliği Baskın"; tone = "mid";
      profileHint = "Ağırlıklı Dikkat Eksikliği Örüntüsü";
      summary = "Dikkat Eksikliği alt ölçeği klinik tarama eşiğini (ort. >= 1.78 veya >= 6 belirti) aşıyor. Çocuk ve Ergen Psikiyatrisi değerlendirmesi önerilir.";
    } else if (hiCutoffHit) {
      level = "Tarama Eşiği Üstü — Hiperaktivite/Dürtüsellik Baskın"; tone = "mid";
      profileHint = "Ağırlıklı Hiperaktivite / Dürtüsellik Örüntüsü";
      summary = "Hiperaktivite/Dürtüsellik alt ölçeği klinik tarama eşiğini (ort. >= 1.44 veya >= 6 belirti) aşıyor. Çocuk ve Ergen Psikiyatrisi değerlendirmesi önerilir.";
    }

    return {
      category: test.id, categoryLabel: test.shortTitle, instrument: test.instrument,
      date: new Date().toISOString(), positiveScreen, level, tone, summary, profileHint,
      metrics: [
        { label: "Dikkat Eksikliği Ort. (Eşik 1.78)", value: `${iaMean} (${iaHigh}/9 yüksek)`, pct: Math.round((iaMean / 3) * 100), highlight: iaCutoffHit },
        { label: "Hiperaktivite/Dürt. Ort. (Eşik 1.44)", value: `${hiMean} (${hiHigh}/9 yüksek)`, pct: Math.round((hiMean / 3) * 100), highlight: hiCutoffHit },
        { label: "Bileşik Ortalama (Eşik 1.67)", value: `${combMean} / 3.00`, pct: Math.round((combMean / 3) * 100), highlight: combMean >= 1.67 },
      ],
      clinicianText:
        `MİRA Çocuk DEHB Ön Tarama Özeti (Ebeveyn Formu)\nÖlçek: ${test.instrument}\nTarih: ${new Date().toLocaleDateString("tr-TR")}\n` +
        `Dikkat Eksikliği Ort.: ${iaMean}/3.00 (${iaHigh}/9 madde >=2)\nHiperaktivite/Dürtüsellik Ort.: ${hiMean}/3.00 (${hiHigh}/9 madde >=2)\n` +
        `Bileşik Ort.: ${combMean}/3.00\nSonuç: ${level}\nNot: Ebeveyn tarama ölçeğidir; kesin tanı için Çocuk ve Ergen Psikiyatrisi değerlendirmesi gerekir.`,
    };
  }

  function render() {
    const root = $("adhdTestsRoot");
    if (!root) return;
    const test = TESTS[state.category];
    const totalQ = test.questions.length;
    const answeredCount = test.questions.filter((q) => state.answers[q.id] !== undefined).length;
    const pct = Math.round((answeredCount / totalQ) * 100);

    let html = `
      <div class="panel-card" style="border-color:rgba(159,130,245,0.4);">
        <div class="panel-title-row">
          <h3>🧪 Bilimsel DEHB Ön Tarama</h3>
          <span class="soft-badge">${escapeHtml(test.badge)}</span>
        </div>
        <p class="mini-muted" style="margin-bottom:10px;">
          Yaş grubunu seç. Sonuçlar tıbbi tanı yerine geçmez; doktor görüşmesine götürebileceğin bilimsel tarama özeti sunar.
        </p>
        <div class="seg-control" style="margin-bottom:10px;">
          <button type="button" class="seg-btn ${state.category === "adult" ? "active" : ""}" data-test-cat="adult">Yetişkin (18+)</button>
          <button type="button" class="seg-btn ${state.category === "adolescent" ? "active" : ""}" data-test-cat="adolescent">Ergen (13–17)</button>
          <button type="button" class="seg-btn ${state.category === "child" ? "active" : ""}" data-test-cat="child">Çocuk (6–12)</button>
        </div>
        <div class="info-callout">
          <strong>${escapeHtml(test.instrument)}</strong><br/>
          <span>${escapeHtml(test.sourceNote)}</span>
        </div>
      </div>
    `;

    if (state.lastResult && state.lastResult.category === state.category) {
      const r = state.lastResult;
      const toneClass = r.tone === "high" ? "tone-high" : (r.tone === "mid" ? "tone-mid" : "tone-low");
      html += `
        <div class="panel-card test-result-card ${toneClass}">
          <div class="panel-title-row">
            <h3>Tarama Sonucu</h3>
            <span class="soft-badge">${escapeHtml(r.categoryLabel)}</span>
          </div>
          <div class="test-result-level">${escapeHtml(r.level)}</div>
          <div class="mini-muted" style="margin-bottom:10px;"><strong>Baskın Örüntü:</strong> ${escapeHtml(r.profileHint)}</div>
          <p class="test-result-summary">${escapeHtml(r.summary)}</p>
          <div class="test-metrics-list">
            ${r.metrics.map((m) => `
              <div class="test-metric-row">
                <div class="test-metric-head">
                  <span>${escapeHtml(m.label)}</span>
                  <strong class="${m.highlight ? "metric-hot" : ""}">${escapeHtml(m.value)}</strong>
                </div>
                <div class="test-bar-track">
                  <div class="test-bar-fill ${m.highlight ? "hot" : ""}" style="width:${Math.min(100, Math.max(4, m.pct))}%"></div>
                </div>
              </div>
            `).join("")}
          </div>
          <div class="medical-disclaimer-box">
            ⚕️ <strong>Tıbbi Uyarı:</strong> Bu tarama kesin bir klinik tanı değildir. Uyku bozuklukları, anksiyete, depresyon, vitamin eksiklikleri veya tiroit sorunları da benzer belirtiler üretebilir. Kesin değerlendirme için psikiyatri uzmanına başvur.
          </div>
          <div class="btn-row" style="margin-top:10px;">
            <button type="button" class="dark-pill-btn sm" style="flex:1;" id="copyTestSummaryBtn">📋 Doktor Özetini Kopyala</button>
            <button type="button" class="light-pill-btn sm" id="retakeTestBtn">↻ Yeniden Çöz</button>
          </div>
        </div>
      `;
    } else {
      html += `
        <div class="panel-card">
          <div class="panel-title-row" style="margin-bottom:8px;">
            <span class="mini-muted"><strong>İlerleme:</strong> ${answeredCount} / ${totalQ} soru (%${pct})</span>
            <button type="button" class="mini-btn" id="toggleTestViewBtn">
              ${state.stepMode ? "Tüm Soruları Gör" : "Tek Tek Çöz"}
            </button>
          </div>
          <div class="test-bar-track" style="margin-bottom:14px;">
            <div class="test-bar-fill" style="width:${pct}%"></div>
          </div>
      `;
      if (state.stepMode) {
        const q = test.questions[state.stepIdx];
        const chosen = state.answers[q.id];
        const partTag = test.scoringType === "asrs"
          ? (q.part === "A" ? "Bölüm A · Kritik Tarama" : "Bölüm B · Ek Belirti")
          : (q.domain === "IA" ? "Dikkat Eksikliği (1–9)" : "Hiperaktivite / Dürtüsellik (10–18)");
        html += `
          <div class="test-step-card">
            <div class="test-q-meta">
              <span class="soft-badge">Soru ${state.stepIdx + 1} / ${totalQ}</span>
              <span class="mini-muted">${partTag}</span>
            </div>
            <div class="test-q-text">${escapeHtml(q.text)}</div>
            <div class="test-options-col">
              ${test.scale.map((opt) => `
                <button type="button" class="test-opt-btn ${chosen === opt.val ? "selected" : ""}" data-q-id="${q.id}" data-val="${opt.val}">
                  <span class="opt-dot">${opt.val}</span>
                  <span>${escapeHtml(opt.label)}</span>
                </button>
              `).join("")}
            </div>
            <div class="btn-row" style="margin-top:12px;">
              <button type="button" class="light-pill-btn sm" id="testPrevBtn" ${state.stepIdx === 0 ? "disabled" : ""}>← Önceki</button>
              ${state.stepIdx < totalQ - 1
                ? `<button type="button" class="dark-pill-btn sm" style="flex:1;" id="testNextBtn">Sonraki Soru →</button>`
                : `<button type="button" class="dark-pill-btn sm" style="flex:1;" id="testFinishBtn">✓ Testi Bitir ve Hesapla</button>`
              }
            </div>
          </div>
        `;
      } else {
        html += `<div class="test-all-list">`;
        test.questions.forEach((q, idx) => {
          const chosen = state.answers[q.id];
          html += `
            <div class="test-list-item">
              <div class="test-list-q"><strong>${idx + 1}.</strong> ${escapeHtml(q.text)}</div>
              <div class="test-pills-row">
                ${test.scale.map((opt) => `
                  <button type="button" class="test-mini-pill ${chosen === opt.val ? "selected" : ""}" data-q-id="${q.id}" data-val="${opt.val}">
                    ${escapeHtml(opt.label)}
                  </button>
                `).join("")}
              </div>
            </div>
          `;
        });
        html += `
          </div>
          <button type="button" class="dark-pill-btn full-width" style="margin-top:12px;" id="testFinishBtn">
            ✓ Testi Tamamla ve Sonucu Gör (${answeredCount}/${totalQ})
          </button>
        `;
      }
      html += `</div>`;
    }

    const history = loadHistory();
    if (history.length) {
      html += `
        <div class="panel-card">
          <div class="panel-title-row">
            <h3>📜 Geçmiş Tarama Kayıtlarım</h3>
            <button type="button" class="mini-btn" id="clearTestHistoryBtn">Temizle</button>
          </div>
          <div class="test-history-list">
            ${history.slice(0, 8).map((h) => `
              <div class="test-history-item">
                <div>
                  <strong>${escapeHtml(h.categoryLabel)}</strong> · <span class="mini-muted">${new Date(h.date).toLocaleDateString("tr-TR")}</span>
                  <div class="mini-muted" style="margin-top:2px;">${escapeHtml(h.level)}</div>
                </div>
                <span class="soft-badge">${escapeHtml(h.metrics?.[0]?.value || "")}</span>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    }

    root.innerHTML = html;
    bindDom(root, test);
  }

  function finishTest(test) {
    const missing = test.questions.filter((q) => state.answers[q.id] === undefined);
    if (missing.length > 0) {
      window.MiraUI?.showToast?.(`Lütfen önce tüm soruları yanıtla (${missing.length} soru boş kaldı).`);
      if (state.stepMode) {
        state.stepIdx = test.questions.findIndex((q) => q.id === missing[0].id);
        render();
      }
      return;
    }
    const res = computeResult(test, state.answers);
    state.lastResult = res;
    saveHistoryItem(res);
    render();
    window.MiraUI?.showToast?.("DEHB tarama sonucu hesaplandı ve kaydedildi ✓");
  }

  function bindDom(root, test) {
    root.querySelectorAll("[data-test-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextCat = btn.dataset.testCat;
        if (nextCat === state.category) return;
        state.category = nextCat; state.answers = {}; state.stepIdx = 0; state.lastResult = null;
        render();
      });
    });
    root.querySelector("#toggleTestViewBtn")?.addEventListener("click", () => { state.stepMode = !state.stepMode; render(); });
    root.querySelectorAll("[data-q-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.answers[Number(btn.dataset.qId)] = Number(btn.dataset.val);
        if (state.stepMode && state.stepIdx < test.questions.length - 1) state.stepIdx += 1;
        render();
      });
    });
    root.querySelector("#testPrevBtn")?.addEventListener("click", () => { if (state.stepIdx > 0) { state.stepIdx -= 1; render(); } });
    root.querySelector("#testNextBtn")?.addEventListener("click", () => { if (state.stepIdx < test.questions.length - 1) { state.stepIdx += 1; render(); } });
    root.querySelector("#testFinishBtn")?.addEventListener("click", () => finishTest(test));
    root.querySelector("#retakeTestBtn")?.addEventListener("click", () => { state.answers = {}; state.stepIdx = 0; state.lastResult = null; render(); });
    root.querySelector("#copyTestSummaryBtn")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(state.lastResult?.clinicianText || "");
        window.MiraUI?.showToast?.("Doktor özeti panoya kopyalandı ✓");
      } catch { window.MiraUI?.showToast?.("Kopyalama desteklenmedi; ekran görüntüsü alabilirsin."); }
    });
    root.querySelector("#clearTestHistoryBtn")?.addEventListener("click", () => {
      if (!confirm("Kayıtlı geçmiş tarama sonuçları silinsin mi?")) return;
      localStorage.removeItem(HISTORY_KEY);
      render();
    });
  }

  window.MiraAdhdTests = { init: render, render };
})();
