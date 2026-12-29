/* Föreningshuset — backend för inloggning per förening, uppdrag,
   nycklar och inskickat innehåll. Körs som ett Google Apps Script
   Web App, kopplat till kalkylarket "Konto för inlogg Föreningshuset".

   VARFÖR DET HÄR BEHÖVS: en vanlig hemsida (utan egen server) kan
   aldrig kolla ett lösenord säkert mot en lista som hämtas till
   besökarens webbläsare — då skulle vem som helst kunna se ALLA
   föreningars lösenord. Det här skriptet körs istället på Googles
   servrar och skickar bara tillbaka "rätt/fel", aldrig listan.

   ─────────────────────────────────────────────────────────────
   FÖRVÄNTAD KALKYLARKSSTRUKTUR (flikar/tabs):

   1. "Föreningar"
      Namn | Lösenord | Nycklar
      (en rad per förening/verksamhet — du fyller i namn, lösenord
      och hur många nycklar de har. Uppdatera "Nycklar" när de ber
      om fler.)

   2. "Uppdrag"
      Uppdrag | År
      (en rad per uppgift du vill att ALLA föreningar ska göra,
      t.ex. "Berätta om brandrutinerna för era medlemmar" | 2026.
      Lägg till en ny rad varje år.)

   3. "Uppdrag_klart"
      Datum | Förening | Uppdrag
      (fylls i AUTOMATISKT av skriptet när en förening bockar av
      ett uppdrag på sin sida — rör inte den här manuellt.)

   4. "Förslag"
      Datum | Förening | Typ | Text | Bildlänk | Status
      (fylls i AUTOMATISKT när en förening skickar in text eller
      en logga för granskning. Status börjar som "Väntar" — ändra
      till "Godkänd" eller "Avvisad" när du hanterat det. Publicera
      sedan manuellt på hemsidan, precis som idag.)

   5. (Felanmälan hanteras inte längre här — föreningar felanmäler
      direkt i vårt ärendehanteringssystem, Reduca. Länken finns på
      intranat.html. Den gamla fliken "Felanmälningar" används inte
      av skriptet längre.)

   6. "Nyheter"
      Datum | Rubrik | Text | Synlighet
      (fyller DU i manuellt — en rad per nyhet. Nyaste rad visas
      överst. Syns för alla inloggade föreningar under Nyheter på
      intranat.html.

      Synlighet-kolumnen styr om nyheten ÄVEN syns publikt och utan
      inloggning på nyheter.html:
        • Tom, eller "Publik"  → syns på nyheter.html (standard).
        • "Internt"            → syns bara på intranat.html, inte
                                  publikt. Intranätet visar en liten
                                  "Internt"-märkning på sådana rader
                                  så det är tydligt där också.)

   7. "Avvikelser"
      Datum | Förening | Beskrivning | Bildlänk | Status
      (fylls i AUTOMATISKT när en förening skickar in en avvikelse
      eller visselblåsning — säkerhet, incidenter, trakasserier eller
      liknande. Status börjar som "Ny" — skriv "PÅGÅENDE" eller "LÖST"
      i Status-kolumnen. Ligger under Regler på hemsidan — skilt från
      felanmälan, som numera sker direkt i Reduca.)

   NYHETSBREV: anmälningar från den publika sidan nyhetsbrev.html
   skrivs INTE till det här kalkylarket, utan till ett eget separat
   kalkylark (se NEWSLETTER_SHEET_ID nedan) — första fliken där får
   kolumnerna Datum | E-post | Förening.
   ───────────────────────────────────────────────────────────── */

var NOTIFY_EMAIL = 'info@sommarteaternystad.com'; // hit skickas ett mejl vid nya förslag
var SESSION_HOURS = 6; // hur länge en inloggning gäller innan man behöver logga in igen
var DRIVE_FOLDER_NAME = 'Föreningshuset – Inskickat material';
var NEWSLETTER_SHEET_ID = '1c1A8dLRbjz0abc7VcWy4sNfBUSXduF33nCQJIP0-i6E'; // "Nyhetsbrev - kontaktuppgifter"

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOut_({ ok: false, error: 'Ogiltig förfrågan' });
  }

  var action = body.action;
  if (action === 'login') return login_(body.password);
  if (action === 'getDashboard') return getDashboard_(body.token);
  if (action === 'toggleTask') return toggleTask_(body.token, body.task);
  if (action === 'submitContent') return submitContent_(body.token, body.type, body.text, body.imageBase64, body.imageName);
  if (action === 'reportDeviation') return reportDeviation_(body.token, body.text, body.imageBase64, body.imageName);
  if (action === 'getNews') return jsonOut_({ ok: true, news: readNews_(true) });
  if (action === 'subscribeNewsletter') return subscribeNewsletter_(body.email, body.forening);

  return jsonOut_({ ok: false, error: 'Okänd åtgärd' });
}

