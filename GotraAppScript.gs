/**
 * Sri Gnana Peetam — Gotra namalu for homam, the Sheet's own API behind PINs
 * ==========================================================================
 * Lives in its own Apps Script project "SGP Gotra namalu" (scsgpes) and
 * opens the private "SGP Gotra namalu" Sheet by SHEET_ID below. (The
 * Sheet's Extensions ▸ Apps Script fails with several Google accounts
 * signed in.) It serves gotra-namalu.html.
 *
 *   PIN        the reading PIN: read only, sees the ticks.
 *   ADMIN_PIN  the editing PIN: tick names, tick a whole family,
 *              start a new homam (clears every tick), name the homam.
 *
 * Nothing about the people lives in the repo: names, stars and ticks stay
 * in the Sheet, and both PINs stay in this script's properties.
 *
 * THE SHEET
 *   Names  row 1 headers: వ.సం | గోత్రం | నక్షత్రం | రాశి | పేరు | Status | Read
 *          A family starts on the row that has its వ.సం (and గోత్రం);
 *          the rows under it, with those two cells blank, are the same
 *          family. Read is TRUE or FALSE (a checkbox is fine).
 *          To add a person, insert a row inside their family. To add a
 *          family, add a row with the next వ.సం and its గోత్రం.
 *   Homam  B1 the homam's name or date, B2 when the ticks were last cleared.
 *
 * ONE-TIME SETUP
 *   1. script.google.com ▸ New project, replace the code with this file,
 *      set SHEET_ID, Save.
 *   2. Project Settings (gear) ▸ Script Properties ▸ add two properties:
 *        PIN        the reading PIN (4 to 8 digits)
 *        ADMIN_PIN  a different 4 to 8 digit PIN, for ticking
 *   3. Deploy ▸ New deployment ▸ type Web app
 *        Execute as: Me      Who has access: Anyone
 *      Authorise when Google asks, then copy the Web app URL.
 *   4. Put that URL in SCRIPT_URL in gotra-namalu.html.
 *   To change a PIN later, edit the property. No new deployment needed.
 *   After editing THIS code, use Deploy ▸ Manage deployments ▸ edit ▸
 *   Version: New version, so the same URL keeps working.
 *
 * Endpoint (POST, body is JSON text, sent as text/plain so the browser
 * skips the CORS preflight):
 *   {pin, action:'data'}                   → { ok, role:'viewer'|'admin', data:{Names,Homam}, at }
 *   {pin, action:'tick',   row, value}     → Names!G{row}                editing PIN only
 *   {pin, action:'family', rows:[…], value}→ Names!G for each row        editing PIN only
 *   {pin, action:'reset',  value}          → clears Names!G, sets Homam!B1 to value, B2 to now   editing PIN only
 *   {pin, action:'rename', value}          → Homam!B1 (60 characters at most)                    editing PIN only
 *   wrong PIN → { ok:false, error:'pin' }   too many tries → { ok:false, error:'locked' }
 */

// The SGP Gotra namalu spreadsheet. Leave empty when this script is bound to the sheet.
const SHEET_ID = '1nFwD7eGPPBWfXswpvDxFZQ3I4KTrCTKUZkOrXOQBBQE';

function openSheet_() {
  return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

const NAMES_RANGE = 'A1:G800';
const HOMAM_RANGE = 'A1:B2';
const FIRST = 2, LAST = 800;   // Names rows the page may tick
const MAX_ROWS_PER_CALL = 40;  // a family tick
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
    const ss = openSheet_();
    const names = ss.getSheetByName('Names');
    const homam = ss.getSheetByName('Homam');
    out = {
      ok: true,
      data: {
        Names: names ? trimRows(names.getRange(NAMES_RANGE).getDisplayValues()) : [],
        Homam: homam ? trimRows(homam.getRange(HOMAM_RANGE).getDisplayValues()) : [],
      },
      at: new Date().toISOString(),
    };
    const text = JSON.stringify(out);
    if (text.length < 95000) cache.put('data', text, CACHE_S);
  }
  out.role = role;
  return out;
}

function okRow(r) { return Number.isInteger(r) && r >= FIRST && r <= LAST; }
function clean(v) {
  const s = String(v == null ? '' : v).slice(0, 60);
  return /^[=+\-@]/.test(s) ? "'" + s : s; // a leading = + - @ would be read as a formula
}

function edit(body, action, cache) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    const ss = openSheet_();
    const names = ss.getSheetByName('Names');
    const homam = ss.getSheetByName('Homam');
    const value = body.value === true;
    if (action === 'tick') {
      const row = Number(body.row);
      if (!okRow(row)) return { ok: false, error: 'bad' };
      names.getRange('G' + row).setValue(value);
    } else if (action === 'family') {
      const rows = Array.isArray(body.rows) ? body.rows.map(Number) : [];
      if (!rows.length || rows.length > MAX_ROWS_PER_CALL || !rows.every(okRow)) return { ok: false, error: 'bad' };
      names.getRangeList(rows.map(r => 'G' + r)).setValue(value);
    } else if (action === 'reset') {
      const last = Math.min(Math.max(names.getLastRow(), FIRST), LAST);
      const vals = names.getRange('E' + FIRST + ':E' + last).getDisplayValues();
      names.getRange('G' + FIRST + ':G' + last).setValues(vals.map(r => [r[0].trim() ? false : '']));
      if (homam) {
        homam.getRange('B1').setValue(clean(body.value === true ? '' : body.value));
        homam.getRange('B2').setValue(Utilities.formatDate(new Date(), 'Asia/Kolkata', 'd MMM yyyy, h:mm a'));
      }
    } else if (action === 'rename') {
      if (homam) homam.getRange('B1').setValue(clean(body.value));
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
