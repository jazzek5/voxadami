/**
 * VOX Adami — Backend Google Apps Script (Dysk Google / Arkusze Google)
 * -------------------------------------------------------------------
 * Co obsługuje:
 * 1. Konta użytkowników (Nick + 4-cyfrowy PIN jako SHA-256 hash) z pełną izolacją danych
 *    (każdy widzi i synchronizuje WYŁĄCZNIE własne dane).
 * 2. Propozycje nowych cytatów Adama — trafiają do osobnego arkusza "Proposals"
 *    wraz z gotową linią do wklejenia do pliku quotes.js.
 * 3. Menu w Arkuszu Google "VOX Adami" → "Eksportuj oczekujące propozycje (JSON)".
 *
 * INSTALACJA:
 * 1. Utwórz nowy Arkusz Google (Google Sheets).
 * 2. Kliknij Rozszerzenia → Apps Script.
 * 3. Wklej cały ten kod i zapisz (Ctrl+S).
 * 4. Kliknij Wdróż → Nowe wdrożenie → Wybierz typ: Aplikacja internetowa.
 *    - Wykonaj jako: Ja (twój adres Gmail)
 *    - Kto ma dostęp: Każdy
 * 5. Skopiuj wygenerowany adres URL (kończy się na /exec) i wklej go do
 *    CONFIG.apiUrl w pliku app.js.
 */

const SHEET_USERS = 'Users';
const SHEET_PROPOSALS = 'Proposals';
const ALLOWED_TAGS = ['Neurologia', 'Humor', 'Filozofia', 'Oddział', 'Relacje'];

function getSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  const props = PropertiesService.getScriptProperties();
  const savedId = props.getProperty('SPREADSHEET_ID');
  if (savedId) {
    try {
      return SpreadsheetApp.openById(savedId);
    } catch {}
  }

  const created = SpreadsheetApp.create('VOX Adami Backend');
  props.setProperty('SPREADSHEET_ID', created.getId());
  return created;
}

function getOrCreateSheets_() {
  const ss = getSpreadsheet_();

  let users = ss.getSheetByName(SHEET_USERS);
  if (!users) {
    users = ss.insertSheet(SHEET_USERS);
    users.appendRow(['nick_key', 'display_name', 'pin_hash', 'state_json', 'updated_at', 'created_at']);
    users.setFrozenRows(1);
  }

  let proposals = ss.getSheetByName(SHEET_PROPOSALS);
  if (!proposals) {
    proposals = ss.insertSheet(SHEET_PROPOSALS);
    proposals.appendRow(['id', 'created_at', 'author_nick', 'text', 'tag', 'status', 'quotes_js_line']);
    proposals.setFrozenRows(1);
  }

  return { users, proposals };
}

function normalizeNickKey_(nick) {
  return String(nick || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function findUserRow_(usersSheet, nickKey) {
  const values = usersSheet.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === nickKey) {
      return { rowIndex: i + 1, row: values[i] };
    }
  }
  return null;
}

