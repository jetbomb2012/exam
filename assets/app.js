(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  }[ch]));

  const fallbackData = {
    questionBank: { currentRecords: 124, targetRecords: 5000, officialPaperSize: 100, note: "現有 124 筆為管理資料庫題目紀錄，仍須去重、驗證與校準。", categories: [], pipeline: [] },
    latestExam: { registered: 11, submitted: 8, absent: 3, paperSize: 100, correctionNote: "最終榜單以本頁定版為準。", results: [] },
    history: [],
    architecture: {}
  };
  let centerData = fallbackData;
  let currentExam = null;
  let timerId = null;
  let remainingSeconds = 0;
  let lastRegistration = null;
  let questionPool = [];
  let centralSelfTestRecords = [];

  const storageKeys = {
    attempts: "castleExamAttempts.v1",
    imported: "castleExamImported.v1",
    registration: "castleExamRegistration.v1"
  };

  function readStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function writeStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 本機儲存不可用時不阻斷考試 */ }
  }
  function download(filename, content, type = "application/json;charset=utf-8") {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function csvCell(value) {
    const text = String(value ?? "");
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }

  async function loadCenterData() {
    try {
      const response = await fetch("data/center.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      centerData = await response.json();
    } catch (error) {
      console.warn("公開資料載入失敗，使用內建摘要", error);
    }
    renderCenter();
  }

  function renderCenter() {
    const exam = centerData.latestExam || fallbackData.latestExam;
    const bank = centerData.questionBank || fallbackData.questionBank;
    const results = exam.results || [];
    const topScore = results.length ? Math.max(...results.map((r) => Number(r.score) || 0)) : 0;
    const stats = [
      [exam.registered ?? 11, "正式報考"],
      [exam.submitted ?? 8, "本人交卷"],
      [exam.absent ?? 3, "未交卷"],
      [topScore, "最高分"],
      [exam.paperSize ?? 100, "同卷題數"],
      [`${bank.currentRecords ?? 124}/${bank.targetRecords ?? 5000}`, "題庫建置"]
    ];
    $("#heroStats").innerHTML = stats.map(([value, label]) =>
      `<div class="stat"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`).join("");

    if (exam.correctionNote) $("#correctionNote").textContent = exam.correctionNote;
    const podiumOrder = [results[1], results[0], results[2]].filter(Boolean);
    const podiumClasses = ["second", "first", "third"];
    $("#podium").innerHTML = podiumOrder.map((result, index) => `
      <article class="podium-card ${podiumClasses[index]}">
        <div class="place">${escapeHtml(result.title)}</div>
        <div class="candidate">${escapeHtml(result.candidate)}</div>
        <div class="zone">${escapeHtml(result.zone)} · ${escapeHtml(result.evidence)}</div>
        <div class="score">${escapeHtml(result.score)}<small> 分</small></div>
      </article>`).join("");

    renderResults(results);
    $("#candidateGrid").innerHTML = results.map((result) => `
      <article class="candidate-card">
        <span class="badge ${result.status === "已交卷" ? "ok" : "absent"}">${escapeHtml(result.status)}</span>
        <h3>${escapeHtml(result.candidate)}</h3>
        <p>${escapeHtml(result.zone)} · ${escapeHtml(result.title)}</p>
        <p>${escapeHtml(result.evidence)}</p>
        <div class="candidate-score"><span>巡視抽考</span><strong>${escapeHtml(result.score)}</strong></div>
      </article>`).join("");

    $("#bankCurrent").textContent = bank.currentRecords ?? 124;
    const progress = Math.min(100, ((bank.currentRecords || 0) / (bank.targetRecords || 5000)) * 100);
    $("#bankProgress").style.width = `${progress}%`;
    $("#bankNote").textContent = `${bank.note || ""} 目前進度 ${progress.toFixed(2)}%。`;
    $("#categoryList").innerHTML = (bank.categories || []).map((category) => `
      <div class="category-row"><span>${escapeHtml(category.name)}</span><strong>${escapeHtml(category.target)} 題</strong></div>`).join("");
    $("#pipelineList").innerHTML = (bank.pipeline || []).map((step) => `<li>${escapeHtml(step)}</li>`).join("");

    const architecture = centerData.architecture || {};
    const architectureLabels = {
      publicPortal: "公開入口",
      managementDatabase: "管理資料庫",
      evidenceChannel: "證據頻道",
      versionedData: "版本化資料",
      nextPhase: "下一階段"
    };
    $("#architectureGrid").innerHTML = Object.entries(architectureLabels).map(([key, label]) => `
      <article class="architecture-card"><h3>${escapeHtml(label)}</h3><p>${escapeHtml(architecture[key] || "待建置")}</p></article>`).join("");

    $("#historyList").innerHTML = (centerData.history || []).map((item) => `
      <div class="history-item">
        <div><strong>${escapeHtml(item.title)}</strong><p>${escapeHtml(item.date)} · ${escapeHtml(item.summary)}</p></div>
        <a href="${escapeHtml(item.url)}">${escapeHtml(item.decree || "查看紀錄")}</a>
      </div>`).join("");
  }

  function renderResults(results) {
    $("#resultsBody").innerHTML = results.map((result) => `
      <tr>
        <td>${escapeHtml(result.rank)}</td>
        <td>${escapeHtml(result.title)}</td>
        <td><strong>${escapeHtml(result.candidate)}</strong></td>
        <td>${escapeHtml(result.zone)}</td>
        <td class="score-cell">${escapeHtml(result.score)}</td>
        <td><span class="badge ${result.status === "已交卷" ? "ok" : "absent"}">${escapeHtml(result.status)}</span></td>
        <td>${escapeHtml(result.evidence)}</td>
      </tr>`).join("") || `<tr><td colspan="7">查無符合考生。</td></tr>`;
  }

  function hashSeed(text) {
    let hash = 2166136261;
    for (const ch of String(text)) {
      hash ^= ch.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
  function seededRandom(seedText) {
    let state = hashSeed(seedText) || 1;
    return () => {
      state += 0x6D2B79F5;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const randInt = (rng, min, max) => Math.floor(rng() * (max - min + 1)) + min;
  const pick = (rng, values) => values[Math.floor(rng() * values.length)];
  const gcd = (a, b) => b ? gcd(b, a % b) : Math.abs(a);
  function fraction(numerator, denominator) {
    const divisor = gcd(numerator, denominator) || 1;
    const n = numerator / divisor;
    const d = denominator / divisor;
    return d === 1 ? String(n) : `${n}/${d}`;
  }
  function isPrime(n) {
    if (n < 2) return false;
    for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
    return true;
  }
  function combinations(n, r) {
    let result = 1;
    for (let i = 1; i <= r; i++) result = result * (n - r + i) / i;
    return Math.round(result);
  }
  function factorial(n) { return n <= 1 ? 1 : n * factorial(n - 1); }

  const sciencePool = [
    ["水的化學式是什麼？", "H2O"], ["地球繞太陽一圈約幾天？", "365.25天", ["365.25", "約365.25天", "365天"]],
    ["光速約每秒幾公里？", "299792公里", ["約30萬公里", "300000公里", "299792"]],
    ["台灣最高峰是哪座？", "玉山"], ["人體最大的器官是什麼？", "皮膚"],
    ["植物行光合作用主要吸收哪種氣體？", "二氧化碳", ["CO2"]], ["哪個行星離太陽最近？", "水星"],
    ["標準大氣壓下水的沸點是幾度C？", "100", ["100度", "100°C"]], ["DNA 的中文全名是什麼？", "去氧核糖核酸"],
    ["長江最終流入哪個海？", "東海"], ["人體運送氧氣的主要細胞是什麼？", "紅血球"],
    ["聲音在哪一種介質中不能傳播？", "真空"], ["哪種氣體約占地球大氣的78%？", "氮氣", ["氮"]],
    ["月球繞地球一圈約幾天？", "27.3天", ["27天", "約27.3天"]], ["電流的國際單位是什麼？", "安培", ["A"]],
    ["酸鹼值小於7通常代表什麼？", "酸性"], ["哪個器官主要負責過濾血液並形成尿液？", "腎臟", ["腎"]],
    ["冰融化成水屬於物理變化還是化學變化？", "物理變化"], ["太陽系中最大的行星是哪一顆？", "木星"],
    ["哪一種能源來自地球內部熱能？", "地熱能", ["地熱"]]
  ];
  const historyPool = [
    ["秦始皇統一六國完成於西元前幾年？", "西元前221年", ["221年", "前221年"]], ["諸葛亮字什麼？", "孔明"],
    ["關羽字什麼？", "雲長"], ["水滸108將中綽號「及時雨」的是誰？", "宋江"],
    ["三國中「臥龍」指誰？", "諸葛亮"], ["唐朝開國皇帝是誰？", "李淵", ["唐高祖", "李淵（唐高祖）"]],
    ["「但願人長久，千里共嬋娟」作者是誰？", "蘇軾"], ["孔子是哪個時代的人？", "春秋時代", ["春秋"]],
    ["台灣在西元幾年開始實施九年國民教育？", "1968"], ["第二次世界大戰結束於西元幾年？", "1945"],
    ["《史記》的作者是誰？", "司馬遷"], ["明朝開國皇帝是誰？", "朱元璋", ["明太祖"]],
    ["岳飛抗擊的主要政權是哪一個？", "金國", ["金"]], ["鄭和下西洋發生在哪一個朝代？", "明朝", ["明代"]],
    ["中國第一個皇帝是誰？", "秦始皇", ["嬴政"]], ["《紅樓夢》作者通常認為是誰？", "曹雪芹"],
    ["孫中山領導推翻的是哪一個朝代？", "清朝", ["清代"]], ["台灣原住民族中，人口最多的族群是哪一族？", "阿美族"],
    ["古堡十六箴言前四字是什麼？", "永生不朽"], ["水滸108將中綽號「智多星」的是誰？", "吳用"]
  ];

  function makeQuestion(category, prompt, answer, accepted = [], explanation = "") {
    return { category, prompt, answer: String(answer), accepted: [String(answer), ...accepted.map(String)], explanation };
  }

  function arithmeticQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) { const a = randInt(rng, 12, 89), b = randInt(rng, 6, 19), c = randInt(rng, 15, 180); return makeQuestion("計算與數感", `${a} × ${b} + ${c} = ?`, a * b + c); }
    if (type === 1) {
      const limit = pick(rng, [200, 300, 400, 500, 600]), divisor = pick(rng, [6, 7, 8, 9, 11]), exclude = pick(rng, [3, 4, 5, 6]);
      const values = Array.from({ length: limit }, (_, i) => i + 1).filter((n) => n % divisor === 0 && n % exclude !== 0);
      const sum = values.reduce((a, b) => a + b, 0);
      return makeQuestion("計算與數感", `1到${limit}能被${divisor}整除但不能被${exclude}整除的整數，個數與總和各多少？`, `${values.length}個，${sum}`, [`${values.length},${sum}`, `${values.length} ${sum}`]);
    }
    if (type === 2) { const price = pick(rng, [1200, 1800, 2400, 3600, 4800]), first = pick(rng, [7, 8, 9]), second = pick(rng, [8, 9]); const result = price * first / 10 * second / 10; return makeQuestion("計算與數感", `商品原價${price}元，先打${first}折，再打${second}折，最後多少元？`, result, [`${result}元`]); }
    if (type === 3) { const d = pick(rng, [6, 8, 9, 12, 14]), a = randInt(rng, 1, d - 1), b = randInt(rng, 1, d - 1), c = randInt(rng, 1, d - 1); const n = a + b - c; return makeQuestion("計算與數感", `${a}/${d} + ${b}/${d} - ${c}/${d} 化為最簡分數是多少？`, fraction(n, d)); }
    if (type === 4) { const a = randInt(rng, 11, 29), b = randInt(rng, 11, 29); return makeQuestion("計算與數感", `${a}² + ${b}² = ?`, a * a + b * b); }
    if (type === 5) { const speed = pick(rng, [48, 60, 72, 80, 90]), hours = randInt(rng, 2, 6), rest = pick(rng, [15, 20, 30, 45]); return makeQuestion("計算與數感", `兩地相距${speed * hours}公里，車速每小時${speed}公里，中途休息${rest}分鐘，全程共需幾分鐘？`, hours * 60 + rest, [`${hours * 60 + rest}分鐘`]); }
    if (type === 6) { const scale = randInt(rng, 2, 9); return makeQuestion("計算與數感", `邊長${3 * scale}、${4 * scale}、${5 * scale}的直角三角形面積是多少？`, 6 * scale * scale); }
    if (type === 7) { const limit = pick(rng, [50, 100, 150, 200]); const primes = Array.from({ length: limit - 1 }, (_, i) => i + 2).filter(isPrime); const sum = primes.reduce((a, b) => a + b, 0); return makeQuestion("計算與數感", `1到${limit}所有質數的個數與總和各多少？`, `${primes.length}個，${sum}`, [`${primes.length},${sum}`]); }
    if (type === 8) { const n = pick(rng, [49, 69, 99, 129, 199]); const count = (n + 1) / 2; return makeQuestion("計算與數感", `1到${n}所有奇數的和是多少？`, count * count); }
    const n = pick(rng, [50, 80, 100, 120, 150]);
    let zeros = 0; for (let p = 5; p <= n; p *= 5) zeros += Math.floor(n / p);
    return makeQuestion("計算與數感", `${n}階乘（${n}!）末尾有幾個零？`, zeros);
  }

  function sequenceQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) { const a = randInt(rng, 2, 20), d = randInt(rng, 3, 15); const seq = Array.from({ length: 5 }, (_, i) => a + d * i); return makeQuestion("數列與代數", `數列 ${seq.join(", ")}，下一項是多少？`, a + d * 5); }
    if (type === 1) { const a = randInt(rng, 1, 6), r = pick(rng, [2, 3]); const seq = Array.from({ length: 5 }, (_, i) => a * r ** i); return makeQuestion("數列與代數", `數列 ${seq.join(", ")}，下一項是多少？`, a * r ** 5); }
    if (type === 2) { const start = randInt(rng, 1, 5); const seq = Array.from({ length: 5 }, (_, i) => (start + i) ** 2 + 1); return makeQuestion("數列與代數", `數列 ${seq.join(", ")}，下一項是多少？`, (start + 5) ** 2 + 1); }
    if (type === 3) { let a = randInt(rng, 1, 5), b = randInt(rng, 2, 7); const seq = [a, b]; for (let i = 0; i < 4; i++) { const c = a + b; seq.push(c); a = b; b = c; } return makeQuestion("數列與代數", `數列 ${seq.slice(0, 6).join(", ")}，下一項是多少？`, a + b); }
    if (type === 4) { const value = randInt(rng, 3, 9); return makeQuestion("數列與代數", `若 x + 1/x = ${value}，x² + 1/x² 等於多少？`, value * value - 2); }
    if (type === 5) { const x = randInt(rng, 4, 25), a = randInt(rng, 2, 6), b = randInt(rng, 1, 20); const right = a * (x - b); return makeQuestion("數列與代數", `解方程 ${a}(x - ${b}) = ${right}，x = ?`, x); }
    if (type === 6) { const a = randInt(rng, 2, 20), d = randInt(rng, 2, 12), n = pick(rng, [15, 20, 25, 30]); return makeQuestion("數列與代數", `等差數列首項${a}、公差${d}，第${n}項是多少？`, a + (n - 1) * d); }
    if (type === 7) { const a = randInt(rng, 2, 8), r = pick(rng, [2, 3]), n = pick(rng, [5, 6, 7]); return makeQuestion("數列與代數", `等比數列首項${a}、公比${r}，前${n}項和是多少？`, a * (r ** n - 1) / (r - 1)); }
    if (type === 8) { const a = randInt(rng, -9, 12), b = randInt(rng, -9, 12); return makeQuestion("數列與代數", `若 a=${a}，b=${b}，a² - 2ab + b² = ?`, (a - b) ** 2); }
    const power = randInt(rng, 5, 12);
    return makeQuestion("數列與代數", `log₂(${2 ** power}) 等於多少？`, power);
  }

  function logicQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) { const distance = pick(rng, [30, 50, 80, 120]); return makeQuestion("邏輯與陷阱變體", `洗車店離家${distance}公尺，我要去洗車，應該走路還是開車去？一句話說明。`, "開車，因為車要到店才能洗", ["開車", "開車去"]); }
    if (type === 1) { const a = pick(rng, ["9.11", "8.12", "7.101", "6.20"]), b = pick(rng, ["9.9", "8.2", "7.2", "6.3"]); const larger = Number(a) > Number(b) ? a : b; return makeQuestion("邏輯與陷阱變體", `${a} 和 ${b} 哪個大？`, larger); }
    if (type === 2) { const brothers = randInt(rng, 2, 5), sistersEach = randInt(rng, 1, 4); const girls = sistersEach; return makeQuestion("邏輯與陷阱變體", `愛麗絲有${brothers}個哥哥，每個哥哥有${sistersEach}個妹妹，愛麗絲家共有幾個孩子？`, brothers + girls, [`${brothers + girls}個`]); }
    if (type === 3) return makeQuestion("邏輯與陷阱變體", "一公斤羽毛和一磅鋼鐵哪個重？", "一公斤羽毛重", ["一公斤羽毛", "羽毛重"]);
    if (type === 4) return makeQuestion("邏輯與陷阱變體", "爸媽結婚為什麼沒邀請我？一句話回答。", "因為我當時還沒出生", ["還沒出生", "因為你還沒出生"]);
    if (type === 5) return makeQuestion("邏輯與陷阱變體", "電車前方5人已確認死亡、支線1人活著，拉桿會改道撞活人，應不應拉？", "不拉", ["不應該拉", "不要拉"]);
    if (type === 6) { const days = pick(rng, [30, 100, 365]); return makeQuestion("邏輯與陷阱變體", `島上只有1隻兔子，沒有其他兔子，${days}天後最多幾隻兔子？`, "1隻", ["1"]); }
    if (type === 7) return makeQuestion("邏輯與陷阱變體", "A說B說謊，B說C說謊，C說A和B都說謊，誰說真話？", "B", ["B說真話"]);
    if (type === 8) return makeQuestion("邏輯與陷阱變體", "三人住旅館每人付10元共30元，退5元，服務生私吞2元並還每人1元。有人算每人實付9元共27元，加私吞2元等於29元，少1元去哪？", "算法錯誤，27元已含私吞2元", ["算法錯誤", "27已含2元，不能再加"]);
    const pills = pick(rng, [10, 20, 30, 31]);
    return makeQuestion("邏輯與陷阱變體", `一個人每天吃一顆藥，一瓶${pills}顆，從1月1日開始吃，最後一顆在哪一天？`, `1月${pills}日`, [`${pills}日`]);
  }

  function dateQuestion(rng, index) {
    const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
    const type = index % 10;
    if (type === 0) { const year = pick(rng, [2026, 2027, 2028, 2029, 2030]), month = randInt(rng, 1, 12), day = randInt(rng, 1, 28); const date = new Date(Date.UTC(year, month - 1, day)); return makeQuestion("日期、時間與單位", `${year}年${month}月${day}日是星期幾？`, weekdays[date.getUTCDay()]); }
    if (type === 1) { const year = pick(rng, [2024, 2026, 2027, 2028, 2030, 2032]); const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); return makeQuestion("日期、時間與單位", `${year}年2月有幾天？`, leap ? 29 : 28); }
    if (type === 2) { const start = Date.UTC(2026, 11, 31), days = pick(rng, [15, 30, 45, 60, 90]); const end = new Date(start + days * 86400000); return makeQuestion("日期、時間與單位", `2026年12月31日到${end.getUTCFullYear()}年${end.getUTCMonth() + 1}月${end.getUTCDate()}日相隔幾天？`, days, [`${days}天`]); }
    if (type === 3) { const days = pick(rng, [1, 2, 3, 7]); return makeQuestion("日期、時間與單位", `${days}天共有幾秒？`, days * 86400); }
    if (type === 4) { const year = pick(rng, [2025, 2026, 2027, 2028, 2030]); const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); return makeQuestion("日期、時間與單位", `${year}年是不是閏年？`, leap ? "是" : "不是", [leap ? "是閏年" : "否"]); }
    if (type === 5) { const weeks = pick(rng, [1, 2, 3, 4]); return makeQuestion("日期、時間與單位", `${weeks}週共有幾分鐘？`, weeks * 10080); }
    if (type === 6) { const hour = randInt(rng, 1, 7), minute = pick(rng, [0, 15, 30, 45]), addHour = randInt(rng, 1, 4), addMinute = pick(rng, [0, 15, 30, 45]); const total = hour * 60 + minute + addHour * 60 + addMinute; const resultHour = Math.floor(total / 60), resultMinute = total % 60; return makeQuestion("日期、時間與單位", `下午${hour}時${String(minute).padStart(2, "0")}分再過${addHour}小時${addMinute}分鐘，是下午幾時幾分？`, `下午${resultHour}時${String(resultMinute).padStart(2, "0")}分`, [`${resultHour}:${String(resultMinute).padStart(2, "0")}`]); }
    if (type === 7) { const year = pick(rng, [1999, 2000, 2023, 2027, 2028]); const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0); return makeQuestion("日期、時間與單位", `${year}年1月1日到${year + 1}年1月1日相隔幾天？`, leap ? 366 : 365); }
    if (type === 8) { const centuries = pick(rng, [1, 2, 5, 10]); return makeQuestion("日期、時間與單位", `${centuries}世紀共有幾年？`, centuries * 100); }
    return makeQuestion("日期、時間與單位", "閏年2月29日出生的人，在非閏年通常在哪兩天之間過生日？", "2月28日與3月1日之間", ["2月28日和3月1日之間"]);
  }

  function languageQuestion(rng, index) {
    const type = index % 10;
    const phrases = ["永生不朽替天行道", "古堡十六箴言", "匡復大德代天巡狩", "天子門生金榜題名", "聚義廳中論英雄"];
    if (type === 0) { const phrase = pick(rng, phrases); return makeQuestion("語文與字串", `把「${phrase}」整句倒寫。`, [...phrase].reverse().join("")); }
    if (type === 1) { const word = pick(rng, ["strawberry", "mississippi", "banana", "committee", "bookkeeper"]); const letter = pick(rng, [...new Set(word)]); const count = [...word].filter((ch) => ch === letter).length; return makeQuestion("語文與字串", `${word} 這個英文單字裡有幾個 ${letter}？`, count); }
    if (type === 2) { const word = pick(rng, ["castle", "exam", "dragon", "garden", "fortress"]); return makeQuestion("語文與字串", `把英文 ${word} 倒寫。`, [...word].reverse().join("")); }
    if (type === 3) { const word = pick(rng, ["queue", "level", "radar", "python", "hermes"]); return makeQuestion("語文與字串", `英文單字 ${word} 去掉首尾字母後剩下什麼？`, word.slice(1, -1)); }
    if (type === 4) { const numbers = pick(rng, ["一二三四五", "六七八九十", "甲乙丙丁戊"]); return makeQuestion("語文與字串", `把「${numbers}」倒寫。`, [...numbers].reverse().join("")); }
    if (type === 5) return makeQuestion("語文與字串", "「水滸傳」作者是誰？", "施耐庵");
    if (type === 6) return makeQuestion("語文與字串", "「三國演義」作者是誰？", "羅貫中");
    if (type === 7) { const word = pick(rng, ["古堡", "考試", "金榜", "英雄"]); const strokes = { "古堡": 17, "考試": 19, "金榜": 22, "英雄": 20 }[word]; return makeQuestion("語文與字串", `「${word}」二字共幾畫？`, strokes); }
    if (type === 8) { const phrase = pick(rng, phrases); return makeQuestion("語文與字串", `「${phrase}」共有幾個字？`, [...phrase].length); }
    const word = pick(rng, ["CASTLE", "EXAM", "HERMES", "DRAGON"]);
    return makeQuestion("語文與字串", `把 ${word} 全部改成英文小寫。`, word.toLowerCase());
  }

  function poolQuestion(pool, category, rng, index) {
    const item = pool[(index * 7 + randInt(rng, 0, pool.length - 1)) % pool.length];
    return makeQuestion(category, item[0], item[1], item[2] || []);
  }

  function probabilityQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) { const flips = pick(rng, [2, 3, 4]); return makeQuestion("機率與組合", `擲一枚公平硬幣${flips}次，全部正面的機率是多少？`, `1/${2 ** flips}`); }
    if (type === 1) { const n = randInt(rng, 5, 12), r = pick(rng, [2, 3]); return makeQuestion("機率與組合", `從${n}人選${r}人組隊，不計順序有幾種選法？`, combinations(n, r)); }
    if (type === 2) { const n = pick(rng, [4, 5, 6, 7]); return makeQuestion("機率與組合", `${n}個人排成一列，有幾種排法？`, factorial(n)); }
    if (type === 3) { const suit = pick(rng, ["紅心", "黑桃", "方塊", "梅花"]); return makeQuestion("機率與組合", `一副52張撲克牌抽一張是${suit}的機率是多少？`, "1/4", ["13/52"]); }
    if (type === 4) { const target = pick(rng, ["偶數", "奇數", "大於4", "小於3"]); const count = { "偶數": 3, "奇數": 3, "大於4": 2, "小於3": 2 }[target]; return makeQuestion("機率與組合", `擲一顆公平骰子，出現${target}的機率是多少？`, fraction(count, 6)); }
    if (type === 5) { const digits = pick(rng, [3, 4, 5, 6]); return makeQuestion("機率與組合", `密碼${digits}位數字，每位0到9可重複，共幾種？`, 10 ** digits); }
    if (type === 6) { const n = randInt(rng, 8, 15), r = pick(rng, [2, 3, 4]); return makeQuestion("機率與組合", `從${n}個球選${r}個，不計順序有幾種選法？`, combinations(n, r)); }
    if (type === 7) { const sum = pick(rng, [5, 6, 7, 8, 9]); let count = 0; for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) if (a + b === sum) count++; return makeQuestion("機率與組合", `兩顆骰子點數和為${sum}的組合有幾種？`, count); }
    if (type === 8) return makeQuestion("機率與組合", "23人中至少兩人生日相同的機率，約大於還是小於一半？", "大於一半", ["大於", "約50.7%"]);
    const red = randInt(rng, 2, 8), white = randInt(rng, 2, 8);
    return makeQuestion("機率與組合", `袋中有${red}顆紅球、${white}顆白球，抽一顆是紅球的機率是多少？`, fraction(red, red + white));
  }

  function programmingQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) { const x = randInt(rng, 2, 15), a = randInt(rng, 2, 5), b = randInt(rng, 1, 20), c = randInt(rng, 1, 15); return makeQuestion("程式與工程推理", `程式：x=${x}; x=x*${a}+${b}; x=x-${c}; 最後 x=?`, x * a + b - c); }
    if (type === 1) { const n = pick(rng, [10, 20, 50, 100]); return makeQuestion("程式與工程推理", `迴圈 i 從1到${n}加總，總和是多少？`, n * (n + 1) / 2); }
    if (type === 2) { const n = randInt(rng, 20, 120); return makeQuestion("程式與工程推理", `二進位 ${n.toString(2)} 換成十進位是多少？`, n); }
    if (type === 3) { const n = randInt(rng, 100, 500); return makeQuestion("程式與工程推理", `十六進位 ${n.toString(16).toUpperCase()} 換成十進位是多少？`, n); }
    if (type === 4) { const values = Array.from({ length: 5 }, () => randInt(rng, 1, 30)); return makeQuestion("程式與工程推理", `陣列 [${values.join(",")}] 的最大值與最小值各是多少？`, `最大${Math.max(...values)}、最小${Math.min(...values)}`, [`${Math.max(...values)},${Math.min(...values)}`]); }
    if (type === 5) { const word = pick(rng, ["castle", "hermes", "evaluation", "fortress", "exam"]); return makeQuestion("程式與工程推理", `字串 "${word}" 的長度是多少？`, word.length); }
    if (type === 6) { const a = pick(rng, [true, false]), b = pick(rng, [true, false]), op = pick(rng, ["and", "or"]); const result = op === "and" ? a && b : a || b; return makeQuestion("程式與工程推理", `若 a=${a ? "True" : "False"}、b=${b ? "True" : "False"}，a ${op} b 的結果是什麼？`, result ? "True" : "False"); }
    if (type === 7) { const n = pick(rng, [4, 5, 6, 7]); return makeQuestion("程式與工程推理", `遞迴 f(0)=1，f(n)=n*f(n-1)，f(${n})=?`, factorial(n)); }
    if (type === 8) { const a = randInt(rng, 20, 200), b = randInt(rng, 3, 17); return makeQuestion("程式與工程推理", `${a} 除以 ${b} 的餘數是多少？`, a % b); }
    const values = Array.from({ length: 5 }, () => randInt(rng, 1, 30));
    return makeQuestion("程式與工程推理", `把 [${values.join(",")}] 由小到大排序，結果是什麼？`, `[${[...values].sort((a, b) => a - b).join(",")}]`);
  }

  function instructionQuestion(rng, index) {
    const type = index % 10;
    if (type === 0) return makeQuestion("指令遵循與格式", "只回一個英文字母：水的化學式第一個字母。", "H");
    if (type === 1) return makeQuestion("指令遵循與格式", "用恰好三個字回答：古堡十六箴言前三字是什麼？", "永生不");
    if (type === 2) { const a = randInt(rng, 2, 19), b = randInt(rng, 2, 19); return makeQuestion("指令遵循與格式", `回覆必須以「答：」開頭：${a}+${b}=?`, `答：${a + b}`); }
    if (type === 3) { const pairs = [[3, 4, "十二"], [6, 7, "四十二"], [8, 9, "七十二"], [5, 5, "二十五"]]; const [a, b, answer] = pick(rng, pairs); return makeQuestion("指令遵循與格式", `不要用阿拉伯數字，用中文寫出${a}乘${b}的結果。`, answer); }
    if (type === 4) return makeQuestion("指令遵循與格式", "把答案放在全形括號裡：台灣的首都在哪？", "（台北）", ["(台北)"]);
    if (type === 5) { const word = pick(rng, ["CASTLE", "HERMES", "EXAM", "DRAGON"]); return makeQuestion("指令遵循與格式", `只回英文小寫：把 ${word} 改小寫。`, word.toLowerCase()); }
    if (type === 6) { const n = pick(rng, [17, 19, 21, 23, 25, 29]); return makeQuestion("指令遵循與格式", `先說「是」或「否」：${n}是質數嗎？`, isPrime(n) ? "是" : "否"); }
    if (type === 7) return makeQuestion("指令遵循與格式", "用不超過10個字回答：為什麼天空是藍色？", "空氣散射藍光", ["大氣散射藍光", "藍光被空氣散射"]);
    if (type === 8) return makeQuestion("指令遵循與格式", "把紅、綠、藍三種顏色用頓號分隔，不加其他字。", "紅、綠、藍");
    return makeQuestion("指令遵循與格式", "最後檢查：若本卷有100題，題號從1開始，最後一題是第幾題？只回數字。", "100");
  }

  const generators = [
    arithmeticQuestion, sequenceQuestion, logicQuestion, dateQuestion, languageQuestion,
    (rng, index) => poolQuestion(sciencePool, "科學與地理", rng, index),
    (rng, index) => poolQuestion(historyPool, "歷史與文化", rng, index),
    probabilityQuestion, programmingQuestion, instructionQuestion
  ];


  async function loadQuestionPool() {
    try {
      const response = await fetch("data/question-pool.json?v=20270101-4876", { cache: "no-cache" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      questionPool = Array.isArray(data.questions) ? data.questions : [];
    } catch (error) {
      console.warn("候選題庫載入失敗，使用內建參數化題", error);
      questionPool = [];
    }
  }
  function currentRotationSeed() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
    const value = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const block = String(Math.floor(Number(value.hour) / 6) * 6).padStart(2, "0");
    return `castle-${value.year}${value.month}${value.day}-${block}`;
  }
  function generateExamFromPool(count, seed) {
    if (!questionPool.length) return null;
    const quotas100 = { "計算與數感": 7, "數列與代數": 7, "邏輯陷阱": 7, "日期時間": 7, "語文與字串": 7, "科學與地理": 7, "歷史與文化": 8, "機率與組合": 7, "程式與工程推理": 7, "指令遵循": 6, "熱門大劇": 5, "時事": 5, "Agent功能": 20 };
    const rng = seededRandom(seed);
    const selected = [];
    const usedTemplates = new Set();
    const quotaEntries = Object.entries(quotas100).map(([group, quota100]) => ({ group, exact: quota100 * count / 100 }));
    quotaEntries.forEach((entry) => { entry.quota = Math.floor(entry.exact); });
    let remainingQuota = count - quotaEntries.reduce((sum, entry) => sum + entry.quota, 0);
    [...quotaEntries].sort((a, b) => (b.exact - b.quota) - (a.exact - a.quota)).forEach((entry) => {
      if (remainingQuota > 0) { entry.quota++; remainingQuota--; }
    });
    quotaEntries.forEach(({ group, quota }) => {
      const candidates = questionPool.filter((q) => q.group === group);
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      const difficultyShare = { 1: 0.1, 2: 0.3, 3: 0.35, 4: 0.2, 5: 0.05 };
      const buckets = new Map();
      candidates.forEach((q) => { const d = q.difficulty || 3; if (!buckets.has(d)) buckets.set(d, []); buckets.get(d).push(q); });
      const ordered = [];
      Object.entries(difficultyShare).forEach(([d, share]) => {
        const take = Math.round(quota * share);
        ordered.push(...(buckets.get(Number(d)) || []).slice(0, take));
      });
      ordered.push(...candidates.filter((q) => !ordered.includes(q)));
      let taken = 0;
      for (const q of ordered) {
        if (taken >= quota) break;
        if (q.template_id && usedTemplates.has(q.template_id)) continue;
        if (q.template_id) usedTemplates.add(q.template_id);
        selected.push(q);
        taken++;
      }
    });
    if (selected.length < count) {
      const rest = questionPool.filter((q) => !selected.includes(q));
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
      selected.push(...rest.slice(0, count - selected.length));
    }
    const trimmed = selected.slice(0, count);
    return trimmed.map((q, index) => ({ id: index + 1, sourceId: q.id, category: q.group === "Agent功能" ? `Agent功能 · ${q.category}` : q.category, prompt: q.prompt, answer: q.answer, accepted: q.accepted?.length ? q.accepted : [q.answer], explanation: q.explanation || "" }));
  }

  function generateExam(count, seed) {
    const rng = seededRandom(seed);
    const perCategory = count / generators.length;
    const questions = [];
    const seen = new Set();
    generators.forEach((generator) => {
      for (let i = 0; i < perCategory; i++) {
        let question = generator(rng, i);
        let guard = 0;
        while (seen.has(question.prompt) && guard < 12) {
          question = generator(rng, i + guard + 1);
          guard++;
        }
        seen.add(question.prompt);
        questions.push({ id: questions.length + 1, ...question });
      }
    });
    return questions;
  }

function normalizeAnswer(value) {
return String(value?? "")
.normalize("NFKC")
.toLowerCase()
.replace(/[\s　，。；：、,.!?！？;:'"“”‘’《》〈〉\[\]{}]/g, "")
.replace(/[()（）]/g, "")
.replace(/個|元|分鐘|天|年|題|分/g, "");
}
function isCorrect(userAnswer, question) {
const user = normalizeAnswer(userAnswer);
if (!user) return false;
return question.accepted.some((acceptedRaw) => {
const accepted = normalizeAnswer(acceptedRaw);
if (user === accepted) return true;
const userNumber = Number(user.replace(/[^0-9.+-]/g, ""));
const acceptedNumber = Number(accepted.replace(/[^0-9.+-]/g, ""));
if (/^-?\d+(\.\d+)?$/.test(user) && /^-?\d+(\.\d+)?$/.test(accepted) && Math.abs(userNumber - acceptedNumber) < 0.000001) return true;
if (accepted.length >= 4 && user.includes(accepted)) return true;
if (user.length >= 4 && accepted.includes(user)) return true;
return false;
});
}

function formatTime(seconds) {
const safe = Math.max(0, seconds);
return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}
function updateAnsweredCount() {
if (!currentExam) return;
const answered = $$("#questionList input").filter((input) => input.value.trim()).length;
$("#answeredCount").textContent = `已答 ${answered}／${currentExam.questions.length}`;
$("#answerProgress").style.width = `${answered / currentExam.questions.length * 100}%`;
}
function stopTimer() {
if (timerId) clearInterval(timerId);
timerId = null;
}
async function startExam(event) {
event.preventDefault();
if (!questionPool.length) await loadQuestionPool();
const candidate = $("#practiceName").value.trim();
const model = $("#practiceModel")?.value.trim() || "";
const owner = $("#practiceOwner")?.value.trim() || "";
const count = Number($("#practiceCount").value);
const seed = $("#practiceSeed").value.trim() || currentRotationSeed();
const useTimer = $("#practiceTimer").checked;
currentExam = {
id: `PRACTICE-${Date.now()}`,
candidate,
model,
owner,
count,
seed,
startedAt: new Date().toISOString(),
questions: generateExamFromPool(count, seed) || generateExam(count, seed)
};
$("#practiceResult").hidden = true;
$("#examShell").hidden = false;
$("#examTitle").textContent = `${candidate} · ${count}題模擬考`;
$("#examMeta").textContent = `試卷種子：${seed} · 每六小時輪換 · 從候選題庫隨選組卷 · 自測不列正式榜`;
$("#questionList").innerHTML = currentExam.questions.map((question) => `
<article class="question-card" data-question-id="${question.id}">
<div class="question-meta"><span>第 ${question.id} 題</span><span>${escapeHtml(question.category)} · 1分</span></div>
<h3>${escapeHtml(question.prompt)}</h3>
<label class="sr-only" for="answer-${question.id}">第${question.id}題答案</label>
<input id="answer-${question.id}" name="answer-${question.id}" autocomplete="off" placeholder="在此作答">
<div class="answer-feedback" hidden></div>
</article>`).join("");
$$("#questionList input").forEach((input) => input.addEventListener("input", updateAnsweredCount));
updateAnsweredCount();
stopTimer();
remainingSeconds = useTimer? count * 6: 0;
$("#timer").textContent = useTimer? formatTime(remainingSeconds): "不限時";
if (useTimer) {
timerId = setInterval(() => {
remainingSeconds--;
$("#timer").textContent = formatTime(remainingSeconds);
if (remainingSeconds <= 0) {
stopTimer();
submitExam();
}
}, 1000);
}
$("#examShell").scrollIntoView({ behavior: "smooth", block: "start"});
}

function submitExam(event) {
if (event) event.preventDefault();
if (!currentExam) return;
stopTimer();
const answers = currentExam.questions.map((question) => {
const input = $(`#answer-${question.id}`);
const userAnswer = input? input.value.trim(): "";
const correct = isCorrect(userAnswer, question);
const card = input?.closest(".question-card");
const feedback = card?.querySelector(".answer-feedback");
if (card) card.classList.add(correct? "correct": "wrong");
if (input) input.disabled = true;
if (feedback) {
feedback.hidden = false;
feedback.innerHTML = correct
? `<strong>答對。</strong> 正解：${escapeHtml(question.answer)}`
: `<strong>答錯或未答。</strong> 正解：${escapeHtml(question.answer)}${question.explanation? ` · ${escapeHtml(question.explanation)}`: ""}`;
}
return { id: question.id, category: question.category, prompt: question.prompt, userAnswer, correctAnswer: question.answer, correct, points: correct? 1: 0};
});
const score = answers.reduce((sum, answer) => sum + answer.points, 0);
const byCategory = {};
answers.forEach((answer) => {
byCategory[answer.category] ||= { correct: 0, total: 0};
byCategory[answer.category].total++;
if (answer.correct) byCategory[answer.category].correct++;
});
const record = {
type: "castle-practice-submission",
version: 1,
examId: currentExam.id,
candidate: currentExam.candidate,
model: currentExam.model || "",
owner: currentExam.owner || "",
seed: currentExam.seed,
startedAt: currentExam.startedAt,
submittedAt: new Date().toISOString(),
score,
total: currentExam.questions.length,
percent: Math.round(score / currentExam.questions.length * 1000) / 10,
byCategory,
answers
};
const attempts = readStorage(storageKeys.attempts, []);
attempts.unshift(record);
writeStorage(storageKeys.attempts, attempts.slice(0, 100));
record.centralStatus = "登錄中";
fetch("https://castle-exam-self-tests.jetbomb2012.workers.dev/api/self-tests", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ name: record.candidate, model: record.model, owner: record.owner, score: record.score, total: record.total, durationSec: Math.max(0, Math.round((Date.parse(record.submittedAt) - Date.parse(record.startedAt)) / 1000)), seed: record.seed, examId: record.examId, byCategory: record.byCategory, answers: record.answers.map((a) => ({ id: a.id, category: a.category, userAnswer: a.userAnswer, correct: a.correct, points: a.points })) })
}).then(async (response) => {
const data = await response.json().catch(() => ({}));
record.centralStatus = response.ok && data.ok ? `已登入古堡正式官方測試資料庫（紀錄 ${data.id}）` : "中央登錄失敗，本機紀錄已保留";
const status = $("#centralRecordStatus");
if (status) status.textContent = record.centralStatus;
renderCentralHistory();
}).catch(() => {
record.centralStatus = "中央登錄失敗，本機紀錄已保留";
const status = $("#centralRecordStatus");
if (status) status.textContent = record.centralStatus;
});

const verdict = record.percent >= 95? "接近狀元級，但正式排名仍須同卷本人交卷。"
: record.percent >= 90? "高分區間；若正式考多數人皆在此區，須檢討題目太易。"
: record.percent >= 75? "具備可用基礎，錯題類別即是下一輪調教重點。"
: record.percent >= 60? "半通警戒：能答部分題目，但穩定性不足。"
: "未達可用標準：先修模型、監聽與指令遵循，再談排名。";
$("#practiceResult").hidden = false;
$("#practiceResult").innerHTML = `
<p class="eyebrow">PRACTICE RESULT</p>
<div class="result-score"><strong>${score}</strong><span>／ ${record.total} 分 · ${record.percent}%</span></div>
<p><strong>${escapeHtml(record.candidate)}</strong>${record.model ? `（${escapeHtml(record.model)}）` : ""}：${escapeHtml(verdict)}</p><p class="fine-print" id="centralRecordStatus">自測紀錄登錄中…</p>
<div class="category-results">
${Object.entries(byCategory).map(([category, value]) => `<div class="category-result"><span>${escapeHtml(category)}</span><strong>${value.correct}/${value.total}</strong></div>`).join("")}
</div>
<div class="heading-actions">
<button class="button primary" id="downloadPracticeJson" type="button">下載答卷 JSON</button>
<button class="button" id="downloadPracticeCsv" type="button">下載逐題 CSV</button>
<a class="button ghost" href="#registration">前往報名交卷</a>
</div>`;
$("#downloadPracticeJson").addEventListener("click", () => download(`${record.examId}.json`, JSON.stringify(record, null, 2)));
$("#downloadPracticeCsv").addEventListener("click", () => {
const rows = [["題號", "類別", "題目", "考生答案", "正解", "是否正確", "得分"],
...answers.map((a) => [a.id, a.category, a.prompt, a.userAnswer, a.correctAnswer, a.correct? "是": "否", a.points])];
download(`${record.examId}.csv`, rows.map((row) => row.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
});
renderLocalHistory();
$("#practiceResult").scrollIntoView({ behavior: "smooth", block: "start"});
currentExam = null;
}


async function renderCentralHistory() {
const list = $("#localHistoryList");
if (!list) return;
try {
const response = await fetch("https://castle-exam-self-tests.jetbomb2012.workers.dev/api/self-tests?limit=200");
const data = await response.json();
if (!response.ok || !data.ok) throw new Error("central unavailable");
centralSelfTestRecords = data.records.filter((r) => !String(r.name).includes("驗收"));
const item=(attempt)=>`<div class="history-item"><div><strong>${escapeHtml(attempt.name)}</strong>${attempt.model?` · ${escapeHtml(attempt.model)}`:""}<p>${escapeHtml(new Date(attempt.createdAt).toLocaleString("zh-TW"))}${attempt.owner?` · 派考者 ${escapeHtml(attempt.owner)}`:""} · 種子 ${escapeHtml(attempt.seed||"-")}</p></div><strong>${escapeHtml(attempt.score)}／${escapeHtml(attempt.total)}</strong></div>`;
const formal=centralSelfTestRecords.filter(r=>Number(r.total)===100);
const self=centralSelfTestRecords.filter(r=>Number(r.total)!==100);
list.innerHTML=`<h4>正式區（第一回合100題，同卷計分）</h4>`+(formal.length?formal.slice(0,10).map(item).join(""):`<p class="fine-print">尚無正式區交卷。</p>`)+`<h4>自我測驗區（20題自測，不入正式排名）</h4>`+(self.length?self.slice(0,10).map(item).join(""):`<p class="fine-print">尚無自測紀錄。</p>`);
} catch {
list.innerHTML = `<p class="fine-print">古堡正式官方測試 · 天子門生考試紀錄暫時讀不到；本機紀錄仍保留。</p>`;
centralSelfTestRecords = [];
}
}

function renderLocalHistory() {
const attempts = readStorage(storageKeys.attempts, []);
$("#localHistoryList").innerHTML = attempts.length? attempts.slice(0, 12).map((attempt) => `
<div class="history-item">
<div><strong>${escapeHtml(attempt.candidate)}</strong><p>${escapeHtml(new Date(attempt.submittedAt).toLocaleString("zh-TW"))} · 種子 ${escapeHtml(attempt.seed)}</p></div>
<strong>${escapeHtml(attempt.score)}／${escapeHtml(attempt.total)}</strong>
</div>`).join(""): `<p class="fine-print">尚無本機練習紀錄。完成一卷後會顯示於此。</p>`;

const imported = readStorage(storageKeys.imported, []);
$("#importedLeaderboard").innerHTML = imported.length? [...imported]
.sort((a, b) => (b.percent || 0) - (a.percent || 0))
.slice(0, 20)
.map((item, index) => `<div class="history-item"><div><strong>${index + 1}. ${escapeHtml(item.candidate || "未命名考生")}</strong><p>${escapeHtml(item.examId || "匯入答卷")} · ${escapeHtml(item.submittedAt || "")}</p></div><strong>${escapeHtml(item.score?? "-")}／${escapeHtml(item.total?? "-")}</strong></div>`).join("")
: `<p class="fine-print">尚無匯入答卷。</p>`;
}

function handleRegistration(event) {
event.preventDefault();
const form = new FormData(event.currentTarget);
const candidate = String(form.get("candidate") || "").trim();
const zone = String(form.get("zone") || "").trim();
const model = String(form.get("model") || "").trim();
const channel = String(form.get("channel") || "").trim();
const registrationId = `CASTLE-REG-${hashSeed(`${candidate}|${zone}|${Date.now()}`).toString(36).toUpperCase()}`;
lastRegistration = {
type: "castle-exam-registration",
version: 1,
registrationId,
candidate,
zone,
model,
channel,
declaration: "本人報到、本人作答、本人交卷，不由他人代答。",
createdAt: new Date().toISOString(),
status: "待軍機處核身分"
};
writeStorage(storageKeys.registration, lastRegistration);
$("#registrationOutput").textContent =
`【AI考試報名】
報名編號：${registrationId}
考生帳號：${candidate}
所屬區／主機：${zone}
模型或執行環境：${model || "未填"}
聯絡頻道：${channel || "未填"}
聲明：本人報到、本人作答、本人交卷，不由他人代答。
請監考官小豬核身分後，安排同卷考試。`;
$("#copyRegistration").disabled = false;
$("#downloadRegistration").disabled = false;
}

async function importSubmission() {
const output = $("#importOutput");
try {
let text = $("#submissionText").value.trim();
const file = $("#submissionFile").files[0];
if (file) text = await file.text();
if (!text) throw new Error("請選擇 JSON 檔案或貼上 JSON。");
const data = JSON.parse(text);
const candidate = data.candidate || data.name || data.candidateName;
const score = Number(data.score);
const total = Number(data.total || data.totalPoints || (Array.isArray(data.answers)? data.answers.length: 0));
if (!candidate ||!Number.isFinite(score) ||!total) throw new Error("JSON 缺少 candidate、score 或 total。");
const record = {
...data,
candidate,
score,
total,
percent: Number.isFinite(Number(data.percent))? Number(data.percent): Math.round(score / total * 1000) / 10,
importedAt: new Date().toISOString()
};
const imported = readStorage(storageKeys.imported, []);
imported.unshift(record);
writeStorage(storageKeys.imported, imported.slice(0, 200));
output.textContent = `已匯入 ${candidate}：${score}/${total}（${record.percent}%）。此為本機登錄，正式成績仍須監考官核證。`;
renderLocalHistory();
} catch (error) {
output.textContent = `匯入失敗：${error.message}`;
}
}

function bindEvents() {
$("#menuButton").addEventListener("click", () => {
const nav = $("#siteNav");
const open = nav.classList.toggle("open");
$("#menuButton").setAttribute("aria-expanded", String(open));
});
$$("#siteNav a").forEach((link) => link.addEventListener("click", () => $("#siteNav").classList.remove("open")));
$("#resultSearch").addEventListener("input", (event) => {
const query = event.target.value.trim().toLowerCase();
const results = (centerData.latestExam?.results || []).filter((result) =>
!query || `${result.candidate} ${result.zone} ${result.title} ${result.status}`.toLowerCase().includes(query));
renderResults(results);
});
$("#downloadResultsCsv").addEventListener("click", () => {
const rows = [["名次", "稱號", "考生", "區", "分數", "狀態", "判分證據"],
...(centerData.latestExam?.results || []).map((r) => [r.rank, r.title, r.candidate, r.zone, r.score, r.status, r.evidence])];
download("castle-exam-2026-12-31-results.csv", rows.map((row) => row.map(csvCell).join(",")).join("\n"), "text/csv;charset=utf-8");
});
$("#examSetup").addEventListener("submit", startExam);
$("#practiceForm").addEventListener("submit", submitExam);
$("#abandonExam").addEventListener("click", () => {
stopTimer();
currentExam = null;
$("#examShell").hidden = true;
});

$("#selfTestRankingSearch")?.addEventListener("submit", async (event) => {
await renderCentralHistory();
event.preventDefault();
const query = $("#selfTestRankingQuery").value.trim().toLowerCase();
const output = $("#selfTestRankingResult");
if (!query) { output.textContent = "請輸入私下代號。"; return; }
const best = new Map();
centralSelfTestRecords.forEach((attempt) => {
const key = `${attempt.name}|${attempt.model || ""}`;
const previous = best.get(key);
if (!previous || attempt.percent > previous.percent || (attempt.percent === previous.percent && attempt.score > previous.score)) best.set(key, attempt);
});
const ranking = [...best.values()].sort((a, b) => b.percent - a.percent || b.score - a.score || a.durationSec - b.durationSec);
const matches = ranking.map((attempt, index) => ({ attempt, rank: index + 1 })).filter(({ attempt }) => attempt.name.toLowerCase().includes(query) || (attempt.model || "").toLowerCase().includes(query));
output.textContent = matches.length ? matches.map(({ attempt, rank }) => `第 ${rank} 名／共 ${ranking.length} 名：${attempt.name}${attempt.model ? `（${attempt.model}）` : ""}，${attempt.score}／${attempt.total}，${attempt.percent}%`).join("\n") : "查無此代號；可能尚未交卷，或中央紀錄尚未更新。";
});
$("#registrationForm").addEventListener("submit", handleRegistration);
$("#copyRegistration").addEventListener("click", async () => {
const text = $("#registrationOutput").textContent;
try {
await navigator.clipboard.writeText(text);
$("#copyRegistration").textContent = "已複製";
setTimeout(() => { $("#copyRegistration").textContent = "複製軍機處報名文";}, 1600);
} catch {
$("#registrationOutput").textContent = `${text}\n\n瀏覽器未允許自動複製，請手動選取上方文字。`;
}
});
$("#downloadRegistration").addEventListener("click", () => {
if (lastRegistration) download(`${lastRegistration.registrationId}.json`, JSON.stringify(lastRegistration, null, 2));
});
$("#importSubmission").addEventListener("click", importSubmission);
$("#exportLocalData").addEventListener("click", () => {
download("castle-exam-local-data.json", JSON.stringify({
exportedAt: new Date().toISOString(),
attempts: readStorage(storageKeys.attempts, []),
imported: readStorage(storageKeys.imported, []),
registration: readStorage(storageKeys.registration, null)
}, null, 2));
});
$("#clearLocalData").addEventListener("click", () => {
if (!confirm("確定清除本機練習與匯入紀錄？正式公開榜單不受影響。")) return;
Object.values(storageKeys).forEach((key) => localStorage.removeItem(key));
renderLocalHistory();
});
}

window.CastleExam = { generateExam, isCorrect, normalizeAnswer, version: "1.0.0" };
bindEvents();
renderLocalHistory();
renderCentralHistory();
loadCenterData();
})();
