// Notificações locais (opt-in) de compras finalizadas por outros membros da residência.
// 100% client-side (Firestore onSnapshot + Web Notification API + localStorage), sem Cloud Functions.

import { toast } from "./utils.js";
import { cloud, data, isCloud, myUid } from "./state.js";

const PREF_KEY = "comprae_notify_pref";
const SEEN_KEY = "comprae_last_seen_purchase";

let openPurchaseHandler = () => {};
export function registerNotificationHandler(fn) {
  openPurchaseHandler = fn;
}

export function isNotifyEnabled() {
  try {
    return localStorage.getItem(PREF_KEY) === "1";
  } catch {
    return false;
  }
}

function setNotifyPref(on) {
  try {
    localStorage.setItem(PREF_KEY, on ? "1" : "0");
  } catch {}
}

function readSeenMap() {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function writeSeen(houseId, purchase) {
  if (!houseId || !purchase) return;
  const map = readSeenMap();
  map[houseId] = { id: purchase.id, date: Number(purchase.date) || 0 };
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(map));
  } catch {}
}

function getLatestPurchase() {
  if (!data.purchases.length) return null;
  return [...data.purchases].sort(
    (a, b) => (Number(b.date) || 0) - (Number(a.date) || 0) || String(b.id).localeCompare(String(a.id)),
  )[0];
}

// Marca a compra mais recente atual como já vista (evita disparar compras antigas ao ativar)
export function markLatestPurchaseSeen() {
  if (!isCloud()) return;
  const latest = getLatestPurchase();
  if (latest) writeSeen(cloud.houseId, latest);
  else {
    const map = readSeenMap();
    if (!map[cloud.houseId]) {
      map[cloud.houseId] = { id: "", date: Date.now() };
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify(map));
      } catch {}
    }
  }
}

// Ativa/desativa a preferência local; só solicita permissão ao navegador quando o usuário ativa.
export async function toggleNotifyPref(enabled) {
  setNotifyPref(Boolean(enabled));
  if (!enabled) {
    toast("Notificação desativada");
    return false;
  }
  markLatestPurchaseSeen();
  if (!("Notification" in window)) {
    toast("Notificação ativada (aviso dentro do app)");
    return true;
  }
  if (Notification.permission === "granted") {
    toast("Notificação ativada");
    return true;
  }
  if (Notification.permission === "denied") {
    toast("Permissão bloqueada no navegador; usaremos aviso discreto no app");
    return true;
  }
  try {
    const res = await Notification.requestPermission();
    toast(
      res === "granted"
        ? "Notificação ativada"
        : "Permissão não concedida; usaremos aviso discreto no app",
    );
  } catch {
    toast("Notificação ativada (aviso dentro do app)");
  }
  return true;
}

function memberNameOf(purchase) {
  if (purchase.recordedByName) return purchase.recordedByName;
  const m = data.house.members.find((x) => x.id === purchase.recordedBy);
  return m?.name || "Um membro";
}

function monthKeyOf(ts) {
  const d = new Date(Number(ts) || Date.now());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function showInAppNotice(msg, purchase) {
  let el = document.querySelector(".toast");
  if (el) el.remove();
  el = document.createElement("div");
  el.className = "toast";
  el.style.cursor = "pointer";
  el.textContent = msg;
  el.title = "Toque para ver a compra";
  el.onclick = () => {
    el.remove();
    openPurchaseHandler(purchase);
  };
  document.body.append(el);
  setTimeout(() => {
    if (el.isConnected) el.remove();
  }, 5500);
}

async function displayPurchaseNotification(purchase) {
  const who = memberNameOf(purchase);
  const title = "Compraê";
  const body = `${who} finalizou uma compra. Abra para ver os produtos comprados.`;
  const month = monthKeyOf(purchase.date);
  const url = `./?open=historico&month=${encodeURIComponent(month)}&purchase=${encodeURIComponent(purchase.id)}`;

  if ("Notification" in window && Notification.permission === "granted") {
    try {
      const reg =
        "serviceWorker" in navigator
          ? await navigator.serviceWorker.getRegistration()
          : null;
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          icon: "./icon.svg",
          badge: "./icon.svg",
          tag: `comprae-purchase-${purchase.id}`,
          data: { url, month, purchaseId: purchase.id },
        });
        return;
      }
      const n = new Notification(title, {
        body,
        icon: "./icon.svg",
        tag: `comprae-purchase-${purchase.id}`,
      });
      n.onclick = () => {
        window.focus();
        openPurchaseHandler(purchase);
        n.close();
      };
      return;
    } catch {
      // Fallback para aviso discreto dentro do app
    }
  }
  showInAppNotice(body, purchase);
}

// Verifica compras novas vindas do Firestore e dispara uma única vez por compra
// apenas para outros membros da mesma residência que ativaram "Notificação".
export function checkNewPurchasesNotification() {
  if (!isCloud() || !cloud.ready || !isNotifyEnabled()) return;
  const latest = getLatestPurchase();
  if (!latest) return;

  const map = readSeenMap();
  const seen = map[cloud.houseId];
  if (!seen) {
    // Primeiro carregamento nessa residência: define baseline sem disparar compras antigas
    writeSeen(cloud.houseId, latest);
    return;
  }

  const seenDate = Number(seen.date) || 0;
  const unseen = data.purchases
    .filter((p) => {
      const d = Number(p.date) || 0;
      return d > seenDate || (d === seenDate && p.id !== seen.id);
    })
    .sort((a, b) => (Number(a.date) || 0) - (Number(b.date) || 0));

  if (!unseen.length) return;

  // Avança o ponteiro imediatamente para nunca repetir o mesmo aviso
  writeSeen(cloud.houseId, unseen.at(-1));

  const uid = myUid();
  const fromOthers = unseen.filter((p) => p.recordedBy && p.recordedBy !== uid);
  if (!fromOthers.length) return;

  displayPurchaseNotification(fromOthers.at(-1));
}
