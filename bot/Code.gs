/**
 * Bot de Telegram para el inventario de Kutelan.
 * Lives inside the "Kutelan Inventario" Google Sheet (Extensions > Apps Script).
 *
 * Script properties to set by hand (Project Settings > Script Properties):
 *   BOT_TOKEN   the key from @BotFather. Never put it in this file.
 *   WEBAPP_URL  the web app address from Deploy, ending in /exec
 * Then run the function "conectar" once.
 */
var SHEET = 'Inventario', LAST_ROW = 201, MAX_PHOTOS = 6, MAX_USERS = 2;
var CATS = { Anillos: 'ANI', Collares: 'COL', Aretes: 'ARE', Pulseras: 'PUL' };
var ESTADOS = ['Disponible', 'Apartado', 'Vendido', 'Oculto'];
var MENU = { keyboard: [['➕ Agregar pieza'], ['✅ Cambiar estado', '💲 Cambiar precio']], resize_keyboard: true, is_persistent: true };

/* ---------- Setup ---------- */
function conectar() {
  var p = props(), url = p.getProperty('WEBAPP_URL');
  if (!p.getProperty('BOT_TOKEN')) throw new Error('Falta BOT_TOKEN en Script Properties.');
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url || '')) throw new Error('Falta WEBAPP_URL, o no termina en /exec.');
  if (!p.getProperty('SECRET')) p.setProperty('SECRET', Utilities.getUuid());
  if (!p.getProperty('CODE')) p.setProperty('CODE', Utilities.getUuid().replace(/-/g, ''));
  photoFolder();
  tg('setWebhook', { url: url + '?k=' + p.getProperty('SECRET'), max_connections: 1, drop_pending_updates: true, allowed_updates: ['message', 'callback_query'] });
  var me = tg('getMe', {});
  console.log('Listo. Abre este link en Telegram y toca Iniciar (sirve para ' + MAX_USERS + ' personas):\nhttps://t.me/' + me.username + '?start=' + p.getProperty('CODE'));
}
/** Removes everyone from the bot and makes a new invitation link. */
function reiniciarAccesos() {
  props().deleteProperty('USERS'); props().deleteProperty('CODE'); conectar();
}

/* ---------- Telegram -> script ---------- */
function doPost(e) {
  var ok = HtmlService.createHtmlOutput('ok'); // HtmlService answers 200; ContentService would redirect
  var secret = props().getProperty('SECRET');
  if (!secret || !e || !e.parameter || e.parameter.k !== secret) return ok;
  var lock = LockService.getScriptLock(), chat;
  try {
    lock.waitLock(50000);
    var u = JSON.parse(e.postData.contents), cache = CacheService.getScriptCache(), key = 'u' + u.update_id;
    if (cache.get(key)) return ok; // Telegram repeats updates that were slow
    cache.put(key, '1', 21600);
    var q = u.callback_query, m = q ? q.message : u.message;
    if (!m || m.chat.type !== 'private') return ok;
    chat = m.chat.id;
    if (q) tg('answerCallbackQuery', { callback_query_id: q.id });
    if (!allowed(chat, q ? '' : m.text)) return ok;
    if (q) onButton(chat, q.data); else onMessage(chat, m);
  } catch (err) {
    console.error(err && err.stack || err);
    if (chat && isUser(chat)) try { say(chat, 'Algo falló y no pude terminar. Intenta otra vez. Si sigue igual, usa la hoja de Google.', MENU); } catch (x) {}
  } finally { lock.releaseLock(); }
  return ok;
}

function users() { return JSON.parse(props().getProperty('USERS') || '[]'); }
function isUser(chat) { return users().indexOf(chat) >= 0; }
function allowed(chat, text) {
  if (isUser(chat)) return true;
  var list = users(), code = props().getProperty('CODE');
  if (code && text === '/start ' + code && list.length < MAX_USERS) {
    list.push(chat); props().setProperty('USERS', JSON.stringify(list));
    say(chat, '¡Hola! Ya estás conectado al inventario de Kutelan.\n\nPara agregar una pieza, mándame sus fotos.', MENU);
  }
  return false; // strangers get no answer
}

