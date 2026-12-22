import { useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";
import type { PasskeyAuth } from "@evolu/web";

import { unlockSession } from "@/data/session";
import { dangerButton, primaryButton, secondaryButton, warningClass } from "@/components/ui/Dialog";
import { passkeyErrorKey } from "./passkey-errors";

/**
 * Экран «Разблокировать» при запуске, когда данные защищены passkey. Запрос
 * passkey — только по кнопке: Safari и другие браузеры разрешают его лишь в
 * ответ на действие человека.
 *
 * Если passkey потерян, остаётся сброс защиты: ключ устройства забывается,
 * приложение стартует без защиты и пустым, а данные возвращает фраза
 * восстановления — база владельца остаётся на устройстве.
 */
export function LockScreen({ auth }: { auth: PasskeyAuth }) {
  const t = useTranslations("LocalFirst.security");
  const state = useSyncExternalStore(auth.state.subscribe, auth.state.get);
  const [confirmReset, setConfirmReset] = useState(false);

  const working = state.type === "Unlocking" || state.type === "StartingOver" || state.type === "Unlocked";
  const canUnlock = state.type === "Locked" || state.type === "Failed";

  async function reset() {
    await auth.startOver({ confirm: () => true });
    if (auth.state.get().type === "Locked") window.location.reload();
  }

  return (
    <section
      data-testid="lock-screen"
      data-state={state.type}
      className="mx-auto mt-10 flex max-w-sm flex-col items-center gap-4 rounded-2xl border border-gray-100 bg-white p-6 text-center shadow-sm dark:border-zinc-700 dark:bg-zinc-900"
    >
      <h2 className="text-lg font-semibold">{t("lockTitle")}</h2>
      <p className="text-sm text-gray-600 dark:text-zinc-400">{t("lockHint")}</p>
      {state.type === "Failed" && (
        <p role="alert" data-testid="unlock-error" data-error={state.error.type} className="text-sm text-red-600 dark:text-red-400">
          {t(`passkeyErrors.${passkeyErrorKey(state.error)}`)}
        </p>
      )}
      <button
        type="button"
        data-testid="unlock-button"
        disabled={!canUnlock}
        onClick={() => void unlockSession()}
        className={primaryButton}
      >
        {working ? t("working") : t("unlock")}
      </button>
      {state.type === "Failed" && state.canStartOver && !confirmReset && (
        <button type="button" data-testid="unlock-reset" onClick={() => setConfirmReset(true)} className="text-sm text-gray-500 underline dark:text-zinc-400">
          {t("resetOpen")}
        </button>
      )}
      {confirmReset && (
        <div className="flex flex-col gap-3">
          <p data-testid="unlock-reset-warning" className={`${warningClass} text-left`}>
            {t("resetWarning")}
          </p>
          <div className="flex justify-center gap-2">
            <button type="button" onClick={() => setConfirmReset(false)} className={secondaryButton}>
              {t("cancel")}
            </button>
            <button
              type="button"
              data-testid="unlock-reset-confirm"
              disabled={state.type !== "Failed"}
              onClick={() => void reset()}
              className={dangerButton}
            >
              {t("resetConfirm")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
