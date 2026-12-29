// Ponto de entrada: telas principais, formulários, subpáginas e eventos globais

import {
  $,
  catId,
  debounce,
  esc,
  formatQty,
  isOnline,
  lineSubtotal,
  listItemSubtotal,
  measureOf,
  money,
  normalize,
  parseDecimal,
  parsePrice,
  pkgText,
  plural,
  priceInput,
  toast,
  uid,
} from "./utils.js";
import {
  DB_KEY,
  LEGACY_KEY,
  OPTIONAL_SETTINGS,
  brandOf,
  categoryNames,
  cloud,
  cloudPending,
  data,
  defaultData,
  findDuplicateProduct,
  getActiveList,
  getProduct,
  isCloud,
  lastPaidPrice,
  moveProductToList,
  newListItem,
  normalizeStates,
  productState,
  removeProductFromLists,
  removeProductFromStock,
  save,
  selection,
  setData,
  setProductArchived,
  setSelection,
  stockRecord,
  syncState,
  updateConnectionUI,
} from "./state.js";
import {
  closeModal,
  getOpenedPage,
  isModalOpen,
  openModal,
  refocusListSearch,
  setOpenedPage,
} from "./ui.js";
import { exitCompareMode, getCompareMode, initComparator } from "./comparator.js";
import { confirmClearHistory, historyPageHtml, setHistoryMonth } from "./history.js";
import { exportBackup, importBackup } from "./backup.js";
import {
  acceptInviteCloud,
  cancelInviteCloud,
  checkInvite,
  clearHistoryCloud,
  createHouse,
  declineInviteCloud,
  flushSyncQueue,
  initCloud,
  inviteMemberCloud,
  leaveHouseCloud,
  mergeBackupIntoCloud,
  registerCloudUIHooks,
  removeMemberCloud,
  residenceHtml,
  signIn,
  signOutUser,
  transferAdminCloud,
} from "./cloud.js";
import {
  isNotifyEnabled,
  registerNotificationHandler,
  toggleNotifyPref,
} from "./notifications.js";

let currentFilter = "Todos";

/* ---------------- Renderização principal ---------------- */
function render() {
  renderSelectBars();
  const upperHouse = (data.house.name || "Minha residência").toLocaleUpperCase("pt-BR");
  $("homeName").textContent = upperHouse;
  $("drawerHouseName").textContent = data.house.name || "Minha residência";
  $("drawerHouseSubtitle").textContent =
    `${data.house.members.filter((m) => m.active !== false).length} membro(s) · ${isCloud() ? "Nuvem" : "Local"}`;
  $("profileInitial").textContent = (
    (cloud.account?.name || data.account.name)?.[0] ||
    data.house.name?.[0] ||
    "C"
  ).toLocaleUpperCase("pt-BR");

  const showFilter = Boolean(data.settings.showCategory);
  if (!showFilter || (currentFilter !== "Todos" && !categoryNames().includes(currentFilter)))
    currentFilter = "Todos";
  $("listFilters").classList.toggle("hidden", !showFilter);
  $("listFilters").innerHTML =
    `<button class="filter-chip ${currentFilter === "Todos" ? "active" : ""}" data-filter="Todos">Todos</button>` +
    `<select class="select-pill ${currentFilter !== "Todos" ? "active" : ""}" id="categoryFilter" aria-label="Filtrar por categoria">` +
    `<option value="">Filtrar por categoria</option>` +
    categoryNames()
      .map(
        (c) =>
          `<option value="${esc(c)}" ${currentFilter === c ? "selected" : ""}>${esc(c)}</option>`,
      )
      .join("") +
    `</select>`;

  renderList();
  renderStock();
  updateConnectionUI();
}

