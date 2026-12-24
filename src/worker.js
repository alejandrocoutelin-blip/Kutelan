import { DurableObject } from "cloudflare:workers";

const ESTADOS = ["Disponible", "Apartado", "Vendido", "Oculto"];
const WEEK = 7 * 864e5, DAY = 864e5, SESSION = 30 * DAY;
const MAX_PHOTO = 3e6, MAX_PHOTOS = 8;

class Bad extends Error { constructor(code, status = 400) { super(code); this.status = status; } }
const json = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

/* ---------- Requests ---------- */
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url), path = url.pathname;
    try {
      if (path.startsWith("/media/")) return await media(req, env, ctx, path);
      if (path.startsWith("/api/")) return await api(req, env, url, path);
      return env.ASSETS.fetch(req);
    } catch (e) {
      const m = /^(?:Bad: |Error: )?([a-z_]+)(?:\|(\d{3}))?$/.exec(e.message);
      if (e instanceof Bad) return json({ error: e.message }, e.status);
      if (m && m[2]) return json({ error: m[1] }, +m[2]); // thrown inside the database object
      console.error(e.stack || e);
      return json({ error: "fallo" }, 500);
    }
  }
};

async function media(req, env, ctx, path) {
  const id = /^\/media\/([a-f0-9]{32})\.(?:jpg|png|webp)$/.exec(path)?.[1];
  if (!id || req.method !== "GET") return new Response("No encontrada", { status: 404 });
  const cache = caches.default, key = new Request(new URL(path, req.url));
  const hit = await cache.match(key);
  if (hit) return hit;
  const f = await db(env).photo(id);
  if (!f) return new Response("No encontrada", { status: 404 });
  const res = new Response(f.data, { headers: { "Content-Type": f.type, "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

async function api(req, env, url, path) {
  const d = db(env), m = req.method;
  if (path === "/api/piezas" && m === "GET") return json(await d.list(false));

  if (path === "/api/cambio" && m === "GET") {
    const mxn = await d.rate(env.RATE_URL || "https://api.frankfurter.dev/v1/latest?base=USD&symbols=MXN");
    return json({ mxn }, 200, { "Cache-Control": mxn ? "public, max-age=3600" : "no-store" });
  }

  // Changes must come from our own pages
  if (m !== "GET" && req.headers.get("Origin") !== url.origin) throw new Bad("origen", 403);
  const pass = env.ADMIN_PASSWORD || "";
  if (pass.length < 12) throw new Bad("sin_clave", 503);

  if (path === "/api/login" && m === "POST") {
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    await d.checkTries(ip);
    const { password } = await body(req);
    if (!(await same(String(password ?? ""), pass))) { await d.failedTry(ip); throw new Bad("clave", 401); }
    await d.clearTries(ip);
    const exp = String(Date.now() + SESSION);
    return json({ ok: true }, 200, { "Set-Cookie": cookie(`${exp}.${await sign(exp, pass)}`, SESSION / 1000, url) });
  }
  if (path === "/api/logout" && m === "POST") return json({ ok: true }, 200, { "Set-Cookie": cookie("", 0, url) });

  if (!path.startsWith("/api/admin/")) throw new Bad("no_existe", 404);
  if (!(await signedIn(req, pass))) throw new Bad("sesion", 401);
  const [, , , what, id] = path.split("/");
  if (what === "piezas") {
    if (!id && m === "GET") return json(await d.list(true));
    if (!id && m === "POST") return json(await d.save(null, await body(req)), 201);
    if (id && m === "PUT") return json(await d.save(id, await body(req)));
    if (id && m === "PATCH") return json(await d.setStatus(id, (await body(req)).status));
    if (id && m === "DELETE") return json(await d.remove(id));
  }
  if (what === "categorias") {
    if (!id && m === "POST") return json(await d.addCategory(await body(req)), 201);
    if (id && m === "DELETE") return json(await d.removeCategory(id));
  }
  if (what === "fotos" && m === "POST") {
    if (+req.headers.get("Content-Length") > MAX_PHOTO) throw new Bad("foto_grande", 413);
    const data = await req.arrayBuffer();
    if (data.byteLength > MAX_PHOTO) throw new Bad("foto_grande", 413);
    const kind = sniff(new Uint8Array(data));
    if (!kind) throw new Bad("foto_tipo", 415);
    return json({ url: await d.addPhoto(data, kind) }, 201);
  }
  throw new Bad("no_existe", 404);
}

const db = env => env.TIENDA.get(env.TIENDA.idFromName("kutelan"));
async function body(req) { try { const b = await req.json(); if (b && typeof b === "object") return b; } catch {} throw new Bad("datos"); }
function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
}

/* ---------- Sign in ---------- */
const enc = new TextEncoder();
async function hmac(text, key) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}
const sign = async (text, key) => [...await hmac("sesion:" + text, key)].map(x => x.toString(16).padStart(2, "0")).join("");
async function same(a, b) { // compares without revealing how much matched
  const [x, y] = await Promise.all([hmac(a, "cmp"), hmac(b, "cmp")]);
  return crypto.subtle.timingSafeEqual(x, y);
}
async function signedIn(req, pass) {
  const [, exp, sig] = /(?:^|;\s*)kutelan=(\d+)\.([a-f0-9]{64})/.exec(req.headers.get("Cookie") || "") || [];
  return !!exp && +exp > Date.now() && same(sig, await sign(exp, pass));
}
const cookie = (v, age, url) => `kutelan=${v}; Path=/api; Max-Age=${age}; HttpOnly; SameSite=Strict${url.protocol === "https:" ? "; Secure" : ""}`;

/* ---------- Database ---------- */
const fail = (code, status = 400) => { throw new Error(`${code}|${status}`); };
const text = (v, max) => typeof v === "string" ? v.replace(/[ \t]+/g, " ").trim().slice(0, max) : "";
const sku = n => String(n).padStart(4, "0");
const newId = () => crypto.randomUUID().replaceAll("-", "");
const slug = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export class Tienda extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => ctx.storage.transactionSync(() => this.setup()));
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cats(id TEXT PRIMARY KEY, es TEXT NOT NULL, en TEXT NOT NULL, pos INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pieces(id TEXT PRIMARY KEY, cat TEXT NOT NULL, price INTEGER NOT NULL, status TEXT NOT NULL, sold INTEGER, es TEXT NOT NULL, descr TEXT NOT NULL, en TEXT NOT NULL, descr_en TEXT NOT NULL, photos TEXT NOT NULL, pos INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, added INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS skus(n INTEGER PRIMARY KEY AUTOINCREMENT, piece TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS rates(id INTEGER PRIMARY KEY, mxn REAL NOT NULL, got INTEGER NOT NULL, tried INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tries(ip TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);`);
    if (!this.sql.exec("SELECT COUNT(*) n FROM cats").one().n) this.seed();
    this.number();
  }
  /** Gives a SKU to any piece without one: the first rings in order, then by date added. A number is never reused, even after deleting its piece. */
  number() {
    const first = id => +(/^anillo-(\d)$/.exec(id)?.[1] || 99);
    this.sql.exec("SELECT id, pos FROM pieces WHERE id NOT IN (SELECT piece FROM skus)").toArray()
      .sort((a, b) => first(a.id) - first(b.id) || a.pos - b.pos)
      .forEach(p => this.sql.exec("INSERT INTO skus(piece) VALUES(?)", p.id));
  }
  seed() {
    [["anillos", "Anillos", "Rings"], ["collares", "Collares", "Necklaces"], ["dijes", "Dijes", "Pendants"], ["aretes", "Aretes", "Earrings"], ["pulseras", "Pulseras", "Bracelets"]]
      .forEach((c, i) => this.sql.exec("INSERT INTO cats VALUES(?,?,?,?)", ...c, i));
    [["anillo-1", 2500, "Anillo No. 1", "Ámbar rojizo en plata, forma de gota redondeada.", "Ring No. 1", "Reddish amber in silver, soft drop shape.", ["1-1", "1-2", "1-3"]],
     ["anillo-2", 2000, "Anillo No. 2", "Ámbar dorado en plata, forma redonda.", "Ring No. 2", "Golden amber in silver, round shape.", ["2-1", "2-2", "2-3"]],
     ["anillo-3", 3500, "Anillo No. 3", "Ámbar oscuro en plata, óvalo grande con borde ondulado.", "Ring No. 3", "Dark amber in silver, large oval with a scalloped edge.", ["3-1", "3-2"]],
     ["anillo-4", 1800, "Anillo No. 4", "Ámbar miel en plata, forma de abanico.", "Ring No. 4", "Honey amber in silver, fan shape.", ["4-1", "4-2", "4-3"]]]
      .forEach(([id, price, es, d, en, de, ph], i) => this.sql.exec("INSERT INTO pieces VALUES(?,?,?,?,?,?,?,?,?,?,?)", id, "anillos", price, "Disponible", null, es, d, en, de, JSON.stringify(ph.map(n => `/fotos/${n}.jpg`)), 4 - i));
  }

  /** Public list: no hidden pieces, and English falls back to Spanish. */
  list(admin) {
    const cats = this.sql.exec("SELECT id, es, en FROM cats ORDER BY pos").toArray(), now = Date.now();
    const pieces = this.sql.exec("SELECT p.*, s.n FROM pieces p JOIN skus s ON s.piece=p.id ORDER BY p.pos DESC").toArray().filter(p => admin || p.status !== "Oculto").map(p => {
      const old = p.status === "Vendido" && now - p.sold >= WEEK;
      return { id: p.id, sku: sku(p.n), cat: p.cat, price: p.price, status: old && !admin ? "Archivo" : p.status, photos: JSON.parse(p.photos),
        es: [p.es, p.descr], en: admin ? [p.en, p.descr_en] : [p.en || p.es, p.descr_en || p.descr], ...(admin ? { sold: p.sold, old } : {}) };
    });
    return { categories: cats, pieces, ...(admin ? { nextSku: sku(this.sql.exec("SELECT COALESCE(MAX(n),0)+1 n FROM skus").one().n) } : {}) };
  }
  one(id) { return this.sql.exec("SELECT * FROM pieces WHERE id=?", id).toArray()[0] || fail("no_existe", 404); }

  save(id, b) {
    const before = id ? this.one(id) : null;
    const es = text(b.es, 80), descr = text(b.descr, 600), en = text(b.en, 80), descrEn = text(b.descr_en, 600), price = Number(b.price);
    if (!Number.isFinite(price) || price < 0 || price > 9999999) fail("precio");
    if (!this.sql.exec("SELECT 1 FROM cats WHERE id=?", String(b.cat)).toArray().length) fail("categoria");
    if (!ESTADOS.includes(b.status)) fail("estado");
    if (!Array.isArray(b.photos) || !b.photos.length || b.photos.length > MAX_PHOTOS) fail("fotos");
    const photos = [...new Set(b.photos.map(String))], had = before ? JSON.parse(before.photos) : [];
    for (const p of photos) if (!had.includes(p) && !this.stored(p)) fail("fotos");
    const sold = this.soldDate(b.status, before), row = [b.cat, Math.round(price), b.status, sold, es, descr, en, descrEn, JSON.stringify(photos)].map(x => x ?? null);
    if (before) this.sql.exec("UPDATE pieces SET cat=?, price=?, status=?, sold=?, es=?, descr=?, en=?, descr_en=?, photos=? WHERE id=?", ...row, id);
    else {
      id = newId();
      const pos = this.sql.exec("SELECT COALESCE(MAX(pos),0)+1 n FROM pieces").one().n;
      this.sql.exec("INSERT INTO pieces VALUES(?,?,?,?,?,?,?,?,?,?,?)", id, ...row, pos);
      this.number();
    }
    this.tidy(had);
    return { id };
  }
  soldDate(status, before) { return status !== "Vendido" ? null : before?.status === "Vendido" ? before.sold : Date.now(); }
  setStatus(id, status) {
    const p = this.one(id);
    if (!ESTADOS.includes(status)) fail("estado");
    this.sql.exec("UPDATE pieces SET status=?, sold=? WHERE id=?", status, this.soldDate(status, p), id);
    return { ok: true };
  }
  remove(id) {
    const p = this.one(id);
    this.sql.exec("DELETE FROM pieces WHERE id=?", id);
    this.tidy(JSON.parse(p.photos));
    return { ok: true };
  }

  addCategory(b) {
    const es = text(b.es, 40), en = text(b.en, 40) || es, id = slug(es);
    if (!id) fail("falta_categoria");
    // These names are already anchors on the page
    if (["vendidas", "sobre-mi", "grid", "nav", "bag", "lang", "open", "n", "lines", "mail", "email", "err", "order", "send", "close", "emh", "a-calle", "a-ciudad", "a-cp", "a-colonia", "a-estado", "a-nombre", "a-pais", "a-ref"].includes(id)) fail("categoria_reservada", 409);
    if (this.sql.exec("SELECT 1 FROM cats WHERE id=?", id).toArray().length) fail("categoria_existe", 409);
    const pos = this.sql.exec("SELECT COALESCE(MAX(pos),0)+1 n FROM cats").one().n;
    this.sql.exec("INSERT INTO cats VALUES(?,?,?,?)", id, es, en, pos);
    return { id, es, en };
  }
  removeCategory(id) {
    if (this.sql.exec("SELECT 1 FROM pieces WHERE cat=? LIMIT 1", id).toArray().length) fail("categoria_en_uso", 409);
    if (this.sql.exec("SELECT COUNT(*) n FROM cats").one().n < 2) fail("ultima_categoria", 409);
    this.sql.exec("DELETE FROM cats WHERE id=?", id);
    return { ok: true };
  }

  stored(path) { const id = /^\/media\/([a-f0-9]{32})\./.exec(path)?.[1]; return !!id && this.sql.exec("SELECT 1 FROM photos WHERE id=?", id).toArray().length > 0; }
  addPhoto(data, kind) {
    const id = newId();
    this.sql.exec("INSERT INTO photos VALUES(?,?,?,?)", id, kind === "jpg" ? "image/jpeg" : "image/" + kind, data, Date.now());
    return `/media/${id}.${kind}`;
  }
  photo(id) { return this.sql.exec("SELECT type, data FROM photos WHERE id=?", id).toArray()[0] || null; }
  /** Deletes photos no listing uses: the ones just dropped, and uploads abandoned for a day. */
  tidy(dropped) {
    const used = new Set(this.sql.exec("SELECT photos FROM pieces").toArray().flatMap(p => JSON.parse(p.photos)).map(p => p.slice(7, 39)));
    const old = this.sql.exec("SELECT id FROM photos WHERE added<?", Date.now() - DAY).toArray().map(x => x.id);
    for (const id of new Set([...dropped.filter(p => p.startsWith("/media/")).map(p => p.slice(7, 39)), ...old])) if (!used.has(id)) this.sql.exec("DELETE FROM photos WHERE id=?", id);
  }

  /** Pesos per US dollar, refreshed twice a day. If the source is down, the last rate serves for up to 10 days; after that, null. */
  async rate(url) {
    const now = Date.now(), r = this.sql.exec("SELECT * FROM rates WHERE id=1").toArray()[0];
    if (r && (now - r.got < DAY / 2 || now - r.tried < 6e5)) return now - r.got < 10 * DAY ? r.mxn : null;
    let mxn = 0;
    try { mxn = +(await (await fetch(url, { signal: AbortSignal.timeout(4000) })).json()).rates.MXN; } catch (e) { console.error("rate", e.message); }
    if (mxn > 5 && mxn < 100) this.sql.exec("INSERT INTO rates VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET mxn=excluded.mxn, got=excluded.got, tried=excluded.tried", mxn, now, now);
    else if (r) this.sql.exec("UPDATE rates SET tried=? WHERE id=1", now);
    return mxn > 5 && mxn < 100 ? mxn : r && now - r.got < 10 * DAY ? r.mxn : null;
  }

  /* Wrong passwords: 8 per address or 60 in all, then a 15 minute wait */
  checkTries(ip) {
    this.sql.exec("DELETE FROM tries WHERE until<?", Date.now());
    for (const [k, max] of [[ip, 8], ["todos", 60]]) if ((this.sql.exec("SELECT n FROM tries WHERE ip=?", k).toArray()[0]?.n || 0) >= max) fail("espera", 429);
  }
  failedTry(ip) { for (const k of [ip, "todos"]) this.sql.exec("INSERT INTO tries VALUES(?,1,?) ON CONFLICT(ip) DO UPDATE SET n=n+1", k, Date.now() + 9e5); }
  clearTries(ip) { this.sql.exec("DELETE FROM tries WHERE ip=?", ip); }
}
