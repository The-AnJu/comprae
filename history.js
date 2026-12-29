// Histórico mensal e Índice da casa

import {
  $,
  MEASURE_BASE,
  esc,
  formatQty,
  historyCount,
  historyPrice,
  historySubtotal,
  lineSubtotal,
  money,
  normalize,
  toast,
} from "./utils.js";
import { amAdmin, cloud, data, getProduct, isCloud, save } from "./state.js";
import { closeModal, openModal } from "./ui.js";

let historyMonth = null;
export const setHistoryMonth = (m) => {
  historyMonth = m;
};

const monthKeyOf = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthShift = (k, n) => {
  const [y, m] = k.split("-").map(Number);
  return monthKeyOf(new Date(y, m - 1 + n, 1).getTime());
};
const monthTitle = (k) => {
  const [y, m] = k.split("-").map(Number);
  const t = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const pct = (v) =>
  `${v > 0 ? "+" : ""}${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// Resumo de cada mês: gasto, itens sem preço e preço médio por (produto + medida)
function monthlyData() {
  const months = new Map();
  const get = (k) => {
    if (!months.has(k)) months.set(k, { spend: 0, noPrice: 0, measured: new Map() });
    return months.get(k);
  };
  for (const h of data.history) {
    const qty = historyCount(h);
    const price = historyPrice(h);
    if (!Number.isFinite(qty) || !Number.isFinite(price)) continue;
    const spend = lineSubtotal(qty, price);
    const m = get(monthKeyOf(h.date));
    m.spend += spend;
    const mp = Number(h.measurePrice);
    if (h.measureUnit && Number.isFinite(mp)) {
      const key = `${h.productId}|${h.measureUnit}`;
      const cur = m.measured.get(key) || { q: 0, qp: 0, spend: 0 };
      let totalMeasure = null;
      if (MEASURE_BASE[h.unit]) {
        totalMeasure = qty / MEASURE_BASE[h.unit].factor;
      } else if (h.packageSize > 0 && MEASURE_BASE[h.packageUnit]) {
        totalMeasure = qty * (Number(h.packageSize) / MEASURE_BASE[h.packageUnit].factor);
      }
      if (totalMeasure && totalMeasure > 0) {
        cur.q += totalMeasure;
        cur.qp += spend;
      } else {
        cur.q += qty;
        cur.qp += lineSubtotal(qty, mp);
      }
      cur.spend += spend;
      m.measured.set(key, cur);
    }
  }
  for (const p of data.purchases) get(monthKeyOf(p.date)).noPrice += Number(p.noPrice) || 0;
  return months;
}

// Variação encadeada entre dois meses vizinhos, com os produtos comprados nos dois
function chainRatio(a, b) {
  let num = 0;
  let den = 0;
  for (const [key, pb] of b.measured) {
    const pa = a.measured.get(key);
    if (!pa || !pa.q || !pb.q || !pa.qp) continue;
    const priceA = pa.qp / pa.q;
    const priceB = pb.qp / pb.q;
    if (!(pa.spend > 0) || !(priceA > 0)) continue;
    num += pa.spend * (priceB / priceA);
    den += pa.spend;
  }
  return den > 0 ? num / den : null;
}

// Índice da casa: começa em 100 no primeiro mês de um trecho com base e se acumula mês a mês.
function houseIndex() {
  const months = monthlyData();
  const result = new Map();
  const keys = [...months.keys()].sort();
  if (!keys.length) return { months, result };
  let prevIdx = null;
  for (let k = keys[0]; k <= keys.at(-1); k = monthShift(k, 1)) {
    if (!months.has(k)) {
      prevIdx = null;
      continue;
    }
    const prev = monthShift(k, -1);
    const ratio = months.has(prev) ? chainRatio(months.get(prev), months.get(k)) : null;
    if (ratio === null) {
      result.set(k, null);
      prevIdx = null;
      continue;
    }
    prevIdx = (prevIdx ?? 100) * ratio;
    result.set(k, prevIdx);
  }
  return { months, result };
}

export function historyPageHtml() {
  const { months, result } = houseIndex();
  const keys = [...months.keys()].sort();
  if (!keys.length)
    return '<p class="helper">Ainda não há compras finalizadas no histórico.</p>';
  if (!historyMonth || !months.has(historyMonth)) historyMonth = keys.at(-1);
  const k = historyMonth;
  const i = keys.indexOf(k);
  const m = months.get(k);
  const idx = result.get(k) ?? null;
  const idxPrev = result.get(monthShift(k, -1)) ?? null;
  const idx12 = result.get(monthShift(k, -12)) ?? null;
  const monthVar = idx !== null && idxPrev !== null ? (idx / idxPrev - 1) * 100 : null;
  const yearVar = idx !== null && idx12 !== null ? (idx / idx12 - 1) * 100 : null;

  const recs = data.history
    .filter((h) => monthKeyOf(h.date) === k)
    .sort((a, b) => b.date - a.date);
  const groups = new Map();
  for (const h of recs) {
    const d = new Date(h.date);
    const gk = `${d.toDateString()}|${normalize(h.store)}`;
    if (!groups.has(gk)) groups.set(gk, { date: d, store: h.store || "", items: [] });
    groups.get(gk).items.push(h);
  }
  const list = [...groups.values()]
    .map((g) => {
      const sub = g.items.reduce((s, h) => s + historySubtotal(h), 0);
      return `<div class="page-heading" style="margin:16px 0 4px">
        <strong>${g.date.toLocaleDateString("pt-BR")}${g.store ? " · " + esc(g.store) : ""}</strong>
        <strong>${money(sub)}</strong>
      </div>
      ${g.items
        .map(
          (h) => `<div class="history-row">
        <div>
          <strong>${esc(h.productName || getProduct(h.productId)?.name || "Produto")}</strong>
          <div class="small muted">${esc(formatQty(historyCount(h), h.unit))} × ${money(historyPrice(h))}</div>
          ${h.measureUnit && h.measurePrice != null ? `<div class="small muted">Referência: ${money(h.measurePrice)}/${esc(h.measureUnit)}</div>` : ""}
        </div>
        <strong>${money(historySubtotal(h))}</strong>
      </div>`,
        )
        .join("")}`;
    })
    .join("");

  return `
    <div class="toolbar">
      <button class="icon-button" data-hist-nav="${i > 0 ? keys[i - 1] : ""}" ${i > 0 ? "" : "disabled"} aria-label="Mês anterior">‹</button>
      <strong style="flex:1;text-align:center;align-self:center">${esc(monthTitle(k))}</strong>
      <button class="icon-button" data-hist-nav="${i < keys.length - 1 ? keys[i + 1] : ""}" ${i < keys.length - 1 ? "" : "disabled"} aria-label="Próximo mês">›</button>
    </div>
    <div class="detail-stat-grid">
      <div class="stat"><span>Gasto no mês</span><strong>${money(m.spend)}</strong></div>
      <div class="stat"><span>Índice da casa</span><strong>${idx === null ? "— (sem base)" : idx.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
      <div class="stat"><span>Variação 12 meses</span><strong>${yearVar === null ? "Em formação" : pct(yearVar)}</strong></div>
    </div>
    ${monthVar !== null ? `<p class="helper">Variação do índice em relação ao mês anterior: ${pct(monthVar)}</p>` : ""}
    ${m.noPrice ? `<p class="helper">${m.noPrice} ${m.noPrice === 1 ? "item sem preço" : "itens sem preço"} neste mês não entram no total nem no índice.</p>` : ""}
    <div class="divider"></div>
    ${list || '<p class="helper">Nenhuma compra com preço neste mês.</p>'}`;
}

export function confirmClearHistory({ onCleared, clearHistoryCloud }) {
  if (isCloud()) {
    if (!amAdmin()) {
      toast("Somente o administrador pode apagar o histórico da residência");
      return;
    }
    if (!cloud.docs.history.size && !cloud.docs.purchases.size) {
      toast("Não há compras no histórico");
      return;
    }
  } else if (!data.history.length && !data.purchases.length) {
    toast("Não há compras no histórico");
    return;
  }
  const scope = isCloud()
    ? "Todas as compras da residência serão apagadas para todos os membros."
    : "Todas as compras registradas serão apagadas.";
  openModal(
    "Apagar histórico",
    `<p>${scope} <strong>Esta ação não pode ser desfeita.</strong></p>
    <div class="modal-actions">
      <button type="button" class="secondary-button" id="cancelClearHistory">Cancelar</button>
      <button type="button" class="danger-button" id="confirmClearHistory">Apagar histórico</button>
    </div>`,
  );
  $("cancelClearHistory").onclick = closeModal;
  $("confirmClearHistory").onclick = () => {
    if (isCloud()) clearHistoryCloud();
    else {
      data.history = [];
      data.purchases = [];
      save();
      closeModal();
      onCleared();
      toast("Histórico apagado");
    }
  };
}
