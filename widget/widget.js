// Weekly Budget: an open source Claude widget for iPhone that tracks spending against a weekly budget.
// It works on its own: the buttons and the keypad keep a log on the phone. To add bank texts and Shortcuts, set up the
// Google Sheet script from github.com/rayanshahzad/sms-budget-widget, then put your web app address in WEB and your sheet link in SHEET_URL.
// A monthly budget is split into weeks (12 months over 52 weeks). The week starts on Sunday. Times in the sheet are Riyadh time.
const WEB = "", SHEET_URL = "", SHEET_TZ_HOURS = 3;
const START_MONTHLY = 2000, CUR = "SAR", AMOUNTS = [10, 20, 50], STEP = 100, WEEK_START = 0, KEEP_DAYS = 45;
const weekly = monthly => Math.round(monthly * 12 / 52);
const r2 = n => Math.round(n * 100) / 100;

const DAY = 86400000;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(when), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const partsOf = day => { const d = new Date(day * DAY); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, n: d.getUTCDate(), weekday: d.getUTCDay() }; };
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const daysFrom = (first, n) => Array.from({ length: n }, (_, i) => first + i);
const midnights = (now, n = 3) => Array.from({ length: n }, (_, i) => { const d = new Date(now); return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1).getTime() + 1000, state: {} }; });
const weekOf = (day, firstWeekday = 0) => daysFrom(day - (partsOf(day).weekday - firstWeekday + 7) % 7, 7);
const monthKey = day => { const p = partsOf(day); return p.year + "-" + String(p.month).padStart(2, "0"); };

// Sheet times are Riyadh local text, "2026-12-14 20:51:25".
const parseLocal = s => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(s ?? "").trim()); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - SHEET_TZ_HOURS, +m[5], +(m[6] ?? 0)) : NaN; };
const num = v => parseFloat(String(v ?? "").replace(/[^\d.\-]/g, ""));

const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o });
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };

const S = system({ ground: { light: "#E0C8FE", dark: "#2E1C41" }, well: { light: "#D5B2FF", dark: "#3F2956" }, ink: { light: "#261736", dark: "#F5EEFF" }, gray: { light: "#261736BF", dark: "#F5EEFFB8" }, accent: { light: "#5D258B", dark: "#D7B6FF" }, muted: { light: "#261736B8", dark: "#F5EEFF9E" } });
const { t, second, ink, gray, accent, muted, ground, well, root } = S;
const RED = { light: "#9E1C12", dark: "#FFA79C" }, TRACK = { color: ink, opacity: 0.15 }, LEFT = { maxWidth: "infinity", frameAlign: "leading" };

// Amounts: 2 decimals when there are cents, else none. whole: always a whole number.
const NUM = new Map(), money = (n, locale, whole) => { const v = whole ? Math.round(n) : r2(n), dec = !Number.isInteger(v), key = locale + dec; if (!NUM.has(key)) NUM.set(key, new Intl.NumberFormat(locale, { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 })); return NUM.get(key).format(v); };
const short = n => (n >= 1000 ? (Math.round(n / 100) / 10) + "K" : String(Math.floor(n)));
// Money left shows as a whole number, never more than there is: 333.50 left is 333, 12.50 over is 13 over.
const leftWhole = st => (st.over ? Math.ceil(-st.left) : Math.floor(st.left));

// An Undo row (negative amount) takes out the newest earlier spend of that amount.
function effective(rows) {
  const out = [];
  for (const r of [...rows].sort((x, y) => x.at - y.at)) {
    if (r.src === "Undo") { for (let i = out.length - 1; i >= 0; i--) if (out[i].src !== "Opening" && Math.abs(out[i].a + r.a) < 0.005) { out.splice(i, 1); break; } }
    else out.push(r);
  }
  return out;
}

