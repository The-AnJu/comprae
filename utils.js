// Utilitários puros e helpers de DOM/formatação

export const $ = (id) => document.getElementById(id);

export const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now() + "-" + Math.random().toString(16).slice(2);

export const plain = (o) => JSON.parse(JSON.stringify(o));

export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

export const normalize = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

export function catId(name) {
  const slug = String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return "cat-" + (slug || Math.random().toString(16).slice(2));
}

export const initialOf = (s) =>
  (String(s || "C").trim()[0] || "C").toLocaleUpperCase("pt-BR");

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const isOnline = () => navigator.onLine !== false;

// Atrasa a chamada até o usuário parar de digitar/tocar
export function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export const money = (n) =>
  Number(n || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });

export const fmtNum = (n) =>
  n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

export const formatQty = (q, unit) =>
  `${Number(q || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unit || "unidade"}`;

export const priceInput = (v) =>
  v === null || v === undefined || v === "" ? "" : String(v).replace(".", ",");

// Subtotal = quantidade de embalagens × preço da embalagem (nunca usa o tamanho da embalagem).
export const lineSubtotal = (count, price) => Number(count || 0) * Number(price || 0);
export const listItemSubtotal = (i) => lineSubtotal(i.quantity, i.price);
export const historyCount = (h) => Number(h.packCount ?? h.quantity);
export const historyPrice = (h) => Number(h.packPrice ?? h.unitPrice);
export const historySubtotal = (h) => lineSubtotal(historyCount(h), historyPrice(h));

// Número em formato brasileiro ou americano:
// "12,50" = "12.50" = 12,5 · "1.250,50" = "1,250.50" = 1250,5 · "1,250" = 1,25 · "1.250" = 1250
// Devolve null se vazio e NaN se não for um número.
export function parseDecimal(v) {
  const t = String(v ?? "").trim().replace(/\s/g, "");
  if (!t) return null;
  if (!/^-?\d[\d.,]*$/.test(t)) return NaN;
  let n;
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) n = t.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(t) || /^-?\d{1,3}(,\d{3}){2,}$/.test(t)) n = t.replace(/,/g, "");
  else if (t.includes(",")) n = t.replace(",", ".");
  else n = t;
  const x = Number(n);
  return Number.isFinite(x) ? x : NaN;
}

export function parsePrice(v) {
  const n = parseDecimal(v);
  return n !== null && Number.isFinite(n) && n >= 0 ? n : null;
}

// Tamanho e unidade da embalagem, lidos de texto ("600 ml", "5kg").
export function parsePackage(text) {
  const none = { packageSize: null, packageUnit: null };
  const m = String(text ?? "").trim().match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|un)$/i);
  if (!m) return none;
  const size = Number(m[1].replace(",", "."));
  if (!(size > 0)) return none;
  const u = m[2].toLowerCase();
  return { packageSize: size, packageUnit: u === "l" ? "L" : u === "un" ? "un" : u };
}

// Texto de exibição da embalagem: "600 ml" ou "" (vazio).
export const pkgText = (p) =>
  p.packageSize
    ? `${Number(p.packageSize).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${p.packageUnit || ""}`.trim()
    : "";

// Unidade padronizada e fator de conversão: preço por g vira preço por kg (× 1000), por ml vira por litro.
export const MEASURE_BASE = {
  kg: { base: "kg", factor: 1 },
  g: { base: "kg", factor: 1000 },
  L: { base: "L", factor: 1 },
  ml: { base: "L", factor: 1000 },
};

// Medida padronizada do índice. Sem medida legível, devolve null (fica fora do índice).
export function measureOf(p, price) {
  const none = { measureUnit: null, measurePrice: null };
  if (!Number.isFinite(price)) return none;
  if (MEASURE_BASE[p.unit]) {
    const { base, factor } = MEASURE_BASE[p.unit];
    return { measureUnit: base, measurePrice: price * factor };
  }
  if (!(p.packageSize > 0) || !MEASURE_BASE[p.packageUnit]) return none;
  const { base, factor } = MEASURE_BASE[p.packageUnit];
  return { measureUnit: base, measurePrice: price / (p.packageSize / factor) };
}

let toastTimer;
export function toast(msg) {
  let el = document.querySelector(".toast");
  if (el) el.remove();
  el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}
