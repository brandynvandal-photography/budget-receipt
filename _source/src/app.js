/* app UI (precompiled from JSX) */
const { useState, useEffect, useMemo, useCallback, useRef, Component } = React;
const C = window.BudgetCore;
const SEED = window.BudgetSeed;
const STORE = window.BudgetStorage;
const SCHEMA_VERSION = 12;
const MIGRATIONS = [
  function v1_to_v2(data) {
    if (!data.sinkingFunds) data.sinkingFunds = JSON.parse(JSON.stringify(SEED.sinkingFunds));
    data.schemaVersion = 2;
  },
  function v2_to_v3(data) {
    if (!data.merchantMap) data.merchantMap = {};
    data.schemaVersion = 3;
  },
  function v3_to_v4(data) {
    if (!data.deleted) data.deleted = { txns: [], income: [] };
    data.schemaVersion = 4;
  },
  function v4_to_v5(data) {
    if (!data.categories.some((c) => c.id === "bills")) {
      data.categories.push({ id: "bills", name: "Bills", class: "NEED", carryover: "STRICT", icon: "\u{1F4C4}" });
    }
    data.schemaVersion = 5;
  },
  function v5_to_v6(data) {
    if (data.deleted) {
      const keepAlive = ["recinc-" + CURRENT_MONTH, "recsave-" + CURRENT_MONTH];
      if (Array.isArray(data.deleted.income))
        data.deleted.income = data.deleted.income.filter((id) => !keepAlive.includes(id));
      if (Array.isArray(data.deleted.txns))
        data.deleted.txns = data.deleted.txns.filter((id) => !keepAlive.includes(id));
    }
    data.schemaVersion = 6;
  },
  function v6_to_v7(data) {
    if (data.deleted) {
      const pre = ["recinc-" + CURRENT_MONTH, "recsave-" + CURRENT_MONTH];
      const drop = (id) => pre.some((k) => id === k || id.startsWith(k + "@"));
      if (Array.isArray(data.deleted.income))
        data.deleted.income = data.deleted.income.filter((id) => !drop(id));
      if (Array.isArray(data.deleted.txns))
        data.deleted.txns = data.deleted.txns.filter((id) => !drop(id));
    }
    data.schemaVersion = 7;
  },
  function v7_to_v8(data) {
    // both truths coexist: manually entered data and sync data are BOTH
    // kept — neither wipes the other (this supersedes the earlier bank-truth
    // wipe, which is intentionally gone).
    data.schemaVersion = 8;
  },
  function v8_to_v9(data) {
    // Spending now comes from the bank (accurate). Drop manually entered
    // spending, all bills (recbill + the bills list), and the bills setting.
    // Kept: sync-derived (sf-*), income, savings/set-asides, the savings plan.
    const saveIds = {};
    (data.categories || []).forEach((c) => { if (c.class === "SAVING") saveIds[c.id] = 1; });
    const del = data.deleted = data.deleted || { txns: [], income: [] };
    data.txns = (data.txns || []).filter((t) => {
      const id = String(t && t.id || "");
      const isBill = id.startsWith("recbill");
      const manualSpend = id && !id.startsWith("sf-") && !id.startsWith("rec") && !t.isTransfer && !saveIds[t.categoryId];
      if (isBill || manualSpend) { del.txns.push(id); return false; }
      return true;
    });
    del.txns = del.txns.slice(-1e3);
    delete data.bills;
    // "Bills" is now just a label you can tag a spend with — neutral class
    // so it never feeds NEED-burn, runway, or allocation (no number moves).
    const bc = (data.categories || []).find((c) => c.id === "bills");
    if (bc) bc.class = "BILL";
    else if (data.categories) data.categories.push({ id: "bills", name: "Bills", class: "BILL", carryover: "STRICT", icon: "\u{1F4C4}" });
    data.schemaVersion = 9;
  },
  function v9_to_v10(data) {
    // "General" catch-all label for miscellaneous spending. Discretionary
    // (WANT class), so it never feeds NEED-burn / runway — tagging just
    // organizes it in Trends. Numbers are unaffected.
    if (data.categories && !data.categories.some((c) => c.id === "gen")) {
      data.categories.push({ id: "gen", name: "General", class: "WANT", carryover: "STRICT", icon: "\u{1F6CD}️" });
    }
    data.schemaVersion = 10;
  },
  function v10_to_v11(data) {
    // Unknown-category spending is now labeled General (still editable).
    (data.txns || []).forEach((t) => {
      if (!t.isTransfer && (t.categoryId == null || t.categoryId === "")) t.categoryId = "gen";
    });
    data.schemaVersion = 11;
  },
  function v11_to_v12(data) {
    // Re-sweep so any spend still without a category (e.g. bank rows imported
    // after the v11 upgrade) becomes General instead of reading as an
    // uncategorized "rent" row. Still fully editable.
    (data.txns || []).forEach((t) => {
      if (!t.isTransfer && (t.categoryId == null || t.categoryId === "")) t.categoryId = "gen";
    });
    data.schemaVersion = 12;
  }
];
const SYNC_KEY = "budget:sync:v1";
function loadSyncCfg() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_KEY)) || null;
  } catch (e) {
    return null;
  }
}
function saveSyncCfg(cfg) {
  try {
    localStorage.setItem(SYNC_KEY, JSON.stringify(cfg));
  } catch (e) {
  }
}
function applyMigrations(data) {
  let v = data.schemaVersion || 1;
  while (v < SCHEMA_VERSION && MIGRATIONS[v - 1]) {
    MIGRATIONS[v - 1](data);
    v = data.schemaVersion;
  }
  data.schemaVersion = SCHEMA_VERSION;
  return data;
}
function validShape(d) {
  return d && Array.isArray(d.txns) && Array.isArray(d.income) && Array.isArray(d.categories) && d.settings && typeof d.settings === "object";
}
function freshData() {
  const s = SEED;
  return applyMigrations({
    categories: JSON.parse(JSON.stringify(s.categories)),
    txns: JSON.parse(JSON.stringify(s.txns)),
    income: JSON.parse(JSON.stringify(s.income)),
    settings: JSON.parse(JSON.stringify(s.settings)),
    sinkingFunds: JSON.parse(JSON.stringify(s.sinkingFunds)),
    overrides: {},
    merchantMap: {},
    deleted: { txns: [], income: [] },
    schemaVersion: s.schemaVersion
  });
}
function todayISO() {
  const d = /* @__PURE__ */ new Date();
  const p = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}
const TODAY = todayISO();
// iOS keeps PWAs resident for days; TODAY is baked into every date-derived
// number (days-to-payday, projections, auto-ledger gates). When the app comes
// back to the foreground on a NEW calendar day, reload — instant for a local
// app, and every figure is honest again.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && todayISO() !== TODAY) location.reload();
});
const BUILD_ID = "2026-07-23.45";
const CURRENT_MONTH = TODAY.slice(0, 7);

/* ---- i18n: follows the device language by default; the core experience is
   translated into the most-spoken US languages, English as fallback. Deep
   help/settings text stays English for now (extendable key by key). ---- */
const LANG_NAMES = { en: "English", es: "Español", zh: "中文", vi: "Tiếng Việt", tl: "Tagalog", ko: "한국어" };
const RTL_LANGS = {};
const STRINGS = {
  en: {
    nav_home: "Home", nav_activity: "Activity", nav_trends: "Trends", nav_settings: "Settings",
    ask_stash: "Stash", ask_or: "or", ask_spend: "spend", ask_ghost: "What's in your stash?",
    v_stash: "Stash it.", v_spend: "Spend it.", v_yourcall: "Your call.", v_safetynet: "Use your safety net.", v_pinch: "It'll pinch.", v_need: "Only if you need it.", r_after: "After this", r_perday: "Per day", r_fine: "Fine up to",
    lock_title: "Enter your PIN", lock_sub: "In My Stash is locked to keep your money private.",
    lock_unlock_sub: "Enter your PIN to unlock In My Stash.", lock_forgot: "Forgot PIN?",
    lock_erase_q: "Erase all data and start fresh? This can't be undone.", lock_erase: "Erase everything",
    btn_add: "Add", btn_cancel: "Cancel", btn_notnow: "Not now", btn_save: "Save", btn_continue: "Continue", btn_back: "Back",
    ob_welcome_h: "Welcome to In My Stash",
    ob_welcome_p: "In My Stash answers one question — stash it, or spend it? — from what's really in your bank, not a guess.",
    ob_getstarted: "Get started", ob_privacy_eyebrow: "Your privacy", ob_privacy_h: "Your money stays yours",
    ob_priv1: "Your data lives on your device — not on our servers.",
    ob_priv2: "Backups are end-to-end encrypted. We can't read them.",
    ob_priv3: "Nothing is sold or shared. Export or erase it all, anytime.",
    ob_priv4: "In My Stash is a decision tool — not licensed financial advice.",
    ob_read_privacy: "Read our full privacy policy →",
    ob_iunderstand: "I understand", ob_basics_h: "Your money basics",
    ob_ready_h: "You're all set", ob_start: "Start using In My Stash",
    ob_bank_eyebrow: "Optional", ob_bank_h: "Connect a bank",
    ob_bank_p: "So your spending and deposits track themselves automatically, from what's really in your accounts.",
    ob_bank_r1: "Read-only. In My Stash can see balances and transactions — it can never move your money.",
    ob_bank_r2: "Your data stays encrypted on your device. We only hold a read-only key, never your login.",
    ob_bank_cta: "Connect a bank", ob_bank_add: "Connect another", ob_bank_skip: "Skip for now",
    ob_bank_pick_h: "Choose your bank", ob_bank_working: "Connecting…",
    ob_bank_connected: "Connected", ob_bank_secure: "Read-only · stays encrypted on your device",
    bank_disconnect: "Disconnect",
    set_banks: "Connected banks", set_banks_none: "No banks connected",
    set_language: "Language", set_language_system: "System default"
  },
  es: {
    nav_home: "Inicio", nav_activity: "Actividad", nav_trends: "Tendencias", nav_settings: "Ajustes",
    ask_stash: "Guardar", ask_or: "o", ask_spend: "gastar", ask_ghost: "¿Qué hay en tu alcancía?",
    v_stash: "Guárdalo.", v_spend: "Gástalo.", v_yourcall: "Tú decides.", v_safetynet: "Usa tu colchón.", v_pinch: "Va a apretar.", v_need: "Solo si lo necesitas.", r_after: "Después", r_perday: "Por día", r_fine: "Seguro hasta",
    lock_title: "Ingresa tu PIN", lock_sub: "In My Stash está bloqueado para proteger tu dinero.",
    lock_unlock_sub: "Ingresa tu PIN para desbloquear In My Stash.", lock_forgot: "¿Olvidaste tu PIN?",
    lock_erase_q: "¿Borrar todos los datos y empezar de nuevo? No se puede deshacer.", lock_erase: "Borrar todo",
    btn_add: "Añadir", btn_cancel: "Cancelar", btn_notnow: "Ahora no", btn_save: "Guardar", btn_continue: "Continuar", btn_back: "Atrás",
    ob_welcome_h: "Bienvenido a In My Stash",
    ob_welcome_p: "In My Stash responde una sola pregunta —¿guardar o gastar?— con lo que de verdad hay en tu banco, sin adivinar.",
    ob_getstarted: "Empezar", ob_privacy_eyebrow: "Tu privacidad", ob_privacy_h: "Tu dinero es solo tuyo",
    ob_priv1: "Tus datos viven en tu dispositivo, no en nuestros servidores.",
    ob_priv2: "Las copias están cifradas de extremo a extremo. No podemos leerlas.",
    ob_priv3: "Nada se vende ni se comparte. Exporta o borra todo cuando quieras.",
    ob_priv4: "In My Stash es una herramienta de decisión, no asesoría financiera.",
    ob_iunderstand: "Entiendo", ob_basics_h: "Lo básico de tu dinero",
    ob_ready_h: "¡Todo listo!", ob_start: "Empezar a usar In My Stash",
    set_language: "Idioma", set_language_system: "Predeterminado del sistema"
  },
  zh: {
    nav_home: "首页", nav_activity: "记录", nav_trends: "趋势", nav_settings: "设置",
    ask_stash: "存起来", ask_or: "还是", ask_spend: "花掉", ask_ghost: "你的存钱罐里有多少？",
    v_stash: "先存着。", v_spend: "花吧。", v_yourcall: "你来定。", v_safetynet: "动用应急金。",
    lock_title: "输入 PIN 码", lock_sub: "In My Stash 已锁定，保护你的隐私。",
    lock_unlock_sub: "输入 PIN 码解锁 In My Stash。", lock_forgot: "忘记 PIN 码？",
    lock_erase_q: "清除所有数据并重新开始？此操作无法撤销。", lock_erase: "清除全部",
    btn_add: "添加", btn_cancel: "取消", btn_notnow: "暂不", btn_save: "保存", btn_continue: "继续", btn_back: "返回",
    ob_welcome_h: "欢迎使用 In My Stash",
    ob_welcome_p: "In My Stash 只回答一个问题——存起来还是花掉？——依据你银行里真实的余额，而不是猜测。",
    ob_getstarted: "开始", ob_privacy_eyebrow: "你的隐私", ob_privacy_h: "你的钱只属于你",
    ob_priv1: "你的数据存在你的设备上，不在我们的服务器。",
    ob_priv2: "备份采用端到端加密，我们无法读取。",
    ob_priv3: "绝不出售或分享。随时可导出或全部清除。",
    ob_priv4: "In My Stash 是决策工具，并非持牌理财建议。",
    ob_iunderstand: "我明白了", ob_basics_h: "你的资金基本设置",
    ob_ready_h: "都设置好了", ob_start: "开始使用 In My Stash",
    set_language: "语言", set_language_system: "跟随系统"
  },
  vi: {
    nav_home: "Trang chủ", nav_activity: "Hoạt động", nav_trends: "Xu hướng", nav_settings: "Cài đặt",
    ask_stash: "Để dành", ask_or: "hay", ask_spend: "tiêu", ask_ghost: "Bạn để dành được bao nhiêu?",
    v_stash: "Để dành đi.", v_spend: "Cứ tiêu.", v_yourcall: "Tùy bạn.", v_safetynet: "Dùng quỹ dự phòng.",
    lock_title: "Nhập mã PIN", lock_sub: "In My Stash đã khóa để bảo mật tiền của bạn.",
    lock_unlock_sub: "Nhập mã PIN để mở khóa In My Stash.", lock_forgot: "Quên mã PIN?",
    lock_erase_q: "Xóa toàn bộ dữ liệu và bắt đầu lại? Không thể hoàn tác.", lock_erase: "Xóa tất cả",
    btn_add: "Thêm", btn_cancel: "Hủy", btn_notnow: "Để sau", btn_save: "Lưu", btn_continue: "Tiếp tục", btn_back: "Quay lại",
    ob_welcome_h: "Chào mừng đến In My Stash",
    ob_welcome_p: "In My Stash trả lời một câu hỏi — để dành hay tiêu? — dựa trên số dư thật trong ngân hàng, không phải phỏng đoán.",
    ob_getstarted: "Bắt đầu", ob_privacy_eyebrow: "Quyền riêng tư", ob_privacy_h: "Tiền của bạn là của bạn",
    ob_priv1: "Dữ liệu nằm trên thiết bị của bạn, không phải máy chủ của chúng tôi.",
    ob_priv2: "Bản sao lưu được mã hóa đầu-cuối. Chúng tôi không đọc được.",
    ob_priv3: "Không bán hay chia sẻ. Xuất hoặc xóa hết bất cứ lúc nào.",
    ob_priv4: "In My Stash là công cụ hỗ trợ quyết định, không phải tư vấn tài chính.",
    ob_iunderstand: "Tôi hiểu", ob_basics_h: "Cơ bản về tiền của bạn",
    ob_ready_h: "Xong rồi!", ob_start: "Bắt đầu dùng In My Stash",
    set_language: "Ngôn ngữ", set_language_system: "Theo hệ thống"
  },
  tl: {
    nav_home: "Home", nav_activity: "Aktibidad", nav_trends: "Trends", nav_settings: "Mga Setting",
    ask_stash: "Itago", ask_or: "o", ask_spend: "gastusin", ask_ghost: "Magkano ang naitago mo?",
    v_stash: "Itago mo.", v_spend: "Gastusin mo.", v_yourcall: "Ikaw ang bahala.", v_safetynet: "Gamitin ang ipon mo.",
    lock_title: "Ilagay ang PIN", lock_sub: "Naka-lock ang In My Stash para pribado ang pera mo.",
    lock_unlock_sub: "Ilagay ang PIN para i-unlock ang In My Stash.", lock_forgot: "Nakalimutan ang PIN?",
    lock_erase_q: "Burahin lahat ng data at magsimula ulit? Hindi ito maibabalik.", lock_erase: "Burahin lahat",
    btn_add: "Idagdag", btn_cancel: "Kanselahin", btn_notnow: "Sa ibang pagkakataon", btn_save: "I-save", btn_continue: "Magpatuloy", btn_back: "Bumalik",
    ob_welcome_h: "Maligayang pagdating sa In My Stash",
    ob_welcome_p: "Sinasagot ng In My Stash ang isang tanong — itago o gastusin? — base sa totoong laman ng bangko mo, hindi hula.",
    ob_getstarted: "Magsimula", ob_privacy_eyebrow: "Iyong privacy", ob_privacy_h: "Sa iyo lang ang pera mo",
    ob_priv1: "Nasa device mo ang data, hindi sa aming server.",
    ob_priv2: "Naka-end-to-end encrypt ang backup. Hindi namin ito mababasa.",
    ob_priv3: "Walang ibinebenta o ibinabahagi. Puwedeng i-export o burahin anumang oras.",
    ob_priv4: "Ang In My Stash ay tool sa pagdedesisyon, hindi lisensyadong payo sa pera.",
    ob_iunderstand: "Naiintindihan ko", ob_basics_h: "Mga basics ng pera mo",
    ob_ready_h: "Handa ka na!", ob_start: "Simulan ang In My Stash",
    set_language: "Wika", set_language_system: "Depende sa system"
  },
  ko: {
    nav_home: "홈", nav_activity: "활동", nav_trends: "추세", nav_settings: "설정",
    ask_stash: "저축", ask_or: "아니면", ask_spend: "지출", ask_ghost: "얼마나 모았나요?",
    v_stash: "저축하세요.", v_spend: "지출하세요.", v_yourcall: "선택은 당신 몫.", v_safetynet: "비상금을 쓰세요.",
    lock_title: "PIN 입력", lock_sub: "돈을 안전하게 지키려고 In My Stash를 잠갔어요.",
    lock_unlock_sub: "PIN을 입력해 In My Stash 잠금을 해제하세요.", lock_forgot: "PIN을 잊으셨나요?",
    lock_erase_q: "모든 데이터를 지우고 새로 시작할까요? 되돌릴 수 없어요.", lock_erase: "전체 삭제",
    btn_add: "추가", btn_cancel: "취소", btn_notnow: "나중에", btn_save: "저장", btn_continue: "계속", btn_back: "뒤로",
    ob_welcome_h: "In My Stash에 오신 걸 환영해요",
    ob_welcome_p: "In My Stash는 한 가지 질문에 답해요 — 저축할까, 쓸까? — 추측이 아니라 실제 잔액을 기준으로요.",
    ob_getstarted: "시작하기", ob_privacy_eyebrow: "개인정보", ob_privacy_h: "당신의 돈은 당신 것",
    ob_priv1: "데이터는 우리 서버가 아니라 당신 기기에 있어요.",
    ob_priv2: "백업은 종단 간 암호화돼요. 우리도 못 읽어요.",
    ob_priv3: "판매하거나 공유하지 않아요. 언제든 내보내거나 전부 지울 수 있어요.",
    ob_priv4: "In My Stash는 결정 도구예요 — 공인 금융 자문이 아니에요.",
    ob_iunderstand: "이해했어요", ob_basics_h: "내 돈 기본 설정",
    ob_ready_h: "준비 완료!", ob_start: "In My Stash 시작하기",
    set_language: "언어", set_language_system: "시스템 기본값"
  }
};
function detectLang(pref) {
  if (pref && pref !== "system" && STRINGS[pref]) return pref;
  var list = (typeof navigator !== "undefined" && (navigator.languages || [navigator.language])) || ["en"];
  for (var i = 0; i < list.length; i++) {
    var base = String(list[i] || "").toLowerCase().split("-")[0];
    if (base === "fil") base = "tl";
    if (STRINGS[base]) return base;
  }
  return "en";
}
var CURRENT_LANG = "en";
function tr(key) {
  var d = STRINGS[CURRENT_LANG];
  return (d && d[key]) || STRINGS.en[key] || key;
}
const money = (cents) => C.fmt(cents);
function fmt0(cents) {
  const n = Math.round(Math.abs(cents) / 100).toLocaleString("en-US");
  return (cents < 0 ? "\u2212\u2060$" : "$") + n;
}
function MoneySplit({ cents, className }) {
  const str = money(cents);
  const dot = str.lastIndexOf(".");
  return /* @__PURE__ */ React.createElement("span", { className }, str.slice(0, dot), /* @__PURE__ */ React.createElement("span", { className: "cents" }, str.slice(dot)));
}
// Count-up / tween for money values. Animates 0 -> value once on first paint
// of the session, then previous -> next whenever the value changes (e.g. after
// logging a transaction). Snaps instantly under prefers-reduced-motion.
let INTRO_DONE = false;
function prefersReduced() {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) {
    return false;
  }
}
function useCountUp(target) {
  const reduced = prefersReduced();
  const start = (reduced || INTRO_DONE) ? target : 0;
  const [val, setVal] = useState(start);
  const shown = useRef(start);
  const raf = useRef(0);
  useEffect(() => {
    INTRO_DONE = true;
  }, []);
  useEffect(() => {
    if (reduced) {
      shown.current = target;
      setVal(target);
      return;
    }
    // always animate FROM whatever is currently displayed — if the total
    // updates mid-flight (anchors settling at boot) the count continues
    // smoothly to the new total instead of restarting or overshooting
    const from = shown.current, to = target;
    if (from === to) {
      setVal(to);
      return;
    }
    const dur = 600, t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      const v = Math.round(from + (to - from) * e);
      shown.current = v;
      setVal(v);
      if (p < 1) raf.current = requestAnimationFrame(step);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(step);
    // rAF is suspended in hidden/backgrounded tabs (and iOS Low Power) —
    // guarantee the number lands on the true value regardless
    const snap = setTimeout(() => {
      cancelAnimationFrame(raf.current);
      shown.current = to;
      setVal(to);
    }, dur + 100);
    return () => { cancelAnimationFrame(raf.current); clearTimeout(snap); };
  }, [target, reduced]);
  return val;
}
// tiny haptic helper — Android only (iOS Safari has no vibrate); pure bonus
function buzz(pattern) {
  if (navigator.vibrate) try { navigator.vibrate(pattern); } catch (e) {}
}
// brief scale pulse when a value CHANGES (not on mount) — closes the loop
// after logging: the tile visibly registers the new number.
function usePulse(target) {
  const [pulse, setPulse] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (prefersReduced()) return;
    setPulse(true);
    const t = setTimeout(() => setPulse(false), 650);
    return () => clearTimeout(t);
  }, [target]);
  return pulse ? " val-pulse" : "";
}
function AnimatedFmt0({ cents, className, plus }) {
  const v = useCountUp(cents);
  const p = usePulse(cents);
  return /* @__PURE__ */ React.createElement("div", { className: (className || "") + p }, plus && v >= 0 ? "+" : "", fmt0(v));
}
function AnimatedMoneySplit({ cents, className }) {
  const v = useCountUp(cents);
  const p = usePulse(cents);
  return /* @__PURE__ */ React.createElement(MoneySplit, { cents: v, className: (className || "") + p });
}
// Swipe-left-to-delete list row (native mobile idiom). Horizontal drags
// track the finger 1:1; vertical swipes stay with the page scroll. Release
// past halfway snaps open a Delete button; tapping elsewhere closes it.
// Desktop keeps the DeleteX button — this is touch-only enhancement.
const SWIPE_OPEN = 84;
function SwipeRow({ className, onDelete, children }) {
  const [dx, setDx] = useState(0);
  const [open, setOpen] = useState(false);
  const drag = useRef(null);
  const swallow = useRef(false);
  const begin = (e) => {
    const t = e.touches[0];
    drag.current = { x: t.clientX, y: t.clientY, base: open ? -SWIPE_OPEN : 0, cur: open ? -SWIPE_OPEN : 0, active: false };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const t = e.touches[0];
    const mx = t.clientX - d.x, my = t.clientY - d.y;
    if (!d.active) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { drag.current = null; return; }
      if (Math.abs(mx) < 10) return;
      d.active = true;
    }
    d.cur = Math.min(0, Math.max(-SWIPE_OPEN - 28, d.base + mx));
    setDx(d.cur);
  };
  const finish = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.active) return;
    swallow.current = true;
    setTimeout(() => { swallow.current = false; }, 300);
    const willOpen = d.cur < -SWIPE_OPEN / 2;
    if (willOpen && !open) buzz(8);
    setOpen(willOpen);
    setDx(willOpen ? -SWIPE_OPEN : 0);
  };
  const clickCapture = (e) => {
    if (e.target.closest && e.target.closest(".swipe-under")) return;
    if (swallow.current) { swallow.current = false; e.preventDefault(); e.stopPropagation(); return; }
    if (open) { setOpen(false); setDx(0); e.preventDefault(); e.stopPropagation(); }
  };
  const dragging = drag.current && drag.current.active;
  return /* @__PURE__ */ React.createElement("div", {
    className: "swipe-wrap",
    onTouchStart: begin, onTouchMove: move, onTouchEnd: finish, onTouchCancel: finish,
    onClickCapture: clickCapture
  }, dx < 0 ? /* @__PURE__ */ React.createElement("div", { className: "swipe-under", style: { width: -dx + "px" } }, /* @__PURE__ */ React.createElement("button", { type: "button", onClick: (e) => { e.stopPropagation(); buzz(12); onDelete(); } }, "Delete")) : null, /* @__PURE__ */ React.createElement("div", {
    className,
    style: { transform: "translateX(" + dx + "px)", transition: dragging ? "none" : "transform .22s cubic-bezier(.22,.61,.36,1)" }
  }, children));
}
// Bottom sheet with a live grab handle: drag the grabber down to dismiss.
// Fulfils the affordance the drawn grabber already promises.
function DragSheetShell({ close, children }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const start = (e) => { drag.current = { y: e.touches[0].clientY, dy: 0 }; };
  const move = (e) => {
    const d = drag.current;
    if (!d || !ref.current) return;
    d.dy = Math.max(0, e.touches[0].clientY - d.y);
    ref.current.style.transition = "none";
    ref.current.style.transform = "translateY(" + d.dy + "px)";
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !ref.current) return;
    const el = ref.current;
    el.style.transition = "transform .22s ease";
    if (d.dy > 90) {
      el.style.transform = "translateY(110%)";
      buzz(8);
      setTimeout(close, 180);
    } else {
      el.style.transform = "";
    }
  };
  // Capture the element that opened the sheet at first render — before focus is
  // moved into the dialog — so we can hand focus back on close.
  const opener = useRef(null);
  if (opener.current === null && typeof document !== "undefined") opener.current = document.activeElement;
  // a11y: present the sheet as a modal dialog — label it from its heading, move
  // focus into it on open, trap Tab inside, close on Escape, and restore focus
  // to whatever opened it on close. Covers every sheet (Add + bank Inbox).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const h = el.querySelector("h3");
    if (h) { if (!h.id) h.id = "sheet-title-" + Math.random().toString(36).slice(2, 8); el.setAttribute("aria-labelledby", h.id); }
    const focusables = () => Array.prototype.slice.call(el.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')).filter((n) => n.offsetParent !== null || n.getClientRects().length);
    try { el.focus(); } catch (e) {}
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab") return;
      const f = focusables();
      if (!f.length) { e.preventDefault(); el.focus(); return; }
      const a = f[0], b = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); b.focus(); }
      else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Hand focus back to whatever opened the sheet. This cleanup runs in the
      // passive phase — after React has removed the sheet's DOM (which drops
      // focus to <body>) — so a synchronous focus() lands correctly and, unlike
      // requestAnimationFrame, still fires if the tab isn't foregrounded.
      const t = opener.current;
      if (t && t.focus && t.isConnected) { try { t.focus(); } catch (e) {} }
    };
  }, []);
  return /* @__PURE__ */ React.createElement("div", { className: "sheet", ref, role: "dialog", "aria-modal": "true", tabIndex: -1 }, /* @__PURE__ */ React.createElement("div", { className: "grab-zone", onTouchStart: start, onTouchMove: move, onTouchEnd: end, onTouchCancel: end }, /* @__PURE__ */ React.createElement("div", { className: "grabber" })), children);
}
// FAB: tap = add (contextual default, unchanged). Long-press = speed-dial
// fan with Spend / Income / Stash shortcuts. Tap adds no friction to the
// most common action; the fan is a power shortcut.
function Fab({ openSheet }) {
  // Only manual entry left is cash income — everything else (card spending,
  // savings) syncs from the bank. So the + is a single-tap "add cash" button.
  return /* @__PURE__ */ React.createElement("button", {
    className: "addbtn",
    type: "button",
    "aria-label": "Add cash",
    onClick: () => { buzz(6); openSheet("income"); }
  }, "+");
}
// Review sheet for bank rows pulled by the SimpleFIN Action. Modeled on the
// receipt-scanner review: check/uncheck, fix kind, confirm. Unchecked rows
// are remembered as dismissed so the inbox never re-offers them.
function InboxSheet({ rows, unmapped, categories, merchantMap, importInbox, close }) {
  const R = window.BudgetReceipt;
  const [items, setItems] = useState(() => rows.map((r) => ({
    ...r,
    kind: r.kind === "spend" && /transfer|xfer|fidelity|vanguard|to savings/i.test(r.label || "") ? "transfer" : r.kind,
    include: true,
    categoryId: r.kind !== "income" && R ? R.guessCategory(r.label, categories, merchantMap) || "" : ""
  })));
  const [roles, setRoles] = useState(() => {
    const o = {};
    (unmapped || []).forEach((b) => {
      o[b.account] = /fidelity|saving|invest|401|ira|broker|vanguard/i.test(b.account || "") ? "save" : "bank";
    });
    return o;
  });
  const included = items.filter((i) => i.include).length;
  const save = () => {
    importInbox(items.filter((i) => i.include), items.filter((i) => !i.include).map((i) => i.id), roles);
    buzz([8, 30, 8]);
    close();
  };
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "sheet-bg", onClick: close }), /* @__PURE__ */ React.createElement(DragSheetShell, { close }, /* @__PURE__ */ React.createElement("h3", null, rows.length ? "From your bank — " + rows.length + " new" : "New bank connection"), (unmapped || []).length > 0 && /* @__PURE__ */ React.createElement("div", { style: { marginBottom: 10 } }, /* @__PURE__ */ React.createElement("div", { className: "hint", style: { margin: "0 0 6px" } }, "Where should each account count?"), unmapped.map((b) => {
    const bc = C.parseDollars(String(b.balance));
    return /* @__PURE__ */ React.createElement("div", { key: b.account, className: "scanrow" }, /* @__PURE__ */ React.createElement("div", { className: "s-main" }, /* @__PURE__ */ React.createElement("div", { className: "s-label" }, b.account), /* @__PURE__ */ React.createElement("div", { style: { color: "var(--muted)", fontSize: 12 } }, bc != null ? money(bc) : "")), /* @__PURE__ */ React.createElement("select", {
      className: "catpick",
      value: roles[b.account],
      onChange: (e) => setRoles({ ...roles, [b.account]: e.target.value })
    }, /* @__PURE__ */ React.createElement("option", { value: "bank" }, "In the bank"), /* @__PURE__ */ React.createElement("option", { value: "save" }, "Savings"), /* @__PURE__ */ React.createElement("option", { value: "credit" }, "Credit card"), /* @__PURE__ */ React.createElement("option", { value: "ignore" }, "Ignore")));
  })), items.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "scanlist" }, items.map((r, i) => /* @__PURE__ */ React.createElement("div", { key: r.id, className: "scanrow" }, /* @__PURE__ */ React.createElement("input", {
    type: "checkbox",
    checked: r.include,
    onChange: () => setItems(items.map((x, j) => j === i ? { ...x, include: !x.include } : x))
  }), /* @__PURE__ */ React.createElement("div", { className: "s-main" }, /* @__PURE__ */ React.createElement("div", { className: "s-label" }, r.label), /* @__PURE__ */ React.createElement("div", { className: "s-controls" }, /* @__PURE__ */ React.createElement("span", { style: { alignSelf: "center", color: "var(--muted)", fontSize: 12 } }, monthShort(C.monthOf(r.date)), " ", +r.date.slice(8, 10)), /* @__PURE__ */ React.createElement("select", {
    className: "catpick kindpick",
    value: r.kind,
    onChange: (e) => setItems(items.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))
  }, /* @__PURE__ */ React.createElement("option", { value: "spend" }, "spending"), /* @__PURE__ */ React.createElement("option", { value: "income" }, "income"), /* @__PURE__ */ React.createElement("option", { value: "refund" }, "refund"), /* @__PURE__ */ React.createElement("option", { value: "transfer" }, "transfer")))), /* @__PURE__ */ React.createElement("span", { className: "s-amt" + (r.kind === "income" ? " pos-amt" : r.kind === "refund" ? " ref-amt" : "") }, r.kind === "income" ? "+" : r.kind === "refund" ? "−" : "", money(r.cents))))), /* @__PURE__ */ React.createElement("div", { className: "f-grid", style: { marginTop: 10 } }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: close }, "Later"), /* @__PURE__ */ React.createElement("button", { className: "save", style: { gridColumn: "auto" }, onClick: save }, included ? "Add " + included : "Skip all")), /* @__PURE__ */ React.createElement("div", { className: "hint" }, "Unchecked rows won't be offered again. Savings-mapped accounts count by balance, not transactions; transfers never count as spending.")));
}
// Verdict theater — a bill tucking into the pocket (Stash it.) and a card
// swiping through a reader (Spend it.). Pure SVG + CSS keyframes; the bill
// is drawn before the pocket front so it visibly slides INSIDE.
function StashAnim() {
  return /* @__PURE__ */ React.createElement("div", { className: "stage-wrap stash", "aria-hidden": true }, /* @__PURE__ */ React.createElement("div", { className: "anim-bill" }, /* @__PURE__ */ React.createElement("svg", { width: 60, height: 52, viewBox: "0 0 40 36" }, /* @__PURE__ */ React.createElement("rect", { x: 13, y: 8, width: 14, height: 9, rx: 1.6, fill: "var(--accent)" }), /* @__PURE__ */ React.createElement("circle", { cx: 20, cy: 12.5, r: 2, fill: "none", stroke: "#0a1614", strokeWidth: 1.1, opacity: 0.55 }))), /* @__PURE__ */ React.createElement("svg", { className: "stage-front", width: 60, height: 52, viewBox: "0 0 40 36" }, /* @__PURE__ */ React.createElement("path", { d: "M9 15.5 H31 L29.4 27.5 C29 32.5 25 35.5 20 35.5 C15 35.5 11 32.5 10.6 27.5 Z", fill: "rgba(10,22,20,.55)", stroke: "var(--ink2)", strokeWidth: 1.6, strokeLinejoin: "round" }), /* @__PURE__ */ React.createElement("path", { d: "M12.2 18.5 H27.8 L26.6 26.8 C26.3 30.4 23.8 32.6 20 32.6 C16.2 32.6 13.7 30.4 13.4 26.8 Z", fill: "none", stroke: "var(--accent)", strokeWidth: 1.1, strokeDasharray: "2.6 2", strokeLinecap: "round" })));
}
function SwipeAnim() {
  return /* @__PURE__ */ React.createElement("div", { className: "stage-wrap", "aria-hidden": true }, /* @__PURE__ */ React.createElement("div", { className: "anim-card" }, /* @__PURE__ */ React.createElement("svg", { width: 84, height: 46, viewBox: "0 0 72 36" }, /* @__PURE__ */ React.createElement("rect", { x: 25, y: 4, width: 22, height: 14, rx: 2.5, fill: "var(--accent)" }), /* @__PURE__ */ React.createElement("rect", { x: 25, y: 7.5, width: 22, height: 3, fill: "#0a1614", opacity: 0.5 }))), /* @__PURE__ */ React.createElement("svg", { className: "stage-front", width: 84, height: 46, viewBox: "0 0 72 36" }, /* @__PURE__ */ React.createElement("rect", { x: 6, y: 20, width: 60, height: 10, rx: 3.5, fill: "rgba(10,22,20,.55)", stroke: "var(--ink2)", strokeWidth: 1.4 }), /* @__PURE__ */ React.createElement("rect", { x: 12, y: 19, width: 48, height: 2.4, rx: 1.2, fill: "#0a1614", opacity: 0.7 })));
}
// Stash pocket brand mark: jeans pocket, mint stitching, a bill peeking out
// title word flips between Stash (green) and Spend (white), ? stays static
function FlipWord(props) {
  var verdict = props && props.verdict;
  var stashCls = "wm-stash" + (verdict === "RED" ? " wm-win" : verdict === "GREEN" ? " wm-dim" : "");
  var spendCls = "wm-spend" + (verdict === "GREEN" ? " wm-win" : verdict === "RED" ? " wm-dim" : "");
  return /* @__PURE__ */ React.createElement("span", { className: "wordmark", "aria-label": tr("ask_stash") + " " + tr("ask_or") + " " + tr("ask_spend") + "?" }, /* @__PURE__ */ React.createElement("span", { className: stashCls }, tr("ask_stash")), /* @__PURE__ */ React.createElement("span", { className: "wm-or" }, tr("ask_or")), /* @__PURE__ */ React.createElement("span", { className: spendCls }, tr("ask_spend")), /* @__PURE__ */ React.createElement("span", { className: "wm-q" }, "?"));
}
// "your call" coin flip — AMBER verdict theater
function CoinAnim() {
  return /* @__PURE__ */ React.createElement("div", { className: "stage-wrap coin", "aria-hidden": true }, /* @__PURE__ */ React.createElement("div", { className: "anim-coin" }, /* @__PURE__ */ React.createElement("svg", { width: 48, height: 48, viewBox: "0 0 40 40" }, /* @__PURE__ */ React.createElement("circle", { cx: 20, cy: 20, r: 15.5, fill: "var(--warn)", stroke: "#7a5400", strokeWidth: 2 }), /* @__PURE__ */ React.createElement("text", { x: 20, y: 26, textAnchor: "middle", fontSize: 17, fontWeight: 800, fill: "#3a2f10" }, "$"))));
}
// tagline types itself on, then winks
function TypeOn({ text }) {
  return /* @__PURE__ */ React.createElement("span", null, [...text].map((ch, i) => /* @__PURE__ */ React.createElement("span", { key: i, className: "ty", style: { animationDelay: i * 45 + "ms" } }, ch)));
}
// Wordmark: "stash." resting above a jar-shaped cast shadow — a visual pun on
// squirreling money into a jar. The jar is a flat silhouette, skewed and
// theme-toned so it reads as a shadow the word throws, not a separate icon.
function LogoMark() {
  return /* @__PURE__ */ React.createElement("div", { className: "logo" }, /* @__PURE__ */ React.createElement("svg", { className: "logo-jar", viewBox: "0 0 40 54", "aria-hidden": true }, /* @__PURE__ */ React.createElement("rect", { className: "lj-lid", x: 8.5, y: 2, width: 23, height: 7.4, rx: 2.7 }), /* @__PURE__ */ React.createElement("path", { className: "lj-body", d: "M13 9.4 H27 V13.8 C31 14.8 34.6 17.4 34.6 22 V46.8 C34.6 50.6 32 52 28.4 52 H11.6 C8 52 5.4 50.6 5.4 46.8 V22 C5.4 17.4 9 14.8 13 13.8 Z" })), /* @__PURE__ */ React.createElement("span", { className: "logo-word" }, "inmy", /* @__PURE__ */ React.createElement("span", { className: "logo-accent" }, "stash")));
}
function PocketMark({ size }) {
  const w = size || 30;
  return /* @__PURE__ */ React.createElement("svg", { width: w, height: w, viewBox: "0 0 32 32", "aria-hidden": true }, /* @__PURE__ */ React.createElement("g", { transform: "rotate(-9 15 6)" }, /* @__PURE__ */ React.createElement("rect", { x: 8.5, y: 1, width: 14, height: 10, rx: 1.6, fill: "var(--accent)" }), /* @__PURE__ */ React.createElement("circle", { cx: 15.5, cy: 6, r: 2.1, fill: "none", stroke: "#0a1614", strokeWidth: 1.1, opacity: 0.55 })), /* @__PURE__ */ React.createElement("path", { d: "M5 9.5 H27 L25.4 21.5 C25 26.5 21 29.5 16 29.5 C11 29.5 7 26.5 6.6 21.5 Z", fill: "var(--page)", stroke: "var(--ink2)", strokeWidth: 1.6, strokeLinejoin: "round" }), /* @__PURE__ */ React.createElement("path", { d: "M8.2 12.5 H23.8 L22.6 20.8 C22.3 24.4 19.8 26.6 16 26.6 C12.2 26.6 9.7 24.4 9.4 20.8 Z", fill: "none", stroke: "var(--accent)", strokeWidth: 1.1, strokeDasharray: "2.6 2", strokeLinecap: "round" }));
}
// Savings jar: a mason jar whose liquid rises as you save and drains as you
// spend. level 0..1; the liquid animates between levels (reduced-motion snaps).
function Jar({ level, size, tint, tid }) {
  const w = size || 26;
  const lv = Math.max(0, Math.min(1, level || 0));
  const fill = tint || "var(--accent)";
  const clip = "jarclip-" + (tid || "j");
  return /* @__PURE__ */ React.createElement("svg", { width: w, height: Math.round(w * 48 / 34), viewBox: "0 0 34 48", "aria-hidden": true }, /* @__PURE__ */ React.createElement("defs", null, /* @__PURE__ */ React.createElement("clipPath", { id: clip }, /* @__PURE__ */ React.createElement("rect", { x: 6.5, y: 13.5, width: 21, height: 29, rx: 4.5 }))), /* @__PURE__ */ React.createElement("g", { clipPath: "url(#" + clip + ")" }, /* @__PURE__ */ React.createElement("rect", {
    className: "jar-liq",
    x: 6.5, y: 13.5, width: 21, height: 29, fill,
    style: { transform: "translateY(" + ((1 - lv) * 29).toFixed(1) + "px)" }
  })), /* @__PURE__ */ React.createElement("rect", { x: 4.5, y: 12, width: 25, height: 32, rx: 6, fill: "none", stroke: "var(--ink2)", strokeWidth: 1.8 }), /* @__PURE__ */ React.createElement("rect", { x: 8, y: 3.5, width: 18, height: 6, rx: 2.2, fill: "none", stroke: "var(--ink2)", strokeWidth: 1.8 }), /* @__PURE__ */ React.createElement("path", { d: "M8.5 12 L8.5 9.5 M25.5 12 L25.5 9.5", stroke: "var(--ink2)", strokeWidth: 1.8 }));
}
const ICONS = {
  home: (on) => /* @__PURE__ */ React.createElement(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: "22",
      height: "22",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: on ? 2.4 : 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    },
    /* @__PURE__ */ React.createElement("path", { d: "M3 11.5 12 4l9 7.5" }),
    /* @__PURE__ */ React.createElement("path", { d: "M5.5 10.5V20h4.8v-5.4h3.4V20h4.8v-9.5" })
  ),
  activity: (on) => /* @__PURE__ */ React.createElement(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: "22",
      height: "22",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: on ? 2.4 : 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    },
    /* @__PURE__ */ React.createElement("path", { d: "M7 4v13" }),
    /* @__PURE__ */ React.createElement("path", { d: "M3.5 13.5 7 17l3.5-3.5" }),
    /* @__PURE__ */ React.createElement("path", { d: "M17 20V7" }),
    /* @__PURE__ */ React.createElement("path", { d: "M13.5 10.5 17 7l3.5 3.5" })
  ),
  trends: (on) => /* @__PURE__ */ React.createElement(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: "22",
      height: "22",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: on ? 2.4 : 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round"
    },
    /* @__PURE__ */ React.createElement("path", { d: "M3.5 17.5 9 11.5l3.5 3.5 7.5-8" }),
    /* @__PURE__ */ React.createElement("path", { d: "M15.5 7h4.5v4.5" })
  ),
  settings: (on) => /* @__PURE__ */ React.createElement(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: "22",
      height: "22",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: on ? 2.4 : 1.8,
      strokeLinecap: "round"
    },
    /* @__PURE__ */ React.createElement("path", { d: "M4 7h16" }),
    /* @__PURE__ */ React.createElement("circle", { cx: "9", cy: "7", r: "2.2", fill: "var(--surface)" }),
    /* @__PURE__ */ React.createElement("path", { d: "M4 17h16" }),
    /* @__PURE__ */ React.createElement("circle", { cx: "15", cy: "17", r: "2.2", fill: "var(--surface)" })
  )
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function monthLabel(m) {
  return MONTH_NAMES[+m.slice(5, 7) - 1];
}
function monthShort(m) {
  return MONTH_NAMES[+m.slice(5, 7) - 1].slice(0, 3);
}
class Boundary extends Component {
  constructor(p) {
    super(p);
    this.state = { err: null };
  }
  static getDerivedStateFromError(err) {
    return { err };
  }
  render() {
    if (this.state.err) {
      return /* @__PURE__ */ React.createElement("div", { className: "shell" }, /* @__PURE__ */ React.createElement("div", { className: "card", style: { marginTop: 24 } }, /* @__PURE__ */ React.createElement("h3", null, "Something went wrong"), /* @__PURE__ */ React.createElement("div", { className: "sub" }, "Your saved data was not touched."), /* @__PURE__ */ React.createElement("pre", { className: "err" }, String(this.state.err)), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => this.setState({ err: null }) }, "Try again")));
    }
    return this.props.children;
  }
}
function App() {
  const [data, setDataRaw] = useState(null);
  const [encEnv, setEncEnv] = useState(null);      // encrypted blob awaiting the PIN at boot
  const [bootUnlocked, setBootUnlocked] = useState(false);
  const [tab, setTab] = useState("home");
  // resolve the UI language before children render (system default, or the
  // user's override in Settings). t() reads CURRENT_LANG.
  CURRENT_LANG = detectLang(data && data.settings && data.settings.lang);
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = CURRENT_LANG;
      document.documentElement.dir = RTL_LANGS[CURRENT_LANG] ? "rtl" : "ltr";
    }
  }, [data && data.settings && data.settings.lang]);
  const [rev, setRev] = useState(0);
  const saveTimer = useRef(null);
  const dataRef = useRef(null);
  const syncTimer = useRef(null);
  const [bootLoaded, setBootLoaded] = useState(false);
  const [syncCfg, setSyncCfgState] = useState(() => {
    // GitHub sync is retired — background relay sync replaced it. Disable any
    // stored config so the old pull path never runs again.
    const c = loadSyncCfg();
    if (c && c.enabled) { c.enabled = false; try { saveSyncCfg(c); } catch (e) {} }
    return c;
  });
  const syncCfgRef = useRef(syncCfg);
  const [syncInfo, setSyncInfo] = useState({ running: false, err: false, msg: "" });
  const runSync = useCallback(async () => {
    const cfg = syncCfgRef.current;
    if (!cfg || !cfg.enabled || !cfg.repo || !cfg.token || !cfg.pass) return;
    if (!window.BudgetSync || !dataRef.current) return;
    setSyncInfo((s) => ({ ...s, running: true, err: false, msg: "Syncing\u2026" }));
    try {
      const res = await window.BudgetSync.syncNow(cfg, dataRef.current, 0);
      if (JSON.stringify(res.data) !== JSON.stringify(dataRef.current)) {
        dataRef.current = res.data;
        setDataRaw(res.data);
        try {
          STORE.save(res.data);
        } catch (e) {
        }
        setRev((n) => n + 1);
      }
      setSyncInfo({
        running: false,
        err: false,
        msg: "Synced " + (/* @__PURE__ */ new Date()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      });
    } catch (e) {
      setSyncInfo({ running: false, err: true, msg: String(e && e.message || e) });
    }
  }, []);
  const setSyncCfg = useCallback((cfg) => {
    syncCfgRef.current = cfg;
    setSyncCfgState(cfg);
    saveSyncCfg(cfg);
  }, []);
  // Background device sync (replaces the manual GitHub option): the full
  // store — E2E-encrypted on THIS device with the vault key — lives in the
  // relay's KV. Pull+merge once per boot (tombstones respected by mergeData);
  // pushes are debounced 15s after any change. The server cannot read it.
  const snapRef = useRef({ pulled: false, pullDone: false, remoteHadData: false, timer: 0, lastPush: "" });
  useEffect(() => {
    // ORDER MATTERS: pull only after the persisted store finished loading
    // (otherwise the merge races the load and gets clobbered), and never
    // push until the pull resolved (otherwise a fresh device's empty store
    // could overwrite the cloud copy).
    if (!bootLoaded) return;
    const P = window.BankProviderRelay;
    if (!P || !P.snapPull || !(window.__stashHasRelayId && window.__stashHasRelayId())) return;
    const schedulePush = () => {
      const d = dataRef.current || data;
      if (!d) return;
      // empty-store guard: never blank a populated cloud copy
      const localEmpty = ((d.txns || []).length + (d.income || []).length) === 0 && (((d.settings || {}).bankLinks || []).length === 0);
      if (localEmpty && snapRef.current.remoteHadData) return;
      const str = JSON.stringify(d);
      if (str === snapRef.current.lastPush) return;
      clearTimeout(snapRef.current.timer);
      snapRef.current.timer = setTimeout(() => {
        snapRef.current.lastPush = str;
        if (P.snapPush) P.snapPush(str).catch(() => {});
      }, 15e3);
    };
    if (!snapRef.current.pulled) {
      snapRef.current.pulled = true;
      P.snapPull().then((remoteStr) => {
        let remote = null; try { remote = remoteStr ? JSON.parse(remoteStr) : null; } catch (e) {}
        if (remote) {
          snapRef.current.remoteHadData = ((remote.txns || []).length + (remote.income || []).length) > 0 || ((remote.settings || {}).bankLinks || []).length > 0;
          if (window.BudgetSync && window.BudgetSync.mergeData) {
            const merged = window.BudgetSync.mergeData(dataRef.current, remote);
            if (merged && JSON.stringify(merged) !== JSON.stringify(dataRef.current)) {
              dataRef.current = merged;
              setDataRaw(merged);
              try { STORE.save(merged); } catch (e) {}
              setRev((n) => n + 1);
            }
          }
        }
        snapRef.current.pullDone = true;
        schedulePush();                       // ref flip doesn't re-run the effect — schedule here
      }).catch(() => { snapRef.current.pullDone = true; schedulePush(); });
      return;
    }
    if (snapRef.current.pullDone) schedulePush();
  }, [data, bootLoaded, rev]);
  useEffect(() => {
    let live = true;
    STORE.load().then((persisted) => {
      if (!live) return;
      if (persisted && persisted.__enc) { setEncEnv(persisted); return; }   // locked: needs PIN to decrypt
      const isExisting = persisted && validShape(persisted);
      const d = isExisting ? applyMigrations(persisted) : freshData();
      // first run: existing installs are already past onboarding; only a
      // brand-new (freshData) install sees the welcome flow.
      if (isExisting && d.settings && d.settings.onboarded == null) d.settings.onboarded = true;
      dataRef.current = d;
      setDataRaw(d);
      setBootLoaded(true);
      runSync();
    }).catch(() => {
      if (!live) return;
      setBootLoaded(true);
      const d = freshData();
      dataRef.current = d;
      setDataRaw(d);
    });
    return () => {
      live = false;
    };
  }, [runSync]);
  const setData = useCallback((updater, opts) => {
    setDataRaw((prev) => {
      let next = typeof updater === "function" ? updater(prev) : updater;
      const keep = opts && opts.keepUpdatedAt && next.updatedAt != null;
      next = { ...next, updatedAt: keep ? next.updatedAt : Date.now() };
      dataRef.current = next;
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        try {
          STORE.save(next);
        } catch (e) {
        }
      }, 250);
      clearTimeout(syncTimer.current);
      syncTimer.current = setTimeout(runSync, 2500);
      return next;
    });
  }, [runSync]);
  if (encEnv) return /* @__PURE__ */ React.createElement(LockGate, {
    sub: tr("lock_unlock_sub"),
    verify: async (pin) => {
      const raw = await STORE.unlock(pin, encEnv);
      if (!raw) return false;
      const d = applyMigrations(raw);
      dataRef.current = d;
      setDataRaw(d);
      setBootUnlocked(true);
      setEncEnv(null);
      setBootLoaded(true);
      runSync();
      return true;
    },
    onForgot: () => { try { localStorage.removeItem("budget:sync:v1"); } catch (e) {} STORE.wipe().finally(() => location.reload()); }
  });
  if (data === null) return /* @__PURE__ */ React.createElement("div", { className: "shell" }, /* @__PURE__ */ React.createElement("div", { className: "boot" }, "opening In My Stash\u2026"));
  return /* @__PURE__ */ React.createElement(Main, { ...{ data, setData, tab, setTab, rev, setRev, syncCfg, setSyncCfg, syncInfo, runSync, bootUnlocked } });
}
/* ---- App lock: a 6-digit PIN. The PIN is never stored — only a salted
   PBKDF2-SHA256 verifier hash (for the fast in-session re-lock). Turning the
   lock on also encrypts the store at rest (BudgetStorage.enableEncryption):
   the PIN derives an AES-GCM key, and the boot decrypt gate is the real lock. ---- */
