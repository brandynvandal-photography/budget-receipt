/* app UI (precompiled from JSX) */
const { useState, useEffect, useMemo, useCallback, useRef, Component } = React;
const C = window.BudgetCore;
const I = window.BudgetInsights;
const PL = window.BudgetPlaces;
const PD = window.StashPayday;
const CR = window.StashCredit;
const BL = window.BudgetLink;
const SEED = window.BudgetSeed;
const STORE = window.BudgetStorage;
const SCHEMA_VERSION = 13;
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
    if (!data.deleted)
      data.deleted = {
        txns: [],
        income: [],
      };
    data.schemaVersion = 4;
  },
  function v4_to_v5(data) {
    if (!data.categories.some((c) => c.id === "bills")) {
      data.categories.push({
        id: "bills",
        name: "Bills",
        class: "NEED",
        carryover: "STRICT",
        icon: "\u{1F4C4}",
      });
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
      if (Array.isArray(data.deleted.txns)) data.deleted.txns = data.deleted.txns.filter((id) => !drop(id));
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
    (data.categories || []).forEach((c) => {
      if (c.class === "SAVING") saveIds[c.id] = 1;
    });
    const del = (data.deleted = data.deleted || {
      txns: [],
      income: [],
    });
    data.txns = (data.txns || []).filter((t) => {
      const id = String((t && t.id) || "");
      const isBill = id.startsWith("recbill");
      const manualSpend =
        id && !id.startsWith("sf-") && !id.startsWith("rec") && !t.isTransfer && !saveIds[t.categoryId];
      if (isBill || manualSpend) {
        del.txns.push(id);
        return false;
      }
      return true;
    });
    del.txns = del.txns.slice(-1e3);
    delete data.bills;
    // "Bills" is now just a label you can tag a spend with — neutral class
    // so it never feeds NEED-burn, runway, or allocation (no number moves).
    const bc = (data.categories || []).find((c) => c.id === "bills");
    if (bc) bc.class = "BILL";
    else if (data.categories)
      data.categories.push({
        id: "bills",
        name: "Bills",
        class: "BILL",
        carryover: "STRICT",
        icon: "\u{1F4C4}",
      });
    data.schemaVersion = 9;
  },
  function v9_to_v10(data) {
    // "General" catch-all label for miscellaneous spending. Discretionary
    // (WANT class), so it never feeds NEED-burn / runway — tagging just
    // organizes it in Trends. Numbers are unaffected.
    if (data.categories && !data.categories.some((c) => c.id === "gen")) {
      data.categories.push({
        id: "gen",
        name: "General",
        class: "WANT",
        carryover: "STRICT",
        icon: "\u{1F6CD}️",
      });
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
  },
  function v12_to_v13(data) {
    // _c = when an entry was created. The bank-balance anchor used to compare
    // _m (last modified), so re-categorizing an old manual entry made it count
    // as brand-new spending against the balance. Existing entries take their
    // last-modified time as the best known creation time.
    ["txns", "income"].forEach((k) =>
      (data[k] || []).forEach((r) => {
        if (r && r._c == null && r._m != null) r._c = r._m;
      }),
    );
    data.schemaVersion = 13;
  },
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
  } catch (e) {}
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
// When an entry was created (falls back to last-modified for entries from
// builds before _c existed). Anchored balances count only entries born after
// the anchor, so editing an old entry never re-counts it.
const createdAt = (x) => (x && x._c != null ? x._c : (x && x._m) || 0);
function validShape(d) {
  return (
    d &&
    Array.isArray(d.txns) &&
    Array.isArray(d.income) &&
    Array.isArray(d.categories) &&
    d.settings &&
    typeof d.settings === "object"
  );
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
    deleted: {
      txns: [],
      income: [],
    },
    schemaVersion: s.schemaVersion,
  });
}
function todayISO(at) {
  const d = at || new Date();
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
const BUILD_ID = "2026-12-30.65";
const CURRENT_MONTH = TODAY.slice(0, 7);

/* ---- i18n: follows the device language by default; the core experience is
   translated into the most-spoken US languages, English as fallback. Deep
   help/settings text stays English for now (extendable key by key). ---- */
const LANG_NAMES = {
  en: "English",
  es: "Español",
  zh: "中文",
  vi: "Tiếng Việt",
  tl: "Tagalog",
  ko: "한국어",
};
const RTL_LANGS = {};
const STRINGS = {
  en: {
    nav_home: "Home",
    nav_activity: "Activity",
    nav_map: "Map",
    nav_stash: "Stash",
    ask_stash: "Stash",
    ask_or: "or",
    ask_spend: "spend",
    ask_ghost: "What's in your stash?",
    v_stash: "Stash it.",
    v_spend: "Spend it.",
    v_yourcall: "Your call.",
    v_safetynet: "Use your safety net.",
    v_pinch: "It'll pinch.",
    v_need: "Only if you need it.",
    r_after: "After this",
    r_perday: "Per day",
    r_fine: "Green up to",
    lock_title: "Enter your PIN",
    lock_sub: "In My Stash is locked to keep your money private.",
    lock_unlock_sub: "Enter your PIN to unlock In My Stash.",
    lock_forgot: "Forgot PIN?",
    lock_erase_q: "Permanently erase all data and start fresh?",
    lock_erase: "Erase everything",
    btn_add: "Add",
    btn_cancel: "Cancel",
    btn_notnow: "Not now",
    btn_save: "Save",
    btn_continue: "Continue",
    btn_back: "Back",
    ob_welcome_h: "Welcome to In My Stash",
    ob_welcome_p: "In My Stash answers “Stash or spend?” from your real bank balance.",
    ob_getstarted: "Get started",
    ob_privacy_eyebrow: "Your privacy",
    ob_privacy_h: "Your money stays yours",
    ob_priv1: "Your data is encrypted before it ever syncs.",
    ob_priv2: "Backups are end-to-end encrypted and we can't read them.",
    ob_priv3: "Nothing is ever sold or shared and it's yours to export or erase anytime.",
    ob_priv4: "In My Stash is a decision tool and is not licensed financial advice.",
    ob_read_privacy: "Read our full privacy policy →",
    ob_iunderstand: "I understand",
    ob_basics_h: "Your money basics",
    ob_ready_h: "You're all set",
    ob_start: "Start using In My Stash",
    ob_bank_eyebrow: "Optional",
    ob_bank_h: "Connect a bank",
    ob_bank_p: "Your spending and deposits then track themselves from your real accounts.",
    ob_bank_r1: "Read-only access sees balances and transactions but can never move your money.",
    ob_bank_r2: "Your data stays encrypted on your device and we hold only a read-only key instead of your login.",
    ob_bank_cta: "Connect a bank",
    ob_bank_add: "Connect another",
    ob_bank_skip: "Skip",
    ob_bank_pick_h: "Choose your bank",
    ob_bank_working: "Connecting…",
    ob_bank_connected: "Connected",
    ob_bank_secure: "Read-only · stays encrypted on your device",
    bank_disconnect: "Disconnect",
    set_banks: "Connected banks",
    set_banks_none: "No banks connected",
    set_language: "Language",
    set_language_system: "System default",
  },
  es: {
    nav_home: "Inicio",
    nav_activity: "Actividad",
    nav_map: "Mapa",
    nav_stash: "Ahorro",
    ask_stash: "Guardar",
    ask_or: "o",
    ask_spend: "gastar",
    ask_ghost: "¿Qué hay en tu alcancía?",
    v_stash: "Guárdalo.",
    v_spend: "Gástalo.",
    v_yourcall: "Tú decides.",
    v_safetynet: "Usa tu colchón.",
    v_pinch: "Va a apretar.",
    v_need: "Solo si lo necesitas.",
    r_after: "Después",
    r_perday: "Por día",
    r_fine: "Seguro hasta",
    lock_title: "Ingresa tu PIN",
    lock_sub: "In My Stash está bloqueado para proteger tu dinero.",
    lock_unlock_sub: "Ingresa tu PIN para desbloquear In My Stash.",
    lock_forgot: "¿Olvidaste tu PIN?",
    lock_erase_q: "¿Borrar todos los datos y empezar de nuevo? No se puede deshacer.",
    lock_erase: "Borrar todo",
    btn_add: "Añadir",
    btn_cancel: "Cancelar",
    btn_notnow: "Ahora no",
    btn_save: "Guardar",
    btn_continue: "Continuar",
    btn_back: "Atrás",
    ob_welcome_h: "Bienvenido a In My Stash",
    ob_welcome_p:
      "In My Stash responde una sola pregunta —¿guardar o gastar?— con lo que de verdad hay en tu banco, sin adivinar.",
    ob_getstarted: "Empezar",
    ob_privacy_eyebrow: "Tu privacidad",
    ob_privacy_h: "Tu dinero es solo tuyo",
    ob_priv1: "Tus datos se cifran antes de sincronizarse.",
    ob_priv2: "Las copias están cifradas de extremo a extremo. No podemos leerlas.",
    ob_priv3: "Nada se vende ni se comparte. Exporta o borra todo cuando quieras.",
    ob_priv4: "In My Stash es una herramienta de decisión, no asesoría financiera.",
    ob_iunderstand: "Entiendo",
    ob_basics_h: "Lo básico de tu dinero",
    ob_ready_h: "¡Todo listo!",
    ob_start: "Empezar a usar In My Stash",
    set_language: "Idioma",
    set_language_system: "Predeterminado del sistema",
  },
  zh: {
    nav_home: "首页",
    nav_activity: "记录",
    nav_map: "地图",
    nav_stash: "存款",
    ask_stash: "存起来",
    ask_or: "还是",
    ask_spend: "花掉",
    ask_ghost: "你的存钱罐里有多少？",
    v_stash: "先存着。",
    v_spend: "花吧。",
    v_yourcall: "你来定。",
    v_safetynet: "动用应急金。",
    lock_title: "输入 PIN 码",
    lock_sub: "In My Stash 已锁定，保护你的隐私。",
    lock_unlock_sub: "输入 PIN 码解锁 In My Stash。",
    lock_forgot: "忘记 PIN 码？",
    lock_erase_q: "清除所有数据并重新开始？此操作无法撤销。",
    lock_erase: "清除全部",
    btn_add: "添加",
    btn_cancel: "取消",
    btn_notnow: "暂不",
    btn_save: "保存",
    btn_continue: "继续",
    btn_back: "返回",
    ob_welcome_h: "欢迎使用 In My Stash",
    ob_welcome_p: "In My Stash 只回答一个问题——存起来还是花掉？——依据你银行里真实的余额，而不是猜测。",
    ob_getstarted: "开始",
    ob_privacy_eyebrow: "你的隐私",
    ob_privacy_h: "你的钱只属于你",
    ob_priv1: "你的数据在同步前就已加密。",
    ob_priv2: "备份采用端到端加密，我们无法读取。",
    ob_priv3: "绝不出售或分享。随时可导出或全部清除。",
    ob_priv4: "In My Stash 是决策工具，并非持牌理财建议。",
    ob_iunderstand: "我明白了",
    ob_basics_h: "你的资金基本设置",
    ob_ready_h: "都设置好了",
    ob_start: "开始使用 In My Stash",
    set_language: "语言",
    set_language_system: "跟随系统",
  },
  vi: {
    nav_home: "Trang chủ",
    nav_activity: "Hoạt động",
    nav_map: "Bản đồ",
    nav_stash: "Để dành",
    ask_stash: "Để dành",
    ask_or: "hay",
    ask_spend: "tiêu",
    ask_ghost: "Bạn để dành được bao nhiêu?",
    v_stash: "Để dành đi.",
    v_spend: "Cứ tiêu.",
    v_yourcall: "Tùy bạn.",
    v_safetynet: "Dùng quỹ dự phòng.",
    lock_title: "Nhập mã PIN",
    lock_sub: "In My Stash đã khóa để bảo mật tiền của bạn.",
    lock_unlock_sub: "Nhập mã PIN để mở khóa In My Stash.",
    lock_forgot: "Quên mã PIN?",
    lock_erase_q: "Xóa toàn bộ dữ liệu và bắt đầu lại? Không thể hoàn tác.",
    lock_erase: "Xóa tất cả",
    btn_add: "Thêm",
    btn_cancel: "Hủy",
    btn_notnow: "Để sau",
    btn_save: "Lưu",
    btn_continue: "Tiếp tục",
    btn_back: "Quay lại",
    ob_welcome_h: "Chào mừng đến In My Stash",
    ob_welcome_p:
      "In My Stash trả lời một câu hỏi — để dành hay tiêu? — dựa trên số dư thật trong ngân hàng, không phải phỏng đoán.",
    ob_getstarted: "Bắt đầu",
    ob_privacy_eyebrow: "Quyền riêng tư",
    ob_privacy_h: "Tiền của bạn là của bạn",
    ob_priv1: "Dữ liệu của bạn được mã hóa trước khi đồng bộ.",
    ob_priv2: "Bản sao lưu được mã hóa đầu-cuối. Chúng tôi không đọc được.",
    ob_priv3: "Không bán hay chia sẻ. Xuất hoặc xóa hết bất cứ lúc nào.",
    ob_priv4: "In My Stash là công cụ hỗ trợ quyết định, không phải tư vấn tài chính.",
    ob_iunderstand: "Tôi hiểu",
    ob_basics_h: "Cơ bản về tiền của bạn",
    ob_ready_h: "Xong rồi!",
    ob_start: "Bắt đầu dùng In My Stash",
    set_language: "Ngôn ngữ",
    set_language_system: "Theo hệ thống",
  },
  tl: {
    nav_home: "Home",
    nav_activity: "Aktibidad",
    nav_map: "Mapa",
    nav_stash: "Ipon",
    ask_stash: "Itago",
    ask_or: "o",
    ask_spend: "gastusin",
    ask_ghost: "Magkano ang naitago mo?",
    v_stash: "Itago mo.",
    v_spend: "Gastusin mo.",
    v_yourcall: "Ikaw ang bahala.",
    v_safetynet: "Gamitin ang ipon mo.",
    lock_title: "Ilagay ang PIN",
    lock_sub: "Naka-lock ang In My Stash para pribado ang pera mo.",
    lock_unlock_sub: "Ilagay ang PIN para i-unlock ang In My Stash.",
    lock_forgot: "Nakalimutan ang PIN?",
    lock_erase_q: "Burahin lahat ng data at magsimula ulit? Hindi ito maibabalik.",
    lock_erase: "Burahin lahat",
    btn_add: "Idagdag",
    btn_cancel: "Kanselahin",
    btn_notnow: "Sa ibang pagkakataon",
    btn_save: "I-save",
    btn_continue: "Magpatuloy",
    btn_back: "Bumalik",
    ob_welcome_h: "Maligayang pagdating sa In My Stash",
    ob_welcome_p:
      "Sinasagot ng In My Stash ang isang tanong — itago o gastusin? — base sa totoong laman ng bangko mo, hindi hula.",
    ob_getstarted: "Magsimula",
    ob_privacy_eyebrow: "Iyong privacy",
    ob_privacy_h: "Sa iyo lang ang pera mo",
    ob_priv1: "Naka-encrypt ang data mo bago ito mag-sync.",
    ob_priv2: "Naka-end-to-end encrypt ang backup. Hindi namin ito mababasa.",
    ob_priv3: "Walang ibinebenta o ibinabahagi. Puwedeng i-export o burahin anumang oras.",
    ob_priv4: "Ang In My Stash ay tool sa pagdedesisyon, hindi lisensyadong payo sa pera.",
    ob_iunderstand: "Naiintindihan ko",
    ob_basics_h: "Mga basics ng pera mo",
    ob_ready_h: "Handa ka na!",
    ob_start: "Simulan ang In My Stash",
    set_language: "Wika",
    set_language_system: "Depende sa system",
  },
  ko: {
    nav_home: "홈",
    nav_activity: "활동",
    nav_map: "지도",
    nav_stash: "저축",
    ask_stash: "저축",
    ask_or: "아니면",
    ask_spend: "지출",
    ask_ghost: "얼마나 모았나요?",
    v_stash: "저축하세요.",
    v_spend: "지출하세요.",
    v_yourcall: "선택은 당신 몫.",
    v_safetynet: "비상금을 쓰세요.",
    lock_title: "PIN 입력",
    lock_sub: "돈을 안전하게 지키려고 In My Stash를 잠갔어요.",
    lock_unlock_sub: "PIN을 입력해 In My Stash 잠금을 해제하세요.",
    lock_forgot: "PIN을 잊으셨나요?",
    lock_erase_q: "모든 데이터를 지우고 새로 시작할까요? 되돌릴 수 없어요.",
    lock_erase: "전체 삭제",
    btn_add: "추가",
    btn_cancel: "취소",
    btn_notnow: "나중에",
    btn_save: "저장",
    btn_continue: "계속",
    btn_back: "뒤로",
    ob_welcome_h: "In My Stash에 오신 걸 환영해요",
    ob_welcome_p:
      "In My Stash는 한 가지 질문에 답해요 — 저축할까, 쓸까? — 추측이 아니라 실제 잔액을 기준으로요.",
    ob_getstarted: "시작하기",
    ob_privacy_eyebrow: "개인정보",
    ob_privacy_h: "당신의 돈은 당신 것",
    ob_priv1: "데이터는 동기화되기 전에 암호화돼요.",
    ob_priv2: "백업은 종단 간 암호화돼요. 우리도 못 읽어요.",
    ob_priv3: "판매하거나 공유하지 않아요. 언제든 내보내거나 전부 지울 수 있어요.",
    ob_priv4: "In My Stash는 결정 도구예요 — 공인 금융 자문이 아니에요.",
    ob_iunderstand: "이해했어요",
    ob_basics_h: "내 돈 기본 설정",
    ob_ready_h: "준비 완료!",
    ob_start: "In My Stash 시작하기",
    set_language: "언어",
    set_language_system: "시스템 기본값",
  },
};
function detectLang(pref) {
  if (pref && pref !== "system" && STRINGS[pref]) return pref;
  var list = (typeof navigator !== "undefined" && (navigator.languages || [navigator.language])) || ["en"];
  for (var i = 0; i < list.length; i++) {
    var base = String(list[i] || "")
      .toLowerCase()
      .split("-")[0];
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
// Cents -> text for a money field: "200", "200.50". Never rounds, so
// focusing and leaving a field can't change the stored amount.
const centsToField = (c) => (c == null || c === 0 ? "" : c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));
// Cents only when there are some: "$984.50", "$200". For arithmetic shown
// to the person (the hero breakdown), so the parts visibly add up.
const moneyTight = (cents) => (Math.round(cents) % 100 === 0 ? fmt0(cents) : money(cents));
// Plain-language text for a bank-service (relay / Plaid) failure. Known
// causes get a sentence that says whose problem it is; anything else keeps
// the fallback plus the raw code, so a report can quote the real reason.
function relayErrorText(e, fallback) {
  const code = String((e && e.message) || e || "");
  if (code === "offline" || (typeof navigator !== "undefined" && navigator.onLine === false))
    return "You're offline.";
  if (/relay_unreachable/.test(code))
    return "The In My Stash bank service can't be reached but your bank and login are fine.";
  if (/plaid_sdk/.test(code))
    return "Plaid's sign-in window didn't load so check your connection or ad blocker.";
  if (/plaid_item_cap/.test(code)) return "You have reached the bank limit so remove one to add another.";
  if (/http_429|rate/i.test(code)) return "Too many tries so wait a minute before trying again.";
  if (/http_5\d\d|internal|server/i.test(code))
    return "The bank service hit a problem on its end so try again in a few minutes.";
  return (fallback || "Something went wrong.") + (code ? " (" + code.slice(0, 60) + ")" : "");
}
// "Today", "Tomorrow", "Yesterday", else "Tue, Nov 18" — for lists of dated
// entries. Dates are local YYYY-MM-DD strings, compared as calendar days.
function relDate(iso) {
  const n = Math.round((new Date(iso + "T12:00") - new Date(TODAY + "T12:00")) / 864e5);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  return shortDate(iso);
}
// "just now", "5 min ago", "2:14 PM", "Tue 2:14 PM" — for sync status lines.
function relTime(ms) {
  const age = Date.now() - ms;
  if (age < 60e3) return "just now";
  if (age < 3600e3) return Math.round(age / 60e3) + " min ago";
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return age < 20 * 3600e3 && d.getDate() === new Date().getDate() ? time : d.toLocaleDateString([], { weekday: "short" }) + " " + time;
}
// Device sync (relay snapshot) status recorded by BankProviderRelay:
// { at: last good round-trip ms, err: last error message ("" when fine) }.
function deviceSyncStatus() {
  let st = {};
  try {
    st = JSON.parse(localStorage.getItem("stash.snap.status") || "{}") || {};
  } catch (e) {}
  const on = !!(window.__stashHasRelayId && window.__stashHasRelayId());
  return { on, at: st.at || 0, err: on ? st.err || "" : "" };
}
// Wipe this device and restart. The relay keys go too: left behind, the next
// launch would sync the erased data straight back.
function eraseDevice() {
  try {
    ["budget:sync:v1", "stash.relay.userSecret", "stash.relay.vaultKey", "stash.snap.status", "stash.linked.note"].forEach((k) =>
      localStorage.removeItem(k),
    );
  } catch (e) {}
  STORE.wipe().finally(() => location.reload());
}
function shortDate(iso) {
  const d = new Date(iso + "T12:00");
  return d.toLocaleDateString(CURRENT_LANG === "en" ? "en-US" : CURRENT_LANG, { weekday: "short", month: "short", day: "numeric" });
}
// The one money-typing rule, shared by every amount field: digits and a
// single decimal point, at most two decimals. Returns the cleaned string.
function cleanMoneyInput(raw) {
  const clean = String(raw || "").replace(/[^0-9.]/g, "");
  const di = clean.indexOf(".");
  return di === -1 ? clean : clean.slice(0, di + 1) + clean.slice(di + 1).replace(/\./g, "").slice(0, 2);
}
function fmt0(cents) {
  const n = Math.round(Math.abs(cents) / 100).toLocaleString("en-US");
  return (cents < 0 ? "\u2212\u2060$" : "$") + n;
}
// Appearance: "system" follows the phone, "light"/"dark" pin it. Mirrored to
// localStorage so the page head can apply it before the first paint.
function applyTheme(theme) {
  const t = theme === "light" || theme === "dark" ? theme : null;
  const root = document.documentElement;
  if (t) root.dataset.theme = t;
  else delete root.dataset.theme;
  try {
    if (t) localStorage.setItem("stash.theme", t);
    else localStorage.removeItem("stash.theme");
  } catch (e) {}
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    const dark = t ? t === "dark" : /dark/.test(m.media);
    m.content = dark ? "#1b1611" : "#faf7f1";
  });
}
