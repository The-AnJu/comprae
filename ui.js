// Helpers de modal, foco e página aberta

import { $ } from "./utils.js";

let openedPage = null;
let modalReturnFocus = null;

export const getOpenedPage = () => openedPage;
export const setOpenedPage = (page) => {
  openedPage = page;
};
export const isModalOpen = () => !$("modalBackdrop").classList.contains("hidden");

export function openModal(title, html) {
  if (!isModalOpen()) modalReturnFocus = document.activeElement;
  openedPage = null;
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("modalBackdrop").classList.remove("hidden");
}

export function closeModal() {
  openedPage = null;
  $("modalBackdrop").classList.add("hidden");
  const back = modalReturnFocus;
  modalReturnFocus = null;
  if (back && back.isConnected && typeof back.focus === "function") back.focus();
}

export function refocusListSearch() {
  if ($("view-lista").classList.contains("active")) $("listSearch").focus();
}