/* ---------- Conversation ---------- */
function onMessage(chat, m) {
  var s = getState(chat), t = (m.text || '').trim(), photo = photoOf(m);
  if (photo) return addPhoto(chat, s, photo, m);
  if (m.document) return say(chat, 'Ese archivo no me sirve. Mándalo como foto.');
  if (/^\/(start|menu|ayuda|help)/.test(t)) { clearState(chat); return say(chat, 'Mándame las fotos de una pieza para agregarla, o usa los botones.', MENU); }
  if (/^\/?cancelar$/i.test(t)) { clearState(chat); return say(chat, 'Cancelado. No se guardó nada.', MENU); }
  if (/agregar/i.test(t) && t.length < 20) { setState(chat, { step: 'fotos', d: { fotos: [] } }); return say(chat, 'Mándame las fotos de la pieza (hasta ' + MAX_PHOTOS + '). La primera será la principal.'); }
  if (/^(✅ )?(cambiar estado|vendid[oa]|estado)$/i.test(t)) { clearState(chat); return pick(chat, 'e', '¿Qué pieza?'); }
  if (/^(💲 )?(cambiar precio|precio)$/i.test(t)) { clearState(chat); return pick(chat, 'p', '¿A qué pieza le cambias el precio?'); }
  if (!t || !s.step) return say(chat, 'Mándame las fotos de una pieza para agregarla, o usa los botones.', MENU);

  if (s.step === 'fotos') return s.d.fotos.length ? say(chat, 'Toca Listo cuando acabes de mandar fotos.', DONE) : say(chat, 'Primero mándame al menos una foto.');
  if (s.step === 'nombre') { s.d.nombre = clean(t, 60); if (!s.d.nombre) return say(chat, '¿Cómo se llama la pieza?'); return next(chat, s); }
  if (s.step === 'desc') { s.d.desc = clean(t, 300); if (!s.d.desc) return say(chat, 'Escribe una descripción corta.'); return next(chat, s); }
  if (s.step === 'precio' || s.step === 'nuevoPrecio') {
    var n = price(t);
    if (!n) return say(chat, 'No entendí el precio. Escribe solo el número, por ejemplo: 2500');
    if (s.step === 'precio') { s.d.precio = n; return next(chat, s); }
    var r = find(s.code); clearState(chat);
    if (!r) return say(chat, 'Ya no encuentro esa pieza en la hoja.', MENU);
    sheet().getRange(r.row, 4).setValue(n);
    return say(chat, r.nombre + ' ahora cuesta ' + money(n) + '.', MENU);
  }
  if (s.step === 'cat') return say(chat, 'Elige una categoría:', catButtons());
  if (s.step === 'ver') return preview(chat, s);
}

var DONE = { inline_keyboard: [[{ text: '✔️ Listo, no hay más fotos', callback_data: 'listo' }]] };

function addPhoto(chat, s, id, m) {
  if (!s.d || s.step === 'nuevoPrecio') s = { step: 'fotos', d: { fotos: [] } };
  if (s.step !== 'fotos') return say(chat, 'Todavía tienes una pieza sin terminar. Termínala, o escribe "cancelar" para empezar otra.');
  if (s.d.fotos.length >= MAX_PHOTOS) { if (!s.full) { s.full = true; setState(chat, s); say(chat, 'Solo caben ' + MAX_PHOTOS + ' fotos. Las demás no se guardan.', DONE); } return; }
  s.d.fotos.push(id);
  if (m.caption && !s.d.desc) s.d.desc = clean(m.caption, 300); // text sent with the photo becomes the description
  var album = m.media_group_id, first = !album || s.album !== album; // answer an album once
  s.album = album || '';
  setState(chat, s);
  if (first) say(chat, album ? 'Recibiendo tus fotos. Cuando lleguen todas, toca Listo.' : 'Foto ' + s.d.fotos.length + ' recibida. Manda otra o toca Listo.', DONE);
}

/** Asks for the first missing detail, or shows the preview. */
function next(chat, s) {
  var d = s.d;
  if (!d.nombre) { s.step = 'nombre'; setState(chat, s); return say(chat, d.fotos.length + (d.fotos.length === 1 ? ' foto.' : ' fotos.') + ' ¿Cómo se llama la pieza?'); }
  if (!d.precio) { s.step = 'precio'; setState(chat, s); return say(chat, '¿Cuánto cuesta, en pesos? Solo el número.'); }
  if (!d.cat) { s.step = 'cat'; setState(chat, s); return say(chat, '¿Qué es?', catButtons()); }
  if (!d.desc) { s.step = 'desc'; setState(chat, s); return say(chat, 'Descríbela en una o dos frases: piedra, material, forma, talla.'); }
  s.step = 'ver'; setState(chat, s); return preview(chat, s);
}
function preview(chat, s) {
  var d = s.d;
  tg('sendPhoto', { chat_id: chat, photo: d.fotos[0],
    caption: d.nombre + '\n' + money(d.precio) + '\n' + d.cat + '\n\n' + d.desc + '\n\nFotos: ' + d.fotos.length + '\n¿La publico?',
    reply_markup: { inline_keyboard: [[{ text: '✅ Publicar', callback_data: 'pub' }],
      [{ text: 'Nombre', callback_data: 'x:nombre' }, { text: 'Precio', callback_data: 'x:precio' }],
      [{ text: 'Categoría', callback_data: 'x:cat' }, { text: 'Descripción', callback_data: 'x:desc' }],
      [{ text: '✖️ Cancelar', callback_data: 'no' }]] } });
}

