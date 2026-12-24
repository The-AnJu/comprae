const FB_BASE = "https://www.gstatic.com/firebasejs/11.0.0/";
const UPLOAD_FLAG = "comprae_upload_pendente";
const cloud = {
  fb: null, auth: null, db: null, provider: null, loading: null, started: false,
  user: null, account: null, invite: null, memberUnsub: null, creating: false,
  houseId: null, houseDoc: null, ready: false, firstKeys: new Set(),
  docs: {}, pend: {}, members: [], invites: [], unsubs: [], invUnsub: null,
  inFlight: 0, listsFromServer: false, renderTimer: null, lastSyncAt: null,
  error: null, rechecking: false,
};
let openedPage = null;
function catId(name) {
  const slug = String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return "cat-" + (slug || Math.random().toString(16).slice(2));
}

const DB_KEY = "comprae_data_v2";
const LEGACY_KEY = "comprae_data_v1";

const DEFAULT_CATEGORIES = [
  {
    name: "Mercearia",
    subs: [
      "Arroz e grãos",
      "Massas",
      "Farinhas e cereais",
      "Óleos e azeites",
      "Enlatados e conservas",
      "Temperos e condimentos",
      "Açúcar e adoçantes",
      "Café e chás",
      "Biscoitos e snacks",
      "Doces e chocolates",
    ],
  },
  {
    name: "Açougue",
    subs: ["Carnes bovinas", "Aves", "Carne suína", "Linguiças e embutidos"],
  },
  {
    name: "Hortifruti",
    subs: ["Frutas", "Verduras", "Legumes", "Raízes e tubérculos"],
  },
  {
    name: "Laticínios",
    subs: [
      "Leites",
      "Queijos",
      "Iogurtes",
      "Manteigas e margarinas",
      "Cremes e derivados",
    ],
  },
  { name: "Padaria", subs: ["Pães", "Bolos", "Massas frescas"] },
  {
    name: "Bebidas",
    subs: ["Sucos", "Refrigerantes", "Água", "Outras bebidas"],
  },
  {
    name: "Congelados",
    subs: ["Legumes", "Carnes", "Pratos prontos", "Sorvetes"],
  },
  {
    name: "Limpeza",
    subs: [
      "Lavanderia",
      "Limpeza da cozinha",
      "Limpeza do banheiro",
      "Limpeza geral",
    ],
  },
  {
    name: "Higiene pessoal",
    subs: ["Cabelos", "Corpo", "Higiene bucal", "Cuidados pessoais"],
  },
  { name: "Sem categoria", subs: [] },
];

const defaultData = {
  version: 2,
  house: {
    id: "local-house",
    name: "Minha casa",
    ownerId: "local-owner",
    members: [
      {
        id: "local-owner",
        name: "Você",
        email: "",
        role: "admin",
        active: true,
        addedAt: Date.now(),
      },
    ],
    invites: [],
  },
  account: { id: "local-owner", name: "Você", email: "", provider: "local" },
  categories: structuredClone(DEFAULT_CATEGORIES),
  products: [],
  lists: [
    {
      id: "default-list",
      name: "Lista principal",
      items: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    },
  ],
  activeListId: "default-list",
  stock: [],
  stockMovements: [],
  history: [],
  purchases: [],
  syncQueue: [],
  lastSyncAt: null,
  settings: {
    showNotes: true,
    showBrand: true,
    showCategory: true,
    showCap: false,
    capValue: null,
  },
};

let data = loadData();
let currentFilter = "Todos";
let toastTimer;

const $ = (id) => document.getElementById(id);
const money = (n) =>
  Number(n || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
const uid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : Date.now() + "-" + Math.random().toString(16).slice(2);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const normalize = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
const formatQty = (q, unit) =>
  `${Number(q || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unit || "unidade"}`;
const isOnline = () => navigator.onLine !== false;

function migrateLegacy(raw) {
  const base = structuredClone(defaultData);
  if (!raw || typeof raw !== "object") return base;
  const merged = { ...base, ...raw };
  merged.house = { ...base.house, ...(raw.house || {}) };
  if (!Array.isArray(merged.house.members) || !merged.house.members.length) {
    merged.house.members = structuredClone(base.house.members);
  }
  if (!Array.isArray(merged.house.invites)) merged.house.invites = [];
  if (!Array.isArray(merged.categories) || !merged.categories.length)
    merged.categories = structuredClone(DEFAULT_CATEGORIES);
  if (!Array.isArray(merged.products)) merged.products = [];
  {
    const seen = new Set();
    merged.products = merged.products
      .filter((p) => p && typeof p === "object" && p.id && !seen.has(p.id) && seen.add(p.id))
      .map((p) => ({ ...p, archived: Boolean(p.archived) }));
  }
  if (!Array.isArray(merged.lists) || !merged.lists.length) {
    const legacyItems = Array.isArray(raw.list) ? raw.list : [];
    merged.lists = [
      {
        id: "default-list",
        name: "Lista principal",
        items: legacyItems,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];
    merged.activeListId = "default-list";
  }
  if (!merged.lists.some((l) => l.id === merged.activeListId))
    merged.activeListId = merged.lists[0].id;
  if (!Array.isArray(merged.purchases)) merged.purchases = [];
  if (!Array.isArray(merged.stock)) merged.stock = [];
  merged.stock = merged.stock.map((s) => ({
    productId: s.productId,
    quantity: Number.isFinite(Number(s.quantity))
      ? Number(s.quantity)
      : s.available
        ? 1
        : 0,
    available: Number.isFinite(Number(s.quantity))
      ? Number(s.quantity) > 0
      : Boolean(s.available),
    updatedAt: s.updatedAt || Date.now(),
  }));
  if (!Array.isArray(merged.stockMovements)) merged.stockMovements = [];
  if (!Array.isArray(merged.history)) merged.history = [];
  if (!Array.isArray(merged.syncQueue)) merged.syncQueue = [];
  merged.categories = merged.categories.map((c) => ({
    ...c,
    id: c.id || catId(c.name),
  }));
  merged.lists = merged.lists.map((l) => ({
    ...l,
    items: (Array.isArray(l.items) ? l.items : []).map((i, idx) => ({
      ...i,
      createdAt: i.createdAt ?? (l.createdAt || 0) + idx,
    })),
  }));
  merged.settings = { ...base.settings, ...(raw.settings || {}) };
  return merged;
}

function loadData() {
  try {
    const saved =
      localStorage.getItem(DB_KEY) || localStorage.getItem(LEGACY_KEY);
    return migrateLegacy(saved ? JSON.parse(saved) : null);
  } catch {
    try {
      const raw =
        localStorage.getItem(DB_KEY) || localStorage.getItem(LEGACY_KEY);
      if (raw) localStorage.setItem(`${DB_KEY}_corrompido_${Date.now()}`, raw);
    } catch {}
    return structuredClone(defaultData);
  }
}

function save(opType = null, payload = null) {
  if (isCloud()) {
    if (!cloud.ready) {
      toast("Carregando os dados da residência. Tente novamente em instantes.");
      applyCloudDocs();
      return;
    }
    pushChanges();
    updateConnectionUI();
    return;
  }
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(data));
  } catch (err) {
    console.error("Falha ao salvar localmente", err);
    toast("Não foi possível salvar neste dispositivo");
  }
  updateConnectionUI();
}

function syncState() {
  const online = isOnline();
  if (isCloud()) {
    if (!online)
      return { cls: "offline", short: "Offline", text: "Offline · alterações serão enviadas ao reconectar" };
    if (!cloud.ready)
      return { cls: "syncing", short: "Carregando", text: "Carregando dados da residência…" };
    const n = cloudPending();
    if (n)
      return { cls: "syncing", short: `Pendente (${n})`, text: `Sincronizando… (${n})` };
    return { cls: "online", short: "Online", text: "Sincronizado com a nuvem" };
  }
  return {
    cls: online ? "online" : "offline",
    short: online ? "Online" : "Offline",
    text: !online
      ? "Offline · edições salvas neste dispositivo"
      : cloud.user
        ? "Conectado com Google · sem residência"
        : "Online · armazenamento local",
  };
}

function updateConnectionUI() {
  const st = syncState();
  const dot = $("connDot"),
    label = $("connLabel");
  if (dot) {
    dot.className = "status-dot " + st.cls;
    dot.title = st.short;
  }
  if (label) label.textContent = st.short;
  const dDot = $("drawerStatusDot"),
    dText = $("drawerStatusText");
  if (dDot && dText) {
    dDot.className = "status-dot " + st.cls;
    dText.textContent = st.text;
  }
}

function toast(msg) {
  let el = document.querySelector(".toast");
  if (el) el.remove();
  el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2600);
}

function categoryNames() {
  return data.categories.map((c) => c.name);
}
function getProduct(id) {
  return data.products.find((p) => p.id === id);
}
function getActiveList() {
  let list = data.lists.find((l) => l.id === data.activeListId);
  if (!list) {
    list = data.lists[0];
    data.activeListId = list.id;
  }
  return list;
}
function stockRecord(productId) {
  return data.stock.find((s) => s.productId === productId);
}

function productSignature(p) {
  return [
    normalize(p.name),
    normalize(p.brand),
    normalize(p.packageSize),
    normalize(p.unit),
  ].join("|");
}
function findDuplicateProduct(candidate, ignoreId = null) {
  const sig = productSignature(candidate);
  return data.products.find(
    (p) => p.id !== ignoreId && productSignature(p) === sig,
  );
}

function setProductArchived(id, archived) {
  const p = getProduct(id);
  if (!p) return null;
  p.archived = archived;
  p.archivedAt = archived ? Date.now() : null;
  p.updatedAt = Date.now();
  save(archived ? "product.archive" : "product.unarchive", { productId: id });
  return p;
}