function doGet() {
  return jsonOut_({ ok: true, message: 'Föreningshuset API är igång.' });
}

/* ── Inloggning ───────────────────────────────────────────── */

function login_(password) {
  if (!password) return jsonOut_({ ok: false, error: 'Lösenord saknas' });

  var sheet = getSheet_('Föreningar');
  var rows = sheet.getDataRange().getValues();

  for (var i = 1; i < rows.length; i++) {
    var name = String(rows[i][0] || '').trim();
    var pass = String(rows[i][1] || '').trim();
    if (!name || !pass) continue;
    if (pass === String(password).trim()) {
      var token = Utilities.getUuid();
      CacheService.getScriptCache().put('session_' + token, name, SESSION_HOURS * 3600);
      return jsonOut_({ ok: true, token: token, name: name });
    }
  }

  return jsonOut_({ ok: false, error: 'Fel lösenord' });
}

function nameFromToken_(token) {
  if (!token) return null;
  return CacheService.getScriptCache().get('session_' + token);
}

/* ── Dashboard: nycklar + uppdrag ────────────────────────────── */

function getDashboard_(token) {
  var name = nameFromToken_(token);
  if (!name) return jsonOut_({ ok: false, error: 'Sessionen har gått ut — logga in igen.' });

  var foreningar = getSheet_('Föreningar').getDataRange().getValues();
  var nycklar = 0;
  for (var i = 1; i < foreningar.length; i++) {
    if (String(foreningar[i][0] || '').trim() === name) {
      nycklar = Number(foreningar[i][2] || 0);
      break;
    }
  }

  var uppdragRows = getSheet_('Uppdrag').getDataRange().getValues();
  var klartRows = getSheet_('Uppdrag_klart').getDataRange().getValues();

  var klarSet = {};
  for (var k = 1; k < klartRows.length; k++) {
    if (String(klartRows[k][1] || '').trim() === name) {
      klarSet[String(klartRows[k][2] || '').trim()] = String(klartRows[k][0] || '');
    }
  }

  var tasks = [];
  for (var u = 1; u < uppdragRows.length; u++) {
    var uppdrag = String(uppdragRows[u][0] || '').trim();
    if (!uppdrag) continue;
    tasks.push({
      uppdrag: uppdrag,
      ar: uppdragRows[u][1],
      klar: Object.prototype.hasOwnProperty.call(klarSet, uppdrag),
      datum: klarSet[uppdrag] || null
    });
  }

  var news = readNews_(false);

  var deviations = [];
  try {
    var deviationRows = getSheet_('Avvikelser').getDataRange().getValues();
    for (var d = 1; d < deviationRows.length; d++) {
      if (String(deviationRows[d][1] || '').trim() !== name) continue;
      if (!String(deviationRows[d][2] || '').trim()) continue;
      deviations.push({
        datum: deviationRows[d][0],
        beskrivning: deviationRows[d][2],
        bildlank: deviationRows[d][3] || '',
        status: String(deviationRows[d][4] || 'Ny').trim()
      });
    }
    deviations.reverse(); // senaste överst
  } catch (err) {
    // Fliken "Avvikelser" finns inte ännu — visa bara en tom lista tills den skapas.
  }

  return jsonOut_({ ok: true, name: name, nycklar: nycklar, tasks: tasks, news: news, deviations: deviations });
}

/* ── Bocka av / ångra ett uppdrag ─────────────────────────────── */

function toggleTask_(token, taskName) {
  var name = nameFromToken_(token);
  if (!name) return jsonOut_({ ok: false, error: 'Sessionen har gått ut — logga in igen.' });
  if (!taskName) return jsonOut_({ ok: false, error: 'Uppdrag saknas' });

  var sheet = getSheet_('Uppdrag_klart');
  var rows = sheet.getDataRange().getValues();

  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || '').trim() === name && String(rows[i][2] || '').trim() === taskName) {
      sheet.deleteRow(i + 1);
      return jsonOut_({ ok: true, klar: false });
    }
  }

  sheet.appendRow([new Date(), name, taskName]);
  return jsonOut_({ ok: true, klar: true });
}

/* ── Skicka in text/logga för granskning ─────────────────────── */

function submitContent_(token, type, text, imageBase64, imageName) {
  var name = nameFromToken_(token);
  if (!name) return jsonOut_({ ok: false, error: 'Sessionen har gått ut — logga in igen.' });

  var link = '';
  if (imageBase64) {
    try {
      var folder = getOrCreateFolder_(DRIVE_FOLDER_NAME);
      var bytes = Utilities.base64Decode(imageBase64.split(',').pop());
      var blob = Utilities.newBlob(bytes, MimeType.PNG, (imageName || 'logga') + '-' + Date.now() + '.png');
      var file = folder.createFile(blob);
      link = file.getUrl();
    } catch (err) {
      return jsonOut_({ ok: false, error: 'Kunde inte spara bilden: ' + err.message });
    }
  }

  getSheet_('Förslag').appendRow([new Date(), name, type || '', text || '', link, 'Väntar']);

  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      subject: 'Nytt förslag från ' + name + ' — Föreningshuset',
      body: 'Förening: ' + name + '\nTyp: ' + (type || '') + '\n\nText:\n' + (text || '(ingen text)') +
        (link ? '\n\nBild: ' + link : '') +
        '\n\nGranska och uppdatera status i fliken "Förslag" i kalkylarket.'
    });
  } catch (err) {
    // Mejlet är trevligt att ha men får inte stoppa inskicket.
  }

  return jsonOut_({ ok: true });
}

