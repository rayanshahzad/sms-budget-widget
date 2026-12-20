// SMS Budget Widget: the Google Sheet side. https://github.com/rayanshahzad/sms-budget-widget
// Receives spends from iPhone Shortcuts (bank texts, Apple Pay, manual entries) and the widget, writes them to the Log tab,
// and sends the widget the recent rows. Run setup once, then Deploy > New deployment > Web app,
// Execute as: Me, Who has access: Anyone. After any change: Manage deployments > Edit > Version: New version.

var TZ = 'Asia/Riyadh';   // the time zone of the sheet and of your bank texts
var DEDUPE_MINUTES = 15;  // the same amount from two sources within this time counts once
var KEEP_DAYS = 45;       // how far back the widget reads

// How your bank writes its currency, as words or symbols. Examples: ['USD', '$'], ['AED', 'Dhs'], ['PKR', 'Rs'], ['GBP', '£'], ['EUR', '€'].
// Use one of these words as "Message Contains" in the Shortcuts automation too.
var CURRENCY = ['SAR', 'SR', 'S.R', 'ريال', 'ر.س'];

// Transfers to these names are moves between your own accounts: they go to the Other tab, not the budget.
// Put your name as your bank writes it, in capitals, for example ['AHMED'].
var OWN_NAMES = [];

// Run once from the editor: makes the Log tab with its headers.
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  var sheet = ss.getSheetByName('Log') || ss.getSheets()[0].setName('Log');
  if (sheet.getLastRow() === 0) sheet.appendRow(['When', 'Amount', 'Store', 'Source', 'Location', 'Note']);
  sheet.setFrozenRows(1);
  sheet.getRange('A1:F1').setFontWeight('bold');
  sheet.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  sheet.getRange('B2:B').setNumberFormat('0.00');
  sheet.setColumnWidth(1, 160); sheet.setColumnWidth(3, 240); sheet.setColumnWidth(5, 200); sheet.setColumnWidth(6, 240);
}

// The widget reads the rows of the last few weeks: [when, amount, store, source], times in TZ.
function doGet(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Log');
  var last = sheet ? sheet.getLastRow() : 0;
  if (last < 2) return json({ status: 'ok', rows: [] });
  var from = Math.max(2, last - 500);
  var since = new Date(Date.now() - KEEP_DAYS * 86400000);
  var rows = sheet.getRange(from, 1, last - from + 1, 4).getValues()
    .filter(function (r) { return r[0] instanceof Date && r[0] >= since && r[1] !== ''; })
    .map(function (r) { return [Utilities.formatDate(r[0], TZ, 'yyyy-MM-dd HH:mm:ss'), Number(r[1]), String(r[2]).slice(0, 40), String(r[3])]; });
  return json({ status: 'ok', rows: rows });
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return reply('error', 'Not JSON'); }
  // Field names from Shortcuts are read in any letter case: "Text" works like "text".
  var b = {};
  Object.keys(body || {}).forEach(function (k) { b[k.toLowerCase()] = body[k]; });
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return reply('ok', handle(b)); }
  catch (err) { return reply('error', String(err)); }
  finally { lock.releaseLock(); }
}

// body: {text} from a bank SMS, or {amount, store} typed or from Apple Pay, plus source, lat, lon.
function handle(body) {
  var source = String(body.source || 'Shortcut');
  var spend;
  if (body.text) {
    spend = parseSms(String(body.text));
    if (!spend) return 'skipped: not a bank transaction';
    if (!spend.count) return logOther(spend, String(body.text));
  } else {
    var amount = toNumber(body.amount);
    if (!(amount > 0) && !(source === 'Undo' && amount < 0)) return 'skipped: no amount';
    spend = { amount: amount, store: String(body.store || '').trim(), when: null };
  }
  var when = spend.when || new Date();
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Log');
  if (isDuplicate(sheet, when, spend.amount, source)) return 'skipped: already logged';
  var place = '';
  var lat = toNumber(body.lat), lon = toNumber(body.lon);
  if (isFinite(lat) && isFinite(lon) && (lat || lon)) {
    var ll = lat.toFixed(5) + ',' + lon.toFixed(5);
    place = '=HYPERLINK("https://maps.apple.com/?ll=' + ll + '&q=' + encodeURIComponent(spend.store || 'Spend') + '","' + ll + '")';
  }
  sheet.appendRow([when, spend.amount, spend.store, source, place, spend.kind || '']);
  return 'logged ' + spend.amount.toFixed(2) + (spend.store ? ' at ' + spend.store : '');
}