function restoreArchivedToList(id) {
  const p = getProduct(id);
  if (!p) return;
  p.archived = false;
  p.archivedAt = null;
  p.updatedAt = Date.now();
  const list = getActiveList();
  if (!list.items.some((i) => i.productId === id)) {
    list.items.push({
      id: uid(),
      productId: id,
      quantity: 1,
      checked: false,
      createdAt: Date.now(),
      price: null,
      note: "",
      addedBy: data.account.id,
    });
    list.updatedAt = Date.now();
  }
  save("product.restoreToList", { productId: id });
  render();
  toast("Produto reativado e adicionado à lista");
}

// Campos opcionais respeitam as configurações; o valor salvo nunca é apagado por ocultação.
// Todo campo opcional tem uma chave em data.settings (padrão true: campo visível).
const OPTIONAL_SETTINGS = [
  ["showBrand", "Mostrar marca", "Exibir o campo Marca nos formulários e nas listas.", "settingBrand"],
  ["showNotes", "Mostrar observações", "Exibir observações nos cadastros e nos itens da lista.", "settingNotes"],
  ["showCategory", "Mostrar categoria", "Exibir Categoria e Subcategoria nos formulários.", "settingCategory"],
  ["showCap", "Mostrar teto de gasto", "Mostra um limite de gasto na lista de compras.", "settingCap"],
];
const brandOf = (p) => (data.settings.showBrand ? p.brand || "" : "");
const priceInput = (v) =>
  v === null || v === undefined || v === "" ? "" : String(v).replace(".", ",");

function lastPaidPrice(productId) {
  const h = data.history
    .filter((x) => x.productId === productId)
    .sort((a, b) => b.date - a.date)[0];
  return h ? Number(h.unitPrice) : null;
}

function parsePrice(v) {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const cleaned = String(v).trim().replace(/\s/g, "");
  const n = cleaned.includes(",")
    ? Number(cleaned.replace(/\./g, "").replace(",", "."))
    : Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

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

  if (currentFilter !== "Todos" && !categoryNames().includes(currentFilter))
    currentFilter = "Todos";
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
  $("stockFilters").innerHTML = "";

  renderList();
  renderStock();
  updateConnectionUI();
}