function renderList() {
  const activeList = getActiveList();
  const q = normalize($("listSearch").value);
  const seenListProductIds = new Set();
  const items = activeList.items.filter((i) => {
    const p = getProduct(i.productId);
    if (!p || productState(p.id) !== "list" || seenListProductIds.has(p.id)) return false;
    seenListProductIds.add(p.id);
    const matchText =
      !q || normalize(p.name).includes(q) || normalize(p.brand).includes(q);
    return (
      matchText && (currentFilter === "Todos" || p.category === currentFilter)
    );
  });

  const ordered = [...items].sort(
    (a, b) =>
      (a.checked ? 1 : 0) - (b.checked ? 1 : 0) ||
      (a.checked ? (a.checkedAt || 0) - (b.checkedAt || 0) : 0),
  );

  $("shoppingList").innerHTML = ordered.length
    ? ordered
        .map((i) => {
          const p = getProduct(i.productId);
          const meta = [
            formatQty(i.quantity, p.unit),
            brandOf(p) || null,
            pkgText(p) || null,
            data.settings.showNotes ? p.observations || i.note || null : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return `<article class="item-card ${i.checked ? "purchased" : ""} ${selection.view === "lista" && selection.ids.has(i.id) ? "selected" : ""}" data-sel="${esc(i.id)}">
      <input class="item-check" type="checkbox" aria-label="Marcar ${esc(p.name)} como comprado" data-check="${esc(i.id)}" ${i.checked ? "checked" : ""}>
      <div class="item-main" data-detail="${esc(p.id)}">
        <span class="item-name">${esc(p.name)}</span>
        <div class="item-meta">${esc(meta || p.category || "Sem categoria")}</div>
      </div>
      ${i.price !== null && i.price !== undefined ? `<span class="item-price">${money(listItemSubtotal(i))}</span>` : ""}
      <button class="more-button" data-edit-list="${esc(i.id)}" aria-label="Editar ${esc(p.name)}">⋯</button>
    </article>`;
        })
        .join("")
    : activeList.items.length
      ? '<p class="helper" style="text-align:center;padding:24px 0">Nenhum item encontrado para a busca ou filtro atual.</p>'
      : "";

  $("listEmpty").classList.toggle("hidden", activeList.items.length > 0);
  const total = activeList.items
    .filter((i) => i.checked && i.price !== null)
    .reduce((s, i) => s + listItemSubtotal(i), 0);
  $("listTotal").textContent = money(total);
  const cap = data.settings.showCap ? Number(data.settings.capValue) || 0 : 0;
  const capOn = cap > 0;
  $("purchaseBar").classList.toggle("with-cap", capOn);
  $("totalBox").classList.toggle("hidden", capOn);
  $("capRow").classList.toggle("hidden", !capOn);
  if (capOn) {
    $("capValue").textContent = money(cap);
    $("capTotal").textContent = money(total);
  }
  $("finalizeButton").classList.toggle(
    "over",
    capOn && Math.round(total * 100) >= Math.round(cap * 100),
  );
  $("purchaseBar").classList.toggle(
    "hidden",
    activeList.items.length === 0 || selection.view === "lista",
  );
}

function renderStock() {
  const q = normalize($("stockSearch").value);
  const seenStockIds = new Set();
  const rows = data.stock
    .map((s) => ({ s, p: getProduct(s.productId) }))
    .filter((x) => {
      if (!x.p || productState(x.p.id) !== "stock" || seenStockIds.has(x.p.id)) return false;
      seenStockIds.add(x.p.id);
      return true;
    })
    .filter(
      (x) =>
        !q ||
        normalize(x.p.name).includes(q) ||
        normalize(x.p.brand).includes(q),
    )
    .sort((a, b) => a.p.name.localeCompare(b.p.name, "pt-BR"));

  $("stockList").innerHTML = rows
    .map(
      ({ p }) =>
        `<article class="item-card ${selection.view === "estoque" && selection.ids.has(p.id) ? "selected" : ""}" data-sel="${esc(p.id)}">
      <div class="item-main" data-detail="${esc(p.id)}">
        <span class="item-name">${esc(p.name)}</span>
        <div class="item-meta">${esc([data.settings.showCategory ? p.category || "Sem categoria" : null, brandOf(p), pkgText(p)].filter(Boolean).join(" · "))}</div>
      </div>
      <button class="secondary-button small-btn" data-add-stock="${esc(p.id)}">＋ Lista</button>
      <button class="more-button" data-stock-edit="${esc(p.id)}" aria-label="Editar ${esc(p.name)}">⋯</button>
    </article>`,
    )
    .join("");
  $("stockEmpty").classList.toggle("hidden", rows.length > 0);

  const seenArchivedIds = new Set();
  const archived = data.products
    .filter((p) => {
      if (!p || !p.archived || productState(p.id) !== "archived" || seenArchivedIds.has(p.id)) return false;
      seenArchivedIds.add(p.id);
      return !q || normalize(p.name).includes(q) || normalize(p.brand).includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  const box = $("archivedStock");
  if (box)
    box.innerHTML = `<h2 style="margin:26px 0 4px">Produtos arquivados</h2>
      <p class="helper" style="margin-bottom:10px">Produtos fora de temporada. Não aparecem nas pesquisas, mas mantêm todo o histórico.</p>
      <div class="item-list">${
        archived.length
          ? archived
              .map(
                (p) => `<article class="item-card">
        <div class="item-main">
          <span class="item-name" data-detail="${esc(p.id)}" role="button" tabindex="0">${esc(p.name)}</span>
          <div class="item-meta">${esc([p.category || "Sem categoria", brandOf(p), pkgText(p)].filter(Boolean).join(" · "))}</div>
        </div>
        <button class="secondary-button small-btn" data-restore-archived="${esc(p.id)}">Adicionar à lista</button>
      </article>`,
              )
              .join("")
          : '<p class="helper">Nenhum produto arquivado.</p>'
      }</div>`;
}

/* ---------------- Seleção em lote ---------------- */
function startSelect(view) {
  setSelection({ view, ids: new Set() });
  render();
}
function stopSelect() {
  setSelection({ view: null, ids: new Set() });
  render();
}
function toggleSelected(id) {
  if (selection.ids.has(id)) selection.ids.delete(id);
  else selection.ids.add(id);
  render();
}
function renderSelectBars() {
  const lista = selection.view === "lista";
  const estoque = selection.view === "estoque";
  $("selectBarLista").classList.toggle("hidden", !lista);
  $("selectBarEstoque").classList.toggle("hidden", !estoque);
  $("selectBarLista").querySelector(".sel-count").textContent = selection.ids.size;
  $("selectBarEstoque").querySelector(".sel-count").textContent = selection.ids.size;
}
function deleteSelected() {
  const ids = [...selection.ids];
  if (selection.view === "lista") {
    const list = getActiveList();
    list.items = list.items.filter((i) => !ids.includes(i.id));
    list.updatedAt = Date.now();
  } else {
    for (const pid of ids) {
      const idx = data.stock.findIndex((s) => s.productId === pid);
      if (idx >= 0) data.stock.splice(idx, 1);
    }
  }
  save();
  const n = ids.length;
  stopSelect();
  toast(plural(n, "item excluído", "itens excluídos"));
}
function runSelectAction(action) {
  if (action === "cancel") return stopSelect();
  const ids = [...selection.ids];
  if (!ids.length) return toast("Selecione pelo menos um item");
  if (action === "archive") {
    const pids =
      selection.view === "lista"
        ? ids.map((id) => getActiveList().items.find((i) => i.id === id)?.productId).filter(Boolean)
        : ids;
    pids.forEach((pid) => setProductArchived(pid, true, false));
    if (selection.view === "lista") {
      const list = getActiveList();
      list.items = list.items.filter((i) => !ids.includes(i.id));
      list.updatedAt = Date.now();
    }
    save();
    stopSelect();
    toast(plural(pids.length, "produto arquivado", "produtos arquivados"));
    return;
  }
  if (action === "delete") {
    openModal(
      "Confirmar exclusão",
      `<p>Excluir ${plural(ids.length, "item selecionado", "itens selecionados")}?</p>
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelBatch">Cancelar</button>
        <button type="button" class="danger-button" id="confirmBatch">Excluir</button>
      </div>`,
    );
    $("cancelBatch").onclick = closeModal;
    $("confirmBatch").onclick = () => {
      closeModal();
      deleteSelected();
    };
  }
}

/* ---------------- Navegação ---------------- */
function showView(name) {
  if (selection.view && selection.view !== name)
    setSelection({ view: null, ids: new Set() });
  document
    .querySelectorAll(".view")
    .forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  document
    .querySelectorAll(".nav-item")
    .forEach((b) => b.classList.toggle("selected", b.dataset.view === name));
  if (name === "lista") renderList();
  if (name === "estoque") renderStock();
  renderSelectBars();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------------- Produtos, lista e compra ---------------- */
function restoreArchivedToList(id) {
  if (!getProduct(id)) return;
  moveProductToList(id);
  render();
  toast("Produto reativado e adicionado à lista");
}

function productForm(
  product = null,
  listItem = null,
  addToActiveList = true,
  prefillName = "",
  source = "list",
) {
  const p = product || {};
  const list = getActiveList();
  const isStock = source === "stock" && Boolean(product);
  const item = isStock
    ? null
    : listItem ||
      (product ? list.items.find((i) => i.productId === product.id) || null : null);
  const stockQty = isStock ? Number(stockRecord(product.id)?.quantity || 0) : 0;
  const listCtx = isStock || Boolean(item) || (!product && addToActiveList);
  const cats = categoryNames();
  const initialCat = p.category || cats[0];
  const categoryOptions = cats
    .map((c) => `<option ${initialCat === c ? "selected" : ""}>${esc(c)}</option>`)
    .join("");
  const subOptions = (
    data.categories.find((c) => c.name === initialCat)?.subs || []
  )
    .map((s) => `<option ${p.subcategory === s ? "selected" : ""}>${esc(s)}</option>`)
    .join("");
  const last = product ? lastPaidPrice(product.id) : null;
  const pricePlaceholder = last !== null ? `Último: ${money(last)}` : "0,00";

  const detailFields = [
    data.settings.showBrand
      ? `<label class="field">Marca<input name="brand" value="${esc(p.brand || "")}" placeholder="Ex.: Marca"></label>`
      : "",
    data.settings.showNotes
      ? `<label class="field">Observações<textarea name="observations" rows="2" placeholder="Preferências ou características">${esc(p.observations || item?.note || "")}</textarea></label>`
      : "",
  ].filter(Boolean);
  const detailsFilled =
    (data.settings.showBrand && Boolean(p.brand)) ||
    (data.settings.showNotes && Boolean(p.observations || item?.note));
  const openDetails = Boolean(product) && detailsFilled;

  openModal(
    item ? "Editar item" : product ? "Editar produto" : "Adicionar produto",
    `
    <form id="productForm">
      <label class="field">Nome *<input name="name" id="prodNameInput" required maxlength="80" autocomplete="off" value="${esc(p.name || prefillName)}" placeholder="Ex.: Arroz, Leite integral"></label>
      <div id="prodSuggestions" class="suggestions-box hidden"></div>
      <div class="form-grid">
        <label class="field">Quantidade *<input name="quantity" type="number" min="${isStock ? "0" : "0.01"}" step="any" value="${item ? item.quantity : isStock ? stockQty : 1}" ${listCtx ? "required" : ""}></label>
        <label class="field">Preço (R$)<input name="price" inputmode="decimal" value="${esc(priceInput(item ? item.price : p.referencePrice))}" placeholder="${esc(pricePlaceholder)}"></label>
      </div>
      <p class="helper" id="prodSubtotal"></p>
      <div class="form-grid">
        <label class="field">Tamanho<input name="packageSize" inputmode="decimal" value="${esc(priceInput(p.packageSize))}" placeholder="Ex.: 600"></label>
        <label class="field">Unidade<select name="packageUnit">
          ${["", "g", "kg", "ml", "L", "un"].map((u) => `<option value="${u}" ${(p.packageUnit || "") === u ? "selected" : ""}>${u || "—"}</option>`).join("")}
        </select></label>
      </div>
      ${data.settings.showCategory ? `<div class="form-grid">
        <label class="field">Categoria<select name="category" id="prodCatSelect">${categoryOptions}</select></label>
        <label class="field">Subcategoria<select name="subcategory" id="prodSubSelect"><option value="">Sem subcategoria</option>${subOptions}</select></label>
      </div>` : ""}
      ${
        detailFields.length
          ? `<button type="button" class="text-button" id="moreDetailsBtn">${openDetails ? "− Menos detalhes" : "+ Mais detalhes"}</button>
      <div id="moreDetails" class="${openDetails ? "" : "hidden"}">${detailFields.join("")}</div>`
          : ""
      }
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelForm">Cancelar</button>
        <button class="primary-button" type="submit">Salvar</button>
      </div>
      ${product ? `<button type="button" class="secondary-button full-button" id="archiveProduct">${p.archived ? "Desarquivar produto" : "Arquivar produto"}</button>` : ""}
      ${
        isStock
          ? `<button type="button" class="danger-button full-button" id="removeStockItem">Remover do estoque</button>`
          : item
            ? `<button type="button" class="danger-button full-button" id="removeListItem">Remover da lista</button>`
            : ""
      }
    </form>`,
  );

  $("cancelForm").onclick = closeModal;
  $("moreDetailsBtn")?.addEventListener("click", (e) => {
    const box = $("moreDetails");
    const open = box.classList.toggle("hidden") === false;
    e.currentTarget.textContent = open ? "− Menos detalhes" : "+ Mais detalhes";
  });
  if (!product) {
    const first = prefillName ? $("productForm").querySelector('[name="quantity"]') : $("prodNameInput");
    first?.focus();
  }
  $("archiveProduct")?.addEventListener("click", () => {
    const target = setProductArchived(p.id, !getProduct(p.id)?.archived);
    if (!target) return;
    closeModal();
    render();
    toast(target.archived ? "Produto arquivado" : "Produto desarquivado");
  });
  $("removeStockItem")?.addEventListener("click", () => {
    if (!confirm("Remover este produto do estoque? O cadastro e o histórico continuam.")) return;
    const idx = data.stock.findIndex((x) => x.productId === product.id);
    if (idx >= 0) data.stock.splice(idx, 1);
    save();
    closeModal();
    render();
  });
  $("removeListItem")?.addEventListener("click", () => {
    if (!confirm("Remover este produto da lista?")) return;
    list.items = list.items.filter((i) => i.id !== item.id);
    list.updatedAt = Date.now();
    save();
    closeModal();
    render();
  });
  if ($("prodCatSelect")) $("prodCatSelect").onchange = (e) => {
    const subs = data.categories.find((c) => c.name === e.target.value)?.subs || [];
    if ($("prodSubSelect")) $("prodSubSelect").innerHTML =
      `<option value="">Sem subcategoria</option>` +
      subs.map((s) => `<option>${esc(s)}</option>`).join("");
  };

  if (!product) {
    $("prodNameInput").oninput = (e) => {
      const q = normalize(e.target.value);
      const box = $("prodSuggestions");
      if (!q || q.length < 2) {
        box.classList.add("hidden");
        return;
      }
      const matches = data.products
        .filter(
          (x) =>
            !x.archived &&
            (normalize(x.name).includes(q) || normalize(x.brand).includes(q)),
        )
        .slice(0, 6);
      if (!matches.length) {
        box.classList.add("hidden");
        return;
      }
      box.classList.remove("hidden");
      box.innerHTML = matches
        .map(
          (m) =>
            `<button type="button" class="suggestion-item" data-pick-product="${esc(m.id)}">
          <span><strong>${esc(m.name)}</strong>${m.brand ? " · " + esc(m.brand) : ""}</span>
          <small>${esc(pkgText(m) || m.unit)}</small>
        </button>`,
        )
        .join("");
      box.querySelectorAll("[data-pick-product]").forEach((btn) => {
        btn.onclick = () => addExistingForm(btn.dataset.pickProduct);
      });
    };
  }

  const pForm = $("productForm");
  const refreshSubtotal = () => {
    const q = parseDecimal(pForm.elements.quantity?.value);
    const pr = parsePrice(pForm.elements.price?.value);
    $("prodSubtotal").textContent = q && pr !== null ? `Subtotal: ${money(lineSubtotal(q, pr))}` : "";
  };
  pForm.addEventListener("input", refreshSubtotal);
  refreshSubtotal();

  pForm.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const priceVisible = fd.has("price");
    const priceRaw = String(fd.get("price") || "").trim();
    const price = priceVisible ? parsePrice(priceRaw) : null;
    if (priceVisible && priceRaw && price === null) {
      toast("Informe um preço válido");
      return;
    }
    const qty = Math.max(0.01, Number(fd.get("quantity") || 1));
    const stockNew = Math.max(0, Number(fd.get("quantity") || 0));
    const pkgRaw = String(fd.get("packageSize") || "").trim();
    const pkgUnit = String(fd.get("packageUnit") || "");
    let pkgSize = null;
    let pkgUnitSaved = null;
    if (pkgRaw || pkgUnit) {
      const n = parseDecimal(pkgRaw);
      if (!(n > 0) || !pkgUnit) {
        toast("Informe o tamanho e a unidade da embalagem, ou deixe os dois em branco");
        return;
      }
      pkgSize = n;
      pkgUnitSaved = pkgUnit;
    }
    const candidate = {
      name: fd.get("name").trim(),
      unit: pkgUnitSaved ? "unidade" : p.unit || "unidade",
      packageSize: pkgSize,
      packageUnit: pkgUnitSaved,
      category: fd.has("category") ? fd.get("category") : p.category || categoryNames()[0],
      subcategory: fd.has("subcategory") ? fd.get("subcategory") : p.subcategory || "",
      brand: fd.has("brand") ? fd.get("brand").trim() : p.brand || "",
      observations: fd.has("observations") ? fd.get("observations").trim() : p.observations || "",
      referencePrice: item
        ? (p.referencePrice ?? null)
        : priceVisible
          ? price
          : (p.referencePrice ?? null),
    };
    if (!candidate.name) {
      toast("Informe o nome do produto");
      $("prodNameInput").focus();
      return;
    }
    const dup = findDuplicateProduct(candidate, p.id || null);
    if (dup) {
      if (dup.archived && !product) {
        if (!confirm(`"${dup.name}" está arquivado. Desarquivar e usar este produto?`)) return;
        if (addToActiveList) {
          moveProductToList(dup.id, { quantity: qty, price });
        } else {
          setProductArchived(dup.id, false);
        }
        closeModal();
        render();
        toast("Produto desarquivado");
        return;
      }
      toast(dup.archived ? "Produto já cadastrado e arquivado" : "Produto já cadastrado no catálogo");
      return;
    }
    const id = p.id || uid();
    const existing = getProduct(id);
    const now = Date.now();
    if (isStock) {
      const sr = stockRecord(id);
      const oldQty = Number(sr?.quantity || 0);
      if (stockNew > 0) {
        if (sr) {
          sr.quantity = stockNew;
          sr.available = true;
          sr.updatedAt = now;
        } else {
          data.stock.push({ productId: id, quantity: stockNew, available: true, updatedAt: now });
        }
        // Transição atômica para Estoque: garante fora de Lista e Arquivado
        removeProductFromLists(data, id, () => now);
        candidate.archived = false;
        candidate.archivedAt = null;
        if (stockNew !== oldQty)
          data.stockMovements.push({
            id: uid(),
            productId: id,
            type: "ajuste",
            delta: stockNew - oldQty,
            resultingQuantity: stockNew,
            note: "Ajuste manual",
            createdBy: data.account.id,
            date: now,
          });
      } else {
        removeProductFromStock(data, id, "ajuste", "Ajuste manual", uid, () => now);
      }
    }
    if (existing) Object.assign(existing, candidate, { updatedAt: now });
    else
      data.products.push({
        id,
        ...candidate,
        createdBy: data.account.id,
        createdAt: now,
      });

    if (item) {
      item.quantity = qty;
      if (priceVisible) item.price = price;
      item.updatedAt = now;
      list.updatedAt = now;
    } else if (!product && addToActiveList) {
      moveProductToList(id, { quantity: qty, price, persist: false });
    }
    save();
    if (!product && addToActiveList) $("listSearch").value = "";
    closeModal();
    render();
    if (!product && addToActiveList) refocusListSearch();
    toast(
      existing
        ? "Produto atualizado"
        : addToActiveList
          ? "Produto adicionado à lista"
          : "Produto cadastrado",
    );
  };
}

function addExistingForm(productId) {
  const p = getProduct(productId);
  if (!p) return;
  const list = getActiveList();
  if (list.items.some((i) => i.productId === productId)) {
    toast("Esse produto já está nesta lista");
    return;
  }
  const last = lastPaidPrice(productId);
  openModal(
    "Adicionar à lista",
    `
    <div class="settings-row">
      <div><strong>${esc(p.name)}</strong><p>${esc([p.category || "Sem categoria", brandOf(p), pkgText(p)].filter(Boolean).join(" · "))}</p></div>
    </div>
    <form id="addExistingForm">
      <div class="form-grid">
        <label class="field">Quantidade<input name="quantity" type="number" min="0.01" step="any" value="1" required></label>
        <label class="field">Preço (R$)<input name="price" inputmode="decimal" placeholder="${esc(last !== null ? "Último: " + money(last) : "0,00")}"></label>
      </div>
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelAddExisting">Cancelar</button>
        <button class="primary-button" type="submit">Adicionar</button>
      </div>
    </form>`,
  );
  $("cancelAddExisting").onclick = closeModal;
  $("addExistingForm").querySelector('[name="quantity"]').focus();
  $("addExistingForm").onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const priceRaw = String(fd.get("price") || "").trim();
    const price = fd.has("price") ? parsePrice(priceRaw) : null;
    if (fd.has("price") && priceRaw && price === null) {
      toast("Informe um preço válido");
      return;
    }
    moveProductToList(productId, {
      quantity: Math.max(0.01, Number(fd.get("quantity") || 1)),
      price,
    });
    $("listSearch").value = "";
    closeModal();
    render();
    refocusListSearch();
    toast("Adicionado à lista");
  };
}

function addProductToList(productId) {
  if (!moveProductToList(productId)) {
    toast("Esse produto já está nesta lista");
    return;
  }
  render();
  toast("Adicionado à lista");
}

function openAddProduct() {
  const raw = $("listSearch").value.trim();
  const q = normalize(raw);
  if (!q) {
    productForm(null, null, true, "");
    return;
  }
  const matches = data.products
    .filter(
      (p) =>
        !p.archived &&
        (normalize(p.name).includes(q) || normalize(p.brand).includes(q)),
    )
    .sort(
      (a, b) =>
        (normalize(b.name).startsWith(q) ? 1 : 0) -
          (normalize(a.name).startsWith(q) ? 1 : 0) ||
        a.name.localeCompare(b.name, "pt-BR"),
    );
  if (!matches.length) {
    productForm(null, null, true, raw);
    return;
  }
  if (matches.length === 1 && normalize(matches[0].name) === q) {
    addExistingForm(matches[0].id);
    return;
  }
  const inList = new Set(getActiveList().items.map((i) => i.productId));
  openModal(
    "Escolha o produto",
    `<div class="item-list" id="chooseList">${matches
      .slice(0, 20)
      .map(
        (p) => `<article class="item-card">
        <div class="item-main">
          <span class="item-name" data-detail="${esc(p.id)}" role="button" tabindex="0">${esc(p.name)}</span>
          <div class="item-meta">${esc([p.category || "Sem categoria", brandOf(p), pkgText(p)].filter(Boolean).join(" · "))}</div>
        </div>
        ${
          inList.has(p.id)
            ? `<span class="tag">Na lista</span>`
            : `<button class="secondary-button small-btn" data-pick-add="${esc(p.id)}">＋ Lista</button>`
        }
      </article>`,
      )
      .join("")}
      <article class="item-card">
        <div class="item-main">
          <span class="item-name">${esc(raw)}</span>
          <div class="item-meta">Cadastrar como novo produto</div>
        </div>
        <button class="primary-button small-btn" data-new-product>Adicionar</button>
      </article></div>`,
  );
  $("chooseList").onclick = (e) => {
    const pick = e.target.closest("[data-pick-add]");
    if (pick) {
      addExistingForm(pick.dataset.pickAdd);
      return;
    }
    if (e.target.closest("[data-new-product]")) productForm(null, null, true, raw);
  };
}

function editListItem(id) {
  const list = getActiveList();
  const item = list.items.find((i) => i.id === id);
  if (!item) return;
  const p = getProduct(item.productId);
  if (!p) return;
  productForm(p, item, false);
}

function finalizePurchase() {
  if (!isOnline()) {
    openModal(
      "Você está offline",
      `<p>Conecte-se à internet para finalizar e sincronizar com a casa — sua lista continua salva aqui.</p>
      <div class="modal-actions"><button type="button" class="primary-button" id="offlineOk">Entendi</button></div>`,
    );
    $("offlineOk").onclick = closeModal;
    return;
  }
  const list = getActiveList();
  const bought = list.items.filter((i) => i.checked);
  if (!bought.length) {
    toast("Marque os produtos comprados primeiro");
    return;
  }
  const total = bought.reduce((s, i) => s + listItemSubtotal(i), 0);

  openModal(
    "Finalizar compra",
    `
    <p>Você vai registrar <strong>${bought.length} ${bought.length === 1 ? "produto" : "produtos"}</strong> no estoque e no histórico de preços.</p>
    <div class="result-panel"><span class="small">Total dos marcados</span><h2>${money(total)}</h2></div>
    <form id="finalizeForm" style="margin-top:12px">
      <label class="field">Estabelecimento (opcional)<input name="store" maxlength="60" placeholder="Ex.: Supermercado Centro"></label>
      ${bought.filter((i) => i.price === null || i.price === undefined).length ? `<p class="helper">Itens sem preço unitário não entram no histórico de preços.</p>` : ""}
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelFinalize">Voltar</button>
        <button class="primary-button" type="submit">Confirmar compra</button>
      </div>
    </form>`,
  );
  $("cancelFinalize").onclick = closeModal;
  $("finalizeForm").onsubmit = (e) => {
    e.preventDefault();
    const store = e.target.elements.store ? e.target.elements.store.value.trim() : "";
    const now = Date.now();
    data.purchases.push({
      id: uid(),
      date: now,
      store,
      noPrice: bought.filter((i) => i.price === null || i.price === undefined).length,
      recordedBy: data.account.id,
      recordedByName: cloud.account?.name || data.account.name || "Um membro",
    });
    bought.forEach((i) => {
      const p = getProduct(i.productId);
      if (!p) return;
      if (i.price !== null && i.price !== undefined) {
        data.history.push({
          id: uid(),
          productId: p.id,
          productName: p.name,
          brand: p.brand || "",
          unit: p.unit || "unidade",
          packageSize: p.packageSize ?? null,
          packageUnit: p.packageUnit ?? null,
          store,
          date: now,
          packCount: Number(i.quantity),
          packPrice: Number(i.price),
          quantity: Number(i.quantity),
          unitPrice: Number(i.price),
          ...measureOf(p, Number(i.price)),
          recordedBy: data.account.id,
        });
      }
      let sr = stockRecord(p.id);
      const qtyAdded = Number(i.quantity || 1);
      if (p.archived) {
        p.archived = false;
        p.archivedAt = null;
        p.updatedAt = now;
      }
      if (!sr) {
        sr = { productId: p.id, quantity: qtyAdded, available: true, updatedAt: now };
        data.stock.push(sr);
      } else {
        sr.quantity = Number(sr.quantity || 0) + qtyAdded;
        sr.available = sr.quantity > 0;
        sr.updatedAt = now;
      }
      data.stockMovements.push({
        id: uid(),
        productId: p.id,
        type: "compra",
        delta: qtyAdded,
        resultingQuantity: sr.quantity,
        note: store ? `Compra em ${store}` : "Compra finalizada",
        createdBy: data.account.id,
        date: now,
      });
    });
    list.items = list.items.filter((i) => !i.checked);
    list.updatedAt = now;
    save();
    closeModal();
    render();
    toast("Compra finalizada! Estoque e histórico atualizados");
  };
}

function productDetail(id) {
  const p = getProduct(id);
  if (!p) return;
  const h = data.history
    .filter((x) => x.productId === id)
    .sort((a, b) => b.date - a.date);
  const prices = h.map((x) => Number(x.unitPrice));
  const last = h[0]?.unitPrice;
  const low = prices.length ? Math.min(...prices) : null;
  const avg = prices.length
    ? prices.reduce((a, b) => a + b, 0) / prices.length
    : null;
  const list = getActiveList();
  const inList = list.items.some((i) => i.productId === id);
  const sr = stockRecord(id);

  openModal(
    p.name,
    `
    ${data.settings.showCategory ? `<div class="tag">${esc(p.category || "Sem categoria")}${p.subcategory ? " · " + esc(p.subcategory) : ""}</div>` : ""}
    <p class="muted" style="margin:12px 0">${esc([brandOf(p), pkgText(p), data.settings.showNotes ? p.observations : null].filter(Boolean).join(" · ") || (data.settings.showNotes ? "Sem observações" : ""))}</p>
    <div class="detail-stat-grid">
      <div class="stat"><span>Último</span><strong>${last === undefined ? "—" : money(last)}</strong></div>
      <div class="stat"><span>Menor</span><strong>${low === null ? "—" : money(low)}</strong></div>
      <div class="stat"><span>Média</span><strong>${avg === null ? "—" : money(avg)}</strong></div>
    </div>
    <p class="small muted">Estoque atual: <strong>${sr ? esc(formatQty(sr.quantity, p.unit)) : "0 " + esc(p.unit)}</strong></p>
    <h3>Histórico de preços</h3>
    ${
      h.length
        ? h
            .slice(0, 8)
            .map(
              (x) =>
                `<div class="history-row"><span>${new Date(x.date).toLocaleDateString("pt-BR")} · ${esc(formatQty(x.quantity, x.unit || p.unit))}${x.store ? " · " + esc(x.store) : ""}</span><strong>${money(x.unitPrice)}</strong></div>`,
            )
            .join("")
        : '<p class="helper">Ainda não há compras registradas.</p>'
    }
    <div class="modal-actions">
      <button class="secondary-button" id="editDetail">Editar produto</button>
      <button class="primary-button" id="detailAdd">${inList ? "Na lista atual" : "＋ Lista"}</button>
    </div>`,
  );
  $("editDetail").onclick = () =>
    productForm(p, null, false, "", !inList && stockRecord(p.id) ? "stock" : "list");
  $("detailAdd").onclick = () => {
    if (!inList) addProductToList(id);
    closeModal();
  };
}

/* ---------------- Subpáginas do menu ---------------- */
function refreshOpenPage() {
  const page = getOpenedPage();
  if (["residencia", "configuracoes", "backup"].includes(page) && isModalOpen())
    openPage(page);
}

function openPage(page) {
  $("drawerBackdrop").classList.add("hidden");
  const isAdmin = data.house.ownerId === data.account.id;
  const membersHtml = data.house.members
    .filter((m) => m.active !== false)
    .map(
      (m) => `
    <div class="member-card">
      <div class="member-avatar">${esc((m.name?.[0] || "M").toUpperCase())}</div>
      <div class="member-info">
        <strong>${esc(m.name)}${m.role === "admin" ? '<span class="badge-admin">Admin</span>' : ""}</strong>
        <small>${esc(m.email || (m.role === "admin" ? "Administrador da residência" : "Membro"))}</small>
      </div>
      ${
        isAdmin && m.id !== data.account.id
          ? `
        <button class="text-button" data-make-admin="${esc(m.id)}" title="Transferir administração">Admin</button>
        <button class="danger-button small-btn" data-remove-member="${esc(m.id)}">Remover</button>`
          : ""
      }
    </div>`,
    )
    .join("");

  const invitesHtml = data.house.invites.length
    ? data.house.invites
        .map(
          (inv) => `
    <div class="history-row">
      <span>${esc(inv.email)} <span class="sync-pill">Pendente</span></span>
      <button class="text-button" data-cancel-invite="${esc(inv.id)}">Cancelar</button>
    </div>`,
        )
        .join("")
    : '<p class="helper">Nenhum convite pendente.</p>';

  const pendingSync = cloudPending();

  const pages = {
    historico: `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">COMPRAS FINALIZADAS</p>
      <h1>Histórico de preços</h1>
      <p class="muted small">Registros salvos automaticamente ao finalizar compras.</p>
      <div class="divider"></div>
      ${historyPageHtml()}`,

    residencia: residenceHtml(membersHtml, invitesHtml),

    categorias: `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">ORGANIZAÇÃO</p>
      <h1>Categorias</h1>
      <p class="muted small">Personalize as categorias da sua residência.</p>
      <div>${data.categories
        .map(
          (c, i) => `
        <div class="settings-row">
          <div><strong>${esc(c.name)}</strong><p>${c.subs.length ? esc(c.subs.join(" · ")) : "Sem subcategorias"}</p></div>
          <button class="text-button" data-edit-category="${i}">Editar</button>
        </div>`,
        )
        .join("")}
      </div>
      <button class="secondary-button full-button" id="addCategory">＋ Nova categoria</button>`,

    backup: `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">SEGURANÇA E SINCRONIZAÇÃO</p>
      <h1>Backup e sincronização</h1>
      <div class="panel" style="margin-top:14px">
        <div class="settings-row">
          <div>
            <strong>Status de sincronização</strong>
            <p>${esc(syncState().text)}${isCloud() ? ` · ${pendingSync} pendente(s)` : ""}</p>
          </div>
          <button class="secondary-button small-btn" id="syncNowBtn">Sincronizar</button>
        </div>
      </div>
      <div class="panel" style="margin-top:12px">
        <h2>Backup manual (JSON)</h2>
        <p class="helper">Exporta listas, catálogo, estoque, movimentações, histórico, categorias, residência e configurações.</p>
        <button class="primary-button full-button" id="exportBackup">Baixar backup (.json)</button>
        <div class="divider"></div>
        <h2>Restaurar backup</h2>
        <p class="helper">${isCloud() ? "Mescla o backup com os dados da residência (somente administrador). Nada é apagado." : "Substitui os dados atuais deste dispositivo após validação."}</p>
        <label class="secondary-button full-button" style="display:flex;align-items:center;justify-content:center">
          Selecionar arquivo JSON<input id="importBackup" type="file" accept="application/json" hidden>
        </label>
      </div>`,

    "como-usar": `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">AJUDA</p>
      <h1>Como usar</h1>
      <div class="divider"></div>
      <div class="settings-row"><div><strong>1. Monte a lista em casa</strong><p>Adicione o que precisa comprar direto na Lista ou, se o item já estiver no Estoque, toque em <strong>+ lista</strong> para puxar sem precisar digitar tudo de novo.</p></div></div>
      <div class="settings-row"><div><strong>2. Defina um teto de gasto (se quiser)</strong><p>Em Configurações, você pode ativar um limite para acompanhar o total das compras. Ele serve só como alerta visual e nunca bloqueia a compra.</p><p class="helper">Itens sem peso fechado, como hortifrúti, podem gerar pequenas diferenças no valor final.</p></div></div>
      <div class="settings-row"><div><strong>3. Use no mercado, mesmo sem internet</strong><p>Vá marcando o que já colocou no carrinho e ajuste quantidades ou preços conforme for pegando. Tudo fica salvo no aparelho mesmo offline.</p></div></div>
      <div class="settings-row"><div><strong>4. Finalize com internet</strong><p>Ao terminar, conecte-se à internet para finalizar a compra, informar o estabelecimento e atualizar o Estoque (e manter tudo em dia com quem divide a casa).</p></div></div>
      <div class="settings-row"><div><strong>5. Consulte e controle pelo Estoque</strong><p>No Estoque, você vê o que tem em casa, edita pelos três pontos ou toca no card do produto para ver o histórico de preços. Quando acabar, é só mandar de volta para a lista.</p></div></div>
      <div class="divider"></div>
      <div class="panel"><strong>Sobre o índice da casa</strong><p class="helper">Use a nota fiscal para atualizar a quantidade real dos itens pesados na balança (ex.: de 2 kg para 1,652 kg). Como o índice é calculado pelo valor gasto em cada produto, quantidades estimadas distorcem o cálculo. Se preferir, basta retirar o preço desses itens, já que produtos sem preço não entram no índice.</p></div>
      <p class="helper" style="margin-top:12px">Dica: em Configurações você escolhe se quer mostrar categoria (com subcategoria), marca e observações nos itens.</p>`,

    configuracoes: `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">PREFERÊNCIAS</p>
      <h1>Configurações</h1>
      <div class="panel" style="margin-top:14px">
        ${OPTIONAL_SETTINGS.map(
          ([key, title, desc, id]) => `<div class="settings-row">
          <div><strong>${title}</strong><p>${desc}</p></div>
          <input type="checkbox" id="${id}" ${data.settings[key] ? "checked" : ""}>
        </div>${
          key === "showCap" && data.settings.showCap
            ? `<div class="settings-row">
          <div><strong>Valor do teto</strong><p>Toque para definir ou alterar.</p></div>
          <button class="text-button" id="capEditBtn">${data.settings.capValue ? money(data.settings.capValue) + " ✎" : "Definir valor"}</button>
        </div>`
            : ""
        }`,
        ).join("")}
        <div class="settings-row">
          <div><strong>Notificação</strong><p>Avisar quando outro membro finalizar uma compra.</p></div>
          <input type="checkbox" id="settingNotify" ${isNotifyEnabled() ? "checked" : ""}>
        </div>
      </div>
      <div class="divider"></div>
      <p class="helper">Compraê v1.0.0 · Idioma: Português (BR) · Moeda: R$</p>
      <button class="text-button" style="margin-top:10px" id="clearHistoryBtn">Apagar histórico de compras</button>
      <button class="danger-button" style="margin-top:10px" id="resetData">Apagar dados locais</button>`,
  };

  openModal("", pages[page] || "");
  setOpenedPage(page);
  bindPageHandlers();
  if (page === "residencia" && cloud.user && !isCloud()) checkInvite(cloud.user);

  $("modalBody")
    .querySelector("[data-back]")
    ?.addEventListener("click", () => {
      closeModal();
      $("drawerBackdrop").classList.remove("hidden");
    });

  $("houseForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = String(new FormData(e.target).get("name") || "").trim();
    if (!name) return toast("Informe o nome da residência");
    data.house.name = name;
    save();
    closeModal();
    render();
    toast("Residência atualizada");
  });

  $("inviteForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const email = new FormData(e.target).get("email").trim().toLowerCase();
    if (isCloud()) {
      inviteMemberCloud(email);
      e.target.reset();
      return;
    }
    if (data.house.invites.some((i) => i.email === email)) {
      toast("Convite já enviado");
      return;
    }
    data.house.invites.push({ id: uid(), email, status: "pending", createdAt: Date.now() });
    save();
    openPage("residencia");
    toast("Convite registrado");
  });

  document.querySelectorAll("[data-cancel-invite]").forEach(
    (b) =>
      (b.onclick = () => {
        if (isCloud()) return cancelInviteCloud(b.dataset.cancelInvite);
        data.house.invites = data.house.invites.filter((i) => i.id !== b.dataset.cancelInvite);
        save();
        openPage("residencia");
      }),
  );

  document.querySelectorAll("[data-remove-member]").forEach(
    (b) =>
      (b.onclick = () => {
        const m = data.house.members.find((x) => x.id === b.dataset.removeMember);
        if (!m || !confirm(`Remover ${m.name}? Os dados registrados por ele serão preservados.`)) return;
        if (isCloud()) return removeMemberCloud(m.id);
        m.active = false;
        save();
        openPage("residencia");
        toast("Membro removido");
      }),
  );

  document.querySelectorAll("[data-make-admin]").forEach(
    (b) =>
      (b.onclick = () => {
        const target = data.house.members.find((x) => x.id === b.dataset.makeAdmin);
        if (!target || !confirm(`Transferir administração para ${target.name}?`)) return;
        if (isCloud()) return transferAdminCloud(target.id);
        data.house.members.forEach((m) => {
          m.role = m.id === target.id ? "admin" : "member";
        });
        data.house.ownerId = target.id;
        save();
        openPage("residencia");
        toast("Administração transferida");
      }),
  );

  $("addCategory")?.addEventListener("click", () => categoryForm());
  document
    .querySelectorAll("[data-edit-category]")
    .forEach((b) => (b.onclick = () => categoryForm(Number(b.dataset.editCategory))));

  $("syncNowBtn")?.addEventListener("click", async () => {
    if (!isOnline()) return toast("Sem conexão com a internet");
    if (!isCloud())
      return toast(
        cloud.user
          ? "Crie ou entre em uma residência para sincronizar"
          : "Entre com Google para sincronizar",
      );
    await flushSyncQueue();
    refreshOpenPage();
  });

  $("exportBackup")?.addEventListener("click", exportBackup);
  $("importBackup")?.addEventListener("change", (e) =>
    importBackup(e, { onRestored: render, mergeBackupIntoCloud }),
  );

  OPTIONAL_SETTINGS.forEach(([key, , , id]) =>
    $(id)?.addEventListener("change", (e) => {
      data.settings[key] = e.target.checked;
      save();
      render();
      if (key === "showCap") openPage("configuracoes");
    }),
  );

  $("settingNotify")?.addEventListener("change", (e) => {
    toggleNotifyPref(e.target.checked);
  });

  $("resetData")?.addEventListener("click", () => {
    if (
      !confirm(
        isCloud()
          ? "Apagar os dados locais deste aparelho? Os dados da residência na nuvem não serão afetados."
          : "Apagar todos os dados locais do Compraê? Esta ação não pode ser desfeita.",
      )
    )
      return;
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem(LEGACY_KEY);
    if (isCloud()) {
      closeModal();
      toast("Dados locais apagados. A residência continua na nuvem.");
      return;
    }
    setData(structuredClone(defaultData));
    save();
    closeModal();
    render();
    toast("Dados locais apagados");
  });
}