function stats(ctx) {
  const s = ctx.state, today = dayOf(ctx.now, ctx.timeZone), days = weekOf(today, WEEK_START), monthly = s.monthlyBudget ?? START_MONTHLY, budget = weekly(monthly);
  const rows = effective(s.rows ?? []).map(r => ({ ...r, day: dayOf(r.at, ctx.timeZone) }));
  const week = rows.filter(r => r.day >= days[0] && r.day <= days[6] && r.src !== "Opening");
  const perDay = days.map(d => r2(week.filter(r => r.day === d).reduce((a, r) => a + r.a, 0)));
  const entries = week.sort((x, y) => y.at - x.at);
  const spent = r2(perDay.reduce((a, b) => a + b, 0)), left = r2(budget - spent), over = left < 0, idx = today - days[0];
  const pace = budget * (idx + 1) / 7;
  const verdict = s.rows == null ? "Weekly budget" : over ? "Over budget" : spent <= 0 ? "Fresh week" : spent > pace * 1.1 ? "Spending fast" : "On track";
  const mk = monthKey(today), month = r2(rows.filter(r => monthKey(r.day) === mk).reduce((a, r) => a + r.a, 0));
  return { loaded: s.rows != null, stale: WEB && s.loadedAt && ctx.now - s.loadedAt > 2 * 30 * 60000 ? s.loadedAt : 0,
    today, days, monthly, budget, perDay, entries, spent, left, over, verdict, daily: Math.max(0, left) / (7 - idx), share: over ? 0 : Math.max(0, left) / budget,
    month, monthOver: month > monthly, monthName: sayDay(today, ctx.locale, { month: "long" }), monthShort: sayDay(today, ctx.locale, { month: "short" }),
  };
}
const leftWords = (st, ctx) => (!st.loaded ? "Weekly budget" : CUR + " " + money(leftWhole(st), ctx.locale, true) + (st.over ? " over" : " left"));
const dailyText = (st, ctx) => (!st.loaded ? CUR + " " + money(st.budget, ctx.locale, true) + " a week" : st.over ? "Resets on Sunday" : CUR + " " + money(Math.floor(st.daily), ctx.locale, true) + " a day left");
// The meta line shows the age of the data when the last good read is over an hour old.
const dailyLine = (st, ctx, font) => st.stale
  ? HStack({ spacing: 4, ...LEFT }, Icon("clock", { font: 13, color: gray }), Text({ date: st.stale, style: "relative", font, color: gray, lineLimit: 1 }))
  : second(dailyText(st, ctx), font, { minScale: 0.8, privacy: true, ...LEFT });

// The gauge: an open arc that drains as you spend.
function gauge(ctx, st, d, lw, font) {
  const n = st.loaded ? money(leftWhole(st), ctx.locale, true) : "\u2026";
  return ZStack({ width: d, height: d },
    Circle({ trim: [0, 0.75], stroke: st.over ? { color: RED, opacity: 0.35 } : TRACK, lineWidth: lw, lineCap: "round", rotation: 135, width: d, height: d }),
    Circle({ trim: [0, Math.max(0.001, 0.75 * st.share)], stroke: accent, lineWidth: lw, lineCap: "round", rotation: 135, width: d, height: d, hidden: !st.loaded || st.share <= 0, privacy: true, accentable: true }),
    VStack({ spacing: 0, width: d - 2 * lw - 8 },
      t(font > 28 || !st.over ? n : "\u2212" + n, font, "bold", { color: st.over ? RED : ink, minScale: 0.6, privacy: true, contentTransition: "numericText", accentable: true }),
      second(st.over && font > 28 ? CUR + " over" : CUR + " left", font > 28 ? 15 : 13, font > 28 ? { minScale: 0.85 } : { minScale: 0.9, width: d - 2 * lw - 10 })));
}

// The month bar: what this month has taken of the monthly budget. Full and red when over.
const monthBar = (st, w, h) => ZStack({ align: "leading", width: w, height: h },
  Capsule({ fill: TRACK, width: w, height: h }),
  Capsule({ fill: st.monthOver ? RED : accent, width: Math.max(h, w * Math.min(1, st.month / st.monthly)), height: h, hidden: !(st.month > 0), privacy: true }));
const monthLine = (st, ctx, label) => HStack({ spacing: 4 },
  t((label ? label + " " : CUR + " ") + money(st.month, ctx.locale, true) + " of " + money(st.monthly, ctx.locale, true), 13, "semibold", { color: st.monthOver ? RED : ink, privacy: true, minScale: 0.9 }),
  Icon("warning", { label: "Over the monthly budget", font: 13, weight: "bold", color: RED, hidden: !st.monthOver }), Spacer({ minLength: 0 }));