/* ── Avvikelse / visselblåsning ───────────────────────────────── */

function reportDeviation_(token, text, imageBase64, imageName) {
  var name = nameFromToken_(token);
  if (!name) return jsonOut_({ ok: false, error: 'Sessionen har gått ut — logga in igen.' });
  if (!text || !String(text).trim()) return jsonOut_({ ok: false, error: 'Beskriv vad som hänt.' });

  var link = '';
  if (imageBase64) {
    try {
      var folder = getOrCreateFolder_(DRIVE_FOLDER_NAME);
      var bytes = Utilities.base64Decode(imageBase64.split(',').pop());
      var blob = Utilities.newBlob(bytes, MimeType.PNG, (imageName || 'avvikelse') + '-' + Date.now() + '.png');
      var file = folder.createFile(blob);
      link = file.getUrl();
    } catch (err) {
      return jsonOut_({ ok: false, error: 'Kunde inte spara bilden: ' + err.message });
    }
  }

  getSheet_('Avvikelser').appendRow([new Date(), name, String(text).trim(), link, 'Ny']);

  try {
    MailApp.sendEmail({
      to: NOTIFY_EMAIL,
      subject: 'Ny avvikelse/visselblåsning från ' + name + ' — Föreningshuset',
      body: 'Förening: ' + name + '\n\nBeskrivning:\n' + String(text).trim() +
        (link ? '\n\nBild: ' + link : '') +
        '\n\nUppdatera status i fliken "Avvikelser" i kalkylarket (t.ex. PÅGÅENDE eller LÖST).'
    });
  } catch (err) {
    // Mejlet är trevligt att ha men får inte stoppa inskicket.
  }

  return jsonOut_({ ok: true });
}

/* ── Nyheter ──────────────────────────────────────────────────── */

// publicOnly=true (nyheter.html): hoppar över rader märkta "Internt".
// publicOnly=false (intranat.html): alla rader, med internal-flagga
// så gränssnittet kan märka ut vilka som INTE syns publikt.
function readNews_(publicOnly) {
  var news = [];
  try {
    var newsRows = getSheet_('Nyheter').getDataRange().getValues();
    for (var n = 1; n < newsRows.length; n++) {
      var rubrik = String(newsRows[n][1] || '').trim();
      if (!rubrik) continue;
      var synlighet = String(newsRows[n][3] || '').trim().toLowerCase();
      var isInternal = synlighet.indexOf('internt') !== -1 || synlighet.indexOf('intern') !== -1;
      if (publicOnly && isInternal) continue;
      news.push({
        datum: newsRows[n][0],
        rubrik: rubrik,
        text: String(newsRows[n][2] || '').trim(),
        internal: isInternal
      });
    }
    news.sort(function (a, b) { return new Date(b.datum) - new Date(a.datum); });
  } catch (err) {
    // Fliken "Nyheter" finns inte ännu — visa bara en tom lista tills den skapas.
  }
  return news;
}

/* ── Nyhetsbrev (publik anmälan, kräver ingen inloggning) ────────── */

function subscribeNewsletter_(email, forening) {
  email = String(email || '').trim().toLowerCase();
  if (!email || email.indexOf('@') === -1 || email.indexOf('.') === -1) {
    return jsonOut_({ ok: false, error: 'Ange en giltig e-postadress.' });
  }

  var sheet = SpreadsheetApp.openById(NEWSLETTER_SHEET_ID).getSheets()[0];
  var rows = sheet.getDataRange().getValues();

  if (rows.length === 0 || !String(rows[0][0] || '').trim()) {
    sheet.getRange(1, 1, 1, 3).setValues([['Datum', 'E-post', 'Förening']]);
    rows = sheet.getDataRange().getValues();
  }

  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1] || '').trim().toLowerCase() === email) {
      if (forening) sheet.getRange(i + 1, 3).setValue(forening);
      return jsonOut_({ ok: true });
    }
  }

  sheet.appendRow([new Date(), email, forening || '']);
  return jsonOut_({ ok: true });
}

/* ── Hjälpfunktioner ──────────────────────────────────────────── */

function getSheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) throw new Error('Fliken "' + name + '" saknas i kalkylarket.');
  return sheet;
}

function getOrCreateFolder_(name) {
  var folders = DriveApp.getFoldersByName(name);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(name);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
