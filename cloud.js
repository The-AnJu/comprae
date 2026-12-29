// Nuvem: Firebase Authentication + Cloud Firestore
// Sem login/residência: tudo fica local (localStorage).
// Com residência: o Firestore é a fonte da verdade; `data` é um espelho em memória.

import { catId, esc, initialOf, isOnline, normalize, plain, toast } from "./utils.js";
import {
  FB_BASE,
  UPLOAD_FLAG,
  amAdmin,
  cloud,
  cloudPending,
  data,
  defaultData,
  getActiveList,
  isCloud,
  loadData,
  makeList,
  myUid,
  normalizeStates,
  productSignature,
  registerCloudHooks,
  save,
  setData,
  updateConnectionUI,
} from "./state.js";
import { closeModal } from "./ui.js";
import { checkNewPurchasesNotification } from "./notifications.js";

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

let uiHooks = {
  render: () => {},
  refreshOpenPage: () => {},
};
export function registerCloudUIHooks(hooks) {
  uiHooks = { ...uiHooks, ...hooks };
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

export async function initCloud() {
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

export async function signIn() {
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

export async function signOutUser() {
  try {
    await cloud.fb.signOut(cloud.auth);
    toast("Você saiu da conta");
  } catch {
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
    uiHooks.render();
    uiHooks.refreshOpenPage();
    return;
  }
  cloud.user = user;
  cloud.account = {
    id: user.uid,
    name: user.displayName || user.email || "Você",
    email: user.email || "",
    provider: "google",
  };
  watchMembership(user);
  updateConnectionUI();
  uiHooks.render();
  uiHooks.refreshOpenPage();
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
        if (snap.metadata.fromCache && isOnline()) return;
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
      updateConnectionUI();
    },
  );
}

export async function checkInvite(user) {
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
      uiHooks.refreshOpenPage();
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
    lists: [makeList()],
    activeListId: "default-list",
    stock: [],
    stockMovements: [],
    history: [],
    purchases: [],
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
  setData(blankCloudData());
  uiHooks.render();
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
          if (spec.key === "purchases" && cloud.ready) checkNewPurchasesNotification();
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
    const cleaned = normalizeStates();
    if (cleaned || (cloud.listsFromServer && !cloud.docs.lists.size)) pushChanges();
    checkNewPurchasesNotification();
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
    uiHooks.render();
    updateConnectionUI();
    uiHooks.refreshOpenPage();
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
  setData(loadData());
  uiHooks.render();
  updateConnectionUI();
}

function onListenError(err) {
  console.warn("Firestore:", err?.code, err?.message);
  if (err?.code === "permission-denied" && cloud.houseId) {
    recheckMembership();
  } else {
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
  reconcile(data.products, vals("products"), (p) => p.id);
  reconcile(data.lists, vals("lists").map((l) => ({ ...l })), (l) => l.id, ["items"]);
  if (!data.lists.length) data.lists.push(makeList());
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

export async function flushSyncQueue(silent = false) {
  if (!isCloud()) return;
  if (!isOnline()) {
    if (!silent) toast("Sem conexão com a internet");
    return;
  }
  const had = cloudPending() > 0;
  try {
    pushChanges();
    await cloud.fb.waitForPendingWrites(cloud.db);
    if (!silent || had) toast("Tudo sincronizado");
  } catch {
    toast("Falha ao sincronizar. Tentaremos de novo.");
  }
  updateConnectionUI();
}

/* ---------- criar residência ---------- */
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

export async function createHouse(name) {
  if (cloud.creating) return;
  if (!cloud.user) return toast("Entre com sua conta Google primeiro");
  if (isCloud()) return toast("Você já faz parte de uma residência");
  if (!isOnline()) return toast("Conecte-se à internet para criar a residência");
  name = String(name || "").trim();
  if (!name) return toast("Informe o nome da residência");
  const f = cloud.fb;
  const db = cloud.db;
  const u = cloud.user;
  const src = data;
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

export async function inviteMemberCloud(email) {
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

export async function cancelInviteCloud(id) {
  if (!amAdmin() || !needOnline()) return;
  try {
    await cloud.fb.deleteDoc(cloud.fb.doc(cloud.db, "invites", id));
  } catch (err) {
    cloudError(err);
  }
}

export async function acceptInviteCloud() {
  const inv = cloud.invite;
  if (!inv || !cloud.user || !needOnline() || cloud.accepting) return;
  if (isCloud()) return toast("Você já faz parte de uma residência");
  cloud.accepting = true;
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
  } finally {
    cloud.accepting = false;
  }
}

export async function declineInviteCloud() {
  const inv = cloud.invite;
  if (!inv || !needOnline()) return;
  try {
    await cloud.fb.deleteDoc(cloud.fb.doc(cloud.db, "invites", inv.id));
    cloud.invite = null;
    uiHooks.refreshOpenPage();
  } catch (err) {
    cloudError(err);
  }
}

export async function removeMemberCloud(uid) {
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

export async function transferAdminCloud(uid) {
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

export async function leaveHouseCloud() {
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

/* ---------- restaurar backup na residência (reaproveita productSignature) ---------- */
export function mergeBackupIntoCloud(r) {
  const idMap = new Map();
  for (const c of r.categories)
    if (!data.categories.some((x) => normalize(x.name) === normalize(c.name)))
      data.categories.push({ ...c, id: c.id || catId(c.name) });
  for (const p of r.products) {
    const same = data.products.find((x) => x.id === p.id);
    const dup = same || data.products.find((x) => productSignature(x) === productSignature(p));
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
  for (const p of r.purchases || [])
    if (!data.purchases.some((x) => x.id === p.id))
      data.purchases.push({ ...p });
  save();
}

export async function clearHistoryCloud() {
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

/* ---------- HTML de conta e residência ---------- */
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

export function residenceHtml(membersHtml, invitesHtml) {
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
        <label class="field">Nome da residência<input name="name" value="${esc(data.house.name)}" required maxlength="60"></label>
        <button class="primary-button">Salvar nome</button>
      </form>
      <div class="divider"></div>
      <h2>Membros</h2>
      ${membersHtml}`;
}

// Registra os hooks no state.js sem criar importação circular
registerCloudHooks({ pushChanges, applyCloudDocs });
