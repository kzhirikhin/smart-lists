import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import { Modal, dangerButton, secondaryButton } from "@/components/ui/Dialog";
import { isSaving, subscribeSaving } from "@/data/lists-api";
import type { SpaceInfo, SpacesStore } from "@/data/store";
import toast from "@/lib/toast";

/**
 * Подтверждение очистки истории пространства. Пока идёт перенос, окно не
 * закрывается и перекрывает списки: правка в это время не попала бы в копию.
 */
export default function ClearHistoryDialog({
  spacesStore,
  space,
  onClose,
}: {
  spacesStore: SpacesStore;
  space: SpaceInfo;
  onClose: () => void;
}) {
  const t = useTranslations("LocalFirst.clearHistory");
  const spacesT = useTranslations("Spaces");
  const saving = useSyncExternalStore(subscribeSaving, isSaving);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"changed" | "failed" | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const result = await spacesStore
      .clearHistory(space.id)
      .catch(() => ({ success: false, error: "storageFailed" }));
    if (result.success || result.error === "erasePending") {
      toast.success(result.success ? t("done") : t("donePending"));
      onClose();
      return;
    }
    setBusy(false);
    setError(result.error === "changedMeanwhile" ? "changed" : "failed");
  };

  return (
    <Modal
      testId="clear-history-dialog"
      title={t("title", { name: space.name ?? spacesT("defaultName") })}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="space-y-4 text-sm text-gray-600 dark:text-zinc-400">
        <p>{t("body")}</p>
        <p>{t("irreversible")}</p>
        {error && (
          <p role="alert" data-testid="clear-history-error" className="text-red-600 dark:text-red-400">
            {t(error)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            data-testid="clear-history-cancel"
            className={secondaryButton}
            disabled={busy}
            onClick={onClose}
          >
            {spacesT("cancel")}
          </button>
          <button
            type="button"
            data-testid="clear-history-confirm"
            className={dangerButton}
            disabled={busy || saving}
            onClick={() => void submit()}
          >
            {busy ? t("working") : t("confirm")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
