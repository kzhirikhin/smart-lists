import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { collectBackup } from "@/backup/service";
import { Modal, inputClass, linkButton, primaryButton, secondaryButton, warningClass } from "@/components/ui/Dialog";
import type { Database } from "@/data/database";
import { findSync, joinSync, type FindSyncError, type SyncSource } from "@/data/session";
import type { SpacesStore } from "@/data/store";
import toast from "@/lib/toast";
import { markPhraseVerified, parsePhrase } from "@/security/phrase";
import { parseCode } from "@/sync/pairing";

type JoinError = FindSyncError | "codeFormat" | "phraseFormat";

/**
 * Подключение к другому устройству: обычно по коду с него, а если его нет под
 * рукой — по 24 словам. Списки этого устройства заменяются.
 */
export function JoinDevice({
  db,
  spacesStore,
  onBack,
  onClose,
}: {
  db: Database;
  spacesStore: SpacesStore;
  onBack: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("LocalFirst.sync");
  const [byPhrase, setByPhrase] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<JoinError | null>(null);
  const hasLists = useHasLists(db, spacesStore);

  function readSource(): SyncSource | JoinError {
    if (byPhrase) {
      const mnemonic = parsePhrase(text);
      return mnemonic ? { mnemonic } : "phraseFormat";
    }
    const code = parseCode(text);
    return code ? { code } : "codeFormat";
  }

  async function join() {
    const source = readSource();
    if (typeof source === "string") return setError(source);
    setError(null);
    setBusy(true);
    const found = await findSync(source);
    if ("error" in found) {
      setBusy(false);
      return setError(found.error);
    }
    // Окно закрывается сразу: на время замены базы вкладка показывает загрузку.
    onClose();
    const joined = await joinSync(found.mnemonic);
    if (!joined) return;
    // Слова человек только что ввёл сам — значит, они у него записаны.
    if (byPhrase) markPhraseVerified(joined.appOwner.id);
    toast.success(t("join.joined"));
  }

  return (
    <Modal testId="sync-join-dialog" title={t("join.title")} onClose={busy ? () => undefined : onBack}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void join();
        }}
      >
        <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{byPhrase ? t("join.phraseHint") : t("join.hint")}</p>
        {byPhrase ? (
          <textarea
            key="phrase"
            data-testid="sync-join-phrase"
            aria-label={t("join.phraseLabel")}
            rows={4}
            autoFocus
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            value={text}
            onChange={(event) => setText(event.target.value)}
            className={`${inputClass} font-mono`}
          />
        ) : (
          <input
            key="code"
            data-testid="sync-join-code"
            aria-label={t("join.codeLabel")}
            placeholder="XXXX-XXXX-XX"
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            disabled={busy}
            value={text}
            onChange={(event) => setText(event.target.value.toUpperCase())}
            className={`${inputClass} text-center font-mono text-lg! tracking-wider`}
          />
        )}
        {error && (
          <p role="alert" data-testid="sync-join-error" data-error={error} className="mt-3 text-sm text-red-600 dark:text-red-400">
            {t(`join.errors.${error}`)}
          </p>
        )}
        {hasLists && (
          <p data-testid="sync-join-warning" className={`${warningClass} mt-3`}>
            {t("join.replaceWarning")}
          </p>
        )}
        <button
          type="button"
          data-testid="sync-join-switch"
          disabled={busy}
          onClick={() => {
            setByPhrase(!byPhrase);
            setText("");
            setError(null);
          }}
          className={`${linkButton} mt-4 text-left`}
        >
          {byPhrase ? t("join.useCode") : t("join.usePhrase")}
        </button>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-testid="sync-join-back" disabled={busy} onClick={onBack} className={secondaryButton}>
            {t("back")}
          </button>
          <button type="submit" data-testid="sync-join-submit" disabled={busy || !text.trim()} className={primaryButton}>
            {busy ? t("join.working") : t("join.submit")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Есть ли здесь что терять, считая корзину. */
function useHasLists(db: Database, spacesStore: SpacesStore): boolean {
  const [hasLists, setHasLists] = useState(false);
  useEffect(() => {
    let active = true;
    collectBackup(db, spacesStore).then(
      ({ spaces }) => active && setHasLists(spaces.some((space) => space.lists.length > 0)),
      // Не прочиталось — предупреждаем на всякий случай.
      () => active && setHasLists(true),
    );
    return () => {
      active = false;
    };
  }, [db, spacesStore]);
  return hasLists;
}
