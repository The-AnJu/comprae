// Exportação, validação e restauração de backup JSON

import { toast } from "./utils.js";
import { amAdmin, data, isCloud, migrateLegacy, save, setData } from "./state.js";
import { closeModal } from "./ui.js";

export function exportBackup() {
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

export function importBackup(e, { onRestored, mergeBackupIntoCloud }) {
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
        onRestored();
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
      setData(restored);
      save();
      closeModal();
      onRestored();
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
