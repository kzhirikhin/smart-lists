import { useState } from "react";
import { useTranslations } from "use-intl";

import type { Database } from "@/data/database";
import { dismissPasskeyOffer, isPasskeyOfferDismissed, supportsPasskeys } from "@/security/phrase";

/**
 * Предложение защитить данные passkey при первом запуске. «Не сейчас»
 * скрывает его насовсем: включить защиту можно в настройках.
 */
export function PasskeyOffer({ db, onAccept }: { db: Database; onAccept: () => void }) {
  const t = useTranslations("LocalFirst.security");
  const [hidden, setHidden] = useState(() => isPasskeyOfferDismissed() || !supportsPasskeys());
  if (hidden || db.protection === "passkey") return null;
  return (
    <div
      data-testid="passkey-offer"
      className="mb-6 flex flex-col gap-3 rounded-xl border border-gray-100 bg-white p-4 text-sm shadow-sm sm:flex-row sm:items-center sm:justify-between dark:border-zinc-700 dark:bg-zinc-900"
    >
      <p className="text-gray-700 dark:text-zinc-300">{t("offerText")}</p>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          data-testid="passkey-offer-dismiss"
          onClick={() => {
            dismissPasskeyOffer();
            setHidden(true);
          }}
          className="rounded-md px-3 py-1.5 text-gray-500 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          {t("offerLater")}
        </button>
        <button
          type="button"
          data-testid="passkey-offer-accept"
          onClick={onAccept}
          className="rounded-md bg-gray-900 px-3 py-1.5 text-white hover:bg-gray-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          {t("offerAccept")}
        </button>
      </div>
    </div>
  );
}