function onButton(chat, data) {
  var s = getState(chat), a = data.split(':');
  if (a[0] === 'e') { // choose a status for a piece
    var r = find(a[1]);
    if (!r) return say(chat, 'Ya no encuentro esa pieza en la hoja.', MENU);
    return say(chat, r.nombre + ' está: ' + r.estado + '. ¿Cómo la pongo?', { inline_keyboard: ESTADOS.map(function (x, i) { return [{ text: x, callback_data: 's:' + a[1] + ':' + i }]; }) });
  }
  if (a[0] === 's') return setStatus(chat, a[1], ESTADOS[+a[2]]);
  if (a[0] === 'p') {
    var p = find(a[1]);
    if (!p) return say(chat, 'Ya no encuentro esa pieza en la hoja.', MENU);
    setState(chat, { step: 'nuevoPrecio', code: a[1] });
    return say(chat, p.nombre + ' cuesta ' + money(p.precio) + '. ¿Cuál es el nuevo precio?');
  }
  if (a[0] === 'no') { clearState(chat); return say(chat, 'Cancelado. No se guardó nada.', MENU); }
  if (!s.d) return say(chat, 'Ese botón ya no sirve. Empieza otra vez con el menú.', MENU);
  if (a[0] === 'listo') { if (s.step !== 'fotos') return; return s.d.fotos.length ? next(chat, s) : say(chat, 'Primero mándame al menos una foto.'); }
  if (a[0] === 'c' && s.step === 'cat') { s.d.cat = Object.keys(CATS)[+a[1]]; return next(chat, s); }
  if (a[0] === 'x' && s.step === 'ver') { delete s.d[a[1]]; return next(chat, s); }
  if (a[0] === 'pub' && s.step === 'ver') return publish(chat, s);
}

/* ---------- Spreadsheet ---------- */
function publish(chat, s) {
  var d = s.d, sh = sheet(), names = sh.getRange(2, 1, LAST_ROW - 1, 1).getValues(), row = 0;
  for (var i = 0; i < names.length; i++) if (names[i][0] === '') { row = i + 2; break; }
  if (!row) return say(chat, 'La hoja está llena. Avisa a quien te ayuda con el sitio.', MENU);
  say(chat, 'Guardando las fotos…');
  var code = newCode(d.cat), saved = [];
  try {
    d.fotos.forEach(function (id, i) { saved.push(savePhoto(id, code + '-' + (i + 1))); });
    var links = saved.map(function (f) { return 'https://drive.google.com/file/d/' + f.getId() + '/view'; }).join(', ');
    sh.getRange(row, 1, 1, 10).setValues([[d.nombre, 'Disponible', '', d.precio, d.cat, d.desc, links, english(d.nombre), english(d.desc), code]]);
    SpreadsheetApp.flush();
  } catch (err) { // leave nothing half done; the piece stays in the chat to try again
    saved.forEach(function (f) { f.setTrashed(true); });
    throw err;
  }
  clearState(chat);
  say(chat, '¡Publicada! ' + d.nombre + ' ya está en el inventario (' + code + '). Aparece en el sitio al volver a cargar la página.', MENU);
}
function savePhoto(id, name) {
  var file = tg('getFile', { file_id: id });
  var blob = UrlFetchApp.fetch('https://api.telegram.org/file/bot' + props().getProperty('BOT_TOKEN') + '/' + file.file_path).getBlob();
  var ext = (/\.(png|webp)$/i.exec(file.file_path) || ['.jpg'])[0].toLowerCase();
  blob.setContentType({ '.png': 'image/png', '.webp': 'image/webp' }[ext] || 'image/jpeg').setName(name + ext);
  var f = photoFolder().createFile(blob);
  f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); // only this photo, view only
  return f;
}
function photoFolder() {
  var id = props().getProperty('FOLDER');
  if (id) try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  var n = DriveApp.createFolder('Kutelan Fotos'); props().setProperty('FOLDER', n.getId()); return n;
}
function setStatus(chat, code, estado) {
  var r = find(code);
  if (!r || !estado) return say(chat, 'Ya no encuentro esa pieza en la hoja.', MENU);
  sheet().getRange(r.row, 2, 1, 2).setValues([[estado, estado === 'Vendido' ? today() : '']]);
  SpreadsheetApp.flush();
  var note = { Disponible: 'Ya se puede pedir en el sitio.', Apartado: 'Sigue en el sitio, pero ya no se puede pedir.', Vendido: 'En una semana pasa sola a Piezas vendidas.', Oculto: 'Ya no aparece en el sitio.' }[estado];
  say(chat, r.nombre + ': ' + estado + '. ' + note, MENU);
}
/** Pieces that are not archived. Fills in missing codes, since the buttons use them. */
function pieces() {
  var sh = sheet(), v = sh.getRange(2, 1, LAST_ROW - 1, 11).getValues(), out = [];
  v.forEach(function (x, i) {
    if (x[0] === '' || x[10] === 'Archivo') return;
    var code = String(x[9]).trim();
    if (!/^[\w-]{1,20}$/.test(code)) { code = newCode(x[4]); sh.getRange(i + 2, 10).setValue(code); }
    out.push({ row: i + 2, nombre: String(x[0]), estado: x[1] || 'Oculto', precio: +x[3] || 0, code: code });
  });
  return out;
}
function find(code) { return pieces().filter(function (p) { return p.code === code; })[0]; }
function newCode(cat) {
  var pre = CATS[cat] || 'PZA', max = 0;
  sheet().getRange(2, 10, LAST_ROW - 1, 1).getValues().forEach(function (x) { var m = new RegExp('^' + pre + '-(\\d+)$').exec(x[0]); if (m) max = Math.max(max, +m[1]); });
  return pre + '-' + (max + 1);
}
function pick(chat, action, question) {
  var list = pieces();
  if (!list.length) return say(chat, 'No hay piezas en el inventario.', MENU);
  say(chat, question, { inline_keyboard: list.slice(-90).map(function (p) { return [{ text: p.nombre + ' · ' + money(p.precio) + ' · ' + p.estado, callback_data: action + ':' + p.code }]; }) });
}
/** When someone changes Estado by hand in the sheet, fill in or clear the sale date. */
function onEdit(e) {
  var r = e && e.range;
  if (!r || r.getSheet().getName() !== SHEET || r.getColumn() !== 2 || r.getNumColumns() !== 1 || r.getRow() < 2) return;
  var estados = r.getValues(), cell = r.offset(0, 1), dates = cell.getValues();
  cell.setValues(estados.map(function (x, i) { return [x[0] === 'Vendido' ? (dates[i][0] || today()) : '']; }));
}

