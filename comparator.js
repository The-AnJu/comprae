// Comparador de preços: 4 modalidades independentes

import { $, esc, fmtNum, money, parseDecimal } from "./utils.js";
import { closeModal, openModal } from "./ui.js";

export const COMPARE_MODES = [
  {
    id: "length",
    title: "Comparador por comprimento",
    desc: "Papel higiênico, papel-toalha, papel-alumínio e filme plástico.",
    suffix: "/metro",
    help: "Informe o preço, a quantidade de rolos e os metros por rolo.",
    tech: "Preço por metro = preço total ÷ (número de rolos × metros por rolo). Ex.: 4 rolos de 30 m a R$ 10 = R$ 10 ÷ 120 m.",
  },
  {
    id: "weight",
    title: "Comparador por peso",
    desc: "Arroz, feijão, açúcar, café, farinha e carnes.",
    suffix: "/kg",
    help: "Escolha kg ou g para cada produto. O cálculo é feito por quilograma.",
    tech: "Gramas são convertidas para quilos (÷ 1000) antes do cálculo. Preço por kg = preço ÷ quantidade em kg.",
  },
  {
    id: "volume",
    title: "Comparador por volume",
    desc: "Leite, sucos, refrigerantes, água e óleo.",
    suffix: "/litro",
    help: "Escolha L ou ml para cada produto. O cálculo é feito por litro.",
    tech: "Mililitros são convertidos para litros (÷ 1000) antes do cálculo. Preço por litro = preço ÷ quantidade em litros.",
  },
  {
    id: "unit",
    title: "Comparador por unidade",
    desc: "Fraldas, ovos, sabonetes, iogurtes e latas.",
    suffix: "/unidade",
    help: "Informe o preço e a quantidade de unidades da embalagem.",
    tech: "Preço por unidade = preço total ÷ número de unidades da embalagem.",
  },
];

let compareMode = null;
const compareData = {};

export const getCompareMode = () => compareMode;
export function exitCompareMode() {
  compareMode = null;
  renderCompareModes();
}

function blankCompareRow(mode) {
  return {
    price: "",
    qty: "",
    meters: "",
    unit: mode === "weight" ? "kg" : mode === "volume" ? "L" : "",
  };
}

const compareRowsOf = (mode) =>
  (compareData[mode] ||= [blankCompareRow(mode), blankCompareRow(mode)]);
const compareLabel = (_row, i) => `Opção ${String.fromCharCode(65 + i)}`;

function computeCompareRow(mode, row) {
  const price = parseDecimal(row.price);
  const qty = parseDecimal(row.qty);
  const meters = parseDecimal(row.meters);
  const fields =
    mode === "length"
      ? [
          ["o preço", price],
          ["a quantidade de rolos", qty],
          ["os metros por rolo", meters],
        ]
      : [
          ["o preço", price],
          ["a quantidade", qty],
        ];
  if (fields.every(([, v]) => v === null)) return { empty: true };
  for (const [label, v] of fields) {
    if (v === null) return { error: `Informe ${label}` };
    if (Number.isNaN(v)) return { error: `Valor inválido em ${label}` };
    if (v < 0) return { error: `${label[0].toUpperCase() + label.slice(1)} não pode ser negativo` };
    if (v === 0) return { error: `${label[0].toUpperCase() + label.slice(1)} deve ser maior que zero` };
  }
  let base, qtyLabel, suffix;
  if (mode === "length") {
    base = qty * meters;
    qtyLabel = `${fmtNum(qty)} × ${fmtNum(meters)} m = ${fmtNum(base)} m`;
    suffix = "/metro";
  } else if (mode === "weight") {
    base = row.unit === "g" ? qty / 1000 : qty;
    qtyLabel = `${fmtNum(qty)} ${row.unit === "g" ? "g" : "kg"}`;
    suffix = "/kg";
  } else if (mode === "volume") {
    base = row.unit === "ml" ? qty / 1000 : qty;
    qtyLabel = `${fmtNum(qty)} ${row.unit === "ml" ? "ml" : "L"}`;
    suffix = "/litro";
  } else if (mode === "unit") {
    base = qty;
    qtyLabel = `${fmtNum(qty)} ${qty === 1 ? "unidade" : "unidades"}`;
    suffix = "/unidade";
  }
  return { price, base, unitPrice: price / base, qtyLabel, suffix };
}

