// Shared by the shop and the admin page, so a preview looks exactly like the real listing.
const WHATSAPP = "529676778386"; // 52 + 10 digits
const FREE_SHIPPING = 4000;      // MXN: orders over this ship free, within Mexico only

let lang = "es";
const $ = i => document.getElementById(i), tx = (es, en) => lang == "es" ? es : en;
let perUsd = 0; // pesos per dollar while prices are shown in dollars; 0 = pesos
const pesos = v => "$" + v.toLocaleString("es-MX") + " MXN", dollars = (v, r) => "$" + Math.round(v / r).toLocaleString("en-US") + " USD";
const money = v => perUsd ? "≈ " + dollars(v, perUsd) : pesos(v);
const esc = t => String(t).replace(/[&<>"'`]/g, x => `&#${x.charCodeAt()};`);
const cost = v => v ? money(v) : tx("Pregunta el precio", "Ask for the price");
const shown = {}; // which photo is open on each listing
const can = p => p.status == "Disponible"; // only available pieces can be ordered
const label = p => p.status == "Apartado" ? tx("Apartado", "Reserved") : tx("Vendido", "Sold");

// Pieces without a title are shown by their SKU
const title = p => p[lang][0] || p.es[0] || `${tx("Pieza", "Piece")} ${p.sku}`;

function card(p, bag = {}) {
  const name = title(p), text = p[lang][1], i = Math.min(shown[p.id] || 0, p.photos.length - 1);
  const buy = can(p) ? `<strong>${cost(p.price)}</strong><button type="button" data-add="${esc(p.id)}" ${bag[p.id] ? "disabled" : ""}>${bag[p.id] ? tx("En tu bolsa", "In your bag") : tx("Agregar", "Add to bag")}</button>` : `<strong>${label(p)}</strong>`;
  return `<article class="item"><div class="ph"><img src="${esc(p.photos[i])}" alt="${esc(name)}" width="1000" height="1000">${can(p) ? "" : `<span class="tag">${label(p)}</span>`}</div>
${p.photos.length > 1 ? `<div class="th">${p.photos.map((n, k) => `<button type="button" data-ph="${esc(p.id)}" data-k="${k}" aria-pressed="${k == i}" aria-label="${tx("Foto", "Photo")} ${k + 1}"><img src="${esc(n)}" alt="" width="1000" height="1000"></button>`).join("")}</div>` : ""}
<div><h3>${esc(name)}</h3><small class="sku">SKU ${esc(p.sku)}</small><p>${esc(text)}</p>${buy}</div></article>`;
}
// Tapping a small photo opens it. Returns true if that is what was tapped.
function photoTap(b) {
  const { ph, k } = b.dataset; if (ph === undefined) return false;
  shown[ph] = +k; const c = b.closest(".item");
  c.querySelector(".ph img").src = b.querySelector("img").src;
  c.querySelectorAll(".th button").forEach(t => t.setAttribute("aria-pressed", t == b));
  return true;
}

/* ---------- Search ---------- */
// Words that mean the same, so "amber" finds a piece described only as "ámbar". Add more groups here.
const SAME = ["ambar amber", "plata silver", "oro gold", "dorado golden", "anillo ring", "collar necklace", "dije pendant", "arete earring", "pulsera bracelet", "piedra stone", "gema gem",
  "perla pearl", "jade", "turquesa turquoise", "rojo rojizo red reddish", "verde green", "azul blue", "negro black", "blanco white", "miel honey", "oscuro dark", "claro light", "redondo redonda round", "ovalo oval"].map(g => g.split(" "));
const SKIP = new Set("sku no de del la el los las con en y un una para the of in with and a an for".split(" "));
const plain = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = t => plain(t).match(/[a-z0-9]+/g) || [];
/** Pieces that match every word typed. A pasted order, or anything with "SKU 0001" in it, finds exactly those SKUs. */
function search(list, cats, q) {
  const skus = [...plain(q).matchAll(/sku\s*#?\s*(\d+)/g)].map(m => +m[1]);
  if (skus.length) return list.filter(p => skus.includes(+p.sku));
  const terms = words(q).filter(w => !SKIP.has(w)).map(w => {
    const forms = [w, w.length > 3 && w.replace(/s$/, ""), w.length > 5 && w.replace(/es$/, "")].filter(Boolean);
    return { forms, same: SAME.filter(g => g.some(x => forms.includes(x))).flat() }; // typed words match beginnings, translations match whole words
  });
  return list.filter(p => {
    const c = cats.find(c => c.id == p.cat), has = words([...p.es, ...p.en, c?.es, c?.en].join(" "));
    return terms.every(t => t.forms.some(f => has.some(h => h.startsWith(f)) || /^\d+$/.test(f) && +f == +p.sku) || t.same.some(f => has.some(h => h == f || h == f + "s" || h == f + "es")));
  });
}