// Reads a bank text. Returns null for a text that is not from a bank (it is not stored),
// else {kind, amount, store, when, count}: count false sends it to the Other tab instead of the budget.
function parseSms(text) {
  var t = text.replace(/\s+/g, ' ').trim();
  if (/\b(OTP|one[ -]?time|verification code|passcode|activation code)\b|رمز التحقق|كلمة المرور|رمز التفعيل/i.test(t)) return null;
  if (!/\b(card|iban|account|acct|balance|mada|visa|master ?card|pos|atm|sadad|purchase|transfer)\b|\*+\d{2,4}|\(\d{4}\)|بطاقة|حساب|رصيد|مدى|سداد|تحويل|شراء/i.test(t)) return null;

  var cur = '(?:' + CURRENCY.map(function (c) { return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')';
  var num = '([\\d,]+(?:\\.\\d+)?)';
  var amount = NaN;
  var m = t.match(new RegExp('\\bAmount\\s*:?\\s*(?:' + cur + '\\.?)?\\s*' + num, 'i'))
       || t.match(new RegExp('(?:^|[^A-Za-z])' + cur + '\\.?\\s*' + num, 'i'))
       || t.match(new RegExp(num + '\\s*' + cur + '(?![A-Za-z])', 'i')) || t.match(/(?:مبلغ|بمبلغ)\s*:?\s*([\d,]+(?:\.\d+)?)/);
  if (m) amount = toNumber(m[1]);
  if (!(amount > 0)) return null;

  var when = null;
  var d = t.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (d) when = Utilities.parseDate(d[1] + '-' + d[2] + '-' + d[3] + ' ' + d[4] + ':' + d[5] + ':' + (d[6] || '00'), TZ, 'yyyy-MM-dd HH:mm:ss');
  var find = function (re) { var x = t.match(re); return x ? x[1].replace(/[.\s]+$/, '').trim().slice(0, 60) : ''; };
  var stop = '(?=\\s+(?:(?:for|on|with|amount|balance|iban|account|from|to|card|date|via|fees?|ref)\\b|' + cur + ')|\\s+\\d{4}-\\d{2}-\\d{2}|[,;]|$)';
  var at = find(new RegExp('\\bused at (.+?) for ' + cur, 'i')) || find(new RegExp('\\b(?:at|merchant|from merchant)\\s*:?\\s+(.+?)' + stop, 'i'))
        || find(/(?:لدى|من)\s*:?\s*(.+?)(?=\s+(?:بمبلغ|مبلغ|في|بطاقة)(?:\s|$)|[،,;]|$)/);
  var to = find(new RegExp('\\bto\\s*:?\\s+(.+?)' + stop, 'i')) || find(/(?:إلى|الى|المستفيد)\s*:?\s*(.+?)(?=\s+(?:بمبلغ|مبلغ|في|آيبان|حساب)(?:\s|$)|[،,;]|$)/);
  var biller = find(new RegExp('\\b(?:biller|service provider|company)\\s*:?\\s+(.+?)' + stop, 'i'));
  var r = function (kind, store, count, sign) { return { kind: kind, amount: (sign || 1) * amount, store: store, when: when, count: count }; };

  if (/\b(refund|reversal|reversed|returned|cashback)\b|استرداد|استرجاع/i.test(t)) return r('Refund', at || find(/\bfrom\s+(.+?)(?=\s+(?:has|was|for|on)\b|[,;]|$)/i), true, -1);
  var outgoing = /\b(outgoing|sent|transferred to)\b|صادر/i.test(t);
  if (!outgoing && /\b(incoming|received|credited|deposit(?:ed)?|salary|transfer from)\b|إيداع|راتب|وارد/i.test(t)) return r('Incoming', find(new RegExp('\\bfrom\\s*:?\\s+(.+?)' + stop, 'i')), false);
  if (/\b(atm|withdrawal|cash withdrawal)\b|سحب/i.test(t)) return r('Cash', at || 'Cash withdrawal', true);
  if (/\b(sadad|bill|billing|payment of)\b|سداد|فاتورة/i.test(t)) return r('Bill', biller || at || to || 'Bill', true);
  if (/\b(transfer|transferred|outgoing|sent)\b|تحويل|حوالة صادرة/i.test(t)) {
    var own = OWN_NAMES.some(function (n) { return to.toUpperCase().indexOf(n.toUpperCase()) >= 0; });
    return r(own ? 'Own transfer' : 'Transfer', to, !own);
  }
  var withStore = find(new RegExp('\\bwith\\s+(?!(?:your|card|account|mada|visa)\\b)(.+?)' + stop, 'i'));
  if (/\b(purchase|used|spent|paid|payment at|pos|online|transaction|debited|charged)\b|شراء|مدى|عملية/i.test(t)) return r('Purchase', at || withStore, true);
  return r('Unclear', at || to, false);
}

// The same amount from another source within a few minutes counts as one spend (an Apple Pay tap and its bank text).
function isDuplicate(sheet, when, amount, source) {
  var last = sheet.getLastRow();
  if (last < 2) return false;
  var from = Math.max(2, last - 30);
  var rows = sheet.getRange(from, 1, last - from + 1, 4).getValues();
  return rows.some(function (r) {
    return r[0] instanceof Date && Math.abs(r[0] - when) < DEDUPE_MINUTES * 60000
      && Math.abs(Number(r[1]) - amount) < 0.005 && String(r[3]) !== source;
  });
}

// Money in, moves between your own accounts and texts the script could not place: kept on the Other tab, outside the budget.
function logOther(spend, text) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var other = ss.getSheetByName('Other');
  if (!other) {
    other = ss.insertSheet('Other');
    other.appendRow(['When', 'Amount', 'Kind', 'From or to', 'Text']);
    other.setFrozenRows(1);
    other.getRange('A1:E1').setFontWeight('bold');
    other.getRange('A2:A').setNumberFormat('yyyy-mm-dd hh:mm:ss');
    other.getRange('B2:B').setNumberFormat('0.00');
  }
  other.appendRow([spend.when || new Date(), spend.amount, spend.kind, spend.store, spend.kind === 'Unclear' ? text : '']);
  return 'noted on Other: ' + spend.kind + ' ' + spend.amount.toFixed(2);
}

function toNumber(v) { return typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/,/g, '').replace(/[^\d.\-]/g, '')); }

function reply(status, message) { return json({ status: status, message: message }); }
function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

// Run this from the editor to check that the script reads a text: it logs the result without writing it.
function testParse() {
  Logger.log(JSON.stringify(parseSms('PoS Purchase mada(Apple Pay) Card (1234) from (***001) was used at COFFEE SHOP for SAR 18.50 on 2026-12-14 20:51:25.')));
  Logger.log(JSON.stringify(parseSms('POS Purchase\nVisa card: **1234\nAmount: 67.00 SAR\nAt: GROCERY STORE\n2026-12-19 20:50')));
}