/* ---------- Helpers ---------- */
function props() { return PropertiesService.getScriptProperties(); }
function sheet() { return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET); }
function getState(chat) { return JSON.parse(props().getProperty('s' + chat) || '{}'); }
function setState(chat, s) { props().setProperty('s' + chat, JSON.stringify(s)); }
function clearState(chat) { props().deleteProperty('s' + chat); }
function today() { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function money(n) { return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',') + ' MXN'; }
/** One line of plain text that a sheet cannot take for a formula. */
function clean(t, max) { return t.replace(/\s+/g, ' ').replace(/[<>"`]/g, '').replace(/^[=+\-@\s]+/, '').slice(0, max).trim(); }
/** 2500, $2,500, 2.500, 2500 pesos. Returns 0 when unclear. */
function price(t) {
  var m = /^\$?\s*(\d{1,3}(?:[.,]\d{3})+|\d+)(?:[.,]\d{1,2})?\s*(?:pesos|mxn|mx)?\.?$/i.exec(t), n = m ? +m[1].replace(/[.,]/g, '') : 0;
  return n > 0 && n < 1000000 ? n : 0;
}
function english(t) { try { return clean(LanguageApp.translate(t, 'es', 'en'), 300); } catch (e) { return ''; } }
function photoOf(m) {
  if (m.photo && m.photo.length) return m.photo[m.photo.length - 1].file_id;
  return m.document && /^image\/(jpeg|png|webp)$/.test(m.document.mime_type || '') && m.document.file_size < 19000000 ? m.document.file_id : '';
}
function catButtons() { return { inline_keyboard: Object.keys(CATS).map(function (c, i) { return [{ text: c, callback_data: 'c:' + i }]; }) }; }
function say(chat, text, markup) { var b = { chat_id: chat, text: text }; if (markup) b.reply_markup = markup; return tg('sendMessage', b); }
function tg(method, body) {
  var r = UrlFetchApp.fetch('https://api.telegram.org/bot' + props().getProperty('BOT_TOKEN') + '/' + method, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true });
  var j = JSON.parse(r.getContentText());
  if (!j.ok && method !== 'answerCallbackQuery') throw new Error('Telegram ' + method + ': ' + j.description);
  return j.result;
}