export function renderCompareModes() {
  const box = $("compareModes");
  if (!box) return;
  box.innerHTML = COMPARE_MODES.map(
    (m) => `<article class="item-card" role="button" tabindex="0" data-compare-mode="${m.id}">
      <div class="item-main">
        <span class="item-name">${esc(m.title)}</span>
        <div class="item-meta">${esc(m.desc)}</div>
      </div>
      <span class="item-price">›</span>
    </article>`,
  ).join("");
  box.classList.toggle("hidden", Boolean(compareMode));
  $("compareWorkspace").classList.toggle("hidden", !compareMode);
}

function compareFieldsHtml(mode, row) {
  const num = (key, label, ph) =>
    `<label>${label}<input data-f="${key}" type="text" inputmode="decimal" placeholder="${ph}" value="${esc(row[key])}"></label>`;
  const sel = (key, label, opts) =>
    `<label>${label}<select data-f="${key}">${opts
      .map(([v, t]) => `<option value="${v}" ${row[key] === v ? "selected" : ""}>${t}</option>`)
      .join("")}</select></label>`;
  if (mode === "length")
    return num("price", "Preço (R$)", "0,00") + num("qty", "Quantidade de rolos", "Ex.: 12") + num("meters", "Metros por rolo", "Ex.: 30");
  if (mode === "weight")
    return num("price", "Preço (R$)", "0,00") + num("qty", "Quantidade", "Ex.: 500") + sel("unit", "Unidade", [["kg", "kg"], ["g", "g"]]);
  if (mode === "volume")
    return num("price", "Preço (R$)", "0,00") + num("qty", "Quantidade", "Ex.: 2") + sel("unit", "Unidade", [["L", "L"], ["ml", "ml"]]);
  if (mode === "unit")
    return num("price", "Preço (R$)", "0,00") + num("qty", "Quantidade de unidades", "Ex.: 50");
}

function renderCompareOptions() {
  const box = $("compareOptions");
  if (!box || !compareMode) return;
  const rows = compareRowsOf(compareMode);
  box.innerHTML = rows
    .map(
      (row, idx) => `
      <div class="compare-option" data-cmp-index="${idx}">
        <div class="compare-option-head">
          <strong>${esc(compareLabel(row, idx))}</strong>
          ${rows.length > 2 ? `<button class="text-button" type="button" data-remove-cmp="${idx}">Remover</button>` : ""}
        </div>
        <div class="form-grid">${compareFieldsHtml(compareMode, row)}</div>
      </div>`,
    )
    .join("");
  compare();
}

function openCompareMode(id) {
  const mode = COMPARE_MODES.find((m) => m.id === id);
  if (!mode) return;
  compareMode = id;
  $("compareTitle").textContent = mode.title;
  renderCompareModes();
  renderCompareOptions();
}

function illustration(mode, c) {
  const unit = {
    length: [10, "m"],
    weight: [1, "kg"],
    volume: [1, "L"],
    unit: [10, "unidades"],
  }[mode];
  if (!unit) return "";
  const [qty, label] = unit;
  return `${qty} ${label} ${qty === 1 ? "sairia" : "sairiam"} ${money(c.unitPrice * qty)}`;
}

function optionCard(mode, x, best, badge) {
  return `<div class="compare-option ${best ? "best-option" : ""}" style="margin-bottom:8px">
    <div class="compare-option-head">
      <strong>${esc(x.label)}</strong>
      <strong>${money(x.c.unitPrice)}${esc(x.c.suffix)}</strong>
    </div>
    <div class="compare-diff">Preço total ${money(x.c.price)} · ${esc(x.c.qtyLabel)}</div>
    <div class="compare-diff">Exemplo: ${esc(illustration(mode, x.c))}</div>
    ${badge ? `<div style="margin-top:6px">${badge}</div>` : ""}
  </div>`;
}

