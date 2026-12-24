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