function renderList() {
  const activeList = getActiveList();
  const q = normalize($("listSearch").value);
  const items = activeList.items.filter((i) => {
    const p = getProduct(i.productId);
    if (!p) return false;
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

  $("shoppingList").innerHTML = ordered
    .map((i) => {
      const p = getProduct(i.productId);
      const meta = [
        formatQty(i.quantity, p.unit),
        brandOf(p) || null,
        p.packageSize || null,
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
      ${i.price !== null && i.price !== undefined ? `<span class="item-price">${money(i.price * i.quantity)}</span>` : ""}
      <button class="more-button" data-edit-list="${esc(i.id)}" aria-label="Editar ${esc(p.name)}">⋯</button>
    </article>`;
    })
    .join("");

  $("listEmpty").classList.toggle("hidden", activeList.items.length > 0);
  const total = activeList.items
    .filter((i) => i.checked && i.price !== null)
    .reduce((s, i) => s + Number(i.price) * Number(i.quantity), 0);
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
  // compara em centavos: chegar exatamente ao teto também avisa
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
  const activeList = getActiveList();
  const idsInList = new Set(activeList.items.map((i) => i.productId));

  const rows = data.stock
    .map((s) => ({ s, p: getProduct(s.productId) }))
    .filter(
      (x) =>
        x.p &&
        x.s.available &&
        Number(x.s.quantity || 0) > 0 &&
        !idsInList.has(x.p.id),
    )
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
        <div class="item-meta">${esc([data.settings.showCategory ? p.category || "Sem categoria" : null, brandOf(p), p.packageSize].filter(Boolean).join(" · "))}</div>
      </div>
      <button class="secondary-button small-btn" data-add-stock="${esc(p.id)}">＋ Lista</button>
      <button class="more-button" data-stock-edit="${esc(p.id)}" aria-label="Editar ${esc(p.name)}">⋯</button>
    </article>`,
    )
    .join("");
  $("stockEmpty").classList.toggle("hidden", rows.length > 0);

  const archived = data.products
    .filter(
      (p) =>
        p.archived &&
        (!q || normalize(p.name).includes(q) || normalize(p.brand).includes(q)),
    )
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
          <div class="item-meta">${esc([p.category || "Sem categoria", brandOf(p), p.packageSize].filter(Boolean).join(" · "))}</div>
        </div>
        <button class="secondary-button small-btn" data-restore-archived="${esc(p.id)}">Adicionar à lista</button>
      </article>`,
              )
              .join("")
          : '<p class="helper">Nenhum produto arquivado.</p>'
      }</div>`;
}

let selection = { view: null, ids: new Set() };
function startSelect(view) {
  selection = { view, ids: new Set() };
  render();
}
function stopSelect() {
  selection = { view: null, ids: new Set() };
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
function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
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
    pids.forEach((pid) => setProductArchived(pid, true));
    if (selection.view === "lista") {
      const list = getActiveList();
      list.items = list.items.filter((i) => !ids.includes(i.id));
      list.updatedAt = Date.now();
      save();
    }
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

function showView(name) {
  if (selection.view && selection.view !== name)
    selection = { view: null, ids: new Set() };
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

let modalReturnFocus = null;
function openModal(title, html) {
  if ($("modalBackdrop").classList.contains("hidden"))
    modalReturnFocus = document.activeElement;
  openedPage = null;
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("modalBackdrop").classList.remove("hidden");
}
function closeModal() {
  openedPage = null;
  $("modalBackdrop").classList.add("hidden");
  const back = modalReturnFocus;
  modalReturnFocus = null;
  if (back && back.isConnected && typeof back.focus === "function") back.focus();
}
function refocusListSearch() {
  if ($("view-lista").classList.contains("active")) $("listSearch").focus();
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
    .map(
      (c) => `<option ${initialCat === c ? "selected" : ""}>${esc(c)}</option>`,
    )
    .join("");
  const subOptions = (
    data.categories.find((c) => c.name === initialCat)?.subs || []
  )
    .map(
      (s) =>
        `<option ${p.subcategory === s ? "selected" : ""}>${esc(s)}</option>`,
    )
    .join("");
  const last = product ? lastPaidPrice(product.id) : null;
  const pricePlaceholder = last !== null ? `Último: ${money(last)}` : "0,00";

  openModal(
    item ? "Editar item" : product ? "Editar produto" : "Adicionar produto",
    `
    <form id="productForm">
      <label class="field">Nome do produto *<input name="name" id="prodNameInput" required maxlength="80" autocomplete="off" value="${esc(p.name || prefillName)}" placeholder="Ex.: Arroz, Leite integral"></label>
      <div id="prodSuggestions" class="suggestions-box hidden"></div>
      <div class="form-grid">
        ${listCtx ? `<label class="field">Quantidade *<input name="quantity" type="number" min="0.01" step="any" value="${item ? item.quantity : isStock ? stockQty : 1}" ${isStock ? 'min="0"' : ""} required></label>` : ""}
        <label class="field">Unidade *
          <select name="unit">
            <option value="unidade" ${!p.unit || p.unit === "unidade" ? "selected" : ""}>Unidade</option>
            <option value="kg" ${p.unit === "kg" ? "selected" : ""}>kg</option>
            <option value="g" ${p.unit === "g" ? "selected" : ""}>g</option>
            <option value="L" ${p.unit === "L" ? "selected" : ""}>L</option>
            <option value="ml" ${p.unit === "ml" ? "selected" : ""}>ml</option>
          </select>
        </label>
      </div>
      ${data.settings.showCategory ? `<div class="form-grid">
        <label class="field">Categoria<select name="category" id="prodCatSelect">${categoryOptions}</select></label>
        <label class="field">Subcategoria<select name="subcategory" id="prodSubSelect"><option value="">Sem subcategoria</option>${subOptions}</select></label>
      </div>` : ""}
      ${data.settings.showBrand ? `<label class="field">Marca (opcional)<input name="brand" value="${esc(p.brand || "")}" placeholder="Ex.: Marca"></label>` : ""}
      ${data.settings.showNotes ? `<label class="field">Observações (opcional)<textarea name="observations" rows="2" placeholder="Preferências ou características">${esc(p.observations || item?.note || "")}</textarea></label>` : ""}
      <label class="field">Preço unitário (R$) (opcional)<input name="price" inputmode="decimal" value="${esc(priceInput(item ? item.price : p.referencePrice))}" placeholder="${esc(pricePlaceholder)}"></label>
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
    save("list.itemRemove", { listId: list.id, itemId: item.id });
    closeModal();
    render();
  });
  if ($("prodCatSelect")) $("prodCatSelect").onchange = (e) => {
    const subs =
      data.categories.find((c) => c.name === e.target.value)?.subs || [];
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
          <small>${esc(m.packageSize || m.unit)}</small>
        </button>`,
        )
        .join("");
      box.querySelectorAll("[data-pick-product]").forEach((btn) => {
        btn.onclick = () => addExistingForm(btn.dataset.pickProduct);
      });
    };
  }

  $("productForm").onsubmit = (e) => {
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
    const candidate = {
      name: fd.get("name").trim(),
      unit: fd.get("unit"),
      packageSize: p.packageSize || "",
      category: fd.has("category")
        ? fd.get("category")
        : p.category || categoryNames()[0],
      subcategory: fd.has("subcategory")
        ? fd.get("subcategory")
        : p.subcategory || "",
      brand: fd.has("brand") ? fd.get("brand").trim() : p.brand || "",
      observations: fd.has("observations")
        ? fd.get("observations").trim()
        : p.observations || "",
      // preço de referência só muda quando não há item na lista (preço pago fica no item)
      referencePrice: item
        ? (p.referencePrice ?? null)
        : priceVisible
          ? price
          : (p.referencePrice ?? null),
    };
    const newItem = (productId) => ({
      id: uid(),
      productId,
      quantity: qty,
      checked: false,
      createdAt: Date.now(),
      price,
      note: fd.has("note") ? fd.get("note").trim() : "",
      addedBy: data.account.id,
    });
    if (!candidate.name) {
      toast("Informe o nome do produto");
      $("prodNameInput").focus();
      return;
    }
    const dup = findDuplicateProduct(candidate, p.id || null);
    if (dup) {
      if (dup.archived && !product) {
        if (
          !confirm(
            `"${dup.name}" está arquivado. Desarquivar e usar este produto?`,
          )
        )
          return;
        dup.archived = false;
        dup.archivedAt = null;
        dup.updatedAt = Date.now();
        if (addToActiveList && !list.items.some((i) => i.productId === dup.id)) {
          list.items.push(newItem(dup.id));
          list.updatedAt = Date.now();
        }
        save("product.unarchive", { productId: dup.id });
        closeModal();
        render();
        toast("Produto desarquivado");
        return;
      }
      toast(
        dup.archived
          ? "Produto já cadastrado e arquivado"
          : "Produto já cadastrado no catálogo",
      );
      return;
    }
    const id = p.id || uid();
    const existing = getProduct(id);
    if (isStock) {
      const sr = stockRecord(id);
      const oldQty = Number(sr?.quantity || 0);
      if (sr) {
        sr.quantity = stockNew;
        sr.available = stockNew > 0;
        sr.updatedAt = Date.now();
      } else {
        data.stock.push({ productId: id, quantity: stockNew, available: stockNew > 0, updatedAt: Date.now() });
      }
      if (stockNew !== oldQty)
        data.stockMovements.push({
          id: uid(),
          productId: id,
          type: "ajuste",
          delta: stockNew - oldQty,
          resultingQuantity: stockNew,
          note: "Ajuste manual",
          createdBy: data.account.id,
          date: Date.now(),
        });
    }
    if (existing) Object.assign(existing, candidate, { updatedAt: Date.now() });
    else
      data.products.push({
        id,
        ...candidate,
        createdBy: data.account.id,
        createdAt: Date.now(),
      });

    if (item) {
      item.quantity = qty;
      if (priceVisible) item.price = price;
      list.updatedAt = Date.now();
    } else if (!product && addToActiveList) {
      if (!list.items.some((i) => i.productId === id)) {
        list.items.push(newItem(id));
        list.updatedAt = Date.now();
      }
    }
    save("product.upsert", { productId: id });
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
      <div><strong>${esc(p.name)}</strong><p>${esc([p.category || "Sem categoria", brandOf(p), p.packageSize].filter(Boolean).join(" · "))}</p></div>
    </div>
    <form id="addExistingForm">
      <div class="form-grid">
        <label class="field">Quantidade (${esc(p.unit)})<input name="quantity" type="number" min="0.01" step="any" value="1" required></label>
        <label class="field">Preço unitário (R$) (opcional)<input name="price" inputmode="decimal" placeholder="${esc(last !== null ? "Último: " + money(last) : "0,00")}"></label>
      </div>
      <p class="helper">O histórico de preços só é atualizado quando a compra é finalizada.</p>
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
    if (!list.items.some((i) => i.productId === productId)) {
      list.items.push({
        id: uid(),
        productId,
        quantity: Math.max(0.01, Number(fd.get("quantity") || 1)),
        checked: false,
        createdAt: Date.now(),
        price,
        note: "",
        addedBy: data.account.id,
      });
      list.updatedAt = Date.now();
      save("list.itemAdd", { listId: list.id, productId });
    }
    $("listSearch").value = "";
    closeModal();
    render();
    refocusListSearch();
    toast("Adicionado à lista");
  };
}

function addProductToList(productId) {
  const list = getActiveList();
  if (list.items.some((i) => i.productId === productId)) {
    toast("Esse produto já está nesta lista");
    return;
  }
  list.items.push({
    id: uid(),
    productId,
    quantity: 1,
    checked: false,
              createdAt: Date.now(),
    price: null,
    note: "",
    addedBy: data.account.id,
  });
  list.updatedAt = Date.now();
  save("list.itemAdd", { listId: list.id, productId });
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
          <div class="item-meta">${esc([p.category || "Sem categoria", brandOf(p), p.packageSize].filter(Boolean).join(" · "))}</div>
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

// Medida padronizada do preço (kg, L ou unidade) para o índice da casa.
// Produtos por peso/volume: o preço digitado já é por kg/L (ou convertido de g/ml).
// Produtos por unidade: usa a embalagem cadastrada ("5kg", "500 g", "2 L", "350ml").
// Se não der para ler, devolve null e o registro fica fora do índice.
function parseMeasure(text) {
  const m = String(text ?? "").trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|l|ml)$/);
  if (!m) return null;
  const qty = Number(m[1].replace(",", "."));
  if (!(qty > 0)) return null;
  const unit = m[2];
  if (unit === "kg") return { qty, base: "kg" };
  if (unit === "g") return { qty: qty / 1000, base: "kg" };
  if (unit === "l") return { qty, base: "L" };
  return { qty: qty / 1000, base: "L" }; // ml
}
function measureOf(p, price) {
  const none = { measureUnit: null, measurePrice: null };
  if (!Number.isFinite(price)) return none;
  if (p.unit === "kg") return { measureUnit: "kg", measurePrice: price };
  if (p.unit === "g") return { measureUnit: "kg", measurePrice: price * 1000 };
  if (p.unit === "L") return { measureUnit: "L", measurePrice: price };
  if (p.unit === "ml") return { measureUnit: "L", measurePrice: price * 1000 };
  const pkg = parseMeasure(p.packageSize);
  if (!pkg) return none;
  return { measureUnit: pkg.base, measurePrice: price / pkg.qty };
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
  const total = bought.reduce(
    (s, i) => s + Number(i.price || 0) * Number(i.quantity),
    0,
  );

  openModal(
    "Finalizar compra",
    `
    <p>Você vai registrar <strong>${bought.length} ${bought.length === 1 ? "produto" : "produtos"}</strong> no estoque e no histórico de preços.</p>
    <div class="result-panel"><span class="small">Total dos marcados</span><h2>${money(total)}</h2></div>
    <form id="finalizeForm" style="margin-top:12px">
      <label class="field">Estabelecimento (opcional)<input name="store" maxlength="60" placeholder="Ex.: Supermercado Centro"></label>
      <p class="helper">Produtos desmarcados continuarão na lista e não serão adicionados ao estoque.</p>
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
          packageSize: p.packageSize || "",
          store,
          date: now,
          quantity: Number(i.quantity),
          unitPrice: Number(i.price),
          ...measureOf(p, Number(i.price)),
          recordedBy: data.account.id,
        });
      }
      let sr = stockRecord(p.id);
      const qtyAdded = Number(i.quantity || 1);
      if (!sr) {
        sr = {
          productId: p.id,
          quantity: qtyAdded,
          available: true,
          updatedAt: now,
        };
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
    save("purchase.finalize", {
      listId: list.id,
      count: bought.length,
      total,
      store,
    });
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
    <p class="muted" style="margin:12px 0">${esc([brandOf(p), p.packageSize, data.settings.showNotes ? p.observations : null].filter(Boolean).join(" · ") || (data.settings.showNotes ? "Sem observações" : ""))}</p>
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


/* ---------------- Comparador de preços: 5 modalidades independentes ---------------- */
const COMPARE_MODES = [
  {
    id: "length",
    title: "Comparador por comprimento",
    desc: "Papel higiênico, papel-toalha, papel-alumínio e filme plástico.",
    suffix: "/metro",
    help: "Informe o preço, a quantidade de rolos e os metros por rolo.",
  },
  {
    id: "weight",
    title: "Comparador por peso",
    desc: "Arroz, feijão, açúcar, café, farinha e carnes.",
    suffix: "/kg",
    help: "Escolha kg ou g para cada produto. O cálculo é feito por quilograma.",
  },
  {
    id: "volume",
    title: "Comparador por volume",
    desc: "Leite, sucos, refrigerantes, água e óleo.",
    suffix: "/litro",
    help: "Escolha L ou ml para cada produto. O cálculo é feito por litro.",
  },
  {
    id: "unit",
    title: "Comparador por unidade",
    desc: "Fraldas, ovos, sabonetes, iogurtes e latas.",
    suffix: "/unidade",
    help: "Informe o preço e a quantidade de unidades da embalagem.",
  },
];
let compareMode = null;
const compareData = {};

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
// Identificação fixa: Opção A, Opção B, ... (não depende de nenhum nome salvo)
const compareLabel = (_row, i) => `Opção ${String.fromCharCode(65 + i)}`;
const fmtNum = (n) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });

// null = vazio; NaN = inválido; aceita vírgula ou ponto decimal
function parseDec(v) {
  const t = String(v ?? "").trim().replace(/\s/g, "");
  if (!t) return null;
  if (!/^-?[\d.,]+$/.test(t)) return NaN;
  const n = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function computeCompareRow(mode, row) {
  const price = parseDec(row.price);
  const qty = parseDec(row.qty);
  const meters = parseDec(row.meters);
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
  const group = mode;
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
  return { price, base, unitPrice: price / base, qtyLabel, suffix, group };
}

function renderCompareModes() {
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
  $("compareHelp").textContent = mode.help;
  renderCompareModes();
  renderCompareOptions();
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

  const groups = new Set(valid.map((x) => x.c.group));
  const comparable = groups.size <= 1 && valid.length >= 2;
  const EPS = 0.0001; // tolerância de ponto flutuante (R$ por unidade)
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
        return `<div class="compare-option ${isBest ? "best-option" : ""}" style="margin-bottom:8px">
        <div class="compare-option-head">
          <strong>${esc(x.label)}</strong>
          <strong>${money(x.c.unitPrice)}${esc(x.c.suffix)}</strong>
        </div>
        <div class="compare-diff">Preço total ${money(x.c.price)} · ${esc(x.c.qtyLabel)}</div>
        ${badge ? `<div style="margin-top:6px">${badge}</div>` : ""}
      </div>`;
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
    html += valid
      .map(
        (x) => `<div class="compare-option" style="margin-bottom:8px">
        <div class="compare-option-head">
          <strong>${esc(x.label)}</strong>
          <strong>${money(x.c.unitPrice)}${esc(x.c.suffix)}</strong>
        </div>
        <div class="compare-diff">Preço total ${money(x.c.price)} · ${esc(x.c.qtyLabel)}</div>
      </div>`,
      )
      .join("");
    if (groups.size > 1)
      html += `<p class="muted small">Rendimentos em unidades diferentes não podem ser comparados diretamente. Use a mesma unidade de rendimento nos produtos.</p>`;
    else if (valid.length < 2)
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
$("compareBack")?.addEventListener("click", () => {
  compareMode = null;
  renderCompareModes();
});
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
      </div>
      <div class="divider"></div>
      <p class="helper">Compraê v1.0.0 · Idioma: Português (BR) · Moeda: R$</p>
      <button class="text-button" style="margin-top:10px" id="clearHistoryBtn">Apagar histórico de compras</button>
      <button class="danger-button" style="margin-top:10px" id="resetData">Apagar dados locais</button>`,
  };

  openModal("", pages[page] || "");
  openedPage = page;
  bindCloudPageHandlers();
  if (page === "residencia" && cloud.user && !isCloud()) checkInvite(cloud.user);
  $("modalBody")
    .querySelector("[data-back]")
    ?.addEventListener("click", () => {
      closeModal();
      $("drawerBackdrop").classList.remove("hidden");
    });
  $("houseForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    data.house.name = new FormData(e.target).get("name").trim();
    save("house.update", { name: data.house.name });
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
    data.house.invites.push({
      id: uid(),
      email,
      status: "pending",
      createdAt: Date.now(),
    });
    save("house.invite", { email });
    openPage("residencia");
    toast("Convite registrado");
  });
  document.querySelectorAll("[data-cancel-invite]").forEach(
    (b) =>
      (b.onclick = () => {
        if (isCloud()) {
          cancelInviteCloud(b.dataset.cancelInvite);
          return;
        }
        data.house.invites = data.house.invites.filter(
          (i) => i.id !== b.dataset.cancelInvite,
        );
        save("house.inviteCancel", { id: b.dataset.cancelInvite });
        openPage("residencia");
      }),
  );
  document.querySelectorAll("[data-remove-member]").forEach(
    (b) =>
      (b.onclick = () => {
        const m = data.house.members.find(
          (x) => x.id === b.dataset.removeMember,
        );
        if (
          !m ||
          !confirm(
            `Remover ${m.name}? Os dados registrados por ele serão preservados.`,
          )
        )
          return;
        if (isCloud()) {
          removeMemberCloud(m.id);
          return;
        }
        m.active = false;
        save("house.removeMember", { memberId: m.id });
        openPage("residencia");
        toast("Membro removido");
      }),
  );
  document.querySelectorAll("[data-make-admin]").forEach(
    (b) =>
      (b.onclick = () => {
        const target = data.house.members.find(
          (x) => x.id === b.dataset.makeAdmin,
        );
        if (
          !target ||
          !confirm(`Transferir administração para ${target.name}?`)
        )
          return;
        if (isCloud()) {
          transferAdminCloud(target.id);
          return;
        }
        data.house.members.forEach((m) => {
          m.role = m.id === target.id ? "admin" : "member";
        });
        data.house.ownerId = target.id;
        save("house.transferAdmin", { newAdminId: target.id });
        openPage("residencia");
        toast("Administração transferida");
      }),
  );
  $("addCategory")?.addEventListener("click", () => categoryForm());
  document
    .querySelectorAll("[data-edit-category]")
    .forEach(
      (b) => (b.onclick = () => categoryForm(Number(b.dataset.editCategory))),
    );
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
  $("importBackup")?.addEventListener("change", importBackup);
  OPTIONAL_SETTINGS.forEach(([key, , , id]) =>
    $(id)?.addEventListener("change", (e) => {
      data.settings[key] = e.target.checked;
      save();
      render();
      if (key === "showCap") openPage("configuracoes");
    }),
  );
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
    data = structuredClone(defaultData);
    save();
    closeModal();
    render();
    toast("Dados locais apagados");
  });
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
    const subs = f
      .get("subs")
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
    const clash = data.categories.some(
      (c, i) => i !== index && normalize(c.name) === normalize(name),
    );
    if (clash) {
      toast("Já existe uma categoria com esse nome");
      return;
    }
    if (index === null) data.categories.push({ id: uid(), name, subs });
    else {
      const oldName = data.categories[index].name;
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
    save("category.upsert", { name });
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
    if (!confirm("Excluir esta categoria? Os produtos dela vão para \"Sem categoria\".")) return;
    data.categories.splice(index, 1);
    if (!data.categories.some((c) => c.name === "Sem categoria"))
      data.categories.push({ name: "Sem categoria", subs: [] });
    data.products.forEach((p) => {
      if (p.category === removed) {
        p.category = "Sem categoria";
        p.subcategory = "";
        p.updatedAt = Date.now();
      }
    });
    save("category.delete");
    closeModal();
    render();
  });
}