const PinLock = {
  b64(buf) { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); },
  unb64(s) { const bin = atob(s), b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b; },
  async derive(pin, salt, iters) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: iters, hash: "SHA-256" }, base, 256);
    return this.b64(bits);
  },
  async create(pin) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iters = 21e4;
    return { enabled: true, v: 1, salt: this.b64(salt), iters, hash: await this.derive(pin, salt, iters), autoLockSec: 30 };
  },
  async verify(pin, rec) {
    if (!rec || !rec.hash) return false;
    let h;
    try { h = await this.derive(pin, this.unb64(rec.salt), rec.iters || 21e4); } catch (e) { return false; }
    if (h.length !== rec.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < h.length; i++) diff |= h.charCodeAt(i) ^ rec.hash.charCodeAt(i);
    return diff === 0;
  }
};
const LOCK_LEN = 6;
function LockGate({ lockRec, verify, onUnlock, onForgot, sub }) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wipe, setWipe] = useState(false);
  // Brute-force throttle: after 3 wrong PINs, each further miss doubles a
  // cooldown (2s → 4s → … capped 30s). The fail count persists so a reload
  // doesn't reset it. Cleared on success.
  const [cool, setCool] = useState(false);
  // Native Face ID / Touch ID: after a successful pad unlock the PIN is
  // escrowed in the iOS Keychain behind biometrics (BioLockPlugin). A
  // biometric success releases the PIN and runs the exact same verify path,
  // so the PIN stays the only key. A stale escrow (PIN changed) fails verify
  // once, clears itself, and the pad takes over.
  const bio = nativeBioLock();
  const [bioKind, setBioKind] = useState("");
  const bioSaved = () => { try { return localStorage.getItem("stash.bio.saved") === "1"; } catch (e) { return false; } };
  const tryBio = () => {
    if (!bio || busy) return;
    bio.load().then((r) => {
      const secret = (r && r.secret) || "";
      return Promise.resolve(verify ? verify(secret) : PinLock.verify(secret, lockRec)).then((ok) => {
        if (ok) { try { localStorage.removeItem("stash.lock.fails"); } catch (e) {} buzz(8); onUnlock && onUnlock(); }
        else { bio.clear().catch(() => {}); try { localStorage.removeItem("stash.bio.saved"); } catch (e) {} }
      });
    }).catch(() => {});
  };
  useEffect(() => {
    if (!bio) return;
    bio.available().then((r) => {
      if (r && r.available) {
        setBioKind(r.biometryType === "touchid" ? "Touch ID" : "Face ID");
        if (bioSaved()) tryBio();
      }
    }).catch(() => {});
  }, []);
  // auto-check when the 6th digit lands — kept out of the setState updater so
  // it stays pure (and reliable under React's double-invoke).
  useEffect(() => {
    if (pin.length !== LOCK_LEN) return;
    let cancelled = false;
    setBusy(true);
    Promise.resolve(verify ? verify(pin) : PinLock.verify(pin, lockRec)).then((ok) => {
      if (cancelled) return;
      setBusy(false);
      if (ok) {
        try { localStorage.removeItem("stash.lock.fails"); } catch (e) {}
        // pad unlock succeeded on a biometric-capable device: (re)escrow the
        // PIN so the next unlock can be Face ID / Touch ID
        if (bio && bioKind) { bio.save({ secret: pin }).then(() => { try { localStorage.setItem("stash.bio.saved", "1"); } catch (e2) {} }).catch(() => {}); }
        buzz(8); onUnlock && onUnlock();
      }
      else {
        let f = 1; try { f = (+localStorage.getItem("stash.lock.fails") || 0) + 1; localStorage.setItem("stash.lock.fails", String(f)); } catch (e) {}
        if (f >= 3) { setCool(true); setTimeout(() => setCool(false), Math.min(3e4, 1e3 * Math.pow(2, f - 2))); }
        setErr(true); setPin(""); buzz([10, 40, 10]); setTimeout(() => setErr(false), 500);
      }
    });
    return () => { cancelled = true; };
  }, [pin]);
  const push = (d) => { if (!busy && !cool) setPin((p) => p.length >= LOCK_LEN ? p : p + d); };
  const back = () => { if (!busy && !cool) setPin((p) => p.slice(0, -1)); };
  // hardware keyboard: number keys type the PIN, Backspace/Delete removes a
  // digit (mirrors the on-screen pad). Numpad keys report the same e.key.
  useEffect(() => {
    const onKey = (e) => {
      if (busy || wipe || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= "0" && e.key <= "9") { e.preventDefault(); push(e.key); }
      else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); back(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, wipe]);
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  return /* @__PURE__ */ React.createElement("div", { className: "lockgate" },
    /* @__PURE__ */ React.createElement("div", { className: "lock-brand" }, /* @__PURE__ */ React.createElement(PocketMark, { size: 44 })),
    /* @__PURE__ */ React.createElement("div", { className: "lock-title" }, tr("lock_title")),
    /* @__PURE__ */ React.createElement("div", { className: "lock-sub" }, sub || tr("lock_sub")),
    /* @__PURE__ */ React.createElement("div", { className: "lock-dots" + (err ? " shake" : "") }, Array.from({ length: LOCK_LEN }).map((_, i) => /* @__PURE__ */ React.createElement("span", { key: i, className: "lock-dot" + (i < pin.length ? " on" : "") + (err ? " err" : "") }))),
    /* @__PURE__ */ React.createElement("div", { className: "lock-sub", role: "status", "aria-live": "polite", style: { minHeight: "1.2em" } }, cool ? "Too many tries — hold on a moment…" : err ? "Wrong PIN — try again." : ""),
    /* @__PURE__ */ React.createElement("div", { className: "lock-pad" }, keys.map((k, i) => k === "" ? /* @__PURE__ */ React.createElement("span", { key: i }) : /* @__PURE__ */ React.createElement("button", { key: i, className: "lock-key" + (k === "⌫" ? " ghost" : ""), onClick: k === "⌫" ? back : () => push(k), disabled: busy, "aria-label": k === "⌫" ? "Delete" : k }, k))),
    bioKind && bioSaved() && !wipe && /* @__PURE__ */ React.createElement("button", { className: "lock-link", onClick: tryBio, disabled: busy }, "Unlock with " + bioKind),
    wipe
      ? /* @__PURE__ */ React.createElement("div", { className: "lock-forgot" }, /* @__PURE__ */ React.createElement("div", { className: "lock-warn" }, tr("lock_erase_q")), /* @__PURE__ */ React.createElement("div", { className: "lock-forgot-row" }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => setWipe(false) }, tr("btn_cancel")), /* @__PURE__ */ React.createElement("button", { className: "btn danger-quiet", onClick: onForgot }, tr("lock_erase"))))
      : /* @__PURE__ */ React.createElement("button", { className: "lock-link", onClick: () => setWipe(true) }, tr("lock_forgot")));
}
function LockSetup({ settings, setSetting, data }) {
  const rec = settings.lock;
  const on = !!(rec && rec.enabled);
  const [mode, setMode] = useState(null);
  const [cur, setCur] = useState("");
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const reset = () => { setMode(null); setCur(""); setP1(""); setP2(""); setMsg(""); };
  const okPin = (s) => /^\d{6}$/.test(s);
  const withLock = (lock) => ({ ...data, settings: { ...(data.settings || {}), lock } });
  // Native Face ID / Touch ID escrow controls (see BioLockPlugin + LockGate).
  // Web builds have no bridge, so bioKind stays "" and the section never shows.
  const bio = nativeBioLock();
  const [bioKind, setBioKind] = useState("");
  const [bioOn, setBioOn] = useState(() => { try { return localStorage.getItem("stash.bio.saved") === "1"; } catch (e) { return false; } });
  const [bioPin, setBioPin] = useState("");
  useEffect(() => {
    if (!bio) return;
    bio.available().then((r) => { if (r && r.available) setBioKind(r.biometryType === "touchid" ? "Touch ID" : "Face ID"); }).catch(() => {});
  }, []);
  const bioTurnOn = async () => {
    setBusy(true); const ok = await PinLock.verify(bioPin, rec); setBusy(false);
    if (!ok) return setMsg("Wrong PIN.");
    try {
      await bio.save({ secret: bioPin });
      try { localStorage.setItem("stash.bio.saved", "1"); } catch (e) {}
      setBioOn(true); setBioPin(""); setMsg("");
    } catch (e) { setMsg(bioKind + " isn't available right now — check it's set up in your device Settings."); }
  };
  const bioTurnOff = () => {
    if (bio) bio.clear().catch(() => {});
    try { localStorage.removeItem("stash.bio.saved"); } catch (e) {}
    setBioOn(false); setBioPin("");
  };
  const enable = async () => {
    if (!okPin(p1)) return setMsg("Choose a 6-digit PIN.");
    if (p1 !== p2) return setMsg("Those PINs don't match.");
    setBusy(true);
    const r = await PinLock.create(p1);
    // encrypt the store at rest with this PIN — persist the encrypted copy
    // (with the lock) immediately so a reload can't leave plaintext behind.
    await STORE.enableEncryption(p1, withLock(r));
    setBusy(false);
    setSetting("lock", r); reset();
  };
  const change = async () => {
    setBusy(true); const ok = await PinLock.verify(cur, rec); setBusy(false);
    if (!ok) return setMsg("Current PIN is wrong.");
    if (!okPin(p1)) return setMsg("New PIN must be 6 digits.");
    if (p1 !== p2) return setMsg("New PINs don't match.");
    setBusy(true);
    const r = { ...(await PinLock.create(p1)), autoLockSec: rec.autoLockSec == null ? 30 : rec.autoLockSec };
    await STORE.enableEncryption(p1, withLock(r));   // re-key the at-rest encryption
    setBusy(false);
    // keep the biometric escrow in step with the new PIN
    if (bio && bioOn) bio.save({ secret: p1 }).catch(() => {});
    setSetting("lock", r); reset();
  };
  const disable = async () => {
    setBusy(true); const ok = await PinLock.verify(cur, rec); setBusy(false);
    if (!ok) return setMsg("Wrong PIN.");
    await STORE.disableEncryption(withLock(null));   // rewrite store as plaintext
    bioTurnOff();                                    // no PIN, nothing to escrow
    setSetting("lock", null); reset();
  };
  const pinInput = (val, set, ph) => /* @__PURE__ */ React.createElement("input", { className: "lk-input", type: "password", inputMode: "numeric", autoComplete: "off", maxLength: 6, placeholder: ph, value: val, onChange: (e) => { set(e.target.value.replace(/\D/g, "")); setMsg(""); } });
  const errEl = msg ? /* @__PURE__ */ React.createElement("div", { className: "hint", style: { color: "var(--crit)" } }, msg) : null;
  if (!on) {
    return mode === "create"
      ? /* @__PURE__ */ React.createElement("div", { className: "lock-setup" }, pinInput(p1, setP1, "New 6-digit PIN"), pinInput(p2, setP2, "Confirm PIN"), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: enable, disabled: busy }, "Turn on app lock"), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: reset }, "Cancel"), errEl)
      : /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 0, marginBottom: 10 } }, "Lock In My Stash behind a 6-digit PIN so balances stay private if your phone is lost or borrowed."), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => setMode("create") }, "Turn on app lock"));
  }
  if (mode === "change") return /* @__PURE__ */ React.createElement("div", { className: "lock-setup" }, pinInput(cur, setCur, "Current PIN"), pinInput(p1, setP1, "New PIN"), pinInput(p2, setP2, "Confirm new PIN"), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: change, disabled: busy }, "Save new PIN"), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: reset }, "Cancel"), errEl);
  if (mode === "off") return /* @__PURE__ */ React.createElement("div", { className: "lock-setup" }, pinInput(cur, setCur, "Enter PIN to turn off"), /* @__PURE__ */ React.createElement("button", { className: "btn danger-quiet", onClick: disable, disabled: busy }, "Turn off app lock"), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: reset }, "Cancel"), errEl);
  return /* @__PURE__ */ React.createElement("div", null,
    /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 0 } }, "✓ App lock is on — In My Stash asks for your PIN when you come back."),
    /* @__PURE__ */ React.createElement("div", { className: "lock-row" }, /* @__PURE__ */ React.createElement("span", null, "Auto-lock"), /* @__PURE__ */ React.createElement("select", { value: rec.autoLockSec == null ? 30 : rec.autoLockSec, onChange: (e) => setSetting("lock", { ...rec, autoLockSec: +e.target.value }) }, /* @__PURE__ */ React.createElement("option", { value: 0 }, "Immediately"), /* @__PURE__ */ React.createElement("option", { value: 30 }, "After 30s away"), /* @__PURE__ */ React.createElement("option", { value: 60 }, "After 1 min"), /* @__PURE__ */ React.createElement("option", { value: 300 }, "After 5 min"))),
    bioKind && bioOn ? /* @__PURE__ */ React.createElement("div", { className: "lock-row" },
      /* @__PURE__ */ React.createElement("span", null, bioKind + " unlock ", /* @__PURE__ */ React.createElement("span", { style: { color: "var(--good-text)" } }, "· on")),
      /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: bioTurnOff }, "Turn off")) : null,
    bioKind && !bioOn ? /* @__PURE__ */ React.createElement("div", { className: "lock-setup", style: { marginTop: 10 } },
      /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 0 } }, "Unlock with " + bioKind + " instead of typing your PIN. Your PIN stays the key — " + bioKind + " just releases it from this device's Keychain."),
      pinInput(bioPin, setBioPin, "Enter PIN to turn on " + bioKind),
      /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: bioTurnOn, disabled: busy || !okPin(bioPin) }, "Turn on " + bioKind)) : null,
    /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { marginTop: 12 } }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => setMode("change") }, "Change PIN"), /* @__PURE__ */ React.createElement("button", { className: "btn danger-quiet", onClick: () => setMode("off") }, "Turn off")));
}
// Mandatory app lock: once a real bank is connected, financial data is present,
// so the app requires a PIN before it can be opened. Full-screen, unskippable —
// the only alternatives are to set a PIN or to remove the bank connection. Uses
// the same PIN-creation + at-rest-encryption path as the optional LockSetup.
function LockRequired({ data, setSetting, onRemoveBanks }) {
  const [p1, setP1] = useState("");
  const [p2, setP2] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const okPin = (s) => /^\d{6}$/.test(s);
  const enable = async () => {
    if (!okPin(p1)) return setMsg("Choose a 6-digit PIN.");
    if (p1 !== p2) return setMsg("Those PINs don't match.");
    setBusy(true);
    try {
      const r = await PinLock.create(p1);
      await STORE.enableEncryption(p1, { ...data, settings: { ...(data.settings || {}), lock: r } });
      setSetting("lock", r);
    } catch (e) { setBusy(false); setMsg("Couldn't set the PIN — try again."); return; }
    setBusy(false);
  };
  const field = (val, set, ph) => /* @__PURE__ */ React.createElement("input", { className: "lk-input", type: "password", inputMode: "numeric", autoComplete: "off", maxLength: 6, placeholder: ph, value: val, onChange: (e) => { set(e.target.value.replace(/\D/g, "")); setMsg(""); } });
  return /* @__PURE__ */ React.createElement("div", { className: "onboard" },
    /* @__PURE__ */ React.createElement("div", { className: "ob-card" },
      /* @__PURE__ */ React.createElement(PocketMark, { size: 44 }),
      /* @__PURE__ */ React.createElement("div", { className: "ob-eyebrow" }, "Required"),
      /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, "Lock your bank data"),
      /* @__PURE__ */ React.createElement("p", { className: "ob-p" }, "You've connected a bank, so In My Stash needs a 6-digit PIN. Your data is encrypted with it and stays on this device."),
      /* @__PURE__ */ React.createElement("div", { className: "ob-fields" }, field(p1, setP1, "New 6-digit PIN"), field(p2, setP2, "Confirm PIN")),
      msg ? /* @__PURE__ */ React.createElement("div", { className: "hint", style: { color: "var(--crit)", textAlign: "center" } }, msg) : null,
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" },
        /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: enable, disabled: busy }, busy ? "Setting…" : "Set PIN & continue"),
        confirmRemove
          ? /* @__PURE__ */ React.createElement("button", { className: "btn danger-quiet", onClick: onRemoveBanks }, "Tap again to remove bank & skip")
          : /* @__PURE__ */ React.createElement("button", { className: "ob-back", onClick: () => { setConfirmRemove(true); setTimeout(() => setConfirmRemove(false), 3000); } }, "Remove bank connections instead")
      )
    )
  );
}
/* ---- First run: a short, honest welcome. Includes a notice-at-collection
   (privacy) step and the two settings that make the decider useful. Only a
   brand-new install sees it. ---- */
/* ---- Bank connection UI. Talks only to window.BankProvider (a read-only,
   SimpleFIN-shaped adapter; a mock today, a stateless relay later). Stores
   non-sensitive connection metadata in settings.bankLinks — institution name,
   masked accounts, connectedAt — never a token or credential. Reused in
   onboarding and in Settings. ---- */
