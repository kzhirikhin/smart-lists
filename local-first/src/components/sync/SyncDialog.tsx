import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import {
  Modal,
  dangerButton,
  menuItemClass,
  secondaryButton,
  warningClass,
} from "@/components/ui/Dialog";
import { SettingToggle } from "@/components/ui/SettingsToggles";
import type { Database } from "@/data/database";
import type { SpaceInfo, SpacesStore } from "@/data/store";
import { useSpaces } from "@/data/use-spaces";
import toast from "@/lib/toast";
import type { Sync } from "@/sync/engine";

/** Пункт меню настроек. */
export function SyncMenuItem({ onOpen }: { onOpen: () => void }) {
  const t = useTranslations("LocalFirst.sync");
  return (
    <div className="mt-4 flex flex-col border-t border-gray-100 pt-4 dark:border-zinc-700">
      <button type="button" data-testid="sync-open" onClick={onOpen} className={menuItemClass}>
        {t("open")}
      </button>
    </div>
  );
}

export function useSyncSnapshot(sync: Sync) {
  return useSyncExternalStore(sync.subscribe, sync.get);
}

/**
 * Окно «Синхронизация»: переключатель у каждого пространства, состояние и
 * пауза на этом устройстве. Выключение стирает копию на сервере, поэтому
 * только оно спрашивает подтверждение.
 */
export function SyncDialog({
  db,
  spacesStore,
  sync,
  onClose,
}: {
  db: Database;
  spacesStore: SpacesStore;
  sync: Sync;
  onClose: () => void;
}) {
  const t = useTranslations("LocalFirst.sync");
  const spacesT = useTranslations("Spaces");
  const { spaces } = useSpaces(db, spacesStore);
  const { mode, paused, status } = useSyncSnapshot(sync);
  const [busy, setBusy] = useState(false);
  const [turningOff, setTurningOff] = useState<SpaceInfo | null>(null);
  const displayName = (space: SpaceInfo) => space.name ?? spacesT("defaultName");

  async function setSynced(space: SpaceInfo, synced: boolean) {
    setBusy(true);
    const saved = await sync.setSynced(space.id, synced).catch(() => false);
    if (!saved) toast.error(t("saveFailed"));
    setTurningOff(null);
    setBusy(false);
  }

  if (turningOff) {
    return (
      <Modal testId="sync-off-dialog" title={t("offTitle", { name: displayName(turningOff) })} onClose={() => setTurningOff(null)}>
        <p className="text-sm text-gray-600 dark:text-zinc-400">{t("offBody")}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-testid="sync-off-cancel" onClick={() => setTurningOff(null)} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button
            type="button"
            data-testid="sync-off-confirm"
            disabled={busy}
            onClick={() => void setSynced(turningOff, false)}
            className={dangerButton}
          >
            {t("offConfirm")}
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal testId="sync-dialog" title={t("open")} onClose={onClose}>
      <p className="text-sm text-gray-600 dark:text-zinc-400">{t("intro")}</p>
      <div className="mt-4 flex flex-col gap-3">
        {spaces?.map((space) => (
          <SettingToggle
            key={space.id}
            testId="sync-space"
            id={space.id}
            label={displayName(space)}
            checked={space.synced}
            // На паузе переключать нечего: сервер об этом не узнал бы.
            disabled={busy || paused || mode === "checking"}
            onChange={() => (space.synced ? setTurningOff(space) : void setSynced(space, true))}
          />
        ))}
      </div>
      {mode !== "off" && (
        <div className="mt-4 flex flex-col gap-3 border-t border-gray-100 pt-4 dark:border-zinc-700">
          <SettingToggle testId="sync-pause" label={t("pause")} checked={paused} onChange={() => sync.setPaused(!paused)} />
          {status !== "off" && (
            <p data-testid="sync-status" data-status={status} role="status" className="text-sm text-gray-600 dark:text-zinc-400">
              {t(`status.${status}`)}
            </p>
          )}
          {status === "refused" && (
            <div className={warningClass}>
              <p>{t("codeHint")}</p>
              <code data-testid="sync-code" className="mt-2 block font-mono text-xs break-all select-all">
                {sync.serverCode}
              </code>
            </div>
          )}
        </div>
      )}
      <p className="mt-4 text-sm text-gray-500 dark:text-zinc-400">{t("otherDevice")}</p>
      <div className="mt-5 flex justify-end">
        <button type="button" data-testid="sync-close" onClick={onClose} className={secondaryButton}>
          {t("close")}
        </button>
      </div>
    </Modal>
  );
}