const ring = { border: { color: { color: ink, opacity: 0.3 }, width: 1 }, clip: "circle" };
const spendBtn = (st, a, h) => Button({ action: "spend", args: { a } },
  VStack({ spacing: 0, maxWidth: "infinity", height: h, background: ink, clip: "capsule" },
      Text("+" + a, { font: 15, weight: "semibold", color: ground, lineLimit: 1 }), Text("SAR", { font: 13, color: { color: ground, opacity: 0.85 }, lineLimit: 1 })));
const undoBtn = (st, h) => Button({ action: "undo", hidden: st.entries.length === 0 },
  Text("Undo", { font: 13, weight: "semibold", color: ink, lineLimit: 1, width: 64, height: h, border: { color: { color: ink, opacity: 0.3 }, width: 1 }, clip: "capsule" }));
const padBtn = h => Button({ action: "openPad" },
  Icon("numpad", { label: "Custom amount", font: 17, weight: "semibold", color: ink, width: h, height: h, background: well, clip: "circle" }));
const buttons = (st, list, h) => HStack({ spacing: 6, margin: { horizontal: -4 } }, list.map(a => spendBtn(st, a, h)), padBtn(h), undoBtn(st, h));
const budgetBtns = st => [
  Button({ action: "budget", args: { d: -STEP }, hidden: st.monthly <= STEP }, Icon("minus", { label: "Lower monthly budget by 100", font: 17, weight: "semibold", color: ink, width: 32, height: 32, ...ring })),
  Button({ action: "budget", args: { d: STEP } }, Icon("plus", { label: "Raise monthly budget by 100", font: 17, weight: "semibold", color: ink, width: 32, height: 32, ...ring }))];
// Refresh and the log link only exist once the widget is connected to a sheet.
const refreshBtn = () => WEB ? Button({ action: "refresh" }, Icon("arrow-clockwise", { label: "Refresh from the sheet", font: 17, weight: "semibold", color: gray, width: 32, height: 32 })) : null;

// The keypad for a custom amount, with cents.
const draftOf = ctx => (ctx.state.pad ?? {})[ctx.family];
const draftValue = s => r2(parseFloat(s || "0") || 0);
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"];
const key = (k, h) => Button({ action: "key", args: { k } }, k === "del"
  ? Icon("backspace", { label: "Delete last digit", font: 20, weight: "semibold", color: ink, maxWidth: "infinity", height: h, background: well, cornerRadius: 12 })
  : Text(k, { font: 20, weight: "semibold", color: ink, maxWidth: "infinity", height: h, background: well, cornerRadius: 12 }));
const padRows = (perRow, h, gap) => VStack({ spacing: gap }, Array.from({ length: KEYS.length / perRow }, (_, r) => HStack({ spacing: gap }, KEYS.slice(r * perRow, r * perRow + perRow).map(k => key(k, h)))));
const shown = d => CUR + " " + (d || "0");
const closeBtn = () => Button({ action: "closePad" }, Icon("x", { label: "Cancel", font: 17, weight: "semibold", color: ink, width: 32, height: 32, ...ring }));
const logBtn = (st, d, h, o = {}) => Button({ action: "logPad", hidden: !(draftValue(d) > 0) },
  t(o.word ?? ("Log " + shown(d)), 15, "semibold", { color: ground, maxWidth: "infinity", height: h, background: ink, clip: "capsule", minScale: 0.8, privacy: true, ...o.style }));