function doGet() {
  return jsonResponse_({ ok: true, service: 'VOX Adami API', status: 'running' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(body.action || '');
    const displayName = String(body.nick || '').trim().slice(0, 24);
    const nickKey = normalizeNickKey_(displayName);
    const pinHash = String(body.pinHash || '').trim();

    if (!nickKey || nickKey.length < 2 || !pinHash) {
      return jsonResponse_({ ok: false, error: 'INVALID_CREDENTIALS' });
    }

    const { users, proposals } = getOrCreateSheets_();
    const nowIso = new Date().toISOString();

    // ---- 1. LOGOWANIE / AUTOMATYCZNA REJESTRACJA ----
    if (action === 'auth') {
      const existing = findUserRow_(users, nickKey);
      if (!existing) {
        users.appendRow([nickKey, displayName, pinHash, '{}', nowIso, nowIso]);
        return jsonResponse_({ ok: true, created: true, state: null });
      }
      if (String(existing.row[2]) !== pinHash) {
        return jsonResponse_({ ok: false, error: 'INVALID_PIN' });
      }
      let parsedState = null;
      try {
        const raw = String(existing.row[3] || '{}');
        parsedState = raw ? JSON.parse(raw) : null;
      } catch {
        parsedState = null;
      }
      return jsonResponse_({ ok: true, created: false, state: parsedState });
    }

    // ---- 2. SYNCHRONIZACJA STANU UŻYTKOWNIKA ----
    if (action === 'sync') {
      const existing = findUserRow_(users, nickKey);
      if (!existing) {
        users.appendRow([nickKey, displayName, pinHash, JSON.stringify(body.state || {}), nowIso, nowIso]);
        return jsonResponse_({ ok: true, updatedAt: nowIso });
      }
      if (String(existing.row[2]) !== pinHash) {
        return jsonResponse_({ ok: false, error: 'INVALID_PIN' });
      }
      const stateJson = JSON.stringify(body.state || {});
      users.getRange(existing.rowIndex, 4, 1, 2).setValues([[stateJson, nowIso]]);
      return jsonResponse_({ ok: true, updatedAt: nowIso });
    }

    // ---- 3. PROPOZYCJA NOWEGO CYTATU ADAMA ----
    if (action === 'propose') {
      const existing = findUserRow_(users, nickKey);
      if (existing && String(existing.row[2]) !== pinHash) {
        return jsonResponse_({ ok: false, error: 'INVALID_PIN' });
      }
      const text = String(body.text || '').trim().slice(0, 600);
      const rawTag = String(body.tag || '').trim();
      const tag = ALLOWED_TAGS.indexOf(rawTag) !== -1 ? rawTag : 'Humor';

      if (text.length < 5) {
        return jsonResponse_({ ok: false, error: 'QUOTE_TOO_SHORT' });
      }

      const id = 'P-' + Date.now();
      const jsLine = '  [' + JSON.stringify(text) + ', ' + JSON.stringify(tag) + '],';
      proposals.appendRow([id, nowIso, displayName, text, tag, 'pending', jsLine]);
      return jsonResponse_({ ok: true, id: id });
    }

    return jsonResponse_({ ok: false, error: 'UNKNOWN_ACTION' });
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'SERVER_ERROR', message: String(err) });
  } finally {
    try {
      lock.releaseLock();
    } catch {}
  }
}

/**
 * Menu pomocnicze w Arkuszu Google do szybkiego eksportu oczekujących propozycji jako JSON
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('VOX Adami')
    .addItem('Eksportuj oczekujące propozycje (JSON)', 'showPendingProposalsJsonDialog')
    .addToUi();
}

function showPendingProposalsJsonDialog() {
  const { proposals } = getOrCreateSheets_();
  const rows = proposals.getDataRange().getValues();
  const pending = [];

  for (let i = 1; i < rows.length; i++) {
    const status = String(rows[i][5] || '').toLowerCase();
    if (status === 'pending' || status === '') {
      pending.push({
        id: rows[i][0],
        createdAt: rows[i][1],
        author: rows[i][2],
        text: rows[i][3],
        tag: rows[i][4],
        status: rows[i][5] || 'pending',
        quotesJsLine: rows[i][6]
      });
    }
  }

  const jsonStr = JSON.stringify(pending, null, 2);
  const safeHtml = jsonStr
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:Inter,Arial,sans-serif;padding:8px;">' +
    '<p style="margin:0 0 8px;">Oczekujące propozycje: <b>' + pending.length + '</b></p>' +
    '<textarea id="out" style="width:100%;height:340px;font-family:monospace;font-size:12px;">' + safeHtml + '</textarea>' +
    '<div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end;">' +
    '<button onclick="navigator.clipboard.writeText(document.getElementById(\'out\').value);alert(\'Skopiowano JSON!\')">Kopiuj JSON</button>' +
    '</div></div>'
  ).setWidth(620).setHeight(460);

  SpreadsheetApp.getUi().showModalDialog(html, 'VOX Adami — Propozycje (JSON)');
}