function exportBackup() {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          format: "comprae-backup",
          version: 2,
          createdAt: new Date().toISOString(),
          data,
        },
        null,
        2,
      ),
    ],
    { type: "application/json" },
  );
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `comprae-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast("Backup baixado");
}

function validateBackupData(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  for (const k of ["categories", "products", "lists", "stock", "stockMovements", "history"])
    if (d[k] !== undefined && !Array.isArray(d[k])) return false;
  if (d.products?.some((p) => !p || typeof p !== "object" || !p.id || typeof p.name !== "string")) return false;
  if (d.lists?.some((l) => !l || !l.id || !Array.isArray(l.items))) return false;
  if (d.categories?.some((c) => !c || typeof c.name !== "string" || !Array.isArray(c.subs))) return false;
  return true;
}

function importBackup(e) {
  const input = e.target;
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(reader.result);
      if (obj.format !== "comprae-backup" || !validateBackupData(obj.data))
        throw new Error();
      if (isCloud()) {
        if (!amAdmin()) {
          toast("Somente o administrador pode restaurar um backup");
          return;
        }
        if (
          !confirm(
            "O backup será mesclado com os dados da residência. Nada será apagado. Continuar?",
          )
        )
          return;
        mergeBackupIntoCloud(migrateLegacy(obj.data));
        closeModal();
        render();
        toast("Backup mesclado com a residência");
        return;
      }
      if (
        !confirm(
          "A restauração substituirá os dados atuais deste dispositivo. Continuar?",
        )
      )
        return;
      const keepAccount = data.account;
      const restored = migrateLegacy(obj.data);
      restored.account = keepAccount;
      restored.syncQueue = [];
      data = restored;
      save();
      closeModal();
      render();
      toast("Backup restaurado com sucesso");
    } catch {
      toast("Arquivo de backup inválido");
    }
  };
  reader.onloadend = () => {
    input.value = "";
  };
  reader.readAsText(file);
}

document.addEventListener("click", (e) => {
  const selMode = e.target.closest("[data-sel-mode]");
  if (selMode) {
    startSelect(selMode.dataset.selMode);
    return;
  }
  const selAction = e.target.closest("[data-sel-action]");
  if (selAction) {
    runSelectAction(selAction.dataset.selAction);
    return;
  }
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
    historyMonth = histNav.dataset.histNav;
    openPage("historico");
    return;
  }
  const nav = e.target.closest("[data-view]");
  if (nav) {
    showView(nav.dataset.view);
    return;
  }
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
      item.checked = check.checked;
      item.checkedAt = item.checked ? Date.now() : null;
      list.updatedAt = Date.now();
      save("list.itemToggle", {
        listId: list.id,
        itemId: item.id,
        checked: item.checked,
      });
      renderList();
    }
    return;
  }
  const edit = e.target.closest("[data-edit-list]");
  if (edit) {
    editListItem(edit.dataset.editList);
    return;
  }
  const detail = e.target.closest("[data-detail]");
  if (detail) {
    productDetail(detail.dataset.detail);
    return;
  }
  const sEdit = e.target.closest("[data-stock-edit]");
  if (sEdit) {
    productForm(getProduct(sEdit.dataset.stockEdit), null, false, "", "stock");
    return;
  }
  const restore = e.target.closest("[data-restore-archived]");
  if (restore) {
    restoreArchivedToList(restore.dataset.restoreArchived);
    return;
  }
  const add = e.target.closest("[data-add-stock]");
  if (add) {
    const productId = add.dataset.addStock;
    if (getActiveList().items.some((i) => i.productId === productId)) {
      toast("Esse produto já está nesta lista");
      return;
    }
    const sr = stockRecord(productId);
    if (sr && Number(sr.quantity) > 0) {
      const previous = Number(sr.quantity);
      sr.available = false;
      sr.quantity = 0;
      sr.updatedAt = Date.now();
      data.stockMovements.push({
        id: uid(),
        productId,
        type: "lista",
        delta: -previous,
        resultingQuantity: 0,
        note: "Enviado para a lista de compras",
        createdBy: data.account.id,
        date: Date.now(),
      });
    }
    addProductToList(productId);
    return;
  }
  const addAction = e.target.closest('[data-action="add-list"]');
  if (addAction) {
    openAddProduct();
    return;
  }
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
$("profileButton").onclick = () =>
  $("drawerBackdrop").classList.remove("hidden");
$("closeDrawer").onclick = () => $("drawerBackdrop").classList.add("hidden");
$("drawerBackdrop").onclick = (e) => {
  if (e.target === $("drawerBackdrop"))
    $("drawerBackdrop").classList.add("hidden");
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
  if (!$("modalBackdrop").classList.contains("hidden")) {
    e.preventDefault();
    closeModal();
    return;
  }
  if (compareMode && $("view-comparador").classList.contains("active")) {
    e.preventDefault();
    compareMode = null;
    renderCompareModes();
  }
});
$("listSearch").oninput = renderList;
$("listSearch").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault();
  if (!$("listSearch").value.trim()) return;
  openAddProduct();
});
$("stockSearch").oninput = renderStock;

/* =====================================================================
   NUVEM: Firebase Authentication + Cloud Firestore
   - Sem login/residência: tudo fica local (localStorage).
   - Com residência: o Firestore é a fonte da verdade. `data` é um espelho
     em memória dos documentos; cada alteração vira escrita granular
     (campo a campo) confirmada pelo servidor.
   ===================================================================== */
const SYNC = [
  { key: "categories" },
  { key: "products" },
  { key: "lists", ignore: ["updatedAt"] },
  { key: "listItems" },
  { key: "stock", idField: "productId", counters: ["quantity"], ignore: ["available"] },
  { key: "stockMovements", appendOnly: true },
  { key: "history", appendOnly: true },
  { key: "purchases", appendOnly: true },
];
const plain = (o) => JSON.parse(JSON.stringify(o));
const isCloud = () => Boolean(cloud.houseId);
const initialOf = (s) => (String(s || "C").trim()[0] || "C").toLocaleUpperCase("pt-BR");

function cloudPending() {
  if (!isCloud()) return 0;
  const n = Object.values(cloud.pend).reduce((s, set) => s + set.size, 0);
  return Math.max(n, cloud.inFlight > 0 ? 1 : 0);
}

/* ---------- carregamento do SDK (sem quebrar o app offline) ---------- */
async function loadFirebase() {
  if (cloud.fb) return cloud.fb;
  if (!cloud.loading) {
    cloud.loading = (async () => {
      const cfg = window.FIREBASE_CONFIG;
      if (!cfg?.apiKey) throw new Error("firebase-config.js sem FIREBASE_CONFIG");
      const mods = window.__compraeFirebase
        ? await window.__compraeFirebase()
        : await Promise.all([
            import(FB_BASE + "firebase-app.js"),
            import(FB_BASE + "firebase-auth.js"),
            import(FB_BASE + "firebase-firestore.js"),
          ]).then(([a, b, c]) => ({ ...a, ...b, ...c }));
      const app = mods.initializeApp(cfg);
      let db;
      try {
        db = mods.initializeFirestore(app, {
          localCache: mods.persistentLocalCache({
            tabManager: mods.persistentMultipleTabManager(),
          }),
        });
      } catch (err) {
        console.warn("Cache offline do Firestore indisponível:", err);
        db = mods.getFirestore(app);
      }
      cloud.auth = mods.getAuth(app);
      cloud.db = db;
      cloud.provider = new mods.GoogleAuthProvider();
      cloud.fb = mods;
      return mods;
    })().catch((err) => {
      cloud.loading = null;
      throw err;
    });
  }
  return cloud.loading;
}

async function initCloud() {
  if (cloud.started) return;
  try {
    await loadFirebase();
  } catch (err) {
    console.warn("Firebase indisponível, seguindo em modo local:", err);
    return;
  }
  cloud.started = true;
  cloud.fb.getRedirectResult(cloud.auth).catch(authError);
  cloud.fb.onAuthStateChanged(cloud.auth, handleAuth);
}

/* ---------- autenticação ---------- */
function authError(err) {
  const code = err?.code || "";
  const msg =
    {
      "auth/popup-closed-by-user": "Login cancelado.",
      "auth/cancelled-popup-request": "Login cancelado.",
      "auth/network-request-failed": "Falha de rede. Verifique a conexão e tente de novo.",
      "auth/unauthorized-domain":
        "Este endereço não está autorizado no Firebase (Authentication > Configurações > Domínios autorizados).",
      "auth/operation-not-allowed": "O login com Google não está ativado no Firebase.",
      "auth/user-disabled": "Esta conta foi desativada.",
      "auth/too-many-requests": "Muitas tentativas. Aguarde um pouco e tente de novo.",
    }[code] || `Não foi possível entrar${code ? " (" + code + ")" : ""}.`;
  toast(msg);
}

async function signIn() {
  if (!isOnline()) return toast("Conecte-se à internet para entrar");
  try {
    await loadFirebase();
    await initCloud();
  } catch {
    return toast("Não foi possível carregar o login. Verifique a conexão.");
  }
  try {
    await cloud.fb.signInWithPopup(cloud.auth, cloud.provider);
  } catch (err) {
    if (
      err?.code === "auth/popup-blocked" ||
      err?.code === "auth/operation-not-supported-in-this-environment"
    ) {
      try {
        await cloud.fb.signInWithRedirect(cloud.auth, cloud.provider);
      } catch (e2) {
        authError(e2);
      }
    } else authError(err);
  }
}

async function signOutUser() {
  try {
    await cloud.fb.signOut(cloud.auth);
    toast("Você saiu da conta");
  } catch (err) {
    toast("Não foi possível sair. Tente novamente.");
  }
}

function handleAuth(user) {
  stopMembership();
  if (!user) {
    cloud.user = null;
    cloud.account = null;
    cloud.invite = null;
    if (isCloud()) leaveCloud();
    updateConnectionUI();
    render();
    refreshOpenPage();
    return;
  }
  cloud.user = user;
  cloud.account = {
    id: user.uid,
    name: user.displayName || user.email || "Você",
    email: user.email || "",
    provider: "google",
    photoURL: user.photoURL || "",
  };
  watchMembership(user);
  updateConnectionUI();
  render();
  refreshOpenPage();
}

/* ---------- residência atual ---------- */
function stopMembership() {
  cloud.memberUnsub?.();
  cloud.memberUnsub = null;
}

function watchMembership(user) {
  const f = cloud.fb;
  const q = f.query(
    f.collection(cloud.db, "houses"),
    f.where("memberUids", "array-contains", user.uid),
  );
  cloud.memberUnsub = f.onSnapshot(
    q,
    (snap) => {
      if (cloud.creating) return;
      if (!snap.docs.length) {
        if (snap.metadata.fromCache && isOnline()) return; // aguarda o servidor
        if (isCloud()) {
          leaveCloud();
          toast("Você não faz mais parte desta residência");
        }
        checkInvite(user);
        return;
      }
      cloud.invite = null;
      if (cloud.houseId !== snap.docs[0].id) enterHouse(snap.docs[0].id);
    },
    (err) => {
      console.warn("Membership:", err.code);
      cloud.error = err.code;
      updateConnectionUI();
    },
  );
}

async function checkInvite(user) {
  try {
    const f = cloud.fb;
    const email = (user.email || "").toLowerCase();
    if (!email) return;
    const snap = await f.getDoc(f.doc(cloud.db, "invites", email));
    const prev = cloud.invite;
    cloud.invite = snap.exists() ? { id: snap.id, ...snap.data() } : null;
    if (JSON.stringify(prev) !== JSON.stringify(cloud.invite)) {
      if (cloud.invite && cloud.invite.houseId !== prev?.houseId)
        toast(`Você foi convidado para ${cloud.invite.houseName || "uma residência"}`);
      refreshOpenPage();
    }
  } catch (err) {
    console.warn("Convite:", err?.code);
  }
}

function blankCloudData() {
  return {
    version: 2,
    house: { id: cloud.houseId, name: "", ownerId: null, members: [], invites: [] },
    account: cloud.account,
    categories: [],
    products: [],
    lists: [
      {
        id: "default-list",
        name: "Lista principal",
        items: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    activeListId: "default-list",
    stock: [],
    stockMovements: [],
    history: [],
    purchases: [],
    syncQueue: [],
    lastSyncAt: null,
    settings: { ...defaultData.settings },
  };
}

function stopHouseListeners() {
  cloud.unsubs.forEach((u) => u());
  cloud.unsubs = [];
  cloud.invUnsub?.();
  cloud.invUnsub = null;
}

function enterHouse(houseId) {
  stopHouseListeners();
  closeModal();
  const f = cloud.fb;
  const db = cloud.db;
  cloud.houseId = houseId;
  cloud.ready = false;
  cloud.firstKeys = new Set();
  cloud.houseDoc = null;
  cloud.members = [];
  cloud.invites = [];
  cloud.listsFromServer = false;
  cloud.docs = {};
  cloud.pend = {};
  for (const s of SYNC) {
    cloud.docs[s.key] = new Map();
    cloud.pend[s.key] = new Set();
  }
  data = blankCloudData();
  render();
  updateConnectionUI();

  const meta = { includeMetadataChanges: true };
  cloud.unsubs.push(
    f.onSnapshot(
      f.doc(db, "houses", houseId),
      meta,
      (snap) => {
        if (!snap.exists()) return;
        cloud.houseDoc = snap.data();
        markFirst("house");
        applyCloudHouse();
      },
      onListenError,
    ),
  );
  for (const spec of SYNC) {
    cloud.unsubs.push(
      f.onSnapshot(
        f.collection(db, "houses", houseId, spec.key),
        meta,
        (snap) => {
          const map = new Map();
          const pend = new Set();
          snap.docs.forEach((d) => {
            const obj = { ...d.data() };
            obj[spec.idField || "id"] = d.id;
            map.set(d.id, obj);
            if (d.metadata.hasPendingWrites) pend.add(d.id);
          });
          cloud.docs[spec.key] = map;
          cloud.pend[spec.key] = pend;
          if (spec.key === "lists" && !snap.metadata.fromCache) cloud.listsFromServer = true;
          applyCloudDocs();
          markFirst(spec.key);
          scheduleRender();
        },
        onListenError,
      ),
    );
  }
  cloud.unsubs.push(
    f.onSnapshot(
      f.collection(db, "houses", houseId, "members"),
      (snap) => {
        cloud.members = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        markFirst("members");
        applyCloudHouse();
      },
      onListenError,
    ),
  );
}

function markFirst(key) {
  cloud.firstKeys.add(key);
  if (!cloud.ready && cloud.firstKeys.size === SYNC.length + 2) {
    cloud.ready = true;
    applyCloudDocs();
    applyCloudHouse();
    if (cloud.listsFromServer && !cloud.docs.lists.size) pushChanges();
    retryPendingUpload();
    updateConnectionUI();
    scheduleRender();
  }
}

function scheduleRender() {
  if (cloud.renderTimer) return;
  cloud.renderTimer = setTimeout(() => {
    cloud.renderTimer = null;
    if (!isCloud()) return;
    render();
    updateConnectionUI();
    refreshOpenPage();
  }, 0);
}

function leaveCloud() {
  if (!cloud.houseId) return;
  stopHouseListeners();
  cloud.houseId = null;
  cloud.ready = false;
  cloud.houseDoc = null;
  cloud.members = [];
  cloud.invites = [];
  cloud.inFlight = 0;
  closeModal();
  data = loadData();
  render();
  updateConnectionUI();
}

function onListenError(err) {
  console.warn("Firestore:", err?.code, err?.message);
  if (err?.code === "permission-denied" && cloud.houseId) {
    recheckMembership();
  } else {
    cloud.error = err?.code || "erro";
    updateConnectionUI();
  }
}

async function recheckMembership() {
  if (cloud.rechecking || !cloud.user) return;
  cloud.rechecking = true;
  try {
    const f = cloud.fb;
    const snap = await f.getDocs(
      f.query(
        f.collection(cloud.db, "houses"),
        f.where("memberUids", "array-contains", cloud.user.uid),
      ),
    );
    if (cloud.houseId && !snap.docs.some((d) => d.id === cloud.houseId)) {
      leaveCloud();
      toast("Você não faz mais parte desta residência");
      checkInvite(cloud.user);
    }
  } catch {
    /* offline: mantém o estado atual */
  } finally {
    cloud.rechecking = false;
  }
}

/* ---------- espelho: Firestore -> data ---------- */
function reconcile(target, next, idOf, keep = []) {
  const byId = new Map(target.map((o) => [idOf(o), o]));
  const out = next.map((n) => {
    const ex = byId.get(idOf(n));
    if (!ex) return n;
    for (const k of Object.keys(ex)) if (!(k in n) && !keep.includes(k)) delete ex[k];
    Object.assign(ex, n);
    return ex;
  });
  target.splice(0, target.length, ...out);
}

function applyCloudDocs() {
  if (!isCloud()) return;
  const D = cloud.docs;
  const vals = (k) => [...D[k].values()];
  reconcile(
    data.categories,
    vals("categories").sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(b.name)),
    (c) => c.id,
  );
  reconcile(
    data.products,
    vals("products"),
    (p) => p.id,
  );
  reconcile(data.lists, vals("lists").map((l) => ({ ...l })), (l) => l.id, ["items"]);
  if (!data.lists.length)
    data.lists.push({
      id: "default-list",
      name: "Lista principal",
      items: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  for (const l of data.lists) {
    if (!Array.isArray(l.items)) l.items = [];
    const items = vals("listItems")
      .filter((i) => i.listId === l.id)
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || String(a.id).localeCompare(String(b.id)));
    reconcile(l.items, items, (i) => i.id);
  }
  if (!data.lists.some((l) => l.id === data.activeListId)) data.activeListId = data.lists[0].id;
  reconcile(
    data.stock,
    vals("stock").map((s) => ({ ...s, available: Number(s.quantity) > 0 })),
    (s) => s.productId,
  );
  reconcile(data.stockMovements, vals("stockMovements").sort((a, b) => (a.date ?? 0) - (b.date ?? 0)), (m) => m.id);
  reconcile(data.history, vals("history").sort((a, b) => (a.date ?? 0) - (b.date ?? 0)), (h) => h.id);
  reconcile(data.purchases, vals("purchases").sort((a, b) => (a.date ?? 0) - (b.date ?? 0)), (p) => p.id);
}

function applyCloudHouse() {
  if (!isCloud() || !cloud.houseDoc) return;
  const h = cloud.houseDoc;
  data.house.id = cloud.houseId;
  data.house.name = h.name || "";
  data.house.ownerId = h.adminUid;
  data.house.members = cloud.members
    .map((m) => ({
      id: m.uid || m.id,
      name: m.name || m.email || "Membro",
      email: m.email || "",
      role: (m.uid || m.id) === h.adminUid ? "admin" : "member",
      active: true,
      addedAt: m.addedAt,
    }))
    .sort((a, b) => (a.role === "admin" ? -1 : 0) - (b.role === "admin" ? -1 : 0) || a.name.localeCompare(b.name));
  data.house.invites = cloud.invites;
  Object.assign(data.settings, { ...defaultData.settings, ...(h.settings || {}) });
  syncInviteListener();
  scheduleRender();
}

function syncInviteListener() {
  const isAdm = cloud.houseDoc?.adminUid === cloud.user?.uid;
  if (!isAdm) {
    if (cloud.invUnsub) {
      cloud.invUnsub();
      cloud.invUnsub = null;
    }
    cloud.invites = [];
    data.house.invites = [];
    return;
  }
  if (cloud.invUnsub) return;
  const f = cloud.fb;
  cloud.invUnsub = f.onSnapshot(
    f.query(f.collection(cloud.db, "invites"), f.where("houseId", "==", cloud.houseId)),
    (snap) => {
      cloud.invites = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (isCloud()) data.house.invites = cloud.invites;
      scheduleRender();
    },
    (err) => console.warn("Convites:", err?.code),
  );
}

/* ---------- envio: data -> Firestore (granular, confirmado) ---------- */
function collectDocs(d, ownerUid = null) {
  const fix = (o) => {
    const c = plain(o);
    if (ownerUid)
      for (const k of ["createdBy", "addedBy", "recordedBy"])
        if (c[k] === "local-owner") c[k] = ownerUid;
    return c;
  };
  const out = {};
  out.categories = new Map(
    d.categories.map((c, i) => {
      c.id = c.id || catId(c.name);
      return [c.id, { ...fix(c), order: i }];
    }),
  );
  out.products = new Map(d.products.map((p) => [p.id, fix(p)]));
  out.lists = new Map(
    d.lists.map((l) => [
      l.id,
      { id: l.id, name: l.name, createdAt: l.createdAt || Date.now(), updatedAt: l.updatedAt || Date.now() },
    ]),
  );
  out.listItems = new Map(
    d.lists.flatMap((l) => l.items.map((i) => [i.id, { ...fix(i), listId: l.id }])),
  );
  out.stock = new Map(
    d.stock.map((s) => [
      s.productId,
      { productId: s.productId, quantity: Number(s.quantity) || 0, available: Number(s.quantity) > 0, updatedAt: s.updatedAt || Date.now() },
    ]),
  );
  out.stockMovements = new Map(d.stockMovements.map((m) => [m.id, fix(m)]));
  out.history = new Map(d.history.map((h) => [h.id, fix(h)]));
  out.purchases = new Map(d.purchases.map((p) => [p.id, fix(p)]));
  return out;
}

function diffFields(old, nw, spec) {
  const f = cloud.fb;
  const ign = ["id", ...(spec.ignore || [])];
  const fields = {};
  let n = 0;
  for (const k of Object.keys(nw)) {
    if (ign.includes(k)) continue;
    if (JSON.stringify(old[k]) !== JSON.stringify(nw[k])) {
      const counter =
        spec.counters?.includes(k) && typeof nw[k] === "number" && typeof old[k] === "number";
      fields[k] = counter ? f.increment(nw[k] - old[k]) : nw[k];
      n++;
    }
  }
  for (const k of Object.keys(old)) {
    if (ign.includes(k) || k in nw) continue;
    fields[k] = f.deleteField();
    n++;
  }
  return n ? fields : null;
}

function pushChanges() {
  if (!isCloud() || !cloud.ready) return;
  const f = cloud.fb;
  const db = cloud.db;
  const hid = cloud.houseId;
  const cur = collectDocs(data);
  const ops = [];
  const ref = (key, id) => f.doc(db, "houses", hid, key, String(id));

  for (const spec of SYNC) {
    const shadow = cloud.docs[spec.key];
    const now = cur[spec.key];
    for (const [id, obj] of now) {
      const nw = plain(obj);
      const old = shadow.get(id);
      if (!old) {
        ops.push({ t: "set", ref: ref(spec.key, id), data: nw, spec, id, nw });
      } else if (!spec.appendOnly) {
        const fields = diffFields(old, nw, spec);
        if (fields) ops.push({ t: "update", ref: ref(spec.key, id), data: fields, spec, id, nw });
      }
    }
    if (!spec.appendOnly)
      for (const id of shadow.keys())
        if (!now.has(id)) ops.push({ t: "delete", ref: ref(spec.key, id), spec, id });
  }

  const hd = cloud.houseDoc || {};
  const hf = {};
  if (data.house.name && data.house.name !== hd.name) hf.name = data.house.name;
  for (const [k, v] of Object.entries(data.settings))
    if (JSON.stringify((hd.settings || {})[k]) !== JSON.stringify(v)) hf["settings." + k] = v;
  if (Object.keys(hf).length)
    ops.push({ t: "update", ref: f.doc(db, "houses", hid), data: hf, house: true });

  if (!ops.length) return;

  // sombra otimista: evita reenviar a mesma alteração antes do snapshot chegar
  for (const op of ops) {
    if (op.house) {
      cloud.houseDoc = { ...hd, settings: { ...(hd.settings || {}) } };
      if (hf.name) cloud.houseDoc.name = hf.name;
      for (const [k, v] of Object.entries(hf))
        if (k.startsWith("settings.")) cloud.houseDoc.settings[k.slice(9)] = v;
      continue;
    }
    const shadow = cloud.docs[op.spec.key];
    if (op.t === "delete") shadow.delete(op.id);
    else shadow.set(op.id, { ...op.nw });
  }
  commitOps(ops);
}

function commitOps(ops) {
  const f = cloud.fb;
  const SIZE = 400;
  for (let i = 0; i < ops.length; i += SIZE) {
    const batch = f.writeBatch(cloud.db);
    for (const op of ops.slice(i, i + SIZE)) {
      if (op.t === "set") batch.set(op.ref, op.data);
      else if (op.t === "update") batch.update(op.ref, op.data);
      else batch.delete(op.ref);
    }
    cloud.inFlight++;
    batch
      .commit()
      .then(() => {
        cloud.inFlight--;
        cloud.lastSyncAt = Date.now();
        updateConnectionUI();
      })
      .catch((err) => {
        cloud.inFlight--;
        writeFailed(err);
      });
  }
  updateConnectionUI();
}

function writeFailed(err) {
  console.warn("Falha ao gravar:", err?.code, err?.message);
  const code = err?.code || "";
  toast(
    code === "permission-denied"
      ? "Sem permissão para essa alteração"
      : code === "not-found"
        ? "Outro membro alterou este item. Confira e tente de novo."
        : "Não foi possível sincronizar. Tentaremos de novo.",
  );
  updateConnectionUI();
  if (code === "permission-denied") recheckMembership();
}

async function flushSyncQueue(silent = false) {
  if (!isCloud()) return;
  if (!isOnline()) {
    if (!silent) toast("Sem conexão com a internet");
    return;
  }
  const had = cloudPending() > 0;
  try {
    pushChanges();
    await cloud.fb.waitForPendingWrites(cloud.db);
    cloud.lastSyncAt = Date.now();
    if (!silent || had) toast("Tudo sincronizado");
  } catch (err) {
    toast("Falha ao sincronizar. Tentaremos de novo.");
  }
  updateConnectionUI();
}

/* ---------- criar residência (com envio dos dados deste aparelho) ---------- */
async function uploadLocalData(hid, src, existing = null) {
  const f = cloud.fb;
  const db = cloud.db;
  const maps = collectDocs(src, cloud.user.uid);
  const writes = [];
  for (const spec of SYNC)
    for (const [id, obj] of maps[spec.key])
      if (!existing || !existing[spec.key].has(id))
        writes.push([f.doc(db, "houses", hid, spec.key, String(id)), obj]);
  for (let i = 0; i < writes.length; i += 400) {
    const batch = f.writeBatch(db);
    writes.slice(i, i + 400).forEach(([r, o]) => batch.set(r, o));
    await batch.commit();
  }
}

async function retryPendingUpload() {
  try {
    if (localStorage.getItem(UPLOAD_FLAG) !== cloud.houseId) return;
    if (cloud.houseDoc?.adminUid !== cloud.user?.uid) return;
    await uploadLocalData(cloud.houseId, loadData(), cloud.docs);
    localStorage.removeItem(UPLOAD_FLAG);
  } catch (err) {
    console.warn("Reenvio dos dados locais falhou:", err?.code);
  }
}

async function createHouse(name) {
  if (!cloud.user) return toast("Entre com sua conta Google primeiro");
  if (isCloud()) return toast("Você já faz parte de uma residência");
  if (!isOnline()) return toast("Conecte-se à internet para criar a residência");
  name = String(name || "").trim();
  if (!name) return toast("Informe o nome da residência");
  const f = cloud.fb;
  const db = cloud.db;
  const u = cloud.user;
  const src = data; // dados locais deste aparelho
  cloud.creating = true;
  let hid = null;
  try {
    const houseRef = f.doc(f.collection(db, "houses"));
    hid = houseRef.id;
    localStorage.setItem(UPLOAD_FLAG, hid);
    await f.setDoc(houseRef, {
      name,
      adminUid: u.uid,
      memberUids: [u.uid],
      settings: { ...src.settings },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await f.setDoc(f.doc(db, "houses", hid, "members", u.uid), {
      uid: u.uid,
      name: cloud.account.name,
      email: cloud.account.email,
      role: "admin",
      addedAt: Date.now(),
    });
    await uploadLocalData(hid, src);
    localStorage.removeItem(UPLOAD_FLAG);
    cloud.creating = false;
    enterHouse(hid);
    toast("Residência criada");
  } catch (err) {
    cloud.creating = false;
    console.warn("Criar residência:", err?.code, err?.message);
    toast(
      hid
        ? "A residência foi criada, mas o envio dos dados falhou. Ele será refeito ao reabrir o app."
        : "Não foi possível criar a residência.",
    );
    if (hid) enterHouse(hid);
  }
}

/* ---------- membros e convites ---------- */
const myUid = () => cloud.user?.uid;
const amAdmin = () => isCloud() && cloud.houseDoc?.adminUid === myUid();
function needOnline() {
  if (isOnline()) return true;
  toast("Conecte-se à internet para essa ação");
  return false;
}
function cloudError(err) {
  console.warn(err?.code, err?.message);
  toast(
    err?.code === "permission-denied"
      ? "Sem permissão para essa ação"
      : err?.code === "unavailable"
        ? "Sem conexão com o servidor"
        : "Não foi possível concluir a ação.",
  );
}

async function inviteMemberCloud(email) {
  if (!amAdmin() || !needOnline()) return;
  email = String(email || "").trim().toLowerCase();
  if (email === (cloud.user.email || "").toLowerCase()) return toast("Esse é o seu próprio e-mail");
  if (data.house.members.some((m) => (m.email || "").toLowerCase() === email))
    return toast("Essa pessoa já é membro");
  if (data.house.invites.some((i) => i.email === email)) return toast("Convite já enviado");
  const f = cloud.fb;
  try {
    await f.setDoc(f.doc(cloud.db, "invites", email), {
      email,
      houseId: cloud.houseId,
      houseName: data.house.name,
      invitedBy: myUid(),
      invitedByName: cloud.account.name,
      createdAt: Date.now(),
    });
    toast("Convite registrado");
  } catch (err) {
    cloudError(err);
  }
}

async function cancelInviteCloud(id) {
  if (!amAdmin() || !needOnline()) return;
  try {
    await cloud.fb.deleteDoc(cloud.fb.doc(cloud.db, "invites", id));
  } catch (err) {
    cloudError(err);
  }
}

async function acceptInviteCloud() {
  const inv = cloud.invite;
  if (!inv || !cloud.user || !needOnline()) return;
  if (isCloud()) return toast("Você já faz parte de uma residência");
  const f = cloud.fb;
  const db = cloud.db;
  const u = cloud.user;
  try {
    const b = f.writeBatch(db);
    b.update(f.doc(db, "houses", inv.houseId), {
      memberUids: f.arrayUnion(u.uid),
      updatedAt: Date.now(),
    });
    b.set(f.doc(db, "houses", inv.houseId, "members", u.uid), {
      uid: u.uid,
      name: cloud.account.name,
      email: cloud.account.email,
      role: "member",
      addedAt: Date.now(),
    });
    b.delete(f.doc(db, "invites", inv.id));
    await b.commit();
    cloud.invite = null;
    toast("Você entrou na residência");
  } catch (err) {
    cloudError(err);
  }
}

async function declineInviteCloud() {
  const inv = cloud.invite;
  if (!inv || !needOnline()) return;
  try {
    await cloud.fb.deleteDoc(cloud.fb.doc(cloud.db, "invites", inv.id));
    cloud.invite = null;
    refreshOpenPage();
  } catch (err) {
    cloudError(err);
  }
}

async function removeMemberCloud(uid) {
  if (!amAdmin() || !needOnline() || uid === myUid()) return;
  const f = cloud.fb;
  const db = cloud.db;
  try {
    const b = f.writeBatch(db);
    b.update(f.doc(db, "houses", cloud.houseId), {
      memberUids: f.arrayRemove(uid),
      updatedAt: Date.now(),
    });
    b.delete(f.doc(db, "houses", cloud.houseId, "members", uid));
    await b.commit();
    toast("Membro removido. Os dados dele permanecem na residência.");
  } catch (err) {
    cloudError(err);
  }
}

async function transferAdminCloud(uid) {
  if (!amAdmin() || !needOnline() || uid === myUid()) return;
  const f = cloud.fb;
  const db = cloud.db;
  try {
    const b = f.writeBatch(db);
    b.update(f.doc(db, "houses", cloud.houseId), { adminUid: uid, updatedAt: Date.now() });
    b.update(f.doc(db, "houses", cloud.houseId, "members", myUid()), { role: "member" });
    b.update(f.doc(db, "houses", cloud.houseId, "members", uid), { role: "admin" });
    await b.commit();
    toast("Administração transferida");
  } catch (err) {
    cloudError(err);
  }
}

async function leaveHouseCloud() {
  if (!isCloud() || !needOnline()) return;
  if (amAdmin()) {
    toast("Transfira a administração para outro membro antes de sair");
    return;
  }
  if (!confirm("Sair desta residência? Os dados dela continuam com os outros membros.")) return;
  const f = cloud.fb;
  const db = cloud.db;
  try {
    const b = f.writeBatch(db);
    b.update(f.doc(db, "houses", cloud.houseId), {
      memberUids: f.arrayRemove(myUid()),
      updatedAt: Date.now(),
    });
    b.delete(f.doc(db, "houses", cloud.houseId, "members", myUid()));
    await b.commit();
  } catch (err) {
    cloudError(err);
  }
}

/* ---------- restaurar backup dentro da residência (mescla, sem apagar) ---------- */
function mergeBackupIntoCloud(r) {
  const sig = (p) => [p.name, p.brand, p.packageSize, p.unit].map(normalize).join("|");
  const idMap = new Map();
  for (const c of r.categories)
    if (!data.categories.some((x) => normalize(x.name) === normalize(c.name)))
      data.categories.push({ ...c, id: c.id || catId(c.name) });
  for (const p of r.products) {
    const same = data.products.find((x) => x.id === p.id);
    const dup = same || data.products.find((x) => sig(x) === sig(p));
    if (dup) {
      idMap.set(p.id, dup.id);
      if (same) Object.assign(same, p);
    } else {
      data.products.push({ ...p });
      idMap.set(p.id, p.id);
    }
  }
  const map = (id) => idMap.get(id) || id;
  const list = getActiveList();
  for (const l of r.lists)
    for (const i of l.items) {
      const pid = map(i.productId);
      if (list.items.some((x) => x.id === i.id || x.productId === pid)) continue;
      list.items.push({ ...i, productId: pid, createdAt: i.createdAt ?? Date.now() });
    }
  for (const s of r.stock) {
    const pid = map(s.productId);
    const ex = data.stock.find((x) => x.productId === pid);
    if (ex) Object.assign(ex, { quantity: s.quantity, available: s.available, updatedAt: Date.now() });
    else data.stock.push({ ...s, productId: pid });
  }
  for (const m of r.stockMovements)
    if (!data.stockMovements.some((x) => x.id === m.id))
      data.stockMovements.push({ ...m, productId: map(m.productId) });
  for (const h of r.history)
    if (!data.history.some((x) => x.id === h.id))
      data.history.push({ ...h, productId: map(h.productId) });
  save();
}

/* ---------- telas (usam apenas componentes visuais já existentes) ---------- */
function refreshOpenPage() {
  if (
    ["residencia", "configuracoes", "backup"].includes(openedPage) &&
    !$("modalBackdrop").classList.contains("hidden")
  )
    openPage(openedPage);
}

function accountPanelHtml() {
  if (cloud.user) {
    return `<div class="panel" style="margin-top:14px">
      <div class="member-card" style="margin-bottom:0">
        <div class="member-avatar">${esc(initialOf(cloud.account.name))}</div>
        <div class="member-info"><strong>${esc(cloud.account.name)}</strong><small>${esc(cloud.account.email)}</small></div>
      </div>
      <button class="danger-button full-button" id="signOutBtn">Sair da conta</button>
    </div>`;
  }
  return `<div class="panel" style="margin-top:14px">
    <div class="settings-row"><div><strong>Conta Google</strong><p>Entre para sincronizar e compartilhar a lista com a sua residência.</p></div></div>
    <button class="primary-button full-button" id="signInBtn">Entrar com Google</button>
  </div>`;
}

function residenceHtml(membersHtml, invitesHtml) {
  const head = `
      <button class="subpage-back" data-back>← Voltar</button>
      <p class="eyebrow">CONTA E RESIDÊNCIA</p>
      <h1>Residência e membros</h1>
      ${accountPanelHtml()}
      <div class="divider"></div>`;
  if (isCloud()) {
    const admin = amAdmin();
    return `${head}
      <form id="houseForm">
        <label class="field">Nome da residência<input name="name" value="${esc(data.house.name)}" required maxlength="60" ${admin ? "" : "disabled"}></label>
        ${admin ? '<button class="primary-button">Salvar nome</button>' : ""}
      </form>
      <div class="divider"></div>
      <h2>Membros</h2>
      ${membersHtml}
      ${
        admin
          ? `<div class="divider"></div>
      <h2>Convidar por e-mail</h2>
      <form id="inviteForm" class="toolbar">
        <input name="email" type="email" required placeholder="email@exemplo.com" class="select-pill">
        <button class="secondary-button" type="submit">Convidar</button>
      </form>
      ${invitesHtml}
      <p class="helper">A pessoa precisa entrar no Compraê com esse e-mail Google para aceitar o convite.</p>`
          : ""
      }
      <div class="divider"></div>
      <button class="danger-button full-button" id="leaveHouseBtn">Sair da residência</button>
      <p class="helper" style="margin-top:10px">Remover um membro não apaga os registros criados por ele: os dados pertencem à residência.</p>`;
  }
  if (cloud.user) {
    const inv = cloud.invite;
    return `${head}
      ${
        inv
          ? `<div class="panel" style="margin-top:14px">
        <strong>Convite recebido</strong>
        <p class="helper">${esc(inv.invitedByName || "Alguém")} convidou você para <strong>${esc(inv.houseName || "uma residência")}</strong>.</p>
        <button class="primary-button full-button" id="acceptInviteBtn">Entrar na residência</button>
        <button class="text-button" id="declineInviteBtn">Recusar convite</button>
        <p class="helper">Ao entrar, você passa a ver os dados da residência. Os dados deste aparelho continuam guardados nele.</p>
      </div><div class="divider"></div>`
          : ""
      }
      <h2>Criar residência</h2>
      <form id="createHouseForm">
        <label class="field">Nome da residência<input name="name" value="${esc(data.house.name)}" required maxlength="60"></label>
        <button class="primary-button full-button">Criar residência</button>
      </form>
      <p class="helper" style="margin-top:10px">Os produtos, listas, estoque e histórico deste aparelho serão enviados para a residência e ficarão disponíveis para todos os membros.</p>`;
  }
  return `${head}
      <form id="houseForm">
        <label class="field">Nome da residência<input name="name" value="${esc(data.house.name)}" required></label>
        <button class="primary-button">Salvar nome</button>
      </form>
      <div class="divider"></div>
      <h2>Membros</h2>
      ${membersHtml}`;
}

// ---------- histórico mensal e índice da casa ----------
let historyMonth = null;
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
    const qty = Number(h.quantity);
    const price = Number(h.unitPrice);
    if (!Number.isFinite(qty) || !Number.isFinite(price)) continue;
    const m = get(monthKeyOf(h.date));
    m.spend += qty * price;
    const mp = Number(h.measurePrice);
    if (h.measureUnit && Number.isFinite(mp)) {
      const key = `${h.productId}|${h.measureUnit}`;
      const cur = m.measured.get(key) || { q: 0, qp: 0, spend: 0 };
      cur.q += qty;
      cur.qp += qty * mp;
      cur.spend += qty * price;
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
// Mês sem como comparar fica "sem base" (null) e vira a nova base 100 para o mês seguinte.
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

function historyPageHtml() {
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
      const sub = g.items.reduce((s, h) => s + Number(h.quantity) * Number(h.unitPrice), 0);
      return `<div class="page-heading" style="margin:16px 0 4px">
        <strong>${g.date.toLocaleDateString("pt-BR")}${g.store ? " · " + esc(g.store) : ""}</strong>
        <strong>${money(sub)}</strong>
      </div>
      ${g.items
        .map(
          (h) => `<div class="history-row">
        <div>
          <strong>${esc(h.productName || getProduct(h.productId)?.name || "Produto")}</strong>
          <div class="small muted">${esc(formatQty(h.quantity, h.unit))} × ${money(h.unitPrice)}</div>
        </div>
        <strong>${money(Number(h.quantity) * Number(h.unitPrice))}</strong>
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

function confirmClearHistory() {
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
      render();
      toast("Histórico apagado");
    }
  };
}

// Na residência, o histórico é apagado no servidor; a tela se atualiza pelos dados recebidos.
async function clearHistoryCloud() {
  closeModal();
  const f = cloud.fb;
  const db = cloud.db;
  const hid = cloud.houseId;
  const refs = [];
  for (const key of ["history", "purchases"])
    for (const id of cloud.docs[key].keys())
      refs.push(f.doc(db, "houses", hid, key, String(id)));
  try {
    for (let i = 0; i < refs.length; i += 400) {
      const batch = f.writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => batch.delete(r));
      await batch.commit();
    }
    toast("Histórico apagado");
  } catch (err) {
    cloudError(err);
  }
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

function bindCloudPageHandlers() {
  $("capEditBtn")?.addEventListener("click", openCapForm);
  $("clearHistoryBtn")?.addEventListener("click", confirmClearHistory);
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

window.addEventListener("online", () => {
  updateConnectionUI();
  if (!cloud.started) initCloud();
  else flushSyncQueue(true);
});
window.addEventListener("offline", updateConnectionUI);

render();
initCloud();