function pad(ctx, st, d) {
  const f = ctx.family, H = ctx.height - 40, display = VStack({ align: "leading", spacing: 2, ...LEFT },
    second("Custom amount", 15), t(shown(d), 28, "bold", { color: d ? ink : muted, minScale: 0.6, privacy: true, contentTransition: "numericText" }));
  if (f === "medium") return VStack({ spacing: 8 },
    HStack({ spacing: 8, height: 36 }, t(shown(d), 20, "bold", { color: d ? ink : muted, minScale: 0.6, privacy: true, ...LEFT }), closeBtn(), logBtn(st, d, 36, { word: "Log", style: { maxWidth: 108, margin: { trailing: -4 } } })),
    HStack({ margin: { horizontal: -4 } }, padRows(6, 36, 6)));
  if (f === "extraWide") return HStack({ spacing: 32 },
    VStack({ align: "leading", spacing: 12, ...FULL }, HStack({ spacing: 8 }, display, closeBtn()), Spacer({ minLength: 0 }), HStack({ margin: { horizontal: -4 } }, logBtn(st, d, 44))),
    VStack({ ...FULL }, padRows(3, (H - 24) / 4, 8)));
  const keyH = Math.min(72, (H - 56 - 16 - 16 - 44 - 24) / 4);
  return VStack({ spacing: 0 },
    HStack({ spacing: 8, height: 56, align: "top" }, display, closeBtn()), Spacer({ minLength: 16 }),
    HStack({ margin: { horizontal: -4 } }, padRows(3, keyH, 8)), Spacer({ minLength: 16 }),
    HStack({ margin: { horizontal: -4 } }, logBtn(st, d, 44)));
}

// colW: the width of the column beside the gauge. full: the month budget buttons (extra large sizes). refresh: the refresh button on the verdict line.
function top(ctx, st, d, colW, full, refresh) {
  return HStack({ spacing: 16, height: d },
    gauge(ctx, st, d, d > 110 ? 12 : 11, 34),
    VStack({ align: "leading", spacing: 4, ...FULL, frameAlign: "topLeading" },
      HStack({ spacing: 8, height: 32 }, t(st.verdict, 17, "semibold", { color: st.over ? RED : ink, ...LEFT }), refresh ? refreshBtn() : null),
      dailyLine(st, ctx, 15),
      Spacer({ minLength: 0 }),
      VStack({ align: "leading", spacing: 4 },
        full ? HStack({ spacing: 8 }, second(st.monthName, 13, LEFT), ...budgetBtns(st)) : null,
        monthLine(st, ctx, full ? null : st.monthShort), monthBar(st, colW, 6))));
}

// The full log lives in the sheet: this opens it in Google Sheets.
const openLog = () => SHEET_URL ? Link(SHEET_URL, HStack({ spacing: 2, height: 32 }, t("Open log", 13, "semibold", { color: accent }), Icon("caret-right", { font: 13, weight: "bold", color: accent }))) : null;
// This month in numbers, for the extra large sizes.
function monthBlock(ctx, st) {
  const p = partsOf(st.today), daysIn = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate(), daysLeft = daysIn - p.n + 1, left = r2(st.monthly - st.month);
  const cell = (label, value, red) => VStack({ align: "leading", spacing: 2, ...LEFT }, second(label, 13), t(value, 20, "bold", { color: red ? RED : ink, minScale: 0.7, privacy: true }));
  return VStack({ align: "leading", spacing: 8 },
    t("This month", 15, "semibold", LEFT),
    HStack({ spacing: 12 }, cell("Spent", CUR + " " + money(st.month, ctx.locale, true)), cell(left < 0 ? "Over by" : "Left", CUR + " " + money(Math.abs(left), ctx.locale, true), left < 0)),
    HStack({ spacing: 12 }, cell("Days left", String(daysLeft)), cell("Per day left", CUR + " " + money(Math.max(0, Math.floor(left / daysLeft)), ctx.locale, true), left < 0)));
}

// Each day of this week as a bar, so you see where the money went.
function week(ctx, st, h, extra) {
  const scale = Math.max(st.budget / 7, ...st.perDay), labels = st.days.map(d => sayDay(d, ctx.locale, { weekday: "narrow" }));
  return VStack({ align: "leading", spacing: 8 },
    HStack({ spacing: 8, height: 32 }, t("Each day", 15, "semibold"), second("plan " + CUR + " " + money(st.budget / 7, ctx.locale, true), 13, { privacy: true, ...LEFT }), extra === false ? null : openLog(), extra || null),
    HStack({ spacing: 0 }, st.days.map((d, i) => {
      const v = Math.max(0, st.perDay[i]), isToday = d === st.today;
      return VStack({ spacing: 4, maxWidth: "infinity" },
        t(v ? short(v) : "0", 13, "regular", { color: muted, hidden: !v, privacy: true }),
        ZStack({ align: "bottom", width: 16, height: h },
          Capsule({ fill: v ? (v > st.budget / 7 ? RED : accent) : TRACK, width: 16, height: Math.max(16, (v / scale) * h), privacy: true })),
        t(labels[i], 13, isToday ? "bold" : "regular", { color: isToday ? ink : muted }));
    })));
}