function bindPageHandlers() {
  $("capEditBtn")?.addEventListener("click", openCapForm);
  $("clearHistoryBtn")?.addEventListener("click", () =>
    confirmClearHistory({ onCleared: render, clearHistoryCloud }),
  );
  $("signInBtn")?.addEventListener("click", signIn);
  $("signOutBtn")?.addEventListener("click", () => {
    if (confirm("Sair da conta Google?")) signOutUser();
  });
  $("createHouseForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    createHouse(new FormData(e.target).get("name"));
  });
  $("acceptInviteBtn")?.addEventListener("click", acceptInviteCloud);
  $("declineInviteBtn")?.addEventListener("click", declineInviteCloud);
  $("leaveHouseBtn")?.addEventListener("click", leaveHouseCloud);
}

function categoryForm(index = null) {
  const c = index === null ? { name: "", subs: [] } : data.categories[index];
  openModal(
    index === null ? "Nova categoria" : "Editar categoria",
    `
    <form id="categoryForm">
      <label class="field">Nome<input name="name" required value="${esc(c.name)}"></label>
      <label class="field">Subcategorias (uma por linha)<textarea name="subs" rows="5">${esc(c.subs.join("\n"))}</textarea></label>
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelCategory">Cancelar</button>
        <button class="primary-button">Salvar</button>
      </div>
      ${index !== null ? '<button type="button" class="danger-button full-button" id="deleteCategory">Excluir categoria</button>' : ""}
    </form>`,
  );
  $("cancelCategory").onclick = () => openPage("categorias");
  $("categoryForm").onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const name = f.get("name").trim();
    const subs = f.get("subs").split("\n").map((x) => x.trim()).filter(Boolean);
    const clash = data.categories.some(
      (cat, i) => i !== index && normalize(cat.name) === normalize(name),
    );
    if (clash) {
      toast("Já existe uma categoria com esse nome");
      return;
    }
    if (index === null) data.categories.push({ id: uid(), name, subs });
    else {
      const oldName = data.categories[index].name;
      if (oldName === "Sem categoria" && name !== "Sem categoria") {
        toast('A categoria "Sem categoria" não pode ser renomeada');
        return;
      }
      data.categories[index] = { ...data.categories[index], name, subs };
      if (oldName !== name) {
        data.products.forEach((p) => {
          if (p.category === oldName) {
            p.category = name;
            p.updatedAt = Date.now();
          }
        });
        if (currentFilter === oldName) currentFilter = name;
      }
    }
    save();
    closeModal();
    render();
    toast("Categorias atualizadas");
  };
  $("deleteCategory")?.addEventListener("click", () => {
    const removed = data.categories[index].name;
    if (removed === "Sem categoria") {
      toast('A categoria "Sem categoria" não pode ser excluída');
      return;
    }
    if (!confirm('Excluir esta categoria? Os produtos dela vão para "Sem categoria".')) return;
    data.categories.splice(index, 1);
    if (!data.categories.some((cat) => cat.name === "Sem categoria"))
      data.categories.push({ id: catId("Sem categoria"), name: "Sem categoria", subs: [] });
    data.products.forEach((p) => {
      if (p.category === removed) {
        p.category = "Sem categoria";
        p.subcategory = "";
        p.updatedAt = Date.now();
      }
    });
    save();
    closeModal();
    render();
  });
}