function compare() {
  const resultEl = $("compareResult");
  if (!resultEl || !compareMode) return;
  const mode = compareMode;
  const rows = compareRowsOf(mode);
  const computed = rows.map((row, i) => ({ row, i, label: compareLabel(row, i), c: computeCompareRow(mode, row) }));
  const valid = computed.filter((x) => x.c.unitPrice !== undefined);
  const errors = computed.filter((x) => x.c.error);

  if (!valid.length && !errors.length) {
    resultEl.classList.add("hidden");
    resultEl.innerHTML = "";
    return;
  }
  resultEl.classList.remove("hidden");

  const comparable = valid.length >= 2;
  const EPS = 0.0001;
  const same = (x, y) => Math.abs(x - y) <= EPS;

  let html = "";
  if (comparable) {
    const sorted = [...valid].sort((x, y) => x.c.unitPrice - y.c.unitPrice);
    const min = sorted[0].c.unitPrice;
    const tiedBest = sorted.filter((x) => same(x.c.unitPrice, min));
    const next = sorted.find((x) => !same(x.c.unitPrice, min)) || null;
    const allTied = !next;
    const uniqueBest = tiedBest.length === 1 ? tiedBest[0] : null;
    const pctText = next
      ? (((next.c.unitPrice - min) / next.c.unitPrice) * 100).toLocaleString("pt-BR", {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })
      : null;
    const tiedNames = tiedBest.map((x) => x.label);
    const tiedText =
      tiedNames.length === 2
        ? `${tiedNames[0]} e ${tiedNames[1]}`
        : tiedNames.slice(0, -1).join(", ") + " e " + tiedNames.at(-1);

    html += sorted
      .map((x) => {
        const isBest = uniqueBest === x;
        const isTiedBest = !allTied && tiedBest.includes(x) && !uniqueBest;
        const badge = isBest
          ? `<span class="qty-badge">Mais econômico</span>`
          : isTiedBest
            ? `<span class="qty-badge">Empate no menor preço</span>`
            : "";
        return optionCard(mode, x, isBest, badge);
      })
      .join("");

    if (allTied) {
      html += `<p class="muted small"><strong>Preços equivalentes — sem vantagem de economia.</strong></p>`;
    } else if (uniqueBest) {
      html += `<p class="muted small">${esc(uniqueBest.label)} é ${pctText}% mais barato que ${esc(next.label)}.</p>`;
    } else {
      html += `<p class="muted small"><strong>Empate entre ${esc(tiedText)}</strong> no menor preço${
        next ? `, ${pctText}% mais barato que ${esc(next.label)}` : ""
      }.</p>`;
    }
  } else {
    html += valid.map((x) => optionCard(mode, x, false, "")).join("");
    if (valid.length < 2)
      html += `<p class="muted small">Preencha ao menos dois produtos para comparar.</p>`;
  }
  html += errors
    .map((x) => `<p class="muted small"><strong>${esc(x.label)}:</strong> ${esc(x.c.error)}.</p>`)
    .join("");
  resultEl.innerHTML = html;
}

function syncCompareFromDOM(target) {
  const card = target.closest("[data-cmp-index]");
  const f = target.dataset?.f;
  if (!card || !f) return false;
  const row = compareRowsOf(compareMode)[Number(card.dataset.cmpIndex)];
  if (!row) return false;
  row[f] = target.value;
  return true;
}

export function initComparator() {
  $("compareModes")?.addEventListener("click", (e) => {
    const m = e.target.closest("[data-compare-mode]");
    if (m) openCompareMode(m.dataset.compareMode);
  });
  $("compareModes")?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const m = e.target.closest("[data-compare-mode]");
    if (m) {
      e.preventDefault();
      openCompareMode(m.dataset.compareMode);
    }
  });
  $("compareTip")?.addEventListener("click", () => {
    const mode = COMPARE_MODES.find((m) => m.id === compareMode);
    if (!mode) return;
    openModal(
      "Como calcular",
      `<p>${esc(mode.help)}</p>
      <p class="helper">${esc(mode.tech)}</p>
      <div class="modal-actions"><button type="button" class="primary-button" id="tipOk">Entendi</button></div>`,
    );
    $("tipOk").onclick = closeModal;
  });
  $("compareBack")?.addEventListener("click", exitCompareMode);
  ["input", "change"].forEach((evt) =>
    $("compareOptions")?.addEventListener(evt, (e) => {
      if (syncCompareFromDOM(e.target)) compare();
    }),
  );
  $("compareOptions")?.addEventListener("click", (e) => {
    const rm = e.target.closest("[data-remove-cmp]");
    if (!rm || !compareMode) return;
    const rows = compareRowsOf(compareMode);
    if (rows.length <= 2) return;
    rows.splice(Number(rm.dataset.removeCmp), 1);
    renderCompareOptions();
  });
  $("addCompareOption")?.addEventListener("click", () => {
    if (!compareMode) return;
    compareRowsOf(compareMode).push(blankCompareRow(compareMode));
    renderCompareOptions();
  });
  $("clearCompare")?.addEventListener("click", () => {
    if (!compareMode) return;
    compareData[compareMode] = [blankCompareRow(compareMode), blankCompareRow(compareMode)];
    renderCompareOptions();
  });
  renderCompareModes();
}