// Plaid Link SDK, loaded on demand (module scope: shared by BankConnect and
// the OAuth-return resume in Main).
function loadPlaidSdk() {
  return new Promise((resolve, reject) => {
    if (window.Plaid) return resolve(window.Plaid);
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => resolve(window.Plaid);
    s.onerror = () => reject(new Error("plaid_sdk"));
    document.head.appendChild(s);
  });
}
// Native (Capacitor) Plaid Link: WebView Link is unsupported by Plaid, so the
// iOS/Android shells expose LinkKit through a PlaidLink plugin. Present = use
// it; absent (plain web) = the JS SDK path below. OAuth banks are handled
// inside LinkKit natively, so the web OAuth-return resume never fires there.
function nativePlaidBridge() {
  try {
    const C = window.Capacitor;
    if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.PlaidLink) return C.Plugins.PlaidLink;
  } catch (e) {}
  return null;
}
// Native biometric escrow (iOS Keychain behind Face ID / Touch ID). The PIN
// remains the only key — biometrics just release it. See BioLockPlugin.swift.
function nativeBioLock() {
  try {
    const C = window.Capacitor;
    if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.BioLock) return C.Plugins.BioLock;
  } catch (e) {}
  return null;
}
function BankConnect({ settings, setSetting, disconnectBank }) {
  // The live default is the mock; a Settings toggle (bankProviderMode) switches
  // to the real SimpleFIN relay. The "mock" SIMULATES connections (no bank
  // login, no real data) — flagged loudly so it's never mistaken for real.
  // Default = REAL Plaid. The simulated demo only appears when explicitly
  // chosen in Settings — a store customer must never connect a fake bank by
  // default and wonder why nothing imports.
  const P = (settings.bankProviderMode === "relay" && window.BankProviderRelay) ? window.BankProviderRelay
    : (window.BankProviderPlaid || window.BankProviderRelay);
  const demo = !!(P && P.provider === "mock");
  const redirect = !!(P && P.mode === "redirect"); // SimpleFIN: opens the bank login, then paste a token
  const plaidLink = !!(P && P.mode === "plaid-link"); // Plaid: opens Plaid Link SDK
  const links = settings.bankLinks || [];
  // Show only the connections that belong to the selected source — Plaid banks
  // under Plaid, SimpleFIN banks under SimpleFIN, demo under Demo.
  const activeProvider = (P && P.provider) || "mock";
  const srcLabel = activeProvider === "plaid" ? "Plaid" : activeProvider === "simplefin" ? "SimpleFIN" : "Demo";
  const shownLinks = links.filter((l) => (l.provider || "mock") === activeProvider);
  const [phase, setPhase] = useState("idle"); // idle | picking | token | working | error
  const [session, setSession] = useState(null);
  const [insts, setInsts] = useState([]);
  const [err, setErr] = useState("");
  const [justAdded, setJustAdded] = useState(null);
  const [setupToken, setSetupToken] = useState("");
  // Branded mark: prefer a provider-supplied logo (Plaid/SimpleFIN send one);
  // otherwise a colored monogram in the bank's brand color — branded-looking
  // without bundling any trademarked logo art.
  const monogram = (name) => {
    const words = String(name || "").replace(/[^A-Za-z0-9 .]/g, "").split(/[\s.]+/).filter((w) => w && !/^(of|the|and|&)$/i.test(w));
    const src = words.length ? words : [String(name || "?")];
    return (src[0][0] + (src[1] ? src[1][0] : "")).toUpperCase();
  };
  const avatar = (inst, size) => {
    const s = size || 34;
    if (inst && inst.logo) return /* @__PURE__ */ React.createElement("img", { className: "bank-avatar", src: inst.logo, alt: "", style: { width: s, height: s } });
    return /* @__PURE__ */ React.createElement("span", { className: "bank-avatar", style: { width: s, height: s, background: (inst && inst.color) || "#5b6b66", fontSize: Math.round(s * 0.42) } }, monogram(inst && inst.name));
  };
  const [notice, setNotice] = useState("");
  const saveLink = (res) => {
    // One SimpleFIN connection can cover several banks — show one card per
    // institution, all sharing the same connectionId (that's the relay handle).
    const groups = (res.institutions && res.institutions.length)
      ? res.institutions
      : [{ institution: res.institution, accounts: res.accounts }];
    const now = Date.now();
    const newLinks = groups.map((g, i) => ({
      id: res.connectionId + (groups.length > 1 ? "::" + i : ""),
      connectionId: res.connectionId, provider: P.provider, readOnly: !!P.readOnly,
      institution: g.institution, accounts: g.accounts || [], connectedAt: now,
    }));
    const dropIds = {};
    (res.replacedIds || []).forEach((id) => { dropIds[id] = 1; });
    const next = (settings.bankLinks || []).filter((l) => l.connectionId !== res.connectionId && !dropIds[l.connectionId]);
    // Set expectations honestly: balances land now; transaction history can
    // lag on brand-new connections (SimpleFIN especially). And say when we
    // replaced a duplicate of the same bank.
    const repTxt = (res.replaced && res.replaced.length)
      ? "Replaced your previous " + res.replaced.map((r) => r.institution).join(", ") + " connection — same bank, no duplicates. "
      : "";
    const timeTxt = P.provider === "simplefin"
      ? "Balances show right away; transactions can take SimpleFIN a few hours to backfill on a new connection. Syncs run hourly — tap Sync now on Activity anytime."
      : "Balances show right away; transactions usually follow within a minute. Syncs run hourly — tap Sync now on Activity anytime.";
    setNotice("✓ Connected. " + repTxt + timeTxt);
    setTimeout(() => setNotice(""), 15e3);
    // a just-added bank must sync immediately — drop the hourly stamp so the
    // fetch effect can't be throttled by an earlier (possibly failed) pull
    try { localStorage.removeItem("stash.relay.lastSync"); localStorage.removeItem("stash.relay.lastSyncSig"); } catch (e) {}
    setSetting("bankLinks", [...next, ...newLinks]);
    buzz([8, 30, 8]);
    setJustAdded(newLinks[0].id);
    setTimeout(() => setJustAdded(null), 2200);
    setPhase("idle"); setSession(null); setInsts([]); setSetupToken("");
  };
  const [passNeeded, setPassNeeded] = useState(false);
  const [passCode, setPassCode] = useState("");
  const redeemPass = () => {
    const R2 = window.BankProviderRelay;
    if (!R2 || !R2.redeem || !passCode.trim()) return;
    setErr(""); setPhase("working");
    R2.redeem(passCode.trim())
      .then(() => { setPassNeeded(false); setPassCode(""); start(); })
      .catch(() => { setErr("That code didn't work — check it and try again."); setPhase("idle"); });
  };
  const start = () => {
    if (!P) { setErr("Bank connections aren't available right now."); setPhase("error"); return; }
    setErr(""); setPhase("working");
    P.startLink().then((r) => {
      if (plaidLink) {
        const NP = nativePlaidBridge();
        if (NP) {
          return NP.open({ linkToken: r.linkToken }).then((res) => {
            setPhase("working");
            return P.complete({}, { publicToken: res.publicToken, institution: { name: res.institution || "Bank" } }).then(saveLink)
              .catch(() => { setErr("Couldn't finish connecting. Try again."); setPhase("error"); });
          }).catch((e) => {
            const m = String(e && e.message || "");
            setPhase("idle");
            if (m && !/canceled/i.test(m)) setErr(m);
          });
        }
        // Plaid: open Plaid Link (their SDK, loaded on demand). On success we
        // get a public token to exchange server-side.
        return loadPlaidSdk().then((Plaid) => {
          // OAuth banks leave the page mid-flow; keep the link token so the
          // return trip (oauth_state_id) can resume with the SAME token.
          try { sessionStorage.setItem("stash.plaid.linkToken", r.linkToken); } catch (e) {}
          const handler = Plaid.create({
            token: r.linkToken,
            onSuccess: (public_token, metadata) => {
              setPhase("working");
              P.complete({}, { publicToken: public_token, institution: metadata && metadata.institution }).then(saveLink)
                .catch(() => { setErr("Couldn't finish connecting. Try again."); setPhase("error"); });
            },
            onExit: (e) => { setPhase("idle"); if (e && e.error_message) setErr(e.error_message); },
          });
          handler.open();
          setPhase("idle"); // Plaid's own modal is now on top
        });
      }
      if (redirect) {
        // SimpleFIN: open the bank's own login at the bridge, then collect the
        // setup token the user gets back
        if (r.connectUrl) window.open(r.connectUrl, "_blank", "noopener");
        setSession(r.session || {}); setPhase("token");
      } else {
        setSession(r.session); setInsts(r.institutions || []); setPhase("picking");
      }
    }).catch((e) => {
      const msg = String(e && e.message || e);
      if (msg === "plaid_pass_required") { setPassNeeded(true); setPhase("idle"); setErr(""); return; }
      if (msg === "plaid_item_cap") { setErr("Two connected banks per person is the limit for now."); setPhase("error"); return; }
      setErr("Couldn't start. Try again."); setPhase("error");
    });
  };
  // A "Reconnect" tap on the Activity sync line lands here with a flag set:
  // open the bank login as one continuous workflow instead of making the
  // user rediscover the connect flow.
  useEffect(() => {
    let want = false;
    try { want = localStorage.getItem("stash.reconnect") === "1"; if (want) localStorage.removeItem("stash.reconnect"); } catch (e) {}
    if (want) setTimeout(() => { start(); }, 350);
  }, []);
  const pick = (inst) => {
    setPhase("working");
    P.complete(session, { institutionId: inst.id }).then(saveLink)
      .catch(() => { setErr("Connection failed. Try again."); setPhase("error"); });
  };
  const finishRedirect = () => {
    if (!setupToken.trim()) return;
    setErr(""); setPhase("working");
    P.complete(session, { setupToken: setupToken.trim() }).then(saveLink)
      .catch(() => { setErr("That setup token didn't work. Link again at your bank and paste the new token."); setPhase("token"); });
  };
  const disconnect = (l) => {
    // In Settings, disconnectBank also removes the account's imported
    // income/spending/savings. In onboarding (no disconnectBank) there's no
    // imported data yet, so just drop the card + revoke the token.
    if (disconnectBank) { disconnectBank(l); return; }
    if (P && P.disconnect) { P.disconnect(l.connectionId).catch(() => {}); }
    setSetting("bankLinks", (settings.bankLinks || []).filter((x) => x.connectionId !== l.connectionId));
  };
  const passPanel = passNeeded ? /* @__PURE__ */ React.createElement("div", { className: "card", style: { padding: "14px 16px", margin: "10px 0" } },
    /* @__PURE__ */ React.createElement("div", { style: { fontWeight: 700, marginBottom: 4 } }, "Plaid Pass needed"),
    /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 0, marginBottom: 8 } }, "Plaid charges us for every connected bank, so Plaid links use an at-cost pass. SimpleFIN connections stay free. Enter your access code:"),
    // App Store guideline 3.1.1: the native app may ACCEPT codes purchased
    // elsewhere but must not link out to buy one — so the buy line is web-only.
    !nativePlaidBridge() && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 0, marginBottom: 10 } }, "Don't have one? ", /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/pass", target: "_blank", rel: "noopener" }, "Get a Plaid Pass — $2/mo"), " — your code appears right after checkout."),
    /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: 8 } },
      /* @__PURE__ */ React.createElement("input", { className: "lk-input", style: { letterSpacing: "normal", textAlign: "left", flex: 1 }, placeholder: "Access code", value: passCode, onChange: (e) => setPassCode(e.target.value) }),
      /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: redeemPass, disabled: !passCode.trim() }, "Redeem"))) : null;
  const rows = shownLinks.map((l) => /* @__PURE__ */ React.createElement("div", { key: l.id || l.connectionId, className: "bank-row" + (justAdded === (l.id || l.connectionId) ? " just-added" : "") },
    avatar(l.institution, 34),
    /* @__PURE__ */ React.createElement("div", { className: "bank-main" },
      /* @__PURE__ */ React.createElement("div", { className: "bank-name" }, (l.institution && l.institution.name) || "Bank",
        
        l.readOnly && /* @__PURE__ */ React.createElement("span", { className: "bank-tag" }, "read-only")),
      /* @__PURE__ */ React.createElement("div", { className: "bank-accts" }, (l.accounts || []).map((a) => a.name + (a.mask ? " ··" + a.mask : "")).join(" · "))),
    /* @__PURE__ */ React.createElement("button", { className: "bank-x", onClick: () => disconnect(l), "aria-label": tr("bank_disconnect") + " " + ((l.institution && l.institution.name) || "bank") }, "×")));
  const picker = phase === "picking" && /* @__PURE__ */ React.createElement("div", { className: "bank-pick" },
    demo && /* @__PURE__ */ React.createElement("div", { className: "bank-demo" }, "⚠️ Preview — bank linking is simulated in this build: no login, no real accounts, no data leaves your device."),
    /* @__PURE__ */ React.createElement("div", { className: "bank-pick-h" }, tr("ob_bank_pick_h")),
    /* @__PURE__ */ React.createElement("div", { className: "bank-pick-grid" }, insts.map((b) => /* @__PURE__ */ React.createElement("button", { key: b.id, className: "bank-chip", onClick: () => pick(b) },
      avatar(b, 26), b.name))),
    /* @__PURE__ */ React.createElement("div", { className: "bank-secure" }, "🔒 ", tr("ob_bank_secure")),
    /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => { setPhase("idle"); setSession(null); } }, tr("btn_cancel")));
  // Redirect (real SimpleFIN) flow: after opening the bank's login, the user
  // returns with a setup token to paste here.
  const tokenPanel = phase === "token" && /* @__PURE__ */ React.createElement("div", { className: "bank-pick" },
    /* @__PURE__ */ React.createElement("div", { className: "bank-pick-h" }, "Finish connecting"),
    /* @__PURE__ */ React.createElement("div", { className: "bank-secure" }, "A tab opened at your bank's secure login. After you connect there, copy the setup token it gives you and paste it below. In My Stash never sees your bank password."),
    /* @__PURE__ */ React.createElement("textarea", { className: "bank-token-in", rows: 3, placeholder: "Paste your SimpleFIN setup token", value: setupToken, autoCapitalize: "none", autoCorrect: "off", spellCheck: false, onChange: (e) => setSetupToken(e.target.value) }),
    /* @__PURE__ */ React.createElement("button", { className: "btn primary", disabled: !setupToken.trim(), onClick: finishRedirect }, "Finish connecting"),
    /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => { setPhase("idle"); setSession(null); setSetupToken(""); } }, tr("btn_cancel")));
  const cta = phase !== "picking" && phase !== "token" && /* @__PURE__ */ React.createElement("button", {
    className: "btn " + (shownLinks.length ? "quiet" : "primary"), disabled: phase === "working", onClick: start
  }, phase === "working" ? tr("ob_bank_working") : shownLinks.length ? tr("ob_bank_add") : tr("ob_bank_cta"));
  // clarify when banks exist but not via the selected source
  const emptyForSource = phase === "idle" && shownLinks.length === 0 && links.some((l) => (l.provider || "mock") !== activeProvider);
  return /* @__PURE__ */ React.createElement("div", { className: "bank-connect" },
    rows.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "bank-list" }, rows),
    passPanel,
    notice && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 8, color: "var(--good-text)" }, role: "status" }, notice),
    emptyForSource && /* @__PURE__ */ React.createElement("div", { className: "bank-preview-note" }, "No banks connected through " + srcLabel + " yet."),
    err && /* @__PURE__ */ React.createElement("div", { className: "bank-err" }, err),
    picker, tokenPanel, cta,
    demo && phase !== "picking" && /* @__PURE__ */ React.createElement("div", { className: "bank-preview-note" }, "Preview — connections in this build are simulated."));
}
function Onboarding({ settings, setSetting, setTab }) {
  const [step, setStep] = useState(0);
  const [floor, setFloor] = useState(settings.balanceFloor ? (settings.balanceFloor / 100).toFixed(0) : "");
  const pay0 = settings.paycheck || {};
  const [payDate, setPayDate] = useState(pay0.payDate || "");
  const [sched, setSched] = useState(pay0.schedule || "biweekly");
  const [payAmt, setPayAmt] = useState(pay0.amount ? (pay0.amount / 100).toFixed(0) : "");
  // How money comes in: regular paycheck / hourly (varies) / freelance (no payday)
  const [iMode, setIMode] = useState(settings.incomeMode || "paycheck");
  const [hrRate, setHrRate] = useState("");
  const [hrHours, setHrHours] = useState("");
  // hours × rate → estimated take-home per check (≈12% withholding haircut,
  // stated as an estimate — the user can overwrite it)
  const hrEst = (() => {
    const r = parseFloat(hrRate), h = parseFloat(hrHours);
    if (!(r > 0) || !(h > 0)) return null;
    const weeks = sched === "weekly" ? 1 : sched === "biweekly" ? 2 : sched === "semimonthly" ? 52 / 24 : 52 / 12;
    return Math.round(r * h * weeks * 0.88);
  })();
  const N = 5;
  const finish = (goSettings) => {
    const c = C.parseDollars(floor);
    if (c != null && c >= 0) setSetting("balanceFloor", c);
    setSetting("incomeMode", iMode);
    const pa = iMode === "freelance" ? null : C.parseDollars(payAmt);
    // paycheck amount seeds the monthly plan too (×26/12 biweekly, ×52/12
    // weekly, ×2 semimonthly) so a brand-new user's first verdict has real
    // numbers behind it instead of a $0 month. Freelance mode has no payday
    // and no per-check amount — deposits are the plan.
    if (iMode !== "freelance" && (payDate || (pa != null && pa > 0))) setSetting("paycheck", { ...(settings.paycheck || {}), ...(payDate ? { payDate } : {}), schedule: sched, ...(pa != null && pa > 0 ? { amount: pa } : {}) });
    if (pa != null && pa > 0 && !(settings.monthlyIncome > 0)) {
      const mult = sched === "weekly" ? 52 / 12 : sched === "biweekly" ? 26 / 12 : sched === "semimonthly" ? 2 : 1;
      setSetting("monthlyIncome", Math.round(pa * mult));
    }
    setSetting("onboarded", true);
    setTab(goSettings ? "settings" : "home");
  };
  const dots = /* @__PURE__ */ React.createElement("div", { className: "ob-dots" }, Array.from({ length: N }).map((_, i) => /* @__PURE__ */ React.createElement("span", { key: i, className: "ob-dot" + (i === step ? " on" : "") })));
  const back = step > 0 ? /* @__PURE__ */ React.createElement("button", { className: "ob-back", onClick: () => setStep(step - 1) }, tr("btn_back")) : null;
  let body;
  if (step === 0) {
    body = /* @__PURE__ */ React.createElement("div", { className: "ob-card ob-welcome" },
      /* @__PURE__ */ React.createElement("div", { className: "ob-jar" }, /* @__PURE__ */ React.createElement(PocketMark, { size: 52 })),
      /* @__PURE__ */ (() => { const _w = tr("ob_welcome_h").split("In My Stash"); return /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, _w[0], /* @__PURE__ */ React.createElement("span", { className: "ob-wm" }, "inmy", /* @__PURE__ */ React.createElement("span", { className: "logo-accent" }, "stash.")), _w.slice(1).join("In My Stash")); })(),
      /* @__PURE__ */ React.createElement("div", { className: "ob-hello-tag" }, /* @__PURE__ */ React.createElement(TypeOn, { text: tr("ask_ghost") })),
      /* @__PURE__ */ React.createElement("p", { className: "ob-p" }, tr("ob_welcome_p")),
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => setStep(1) }, tr("ob_getstarted"))));
  } else if (step === 1) {
    body = /* @__PURE__ */ React.createElement("div", { className: "ob-card" },
      /* @__PURE__ */ React.createElement("div", { className: "ob-eyebrow" }, tr("ob_privacy_eyebrow")),
      /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, tr("ob_privacy_h")),
      /* @__PURE__ */ React.createElement("ul", { className: "ob-ul" },
        /* @__PURE__ */ React.createElement("li", null, tr("ob_priv1")),
        /* @__PURE__ */ React.createElement("li", null, tr("ob_priv2")),
        /* @__PURE__ */ React.createElement("li", null, tr("ob_priv3")),
        /* @__PURE__ */ React.createElement("li", null, tr("ob_priv4"))),
      /* @__PURE__ */ React.createElement("a", { className: "ob-legal-link", href: "https://inmystash.com/privacy", target: "_blank", rel: "noopener" }, tr("ob_read_privacy")),
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => setStep(2) }, tr("ob_iunderstand")), back));
  } else if (step === 2) {
    body = /* @__PURE__ */ React.createElement("div", { className: "ob-card" },
      /* @__PURE__ */ React.createElement("div", { className: "ob-eyebrow" }, tr("ob_bank_eyebrow")),
      /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, tr("ob_bank_h")),
      /* @__PURE__ */ React.createElement("p", { className: "ob-p" }, tr("ob_bank_p")),
      /* @__PURE__ */ React.createElement("ul", { className: "ob-ul" },
        /* @__PURE__ */ React.createElement("li", null, tr("ob_bank_r1")),
        /* @__PURE__ */ React.createElement("li", null, tr("ob_bank_r2"))),
      /* @__PURE__ */ React.createElement(BankConnect, { settings, setSetting }),
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" },
        /* @__PURE__ */ React.createElement("button", { className: "btn " + ((settings.bankLinks || []).length ? "primary" : "quiet"), onClick: () => setStep(3) }, (settings.bankLinks || []).length ? tr("btn_continue") : tr("ob_bank_skip")), back));
  } else if (step === 3) {
    body = /* @__PURE__ */ React.createElement("div", { className: "ob-card" },
      /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, tr("ob_basics_h")),
      /* @__PURE__ */ React.createElement("p", { className: "ob-p" }, "All optional — change anything later in Settings."),
      /* @__PURE__ */ React.createElement("div", { className: "ob-fields" },
        /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("label", null, "How does money come in?", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "This sets how In My Stash paces your answers.")),
          /* @__PURE__ */ React.createElement("div", { className: "seg", role: "group", "aria-label": "How does money come in?", style: { marginTop: 6 } },
            /* @__PURE__ */ React.createElement("button", { type: "button", className: iMode === "paycheck" ? "on" : "", "aria-pressed": iMode === "paycheck", onClick: () => setIMode("paycheck") }, "Paycheck"),
            /* @__PURE__ */ React.createElement("button", { type: "button", className: iMode === "hourly" ? "on" : "", "aria-pressed": iMode === "hourly", onClick: () => setIMode("hourly") }, "Hourly"),
            /* @__PURE__ */ React.createElement("button", { type: "button", className: iMode === "freelance" ? "on" : "", "aria-pressed": iMode === "freelance", onClick: () => setIMode("freelance") }, "Freelance"))),
        /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("label", null, "Never let my bank drop below", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "We'll warn you before a buy crosses it.")), /* @__PURE__ */ React.createElement("input", { type: "number", inputMode: "decimal", placeholder: "$  e.g. 200", value: floor, onChange: (e) => setFloor(e.target.value) })),
        iMode !== "freelance" && /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("label", null, "Next payday", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "Paces every answer to your next check.")), /* @__PURE__ */ React.createElement("input", { type: "date", className: payDate ? void 0 : "date-empty", placeholder: "Pick a date", value: payDate, onChange: (e) => setPayDate(e.target.value) }), /* @__PURE__ */ React.createElement("select", { value: sched, onChange: (e) => setSched(e.target.value), style: { marginTop: 8 } }, /* @__PURE__ */ React.createElement("option", { value: "weekly" }, "Weekly"), /* @__PURE__ */ React.createElement("option", { value: "biweekly" }, "Every 2 weeks"), /* @__PURE__ */ React.createElement("option", { value: "semimonthly" }, "Twice a month"), /* @__PURE__ */ React.createElement("option", { value: "monthly" }, "Monthly"))),
        iMode === "hourly" && /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("label", null, "Hourly rate × hours", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "Optional — estimates your typical check.")),
          /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: 8 } },
            /* @__PURE__ */ React.createElement("input", { type: "number", inputMode: "decimal", placeholder: "$/hr", value: hrRate, onChange: (e) => setHrRate(e.target.value), style: { flex: 1 } }),
            /* @__PURE__ */ React.createElement("input", { type: "number", inputMode: "decimal", placeholder: "hrs/week", value: hrHours, onChange: (e) => setHrHours(e.target.value), style: { flex: 1 } })),
          hrEst != null && /* @__PURE__ */ React.createElement("button", { type: "button", className: "pill-link", style: { marginTop: 6 }, onClick: () => setPayAmt(String(hrEst)) }, "Use ≈$" + hrEst.toLocaleString() + " per check (after ~12% withholding)")),
        iMode !== "freelance"
          ? /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("label", null, iMode === "hourly" ? "Typical take-home per check" : "Paycheck amount", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, iMode === "hourly" ? "Your checks vary — a typical one is enough to start." : "Take-home per check — makes your first answers real.")), /* @__PURE__ */ React.createElement("input", { type: "number", inputMode: "decimal", placeholder: "$  e.g. 1,500", value: payAmt, onChange: (e) => setPayAmt(e.target.value) }))
          : /* @__PURE__ */ React.createElement("div", { className: "ob-field" }, /* @__PURE__ */ React.createElement("div", { className: "f-sub", style: { lineHeight: 1.5 } }, "No payday needed. In My Stash paces what's really in your bank across the month — every payment that lands stretches the answer further. Log income with the + button, or connect your bank and deposits count themselves."))),
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => setStep(4) }, tr("btn_continue")), back));
  } else {
    const hasBank = (settings.bankLinks || []).length > 0;
    body = /* @__PURE__ */ React.createElement("div", { className: "ob-card" },
      /* @__PURE__ */ React.createElement("div", { className: "ob-check" }, "✓"),
      /* @__PURE__ */ React.createElement("h1", { className: "ob-h" }, tr("ob_ready_h")),
      /* @__PURE__ */ React.createElement("p", { className: "ob-p" }, "When you're ready, finish these in Settings:"),
      /* @__PURE__ */ React.createElement("div", { className: "ob-note" },
        /* @__PURE__ */ React.createElement("div", null, "🔒  Turn on a PIN lock to keep balances private."),
        hasBank
          ? /* @__PURE__ */ React.createElement("div", null, "🏦  Your bank is connected — spending will track itself.")
          : /* @__PURE__ */ React.createElement("div", null, "🏦  Connect a bank anytime so spending tracks itself.")),
      /* @__PURE__ */ React.createElement("div", { className: "ob-actions" },
        /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => finish(false) }, tr("ob_start")),
        /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => finish(true) }, "Set these up in Settings"), back));
  }
  return /* @__PURE__ */ React.createElement("div", { className: "onboard" }, dots, body);
}
/* ---- Recurring & upcoming: bills/subscriptions/insurance the decider holds
   back. Each has an amount + a day of the month it's due; the "Stash or spend?"
   algorithm reserves what's still due this month before it says you can spend. ---- */
