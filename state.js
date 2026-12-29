// Estado central, constantes, migração e invariantes de produto

import { $, catId, isOnline, normalize, parsePackage, pkgText, toast, uid } from "./utils.js";

export const FB_BASE = "https://www.gstatic.com/firebasejs/11.0.0/";
export const UPLOAD_FLAG = "comprae_upload_pendente";
export const DB_KEY = "comprae_data_v2";
export const LEGACY_KEY = "comprae_data_v1";

export const DEFAULT_CATEGORIES = [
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

// Todo campo opcional tem uma chave em data.settings (padrão true: campo visível).
export const OPTIONAL_SETTINGS = [
  ["showBrand", "Mostrar marca", "Exibir o campo Marca nos formulários e nas listas.", "settingBrand"],
  ["showNotes", "Mostrar observações", "Exibir observações nos cadastros e nos itens da lista.", "settingNotes"],
  ["showCategory", "Mostrar categoria", "Exibir Categoria e Subcategoria nos formulários.", "settingCategory"],
  ["showCap", "Mostrar teto de gasto", "Mostra um limite de gasto na lista de compras.", "settingCap"],
];

export const makeList = (items = []) => ({
  id: "default-list",
  name: "Lista principal",
  items,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});

export const defaultData = {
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
  lists: [makeList()],
  activeListId: "default-list",
  stock: [],
  stockMovements: [],
  history: [],
  purchases: [],
  settings: {
    showNotes: true,
    showBrand: true,
    showCategory: true,
    showCap: false,
    capValue: null,
  },
};

export const cloud = {
  fb: null, auth: null, db: null, provider: null, loading: null, started: false,
  user: null, account: null, invite: null, memberUnsub: null, creating: false,
  houseId: null, houseDoc: null, ready: false, firstKeys: new Set(),
  docs: {}, pend: {}, members: [], invites: [], unsubs: [], invUnsub: null,
  inFlight: 0, listsFromServer: false, renderTimer: null,
  rechecking: false, accepting: false,
};

export const isCloud = () => Boolean(cloud.houseId);
export const myUid = () => cloud.user?.uid;
export const amAdmin = () => isCloud() && cloud.houseDoc?.adminUid === myUid();

export function cloudPending() {
  if (!isCloud()) return 0;
  const n = Object.values(cloud.pend).reduce((s, set) => s + set.size, 0);
  return Math.max(n, cloud.inFlight > 0 ? 1 : 0);
}

// Migração: embalagem antiga em texto ("600 ml") vira packageSize (número) + packageUnit.
// Texto que não dá para ler fica guardado em packageNote, sem apagar nada.
export function migratePackage(p) {
  if (typeof p.packageSize === "number" && p.packageUnit) return {};
  if (p.packageSize === null || p.packageSize === undefined || p.packageSize === "") {
    return { packageSize: null, packageUnit: null };
  }
  const pkg = parsePackage(p.packageSize);
  if (pkg.packageSize) return pkg;
  return { packageSize: null, packageUnit: null, packageNote: String(p.packageSize) };
}

export function migrateLegacy(raw) {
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
      .map((p) => ({ ...p, archived: Boolean(p.archived), ...migratePackage(p) }));
  }
  if (!Array.isArray(merged.lists) || !merged.lists.length) {
    const legacyItems = Array.isArray(raw.list) ? raw.list : [];
    merged.lists = [makeList(legacyItems)];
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

export function loadData() {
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

export let data = loadData();
export function setData(next) {
  data = next;
}

export let selection = { view: null, ids: new Set() };
export function setSelection(next) {
  selection = next;
}

// Hooks registrados por cloud.js para evitar importação circular
let cloudHooks = {
  pushChanges: () => {},
  applyCloudDocs: () => {},
};
export function registerCloudHooks(hooks) {
  cloudHooks = { ...cloudHooks, ...hooks };
}

export function syncState() {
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

export function updateConnectionUI() {
  const st = syncState();
  const dot = $("connDot");
  if (dot) {
    dot.className = "status-dot " + st.cls;
    dot.title = st.short;
  }
  const dDot = $("drawerStatusDot"),
    dText = $("drawerStatusText");
  if (dDot && dText) {
    dDot.className = "status-dot " + st.cls;
    dText.textContent = st.text;
  }
}

export function save() {
  if (isCloud()) {
    if (!cloud.ready) {
      toast("Carregando os dados da residência. Tente novamente em instantes.");
      cloudHooks.applyCloudDocs();
      return;
    }
    normalizeStates();
    cloudHooks.pushChanges();
    updateConnectionUI();
    return;
  }
  normalizeStates();
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(data));
  } catch (err) {
    console.error("Falha ao salvar localmente", err);
    toast("Não foi possível salvar neste dispositivo");
  }
  updateConnectionUI();
}

export const categoryNames = () => data.categories.map((c) => c.name);
export const getProduct = (id) => data.products.find((p) => p.id === id);
export function getActiveList() {
  let list = data.lists.find((l) => l.id === data.activeListId);
  if (!list) {
    list = data.lists[0];
    data.activeListId = list.id;
  }
  return list;
}
export const stockRecord = (productId) =>
  data.stock.find((s) => s.productId === productId);

export const newListItem = (productId, addedBy, quantity = 1, price = null) => ({
  id: uid(),
  productId,
  quantity,
  checked: false,
  createdAt: Date.now(),
  price,
  note: "",
  addedBy,
});

// Fonte única de verdade por ID: cada produto está em um só estado.
// Prioridade: arquivado > lista > estoque > nenhum.
export function productStateIn(d, productId) {
  const p = d.products.find((x) => x.id === productId);
  if (!p) return null;
  if (p.archived) return "archived";
  const active = d.lists.find((l) => l.id === d.activeListId) || d.lists[0];
  if (active && active.items.some((i) => i.productId === productId)) return "list";
  const sr = d.stock.find((x) => x.productId === productId);
  if (sr && sr.available && Number(sr.quantity) > 0) return "stock";
  return "none";
}

// Remove duplicatas e tira o produto dos outros estados. Altera d no lugar.
export function normalizeStateData(d, makeId = uid, now = Date.now) {
  const archived = new Set(d.products.filter((p) => p.archived).map((p) => p.id));
  const active = d.lists.find((l) => l.id === d.activeListId) || d.lists[0];
  const inList = new Set();
  for (const list of [active, ...d.lists.filter((l) => l !== active)]) {
    list.items = list.items.filter((i) => {
      if (!i || archived.has(i.productId) || inList.has(i.productId)) return false;
      inList.add(i.productId);
      return true;
    });
  }
  const seen = new Set();
  d.stock = d.stock.filter((s) => {
    if (!s || seen.has(s.productId)) return false;
    seen.add(s.productId);
    const qty = Number(s.quantity || 0);
    const leave = (type, note) => {
      if (qty > 0 && s.available) {
        d.stockMovements.push({
          id: makeId(),
          productId: s.productId,
          type,
          delta: -qty,
          resultingQuantity: 0,
          note,
          createdBy: d.account.id,
          date: now(),
        });
      }
      return false;
    };
    if (archived.has(s.productId)) return leave("arquivado", "Produto arquivado");
    if (inList.has(s.productId)) return leave("lista", "Enviado para a lista de compras");
    return Boolean(s.available) && qty > 0;
  });
}

export const productState = (productId) => productStateIn(data, productId);
export const normalizeStates = () => normalizeStateData(data);

export const productSignature = (p) =>
  [
    normalize(p.name),
    normalize(p.brand),
    normalize(pkgText(p)),
    normalize(p.unit),
  ].join("|");

export function findDuplicateProduct(candidate, ignoreId = null) {
  const sig = productSignature(candidate);
  return data.products.find(
    (p) => p.id !== ignoreId && productSignature(p) === sig,
  );
}

export function setProductArchived(id, archived, persist = true) {
  const p = getProduct(id);
  if (!p) return null;
  p.archived = archived;
  p.archivedAt = archived ? Date.now() : null;
  p.updatedAt = Date.now();
  if (persist) save();
  return p;
}

export const brandOf = (p) => (data.settings.showBrand ? p.brand || "" : "");

export function lastPaidPrice(productId) {
  const h = data.history
    .filter((x) => x.productId === productId)
    .sort((a, b) => b.date - a.date)[0];
  return h ? Number(h.unitPrice) : null;
}