function openCapForm() {
  openModal(
    "Teto de gasto",
    `<form id="capForm">
      <label class="field">Valor do teto (R$)<input name="cap" inputmode="decimal" value="${esc(priceInput(data.settings.capValue))}" placeholder="0,00"></label>
      <div class="modal-actions">
        <button type="button" class="secondary-button" id="cancelCap">Cancelar</button>
        <button class="primary-button" type="submit">Salvar</button>
      </div>
    </form>`,
  );
  $("cancelCap").onclick = closeModal;
  $("capForm").onsubmit = (e) => {
    e.preventDefault();
    const raw = String(new FormData(e.target).get("cap") || "").trim();
    const v = parsePrice(raw);
    if (raw && (v === null || v <= 0)) {
      toast("Informe um valor válido");
      return;
    }
    data.settings.capValue = v && v > 0 ? v : null;
    save();
    openPage("configuracoes");
    render();
  };
}

/* ---------------- Eventos globais ---------------- */
document.addEventListener("click", (e) => {
  const selMode = e.target.closest("[data-sel-mode]");
  if (selMode) return startSelect(selMode.dataset.selMode);
  const selAction = e.target.closest("[data-sel-action]");
  if (selAction) return runSelectAction(selAction.dataset.selAction);
  const selCard = e.target.closest("[data-sel]");
  if (
    selection.view &&
    selCard &&
    selCard.closest(selection.view === "lista" ? "#shoppingList" : "#stockList")
  ) {
    e.preventDefault();
    toggleSelected(selCard.dataset.sel);
    return;
  }
  const histNav = e.target.closest("[data-hist-nav]");
  if (histNav && histNav.dataset.histNav) {
    setHistoryMonth(histNav.dataset.histNav);
    openPage("historico");
    return;
  }
  const nav = e.target.closest("[data-view]");
  if (nav) return showView(nav.dataset.view);
  const go = e.target.closest("[data-go]");
  if (go) {
    e.preventDefault();
    showView(go.dataset.go);
    return;
  }
  const filter = e.target.closest("[data-filter]");
  if (filter) {
    currentFilter = filter.dataset.filter;
    render();
    return;
  }
  const check = e.target.closest("[data-check]");
  if (check) {
    const list = getActiveList();
    const item = list.items.find((i) => i.id === check.dataset.check);
    if (item) {
      const now = Date.now();
      item.checked = check.checked;
      item.checkedAt = item.checked ? now : null;
      item.updatedAt = now;
      list.updatedAt = now;
      save();
      renderList();
    }
    return;
  }
  const edit = e.target.closest("[data-edit-list]");
  if (edit) return editListItem(edit.dataset.editList);
  const detail = e.target.closest("[data-detail]");
  if (detail) return productDetail(detail.dataset.detail);
  const sEdit = e.target.closest("[data-stock-edit]");
  if (sEdit) return productForm(getProduct(sEdit.dataset.stockEdit), null, false, "", "stock");
  const restore = e.target.closest("[data-restore-archived]");
  if (restore) return restoreArchivedToList(restore.dataset.restoreArchived);
  const add = e.target.closest("[data-add-stock]");
  if (add) {
    addProductToList(add.dataset.addStock);
    return;
  }
  if (e.target.closest('[data-action="add-list"]')) return openAddProduct();
  const page = e.target.closest("[data-page]");
  if (page) openPage(page.dataset.page);
});