// Adds a spend. Connected: a row on the Log tab through the sheet's script, which skips a row it already has
// (same amount from another source). On its own: a row kept on the phone for the last weeks.
async function logRow(ctx, a, store, src) {
  if (WEB) {
    const r = await fetch(WEB, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount: a, store, source: src }) });
    if (!r.ok) throw new Error("HTTP " + r.status + " for logging a spend: " + (await r.text()).slice(0, 200));
    let d = {};
    try { d = await r.json(); } catch {}
    if (d && d.status === "error") throw new Error(String(d.message || "The sheet refused the row"));
    if (d && /^skipped/.test(String(d.message ?? ""))) return false;
  }
  const since = ctx.now - KEEP_DAYS * DAY;
  ctx.state.rows = [...(ctx.state.rows ?? []).filter(r => r.at >= since), { at: ctx.now, a, store, src }];
  return true;
}

const SYNC_ONLY = WEB ? [] : ["refresh"];

widget = {
  layout: 2,
  initialState: { rows: null, loadedAt: 0, monthlyBudget: START_MONTHLY, pad: {} },
  refreshMinutes: 30,
  async load(ctx) {
    if (!WEB) { ctx.state.rows ??= []; return; }
    const r = await fetch(WEB);
    if (!r.ok) throw new Error("HTTP " + r.status + " for sheet rows: " + (await r.text()).slice(0, 200));
    const d = await r.json();
    if (!d || !Array.isArray(d.rows)) throw new Error("The sheet sent an answer of another shape");
    const since = ctx.now - KEEP_DAYS * DAY;
    ctx.state.rows = d.rows.filter(Array.isArray).map(v => ({ at: parseLocal(v[0]), a: r2(num(v[1])), store: String(v[2] ?? "").slice(0, 40), src: String(v[3] ?? "") }))
      .filter(x => isFinite(x.at) && isFinite(x.a) && x.at >= since);
    ctx.state.loadedAt = ctx.now;
  },
  timeline(ctx) { return midnights(ctx.now); },
  actions: {
    async refresh(ctx) { return widget.load(ctx); },
    async spend(ctx, args) { const a = r2(args?.a ?? 10); if (a > 0) await logRow(ctx, a, "", "Widget"); },
    async undo(ctx) {
      const last = stats(ctx).entries[0];
      if (last) await logRow(ctx, -last.a, "Undo", "Undo");
    },
    budget(ctx, args) { const m = (ctx.state.monthlyBudget ?? START_MONTHLY) + (args?.d ?? 0); ctx.state.monthlyBudget = Math.min(999900, Math.max(STEP, m)); },
    openPad(ctx) { (ctx.state.pad ??= {})[ctx.family] = ""; },
    closePad(ctx) { if (ctx.state.pad) delete ctx.state.pad[ctx.family]; },
    key(ctx, args) {
      const p = (ctx.state.pad ??= {}), f = ctx.family, k = String(args?.k ?? "");
      let d = p[f] ?? "";
      if (k === "del") d = d.slice(0, -1);
      else if (k === ".") { if (!d.includes(".")) d = (d || "0") + "."; }
      else if (/^\d$/.test(k)) {
        const [whole, cents] = d.split(".");
        if (cents !== undefined) { if (cents.length < 2) d += k; }
        else if (whole === "0") d = k;
        else if (whole.length < 5) d += k;
      }
      p[f] = d;
    },
    async logPad(ctx) {
      const p = ctx.state.pad ?? {}, a = draftValue(p[ctx.family]);
      if (!(a > 0)) { delete p[ctx.family]; return; }
      await logRow(ctx, a, "", "Widget");
      delete p[ctx.family];
    },
  },
  leftOut: { small: ["budget", "openPad", "closePad", "key", "logPad", "refresh"], medium: ["budget", ...SYNC_ONLY], large: ["budget", ...SYNC_ONLY], extraLarge: SYNC_ONLY },
  render(ctx) {
    const st = stats(ctx), f = ctx.family, base = { ...root, design: "rounded" }, d = draftOf(ctx), W = ctx.width - 40, H = ctx.height - 40;
    if (f !== "small" && d !== undefined) return VStack({ ...base, spacing: 0 }, pad(ctx, st, d));
    if (f === "small") return VStack({ ...base, spacing: 0 },
      gauge(ctx, st, 80, 6, 28), Spacer({ minLength: 6 }), HStack({ spacing: 6, margin: { horizontal: -4 } }, spendBtn(st, 10, 36), undoBtn(st, 36)));
    if (f === "medium") return HStack({ ...base, spacing: 16, align: "center" },
      gauge(ctx, st, 112, 11, 34),
      VStack({ align: "leading", spacing: 4, ...FULL, frameAlign: "topLeading" },
        HStack({ spacing: 8, height: 32 }, t(st.verdict, 15, "semibold", { color: st.over ? RED : ink, ...LEFT }), refreshBtn()),
        dailyLine(st, ctx, 15),
        VStack({ align: "leading", spacing: 4 }, monthLine(st, ctx, st.monthShort), monthBar(st, W - 112 - 16, 4)),
        Spacer({ minLength: 0 }),
        buttons(st, [10], 36)));
    if (f === "extraWide") {
      const col = (W - 32) / 2;
      return HStack({ ...base, spacing: 32, align: "top" },
        VStack({ align: "leading", spacing: 0, width: col, maxHeight: "infinity" }, top(ctx, st, 120, col - 136, true, false), Spacer({ minLength: 8 }), buttons(st, AMOUNTS, 36), Spacer({ minLength: 12 }), week(ctx, st, H - 120 - 8 - 36 - 12 - 90, false)),
        VStack({ align: "leading", width: col, maxHeight: "infinity" }, HStack({ spacing: 8, height: 32 }, Spacer({ minLength: 0 }), openLog(), refreshBtn()), monthBlock(ctx, st), Spacer({ minLength: 0 })));
    }
    if (f === "extraLarge") return VStack({ ...base, align: "leading", spacing: 0 },
      top(ctx, st, 120, W - 136, true, true), Spacer({ minLength: 8 }), buttons(st, AMOUNTS, 36), Spacer({ minLength: 16 }),
      week(ctx, st, 120), Spacer({ minLength: 16 }), monthBlock(ctx, st), Spacer({ minLength: 0 }));
    return VStack({ ...base, align: "leading", spacing: 0 },
      top(ctx, st, 104, W - 120, false, true), Spacer({ minLength: 8 }), buttons(st, AMOUNTS, 36), Spacer({ minLength: 12 }),
      week(ctx, st, Math.max(24, H - 104 - 8 - 36 - 12 - 82)));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const st = stats(ctx); return Gauge({ value: st.loaded ? Math.max(0, st.left) : 0, min: 0, max: st.budget, valueLabel: !st.loaded ? "\u2026" : st.over ? "Over" : short(st.left), label: CUR, style: "circularCapacity", privacy: true }); },
    rectangular: ctx => { const st = stats(ctx); return VStack({ align: "leading", spacing: 3, maxWidth: "infinity", frameAlign: "leading" },
      Text("Weekly budget", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(!st.loaded ? CUR + " " + money(st.budget, ctx.locale, true) + " a week" : st.over ? leftWords(st, ctx) : leftWords(st, ctx) + " of " + money(st.budget, ctx.locale, true), { font: 15, lineLimit: 1, minScale: 0.6, privacy: true }),
      Progress({ value: st.loaded ? Math.max(0, st.left) : 0, total: st.budget, privacy: true })); },
    inline: ctx => { const st = stats(ctx); return Text(leftWords(st, ctx) + (st.loaded && !st.over ? " this week" : ""), { lineLimit: 1, minScale: 0.6, privacy: true }); },
  },
  control: ctx => { const st = stats(ctx); return { title: "Log " + CUR + " 10", value: !st.loaded ? "Weekly budget" : st.over ? "Over budget" : short(st.left) + " left", icon: "coins", action: "spend", args: { a: 10 }, privacy: true }; },
};
