import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { Modal, primaryButton, secondaryButton } from "@/components/ui/Dialog";
import toast from "@/lib/toast";
import type { Pairing, Sync } from "@/sync/engine";
import { formatCode } from "@/sync/pairing";

const POLL_MS = 2_000;

/** Сколько осталось, как `4:52`. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const secondsLeft = (pairing: Pairing) => Math.max(0, Math.ceil((pairing.expiresAt - Date.now()) / 1_000));

/**
 * Код для второго устройства. Он действует, пока открыто это окно: закрыли —
 * сервер забывает зашифрованную фразу, не дожидаясь конца срока.
 */
export function OfferDevice({ sync, onBack }: { sync: Sync; onBack: () => void }) {
  const t = useTranslations("LocalFirst.sync");
  const [attempt, setAttempt] = useState(0);
  return (
    <Modal testId="sync-offer-dialog" title={t("offer.title")} onClose={onBack}>
      {/* key: новый код — новое состояние, без остатков прежнего. */}
      <Code key={attempt} sync={sync} onBack={onBack} onAgain={() => setAttempt((n) => n + 1)} />
    </Modal>
  );
}

function Code({ sync, onBack, onAgain }: { sync: Sync; onBack: () => void; onAgain: () => void }) {
  const t = useTranslations("LocalFirst.sync");
  const [pairing, setPairing] = useState<Pairing | "failed" | null>(null);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    let active = true;
    let shown: Pairing | null = null;
    sync.offerPairing().then(
      (created) => {
        if (!active) return void created.cancel();
        shown = created;
        setLeft(secondsLeft(created));
        setPairing(created);
      },
      () => active && setPairing("failed"),
    );
    return () => {
      active = false;
      void shown?.cancel();
    };
  }, [sync]);

  useEffect(() => {
    if (pairing === null || pairing === "failed") return;
    const countdown = window.setInterval(() => setLeft(secondsLeft(pairing)), 1_000);
    const poll = window.setInterval(() => {
      if (secondsLeft(pairing) === 0) return;
      void pairing.isWaiting().then(
        (waiting) => {
          if (waiting || secondsLeft(pairing) === 0) return;
          window.clearInterval(poll);
          toast.success(t("offer.used"));
          onBack();
        },
        // Нет связи — код ещё может действовать, спросим в следующий раз.
        () => undefined,
      );
    }, POLL_MS);
    return () => {
      window.clearInterval(countdown);
      window.clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- таймеры живут столько же, сколько код
  }, [pairing]);

  const failed = pairing === "failed";
  const expired = pairing !== null && !failed && left === 0;
  return (
    <>
      {failed ? (
        <p role="alert" data-testid="sync-offer-failed" className="text-sm text-red-600 dark:text-red-400">
          {t("offer.failed")}
        </p>
      ) : (
        <>
          <p className="text-sm text-gray-600 dark:text-zinc-400">{t("offer.hint")}</p>
          <p
            data-testid="sync-offer-code"
            data-ready={pairing !== null}
            className={`my-5 flex h-16 items-center justify-center rounded-lg bg-gray-100 text-center dark:bg-zinc-900 ${
              pairing === null
                ? "text-sm text-gray-500 dark:text-zinc-400"
                : `font-mono text-2xl font-semibold tracking-wider ${expired ? "text-gray-400 line-through dark:text-zinc-500" : ""}`
            }`}
          >
            {pairing === null ? t("offer.preparing") : formatCode(pairing.code)}
          </p>
          <p data-testid="sync-offer-note" className="min-h-10 text-sm text-gray-600 dark:text-zinc-400">
            {pairing !== null && (expired ? t("offer.expired") : t("offer.note", { time: clock(left) }))}
          </p>
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" data-testid="sync-offer-cancel" onClick={onBack} className={secondaryButton}>
          {t("cancel")}
        </button>
        {(failed || expired) && (
          <button type="button" data-testid="sync-offer-again" onClick={onAgain} className={primaryButton}>
            {failed ? t("offer.retry") : t("offer.again")}
          </button>
        )}
      </div>
    </>
  );
}