document.addEventListener("change", (e) => {
  if (e.target.id === "categoryFilter") {
    currentFilter = e.target.value || "Todos";
    render();
  }
});

$("addListButton").onclick = openAddProduct;
$("profileButton").onclick = () => $("drawerBackdrop").classList.remove("hidden");
$("closeDrawer").onclick = () => $("drawerBackdrop").classList.add("hidden");
$("drawerBackdrop").onclick = (e) => {
  if (e.target === $("drawerBackdrop")) $("drawerBackdrop").classList.add("hidden");
};
$("closeModal").onclick = closeModal;
$("modalBackdrop").onclick = (e) => {
  if (e.target === $("modalBackdrop")) closeModal();
};
$("finalizeButton").onclick = finalizePurchase;

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.isComposing) return;
  if (!$("drawerBackdrop").classList.contains("hidden")) {
    e.preventDefault();
    $("drawerBackdrop").classList.add("hidden");
    return;
  }
  if (isModalOpen()) {
    e.preventDefault();
    closeModal();
    return;
  }
  if (getCompareMode() && $("view-comparador").classList.contains("active")) {
    e.preventDefault();
    exitCompareMode();
  }
});

const debouncedListRender = debounce(renderList, 150);
$("listSearch").oninput = (e) =>
  e.target.value ? debouncedListRender() : renderList();
$("listSearch").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  if (!$("listSearch").value.trim()) return;
  openAddProduct();
});
$("stockSearch").oninput = renderStock;

window.addEventListener("online", () => {
  updateConnectionUI();
  if (!cloud.started) initCloud();
  else flushSyncQueue(true);
});
window.addEventListener("offline", updateConnectionUI);

/* ---------------- Inicialização ---------------- */
function openPurchaseHistory(purchase) {
  if (purchase?.date) {
    const d = new Date(Number(purchase.date));
    setHistoryMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  openPage("historico");
}

registerCloudUIHooks({ render, refreshOpenPage });
registerNotificationHandler(openPurchaseHistory);
initComparator();
if (normalizeStates()) save();
render();
initCloud();

// Se o app foi aberto a partir do clique em uma notificação, abre direto o histórico
{
  const params = new URLSearchParams(location.search);
  if (params.get("open") === "historico") {
    const month = params.get("month");
    if (month) setHistoryMonth(month);
    openPage("historico");
    history.replaceState(null, "", location.pathname);
  }
}
