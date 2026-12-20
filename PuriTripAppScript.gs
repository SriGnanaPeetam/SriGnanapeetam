/**
 * Sri Gnana Peetam — Puri yatra tracker, the Sheet's own API behind PINs
 * ======================================================================
 * Paste this into the Apps Script of the private "Puri yatra Jan 2027
 * tracker" Sheet (in the Sheet: Extensions ▸ Apps Script). It serves
 * puri-trip.html.
 *
 *   PIN        the group's PIN: read only.
 *   ADMIN_PIN  the editing PIN, for Sai and anyone he gives it to:
 *              read, tick attendance and places, reset, rename.
 *
 * Nothing about the members lives in the repo: names and counts stay in
 * the Sheet, and both PINs stay in this script's properties.
 *
 * ONE-TIME SETUP
 *   1. Extensions ▸ Apps Script, replace the code with this file, Save.
 *   2. Project Settings (gear) ▸ Script Properties ▸ add two properties:
 *        PIN        the group's PIN (4 to 8 digits)
 *        ADMIN_PIN  a different 4 to 8 digit PIN, for editing
 *   3. Deploy ▸ New deployment ▸ type Web app
 *        Execute as: Me      Who has access: Anyone
 *      Authorise when Google asks, then copy the Web app URL.
 *   4. Put that URL in SCRIPT_URL in puri-trip.html.
 *   To change a PIN later, edit the property. No new deployment needed.
 *   After editing THIS code, use Deploy ▸ Manage deployments ▸ edit ▸
 *   Version: New version, so the same URL keeps working.
 *
 * Endpoint (POST, body is JSON text, sent as text/plain so the browser
 * skips the CORS preflight):
 *   {pin, action:'data'}                 → { ok, role:'viewer'|'admin', data:{Families,Days,Places,Attendance}, at }
 *   {pin, action:'family', row, value}   → ticks Attendance!C{row}  (rows 4 to 43)   editing PIN only
 *   {pin, action:'place',  row, value}   → ticks Places!D{row}      (rows 2 to 80)   editing PIN only
 *   {pin, action:'reset'}                → unticks Attendance!C4:C43                 editing PIN only
 *   {pin, action:'rename', value}        → Attendance!B1 (60 characters at most)    editing PIN only
 *   wrong PIN → { ok:false, error:'pin' }   too many tries → { ok:false, error:'locked' }
 */
const TABS = {
  Families:   'A1:F60',
  Days:       'A1:F10',
  Places:     'A1:E80',
  Attendance: 'A1:D43',
};
const ATT_FIRST = 4, ATT_LAST = 43;
const PLACE_FIRST = 2, PLACE_LAST = 80;
const MAX_FAILS = 30;          // wrong PINs allowed per window, from anyone
const FAIL_WINDOW_S = 15 * 60; // window length in seconds
const CACHE_S = 15;            // phones poll; serve one read to many of them

function respond(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    let body = {};
    try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { body = {}; }
    const pin = String(body.pin || '').trim();
    const action = String(body.action || 'data');

    const cache = CacheService.getScriptCache();
    const fails = Number(cache.get('fails') || 0);
    if (fails >= MAX_FAILS) return respond({ ok: false, error: 'locked' });

    const props = PropertiesService.getScriptProperties();
    const viewPin = String(props.getProperty('PIN') || '').trim();
    const adminPin = String(props.getProperty('ADMIN_PIN') || '').trim();
    if (!viewPin && !adminPin) return respond({ ok: false, error: 'nopin' });

    let role = null;
    if (pin && adminPin && pin === adminPin) role = 'admin';
    else if (pin && viewPin && pin === viewPin) role = 'viewer';
    if (!role) {
      cache.put('fails', String(fails + 1), FAIL_WINDOW_S);
      Utilities.sleep(1200); // slows guessing
      return respond({ ok: false, error: 'pin' });
    }

    if (action === 'data') return respond(readAll(cache, role));
    if (role !== 'admin') return respond({ ok: false, error: 'pin' });
    return respond(edit(body, action, cache));
  } catch (err) {
    return respond({ ok: false, error: 'server' });
  }
}

function readAll(cache, role) {
  const hit = cache.get('data');
  let out;
  if (hit) out = JSON.parse(hit);
  else {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const data = {};
    Object.keys(TABS).forEach(name => {
      const sheet = ss.getSheetByName(name);
      data[name] = sheet ? trimRows(sheet.getRange(TABS[name]).getDisplayValues()) : [];
    });
    out = { ok: true, data: data, at: new Date().toISOString() };
    const text = JSON.stringify(out);
    if (text.length < 90000) cache.put('data', text, CACHE_S);
  }
  out.role = role;
  return out;
}

function edit(body, action, cache) {
  const row = Number(body.row);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (action === 'family') {
      if (!(row >= ATT_FIRST && row <= ATT_LAST)) return { ok: false, error: 'bad' };
      ss.getSheetByName('Attendance').getRange('C' + row).setValue(body.value === true);
    } else if (action === 'place') {
      if (!(row >= PLACE_FIRST && row <= PLACE_LAST)) return { ok: false, error: 'bad' };
      ss.getSheetByName('Places').getRange('D' + row).setValue(body.value === true);
    } else if (action === 'reset') {
      const n = ATT_LAST - ATT_FIRST + 1;
      ss.getSheetByName('Attendance').getRange('C' + ATT_FIRST + ':C' + ATT_LAST)
        .setValues(Array.from({ length: n }, () => [false]));
    } else if (action === 'rename') {
      const v = String(body.value == null ? '' : body.value).slice(0, 60);
      // a leading = + - @ would make the Sheet read it as a formula
      ss.getSheetByName('Attendance').getRange('B1').setValue(/^[=+\-@]/.test(v) ? "'" + v : v);
    } else {
      return { ok: false, error: 'bad' };
    }
    SpreadsheetApp.flush();
    cache.remove('data');
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// A GET (someone opening the URL in a browser) gets no data.
function doGet() {
  return respond({ ok: false, error: 'use POST' });
}

// Drop trailing empty cells and rows, like the Sheets API does.
function trimRows(rows) {
  const out = rows.map(r => {
    let n = r.length;
    while (n > 0 && r[n - 1] === '') n--;
    return r.slice(0, n);
  });
  while (out.length && out[out.length - 1].length === 0) out.pop();
  return out;
}