function CommitmentsSetup({ settings, setSetting }) {
  const list = settings.commitments || [];
  const [name, setName] = useState("");
  const [amt, setAmt] = useState("");
  const [day, setDay] = useState("1");
  const add = () => {
    const cents = C.parseDollars(amt);
    if (!name.trim() || cents == null || cents <= 0) return;
    const d = Math.max(1, Math.min(31, parseInt(day, 10) || 1));
    setSetting("commitments", [...list, { id: "cm" + Date.now(), name: name.trim().slice(0, 40), amount: cents, dueDay: d }]);
    setName(""); setAmt(""); setDay("1");
  };
  const remove = (id) => setSetting("commitments", list.filter((c) => c.id !== id));
  const total = list.reduce((s, c) => s + c.amount, 0);
  return /* @__PURE__ */ React.createElement("div", null,
    /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 0, marginBottom: 12 } }, "For upcoming or one-off costs the bank hasn't seen yet. Recurring bills you already pay are detected automatically from your Bills category — no need to re-enter those."),
    list.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "cm-list" }, list.map((c) => /* @__PURE__ */ React.createElement("div", { key: c.id, className: "cm-row" }, /* @__PURE__ */ React.createElement("span", { className: "cm-name" }, c.name), /* @__PURE__ */ React.createElement("span", { className: "cm-meta" }, money(c.amount), " · day ", c.dueDay), /* @__PURE__ */ React.createElement("button", { className: "cm-del", onClick: () => remove(c.id), "aria-label": "Remove " + c.name }, "×")))),
    /* @__PURE__ */ React.createElement("div", { className: "cm-add" },
      /* @__PURE__ */ React.createElement("input", { className: "cm-in cm-name-in", placeholder: "Name (e.g. Rent)", value: name, onChange: (e) => setName(e.target.value) }),
      /* @__PURE__ */ React.createElement("input", { className: "cm-in cm-amt-in", type: "number", inputMode: "decimal", placeholder: "$", value: amt, onChange: (e) => setAmt(e.target.value) }),
      /* @__PURE__ */ React.createElement("input", { className: "cm-in cm-day-in", type: "number", inputMode: "numeric", min: 1, max: 31, placeholder: "Day", value: day, onChange: (e) => setDay(e.target.value) }),
      /* @__PURE__ */ React.createElement("button", { className: "btn primary cm-addbtn", onClick: add }, "Add")),
    total > 0 && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 10 } }, money(total), "/mo committed across ", list.length, " item", list.length === 1 ? "" : "s", "."));
}
function Main({ data, setData, tab, setTab, rev, setRev, syncCfg, setSyncCfg, syncInfo, runSync, bootUnlocked }) {
  const { categories, settings, overrides, sinkingFunds } = data;
  const lockRec = settings.lock;
  const [locked, setLocked] = useState(() => !bootUnlocked && !!(lockRec && lockRec.enabled));
  useEffect(() => {
    if (!(lockRec && lockRec.enabled)) return;
    let hiddenAt = null;
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt != null && Date.now() - hiddenAt >= (lockRec.autoLockSec == null ? 30 : lockRec.autoLockSec) * 1e3) setLocked(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [lockRec && lockRec.enabled, lockRec && lockRec.autoLockSec]);
  // Text size: scale the whole UI by the user's preference. `zoom` preserves
  // every layout relationship (the fixed tab bar and + button stay anchored)
  // and behaves the same in Safari, Chrome, and the iOS/Android WebView.
  // Applied to #root so onboarding, sheets, and toasts scale too.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    const s = Math.min(1.3, Math.max(1, +settings.uiScale || 1));
    root.style.zoom = s === 1 ? "" : String(s);
  }, [settings.uiScale]);
  const incomeRaw = data.income;
  const txnsRaw = data.txns;
  // bank-truth mode: once accounts are connected (sfMap exists), spending
  // and deposits come from the bank feed only — plan materializers and
  // current-month plan entries stand down so nothing double-counts
  const bankTruth = !!(data.sfMap && Object.keys(data.sfMap).length);
  const income = useMemo(() => {
    // Derive, don't store (§4.2): the CURRENT month's plan deposit is computed
    // live from the Income setting on every render. The stored recinc entry
    // still exists for history/sync, but whatever stale amount it carries is
    // ignored for display and math — no more races with old markers, edits,
    // or sync states. IN = plan + manual deposits, by construction.
    // The one thing honored is an INTENTIONAL delete: a timestamped tombstone
    // newer than the plan suppresses the deposit (same rule as merge/effect).
    const id = "recinc-" + CURRENT_MONTH;
    const amt = settings.monthlyIncome || 0;
    if (bankTruth) {
      // Split at the bank's start date. PRE-BANK months (before the feed has any
      // data) are history the user recorded by hand/plan — keep their income
      // (spending is likewise preserved on the OUT side). BANK-COVERED months use
      // REAL deposits only: the plan (recinc-*) is dropped there so it never
      // double-counts with backfilled paychecks or shows as a stale "Monthly
      // income (plan)" line. Boundary = earliest date the bank has any data
      // (a real deposit or a bank-tagged transaction).
      let bankStart = null;
      const mark = (e) => { if (e && e.date && (e.account || String(e.id).indexOf("sf-") === 0) && (bankStart == null || e.date < bankStart)) bankStart = e.date; };
      incomeRaw.forEach(mark); txnsRaw.forEach(mark);
      const bankStartMonth = bankStart ? C.monthOf(bankStart) : CURRENT_MONTH;
      return incomeRaw.filter((e) => String(e.id).indexOf("recinc-") !== 0 || C.monthOf(e.date) < bankStartMonth);
    }
    if (amt <= 0) return incomeRaw;
    const deadTs = ((data.deleted || {}).income || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return incomeRaw;
    let found = false;
    const out = incomeRaw.map((e) => {
      if (e.id !== id) return e;
      found = true;
      return e.amount === amt ? e : { ...e, amount: amt };
    });
    if (!found) out.push({ id, date: CURRENT_MONTH + "-01", amount: amt, source: "Monthly income" });
    return out;
  }, [incomeRaw, txnsRaw, settings.monthlyIncome, settings.planTs, data.deleted, data.sfMap]);
  const merchantMap = data.merchantMap || {};
  const txns = useMemo(() => {
    // Derive, don't store — OUT side (mirror of the income fix): the current
    // month's plan savings and bill instances are computed live from Settings
    // on every render. Stored entries remain for history/sync; whatever stale
    // amounts they carry are ignored. OUT = bills + savings + manual spending,
    // by construction. Intentional deletes still win: savings honors a
    // timestamped tombstone newer than the plan (revivable, like the deposit);
    // bills honor any tombstone (their materializer never revives).
    if (bankTruth) return txnsRaw.filter((t) => !(String(t.id).startsWith("recsave-") && String(t.id).indexOf(CURRENT_MONTH) !== -1));
    const deadTx = (data.deleted || {}).txns || [];
    let out = txnsRaw;
    const put = (id, amt, make) => {
      let found = false;
      out = out.map((t) => {
        if (t.id !== id) return t;
        found = true;
        return t.amount === amt ? t : { ...t, amount: amt };
      });
      if (!found) out = [...out, make()];
    };
    const saveAmt = settings.monthlySavings || 0;
    if (saveAmt > 0) {
      const sid = "recsave-" + CURRENT_MONTH;
      const deadTs = deadTx.reduce((mx, x) => {
        if (!x.startsWith(sid + "@")) return mx;
        return Math.max(mx, +x.split("@")[1] || 0);
      }, 0);
      if (!(deadTs && (settings.planTs || 0) <= deadTs)) {
        const savingCat = categories.find((c) => c.class === "SAVING");
        put(sid, saveAmt, () => ({
          id: sid, date: CURRENT_MONTH + "-01", amount: saveAmt,
          categoryId: savingCat ? savingCat.id : null, merchant: "Monthly savings"
        }));
      }
    }
    return out;
  }, [txnsRaw, settings.monthlySavings, settings.planTs, data.deleted, categories, data.sfMap]);
  const simpleMode = true;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKind, setSheetKind] = useState(null);
  const [sheetInit, setSheetInit] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [sfBal, setSfBal] = useState(null);
  const [actView, setActView] = useState("spend");
  const [undoItem, setUndoItem] = useState(null);
  const [bulkPrompt, setBulkPrompt] = useState(null);
  useEffect(() => {
    if (!undoItem) return;
    const t = setTimeout(() => setUndoItem(null), 5000);
    return () => clearTimeout(t);
  }, [undoItem]);
  useEffect(() => {
    if (!bulkPrompt) return;
    const t = setTimeout(() => setBulkPrompt(null), 6000);
    return () => clearTimeout(t);
  }, [bulkPrompt]);
  useEffect(() => {
    const amt = settings.monthlyIncome || 0;
    if (amt <= 0 || bankTruth) return;
    const id = "recinc-" + CURRENT_MONTH;
    const deadTs = ((data.deleted || {}).income || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return;
    const existing = incomeRaw.find((e) => e.id === id);
    if (existing) {
      if (existing.amount === amt) return;
      const planNewer = (settings.planTs || 0) > (existing._m || 0);
      if ((existing.ue || existing.source !== "Monthly income") && !planNewer) return;
      setData((d) => ({ ...d, income: d.income.map((e) => e.id === id ? { ...e, amount: amt, source: "Monthly income", ue: 0, _m: Date.now() } : e) }));
      return;
    }
    setData((d) => {
      if (d.income.some((e) => e.id === id)) return d;
      return { ...d, income: [...d.income, {
        id,
        date: CURRENT_MONTH + "-01",
        amount: amt,
        source: "Monthly income",
        _m: Date.now()
      }] };
    });
  }, [settings.monthlyIncome, incomeRaw, data.deleted, setData]);
  useEffect(() => {
    const amt = settings.monthlySavings || 0;
    if (amt <= 0 || bankTruth) return;
    const id = "recsave-" + CURRENT_MONTH;
    const deadTs = ((data.deleted || {}).txns || []).reduce((mx, x) => {
      if (!x.startsWith(id + "@")) return mx;
      return Math.max(mx, +x.split("@")[1] || 0);
    }, 0);
    if (deadTs && (settings.planTs || 0) <= deadTs) return;
    if (txnsRaw.some((t) => t.id === id)) return;
    const savingCat = categories.find((c) => c.class === "SAVING");
    setData((d) => {
      if (d.txns.some((t) => t.id === id)) return d;
      return { ...d, txns: [...d.txns, {
        id,
        date: CURRENT_MONTH + "-01",
        amount: amt,
        categoryId: savingCat ? savingCat.id : null,
        merchant: "Monthly savings",
        _m: Date.now()
      }] };
    });
  }, [settings.monthlySavings, txnsRaw, data.deleted, categories, setData]);
  // SimpleFIN inbox: a GitHub Action in the sync repo drops bank rows into
  // simplefin-inbox.json. New rows surface for one-tap review — suggested,
  // never auto-committed, same philosophy as the receipt scanner.
  useEffect(() => {
    if (!syncCfg || !syncCfg.enabled || !syncCfg.repo || !syncCfg.token) return;
    let live = true;
    fetch("https://api.github.com/repos/" + syncCfg.repo + "/contents/simplefin-inbox.json", {
      headers: { "Authorization": "Bearer " + syncCfg.token, "Accept": "application/vnd.github+json" }
    }).then((r) => r.ok ? r.json() : null).then((j) => {
      if (!live || !j || !j.content) return;
      try {
        const parsed = JSON.parse(atob(j.content.replace(/\n/g, "")));
        setInbox(Array.isArray(parsed.rows) ? parsed.rows : []);
        setSfBal(Array.isArray(parsed.balances) ? parsed.balances : []);
      } catch (e) {
      }
    }).catch(() => {
    });
    return () => {
      live = false;
    };
  }, [syncCfg]);
  // Relay key backup: the relay's on-device secrets (userSecret = identity,
  // vaultKey = the key that unwraps bank tokens) live in localStorage, so a
  // reinstall/new device would orphan every bank connection. Mirror them into
  // settings.relayKeys — which rides the app's E2E-encrypted sync + export — and
  // restore localStorage from it on a fresh device. Runs BEFORE the fetch effect
  // (defined above it) so a synced-in device has its keys back before any relay
  // call; keep() would otherwise mint NEW keys and fail to decrypt. The vaultKey
  // is only ever stored encrypted (app-at-rest AES-GCM + E2E in sync); the relay
  // still never sees it at rest.
  useEffect(() => {
    const NAMES = { userSecret: "stash.relay.userSecret", vaultKey: "stash.relay.vaultKey" };
    const lockOn = !!(settings.lock && settings.lock.enabled);
    const stored = settings.relayKeys || {};
    const next = { ...stored };
    let changed = false;
    Object.keys(NAMES).forEach((k) => {
      let ls = null; try { ls = localStorage.getItem(NAMES[k]); } catch (e) {}
      if (ls && !stored[k]) { next[k] = ls; changed = true; }              // back up a newly-minted local key
    });
    // Custody: install the keys into the provider's MEMORY. With the lock ON
    // this also purges the plaintext localStorage copies — the PIN-encrypted
    // settings.relayKeys becomes the only durable copy (runs post-unlock, so
    // the keys are always available here). Without a lock, behavior is
    // unchanged (localStorage restore for fresh devices).
    if (window.__stashInstallRelayKeys) window.__stashInstallRelayKeys(changed ? next : stored, lockOn);
    if (changed) setSetting("relayKeys", next);
  }, [settings.relayKeys, settings.bankLinks, settings.lock && settings.lock.enabled]);
  // Plaid OAuth return: an OAuth bank (Chase, Capital One…) bounced the whole
  // page to the bank's site and back with ?oauth_state_id=…. Resume Link with
  // the SAME link token plus the redirect URL, finish the exchange, then
  // rebuild the card list from the relay. Lives in Main (not BankConnect) so
  // the return trip works no matter which screen the app lands on.
  useEffect(() => {
    let oauth = false;
    try { oauth = new URLSearchParams(window.location.search).has("oauth_state_id"); } catch (e) {}
    let tok = null;
    try { tok = sessionStorage.getItem("stash.plaid.linkToken"); } catch (e) {}
    const P = window.BankProviderPlaid;
    if (!oauth || !tok || !P) return;
    const done = () => {
      try { sessionStorage.removeItem("stash.plaid.linkToken"); } catch (e) {}
      try { history.replaceState(null, "", window.location.pathname); } catch (e) {}
    };
    loadPlaidSdk().then((Plaid) => {
      const h = Plaid.create({
        token: tok,
        receivedRedirectUri: window.location.href,
        onSuccess: (public_token, metadata) => {
          P.complete({}, { publicToken: public_token, institution: metadata && metadata.institution })
            .then(() => P.listAccounts())
            .then((conns) => {
              if (!Array.isArray(conns)) return;
              setData((d) => {
                const cur = (d.settings && d.settings.bankLinks) || [];
                const bornAt = {};
                cur.forEach((l) => { if (l.connectionId && bornAt[l.connectionId] == null) bornAt[l.connectionId] = l.connectedAt; });
                const out = [];   // server list is authoritative; demo/mock links are gone
                conns.forEach((c) => {
                  const groups = (c.institutions && c.institutions.length) ? c.institutions : [];
                  groups.forEach((g, i) => out.push({
                    id: c.connectionId + (groups.length > 1 ? "::" + i : ""), connectionId: c.connectionId,
                    provider: c.provider || "plaid", readOnly: c.readOnly !== false,
                    institution: g.institution, accounts: g.accounts || [], connectedAt: bornAt[c.connectionId] || Date.now(),
                  }));
                });
                return { ...d, settings: { ...d.settings, bankLinks: out } };
              });
            })
            .catch(() => {})
            .then(done);
        },
        onExit: () => done(),
      });
      h.open();
    }).catch(done);
  }, []);
  // Swipe side-to-side anywhere on a screen to move between the four tabs
  // (Home ⇄ Activity ⇄ Trends ⇄ Settings). Deliberately conservative so it
  // never fights something else that owns horizontal touch: starts within
  // 28px of a screen edge are left to iOS back/forward gestures, and touches
  // that begin inside inputs, sheets, or any horizontally-swiping widget
  // (bubble Swiper, row swipe-to-delete, pickers) are ignored. Fires only on
  // a quick, clearly-horizontal flick — scrolling wins every tie.
  const swipeTabRef = useRef(tab);
  useEffect(() => { swipeTabRef.current = tab; }, [tab]);
  useEffect(() => {
    const order = ["home", "activity", "trends", "settings"];
    const skip = "input,textarea,select,.swiper,.swipe-track,.swipe-wrap,.sheet,.billprompt-scrim,.lockgate,.bank-pick-grid,.fan,.actbar";
    let sx = 0, sy = 0, t0 = 0, live = false;
    const onStart = (e) => {
      live = false;
      if (!e.touches || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return;
      if (e.target && e.target.closest && e.target.closest(skip)) return;
      sx = t.clientX; sy = t.clientY; t0 = Date.now(); live = true;
    };
    const onEnd = (e) => {
      if (!live) return;
      live = false;
      const t = e.changedTouches && e.changedTouches[0];
      if (!t || Date.now() - t0 > 600) return;
      const dx = t.clientX - sx, dy = t.clientY - sy;
      if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 2) return;
      const i = order.indexOf(swipeTabRef.current);
      if (i < 0) return;
      const next = order[i + (dx < 0 ? 1 : -1)];
      if (next) { buzz(6); setTab(next); }
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
    };
  }, []);
  // Reconcile connections against the relay: the server (KV) is the source of
  // truth for which relay banks are linked. On load we rebuild the simplefin/
  // plaid cards to exactly match the server list — ADDS ones missing locally
  // (reinstall/cleared device/UI hiccup) and REMOVES stale/duplicate ones the
  // server no longer has (e.g. an old SimpleFIN connection superseded by a new
  // setup token). Mock cards are untouched; the per-connection self-heal fetch
  // then freshens each surviving connection's account list. Only runs on a real
  // response (errors leave cards as-is).
  useEffect(() => {
    const P = window.BankProviderRelay;
    if (!P || !(window.__stashHasRelayId && window.__stashHasRelayId())) return;
    let live = true;
    P.listAccounts().then((conns) => {
      if (!live || !Array.isArray(conns)) return;
      const cur = settings.bankLinks || [];
      const bornAt = {};
      cur.forEach((l) => { if (l.connectionId && bornAt[l.connectionId] == null) bornAt[l.connectionId] = l.connectedAt; });
      const out = [];   // server list is authoritative; demo/mock links are gone
      conns.forEach((c) => {
        const groups = (c.institutions && c.institutions.length) ? c.institutions : [];
        groups.forEach((g, i) => out.push({
          id: c.connectionId + (groups.length > 1 ? "::" + i : ""), connectionId: c.connectionId,
          provider: c.provider || "simplefin", readOnly: c.readOnly !== false,
          institution: g.institution, accounts: g.accounts || [], connectedAt: bornAt[c.connectionId] || Date.now(),
        }));
      });
      if (JSON.stringify(out) !== JSON.stringify(cur)) setSetting("bankLinks", out);
      setServerSeen(true);   // server confirmed the connection list this session
      // Server says ZERO bank connections → any bank-tagged rows still in the
      // ledger are orphans (e.g. resurrected by device sync from a disconnect
      // that predates tombstoning). Purge them WITH tombstones so they stay
      // gone on every device. Manual entries and plan history (no account tag,
      // no sf- prefix) are untouched.
      if (!out.some((l) => l.provider === "simplefin" || l.provider === "plaid")) {
        setData((d) => {
          const isBank = (e) => e && ((typeof e.id === "string" && e.id.indexOf("sf-") === 0) || e.account);
          if (!(d.txns || []).some(isBank) && !(d.income || []).some(isBank) && !Object.keys(d.sfMap || {}).length) return d;
          const remT = [], remI = [];
          const keep = (arr, bag) => (arr || []).filter((e) => { if (isBank(e)) { if (e.id) bag.push(e.id); return false; } return true; });
          const txns = keep(d.txns, remT), income = keep(d.income, remI);
          const settings2 = { ...d.settings };
          delete settings2.bankAnchor; delete settings2.savingsAnchor;
          const deleted = {
            txns: [...((d.deleted || {}).txns || []), ...remT.map(stone)].slice(-1e3),
            income: [...((d.deleted || {}).income || []), ...remI.map(stone)].slice(-1e3)
          };
          return { ...d, settings: settings2, txns, income, sfMap: {}, sfSeen: {}, sfHist: {}, sfShas: {}, deleted };
        });
        setSfBal([]);
      }
    }).catch(() => {});
    return () => { live = false; };
  }, [settings.relayKeys]);
  // Manual refresh: clears the hourly throttle and re-runs the bank fetch.
  const [syncNonce, setSyncNonce] = useState(0);
  const retryRef = useRef({ key: "", n: 0 });   // failed/pending sync auto-retry, capped
  const [bankSyncErr, setBankSyncErr] = useState("");
  const bankSyncNow = () => {
    try { localStorage.removeItem("stash.relay.lastSync"); localStorage.removeItem("stash.relay.lastSyncSig"); } catch (e) {}
    buzz(8);
    setSyncNonce((n) => n + 1);
  };
  // Relay (SimpleFIN) on-demand sync: when the app is open and there are live
  // relay connections, pull transactions + balances and feed them into the SAME
  // inbox state the GitHub SimpleFIN Action uses — so role auto-assignment,
  // silent auto-import, balance anchoring, and bank-truth mode all work
  // unchanged. Fetch happens only while the app is open (the privacy model);
  // the relay can't read anything on its own.
  useEffect(() => {
    // Both SimpleFIN and Plaid connections fetch through the same relay
    // endpoint (the Worker knows which provider each connection is), so one
    // client fetches for both.
    const P = window.BankProviderRelay;
    const conns = [...new Set((settings.bankLinks || []).filter((l) => l.provider === "simplefin" || l.provider === "plaid").map((l) => l.connectionId))];
    if (!P || !conns.length) return;
    // Rate-limit: SimpleFIN caps how often you may pull, so fetch at most ONCE
    // PER HOUR. A persisted timestamp gates it across reloads and re-renders —
    // already-imported transactions/balances stay in the store, so a skipped
    // pull just shows the last sync. A change in the SET of connections (e.g. a
    // bank you just added) bypasses the gate so new banks sync immediately.
    // Stamp BEFORE fetching so a burst of re-renders can't slip extra calls in.
    const HOUR = 36e5;
    const sig = conns.slice().sort().join(",");
    let lastSync = 0, lastSig = "";
    try { lastSync = +localStorage.getItem("stash.relay.lastSync") || 0; lastSig = localStorage.getItem("stash.relay.lastSyncSig") || ""; } catch (e) {}
    // No balance anchor (fresh device, post-cleanup) = the Home numbers are
    // dark until a sync lands — bypass the hourly gate so they heal now.
    const needAnchor = !(settings.bankAnchor && settings.bankAnchor.cents != null);
    if (!needAnchor && sig === lastSig && Date.now() - lastSync < HOUR) return;
    try { localStorage.setItem("stash.relay.lastSync", String(Date.now())); localStorage.setItem("stash.relay.lastSyncSig", sig); } catch (e) {}
    let live = true;
    Promise.all(conns.map((cid) => P.fetchTransactions(cid).then((r) => ({ cid, r })).catch((e) => ({ cid, r: { transactions: [], balances: [], institutions: [] }, err: String(e && e.message || e) }))))
      .then((all) => {
        if (!live) return;
        // Surface fetch failures — a failed pull must never masquerade as a
        // successful sync (the throttle stamp is written before fetching).
        // And a failed or still-preparing pull must NOT stay throttled for an
        // hour: rewind the stamp and retry with backoff (3 tries), so a fresh
        // connection heals itself without a manual "Sync now". Plaid returns
        // "product not ready" for a minute after linking — the relay reports
        // that as {pending:true}, which is progress, not an error.
        const bad = all.find((x) => x.err);
        const pend = !bad && all.some((x) => x.r && x.r.pending);
        if (bad || pend) {
          const key = conns.slice().sort().join(",");
          const rr = retryRef.current;
          if (rr.key !== key) { rr.key = key; rr.n = 0; }
          if (rr.n < 3) {
            try { localStorage.removeItem("stash.relay.lastSync"); } catch (e) {}
            const delay = [7e3, 2e4, 6e4][rr.n]; rr.n += 1;
            setTimeout(() => { if (live) setSyncNonce((n) => n + 1); }, delay);
          }
        } else { retryRef.current = { key: "", n: 0 }; }
        setBankSyncErr(bad ? bad.err : pend ? "__preparing__" : "");
        // Cross-provider dedupe: the SAME account connected through BOTH Plaid
        // and SimpleFIN (matched by mask, else normalized name) must not count
        // twice. Plaid's feed wins (it carries categories); the SimpleFIN copy
        // of that account is dropped — rows, balances, and its slot on the
        // card — before anything merges.
        const provByCid = {};
        (settings.bankLinks || []).forEach((l) => { if (l.connectionId) provByCid[l.connectionId] = l.provider; });
        const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const plaidMask = {}, plaidName = {};
        all.forEach(({ cid, r }) => {
          if (provByCid[cid] !== "plaid") return;
          (r.institutions || []).forEach((g) => (g.accounts || []).forEach((a) => {
            if (a && a.mask) plaidMask[a.mask] = 1;
            if (a && a.name) plaidName[norm(a.name)] = 1;
          }));
        });
        if (Object.keys(plaidMask).length || Object.keys(plaidName).length) {
          all.forEach((one) => {
            if (provByCid[one.cid] === "plaid") return;
            const maskByName = {};
            (one.r.institutions || []).forEach((g) => (g.accounts || []).forEach((a) => { if (a && a.name) maskByName[a.name] = a.mask || null; }));
            const dup = (name) => { const m = maskByName[name]; return !!((m && plaidMask[m]) || plaidName[norm(name)]); };
            one.r = {
              ...one.r,
              transactions: (one.r.transactions || []).filter((t) => !(t && t.account && dup(t.account))),
              balances: (one.r.balances || []).filter((b) => !(b && b.account && dup(b.account))),
              institutions: (one.r.institutions || []).map((g) => ({ ...g, accounts: (g.accounts || []).filter((a) => !(a && a.name && dup(a.name))) })).filter((g) => (g.accounts || []).length),
            };
          });
        }
        const txns = [], bals = [], freshByConn = {};
        all.forEach(({ cid, r }) => {
          (r.transactions || []).forEach((t) => txns.push(t));
          (r.balances || []).forEach((b) => bals.push(b));
          if (r.institutions && r.institutions.length) freshByConn[cid] = r.institutions;
        });
        if (txns.length) setInbox((prev) => {
          const byId = {};
          (prev || []).forEach((r) => { if (r && r.id) byId[r.id] = r; });
          txns.forEach((r) => { if (r && r.id) byId[r.id] = r; });
          return Object.keys(byId).map((k) => byId[k]);
        });
        if (bals.length) setSfBal((prev) => {
          const byAcct = {};
          (prev || []).forEach((b) => { if (b && b.account) byAcct[b.account] = b; });
          bals.forEach((b) => { if (b && b.account) byAcct[b.account] = b; });
          return Object.keys(byAcct).map((k) => byAcct[k]);
        });
        // Self-heal the card list: rebuild simplefin cards from the live
        // institution grouping so a bank whose data appears later shows up
        // (and account lists stay current). Only write if something changed.
        if (Object.keys(freshByConn).length) {
          const cur = settings.bankLinks || [];
          const out = [], handled = {};
          cur.forEach((l) => {
            if ((l.provider === "simplefin" || l.provider === "plaid") && freshByConn[l.connectionId]) {
              if (handled[l.connectionId]) return;
              handled[l.connectionId] = 1;
              const groups = freshByConn[l.connectionId];
              groups.forEach((g, i) => out.push({
                id: l.connectionId + (groups.length > 1 ? "::" + i : ""), connectionId: l.connectionId,
                provider: l.provider, readOnly: true, institution: g.institution, accounts: g.accounts || [],
                connectedAt: l.connectedAt || Date.now(),
              }));
            } else out.push(l);
          });
          if (JSON.stringify(out) !== JSON.stringify(cur)) setSetting("bankLinks", out);
        }
      });
    return () => { live = false; };
  }, [settings.bankLinks, syncNonce]);
  const inboxNew = useMemo(() => {
    if (!inbox || !inbox.length) return [];
    const seen = data.sfSeen || {};
    const roles = data.sfMap || {};
    // savings/ignored accounts contribute their BALANCE only — offering
    // their transactions would double-count transfers.
    // PENDING rows are held back on purpose: a pending charge can change its
    // amount or its id when it posts (double-counting), or be dropped entirely
    // (a hotel/gas hold that never clears → a phantom charge). We wait for the
    // posted row. Balance-delta auto-ledger still reflects the held funds.
    // Rows from accounts that belong to no CURRENT connection are never
    // offered — stale/disconnected-account leftovers must not re-import.
    const liveNames = {};
    (settings.bankLinks || []).forEach((l) => { if (l.provider === "simplefin" || l.provider === "plaid") (l.accounts || []).forEach((a) => { if (a && a.name) liveNames[a.name] = 1; }); });
    const gateLive = Object.keys(liveNames).length > 0;
    return inbox.filter((r) => r && r.id && r.date && r.cents > 0 && !r.pending && (!gateLive || !r.account || liveNames[r.account]) && roles[r.account] !== "save" && roles[r.account] !== "ignore" && roles[r.account] !== "credit" && !seen["sf-" + r.id] && !txnsRaw.some((t) => t.id === "sf-" + r.id) && !incomeRaw.some((e) => e.id === "sf-" + r.id));
  }, [inbox, data.sfSeen, data.sfMap, txnsRaw, incomeRaw, settings.bankLinks]);
  // zero-touch: new accounts assign their own role by name (savings-ish
  // names, e.g. "Chime Savings"/"Fidelity", pool into Savings; the rest is
  // In the bank), then bank-role rows auto-import with guessed categories
  // and transfer detection. Data flows in silently; goals, plans, and
  // settings stay human. Everything imported remains editable in Activity,
  // and roles can be overridden in Settings.
  useEffect(() => {
    const known = data.sfMap || {};
    // Only assign roles for accounts that belong to a CURRENT connection —
    // lingering inbox rows from stale/disconnected accounts must not
    // resurrect their roles (that re-opens the door the sweep just closed).
    const liveNames = {};
    (settings.bankLinks || []).forEach((l) => { if (l.provider === "simplefin" || l.provider === "plaid") (l.accounts || []).forEach((a) => { if (a && a.name) liveNames[a.name] = 1; }); });
    const gateLive = Object.keys(liveNames).length > 0;
    const names = {};
    (sfBal || []).forEach((b) => { if (b && b.account) names[b.account] = 1; });
    (inbox || []).forEach((r) => { if (r && r.account) names[r.account] = 1; });
    const adds = {};
    Object.keys(names).forEach((a) => {
      if (gateLive && !liveNames[a]) return;
      // Only spendable cash/checking counts as "In the bank". Loans/mortgages
      // are liabilities (ignore); credit cards are their own bucket; savings,
      // money-market, CD, and investment/retirement accounts pool into Savings.
      // the live connection's own typing (worker plaidKind: credit/save/bank)
      // beats name guessing — Plaid names every Chime account "Chime account",
      // so names alone can't tell the Credit Builder from checking.
      const kindByName = {};
      (settings.bankLinks || []).forEach((l) => (l.accounts || []).forEach((ac) => { if (ac && ac.name && ac.kind) kindByName[ac.name] = ac.kind; }));
      if (!known[a]) adds[a] =
        kindByName[a] === "credit" ? "credit"
        : kindByName[a] === "save" ? "save"
        : /\b(loan|mortgage|student|heloc|auto\s*loan)\b/i.test(a) ? "ignore"
        : /credit|builder/i.test(a) ? "credit"
        : /saving|money\s*market|money\s*mkt|\bmmkt\b|\bcd\b|fidelity|invest|brokerage|\b401k?\b|\bira\b|roth|\bhsa\b|retire|vanguard/i.test(a) ? "save"
        : "bank";
    });
    if (Object.keys(adds).length) {
      setData((d) => ({ ...d, sfMap: { ...d.sfMap || {}, ...adds } }));
      return;
    }
    if (!inboxNew.length) return;
    const R = window.BudgetReceipt;
    // Plaid's personal-finance category (pfc) names the movement directly, so
    // it flags transfers reliably in BOTH directions (money leaving OR entering
    // the account) — a self-transfer counted as income would otherwise inflate
    // deposits. SimpleFIN has no category: fall back to conservative label
    // matching on the spend side only (never reclassify a deposit as a transfer
    // from its label alone — that risks silently dropping a real paycheck).
    // pfc → app category is only a FALLBACK behind merchant matching, which is
    // usually more specific (e.g. a grocery store → gro, not just FOOD_AND_DRINK).
    // LOAN_PAYMENTS (card/loan payments) are SPENDING in this app's model —
    // money that left your life — so they map to bills, not transfer.
    const PFC_CAT = { FOOD_AND_DRINK: "dine", TRANSPORTATION: "trans", TRAVEL: "vac", RENT_AND_UTILITIES: "util", LOAN_PAYMENTS: "bills" };
    importInbox(inboxNew.map((r) => {
      const pfc = String(r.pfc || "");
      const xferPfc = /^(TRANSFER_IN|TRANSFER_OUT)/.test(pfc);
      const xv = (data.xferMap || {})[normXfer(r.label)];
      // Rules, strongest first: (1) the user's learned classification;
      // (2) SAVE-hints — round-ups/auto-saves count as OUT but route to the
      // savings category; (3) SPEND-hints — P2P to people, ATM/withdrawals,
      // direct-debit/ACH pulls, card payments are spending even when Plaid or
      // the label says "transfer"; (4) PFC/label transfer detection.
      // Chime Credit Builder's internal monthly sweep ("Card Payment from
      // Secured Account") is the card paying itself from the secured deposit —
      // that money already left checking as funding transfers. Never spending.
      const securedSweep = /payment from secured/i.test(r.label || "");
      const spendHint = !securedSweep && /\b(zelle|venmo|cash ?app|paypal|apple cash|pay anyone|pay friends|western union|moneygram|atm|withdrawal|withdraw|cash out|direct debit|ach debit|dda debit|bill ?pay|credit builder|card payment|credit card|secured card)\b/i.test(r.label || "");
      const saveHint = r.kind === "spend" && /\b(round ?up|save when you get paid|auto ?save)\b|transfer to .*sav/i.test(r.label || "");
      const isXfer = xv ? xv === "transfer"
        : securedSweep ? true
        : (r.kind === "spend"
          ? (!spendHint && !saveHint && (xferPfc || /\b(transfer|xfer|to checking|internal transfer|wire transfer|fidelity|vanguard|robinhood|coinbase)\b/i.test(r.label || "")))
          : (xferPfc || /\b(transfer|xfer)\b/i.test(r.label || "")));
      const kind = isXfer ? "transfer" : r.kind;
      const savC = (categories.find((c) => c.class === "SAVING") || {}).id;
      const cat = kind === "spend" ? (saveHint && savC ? savC : (R && R.guessCategory(r.label, categories, merchantMap) || (categories.some((c) => c.id === PFC_CAT[pfc]) ? PFC_CAT[pfc] : "") || "")) : "";
      return { ...r, kind, categoryId: cat };
    }), []);
  }, [sfBal, inbox, inboxNew, data.sfMap, settings.bankLinks]);
  // source-of-truth: mapped balances auto-apply as anchors whenever the
  // bank reports something newer than what we hold
  useEffect(() => {
    if (!sfBal || !sfBal.length) return;
    const roles = data.sfMap || {};
    // Only count accounts that are STILL connected (present in a current
    // bankLink). Disconnecting a bank drops its accounts here, so the anchor
    // falls to reflect what's actually linked. Names come from the same relay
    // account, so they match.
    const live = {};
    (settings.bankLinks || []).forEach((l) => (l.accounts || []).forEach((a) => { if (a && a.name) live[a.name] = 1; }));
    const gate = Object.keys(live).length > 0;
    let bank = 0, bankTs = 0, haveBank = false;
    let save = 0, saveTs = 0, haveSave = false;
    sfBal.forEach((b) => {
      if (!b || !b.account) return;
      if (gate && !live[b.account]) return; // skip disconnected accounts
      const cents = C.parseDollars(String(b.balance));
      if (cents == null) return;
      const ts = (+b.date || 0) * 1000;
      if (roles[b.account] === "bank") { haveBank = true; bank += cents; bankTs = Math.max(bankTs, ts); }
      if (roles[b.account] === "save") { haveSave = true; save += cents; saveTs = Math.max(saveTs, ts); }
    });
    const iso = (ts) => {
      const dd = new Date(ts), p = (n) => String(n).padStart(2, "0");
      return dd.getFullYear() + "-" + p(dd.getMonth() + 1) + "-" + p(dd.getDate());
    };
    const curB = settings.bankAnchor || {}, curS = settings.savingsAnchor || {};
    // update on a newer reading OR when the live total changed (e.g. a
    // disconnect lowered it) — so the balance never stays stuck high.
    const upB = haveBank && (bankTs > (curB._ts || 0) || bank !== curB.cents);
    const upS = haveSave && (saveTs > (curS._ts || 0) || save !== curS.cents);
    if (!upB && !upS) return;
    setData((d) => ({ ...d, settings: {
      ...d.settings,
      ...upB ? { bankAnchor: { cents: bank, asOf: iso(bankTs || Date.now()), _ts: Math.max(bankTs, (curB._ts || 0)) } } : {},
      ...upS ? { savingsAnchor: { cents: save, asOf: iso(saveTs || Date.now()), _ts: Math.max(saveTs, (curS._ts || 0)) } } : {}
    } }));
  }, [sfBal, data.sfMap, settings.bankLinks, settings.bankAnchor, settings.savingsAnchor, setData]);
  // Balance history: each nightly pull is a commit — git history of the
  // inbox file is a day-by-day balance series. Ingest unseen commits into
  // data.sfHist { "YYYY-MM-DD": { bank, save } } (synced, capped).
  useEffect(() => {
    if (!syncCfg || !syncCfg.enabled || !syncCfg.repo || !syncCfg.token) return;
    const roles = data.sfMap || {};
    if (!Object.keys(roles).length) return;
    let live = true;
    const H = { "Authorization": "Bearer " + syncCfg.token, "Accept": "application/vnd.github+json" };
    const iso = (ts) => {
      const dd = new Date(ts), p = (n) => String(n).padStart(2, "0");
      return dd.getFullYear() + "-" + p(dd.getMonth() + 1) + "-" + p(dd.getDate());
    };
    fetch("https://api.github.com/repos/" + syncCfg.repo + "/commits?path=simplefin-inbox.json&per_page=40", { headers: H }).then((r) => r.ok ? r.json() : []).then((commits) => {
      if (!live || !Array.isArray(commits)) return;
      const seen = data.sfShas || {};
      const todo = commits.filter((c) => c && c.sha && !seen[c.sha]).slice(0, 12);
      if (!todo.length) return;
      return Promise.all(todo.map((c) => fetch("https://api.github.com/repos/" + syncCfg.repo + "/contents/simplefin-inbox.json?ref=" + c.sha, { headers: H }).then((r) => r.ok ? r.json() : null).then((j) => {
        if (!j || !j.content) return null;
        try {
          return { sha: c.sha, parsed: JSON.parse(atob(j.content.replace(/\n/g, ""))) };
        } catch (e) {
          return null;
        }
      }).catch(() => null))).then((list) => {
        if (!live) return;
        const hist = {}, shas = {};
        (list || []).forEach((it) => {
          if (!it) return;
          shas[it.sha] = 1;
          let bank = 0, save = 0, ts = 0, hb = false, hs = false;
          (it.parsed.balances || []).forEach((b) => {
            if (!b || !b.account) return;
            const cents = C.parseDollars(String(b.balance));
            if (cents == null) return;
            ts = Math.max(ts, (+b.date || 0) * 1000);
            if (roles[b.account] === "bank") { hb = true; bank += cents; }
            if (roles[b.account] === "save") { hs = true; save += cents; }
          });
          if (ts && (hb || hs)) {
            const day = iso(ts);
            if (!hist[day] || ts >= hist[day]._ts) hist[day] = { bank: hb ? bank : null, save: hs ? save : null, _ts: ts };
          }
        });
        if (!Object.keys(shas).length) return;
        setData((d) => {
          const merged = { ...d.sfHist || {}, ...hist };
          const days = Object.keys(merged).sort();
          const keep = {};
          days.slice(-120).forEach((k) => keep[k] = merged[k]);
          return { ...d, sfShas: { ...d.sfShas || {}, ...shas }, sfHist: keep };
        });
      });
    }).catch(() => {
    });
    return () => {
      live = false;
    };
  }, [syncCfg, data.sfMap, data.sfShas, setData]);
  // Auto-ledger: derive each day's spending and deposits from balance
  // deltas. A drop in the bank = that day's spending, categorized from the
  // day's round-up merchants (even split, labeled est.); a rise = a deposit.
  // Derived ids start "sf-" so anchors never double-count them, and a
  // deleted day stays deleted (tombstones honored).
  useEffect(() => {
    const hist = data.sfHist || {};
    const days = Object.keys(hist).sort();
    if (days.length < 2) return;
    const roles = data.sfMap || {};
    const R = window.BudgetReceipt;
    const byDay = {};
    (inbox || []).forEach((r) => {
      if (!r || !r.date || r.kind !== "income" || roles[r.account] === "bank") return;
      const m = /^round ?up from (.+)$/i.exec(r.label || "");
      const o = byDay[r.date] = byDay[r.date] || { merch: [], inflow: 0 };
      o.inflow += r.cents;
      if (m) o.merch.push(m[1].trim());
    });
    const deadTx = (data.deleted || {}).txns || [];
    const deadIn = (data.deleted || {}).income || [];
    const now = Date.now();
    const addT = [], addI = [];
    // this month's materialized bills not yet matched to a real withdrawal
    // (still sitting on the 1st) — largest first, so each aligns to the day
    // its payment actually cleared the balance
    const firstDay = CURRENT_MONTH + "-01";
    const openBills = txnsRaw.filter((t) => String(t.id).startsWith("recbill-") && t.date === firstDay && !t._matched).map((t) => ({ id: t.id, amt: Math.abs(t.amount) })).sort((a, b) => b.amt - a.amt);
    const claimedBill = {}, billUpdates = {};
    for (let k = 1; k < days.length; k++) {
      const day = days[k], prev = days[k - 1];
      if (day >= TODAY) continue;
      if (hist[day].bank == null || hist[prev].bank == null) continue;
      const sid = "sf-d-" + day, iid = "sf-i-" + day;
      if (txnsRaw.some((t) => String(t.id).startsWith(sid)) || incomeRaw.some((e) => e.id === iid)) continue;
      if (deadTx.some((x) => x.startsWith(sid)) || deadIn.some((x) => x.startsWith(iid))) continue;
      const delta = hist[day].bank - hist[prev].bank;
      const dayInfo = byDay[day] || { merch: [], inflow: 0 };
      if (delta < 0) {
        // both truths: whatever's already logged that day explains part of
        // the drop; then match any open bills to THIS withdrawal day so a
        // bill and its bank withdrawal never double-count
        const explained = txnsRaw.reduce((s, t) => !t.isTransfer && t.date === day && !String(t.id).startsWith("sf-d-") && !(String(t.id).startsWith("recbill-") && t.date === firstDay) ? s + Math.abs(t.amount) : s, 0);
        let remaining = Math.max(0, -delta - dayInfo.inflow - explained);
        openBills.forEach((bl) => {
          if (!claimedBill[bl.id] && bl.amt <= remaining + 200) {
            claimedBill[bl.id] = 1;
            billUpdates[bl.id] = day;
            remaining = Math.max(0, remaining - bl.amt);
          }
        });
        const spendC = remaining;
        if (!spendC) continue;
        if (dayInfo.merch.length) {
          const per = Math.floor(spendC / dayInfo.merch.length);
          let rem = spendC - per * dayInfo.merch.length;
          dayInfo.merch.forEach((mName, j) => {
            const cat = R ? R.guessCategory(mName, categories, merchantMap) : null;
            addT.push({ id: sid + "-" + j, date: day, amount: per + (j === 0 ? rem : 0), categoryId: cat || "gen", merchant: mName + " (est.)", _m: now });
          });
        } else {
          addT.push({ id: sid + "-0", date: day, amount: spendC, categoryId: "gen", merchant: "Card spending", _m: now });
        }
      } else if (delta > 0) {
        addI.push({ id: iid, date: day, amount: delta + dayInfo.inflow, source: "Deposit (bank)", _m: now });
      }
    }
    if (!addT.length && !addI.length && !Object.keys(billUpdates).length) return;
    setData((d) => ({ ...d, txns: [...d.txns.map((t) => billUpdates[t.id] ? { ...t, date: billUpdates[t.id], _matched: 1 } : t), ...addT], income: [...d.income, ...addI] }));
  }, [data.sfHist, inbox, txnsRaw, incomeRaw, data.sfMap, categories, merchantMap, setData]);
  const importInbox = (chosen, dismissedIds, mapping) => setData((d) => {
    const txns2 = [...d.txns], income2 = [...d.income];
    const map = { ...d.merchantMap || {} };
    const seen2 = { ...d.sfSeen || {} };
    chosen.forEach((r) => {
      const id = "sf-" + r.id;
      seen2[id] = 1;
      // tag with the source account so disconnecting a bank can remove its data
      if (r.kind === "income") income2.push({ id, date: r.date, amount: r.cents, source: r.label || "Deposit", account: r.account || null, _m: Date.now() });
      else {
        txns2.push({
          id, date: r.date,
          amount: r.kind === "refund" ? -r.cents : r.cents,
          categoryId: r.kind === "transfer" ? null : r.categoryId || "gen",
          merchant: r.label || "",
          account: r.account || null,
          _m: Date.now(),
          ...r.kind === "transfer" ? { isTransfer: 1 } : {}
        });
        if (r.kind !== "transfer") learn(map, r.label, r.categoryId);
      }
    });
    (dismissedIds || []).forEach((rid) => {
      seen2["sf-" + rid] = 1;
    });
    return { ...d, txns: txns2, income: income2, merchantMap: map, sfSeen: seen2, sfMap: { ...d.sfMap || {}, ...mapping || {} } };
  });
  // Disconnect a bank AND remove the income/spending/savings it brought in.
  // Per-account for the accounts that connection covered (tagged at import);
  // if it was the LAST live connection, clear all bank-imported data + anchors
  // so nothing orphaned lingers (also catches older untagged entries).
  const [serverSeen, setServerSeen] = useState(false);
  // Diagnostic report — the month's ledger exactly as the app sees it, with
  // per-row provenance and flags, so "the numbers are wrong" is debuggable
  // against ground truth. Stays on-device unless the user shares it.
  const makeDiag = () => {
    const m = CURRENT_MONTH;
    const L = [];
    L.push("IN MY STASH DIAGNOSTIC · build " + BUILD_ID + " · " + m + " · " + new Date().toISOString());
    const links = (settings.bankLinks || []).map((l) => l.provider + ":" + ((l.accounts || []).map((a) => a.name + (a.mask ? "··" + a.mask : "")).join("/")));
    L.push("connections: " + (links.join(" | ") || "none"));
    L.push("roles: " + JSON.stringify(data.sfMap || {}));
    L.push("anchor: " + JSON.stringify(settings.bankAnchor || null));
    const flg = (x) => [x.isTransfer ? "XFER" : "", x.billCovered ? "COVERED" : "", x.xferExempt ? "PINNED" : ""].filter(Boolean).join(",");
    const row = (x, lab) => "  " + x.date + "  " + (x.amount / 100).toFixed(2).padStart(9) + "  [" + (x.account || (String(x.id).startsWith("rec") ? "PLAN" : "manual")) + "] " + (lab || "") + (x.categoryId ? " cat=" + x.categoryId : "") + (flg(x) ? " {" + flg(x) + "}" : "") + "  id=" + String(x.id).slice(0, 24);
    const inMo = (x) => C.monthOf(x.date) === m;
    const del = data.deleted || {};
    const plainSf = (l) => (l || []).filter((x) => String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0).length;
    L.push("deleted: txns=" + ((del.txns || []).length) + " (plainSf " + plainSf(del.txns) + ") · income=" + ((del.income || []).length) + " (plainSf " + plainSf(del.income) + ")");
    L.push("sfSeen: " + Object.keys(data.sfSeen || {}).length + " · migRecovAt: " + (data.migRecovAt || "never"));
    let thr = "?"; try { thr = (localStorage.getItem("stash.relay.lastSync") || "none") + " sig=" + (localStorage.getItem("stash.relay.lastSyncSig") || "none"); } catch (e) {}
    L.push("throttle: " + thr);
    L.push("lastFetchError: " + (bankSyncErr || "none"));
    L.push("sfBal: " + JSON.stringify((sfBal || []).map((b) => b.account + "=" + b.balance)));
    L.push("inbox: " + ((inbox || []).length) + " rows; first 5:");
    (inbox || []).slice(0, 5).forEach((r) => L.push("  " + JSON.stringify({ id: String(r.id).slice(0, 14), acct: r.account, date: r.date, cents: r.cents, kind: r.kind, pending: !!r.pending, label: String(r.label || "").slice(0, 30) })));
    L.push("xferMap: " + JSON.stringify(data.xferMap || {}));
    L.push("");
    L.push("== INCOME counted (sum feeds 'in') ==");
    let tIn = 0;
    income.filter((e) => inMo(e) && !e.isTransfer).forEach((e) => { tIn += e.amount; L.push(row(e, e.source)); });
    L.push("  TOTAL IN = " + (tIn / 100).toFixed(2));
    L.push("== INCOME excluded as transfers ==");
    income.filter((e) => inMo(e) && e.isTransfer).forEach((e) => L.push(row(e, e.source)));
    L.push("");
    L.push("== OUT counted (sum feeds 'out') ==");
    let tOut = 0;
    txns.filter((t) => inMo(t) && !t.isTransfer && !t.billCovered).forEach((t) => { tOut += t.amount; L.push(row(t, t.merchant)); });
    L.push("  TOTAL OUT = " + (tOut / 100).toFixed(2));
    L.push("== OUT excluded as transfers ==");
    txns.filter((t) => inMo(t) && t.isTransfer).forEach((t) => L.push(row(t, t.merchant)));
    L.push("== plan instances covered by a bank payment ==");
    txns.filter((t) => inMo(t) && t.billCovered).forEach((t) => L.push(row(t, t.merchant)));
    return L.join("\n");
  };
  window.__diagReport = makeDiag;
  const disconnectBank = (link) => {
    const cid = link.connectionId;
    const allLinks = (data.settings && data.settings.bankLinks) || [];
    const names = {};
    allLinks.filter((l) => l.connectionId === cid).forEach((l) => (l.accounts || []).forEach((a) => { if (a && a.name) names[a.name] = 1; }));
    const lastConn = allLinks.filter((l) => l.connectionId !== cid && (l.provider === "simplefin" || l.provider === "plaid")).length === 0;
    const P = window.BankProviderRelay;
    if (P && P.disconnect) P.disconnect(cid).catch(() => {});
    setData((d) => {
      const isBank = (e) => e && typeof e.id === "string" && e.id.indexOf("sf-") === 0;
      const drop = (e) => lastConn ? isBank(e) : (e && e.account && names[e.account]);
      const removedTx = [], removedInc = [];
      const keep = (arr, bag) => (arr || []).filter((e) => { if (drop(e)) { if (e && e.id) bag.push(e.id); return false; } return true; });
      const txns = keep(d.txns, removedTx), income = keep(d.income, removedInc);
      const sfMap = lastConn ? {} : (() => { const m = { ...(d.sfMap || {}) }; Object.keys(names).forEach((n) => delete m[n]); return m; })();
      const sfSeen = { ...(d.sfSeen || {}) }; removedTx.concat(removedInc).forEach((id) => delete sfSeen[id]);
      const settings = { ...d.settings, bankLinks: (d.settings.bankLinks || []).filter((x) => x.connectionId !== cid) };
      if (lastConn) { delete settings.bankAnchor; delete settings.savingsAnchor; }
      // Tombstone every purged row — without these, the E2E device sync merges
      // the other device's copy straight back and the data resurrects.
      const deleted = {
        txns: [...((d.deleted || {}).txns || []), ...removedTx.map(stone)].slice(-1e3),
        income: [...((d.deleted || {}).income || []), ...removedInc.map(stone)].slice(-1e3)
      };
      return { ...d, settings, txns, income, sfMap, sfSeen, deleted };
    });
    setSfBal((prev) => lastConn ? [] : (prev || []).filter((b) => !(b && names[b.account])));
  };
  // RECOVERY (one-shot): an earlier provider-switch purge erased the whole
  // bank history and left merge-proof tombstones that killed every re-import.
  // If the ledger has NO bank-tagged rows but dozens of plain sf- tombstones,
  // clear them (user's own timestamped deletes are kept), clear seen-markers,
  // and force an immediate sync so the feed repopulates. The one row the user
  // deleted by hand (the secured sweep) re-imports as an excluded transfer
  // and can be re-deleted once.
  useEffect(() => {
    // Race-proof + re-armable: the erased state can RECUR (another device's
    // snapshot unions the poisoned tombstones back in), so this never
    // permanently disarms — it fires whenever the erased signature appears,
    // rate-limited so two out-of-date devices can't thrash. No flag is set
    // on healthy skips (the old design disarmed forever if a freshly-fetched
    // row happened to exist at first check — the race that kept one device
    // empty).
    const links = (settings.bankLinks || []).some((l) => l.provider === "simplefin" || l.provider === "plaid");
    if (!links) return;
    const hasBankRows = (data.txns || []).some((e) => e && e.account) || (data.income || []).some((e) => e && e.account);
    const del = data.deleted || {};
    const plainSf = (l) => (l || []).filter((x) => String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0);
    const nT = plainSf(del.txns).length, nI = plainSf(del.income).length;
    if (hasBankRows || nT + nI < 20) return;                      // healthy or not the erased signature — check again next change
    if (Date.now() - (data.migRecovAt || 0) < 90e3) return;        // rate limit re-performs
    try { localStorage.removeItem("stash.relay.lastSync"); localStorage.removeItem("stash.relay.lastSyncSig"); } catch (e) {}
    setData((d) => {
      const keep = (l) => (l || []).filter((x) => !(String(x).indexOf("sf-") === 0 && String(x).indexOf("@") < 0));
      const sfSeen = {};
      Object.keys(d.sfSeen || {}).forEach((k) => { if (k.indexOf("sf-") !== 0) sfSeen[k] = d.sfSeen[k]; });
      return { ...d, migRecovAt: Date.now(), sfSeen, deleted: { txns: keep((d.deleted || {}).txns), income: keep((d.deleted || {}).income) } };
    });
  }, [settings.bankLinks, data.migRecovAt, data.txns, data.income, data.deleted, setData]);
  // Transfer pairing: money moved between YOUR OWN accounts is neither income
  // nor spending. A bank-tagged deposit that matches a bank-tagged withdrawal
  // from a DIFFERENT account (same amount, within 3 days) is a self-transfer —
  // both sides get marked so IN/OUT reflect real earning and real spending.
  // Idempotent: marked rows never re-match, so this settles in one pass.
  useEffect(() => {
    const txs = data.txns || [], inc = data.income || [];
    const markT = {}, markI = {};
    // (a) label pass — bank-tagged rows whose label literally says transfer.
    // Deposits require the word transfer/xfer specifically (paychecks never
    // say that), because the OTHER side of a checking↔savings move is never
    // imported (savings accounts are balance-only) and so can't be paired.
    // Chime MyPay: the advance is borrowing your own paycheck early and the
    // repayment returns it — a wash, not income/spending. (The advance FEE
    // stays real spending.)
    const MYPAY = /\bmypay (advance|repayment)\b/i;
    const IN_XFER = /\b(transfer|xfer)\b/i;
    const OUT_XFER = /\b(transfer|xfer|to checking|internal transfer|wire transfer|fidelity|vanguard|robinhood|coinbase)\b/i;
    // Money that LEAVES your life is spending even when the label says
    // "transfer": P2P payments to other people (Zelle, Venmo, Cash App,
    // Chime Pay Anyone…), cash leaving via ATM/withdrawal, and merchant
    // pulls (direct debit / ACH debit / bill pay).
    const SECURED = /payment from secured/i;   // Chime Credit Builder internal sweep — always a transfer
    const P2P = /\b(zelle|venmo|cash ?app|paypal|apple cash|pay anyone|pay friends|western union|moneygram|atm|withdrawal|withdraw|cash out|direct debit|ach debit|dda debit|bill ?pay|credit builder|card payment|credit card|secured card)\b/i;
    // Round-ups/auto-saves count as OUT, routed to the savings category.
    const SAVE_HINT = /\b(round ?up|save when you get paid|auto ?save)\b|transfer to .*sav/i;
    // The user's learned classifications (xferMap) and per-row pins
    // (xferExempt) beat the regexes in BOTH directions.
    const XM = data.xferMap || {};
    inc.forEach((e) => { if (e && e.account && !e.isTransfer && MYPAY.test(e.source || "") && !/fee/i.test(e.source || "")) markI[e.id] = 1; });
    txs.forEach((t) => { if (t && t.account && !t.isTransfer && MYPAY.test(t.merchant || "") && !/fee/i.test(t.merchant || "")) markT[t.id] = 1; });
    inc.forEach((e) => { if (e && e.account && !e.isTransfer && !e.xferExempt && XM[normXfer(e.source)] !== "keep" && (XM[normXfer(e.source)] === "transfer" || IN_XFER.test(e.source || ""))) markI[e.id] = 1; });
    // The secured sweep is ABSOLUTE — it is never spending, and an accidental
    // "Count it" pin (or a learned keep) must not resurrect it on any device.
    txs.forEach((t) => { if (t && t.account && !t.isTransfer && SECURED.test(t.merchant || "")) markT[t.id] = 1; });
    txs.forEach((t) => { if (t && t.account && !t.isTransfer && !t.xferExempt && !SECURED.test(t.merchant || "") && !SAVE_HINT.test(t.merchant || "") && XM[normXfer(t.merchant)] !== "keep" && (XM[normXfer(t.merchant)] === "transfer" || (OUT_XFER.test(t.merchant || "") && !P2P.test(t.merchant || "")))) markT[t.id] = 1; });
    // HEAL pass — rows the OLD rules wrongly excluded: P2P/withdrawal/card
    // payments un-mark back to spending; round-ups un-mark AND route to the
    // savings category. The user's explicit "transfer" verdict still wins.
    const unmarkT = {}, recatT = {};
    const savCat = (categories.find((c) => c.class === "SAVING") || {}).id;
    txs.forEach((t) => {
      if (!t || !t.account) return;
      const lab = t.merchant || "";
      if (XM[normXfer(lab)] === "transfer") return;
      if (t.xferExempt && t.isTransfer) return;   // pinned AS transfer: leave alone
      const sv = SAVE_HINT.test(lab), sp = P2P.test(lab) && !SECURED.test(lab);
      if (t.isTransfer && (sv || sp)) unmarkT[t.id] = 1;
      if (sv && savCat && t.categoryId !== savCat) recatT[t.id] = savCat;
      else if ((sv || sp) && t.isTransfer && t.categoryId == null && !recatT[t.id]) recatT[t.id] = "gen";
    });
    // (b) pairing pass — a deposit matching a withdrawal from a DIFFERENT
    // account (same amount, within 3 days) is a move between two imported
    // accounts; both sides marked.
    inc.forEach((e) => {
      if (!e || !e.account || e.isTransfer || e.xferExempt || markI[e.id] || !e.date) return;
      const eTime = new Date(e.date + "T12:00").getTime();
      const m = txs.find((t) => t && t.account && t.account !== e.account && !t.isTransfer && !t.xferExempt && !markT[t.id] && !P2P.test(t.merchant || "") && t.amount === e.amount && t.amount > 0 && t.date && Math.abs(new Date(t.date + "T12:00").getTime() - eTime) <= 3 * 864e5);
      if (m) { markT[m.id] = 1; markI[e.id] = 1; }
    });
    if (!Object.keys(markT).length && !Object.keys(markI).length && !Object.keys(unmarkT).length && !Object.keys(recatT).length) return;
    setData((d) => ({
      ...d,
      xferMap: (() => { const m = { ...(d.xferMap || {}) }; Object.keys(m).forEach((k) => { if (SECURED.test(k) && m[k] === "keep") delete m[k]; }); return m; })(),
      txns: d.txns.map((t) => {
        if (markT[t.id]) return { ...t, isTransfer: 1, categoryId: null, xferExempt: 0, _m: Date.now() };
        if (unmarkT[t.id] || recatT[t.id]) return { ...t, ...(unmarkT[t.id] ? { isTransfer: 0 } : {}), ...(recatT[t.id] ? { categoryId: recatT[t.id] } : {}), _m: Date.now() };
        return t;
      }),
      income: d.income.map((e) => markI[e.id] ? { ...e, isTransfer: 1, _m: Date.now() } : e)
    }));
  }, [data.txns, data.income, data.xferMap, setData]);
  // Content dedupe: the SAME real-world transaction imported twice under
  // DIFFERENT ids — e.g. a bank connected via SimpleFIN historically and via
  // Plaid now serves the same feed twice; account NAMES match, so the
  // account-level sweeps rightly keep both copies. Two bank-tagged rows with
  // identical account+date+amount+label are one transaction: keep the first,
  // tombstone the rest (device sync can't resurrect them), and mark the
  // dropped ids seen so the next fetch can't re-offer them. Known tradeoff:
  // a genuine same-day, same-amount, same-merchant double purchase collapses
  // too — far rarer than the dual-provider duplication it cures, and
  // re-addable by hand.
  useEffect(() => {
    // Same account+amount+normalized-label within ±2 days = one transaction.
    // (Exact-date matching missed re-imports whose posted date shifted a day
    // — a Plaid reconnect mints all-new ids and often re-dates rows.)
    const dropT = [], dropI = [];
    const scan = (arr, isInc, bag) => {
      const groups = {};
      (arr || []).forEach((e) => {
        if (!e || !e.account || !e.id || !e.date) return;
        const g = e.account + "|" + e.amount + "|" + normXfer(isInc ? e.source : e.merchant);
        (groups[g] = groups[g] || []).push(e);
      });
      Object.keys(groups).forEach((g) => {
        const rows = groups[g].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : String(a.id) < String(b.id) ? -1 : 1);
        let kept = null;
        rows.forEach((e) => {
          if (kept && Math.abs(new Date(e.date + "T12:00") - new Date(kept.date + "T12:00")) <= 2 * 864e5) { bag.push(e.id); return; }
          kept = e;
        });
      });
    };
    scan(data.txns, false, dropT); scan(data.income, true, dropI);
    if (!dropT.length && !dropI.length) return;
    setData((d) => {
      const dt = {}; dropT.forEach((id) => { dt[id] = 1; });
      const di = {}; dropI.forEach((id) => { di[id] = 1; });
      const sfSeen = { ...(d.sfSeen || {}) };
      dropT.concat(dropI).forEach((id) => { sfSeen[id] = 1; });
      return {
        ...d,
        txns: (d.txns || []).filter((t) => !dt[t.id]),
        income: (d.income || []).filter((e) => !di[e.id]),
        sfSeen,
        deleted: {
          txns: [...((d.deleted || {}).txns || []), ...dropT.map(stone)].slice(-1e3),
          income: [...((d.deleted || {}).income || []), ...dropI.map(stone)].slice(-1e3)
        }
      };
    });
  }, [data.txns, data.income, setData]);
  // Plan-bill reconciliation: a recurring bill you configured ("held back
  // every month") eventually ARRIVES in the bank feed as the real payment —
  // counting both the plan instance and the bank row doubles the month's
  // spending. When a bank-tagged, non-transfer spend row in the same month
  // matches an instance's amount (within $5 or 10%), the instance is marked
  // covered and stops counting — the bank row (real date, real label) is the
  // record. One bank row covers at most one instance; if the real payment
  // never imports (paid from an unconnected account), the plan instance
  // rightly keeps counting.
  useEffect(() => {
    const txs = data.txns || [];
    const insts = txs.filter((t) => t && String(t.id || "").startsWith("recbill-") && !t.billCovered && t.date && t.amount > 0);
    if (!insts.length) return;
    const used = {}, cover = {};
    insts.forEach((bi) => {
      const mo = C.monthOf(bi.date);
      const tol = Math.max(500, Math.round(bi.amount * 0.1));
      let best = null, bestGap = Infinity;
      txs.forEach((t) => {
        if (!t || !t.account || t.isTransfer || t.billCovered || used[t.id] || !t.date || C.monthOf(t.date) !== mo || String(t.id).startsWith("recbill-")) return;
        const gap = Math.abs(t.amount - bi.amount);
        if (gap <= tol && gap < bestGap) { best = t; bestGap = gap; }
      });
      if (best) { used[best.id] = 1; cover[bi.id] = 1; }
    });
    if (!Object.keys(cover).length) return;
    setData((d) => ({ ...d, txns: (d.txns || []).map((t) => cover[t.id] ? { ...t, billCovered: 1, _m: Date.now() } : t) }));
  }, [data.txns, setData]);
  // Ask-log reconciliation: a purchase logged from the verdict ("Log it")
  // arrives AGAIN through the bank feed days later, double-counting it. When
  // a bank-tagged twin shows up (same amount, within 4 days), the bank row is
  // the durable record — it ADOPTS the log's category (the user's stated
  // bucket beats the bank's guess) and the manual log is removed WITH a
  // tombstone so device sync can't resurrect it. The purchase counts once.
  useEffect(() => {
    const txs = data.txns || [];
    const logs = txs.filter((t) => t && typeof t.id === "string" && t.id.charAt(0) === "t" && !t.account && /^Asked · /.test(t.merchant || ""));
    if (!logs.length) return;
    const used = {}, dropIds = {}, recat = {};
    logs.forEach((L) => {
      if (!L.date) return;
      const lTime = new Date(L.date + "T12:00").getTime();
      let best = null, bestGap = Infinity;
      txs.forEach((t) => {
        if (!t || !t.account || t.isTransfer || used[t.id] || t.amount !== L.amount || !t.date) return;
        const gap = Math.abs(new Date(t.date + "T12:00").getTime() - lTime);
        if (gap <= 4 * 864e5 && gap < bestGap) { best = t; bestGap = gap; }
      });
      if (best) { used[best.id] = 1; dropIds[L.id] = 1; if (L.categoryId) recat[best.id] = L.categoryId; }
    });
    if (!Object.keys(dropIds).length) return;
    setData((d) => ({
      ...d,
      txns: (d.txns || []).filter((t) => !dropIds[t.id]).map((t) => recat[t.id] ? { ...t, categoryId: recat[t.id], _m: Date.now() } : t),
      deleted: { ...(d.deleted || {}), txns: [...((d.deleted || {}).txns || []), ...Object.keys(dropIds).map(stone)].slice(-1e3) }
    }));
  }, [data.txns, setData]);
  // Stale-bank sweep: once a LIVE sync has reported (sfBal present), any
  // bank-tagged entries whose account belongs to NO current connection are
  // leftovers — sandbox/demo-era imports, or connections removed before the
  // disconnect-purge existed — and they pollute Trends. Purge them, their
  // roles, and their seen-markers. Manual entries (no account tag) and
  // pre-bank plan history are untouched; a renamed account's history simply
  // re-imports from the feed under its new name. Legacy sfHist (the old
  // GitHub-Action balance series) is cleared too when that path is off,
  // since it can't regenerate and may chart stale balances.
  useEffect(() => {
    const links = (settings.bankLinks || []).filter((l) => l.provider === "simplefin" || l.provider === "plaid");
    if (!links.length) return;
    const live = {};
    links.forEach((l) => (l.accounts || []).forEach((a) => { if (a && a.name) live[a.name] = 1; }));
    if (!Object.keys(live).length) return;
    // Balance-only roles (credit card, savings, ignored): those accounts
    // contribute BALANCES, never ledger rows — a Credit Builder swipe row plus
    // the checking-side funding transfer would count the same dollars twice.
    // Rows from them (old imports, role changes, chaotic early states) are
    // purged with tombstones, permanently — this needs no balance evidence,
    // only the role. Liveness-based purging still waits for a real sync
    // (sfBal) so a half-booted state can't purge a healthy account.
    // liveness evidence: a real balance report OR the server's authoritative
    // connection list from this session's reconcile — either proves the
    // account names in bankLinks are current, so stale-name rows can go.
    const haveFeed = !!(sfBal && sfBal.length) || serverSeen;
    const balOnly = (a) => { const r = (data.sfMap || {})[a]; return r === "credit" || r === "save" || r === "ignore"; };
    // Wholesale-rename guard: a provider switch renames EVERY account (Plaid
    // "Chime account" vs SimpleFIN "Chime account (6921)"). If not a single
    // bank-tagged row matches a live name, this is a rename, not staleness —
    // purging would erase the user's entire history (it did, once). Skip the
    // liveness purge entirely in that case; content-dedupe reconciles the
    // re-imported feed against history instead.
    const anyLiveRow = (data.txns || []).some((e) => e && e.account && live[e.account]) || (data.income || []).some((e) => e && e.account && live[e.account]);
    const hasBankRows = (data.txns || []).some((e) => e && e.account) || (data.income || []).some((e) => e && e.account);
    const wholesaleRename = hasBankRows && !anyLiveRow;
    const stale = (e) => e && e.account && (balOnly(e.account) || (haveFeed && !wholesaleRename && !live[e.account]));
    const staleFeed = (e) => haveFeed && e && e.account && !live[e.account];   // feeds keep balance-only rows (balances/savings feed need them)
    // Shed stale rows from the in-session inbox/balance state too — otherwise
    // the zero-touch importer re-assigns their roles and re-imports exactly
    // what was just purged, and totals flicker in an endless purge/import loop.
    setInbox((prev) => { if (!prev) return prev; const nx = prev.filter((r) => !staleFeed(r)); return nx.length !== prev.length ? nx : prev; });
    setSfBal((prev) => { if (!prev) return prev; const nx = prev.filter((b) => !staleFeed(b)); return nx.length !== prev.length ? nx : prev; });
    setData((d) => {
      const txStale = (d.txns || []).some(stale), inStale = (d.income || []).some(stale);
      const mapStale = Object.keys(d.sfMap || {}).some((k) => !live[k]);
      if (!txStale && !inStale && !mapStale) return d;
      const remT = [], remI = [];
      const keep = (arr, bag) => (arr || []).filter((e) => { if (stale(e)) { if (e.id) bag.push(e.id); return false; } return true; });
      const txns = keep(d.txns, remT), income = keep(d.income, remI);
      const sfMap = {};
      Object.keys(d.sfMap || {}).forEach((k) => { if (live[k]) sfMap[k] = d.sfMap[k]; });
      const sfSeen = { ...(d.sfSeen || {}) };
      remT.concat(remI).forEach((id) => delete sfSeen[id]);
      const dropHist = !(syncCfg && syncCfg.enabled);
      // Tombstone the purge — without these the device sync merges the other
      // device's copy straight back and the stale data resurrects.
      const deleted = {
        txns: [...((d.deleted || {}).txns || []), ...remT.map(stone)].slice(-1e3),
        income: [...((d.deleted || {}).income || []), ...remI.map(stone)].slice(-1e3)
      };
      return { ...d, txns, income, sfMap, sfSeen, deleted, ...(dropHist ? { sfHist: {}, sfShas: {} } : {}) };
    });
  }, [settings.bankLinks, sfBal, syncCfg, data.sfMap, serverSeen, setData]);
  // bank savings activity (round-ups, transfers, interest) — display-only:
  // these are already counted through the savings BALANCE, never re-imported
  const savingsFeed = useMemo(() => {
    const roles = data.sfMap || {};
    return (inbox || []).filter((r) => r && r.id && r.date && roles[r.account] === "save").sort((a, b) => a.date < b.date ? 1 : -1);
  }, [inbox, data.sfMap]);
  const dataMonths = useMemo(() => C.monthsWithData(income, txns), [income, txns]);
  const allMonths = useMemo(() => {
    const set = {};
    dataMonths.forEach((m) => set[m] = 1);
    set[CURRENT_MONTH] = 1;
    return Object.keys(set).sort();
  }, [dataMonths]);
  const [month, setMonth] = useState(CURRENT_MONTH);
  const catById = useMemo(() => {
    const m = {};
    categories.forEach((c) => m[c.id] = c);
    return m;
  }, [categories]);
  const completedMonths = useMemo(() => dataMonths.filter((m) => m < CURRENT_MONTH), [dataMonths]);
  const statsMonths = completedMonths.length ? completedMonths : dataMonths;
  const deposits = useMemo(
    () => statsMonths.map((m) => ({ month: m, cents: C.monthIncome(income, m) })).filter((d) => d.cents > 0),
    [statsMonths, income]
  );
  const baseline = useMemo(
    () => C.baselineIncome(deposits, settings.baselineMethod, settings.manualBaseline),
    [deposits, settings.baselineMethod, settings.manualBaseline]
  );
  const asOf = statsMonths.length ? statsMonths[statsMonths.length - 1] : CURRENT_MONTH;
  const burn = useMemo(
    () => C.spendBurn(txns, categories, statsMonths, asOf),
    [txns, categories, statsMonths, asOf]
  );
  const avgIncome = useMemo(() => C.trailingAverage(deposits, 3), [deposits]);
  const savingIds = useMemo(() => {
    const m = {};
    categories.forEach((c) => {
      if (c.class === "SAVING") m[c.id] = 1;
    });
    return m;
  }, [categories]);
  const savedTotal = useMemo(() => {
    // source-of-truth mode: when a savings anchor exists (auto-set from
    // mapped bank balances, e.g. Fidelity), Saved up = that truth plus any
    // set-asides logged AFTER it — mirroring how availableNow treats the
    // bank anchor. Without one, the original savedStart math applies.
    const anch = settings.savingsAnchor;
    if (anch && anch.cents != null) {
      const after = (t) => !String(t.id || "").startsWith("rec") && !String(t.id || "").startsWith("sf-") && ((t._m || 0) > (anch._ts || 0) || t.date > anch.asOf);
      return anch.cents + txns.reduce((sum, t) => !t.isTransfer && savingIds[t.categoryId] && after(t) ? sum + t.amount : sum, 0);
    }
    return (settings.savedStart || 0) + txns.reduce((sum, t) => !t.isTransfer && savingIds[t.categoryId] ? sum + t.amount : sum, 0);
  }, [txns, savingIds, settings.savedStart, settings.savingsAnchor]);
  const anchor = settings.bankAnchor;
  const availableNow = useMemo(() => {
    if (!anchor) return null;
    // both truths: start from the synced Chime balance, then adjust by the
    // manual entries you've logged SINCE that sync. The next daily sync
    // resets the anchor (newer _ts), so those entries stop adjusting once
    // they're baked into the real balance — no drift, no double-count.
    // rec* (plan entries) and sf-* (bank-imported rows) never adjust the
    // anchor: the first are plans, the second are already IN the balance
    const affects = (x) => !String(x.id || "").startsWith("rec") && !String(x.id || "").startsWith("sf-") && ((x._m || 0) > (anchor._ts || 0) || x.date > anchor.asOf);
    const inflow = income.reduce((sum, e) => affects(e) ? sum + e.amount : sum, 0);
    const outflow = txns.reduce((sum, t) => !t.isTransfer && affects(t) ? sum + t.amount : sum, 0);
    return anchor.cents + inflow - outflow;
  }, [anchor, income, txns]);
  const totalCushion = (availableNow != null ? availableNow : settings.liquidCushion) + savedTotal;
  // "Safety net — if income stopped": how many months your cushion (bank +
  // savings) would cover real spending. Honest cushion ÷ average monthly spend
  // — nothing else. (The old safetyNetMonths shrank this by your current income
  // and your savings goal, which contradicts the label: income is irrelevant
  // once it stops, and a goal shouldn't change how much runway you actually
  // have. The verdict engine keeps its own goal-aware logic separately.)
  const runway = burn > 0 ? totalCushion / burn : (totalCushion > 0 ? Infinity : 0);
  const suggestions = useMemo(() => {
    const months3 = C.trailingMonths(statsMonths, asOf, 3);
    const weights = {};
    categories.forEach((cat) => {
      weights[cat.id] = months3.length ? Math.round(months3.reduce((s, m) => s + C.spentForEnvelope(txns, m, cat.id), 0) / months3.length) : 0;
    });
    const ratios = runway >= settings.targetRunway ? { need: 0.5, want: 0.3, save: 0.2 } : { need: 0.55, want: 0.25, save: 0.2 };
    return { alloc: C.allocate(baseline.value, ratios, categories, weights), ratios };
  }, [statsMonths, asOf, categories, txns, baseline.value, runway, settings.targetRunway]);
  const planned = useCallback((catId) => {
    const o = overrides[month];
    if (o && o[catId] != null) return o[catId];
    return suggestions.alloc[catId] || 0;
  }, [overrides, month, suggestions]);
  // Home is a "now" screen: it always reflects the CURRENT month, even if a
  // past month is selected in Trends/Activity (those tabs keep their selection).
  const homeActive = tab === "home" || (simpleMode && (tab === "budget" || tab === "funds"));
  const effMonth = homeActive ? CURRENT_MONTH : month;
  const monthIncomeC = C.monthIncome(income, effMonth);
  const monthSpendC = C.monthSpend(txns, effMonth);
  const monthNet = monthIncomeC - monthSpendC;
  const uncat = C.uncategorizedTotal(txns, effMonth);
  const plannedTotal = categories.reduce((s, cat) => s + planned(cat.id), 0);
  const unassigned = baseline.value - plannedTotal;
  const setPlanned = (catId, str) => {
    const cents = C.parseDollars(str);
    if (cents == null) return;
    setData((d) => {
      const o = { ...d.overrides || {} };
      o[month] = { ...o[month] || {}, [catId]: cents };
      return { ...d, overrides: o };
    });
  };
  const learn = (map, label, catId) => {
    const key = window.BudgetReceipt ? window.BudgetReceipt.normMerchant(label) : "";
    if (key && catId && Object.keys(map).length < 500) map[key] = catId;
    return map;
  };
  const addTxn = (t) => {
    const cents = C.parseDollars(t.amount);
    if (cents == null || !t.date) return false;
    setData((d) => ({
      ...d,
      merchantMap: learn({ ...d.merchantMap || {} }, t.merchant, t.categoryId),
      txns: [...d.txns, {
        id: "t" + Date.now() + Math.floor(Math.random() * 1e4),
        date: t.date,
        amount: cents,
        categoryId: t.categoryId || null,
        merchant: t.merchant || "",
        _m: Date.now()
      }]
    }));
    return true;
  };
  const addBatch = (rows, dateISO) => {
    setData((d) => {
      const txns2 = [...d.txns], income2 = [...d.income];
      const map = { ...d.merchantMap || {} };
      rows.forEach((r, i) => {
        if (r.kind === "income") {
          income2.push({ id: "i" + Date.now() + i, date: dateISO, amount: r.cents, source: r.label, _m: Date.now() });
        } else {
          const amount = r.kind === "refund" ? -r.cents : r.cents;
          txns2.push({
            id: "t" + Date.now() + i,
            date: dateISO,
            amount,
            categoryId: r.categoryId || null,
            merchant: r.label,
            _m: Date.now()
          });
          learn(map, r.label, r.categoryId);
        }
      });
      return { ...d, txns: txns2, income: income2, merchantMap: map };
    });
    return true;
  };
  const addIncome = (t) => {
    const cents = C.parseDollars(t.amount);
    if (cents == null || cents <= 0 || !t.date) return false;
    setData((d) => ({ ...d, income: [...d.income, {
      id: "i" + Date.now() + Math.floor(Math.random() * 1e4),
      date: t.date,
      amount: cents,
      source: t.merchant || "Deposit",
      _m: Date.now()
    }] }));
    return true;
  };
  // Every tombstone carries its timestamp. Plain (unstamped) sf- tombstones
  // are a retired, poisonous class: mass-written by old purge bugs, they
  // erased and kept re-erasing the ledger through sync. mergeData scrubs
  // them; stamped ones (all new deletes) are honored forever.
  const stone = (id) => id + "@" + Date.now();
  const deleteTxn = (txnId) => {
    const entry = txns.find((t) => t.id === txnId) || txnsRaw.find((t) => t.id === txnId);
    const tomb = stone(txnId);
    if (entry) { setBulkPrompt(null); setUndoItem({ kind: "txn", entry, tomb, label: entry.merchant || "Entry" }); }
    setData((d) => ({
      ...d,
      txns: d.txns.filter((t) => t.id !== txnId),
      deleted: {
        txns: [...(d.deleted || {}).txns || [], tomb].slice(-1e3),
        income: (d.deleted || {}).income || []
      }
    }));
  };
  const deleteIncome = (incId) => {
    const entry = income.find((e) => e.id === incId) || incomeRaw.find((e) => e.id === incId);
    const tomb = stone(incId);
    if (entry) { setBulkPrompt(null); setUndoItem({ kind: "income", entry, tomb, label: entry.source || "Deposit" }); }
    setData((d) => ({
      ...d,
      income: d.income.filter((e) => e.id !== incId),
      deleted: {
        txns: (d.deleted || {}).txns || [],
        income: [...(d.deleted || {}).income || [], tomb].slice(-1e3)
      }
    }));
  };
  // Reclassify a deposit/withdrawal the transfer detector mis-sorted — and
  // LEARN the label so every future import of that pattern lands right
  // (bank label conventions vary too much for regexes alone; the user's word
  // is authoritative). xferExempt pins the row so the detector never re-marks.
  const reclassIncome = (id, asIncome) => {
    buzz(8);
    setData((d) => {
      const e = (d.income || []).find((x) => x.id === id);
      const key = e && normXfer(e.source);
      return {
        ...d,
        income: (d.income || []).map((x) => x.id === id ? { ...x, isTransfer: asIncome ? 0 : 1, xferExempt: 1, _m: Date.now() } : x),
        ...(key ? { xferMap: { ...(d.xferMap || {}), [key]: asIncome ? "keep" : "transfer" } } : {})
      };
    });
  };
  const reclassTxn = (id, asSpend) => {
    buzz(8);
    setData((d) => {
      const t = (d.txns || []).find((x) => x.id === id);
      const key = t && normXfer(t.merchant);
      // Counting a savings-bound move ("Transfer to Chime Savings", round-ups)
      // registers it as a SET-ASIDE — money out, routed to the savings
      // category — so it shows under Savings, not General.
      const savC = ((d.categories || []).find((c) => c.class === "SAVING") || {}).id;
      const savBound = t && /\b(sav(e|ing|ings)?|round ?up)\b/i.test(t.merchant || "");
      const newCat = asSpend ? (savBound && savC ? savC : (t && t.categoryId != null ? t.categoryId : "gen")) : null;
      return {
        ...d,
        txns: (d.txns || []).map((x) => x.id === id ? { ...x, isTransfer: asSpend ? 0 : 1, xferExempt: 1, ...(asSpend ? { categoryId: newCat } : {}), _m: Date.now() } : x),
        ...(key ? { xferMap: { ...(d.xferMap || {}), [key]: asSpend ? "keep" : "transfer" } } : {})
      };
    });
  };
  const restoreUndo = () => {
    const u = undoItem;
    setUndoItem(null);
    if (!u) return;
    setData((d) => {
      const del = d.deleted || { txns: [], income: [] };
      if (u.kind === "income") {
        if (d.income.some((e) => e.id === u.entry.id)) return d;
        return { ...d, income: [...d.income, u.entry], deleted: { txns: del.txns || [], income: (del.income || []).filter((x) => x !== u.tomb) } };
      }
      if (d.txns.some((t) => t.id === u.entry.id)) return d;
      return { ...d, txns: [...d.txns, u.entry], deleted: { txns: (del.txns || []).filter((x) => x !== u.tomb), income: del.income || [] } };
    });
  };
  const normM = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const recategorize = (txnId, catId) => {
    const txn = txns.find((t) => t.id === txnId) || txnsRaw.find((t) => t.id === txnId);
    const merchant = txn ? txn.merchant || "" : "";
    const nm = normM(merchant);
    setData((d) => ({
      ...d,
      merchantMap: txn ? learn({ ...d.merchantMap || {} }, merchant, catId) : d.merchantMap,
      txns: d.txns.map((t) => t.id === txnId ? { ...t, categoryId: catId || null, _m: Date.now() } : t)
    }));
    // offer to apply this category to the merchant's OTHER transactions.
    // match by normalized name (trim/case/whitespace) so near-identical
    // labels — e.g. repeated "Round Up to Savings" — are caught.
    if (nm && catId) {
      const others = txns.filter((t) => t.id !== txnId && normM(t.merchant) === nm && t.categoryId !== catId);
      setUndoItem(null);
      setBulkPrompt(others.length ? { merchant, nm, catId, count: others.length } : null);
    }
  };
  const applyBulk = () => {
    const b = bulkPrompt;
    setBulkPrompt(null);
    if (!b) return;
    setData((d) => ({ ...d, txns: d.txns.map((t) => normM(t.merchant) === b.nm && t.categoryId !== b.catId ? { ...t, categoryId: b.catId, _m: Date.now() } : t) }));
  };
  const setSetting = (key, val) => setData((d) => ({
    ...d,
    settingsTs: Date.now(),
    settings: { ...d.settings, [key]: val }
  }));
  const adjustFund = (fundId, str, sign) => {
    const cents = C.parseDollars(str);
    if (cents == null || cents <= 0) return;
    setData((d) => ({ ...d, sinkingFunds: d.sinkingFunds.map((f) => f.id === fundId ? { ...f, balance: Math.max(0, f.balance + sign * cents) } : f) }));
  };
  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "budget-export.json";
    a.click();
    URL.revokeObjectURL(url);
  };
  const importJSON = (file, onError) => {
    const r = new FileReader();
    r.onload = () => {
      try {
        const parsed = applyMigrations(JSON.parse(r.result));
        if (!validShape(parsed)) throw new Error("shape");
        // A restore is a point-in-time snapshot: keep the backup's own
        // updatedAt so sync arbitrates by true recency, instead of letting an
        // old import pose as the freshest device and clobber a newer synced copy.
        setData({ overrides: {}, ...parsed }, { keepUpdatedAt: true });
        setRev((n) => n + 1);
      } catch (e) {
        if (onError) onError();
        else alert("Couldn't read that file. Your current data is untouched.");
      }
    };
    r.readAsText(file);
  };
  const updateTxn = (id, f) => {
    const cents = C.parseDollars(f.amount);
    if (cents == null || !f.date) return false;
    setData((d) => ({
      ...d,
      merchantMap: learn({ ...d.merchantMap || {} }, f.merchant, f.categoryId),
      txns: d.txns.map((t) => t.id === id ? { ...t, date: f.date, amount: cents, merchant: f.merchant || "", categoryId: f.categoryId || null, _m: Date.now() } : t)
    }));
    return true;
  };
  const updateIncome = (id, f) => {
    const cents = C.parseDollars(f.amount);
    if (cents == null || cents <= 0 || !f.date) return false;
    const isAuto = String(id).startsWith("rec");
    setData((d) => ({
      ...d,
      income: d.income.map((e) => e.id === id ? {
        ...e,
        date: f.date,
        amount: cents,
        source: f.merchant || "Deposit",
        _m: Date.now(),
        ...isAuto ? { ue: 1 } : {}
      } : e)
    }));
    return true;
  };
  const shared = {
    categories,
    catById,
    txns,
    income,
    settings,
    sfMap: data.sfMap || {},
    sinkingFunds,
    month: effMonth,
    setMonth,
    savedTotal,
    totalCushion,
    availableNow,
    allMonths,
    dataMonths,
    planned,
    setPlanned,
    baseline,
    burn,
    runway,
    monthIncomeC,
    monthSpendC,
    monthNet,
    uncat,
    unassigned,
    suggestions,
    setTab,
    recategorize,
    adjustFund,
    rev
  };
  const TABS = simpleMode ? [["home", tr("nav_home"), "home"], ["activity", tr("nav_activity"), "activity"], ["trends", tr("nav_trends"), "trends"], ["settings", tr("nav_settings"), "settings"]] : [
    ["home", "Home", "\u2302"],
    ["budget", "Budget", "\u25A6"],
    ["activity", "Activity", "\u21C5"],
    ["funds", "Funds", "\u25CD"],
    ["settings", "Settings", "\u2699"]
  ];
  const effTab = simpleMode && (tab === "budget" || tab === "funds") ? "home" : tab;
  if (locked && lockRec && lockRec.enabled) return /* @__PURE__ */ React.createElement(LockGate, { lockRec, onUnlock: () => setLocked(false), onForgot: () => { try { localStorage.removeItem("budget:sync:v1"); } catch (e) {} STORE.wipe().finally(() => location.reload()); } });
  if (!settings.onboarded) return /* @__PURE__ */ React.createElement(Onboarding, { settings, setSetting, setTab });
  // Mandatory lock once a real bank (SimpleFIN/Plaid) is connected — the app
  // holds financial data, so it can't be opened without a PIN. Demo/mock
  // connections don't count. Escape is to remove the bank connection.
  const bankConnected = (settings.bankLinks || []).some((l) => l && (l.provider === "simplefin" || l.provider === "plaid"));
  if (bankConnected && !(lockRec && lockRec.enabled)) return /* @__PURE__ */ React.createElement(LockRequired, { data, setSetting, onRemoveBanks: () => setSetting("bankLinks", (settings.bankLinks || []).filter((l) => !(l && (l.provider === "simplefin" || l.provider === "plaid")))) });
  return /* @__PURE__ */ React.createElement("div", { className: "shell" }, /* @__PURE__ */ React.createElement("header", { className: "top" }, /* @__PURE__ */ React.createElement(LogoMark, null)), month !== CURRENT_MONTH && effTab === "trends" && /* @__PURE__ */ React.createElement("button", { className: "backnow", onClick: () => setMonth(CURRENT_MONTH) }, "Viewing ", monthLabel(month), " \xB7 back to ", monthLabel(CURRENT_MONTH), " \u2192"), /* @__PURE__ */ React.createElement("div", { key: effTab, className: "tab-pane" }, effTab === "home" && (simpleMode ? /* @__PURE__ */ React.createElement(SimpleHome, { ...shared, ...{ setSetting, addTxn, addIncome, openAdd: (init) => { setSheetInit(init); setSheetKind("spend"); setSheetOpen(true); } } }) : /* @__PURE__ */ React.createElement(Home, { ...shared })), effTab === "budget" && /* @__PURE__ */ React.createElement(Budget, { ...shared }), effTab === "activity" && /* @__PURE__ */ React.createElement(
    Activity,
    {
      ...shared,
      simpleMode,
      ...{ deleteTxn, deleteIncome, updateTxn, updateIncome, reclassIncome, reclassTxn, bankSyncNow, bankSyncErr, monthIncomeC, monthSpendC, savingsFeed, setSetting },
      view: actView,
      setView: setActView,
      openAdd: () => setSheetOpen(true)
    }
  ), effTab === "trends" && /* @__PURE__ */ React.createElement(Trends, { ...shared, sfHist: data.sfHist || {} }), effTab === "funds" && /* @__PURE__ */ React.createElement(Funds, { ...shared }), effTab === "settings" && /* @__PURE__ */ React.createElement(Settings, { ...shared, simpleMode, data, ...{ setSetting, exportJSON, importJSON, syncCfg, setSyncCfg, syncInfo, runSync, makeDiag }, sfMap: data.sfMap || {}, setSfRole: (acct, role) => setData((d) => ({ ...d, sfMap: { ...d.sfMap || {}, [acct]: role } })), disconnectBank })), (effTab === "home" || effTab === "budget" || effTab === "activity") && /* @__PURE__ */ React.createElement(Fab, { openSheet: (k) => { setSheetKind(k); setSheetOpen(true); } }), sheetOpen &&/* @__PURE__ */ React.createElement(
    AddSheet,
    {
      ...{ month, addTxn, addIncome, addBatch, categories, merchantMap },
      dupCheck: (dkind, cents, dateISO) => {
        const near = (d) => Math.abs((new Date(d + "T12:00") - new Date(dateISO + "T12:00")) / 864e5) <= 1;
        if (dkind === "income") {
          const m = income.find((e) => e.amount === cents && near(e.date));
          return m ? { label: m.source || "Deposit", date: m.date } : null;
        }
        const m = txns.find((t) => !t.isTransfer && Math.abs(t.amount) === cents && near(t.date));
        return m ? { label: m.merchant || "Spending", date: m.date } : null;
      },
      initial: sheetInit,
      initialKind: sheetKind || "income",
      simpleMode,
      close: () => { setSheetOpen(false); setSheetKind(null); setSheetInit(null); }
    }
  ), undoItem && /* @__PURE__ */ React.createElement("div", { className: "undo-toast" }, /* @__PURE__ */ React.createElement("span", { className: "undo-msg" }, "Deleted “", undoItem.label, "”"), /* @__PURE__ */ React.createElement("button", { className: "undo-btn", onClick: restoreUndo }, "Undo")), !undoItem && bulkPrompt && /* @__PURE__ */ React.createElement("div", { className: "undo-toast" }, /* @__PURE__ */ React.createElement("span", { className: "undo-msg" }, "Apply to ", bulkPrompt.count, " more “", bulkPrompt.merchant, "”?"), /* @__PURE__ */ React.createElement("button", { className: "undo-btn", onClick: applyBulk }, "Apply all")), /* @__PURE__ */ React.createElement("nav", { className: "tabbar", "aria-label": "Main" }, /* @__PURE__ */ React.createElement("div", { className: "tabbar-inner" }, TABS.map(([id, label, ic]) => /* @__PURE__ */ React.createElement("button", { key: id, className: "tb" + (effTab === id ? " on" : ""), "aria-current": effTab === id ? "page" : void 0, onClick: () => setTab(id) }, /* @__PURE__ */ React.createElement("span", { className: "tb-ic" }, ICONS[ic] ? ICONS[ic](effTab === id) : ic), /* @__PURE__ */ React.createElement("span", { className: "tb-label" }, label), id === "activity" && uncat !== 0 && !simpleMode ? /* @__PURE__ */ React.createElement("span", { className: "dot" }) : null)))));
}
function Home(p) {
  const {
    categories,
    txns,
    month,
    planned,
    settings,
    burn,
    runway,
    monthNet,
    monthIncomeC,
    monthSpendC,
    uncat,
    sinkingFunds,
    income,
    dataMonths,
    setMonth,
    setTab,
    baseline
  } = p;
  const inProgress = month === CURRENT_MONTH;
  const wants = categories.filter((c) => c.class === "WANT" && !c.archived);
  const wantRows = wants.map((cat) => {
    const pl = planned(cat.id), sp = C.spentForEnvelope(txns, month, cat.id);
    return { cat, planned: pl, spent: sp, left: pl - sp };
  }).filter((r) => r.planned > 0 || r.spent !== 0);
  const wantLeft = wantRows.reduce((s, r) => s + r.left, 0);
  const daysLeft = inProgress ? Math.max(0, C.daysInMonth(month) - +TODAY.slice(8, 10)) : 0;
  const hasBudget = wantRows.length > 0;
  const attention = [];
  if (uncat !== 0) attention.push({
    key: "uncat",
    tone: "warn",
    ic: "\u{1F3F7}",
    title: "Sort " + fmt0(uncat) + " of mystery spending",
    sub: "Unlabeled money can't be budgeted \u2014 tap to fix",
    go: () => setTab("activity")
  });
  sinkingFunds.forEach((f) => {
    const st = C.fundStatus(f, TODAY);
    if (!st.onTrack) attention.push({
      key: f.id,
      tone: "crit",
      ic: "\u23F3",
      title: f.name + " fund is behind",
      sub: "Put in " + money(st.catchUp) + "/mo to be ready in time",
      go: () => setTab("funds")
    });
  });
  if (!inProgress && monthNet < 0) attention.push({
    key: "deficit",
    tone: "crit",
    ic: "\u25BE",
    title: monthLabel(month) + " ended in the red",
    sub: fmt0(-monthNet) + " more went out than came in",
    go: () => setTab("activity")
  });
  if (dataMonths.length === 0) attention.push({
    key: "start",
    tone: "good",
    ic: "\u2726",
    title: "Start by adding your income",
    sub: "Tap + and log a deposit \u2014 everything builds from that",
    go: null
  });
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("h3", null, "Left for fun & extras \xB7 ", monthLabel(month)), /* @__PURE__ */ React.createElement("div", { className: "hero-val" + (wantLeft < 0 ? " overspent" : "") }, hasBudget ? fmt0(wantLeft) : "$0"), /* @__PURE__ */ React.createElement("div", { className: "hero-cap" }, !hasBudget ? "Set a budget to see what's safe to spend." : wantLeft < 0 ? "Over this month's fun budget \u2014 needs aren't counted here." : inProgress ? daysLeft + (daysLeft === 1 ? " day" : " days") + " left in the month" : monthLabel(month) + " is closed"), wantRows.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "want-rows" }, wantRows.map((r) => /* @__PURE__ */ React.createElement(EnvelopeRow, { key: r.cat.id, r, compact: true })))), /* @__PURE__ */ React.createElement(AffordCheck, { ...{ categories, txns, month, planned, settings, burn } }), /* @__PURE__ */ React.createElement("div", { className: "tiles" }, /* @__PURE__ */ React.createElement("div", { className: "tile" }, /* @__PURE__ */ React.createElement("div", { className: "t-label" }, "This month"), /* @__PURE__ */ React.createElement("div", { className: "t-val " + (monthNet > 0 ? "pos" : monthNet < 0 ? "negv" : "") }, monthNet > 0 ? "+" : "", fmt0(monthNet)), /* @__PURE__ */ React.createElement("div", { className: "t-cap" }, fmt0(monthIncomeC), " in \xB7 ", fmt0(monthSpendC), " out")), /* @__PURE__ */ React.createElement("div", { className: "tile" }, /* @__PURE__ */ React.createElement("div", { className: "t-label" }, "Safety net"), /* @__PURE__ */ React.createElement("div", { className: "t-val" }, runway === Infinity ? "\u2014" : runway.toFixed(1) + " mo"), /* @__PURE__ */ React.createElement("div", { className: "t-cap" }, "if income stopped")), /* @__PURE__ */ React.createElement("div", { className: "tile" }, /* @__PURE__ */ React.createElement("div", { className: "t-label" }, "Safe to plan"), /* @__PURE__ */ React.createElement("div", { className: "t-val" }, fmt0(baseline.value)), /* @__PURE__ */ React.createElement("div", { className: "t-cap" }, "per month"))), /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("h3", null, "Needs your attention"), attention.length === 0 && /* @__PURE__ */ React.createElement("div", { className: "attn", style: { cursor: "default" } }, /* @__PURE__ */ React.createElement("div", { className: "a-ic good" }, "\u2713"), /* @__PURE__ */ React.createElement("div", { className: "a-tx" }, /* @__PURE__ */ React.createElement("div", { className: "a-title" }, "All clear"), /* @__PURE__ */ React.createElement("div", { className: "a-sub" }, "Nothing needs a decision right now"))), attention.map((a) => /* @__PURE__ */ React.createElement("button", { key: a.key, className: "attn", onClick: a.go || void 0 }, /* @__PURE__ */ React.createElement("div", { className: "a-ic " + a.tone }, a.ic), /* @__PURE__ */ React.createElement("div", { className: "a-tx" }, /* @__PURE__ */ React.createElement("div", { className: "a-title" }, a.title), /* @__PURE__ */ React.createElement("div", { className: "a-sub" }, a.sub)), a.go && /* @__PURE__ */ React.createElement("span", { className: "chev" }, "\u203A")))), dataMonths.length > 0 && /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("h3", null, "Ahead or behind, month by month"), /* @__PURE__ */ React.createElement(NetChart, { ...{ income, txns, dataMonths, month, setMonth } }), /* @__PURE__ */ React.createElement("div", { className: "chart-note" }, "Money in minus money out. Tap a month to view it.")));
}
function Swiper({ labels, children }) {
  const ref = useRef(null);
  const [idx, setIdx] = useState(0);
  const kids = React.Children.toArray(children);
  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const i = Math.round(el.scrollLeft / el.clientWidth);
    if (i !== idx) setIdx(i);
  };
  const go = (i) => {
    const el = ref.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  };
  return /* @__PURE__ */ React.createElement("div", { className: "swiper" }, /* @__PURE__ */ React.createElement("div", { className: "swipe-track", ref, onScroll }, kids.map((k, i) => /* @__PURE__ */ React.createElement("div", { className: "swipe-cell" + (i === idx ? " cur" : ""), key: i }, k))), /* @__PURE__ */ React.createElement("div", { className: "dots" }, kids.map((k, i) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: i,
      className: "dot" + (i === idx ? " on" : ""),
      "aria-label": labels && labels[i] || "card " + (i + 1),
      onClick: () => go(i)
    }
  ))));
}
function SimpleHome(p) {
  const {
    month,
    monthIncomeC,
    monthSpendC,
    monthNet,
    settings,
    burn,
    runway,
    baseline,
    income,
    txns,
    dataMonths,
    setMonth,
    savedTotal,
    totalCushion,
    availableNow,
    setSetting,
    addTxn
  } = p;
  const dayNum = +TODAY.slice(8, 10);
  const daysInMo = C.daysInMonth(month);
  const daysRemaining = inProgressCalc() ? Math.max(1, daysInMo - dayNum + 1) : 0;
  function inProgressCalc() {
    return month === CURRENT_MONTH;
  }
  const perDay = daysRemaining > 0 && monthNet > 0 ? Math.floor(monthNet / daysRemaining) : null;
  // money until next paycheck: spendable buffer (bank minus your floor)
  // divided across the days until your next check
  const pcSched = (settings.paycheck || {}).schedule || "biweekly";
  const nextPay = C.nextPayday((settings.paycheck || {}).payDate, pcSched, TODAY);
  const daysToPay = C.daysUntil(nextPay, TODAY);
  const floorC = settings.balanceFloor || 0;
  const untilPay = availableNow != null ? Math.max(0, availableNow - floorC) : null;
  const perDayToPay = daysToPay > 0 && untilPay != null ? Math.floor(untilPay / daysToPay) : null;
  const savingIdSet = {};
  (p.categories || []).forEach((c) => {
    if (c.class === "SAVING") savingIdSet[c.id] = 1;
  });
  const variableSpendMTD = txns.reduce((sum, t) => C.monthOf(t.date) === month && !t.isTransfer && !t.billCovered && t.categoryId !== "bills" && !String(t.id || "").startsWith("rec") && !savingIdSet[t.categoryId] ? sum + t.amount : sum, 0);
  const savedMTD = txns.reduce((sum, t) => C.monthOf(t.date) === month && savingIdSet[t.categoryId] ? sum + t.amount : sum, 0);
  const outC = monthSpendC - savedMTD;
  const projectedEnd = inProgressCalc() && dayNum >= 3 ? C.projectMonthEnd(monthNet, variableSpendMTD, dayNum, daysInMo, burn) : null;
  const inProgress = inProgressCalc();
  const daysLeft = inProgress ? Math.max(0, daysInMo - dayNum) : 0;
  const [amt, setAmt] = useState("");
  const [bucket, setBucket] = useState(null);
  const [askFocus, setAskFocus] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const askRef = useRef(null);
  const cents = C.parseDollars(amt.replace(/\.$/, ""));
  const leniency = C.bucketLeniency(bucket);
  // Money owed but not yet spent this month, reserved before we say you can
  // spend. Two sources: (1) manual upcoming/one-off items you enter, still due
  // today-or-later; (2) recurring bills DETECTED automatically from spending
  // you or the bank tag "Bills" — reserve what a typical month still has coming.
  const todayDay = +TODAY.slice(8, 10);
  const commitList = settings.commitments || [];
  const manualMonthly = commitList.reduce((s, c) => s + (c.amount > 0 ? c.amount : 0), 0);
  const manualReserveC = commitList.reduce((s, c) => (c.amount > 0 && (c.dueDay || 1) >= todayDay ? s + c.amount : s), 0);
  const billsInMonth = (m) => txns.reduce((s, t) => (t.categoryId === "bills" && !t.isTransfer && C.monthOf(t.date) === m ? s + t.amount : s), 0);
  const recentBillMonths = (dataMonths || []).filter((m) => m < CURRENT_MONTH).slice(-3);
  const billsTypical = recentBillMonths.length ? Math.round(recentBillMonths.reduce((s, m) => s + billsInMonth(m), 0) / recentBillMonths.length) : 0;
  // subtract bills the user already tracks manually, so they aren't counted twice
  const autoBillsC = Math.max(0, (billsTypical - manualMonthly) - billsInMonth(CURRENT_MONTH));
  const reservedC = manualReserveC + autoBillsC;
  // income stability (1 = steady, 0 = volatile) from deposit history, and a
  // simple trajectory (building vs deficit) — these feed the resilience score Φ.
  const incByMonth = {};
  (income || []).forEach((e) => { const m = C.monthOf(e.date); incByMonth[m] = (incByMonth[m] || 0) + e.amount; });
  const incVals = Object.keys(incByMonth).filter((m) => m < CURRENT_MONTH).map((m) => incByMonth[m]);
  let incStability = 0.7;
  if (incVals.length >= 2) {
    const mean = incVals.reduce((s, x) => s + x, 0) / incVals.length;
    const varc = incVals.reduce((s, x) => s + (x - mean) * (x - mean), 0) / incVals.length;
    incStability = mean > 0 ? Math.max(0, Math.min(1, 1 - Math.sqrt(varc) / mean)) : 0.5;
  }
  const trajectory = monthNet > 0 ? 1 : monthNet < 0 ? -1 : 0;
  // Pay-period horizon: with a payday anchor and a real bank balance, the
  // spend/stash decision asks "does this still leave me okay until my next
  // paycheck?" — the spendable buffer (bank − floor) paced over days-to-payday —
  // instead of the calendar month (whose "rest of month" collapses near the 31st
  // and never matches biweekly checks). Falls back to the month when no payday
  // or bank balance is set. simpleVerdict is horizon-agnostic; only inputs change.
  // Income modes: "paycheck" (default) and "hourly" pace to the next payday;
  // "freelance" has no payday, so the bank buffer is paced across the days
  // left in the month instead — every deposit that lands simply extends it.
  const incomeMode = settings.incomeMode || "paycheck";
  const freelance = incomeMode === "freelance";
  const payHorizon = !freelance && inProgress && !!(nextPay && daysToPay > 0 && untilPay != null);
  const flHorizon = freelance && inProgress && untilPay != null;
  const flDays = Math.max(1, daysRemaining);
  const flPerDay = untilPay != null ? Math.floor(untilPay / flDays) : null;
  const projectedAtPay = payHorizon && dayNum >= 3 ? C.projectMonthEnd(untilPay, variableSpendMTD, dayNum, dayNum + daysToPay, burn) : null;
  const vLeft = flHorizon ? untilPay : payHorizon ? untilPay : monthNet;
  const vProjected = flHorizon ? (dayNum >= 3 ? C.projectMonthEnd(untilPay, variableSpendMTD, dayNum, daysInMo, burn) : null) : payHorizon ? projectedAtPay : projectedEnd;
  const vPerDay = flHorizon ? flPerDay : payHorizon ? perDayToPay : perDay;
  const vCtx = {
    bank: availableNow,
    floor: settings.balanceFloor || 0,
    reserved: reservedC,
    heldManual: availableNow == null ? reservedC : 0,
    cushion: totalCushion,
    burn,
    targetRunway: settings.targetRunway,
    stability: incStability,
    trajectory,
    daysLeft: payHorizon ? daysToPay : (inProgress ? daysRemaining : null)
  };
  const v = cents != null && cents > 0 && bucket ? C.simpleVerdict(cents, vLeft, vProjected, vPerDay, leniency, vCtx) : null;
  const prevVerdict = useRef(null);
  useEffect(() => {
    const cur = v ? v.verdict : null;
    if (cur && cur !== prevVerdict.current && navigator.vibrate) {
      navigator.vibrate(cur === "RED" ? [10, 40, 10] : cur === "AMBER" ? 14 : 8);
    }
    prevVerdict.current = cur;
  }, [v && v.verdict]);
  const periodTail = payHorizon ? "until payday" : "this month";
  const periodDaysN = payHorizon ? daysToPay : daysRemaining;
  // A negative figure never reads as one on a phone (the sign wraps away); say it in words.
  const shortfall = (c) => c < 0 ? money(-c) + " short" : money(c) + " left";
  // Rates and thresholds read as whole dollars, floored so they never overstate.
  const wholeDollars = (c) => fmt0(Math.floor(Math.max(0, c || 0) / 100) * 100);
  const vLeftShown = availableNow == null ? vLeft - reservedC : vLeft;
  // Two rates make the pace actionable: what you're spending per day now
  // (the projection's own rate) and what's left per day for the stretch.
  const paceNow = dayNum >= 3 ? C.paceRate(variableSpendMTD, dayNum, burn) : null;
  const perDayLeft = periodDaysN > 0 && vLeftShown != null ? Math.floor(Math.max(0, vLeftShown) / periodDaysN) : vPerDay;
  const copy = v && {
    bank: {
      ic: "\u2715",
      head: tr("v_stash"),
      sub: (settings.balanceFloor || 0) > 0
        ? "That would drop you to " + money(v.bankAfter || 0) + " \u2014 under the " + money(settings.balanceFloor) + " floor you set."
        : "That's more than what's in the bank \u2014 you have " + money(v.bank || 0) + " right now."
    },
    cushion: {
      ic: "\u2715",
      head: tr("v_stash"),
      sub: "Even your safety net can't cover this \u2014 bank + savings comes to " + money(totalCushion) + "."
    },
    net: {
      ic: "\u25b3",
      head: tr("v_safetynet"),
      sub: "An emergency is what it's for \u2014 you'd have " + money(v.netAfter || 0) + " of cover left" + (v.runwayAfter != null && v.runwayAfter !== Infinity ? " (\u2248 " + v.runwayAfter.toFixed(1) + " mo)" : "") + "."
    },
    dent: {
      ic: "\u25B3",
      head: tr("v_pinch"),
      sub: "It fits your budget, but it drops your safety net below your " + settings.targetRunway + "-month goal."
    },
    squeeze: {
      ic: "\u25B3",
      head: tr("v_pinch"),
      sub: "It fits, but it cuts what you can spend each day from " + wholeDollars(perDayLeft) + " to " + wholeDollars(v.perDayAfter) + " for the " + periodDaysN + " days " + (payHorizon ? "until payday" : "left in " + monthLabel(month)) + "."
    },
    left: {
      ic: "\u2715",
      head: tr("v_stash"),
      sub: "That's more than you have left \u2014 you'd be " + money(-v.leftAfter) + " past " + (payHorizon ? "your buffer until payday" : flHorizon ? "what's in the bank this month" : v.heldManual > 0 ? "what's left after bills held" : "what came in this month") + "."
    },
    pace: {
      ic: "\u2715",
      head: tr("v_stash"),
      sub: (payHorizon ? "It would tip you into the red: " : "It would tip the month into the red: ")
        + (paceNow != null ? "at about " + fmt0(paceNow) + "/day" : "at your pace")
        + (payHorizon ? " you'd be " + shortfall(v.projAfter) + " at payday." : " you'd end " + monthLabel(month) + " " + shortfall(v.projAfter) + ".")
        + (perDayLeft != null ? " Skip it and " + wholeDollars(perDayLeft) + "/day keeps you even." : "")
    },
    mostleft: {
      ic: "\u25B3",
      head: tr("v_pinch"),
      sub: "It's most of what's left \u2014 only " + money(v.leftAfter) + " would remain " + (payHorizon ? "until payday" : "for the rest of " + monthLabel(month)) + "."
    },
    trend: {
      ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
      head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
      sub: (paceNow != null ? "You're spending about " + fmt0(paceNow) + "/day. " + wholeDollars(perDayLeft) + "/day is what's left " + periodTail + ", so even" : "Even")
        + " without this you'd " + (payHorizon ? "be " + shortfall(vProjected == null ? 0 : vProjected) + " at payday." : "end " + monthLabel(month) + " " + shortfall(vProjected == null ? 0 : vProjected) + ".")
    },
    bigday: {
      ic: "\u25B3",
      head: tr("v_pinch"),
      sub: "That's " + (perDayLeft ? Math.round(cents / perDayLeft) : 0) + " days of budget in one go \u2014 about " + wholeDollars(perDayLeft) + "/day is left " + periodTail + "."
    },
    want: {
      ic: "\u25B3",
      head: tr("v_pinch"),
      sub: "That's a big bite of your cash for a want \u2014 you'd have " + money(v.bankAfter || 0) + " left in the bank."
    },
    float: {
      ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
      head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
      sub: "That would leave " + money(v.bankAfter || 0) + " in the bank \u2014 under what next month's bills need."
    },
    reserved: {
      ic: v.verdict === "RED" ? "\u2715" : "\u25B3",
      head: v.verdict === "RED" ? tr("v_stash") : tr("v_need"),
      sub: "This dips into the " + money(v.reservedAfter || 0) + " set aside for bills still due this month \u2014 you'd have " + money(v.bankAfter || 0) + " in the bank."
    },
    ok: {
      ic: "\u2713",
      head: tr("v_spend"),
      sub: (leniency > 1 && cents > (vPerDay || 0) * 3 ? "Essentials get some slack \u2014 you'd have " + money(v.leftAfter) + " left " + periodTail + "." : "You'd still have " + money(v.leftAfter) + " left " + periodTail + ".") + (leniency <= 1 && (settings.savingsGoal || 0) > 0 && savedTotal < settings.savingsGoal ? " Or stash it \u2014 " + money(cents) + " closer to your " + fmt0(settings.savingsGoal) + " goal." : "") + (v.heldManual > 0 ? " That's after " + money(v.heldManual) + " held for bills." : "")
    }
  }[v.reason];
  // Survival stance: say plainly why the answer is firmer than the month math.
  if (copy && v.stance === "survival") {
    if (v.tier === "hard" && v.verdict === "AMBER") copy.sub += " Your safety net is thin right now \u2014 plan for it.";
    else if (v.tier === "soft") copy.sub += " Money's tight this stretch.";
  }
  // The receipt under every answer: the same three numbers each time, so the
  // answer turns into a plan — what's left after this, the pace to hold for
  // the days that remain (days-to-payday lives here now, not on the top
  // card), and the amount that would still get a green answer.
  const rcDays = periodDaysN > 0 ? periodDaysN : null;
  const rcPerDayAfter = v && rcDays ? Math.max(0, Math.floor(v.leftAfter / rcDays)) : null;
  const rcFine = v ? C.maxGreen(vLeft, vProjected, vPerDay, leniency, vCtx, Math.max(cents, vLeft, 0)) : null;
  const rcBucketFor = { emergency: "for an emergency", food: "for food", gas: "for gas", bills: "for bills", general: "for general buys", fun: "for fun" }[bucket] || "";
  const rcPayAmt = (settings.paycheck || {}).amount || 0;
  const rcDaysNote = payHorizon
    ? daysToPay + (daysToPay === 1 ? " day to payday" : " days to payday")
    : rcDays != null ? rcDays + (rcDays === 1 ? " day left in " : " days left in ") + monthLabel(month) : periodTail;
  const rcFineNote = rcFine > 0 ? rcBucketFor
    : payHorizon && rcPayAmt > 0 ? fmt0(rcPayAmt) + " lands in " + daysToPay + (daysToPay === 1 ? " day" : " days")
    : payHorizon ? "until payday" : "this month";
  const receipt = v && /* @__PURE__ */ React.createElement("div", { className: "tilerow receipt", "aria-label": "What this does" },
    /* @__PURE__ */ React.createElement("div", { className: "minitile" }, /* @__PURE__ */ React.createElement("div", { className: "mt-label" }, tr("r_after")), /* @__PURE__ */ React.createElement("div", { className: "mt-val" }, v.leftAfter < 0 ? fmt0(-v.leftAfter) + " short" : wholeDollars(v.leftAfter)), /* @__PURE__ */ React.createElement("div", { className: "mt-note" }, v.leftAfter < 0 ? "past what's left" : "of " + wholeDollars(vLeftShown))),
    /* @__PURE__ */ React.createElement("div", { className: "minitile" }, /* @__PURE__ */ React.createElement("div", { className: "mt-label" }, tr("r_perday")), /* @__PURE__ */ React.createElement("div", { className: "mt-val" }, rcPerDayAfter != null ? wholeDollars(rcPerDayAfter) : "\u2014"), /* @__PURE__ */ React.createElement("div", { className: "mt-note" }, rcDaysNote)),
    /* @__PURE__ */ React.createElement("div", { className: "minitile" }, /* @__PURE__ */ React.createElement("div", { className: "mt-label" }, tr("r_fine")), /* @__PURE__ */ React.createElement("div", { className: "mt-val" }, wholeDollars(rcFine)), /* @__PURE__ */ React.createElement("div", { className: "mt-note" }, rcFineNote)));
  // Close the loop: the verdict becomes an action. GREEN logs the purchase,
  // RED stashes the amount toward the goal instead, AMBER offers both — every
  // answer leaves a mark instead of evaporating.
  const BUCKET_CAT = { emergency: "gen", food: "gro", gas: "trans", bills: "bills", general: "gen", fun: "dine" };
  const logAsk = () => {
    if (!(cents > 0) || !addTxn) return;
    const cat = BUCKET_CAT[bucket] || "gen";
    const bl = (C.SPEND_BUCKETS.find((b) => b.id === bucket) || { label: "Spend" }).label;
    addTxn({ date: TODAY, merchant: "Asked · " + bl, amount: (cents / 100).toFixed(2), categoryId: (p.categories || []).some((c) => c.id === cat) ? cat : "gen" });
    buzz(8); setAmt(""); setBucket(null);
  };
  const stashAsk = () => {
    if (!(cents > 0) || !addTxn) return;
    const sc = (p.categories || []).find((c) => c.class === "SAVING");
    addTxn({ date: TODAY, merchant: "Stashed instead", amount: (cents / 100).toFixed(2), categoryId: sc ? sc.id : null });
    buzz([8, 30, 8]); setAmt(""); setBucket(null);
  };
  const buckets = C.SPEND_BUCKETS;
  // jar levels: savings fills toward the goal; the month's jar drains as
  // spending eats the income (empty + red once overspent)
  const savingsLevel = (settings.savingsGoal || 0) > 0 ? savedTotal / settings.savingsGoal : savedTotal > 0 ? 0.55 : 0;
  const goSet = (grp) => { try { localStorage.setItem("stash.open", grp); } catch (e) {} p.setTab("settings"); };
  // "Make answers real": the onboarding's closing checklist, carried onto Home
  // until each item is done or the person hides it (a synced setting, so it
  // hides on every device).
  const ckItems = [];
  if (!(settings.bankLinks || []).length && availableNow == null && !(monthIncomeC > 0)) ckItems.push({ k: "in", t: "Log your income, or connect a bank", s: "Tap + to log a deposit, or connect a bank so it tracks itself.", go: () => goSet("banks") });
  if ((settings.incomeMode || "paycheck") !== "freelance" && !((settings.paycheck || {}).payDate)) ckItems.push({ k: "pay", t: "Set your payday", s: "Paces every answer to your next check.", go: () => goSet("plan") });
  if (!(settings.commitments || []).length) ckItems.push({ k: "bills", t: "Add your bills", s: "Rent and the must-pays get held back before anything is called safe to spend.", go: () => goSet("bills") });
  if (!(settings.lock && settings.lock.enabled)) ckItems.push({ k: "lock", t: "Turn on a PIN", s: "Keeps balances private if someone picks up your phone.", go: () => goSet("privacy") });
  const checklistCard = !settings.checklistHidden && ckItems.length ? /* @__PURE__ */ React.createElement("section", { className: "card", "aria-label": "Next steps" }, ckItems.map((it) => /* @__PURE__ */ React.createElement("button", { key: it.k, className: "row", style: { display: "block", width: "100%", textAlign: "left", background: "none", border: 0, padding: "9px 0", cursor: "pointer", color: "inherit", font: "inherit" }, onClick: it.go }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, it.t), /* @__PURE__ */ React.createElement("span", { className: "row-amt" }, "›")), /* @__PURE__ */ React.createElement("div", { className: "sub" }, it.s))), /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { marginTop: 4 } }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => setSetting("checklistHidden", true) }, "Hide this"))) : null;
  const leftLevel = monthIncomeC > 0 ? monthNet / monthIncomeC : 0;
  return /* @__PURE__ */ React.createElement("div", { className: "bankish" }, false && /* @__PURE__ */ React.createElement(Swiper, { labels: ["In the bank", "Left over", "On pace"] }, /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "In the bank"), availableNow != null ? /* @__PURE__ */ React.createElement(
    AnimatedMoneySplit,
    {
      cents: availableNow,
      className: "bank-val" + (availableNow < 0 ? " overspent" : "")
    }
  ) : /* @__PURE__ */ React.createElement(
    "button",
    {
      className: "pill-link",
      style: { marginTop: 10 },
      onClick: () => p.setTab("settings")
    },
    "Set your balance in Settings \u2192"
  )), /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "Left over \xB7 ", monthLabel(month)), /* @__PURE__ */ React.createElement("div", { className: "jarhero" }, /* @__PURE__ */ React.createElement(AnimatedFmt0, { cents: monthNet, className: "bank-val" + (monthNet < 0 ? " overspent" : "") }), /* @__PURE__ */ React.createElement(Jar, { level: leftLevel, size: 30, tint: monthNet < 0 ? "var(--crit)" : void 0, tid: "left" })), /* @__PURE__ */ React.createElement("div", { className: "bub-cap" }, fmt0(monthIncomeC), " in \xB7 ", fmt0(outC), " out", savedMTD > 0 ? " \xB7 " + fmt0(savedMTD) + " saved" : ""), perDay != null && /* @__PURE__ */ React.createElement("div", { className: "perday" }, "\u2248 ", money(perDay), "/day \xB7 ", daysLeft, "d left")), /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "On pace \xB7 ", monthLabel(month)), projectedEnd != null ? /* @__PURE__ */ React.createElement(AnimatedFmt0, { cents: projectedEnd, plus: true, className: "bank-val" + (projectedEnd < 0 ? " overspent" : "") }) : /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "bank-val", style: { opacity: 0.5 } }, "\u2014"), /* @__PURE__ */ React.createElement("div", { className: "bub-cap" }, "a few days of spending and this shows where ", monthLabel(month), " is headed")))), (freelance ? inProgress : nextPay) && /* @__PURE__ */ React.createElement("section", { className: "card paypocket", "aria-label": freelance ? "Safe to spend this month" : "Spendable until payday" },
    /* @__PURE__ */ React.createElement("div", { className: "pp-val", style: untilPay == null ? { opacity: 0.5 } : null }, untilPay != null ? money(untilPay) : "\u2014"),
    /* @__PURE__ */ React.createElement("div", { className: "pp-cap" }, untilPay != null
      ? (freelance ? "safe to spend \u00b7 rest of " + monthLabel(month) : "to spend before payday")
      : (freelance ? "safe to spend" : "to spend before payday") + " \u00b7 waiting for your bank's balance\u2026")),
  /* @__PURE__ */ React.createElement("section", { className: "card center ask-card" + (v ? " open" : "") }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow ask-title" }, /* @__PURE__ */ React.createElement(FlipWord, { verdict: v && v.verdict }), /* @__PURE__ */ React.createElement("button", { className: "info-i", "aria-label": "How this works", onClick: () => setHelpOpen(!helpOpen) }, "i")), helpOpen && /* @__PURE__ */ React.createElement("div", { className: "ask-help" }, "Type a price and pick its category — needs get more slack than fun. In My Stash checks it against your bank and goals, then answers."), /* @__PURE__ */ React.createElement("div", { className: "ask-wrap", onClick: () => { if (askRef.current) askRef.current.focus(); } }, /* @__PURE__ */ React.createElement("span", { className: "ask-ghost" }, "$", amt ? "" : "0"), /* @__PURE__ */ React.createElement("input", {
    ref: askRef,
    className: "ask-input",
    type: "text",
    inputMode: "decimal",
    "aria-label": "Amount",
    value: amt,
    style: { width: amt.length ? amt.replace(/\./g, "").length + (amt.indexOf(".") !== -1 ? 0.4 : 0) + "ch" : "2px" },
    onChange: (e) => {
      const clean = e.target.value.replace(/[^0-9.]/g, "");
      const di = clean.indexOf(".");
      setAmt(di === -1 ? clean : clean.slice(0, di + 1) + clean.slice(di + 1).replace(/\./g, "").slice(0, 2));
    },
    onKeyDown: (e) => { if (e.key === "Enter") e.target.blur(); },
    onFocus: () => setAskFocus(true),
    onBlur: () => setTimeout(() => setAskFocus(false), 150)
  }), /* @__PURE__ */ React.createElement("span", { className: "ask-ghost" + (amt.indexOf(".") !== -1 ? " faded" : "") }, amt.indexOf(".") === -1 ? ".00" : "00".slice(amt.length - amt.indexOf(".") - 1))), askFocus && !amt && /* @__PURE__ */ React.createElement("div", { className: "quickrow" }, [500, 2000, 5000, 10000].map((q) => /* @__PURE__ */ React.createElement("button", { key: q, type: "button", className: "quickamt", onPointerDown: () => setAmt(String(q / 100)), onClick: () => setAmt(String(q / 100)) }, "$", q / 100))), cents != null && cents > 0 && /* @__PURE__ */ React.createElement("div", { className: "buckets" }, buckets.map((b) => /* @__PURE__ */ React.createElement(
    "button",
    {
      key: b.id,
      type: "button",
      className: "bucket" + (bucket === b.id ? " on" : ""),
      "aria-pressed": bucket === b.id,
      onClick: () => { buzz(6); setBucket(b.id); }
    },
    /* @__PURE__ */ React.createElement("span", { className: "b-ic" }, b.icon),
    b.label
  ))), cents != null && cents > 0 && !bucket && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { textAlign: "center", marginTop: 8 } }, "Pick the category that fits — essentials get more slack, fun gets less."), reservedC > 0 && !v && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { textAlign: "center", marginTop: 8 } }, money(reservedC), " held back for bills due later this month."), v && vLeftShown > 0 && cents > 0 && /* @__PURE__ */ React.createElement("div", { className: "impact" }, /* @__PURE__ */ React.createElement("div", { className: "meter " + (v.verdict === "RED" ? "crit-track" : v.verdict === "AMBER" ? "warn-track" : "") }, /* @__PURE__ */ React.createElement("i", { style: { transform: "scaleX(" + Math.max(0, Math.min(1, v.leftAfter / vLeftShown)).toFixed(4) + ")" } }))), v && (v.verdict !== "RED" || bucket === "emergency" || bucket === "bills") && /* @__PURE__ */ React.createElement("div", { className: "verdict-stage", key: "stage-" + v.verdict + "-" + v.reason }, v.verdict === "RED" ? /* @__PURE__ */ React.createElement(StashAnim, null) : v.verdict === "GREEN" ? /* @__PURE__ */ React.createElement(SwipeAnim, null) : /* @__PURE__ */ React.createElement(CoinAnim, null)), v && /* @__PURE__ */ React.createElement("div", { key: "vd-" + v.verdict, className: "verdict " + v.verdict.toLowerCase(), role: "status" }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, copy.ic), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, copy.head), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, copy.sub))), receipt, v && availableNow == null && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { textAlign: "center", marginTop: 8 } }, "Based on what you\u2019ve logged this month. ", /* @__PURE__ */ React.createElement("button", { className: "linklike", onClick: () => goSet("banks") }, "Connect a bank"), " for an answer from your real balance."), v && /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { justifyContent: "center", marginTop: 10 } },
    (v.verdict === "GREEN" || v.verdict === "AMBER") && /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: logAsk }, "Log it"),
    (v.verdict === "RED" || v.verdict === "AMBER") && /* @__PURE__ */ React.createElement("button", { className: "btn " + (v.verdict === "RED" ? "primary" : "quiet"), onClick: stashAsk }, "Stash it instead")), false), false && /* @__PURE__ */ React.createElement("div", { className: "tilerow jar-center" }, /* @__PURE__ */ React.createElement("div", { className: "minitile" }, /* @__PURE__ */ React.createElement("div", { className: "mt-label" }, "Saved up"), /* @__PURE__ */ React.createElement(AnimatedFmt0, { className: "mt-val", cents: savedTotal })), /* @__PURE__ */ React.createElement(Jar, { level: savingsLevel, size: 46, tid: "saved" }), /* @__PURE__ */ React.createElement("div", { className: "minitile" }, /* @__PURE__ */ React.createElement("div", { className: "mt-label" }, "Safety net"), /* @__PURE__ */ React.createElement("div", { className: "mt-val" }, runway === Infinity ? "\u2014" : runway.toFixed(1) + "mo"))), dataMonths.length > 1 ? null : false ? /* @__PURE__ */ React.createElement("section", { className: "card center" }, /* @__PURE__ */ React.createElement("div", { className: "empty" }, /* @__PURE__ */ React.createElement("span", { className: "e-ic" }, "\u{1F4B5}"), "Tap ", /* @__PURE__ */ React.createElement("b", null, "+"), " and log your first deposit.")) : null, checklistCard);
}
function EnvelopeRow({ r, compact, onTap }) {
  const pct = r.planned > 0 ? r.spent / r.planned : r.spent > 0 ? 1 : 0;
  const track = pct >= 1 ? "crit-track" : pct >= 0.8 ? "warn-track" : "";
  return /* @__PURE__ */ React.createElement("div", { className: "row", onClick: onTap, style: onTap ? { cursor: "pointer" } : void 0 }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, /* @__PURE__ */ React.createElement("span", { className: "ic" }, r.cat.icon), r.cat.name), /* @__PURE__ */ React.createElement("span", { className: "row-amt" }, r.left < 0 ? fmt0(-r.left) : fmt0(r.left), " ", /* @__PURE__ */ React.createElement("small", null, r.left < 0 ? "over" : "left"))), /* @__PURE__ */ React.createElement("div", { className: "meter " + track }, /* @__PURE__ */ React.createElement("i", { style: { width: Math.min(100, Math.max(0, pct * 100)) + "%" } })), !compact && /* @__PURE__ */ React.createElement("div", { className: "row-meta" }, /* @__PURE__ */ React.createElement("span", null, money(r.spent), " of ", money(r.planned)), pct >= 1 ? /* @__PURE__ */ React.createElement("span", { className: "tag over" }, "over budget") : pct >= 0.8 ? /* @__PURE__ */ React.createElement("span", { className: "tag close" }, "getting close") : null));
}
function AffordCheck({ categories, txns, month, planned, settings, burn }) {
  const [amt, setAmt] = useState("");
  const wantDefault = categories.find((c) => c.class === "WANT");
  const [catId, setCatId] = useState(wantDefault ? wantDefault.id : categories[0] && categories[0].id);
  const cents = C.parseDollars(amt);
  const v = useMemo(() => {
    if (cents == null || cents <= 0 || !catId) return null;
    return C.canAfford(
      cents,
      planned(catId),
      C.spentForEnvelope(txns, month, catId),
      settings.liquidCushion,
      burn,
      settings.targetRunway
    );
  }, [cents, catId, planned, txns, month, settings.liquidCushion, burn, settings.targetRunway]);
  const cat = categories.find((c) => c.id === catId);
  const copy = v && {
    GREEN: {
      ic: "\u2713",
      head: "Yes \u2014 comfortably.",
      sub: "Fits your " + (cat ? cat.name : "") + " budget with " + money(v.envelopeAfter) + " to spare."
    },
    AMBER: {
      ic: "\u25B3",
      head: "Yes, but it'll be snug.",
      sub: "It fits the budget (" + money(v.envelopeAfter) + " left after), but your safety net is below target \u2014 worth it only if it matters."
    },
    RED: {
      ic: "\u2715",
      head: v.fitsEnvelope ? "This would dent your safety net." : "This blows the budget.",
      sub: v.fitsEnvelope ? "It fits the category, but drops your safety net below your " + settings.targetRunway + "-month goal." : "You'd go " + money(-v.envelopeAfter) + " over " + (cat ? cat.name : "") + " this month."
    }
  }[v.verdict];
  return /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("h3", null, "Can I afford this?"), /* @__PURE__ */ React.createElement("div", { className: "afford-grid" }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "number",
      inputMode: "decimal",
      step: "0.01",
      placeholder: "Amount $",
      value: amt,
      onChange: (e) => setAmt(e.target.value)
    }
  ), /* @__PURE__ */ React.createElement("select", { value: catId, onChange: (e) => setCatId(e.target.value) }, categories.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.icon, " ", c.name)))), v ? /* @__PURE__ */ React.createElement("div", { className: "verdict " + v.verdict.toLowerCase() }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, copy.ic), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, copy.head), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, copy.sub))) : /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 8 } }, "Type a price to get a straight answer before you buy."));
}
function NetChart({ income, txns, dataMonths, month, setMonth }) {
  const months = dataMonths.slice(-8);
  const nets = months.map((m) => ({ m, net: C.netForMonth(income, txns, m) }));
  const maxAbs = Math.max(1, ...nets.map((d) => Math.abs(d.net)));
  // one jar per month: fuller = ended further ahead; a low red jar = behind.
  return /* @__PURE__ */ React.createElement("div", { className: "jarchart", role: "img", "aria-label": "Monthly net: " + nets.map((d) => monthShort(d.m) + " " + fmt0(d.net)).join(", ") },
    nets.map((d) => {
      const sel = d.m === month;
      const neg = d.net < 0;
      const level = neg ? 0.12 : Math.max(0.06, Math.min(1, d.net / maxAbs));
      return /* @__PURE__ */ React.createElement("button", { key: d.m, type: "button", className: "jarcol" + (sel ? " on" : "") + (neg ? " neg" : ""), onClick: () => setMonth(d.m), title: monthLabel(d.m) + ": " + money(d.net), "aria-label": monthLabel(d.m) + " " + money(d.net) },
        /* @__PURE__ */ React.createElement("span", { className: "jarcol-val" }, sel ? fmt0(d.net) : ""),
        /* @__PURE__ */ React.createElement(Jar, { level, size: 30, tint: neg ? "#ff8f8f" : sel ? "#45e0a6" : "rgba(69,224,166,.55)", tid: "nc-" + d.m }),
        /* @__PURE__ */ React.createElement("span", { className: "jarcol-label" }, monthShort(d.m)));
    }));
}
function Trends(p) {
  const { income, txns, dataMonths, month, setMonth, catById, sfHist } = p;
  const catRows = useMemo(() => {
    const sums = {};
    txns.forEach((t) => {
      if (t.isTransfer || t.billCovered || C.monthOf(t.date) !== month) return;
      const k = t.categoryId || "_un";
      sums[k] = (sums[k] || 0) + t.amount;
    });
    return Object.keys(sums).map((k) => ({
      id: k,
      name: k === "_un" ? "Uncategorized" : catById[k] ? catById[k].name : k,
      icon: k === "_un" ? "🏷" : catById[k] ? catById[k].icon : "",
      cents: sums[k]
    })).filter((r) => r.cents > 0).sort((a, b) => b.cents - a.cents);
  }, [txns, month, catById]);
  const catMax = Math.max(1, ...catRows.map((r) => r.cents));
  // one actionable nudge from the spending data: biggest flexible category
  // first, then the sharpest month-over-month rise, then the biggest overall
  const tip = useMemo(() => {
    const runway = p.runway;
    const T = (p.settings && p.settings.targetRunway) || 3;
    const hasRunway = runway != null && runway !== Infinity && p.burn > 0;
    // Survival: protect + celebrate small wins, never shame.
    if (hasRunway && runway < 1) {
      const wks = Math.max(1, Math.round(runway * 4.3));
      return "🛟 Your safety net covers about " + wks + " week" + (wks === 1 ? "" : "s") + " right now. Even $20 stashed stretches it.";
    }
    // Biggest flexible category → trim, framed as a year-long habit (the teach).
    if (catRows.length) {
      const wantIds = {};
      (p.categories || []).forEach((c) => { if (c.class === "WANT") wantIds[c.id] = 1; });
      const topWant = catRows.find((r) => wantIds[r.id]);
      if (topWant && topWant.cents >= 2e3) {
        const trim = Math.round(topWant.cents * 0.15);
        return topWant.icon + " " + topWant.name + " is your biggest flexible category at " + fmt0(topWant.cents) + "/mo. Trimming ~15% is " + fmt0(trim) + "/mo — about " + fmt0(trim * 12) + " a year toward the jar.";
      }
    }
    // Building vs growth coaching, tuned to how much room you have.
    if (hasRunway && runway < T) {
      return "🌱 You're at " + runway.toFixed(1) + " months of cushion, building toward your " + T + "-month goal. In My Stash leans a little cautious until you get there — every set-aside counts.";
    }
    if (hasRunway) {
      return "🚀 " + runway.toFixed(1) + " months saved — past your safety goal. From here it's opportunity cost: even $50/week of wants is about " + fmt0(C.c(50) * 52) + " a year.";
    }
    const idx = dataMonths.indexOf(month);
    const prev = idx > 0 ? dataMonths[idx - 1] : null;
    if (prev && catRows.length) {
      const prevSums = {};
      txns.forEach((t) => {
        if (t.isTransfer || C.monthOf(t.date) !== prev) return;
        const k = t.categoryId || "_un";
        prevSums[k] = (prevSums[k] || 0) + t.amount;
      });
      let best = null;
      catRows.forEach((r) => {
        const rise = r.cents - (prevSums[r.id] || 0);
        if (rise >= 2500 && (!best || rise > best.rise)) best = { r, rise };
      });
      if (best) return best.r.icon + " " + best.r.name + " is up " + fmt0(best.rise) + " vs " + monthLabel(prev) + " — worth a look.";
    }
    if (!catRows.length) return null;
    const top = catRows[0];
    return "💡 Biggest category: " + top.name + " at " + fmt0(top.cents) + ". Small trims here move the jar fastest.";
  }, [catRows, txns, dataMonths, month, p.runway, p.burn]);
  const savePts = useMemo(() => {
    const days = Object.keys(sfHist || {}).sort();
    return days.map((d) => ({ d, v: sfHist[d] ? sfHist[d].save : null })).filter((x) => x.v != null).slice(-60);
  }, [sfHist]);
  const line = useMemo(() => {
    if (savePts.length < 2) return null;
    const W = 320, H = 92, P = 10;
    const vs = savePts.map((x) => x.v);
    const mn = Math.min(...vs), mx = Math.max(...vs), span = Math.max(1, mx - mn);
    const pts = savePts.map((x, i) => (P + i * (W - 2 * P) / (savePts.length - 1)).toFixed(1) + "," + (H - P - (x.v - mn) / span * (H - 2 * P)).toFixed(1)).join(" ");
    return { pts, W, H, last: savePts[savePts.length - 1], first: savePts[0] };
  }, [savePts]);
  const monthsHist = dataMonths.slice(-6).slice().reverse();
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "screen-title" }, "Trends"), /* @__PURE__ */ React.createElement("p", { className: "screen-sub" }, "History, and where the money goes."), tip && /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow" }, "Quick tip"), /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 6, fontSize: 14, color: "var(--ink2)" } }, tip)), dataMonths.length > 0 && /* @__PURE__ */ React.createElement("section", { className: "card center" }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow" }, "Month by month"), /* @__PURE__ */ React.createElement(NetChart, { ...{ income, txns, dataMonths, month, setMonth } }), /* @__PURE__ */ React.createElement("div", { className: "chart-note" }, "Money in minus money out. Tap a month to see it across the app.")), /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow" }, "Where it went · ", monthLabel(month)), catRows.length === 0 && /* @__PURE__ */ React.createElement("div", { className: "empty", style: { padding: "14px 0 6px" } }, "No spending recorded for ", monthLabel(month), " yet."), catRows.map((r) => /* @__PURE__ */ React.createElement("div", { key: r.id, className: "row" }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, /* @__PURE__ */ React.createElement("span", { className: "ic" }, r.icon), r.name), /* @__PURE__ */ React.createElement("span", { className: "row-amt" }, fmt0(r.cents))), /* @__PURE__ */ React.createElement("div", { className: "meter" }, /* @__PURE__ */ React.createElement("i", { style: { width: Math.min(100, r.cents / catMax * 100) + "%" } }))))), line && /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow" }, "Savings over time"), /* @__PURE__ */ React.createElement("svg", { viewBox: "0 0 " + line.W + " " + line.H, width: "100%", "aria-label": "Savings balance history" }, /* @__PURE__ */ React.createElement("polyline", { points: line.pts, fill: "none", stroke: "var(--accent)", strokeWidth: "2.2", strokeLinejoin: "round", strokeLinecap: "round" })), /* @__PURE__ */ React.createElement("div", { className: "chart-note" }, monthShort(C.monthOf(line.first.d)), " ", +line.first.d.slice(8, 10), " ", fmt0(line.first.v), " → today ", fmt0(line.last.v))), monthsHist.length > 0 && /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "eyebrow" }, "By month"), monthsHist.map((m) => {
    const inC = C.monthIncome(income, m), outC = C.monthSpend(txns, m);
    const setAsideC = txns.reduce((x, t) => C.monthOf(t.date) === m && !t.isTransfer && !t.billCovered && (catById[t.categoryId] || {}).class === "SAVING" ? x + t.amount : x, 0);
    const spentC = outC - setAsideC;
    return /* @__PURE__ */ React.createElement("div", { key: m, className: "row" }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, monthLabel(m)), /* @__PURE__ */ React.createElement("span", { className: "row-amt" + (inC - outC < 0 ? " " : "") }, inC - outC >= 0 ? "+" : "", fmt0(inC - outC))), /* @__PURE__ */ React.createElement("div", { className: "row-meta" }, /* @__PURE__ */ React.createElement("span", null, fmt0(inC), " in · ", fmt0(spentC), " spent", setAsideC > 0 ? " · " + fmt0(setAsideC) + " set aside" : "")));
  })));
}
function Budget(p) {
  const { categories, txns, month, planned, setPlanned, unassigned, baseline, rev } = p;
  const [editing, setEditing] = useState(null);
  const groups = [
    ["NEED", "Essentials", "Rent, groceries, the van \u2014 the must-pays"],
    ["WANT", "Fun & extras", "The spending that's a choice"],
    ["SAVING", "Future you", "Savings and safety net"]
  ];
  const zero = unassigned === 0;
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "screen-title" }, monthLabel(month), " budget"), /* @__PURE__ */ React.createElement("p", { className: "screen-sub" }, "Give every dollar of your ", fmt0(baseline.value), " plan a job."), /* @__PURE__ */ React.createElement("section", { className: "card", style: { paddingTop: 13, paddingBottom: 13 } }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, zero ? "Fully planned" : "Still to assign"), /* @__PURE__ */ React.createElement("span", { className: "row-amt" }, zero ? /* @__PURE__ */ React.createElement("span", { className: "tag ok" }, "\u2713 fully planned") : fmt0(unassigned))), !zero && /* @__PURE__ */ React.createElement("div", { className: "sub" }, "Tap a category to adjust its plan until this hits $0.")), groups.map(([cls, label, sub]) => {
    const members = categories.filter((c) => c.class === cls && !c.archived);
    if (!members.length) return null;
    return /* @__PURE__ */ React.createElement("section", { key: cls, className: "card" }, /* @__PURE__ */ React.createElement("h3", null, label), /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginBottom: 4 } }, sub), members.map((cat) => {
      const pl = planned(cat.id), sp = C.spentForEnvelope(txns, month, cat.id);
      const r = { cat, planned: pl, spent: sp, left: pl - sp };
      const isEd = editing === cat.id;
      return /* @__PURE__ */ React.createElement("div", { key: cat.id }, /* @__PURE__ */ React.createElement(EnvelopeRow, { r, onTap: () => setEditing(isEd ? null : cat.id) }), isEd && /* @__PURE__ */ React.createElement("div", { className: "fund-actions", style: { marginTop: 0, marginBottom: 10 } }, /* @__PURE__ */ React.createElement(
        "input",
        {
          key: month + rev + cat.id,
          type: "number",
          inputMode: "decimal",
          defaultValue: (pl / 100).toFixed(0),
          "aria-label": "Plan for " + cat.name,
          onKeyDown: (e) => {
            if (e.key === "Enter") {
              setPlanned(cat.id, e.target.value);
              setEditing(null);
            }
          },
          id: "plan-" + cat.id
        }
      ), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => {
        const el = document.getElementById("plan-" + cat.id);
        setPlanned(cat.id, el.value);
        setEditing(null);
      } }, "Set plan")));
    }));
  }));
}
function DeleteX({ onDelete }) {
  // Single tap deletes immediately — the undo toast is the safety net, so the
  // old two-tap "arm then confirm" (which made a single tap look like nothing
  // happened) is gone.
  return /* @__PURE__ */ React.createElement("button", { className: "delx", "aria-label": "Delete", onClick: (e) => {
    e.preventDefault();
    e.stopPropagation();
    buzz(10);
    onDelete();
  } }, "\xD7");
}
// Label normalizer for the transfer-classification map: lowercase, strip
// digits/punctuation, collapse spaces — "Transfer from Savings ****1234" and
// "TRANSFER FROM SAVINGS 5678" learn as the same pattern.
const normXfer = (s) => String(s || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
function Activity(p) {
  const {
    txns,
    income,
    categories,
    month,
    recategorize,
    uncat,
    deleteTxn,
    deleteIncome,
    updateTxn,
    updateIncome,
    reclassIncome,
    reclassTxn,
    monthIncomeC,
    monthSpendC,
    view,
    setView,
    simpleMode,
    settings,
    setSetting,
    setMonth,
    dataMonths
  } = p;
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState("");
  const [sortBy, setSortBy] = useState("date");
  const [billPrompt, setBillPrompt] = useState(null);
  const addRecurringBill = () => {
    const b = billPrompt;
    if (!b) return;
    const d = Math.max(1, Math.min(31, b.day || 1));
    const list = (settings.commitments || []).filter((c) => c.name !== b.merchant);
    setSetting("commitments", [...list, { id: "cm" + Date.now(), name: b.merchant, amount: b.amount, dueDay: d }]);
    setBillPrompt(null);
  };
  const monthOptions = Array.from(new Set([CURRENT_MONTH, ...(dataMonths || [])])).sort().reverse();
  const opts = categories.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.icon, " ", c.name));
  const savingIds = {};
  categories.forEach((c) => {
    if (c.class === "SAVING") savingIds[c.id] = 1;
  });
  const catName = (id) => { const c = categories.find((x) => x.id === id); return c ? c.name : ""; };
  const q2 = q.trim().toLowerCase();
  const matchTx = (t) => !q2 || ((t.merchant || "") + " " + catName(t.categoryId)).toLowerCase().indexOf(q2) !== -1;
  const matchIn = (e) => !q2 || (e.source || "").toLowerCase().indexOf(q2) !== -1;
  const sortFn = sortBy === "amount"
    ? (a, b) => Math.abs(b.amount) - Math.abs(a.amount)
    : (a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
  const spendList = txns.filter((t) => !t.isTransfer && !t.billCovered && (showAll || C.monthOf(t.date) === month) && !savingIds[t.categoryId] && matchTx(t)).slice().sort(sortFn);
  const saveList = txns.filter((t) => !t.isTransfer && (showAll || C.monthOf(t.date) === month) && savingIds[t.categoryId] && matchTx(t)).slice().sort(sortFn);
  const incomeList = income.filter((e) => !e.isTransfer && (showAll || C.monthOf(e.date) === month) && matchIn(e)).slice().sort(sortFn);
  // Rows the transfer detector excluded — shown so the user can audit and
  // overrule with one tap ("Count it"); the label pattern is then learned.
  const excludedSpend = txns.filter((t) => t.isTransfer && t.account && (showAll || C.monthOf(t.date) === month) && matchTx(t)).slice().sort(sortFn);
  const excludedIncome = income.filter((e) => e.isTransfer && e.account && (showAll || C.monthOf(e.date) === month) && matchIn(e)).slice().sort(sortFn);
  const xferRow = (r, isInc) => /* @__PURE__ */ React.createElement("div", { key: "x-" + r.id, className: "txrow", style: { opacity: 0.62 } },
    /* @__PURE__ */ React.createElement("div", { className: "rowic" }, "⇄"),
    /* @__PURE__ */ React.createElement("div", { className: "tx-main" },
      /* @__PURE__ */ React.createElement("div", { className: "tx-merch" }, (isInc ? r.source : r.merchant) || "Transfer"),
      /* @__PURE__ */ React.createElement("div", { className: "tx-date" }, monthShort(C.monthOf(r.date)), " ", +r.date.slice(8, 10), " · transfer, not counted")),
    /* @__PURE__ */ React.createElement("span", { className: "tx-amt" }, isInc ? "+" : "", money(Math.abs(r.amount))),
    /* @__PURE__ */ React.createElement("button", { className: "btn quiet", style: { padding: "4px 10px", fontSize: 12, flex: "none" }, onClick: () => isInc ? reclassIncome(r.id, true) : reclassTxn(r.id, true) }, "Count it"),
    /* @__PURE__ */ React.createElement(DeleteX, { onDelete: () => isInc ? deleteIncome(r.id) : deleteTxn(r.id) }));
  const xferHead = (list, label) => /* @__PURE__ */ React.createElement("div", { className: "planline", style: { marginTop: 12 } },
    /* @__PURE__ */ React.createElement("span", { className: "pl-name" }, "⇄ ", label),
    /* @__PURE__ */ React.createElement("span", { className: "pl-amt" }, fmt0(list.reduce((s, r) => s + Math.abs(r.amount), 0))));
  // WHERE the month's "out" went — so the header number is explainable at a
  // glance: real purchases vs plan bills still held vs money set aside.
  const outPurch = txns.reduce((s, t) => C.monthOf(t.date) === month && !t.isTransfer && !t.billCovered && !String(t.id || "").startsWith("rec") && !savingIds[t.categoryId] ? s + t.amount : s, 0);
  const outBills = txns.reduce((s, t) => C.monthOf(t.date) === month && !t.isTransfer && !t.billCovered && String(t.id || "").startsWith("recbill") ? s + t.amount : s, 0);
  const outSaved = Math.max(0, monthSpendC - outPurch - outBills);
  const uncatFirst = spendList;
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "screen-title" }, "Activity"), billPrompt && /* @__PURE__ */ React.createElement("div", { className: "billprompt-bubble billprompt-inline", role: "group", "aria-label": "Is this a recurring bill?" }, /* @__PURE__ */ React.createElement("div", { className: "bt-msg" }, "Is “", billPrompt.merchant, "” a recurring bill?"), /* @__PURE__ */ React.createElement("div", { className: "bt-row" }, /* @__PURE__ */ React.createElement("label", { className: "bt-day" }, "Comes out day ", /* @__PURE__ */ React.createElement("input", { type: "number", min: 1, max: 31, value: billPrompt.day, onChange: (e) => setBillPrompt({ ...billPrompt, day: Math.max(1, Math.min(31, +e.target.value || 1)) }) })), /* @__PURE__ */ React.createElement("div", { className: "bt-btns" }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => setBillPrompt(null) }, "One-time"), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: addRecurringBill }, "Every month"))), /* @__PURE__ */ React.createElement("div", { className: "bt-sub" }, money(billPrompt.amount), " · held back every month until you remove it in Settings → Recurring & upcoming")), /* @__PURE__ */ React.createElement(Swiper, { labels: ["In the bank", "Saved up", "Safety net"] }, /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "In the bank"), p.availableNow != null ? /* @__PURE__ */ React.createElement(AnimatedMoneySplit, { cents: p.availableNow, className: "bank-val" + (p.availableNow < 0 ? " overspent" : "") }) : /* @__PURE__ */ React.createElement("button", { className: "pill-link", style: { marginTop: 6 }, onClick: () => { try { localStorage.setItem("stash.open", "banks"); } catch (e) {} p.setTab("settings"); } }, "Connect a bank \u2192"), /* @__PURE__ */ React.createElement("div", { className: "bub-chips" }, (p.settings.paycheck || {}).amount > 0 ? /* @__PURE__ */ React.createElement("span", { className: "chip chip-in" }, money(p.settings.paycheck.amount) + " per paycheck") : /* @__PURE__ */ React.createElement("span", { className: "chip chip-in" }, fmt0(monthIncomeC) + " in"), /* @__PURE__ */ React.createElement("span", { className: "chip chip-out" }, fmt0(outPurch) + " spent"), outBills > 0 ? /* @__PURE__ */ React.createElement("span", { className: "chip" }, fmt0(outBills) + " bills held") : null, outSaved > 0 ? /* @__PURE__ */ React.createElement("span", { className: "chip chip-save" }, fmt0(outSaved) + " set aside") : null), (p.settings.bankLinks || []).some((l) => l.provider === "simplefin" || l.provider === "plaid") && /* @__PURE__ */ React.createElement("div", { className: "bub-cap", style: { marginTop: 6 } }, (function(){ if (p.bankSyncErr) { const es = String(p.bankSyncErr); if (es === "__preparing__") return "your bank is preparing transactions — will retry automatically"; if (es.indexOf("plaid_pass_expired") >= 0) return nativePlaidBridge() ? "Plaid Pass ended — see Settings › Banks & sync" : "Plaid Pass ended — renew at inmystash.com/pass, then redeem in Settings"; if (/not_found|decrypt_failed|unauthorized|item_login|invalid_access/i.test(es)) return "this bank needs a quick re-login"; return "sync failed: " + es.slice(0, 40); } let t = 0; try { t = +localStorage.getItem("stash.relay.lastSync") || 0; } catch (e) {} let base = t ? "synced " + new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "not synced yet"; const links2 = (p.settings.bankLinks || []).filter((l) => l.provider === "simplefin" || l.provider === "plaid"); const youngest = Math.max.apply(null, links2.map((l) => l.connectedAt || 0)); const hasBankRows = (p.txns || []).some((x) => x && x.account) || (p.income || []).some((x) => x && x.account); if (!hasBankRows && youngest > 0 && Date.now() - youngest < 24 * 36e5) base += " · new connection: transaction history can take a few hours to arrive"; return base; })(), (p.bankSyncErr && /not_found|decrypt_failed|unauthorized|item_login|invalid_access/i.test(String(p.bankSyncErr))) ? [" \u00b7 ", /* @__PURE__ */ React.createElement("button", { key: "rc", className: "linklike", onClick: () => { try { localStorage.setItem("stash.reconnect", "1"); } catch (e) {} p.setTab("settings"); } }, "Reconnect")] : null, " \u00b7 ", /* @__PURE__ */ React.createElement("button", { className: "linklike", onClick: p.bankSyncNow }, "Sync now"))), /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "Saved up"), /* @__PURE__ */ React.createElement(AnimatedFmt0, { className: "bank-val", cents: p.savedTotal }), /* @__PURE__ */ React.createElement("div", { className: "bub-cap" }, (function(){ var names = Object.keys(p.sfMap || {}).filter(function(a){ return (p.sfMap || {})[a] === "save"; }); return names.length ? names.join(" + ") : "your savings, all in one place"; })())), /* @__PURE__ */ React.createElement("div", { className: "bubble" }, /* @__PURE__ */ React.createElement("div", { className: "bub-label" }, "Safety net"), /* @__PURE__ */ React.createElement("div", { className: "bank-val" }, p.runway === Infinity || !(p.runway > 0) ? "\u2014" : p.runway.toFixed(1) + " mo"), /* @__PURE__ */ React.createElement("div", { className: "bub-cap" }, p.runway === Infinity || p.runway > 0 ? "if income stopped" : "stash something to start one"))), /* @__PURE__ */ React.createElement("div", { className: "seg", role: "group", "aria-label": "Filter activity" }, /* @__PURE__ */ React.createElement("button", { className: view === "spend" ? "on" : "", "aria-pressed": view === "spend", onClick: () => setView("spend") }, "Spending"), /* @__PURE__ */ React.createElement("button", { className: view === "income" ? "on" : "", "aria-pressed": view === "income", onClick: () => setView("income") }, "Income"), /* @__PURE__ */ React.createElement("button", { className: view === "save" ? "on" : "", "aria-pressed": view === "save", onClick: () => setView("save") }, "Savings")), /* @__PURE__ */ React.createElement("div", { className: "actbar" }, /* @__PURE__ */ React.createElement("select", { className: "actsort actmonth", value: showAll ? "all" : month, onChange: (e) => { const v = e.target.value; if (v === "all") setShowAll(true); else { setShowAll(false); setMonth(v); } }, "aria-label": "Filter by month" }, /* @__PURE__ */ React.createElement("option", { value: "all" }, "All months"), monthOptions.map((m) => /* @__PURE__ */ React.createElement("option", { key: m, value: m }, monthLabel(m)))), /* @__PURE__ */ React.createElement("input", { className: "actsearch", type: "search", inputMode: "search", placeholder: "\u{1F50D} Search", value: q, onChange: (e) => setQ(e.target.value) }), /* @__PURE__ */ React.createElement("select", { className: "actsort", value: sortBy, onChange: (e) => setSortBy(e.target.value), "aria-label": "Sort" }, /* @__PURE__ */ React.createElement("option", { value: "date" }, "Newest"), /* @__PURE__ */ React.createElement("option", { value: "amount" }, "Amount \u2193"))), view === "spend" && (() => {
    const isBill = (t) => String(t.id || "").startsWith("recbill");
    const billRows = uncatFirst.filter(isBill);
    const manualRows = uncatFirst.filter((t) => !isBill(t));
    const sum = (l) => l.reduce((s, t) => s + t.amount, 0);
    const spendRow = (t) => {
      const un = t.categoryId == null;
      return /* @__PURE__ */ React.createElement(SwipeRow, { key: t.id, onDelete: () => deleteTxn(t.id), className: "txrow txrow-2line" + (un ? " uncat" : "") }, /* @__PURE__ */ React.createElement("div", { className: "txrow-line" }, /* @__PURE__ */ React.createElement("div", { className: "rowic" }, isBill(t) ? "\u25F7" : "$"), /* @__PURE__ */ React.createElement("div", { className: "tx-main" }, /* @__PURE__ */ React.createElement("div", { className: "tx-merch" }, t.merchant || "Unnamed"), /* @__PURE__ */ React.createElement("div", { className: "tx-date" }, monthShort(C.monthOf(t.date)), " ", +t.date.slice(8, 10), t.amount < 0 ? " \xB7 refund" : "")), /* @__PURE__ */ React.createElement("span", { className: "tx-amt" + (t.amount < 0 ? " refund" : "") }, t.amount < 0 ? "+" + money(-t.amount) : money(t.amount)), /* @__PURE__ */ React.createElement(DeleteX, { onDelete: () => deleteTxn(t.id) })), /* @__PURE__ */ React.createElement(
        "select",
        {
          className: "catpick",
          value: t.categoryId || "",
          onChange: (e) => {
            const cid = e.target.value;
            if (cid === "__xfer") { reclassTxn(t.id, false); return; }
            recategorize(t.id, cid);
            if (cid === "bills" && Math.abs(t.amount) > 0) setBillPrompt({ txnId: t.id, merchant: t.merchant || "Bill", amount: Math.abs(t.amount), day: +t.date.slice(8, 10) || 1 });
          },
          "aria-label": "Category"
        },
        opts,
        /* @__PURE__ */ React.createElement("option", { value: "__xfer" }, "⇄ Transfer — don't count")
      ));
    };
    const xferBlock = excludedSpend.length > 0 && [xferHead(excludedSpend, "Transfers (not spending)"), ...excludedSpend.map((t) => xferRow(t, false))];
    if (uncatFirst.length === 0 && !excludedSpend.length) return /* @__PURE__ */ React.createElement("section", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "empty" }, /* @__PURE__ */ React.createElement("span", { className: "e-ic" }, "\u{1F9FE}"), "Nothing logged", showAll ? "" : " in " + monthLabel(month), " yet.", /* @__PURE__ */ React.createElement("br", null), "Tap + to add your first expense."));
    return /* @__PURE__ */ React.createElement("section", { className: "card" }, uncatFirst.map(spendRow), xferBlock);
  })(), view === "save" && /* @__PURE__ */ React.createElement(Acc, { title: "Savings", cap: fmt0(p.savedTotal) + " total", defaultOpen: true }, /* @__PURE__ */ React.createElement("div", { className: "planline" }, /* @__PURE__ */ React.createElement("span", { className: "pl-name" }, "In savings now"), /* @__PURE__ */ React.createElement("span", { className: "pl-amt" }, fmt0(p.savedTotal))), (p.savingsFeed || []).filter((r) => showAll || C.monthOf(r.date) === month).map((r) => /* @__PURE__ */ React.createElement("div", { key: "sfr-" + r.id, className: "txrow" }, /* @__PURE__ */ React.createElement("div", { className: "rowic" }, "↥"), /* @__PURE__ */ React.createElement("div", { className: "tx-main" }, /* @__PURE__ */ React.createElement("div", { className: "tx-merch" }, r.label), /* @__PURE__ */ React.createElement("div", { className: "tx-date" }, monthShort(C.monthOf(r.date)), " ", +r.date.slice(8, 10), " · from your bank")), /* @__PURE__ */ React.createElement("span", { className: "tx-amt refund" }, "+", money(r.cents)))), saveList.length === 0 && !(p.savingsFeed || []).some((r) => showAll || C.monthOf(r.date) === month) && /* @__PURE__ */ React.createElement("div", { className: "empty" }, /* @__PURE__ */ React.createElement("span", { className: "e-ic" }, "\u{1F9EF}"), "Nothing set aside", showAll ? "" : " in " + monthLabel(month), ".", /* @__PURE__ */ React.createElement("br", null), "Savings from your connected accounts land here automatically \u2014 nothing to log."), saveList.map((t) => /* @__PURE__ */ React.createElement(SwipeRow, { key: t.id, onDelete: () => deleteTxn(t.id), className: "txrow" }, /* @__PURE__ */ React.createElement("div", { className: "rowic" }, "\u2605"),/* @__PURE__ */ React.createElement("div", { className: "tx-main" }, /* @__PURE__ */ React.createElement("div", { className: "tx-merch" }, t.merchant || "Savings"), /* @__PURE__ */ React.createElement("div", { className: "tx-date" }, monthShort(C.monthOf(t.date)), " ", +t.date.slice(8, 10), t.amount < 0 ? " \xB7 taken back out" : " \xB7 set aside")), /* @__PURE__ */ React.createElement("span", { className: "tx-amt" + (t.amount > 0 ? " refund" : "") }, t.amount > 0 ? "+" : "\u2212", money(Math.abs(t.amount))), /* @__PURE__ */ React.createElement(DeleteX, { onDelete: () => deleteTxn(t.id) })))), view === "income" && /* @__PURE__ */ React.createElement(Acc, { title: "Income", cap: incomeList.length + (incomeList.length === 1 ? " deposit · " : " deposits · ") + fmt0(incomeList.reduce((s, e) => s + e.amount, 0)), defaultOpen: true }, (p.settings.monthlyIncome || 0) > 0 && /* @__PURE__ */ React.createElement("div", { className: "planline" }, /* @__PURE__ */ React.createElement("span", { className: "pl-name" }, "Monthly plan income"), /* @__PURE__ */ React.createElement("span", { className: "pl-amt" }, fmt0(p.settings.monthlyIncome), /* @__PURE__ */ React.createElement("small", null, "/mo"))), incomeList.length === 0 && /* @__PURE__ */ React.createElement("div", { className: "empty" }, /* @__PURE__ */ React.createElement("span", { className: "e-ic" }, "\u{1F4B5}"), "No deposits logged", showAll ? "" : " in " + monthLabel(month), ".", /* @__PURE__ */ React.createElement("br", null), "Tap + to log cash you were paid \u2014 card deposits sync automatically."), incomeList.map((e) => /* @__PURE__ */ React.createElement(SwipeRow, { key: e.id, onDelete: () => deleteIncome(e.id), className: "txrow" }, /* @__PURE__ */ React.createElement("div", { className: "rowic" }, "\u2193"),/* @__PURE__ */ React.createElement("div", { className: "tx-main" }, /* @__PURE__ */ React.createElement("div", { className: "tx-merch" }, e.source || "Deposit"), /* @__PURE__ */ React.createElement("div", { className: "tx-date" }, monthShort(C.monthOf(e.date)), " ", +e.date.slice(8, 10))), /* @__PURE__ */ React.createElement("span", { className: "tx-amt refund" }, "+", money(e.amount)), e.account && /* @__PURE__ */ React.createElement("button", { className: "btn quiet", style: { padding: "4px 8px", fontSize: 12, flex: "none" }, title: "Not income \u2014 it's a transfer", "aria-label": "Reclassify as transfer", onClick: (ev) => { ev.stopPropagation(); reclassIncome(e.id, false); } }, "\u21c4"), /* @__PURE__ */ React.createElement(DeleteX, { onDelete: () => deleteIncome(e.id) }))), excludedIncome.length > 0 && [xferHead(excludedIncome, "Transfers (not income)"), ...excludedIncome.map((e) => xferRow(e, true))]), false);
}
// (EditSheet removed \u2014 tap-to-edit retired; bank sync is the source of truth.
// Spending categories are still editable inline via the .catpick <select>.)
const TESSERACT_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
// SRI hash of the pinned 5.1.1 build — a tampered/substituted CDN response is
// rejected by the browser before it can run. crossOrigin lets SRI apply.
const TESSERACT_SRI = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!loadTesseract._p) {
    loadTesseract._p = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = TESSERACT_CDN;
      s.integrity = TESSERACT_SRI;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        loadTesseract._p = null;
        reject(new Error("cdn"));
      };
      document.head.appendChild(s);
    });
  }
  return loadTesseract._p;
}
function preprocessImage(img) {
  const MAX = 1600;
  const scale = Math.min(1, MAX / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = d.data;
  for (let i = 0; i < px.length; i += 4) {
    let g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    g = Math.max(0, Math.min(255, (g - 128) * 1.25 + 128));
    px[i] = px[i + 1] = px[i + 2] = g;
  }
  ctx.putImageData(d, 0, 0);
  return canvas;
}
function AddSheet({ month, addTxn, addIncome, addBatch, categories, merchantMap, dupCheck, initial, initialKind, simpleMode, close }) {
  const [kind, setKind] = useState(initialKind || "spend");
  const defaultDate = month === CURRENT_MONTH ? TODAY : month + "-15";
  const [form, setForm] = useState({ date: defaultDate, merchant: "", amount: "", categoryId: "", ...initial || {} });
  const [scan, setScan] = useState({ phase: "idle", progress: 0, msg: "" });
  const [rows, setRows] = useState(null);
  const [rowsDate, setRowsDate] = useState(defaultDate);
  const [saveErr, setSaveErr] = useState("");
  const [dupWarn, setDupWarn] = useState(null);
  const save = () => {
    // duplicate notice: same amount within a day of an existing entry
    const dc = C.parseDollars((form.amount || "").replace(/\.$/, ""));
    if (dc != null && dc > 0 && dupCheck) {
      const dup = dupCheck(kind === "income" ? "income" : "spend", dc, form.date);
      if (dup) { setDupWarn(dup); return; }
    }
    commit();
  };
  const commit = () => {
    setDupWarn(null);
    let f = form;
    if (kind === "save") {
      const savingCat = categories.find((c) => c.class === "SAVING");
      f = { ...f, categoryId: savingCat ? savingCat.id : "", merchant: f.merchant || "Savings" };
      const ok2 = addTxn(f);
      if (ok2) {
        close();
        return;
      }
      setSaveErr("Enter a valid amount (numbers only) and a date.");
      return;
    }
    if (simpleMode && kind === "spend" && !f.categoryId && window.BudgetReceipt) {
      const g = window.BudgetReceipt.guessCategory(f.merchant || "", categories, merchantMap);
      if (g) f = { ...f, categoryId: g };
    }
    const ok = (kind === "income" ? addIncome : addTxn)(f);
    if (ok) {
      close();
      return;
    }
    setSaveErr(kind === "income" ? "Income needs an amount greater than $0 and a date." : "Enter a valid amount (numbers only) and a date.");
  };
  const handleParsed = (text) => {
    const R = window.BudgetReceipt;
    const parsed = R.parseCapture(text, TODAY);
    if (parsed.mode === "receipt") {
      const rec = parsed.receipt;
      const guess = R.guessCategory(rec.merchant || "", categories, merchantMap) || "";
      setRows(null);
      setKind("spend");
      setForm({
        date: rec.dateISO,
        merchant: rec.merchant,
        amount: (rec.totalCents / 100).toFixed(2),
        categoryId: guess
      });
      setScan({
        phase: "done",
        progress: 100,
        msg: rec.labeled ? "Read the receipt \u2014 check the details, then save." : "Best guess at the total \u2014 please double-check it."
      });
    } else if (parsed.mode === "list") {
      setRows(parsed.rows.map((r) => ({
        ...r,
        include: true,
        categoryId: r.kind !== "income" ? R.guessCategory(r.label, categories, merchantMap) || "" : ""
      })));
      setScan({ phase: "done", progress: 100, msg: "" });
    } else {
      setScan({
        phase: "error",
        progress: 0,
        msg: "Couldn't find any amounts. Try a closer, straighter, well-lit shot."
      });
    }
  };
  window.__scanText = handleParsed;
  const handleFile = async (file) => {
    if (!file) return;
    try {
      setScan({ phase: "loading", progress: 0, msg: "Getting the reader (one-time download)\u2026" });
      const T = await loadTesseract();
      const url = URL.createObjectURL(file);
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = url;
      });
      const canvas = preprocessImage(img);
      URL.revokeObjectURL(url);
      setScan({ phase: "reading", progress: 0, msg: "Reading the image on your phone\u2026" });
      const worker = await T.createWorker("eng", 1, {
        logger: (m) => {
          if (m.status === "recognizing text") {
            setScan({
              phase: "reading",
              progress: Math.round((m.progress || 0) * 100),
              msg: "Reading the image on your phone\u2026"
            });
          }
        }
      });
      const out = await worker.recognize(canvas);
      await worker.terminate();
      handleParsed(out.data.text || "");
    } catch (e) {
      setScan({
        phase: "error",
        progress: 0,
        msg: "Scanning needs an internet connection the first time (it downloads the reader). You can still type it in below."
      });
    }
  };
  const includedCount = rows ? rows.filter((r) => r.include).length : 0;
  const importRows = () => {
    const chosen = rows.filter((r) => r.include);
    if (chosen.length && addBatch(chosen, rowsDate)) close();
  };
  const busy = scan.phase === "loading" || scan.phase === "reading";
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "sheet-bg", onClick: close }), /* @__PURE__ */ React.createElement(DragSheetShell, { close },/* @__PURE__ */ React.createElement("h3", null, rows ? "Found " + rows.length + " items \u2014 check them" : kind === "income" ? "\u{1F4B5} Cash in hand" : "Add " + (kind === "save" ? "savings" : "spending")), false && /* @__PURE__ */ React.createElement("label", { className: "scanbtn" + (busy ? " busy" : "") }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "file",
      accept: "image/*",
      style: { display: "none" },
      disabled: busy,
      onChange: (e) => {
        handleFile(e.target.files[0]);
        e.target.value = "";
      }
    }
  ), busy ? scan.msg : "\u{1F4F7} Scan a receipt or bank screenshot"), busy && /* @__PURE__ */ React.createElement("div", { className: "meter", style: { margin: "8px 0" } }, /* @__PURE__ */ React.createElement("i", { style: { width: scan.progress + "%" } })), scan.phase === "error" && /* @__PURE__ */ React.createElement("div", { className: "verdict red" }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, "\u2715"), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, "Couldn't read it"), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, scan.msg))), scan.phase === "done" && scan.msg && /* @__PURE__ */ React.createElement("div", { className: "verdict green" }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, "\u2713"), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, "Scanned"), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, scan.msg))), rows && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "scanlist" }, rows.map((r, i) => /* @__PURE__ */ React.createElement("div", { key: i, className: "scanrow" }, /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "checkbox",
      checked: r.include,
      onChange: () => setRows(rows.map((x, j) => j === i ? { ...x, include: !x.include } : x))
    }
  ), /* @__PURE__ */ React.createElement("div", { className: "s-main" }, /* @__PURE__ */ React.createElement("div", { className: "s-label" }, r.label), /* @__PURE__ */ React.createElement("div", { className: "s-controls" }, /* @__PURE__ */ React.createElement(
    "select",
    {
      className: "catpick kindpick",
      value: r.kind,
      onChange: (e) => setRows(rows.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))
    },
    /* @__PURE__ */ React.createElement("option", { value: "spend" }, "spending"),
    /* @__PURE__ */ React.createElement("option", { value: "income" }, "income"),
    /* @__PURE__ */ React.createElement("option", { value: "refund" }, "refund")
  ), r.kind !== "income" && !simpleMode && /* @__PURE__ */ React.createElement(
    "select",
    {
      className: "catpick",
      value: r.categoryId,
      onChange: (e) => setRows(rows.map((x, j) => j === i ? { ...x, categoryId: e.target.value } : x))
    },
    /* @__PURE__ */ React.createElement("option", { value: "" }, "\u{1F3F7} pick category"),
    categories.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.icon, " ", c.name))
  ))), /* @__PURE__ */ React.createElement("span", { className: "s-amt" + (r.kind === "income" ? " pos-amt" : r.kind === "refund" ? " ref-amt" : "") }, r.kind === "income" ? "+" : r.kind === "refund" ? "\u2212" : "", money(r.cents))))), /* @__PURE__ */ React.createElement("div", { className: "f-grid", style: { marginTop: 10 } }, /* @__PURE__ */ React.createElement("input", { type: "date", value: rowsDate, onChange: (e) => setRowsDate(e.target.value) }), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => {
    setRows(null);
    setScan({ phase: "idle", progress: 0, msg: "" });
  } }, "Back"), /* @__PURE__ */ React.createElement("button", { className: "save", onClick: importRows, disabled: !includedCount }, "Add ", includedCount, " item", includedCount === 1 ? "" : "s")), /* @__PURE__ */ React.createElement("div", { className: "hint" }, "Uses one date for all items \u2014 you can edit any of them later in Activity.")), !rows && /* @__PURE__ */ React.createElement("div", null, kind === "income" ? /* @__PURE__ */ React.createElement("div", { className: "cash-sub" }, "Card deposits sync from your bank — only cash you were handed needs logging.") : null, /* @__PURE__ */ React.createElement("div", { className: "f-grid" }, /* @__PURE__ */ React.createElement(
    "input",
    {
      className: "full",
      type: "number",
      inputMode: "decimal",
      step: "0.01",
      autoFocus: true,
      placeholder: kind === "income" ? "How much? $" : kind === "save" ? "Amount to set aside $ (negative = take back out)" : "Amount $ (negative = refund)",
      value: form.amount,
      onChange: (e) => setForm({ ...form, amount: e.target.value })
    }
  ), /* @__PURE__ */ React.createElement(
    "input",
    {
      placeholder: kind === "income" ? "From who? (optional)" : kind === "save" ? "Note (optional)" : "Where (e.g. Fred Meyer)",
      value: form.merchant,
      onChange: (e) => setForm({ ...form, merchant: e.target.value })
    }
  ), /* @__PURE__ */ React.createElement("input", { type: "date", value: form.date, onChange: (e) => setForm({ ...form, date: e.target.value }) }), kind === "spend" && !simpleMode && /* @__PURE__ */ React.createElement(
    "select",
    {
      className: "full",
      value: form.categoryId,
      onChange: (e) => setForm({ ...form, categoryId: e.target.value })
    },
    /* @__PURE__ */ React.createElement("option", { value: "" }, "Pick a category (or leave for later)"),
    categories.map((c) => /* @__PURE__ */ React.createElement("option", { key: c.id, value: c.id }, c.icon, " ", c.name))
  ), /* @__PURE__ */ React.createElement("button", { className: "save", onClick: save }, kind === "income" ? "Add cash" : "Save")), dupWarn && /* @__PURE__ */ React.createElement("div", { className: "verdict amber", style: { marginTop: 8, display: "block" } }, /* @__PURE__ */ React.createElement("b", null, "\u26a0 Possible duplicate"), /* @__PURE__ */ React.createElement("div", { className: "v-sub" }, "You already have ", money(C.parseDollars((form.amount || "").replace(/\\.$/, "")) || 0), " for \u201c", dupWarn.label, "\u201d on ", monthShort(C.monthOf(dupWarn.date)), " ", +dupWarn.date.slice(8, 10), "."), /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { marginTop: 8 } }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => setDupWarn(null) }, "Cancel"), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: commit }, "Add anyway"))), saveErr && /* @__PURE__ */ React.createElement("div", { className: "verdict red", style: { marginTop: 8 } }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, "\u2715"), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, "Not saved"), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, saveErr))))));
}
function Funds({ sinkingFunds, catById, adjustFund }) {
  const [amounts, setAmounts] = useState({});
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "screen-title" }, "Rainy-day funds"), /* @__PURE__ */ React.createElement("p", { className: "screen-sub" }, "Big bills you can see coming. Save a little monthly so the repair bill lands on a full jar, not your cushion."), sinkingFunds.map((f) => {
    const st = C.fundStatus(f, TODAY);
    const cat = catById[f.categoryId];
    const pct = f.targetBalance > 0 ? f.balance / f.targetBalance : 0;
    const funded = st.remaining === 0;
    return /* @__PURE__ */ React.createElement("section", { key: f.id, className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "row-line" }, /* @__PURE__ */ React.createElement("span", { className: "row-name" }, /* @__PURE__ */ React.createElement("span", { className: "ic" }, cat ? cat.icon : "\u25CD"), f.name), /* @__PURE__ */ React.createElement("span", { className: "row-amt" }, fmt0(f.balance), " ", /* @__PURE__ */ React.createElement("small", null, "of ", fmt0(f.targetBalance)))), /* @__PURE__ */ React.createElement("div", { className: "meter" + (st.onTrack ? "" : " warn-track") }, /* @__PURE__ */ React.createElement("i", { style: { width: Math.min(100, pct * 100) + "%" } })), /* @__PURE__ */ React.createElement("div", { className: "row-meta" }, /* @__PURE__ */ React.createElement("span", null, money(st.setAside), "/mo planned"), funded ? /* @__PURE__ */ React.createElement("span", { className: "tag ok" }, "\u2713 full") : !st.onTrack ? /* @__PURE__ */ React.createElement("span", { className: "tag close" }, "\u23F3 behind \u2014 add ", money(st.catchUp), "/mo") : st.monthsUntilFunded !== Infinity ? /* @__PURE__ */ React.createElement("span", null, "full in ~", st.monthsUntilFunded, " mo") : null), /* @__PURE__ */ React.createElement("div", { className: "fund-actions" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        inputMode: "decimal",
        placeholder: "Amount $",
        value: amounts[f.id] || "",
        onChange: (e) => setAmounts({ ...amounts, [f.id]: e.target.value })
      }
    ), /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: () => {
      adjustFund(f.id, amounts[f.id], 1);
      setAmounts({ ...amounts, [f.id]: "" });
    } }, "Add"), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: () => {
      adjustFund(f.id, amounts[f.id], -1);
      setAmounts({ ...amounts, [f.id]: "" });
    } }, "Take out")));
  }), /* @__PURE__ */ React.createElement("div", { className: "footnote" }, "Moving money here isn't spending \u2014 it never touches your monthly budget."));
}
function Acc({ title, cap, children, defaultOpen }) {
  const [open, setOpen] = useState(!!defaultOpen);
  return /* @__PURE__ */ React.createElement("section", { className: "card acc" + (open ? " open" : "") }, /* @__PURE__ */ React.createElement("button", { className: "acc-head", onClick: () => setOpen((o) => !o) }, /* @__PURE__ */ React.createElement("span", { className: "acc-txt" }, /* @__PURE__ */ React.createElement("span", { className: "acc-title" }, title), cap ? /* @__PURE__ */ React.createElement("span", { className: "acc-cap" }, cap) : null), /* @__PURE__ */ React.createElement("svg", { className: "acc-chev", width: "16", height: "16", viewBox: "0 0 16 16", "aria-hidden": "true" }, /* @__PURE__ */ React.createElement(
    "path",
    {
      d: "M4 6l4 4 4-4",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2",
      strokeLinecap: "round",
      strokeLinejoin: "round"
    }
  ))), open && /* @__PURE__ */ React.createElement("div", { className: "acc-body" }, children));
}
function Settings(p) {
  // Reconnect deep-link: open the bank panels so the flow lands ready.
  const [reconnOpen] = useState(() => { try { return localStorage.getItem("stash.reconnect") === "1"; } catch (e) { return false; } });
  // Home's "Make answers real" card lands on the right group (stash.open = plan | bills | banks | privacy).
  const [openGroup] = useState(() => { try { const g = localStorage.getItem("stash.open") || ""; if (g) localStorage.removeItem("stash.open"); return g; } catch (e) { return ""; } });
  const {
    settings,
    baseline,
    setSetting,
    data,
    exportJSON,
    importJSON,
    rev,
    syncCfg,
    setSyncCfg,
    syncInfo,
    runSync,
    sfMap,
    setSfRole,
    disconnectBank
  } = p;
  const [check, setCheck] = useState(null);
  const [importErr, setImportErr] = useState(false);
  const [resetArmed, setResetArmed] = useState(false);
  const [sc, setSc] = useState(() => syncCfg || { repo: "", token: "", pass: "", enabled: false });
  const applySync = (enabled) => {
    const cfg = { ...sc, repo: sc.repo.trim(), enabled };
    setSc(cfg);
    setSyncCfg(cfg);
    if (enabled) setTimeout(runSync, 50);
  };
  const methods = [
    ["DEFAULT", "Cautious (recommended)", "Plans around the lower of your recent average and your slowest month. Best for uneven income."],
    ["AVERAGE_3M", "Recent average", "The average of your last three months of deposits."],
    ["TRAILING_LOW", "Slowest month +10%", "Your worst recent month with a small buffer."],
    ["MANUAL", "I'll set it myself", "Type the monthly amount you want to plan around."]
  ];
  const setMoney = (key) => (e) => {
    const cents = C.parseDollars(e.target.value);
    if (cents != null) setSetting(key, cents);
  };
  const runCheck = () => {
    const a = window.runBudgetTests(C, window.BudgetTestSeed || SEED);
    const b = window.runReceiptTests ? window.runReceiptTests(window.BudgetReceipt, (window.BudgetTestSeed || SEED).categories) : { pass: 0, fail: 0, log: [] };
    const s = window.runSyncTests && window.BudgetSync ? window.runSyncTests(window.BudgetSync) : { pass: 0, fail: 0, log: [] };
    setCheck({
      pass: a.pass + b.pass + s.pass,
      fail: a.fail + b.fail + s.fail,
      log: a.log.concat(b.log, s.log)
    });
  };
  const PERIODS = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  const SCHED_LABEL = { weekly: "weekly", biweekly: "every 2 weeks", semimonthly: "twice a month", monthly: "monthly" };
  const pay = settings.paycheck || {};
  const paySched = pay.schedule || "biweekly";
  const applyPaycheck = (next) => {
    const merged = { schedule: "biweekly", ...pay, ...next };
    setSetting("paycheck", merged);
    const per = PERIODS[merged.schedule] || 26;
    setSetting("monthlyIncome", (merged.amount || 0) > 0 ? Math.round(merged.amount * per / 12) : 0);
    setSetting("planTs", Date.now());
  };
  const payMonthly = (pay.amount || 0) > 0 ? Math.round(pay.amount * (PERIODS[paySched] || 26) / 12) : 0;
  const planCap = [
    (settings.monthlyIncome || 0) > 0 ? fmt0(settings.monthlyIncome) + " in" : null,
    (settings.monthlySavings || 0) > 0 ? fmt0(settings.monthlySavings) + " saved" : null
  ].filter(Boolean).join(" \xB7 ") || "income \xB7 savings";
  return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h2", { className: "screen-title" }, "Settings"), /* @__PURE__ */ React.createElement(Acc, { title: "Your plan", cap: "income \u00b7 savings \u00b7 bills", defaultOpen: openGroup === "plan" || openGroup === "bills" }, /* @__PURE__ */ React.createElement(Acc, { title: "Monthly plan", cap: planCap, defaultOpen: openGroup === "plan" }, /* @__PURE__ */ React.createElement(
    Acc,
    {
      title: "Income",
      cap: (settings.incomeMode || "paycheck") === "freelance" ? "freelance · paced by your bank" : (settings.monthlyIncome || 0) > 0 ? (pay.amount || 0) > 0 ? money(pay.amount) + " " + SCHED_LABEL[paySched] + " \xB7 " + fmt0(settings.monthlyIncome) + "/mo" : fmt0(settings.monthlyIncome) + "/mo take-home" : "off"
    },
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "How money comes in", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "sets what Home paces against")), /* @__PURE__ */ React.createElement(
      "select",
      {
        className: "statepick",
        value: settings.incomeMode || "paycheck",
        onChange: (e) => setSetting("incomeMode", e.target.value)
      },
      /* @__PURE__ */ React.createElement("option", { value: "paycheck" }, "Regular paycheck"),
      /* @__PURE__ */ React.createElement("option", { value: "hourly" }, "Hourly · checks vary"),
      /* @__PURE__ */ React.createElement("option", { value: "freelance" }, "Freelance · no payday")
    )),
    (settings.incomeMode || "paycheck") === "freelance" && /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 2 } }, "Home paces what's in the bank across the rest of the month — every payment that lands stretches the answer. The payday fields below are ignored in this mode."),
    (settings.incomeMode || "paycheck") !== "freelance" && /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, (settings.incomeMode || "paycheck") === "hourly" ? "Typical take-home per check" : "Direct deposit per paycheck"), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "pc" + rev,
        type: "number",
        inputMode: "decimal",
        step: "0.01",
        defaultValue: pay.amount ? (pay.amount / 100).toFixed(2) : "",
        placeholder: "e.g. 2500",
        onBlur: (e) => {
          const c = C.parseDollars(e.target.value);
          if (c != null) applyPaycheck({ amount: c });
        }
      }
    )),
    (settings.incomeMode || "paycheck") !== "freelance" && /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Pay schedule"), /* @__PURE__ */ React.createElement(
      "select",
      {
        className: "statepick",
        value: paySched,
        onChange: (e) => applyPaycheck({ schedule: e.target.value })
      },
      /* @__PURE__ */ React.createElement("option", { value: "weekly" }, "Weekly"),
      /* @__PURE__ */ React.createElement("option", { value: "biweekly" }, "Every 2 weeks"),
      /* @__PURE__ */ React.createElement("option", { value: "semimonthly" }, "Twice a month"),
      /* @__PURE__ */ React.createElement("option", { value: "monthly" }, "Monthly")
    )),
    (settings.incomeMode || "paycheck") !== "freelance" && /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Next payday", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "powers “left until payday” on the home screen")), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "date",
        className: pay.payDate ? void 0 : "date-empty",
        placeholder: "Pick a date",
        style: { width: 150 },
        defaultValue: pay.payDate || "",
        onChange: (e) => applyPaycheck({ payDate: e.target.value })
      }
    )),
    (settings.incomeMode || "paycheck") !== "freelance" && payMonthly > 0 && /* @__PURE__ */ React.createElement("div", { className: "taxbox" }, /* @__PURE__ */ React.createElement("div", { className: "tax-net" }, fmt0(payMonthly), /* @__PURE__ */ React.createElement("span", null, "/mo take-home")))
  ), /* @__PURE__ */ React.createElement(
    Acc,
    {
      title: "Savings",
      cap: (settings.monthlySavings || 0) > 0 ? fmt0(settings.monthlySavings) + "/mo" + ((settings.savingsGoal || 0) > 0 ? " \xB7 goal " + fmt0(settings.savingsGoal) : "") : "off"
    },
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Amount per month", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "set aside on the 1st, before anything else")), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "ms" + rev,
        type: "number",
        inputMode: "decimal",
        defaultValue: ((settings.monthlySavings || 0) / 100).toFixed(0),
        onBlur: (e) => {
          const c = C.parseDollars(e.target.value);
          if (c != null) {
            setSetting("monthlySavings", c);
            setSetting("planTs", Date.now());
          }
        }
      }
    )),
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Savings goal", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "shows progress on the Saved up tile")), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "sg" + rev,
        type: "number",
        inputMode: "decimal",
        defaultValue: ((settings.savingsGoal || 0) / 100).toFixed(0),
        onBlur: setMoney("savingsGoal")
      }
    ))
  ), null), /* @__PURE__ */ React.createElement(
    Acc,
    {
      title: "Safety net",
      cap: (settings.bankAnchor ? fmt0(settings.bankAnchor.cents) + " in the bank \xB7 " : "") + settings.targetRunway + "-mo goal"
    },
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Savings starting point", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, `what's in savings before any "set aside" entries`)), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "ss" + rev,
        type: "number",
        inputMode: "decimal",
        defaultValue: ((settings.savedStart || 0) / 100).toFixed(0),
        onBlur: setMoney("savedStart")
      }
    )),
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Keep at least", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "a bank floor the decider won't let you drop under")), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "bf" + rev,
        type: "number",
        inputMode: "decimal",
        defaultValue: ((settings.balanceFloor || 0) / 100).toFixed(0),
        onBlur: setMoney("balanceFloor")
      }
    )),
    /* @__PURE__ */ React.createElement("div", { className: "field" }, /* @__PURE__ */ React.createElement("label", null, "Goal", /* @__PURE__ */ React.createElement("span", { className: "f-sub" }, "months it should cover")), /* @__PURE__ */ React.createElement(
      "input",
      {
        key: "tr" + rev,
        type: "number",
        inputMode: "numeric",
        defaultValue: settings.targetRunway,
        onBlur: (e) => {
          const n = parseInt(e.target.value, 10);
          if (isFinite(n) && n > 0) setSetting("targetRunway", n);
        }
      }
    ))
  ), /* @__PURE__ */ React.createElement(Acc, { defaultOpen: openGroup === "bills", title: "Recurring & upcoming", cap: (settings.commitments || []).length ? (settings.commitments.length + " item" + (settings.commitments.length === 1 ? "" : "s")) : "auto" }, /* @__PURE__ */ React.createElement(CommitmentsSetup, { settings, setSetting }))), /* @__PURE__ */ React.createElement(Acc, { title: "Banks & sync", cap: "connections \u00b7 your devices", defaultOpen: reconnOpen || openGroup === "banks" }, /* @__PURE__ */ React.createElement(Acc, { defaultOpen: reconnOpen || openGroup === "banks", title: tr("set_banks"), cap: (settings.bankLinks || []).length ? ((settings.bankLinks.length) + " bank" + (settings.bankLinks.length === 1 ? "" : "s")) : tr("set_banks_none") }, /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 0, marginBottom: 12 } }, "Read-only connections. In My Stash can see balances and transactions — it can never move your money, and your data stays encrypted on this device."), /* @__PURE__ */ React.createElement("div", { className: "bank-src" }, /* @__PURE__ */ React.createElement("span", null, "Connection source"), /* @__PURE__ */ React.createElement("select", { value: settings.bankProviderMode === "relay" ? "relay" : "plaid", onChange: (e) => setSetting("bankProviderMode", e.target.value), "aria-label": "Bank connection source" }, /* @__PURE__ */ React.createElement("option", { value: "plaid" }, "Plaid (tap & log in) · at cost"), /* @__PURE__ */ React.createElement("option", { value: "relay" }, "SimpleFIN (paste token) · $1.50/mo to SimpleFIN"))), /* @__PURE__ */ React.createElement("details", { className: "hint-more" }, /* @__PURE__ */ React.createElement("summary", null, "Pricing & how connections work"), /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 8 } }, "The app is free, always. SimpleFIN sync is free from us (SimpleFIN itself charges $1.50/mo, paid to them directly). Plaid links use an at-cost Plaid Pass because Plaid bills us per connected bank — ", /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/pricing", target: "_blank", rel: "noopener" }, "pricing"), ". Step-by-step: ", /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/connect", target: "_blank", rel: "noopener" }, "how to connect"), "."), /* @__PURE__ */ React.createElement("div", { className: "hint" }, "Adding or removing a bank takes effect on this device right away; other devices catch up at the next sync.")), /* @__PURE__ */ React.createElement(BankConnect, { settings, setSetting, disconnectBank })), /* @__PURE__ */ React.createElement(
    Acc,
    { title: "Sync across devices", cap: "automatic" },
    /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 0 } }, "Your devices stay in sync automatically in the background — nothing to set up. The synced copy is encrypted on this device before it leaves, so the server only ever holds ciphertext it cannot read.")
  )), /* @__PURE__ */ React.createElement(Acc, { defaultOpen: openGroup === "privacy", title: "Privacy & data", cap: "lock \u00b7 export \u00b7 self-check" }, /* @__PURE__ */ React.createElement(Acc, { title: "Your data", cap: "export \xB7 import \xB7 start over" }, /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { marginTop: 0 } }, /* @__PURE__ */ React.createElement("button", { className: "btn primary", onClick: exportJSON }, "Export backup"), /* @__PURE__ */ React.createElement("label", { className: "btn quiet filelabel" }, "Import backup", /* @__PURE__ */ React.createElement(
    "input",
    {
      type: "file",
      accept: "application/json",
      style: { display: "none" },
      onChange: (e) => {
        const f = e.target.files[0];
        if (f) {
          setImportErr(false);
          importJSON(f, () => setImportErr(true));
        }
      }
    }
  )), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", style: { marginTop: 8, marginRight: 8 }, onClick: () => {
    const txt = p.makeDiag ? p.makeDiag() : "";
    const done = () => buzz(8);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done); 
    const blob = new Blob([txt], { type: "text/plain" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "inmystash-diagnostic.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } }, "Copy diagnostic report"), /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 6, marginBottom: 2 } }, "Numbers look wrong? This copies (and downloads) this month\u2019s ledger exactly as the app sees it \u2014 every counted and excluded row. It stays on your device unless you choose to share it."), /* @__PURE__ */ React.createElement("button", { className: "btn quiet", style: { marginTop: 8 }, onClick: () => setSetting("onboarded", false) }, "Replay welcome tour"), /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: 6, marginBottom: 2 } }, "Walks you through the welcome again — your transactions, income, savings, and settings stay exactly as they are."), /* @__PURE__ */ React.createElement("button", { className: "btn danger-quiet", onClick: () => {
    if (resetArmed) { setResetArmed(false); try { localStorage.removeItem("budget:sync:v1"); } catch (e) {} STORE.wipe().finally(() => location.reload()); }
    else { setResetArmed(true); setTimeout(() => setResetArmed(false), 3e3); }
  } }, resetArmed ? "Tap again to erase everything" : "Start over")), importErr && /* @__PURE__ */ React.createElement("div", { className: "verdict red", style: { marginTop: 10 } }, /* @__PURE__ */ React.createElement("span", { className: "v-ic" }, "✕"), /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, "Couldn't read that file"), /* @__PURE__ */ React.createElement("span", { className: "v-sub" }, "It wasn't a valid backup — your current data is untouched.")))), /* @__PURE__ */ React.createElement(
    Acc,
    {
      title: "Self-check",
      cap: check ? check.fail === 0 ? "\u2713 all " + check.pass + " passed" : "\u2715 " + check.fail + " failed" : "verify the app's math"
    },
    /* @__PURE__ */ React.createElement("div", { className: "btn-row", style: { marginTop: 0 } }, /* @__PURE__ */ React.createElement("button", { className: "btn quiet", onClick: runCheck }, "Run self-check")),
    check && /* @__PURE__ */ React.createElement("div", { className: "selfcheck" }, check.fail === 0 ? /* @__PURE__ */ React.createElement("span", { className: "tag ok" }, "\u2713 all ", check.pass, " checks passed") : /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("span", { className: "tag over" }, "\u2715 ", check.fail, " failed"), /* @__PURE__ */ React.createElement("div", { className: "fails" }, check.log.filter((l) => l[0] === "fail").map((l) => l[1]).join("\n"))))
  ), /* @__PURE__ */ React.createElement(Acc, { defaultOpen: openGroup === "privacy", title: "App lock", cap: settings.lock && settings.lock.enabled ? "On · 6-digit PIN" : "Off" }, /* @__PURE__ */ React.createElement(LockSetup, { settings, setSetting, data }))), /* @__PURE__ */ React.createElement(Acc, { title: "App", cap: "language \u00b7 text size \u00b7 about" }, /* @__PURE__ */ React.createElement(Acc, { title: "App & data", cap: "build " + BUILD_ID }, /* @__PURE__ */ React.createElement("div", { className: "lock-row", style: { marginTop: 0, marginBottom: 10 } }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: 16, fontWeight: 700, letterSpacing: "-.01em", color: "var(--ink)" } }, tr("set_language")), /* @__PURE__ */ React.createElement("select", { value: settings.lang || "system", onChange: (e) => setSetting("lang", e.target.value), "aria-label": tr("set_language") }, /* @__PURE__ */ React.createElement("option", { value: "system" }, tr("set_language_system")), Object.keys(LANG_NAMES).map((code) => /* @__PURE__ */ React.createElement("option", { key: code, value: code }, LANG_NAMES[code])))), /* @__PURE__ */ React.createElement("div", { className: "hint", style: { marginTop: -4, marginBottom: 10 } }, "Translated so far: the welcome and lock screens. Everything else is in English for now."), /* @__PURE__ */ React.createElement("div", { className: "lock-row", style: { marginTop: 0, marginBottom: 10 } }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: 16, fontWeight: 700, letterSpacing: "-.01em", color: "var(--ink)" } }, "Text size"), /* @__PURE__ */ React.createElement("select", { value: String(settings.uiScale || 1), onChange: (e) => setSetting("uiScale", +e.target.value), "aria-label": "Text size" }, /* @__PURE__ */ React.createElement("option", { value: "1" }, "Default"), /* @__PURE__ */ React.createElement("option", { value: "1.15" }, "Large"), /* @__PURE__ */ React.createElement("option", { value: "1.3" }, "Largest")))), /* @__PURE__ */ React.createElement(Acc, { title: "About" }, /* @__PURE__ */ React.createElement("div", { className: "sub", style: { marginTop: 0 } }, "In My Stash is a decision-support tool, not licensed financial advice. Money is stored as exact cents; totals are always recomputed from your transactions, never stored."), /* @__PURE__ */ React.createElement("div", { className: "about-links" }, /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/pricing", target: "_blank", rel: "noopener" }, "Pricing"), !nativePlaidBridge() && /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/support", target: "_blank", rel: "noopener" }, "\u2665 Keep it free"), /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/privacy", target: "_blank", rel: "noopener" }, "Privacy Policy"), /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/terms", target: "_blank", rel: "noopener" }, "Terms"), /* @__PURE__ */ React.createElement("a", { href: "https://inmystash.com/security-whitepaper", target: "_blank", rel: "noopener" }, "Security")))), (STORE.corrupted || STORE.saveFailed) && /* @__PURE__ */ React.createElement("div", { className: "footnote" }, STORE.corrupted ? "\u26A0 previous save was unreadable \u2014 a backup copy was kept" : "\u26A0 saving to this browser failed \u2014 use Export to keep your data"));
}
var __booted = false;
function __bootMount(){
  if (__booted) return; __booted = true;
  ReactDOM.createRoot(document.getElementById("root")).render(
    /* @__PURE__ */ React.createElement(Boundary, null, /* @__PURE__ */ React.createElement(App, null))
  );
  var lift = function(){ var el = document.getElementById("boot-splash"); if (!el) return; el.style.transition = "opacity .28s ease"; el.style.opacity = "0"; setTimeout(function(){ el && el.remove(); }, 300); };
  requestAnimationFrame(function(){ requestAnimationFrame(lift); });
  setTimeout(lift, 4000);
}
// Let the static branded splash paint first (killing the cold-launch black
// screen + WebKit unpainted-view blank), THEN run the heavy first render.
// Two RAFs order it after paint; a setTimeout guarantees the mount even when
// RAF is throttled (hidden/backgrounded launch), whichever fires first wins.
requestAnimationFrame(function(){ requestAnimationFrame(__bootMount); });
setTimeout(__bootMount, 250);

