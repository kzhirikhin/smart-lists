import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";
import type { PasskeyAuth, PasskeyAuthState } from "@evolu/web";

import {
  createPasskey,
  disablePasskey,
  enablePasskey,
  phraseWords,
  restoreFromPhrase,
  type Database,
  type Protection,
} from "@/data/database";
import { replaceDatabase } from "@/data/session";
import {
  dismissPasskeyOffer,
  isPhraseVerified,
  markPhraseVerified,
  parsePhrase,
  pickCheckPositions,
  wordMatches,
} from "@/security/phrase";
import {
  Modal,
  dangerButton,
  inputClass,
  menuItemClass,
  primaryButton,
  secondaryButton,
  warningClass,
} from "@/components/ui/Dialog";
import toast from "@/lib/toast";
import { currentPersistence, subscribePersistence } from "@/pwa/persistence";
import { passkeyErrorKey } from "./passkey-errors";

/** «overview» — само окно «Защита данных», остальное — его пункты. */
export type SecurityDialogKind = "overview" | "phrase" | "passkey" | "restore";

/** Пункт меню настроек. Окно живёт выше меню: меню закрывается от клика мимо. */
export function SecurityMenuItem({ onOpen, disabled }: { onOpen: () => void; disabled: boolean }) {
  const t = useTranslations("LocalFirst.security");
  return (
    <div className="mt-4 flex flex-col border-t border-gray-100 pt-4 dark:border-zinc-700">
      <button type="button" data-testid="security-open" disabled={disabled} onClick={onOpen} className={menuItemClass}>
        {t("open")}
      </button>
    </div>
  );
}

/**
 * Окно «Защита данных» и его шаги. Отмена шага и проверенная фраза
 * возвращают к списку пунктов, если шаг открыт из него; из предложения на
 * первом запуске шаг открывается сразу, и возвращаться некуда.
 */
export function SecurityDialog({
  initial,
  db,
  onClose,
  onExport,
}: {
  initial: SecurityDialogKind;
  db: Database;
  onClose: () => void;
  onExport: () => void;
}) {
  const t = useTranslations("LocalFirst.security");
  const [step, setStep] = useState(initial);
  const back = initial === "overview" ? () => setStep("overview") : onClose;
  if (step === "overview") {
    return <Overview protection={db.protection} onOpen={setStep} onClose={onClose} onExport={onExport} />;
  }
  if (step === "phrase") {
    return (
      <Modal closeOnBackdrop={false} testId="security-phrase-dialog" title={t("phraseTitle")} onClose={back}>
        <PhraseFlow db={db} onVerified={back} onCancel={back} />
      </Modal>
    );
  }
  if (step === "restore") return <RestoreDialog db={db} onCancel={back} onDone={onClose} />;
  return <PasskeyDialog db={db} onCancel={back} onDone={onClose} />;
}

function Overview({
  protection,
  onOpen,
  onClose,
  onExport,
}: {
  protection: Protection;
  onOpen: (step: SecurityDialogKind) => void;
  onClose: () => void;
  onExport: () => void;
}) {
  const t = useTranslations("LocalFirst.security");
  const backupT = useTranslations("LocalFirst.backup");
  const persistence = useSyncExternalStore(subscribePersistence, currentPersistence, () => null);
  const isOn = protection === "passkey";
  return (
    <Modal testId="security-dialog" title={t("open")} onClose={onClose}>
      {persistence === "not-persisted" && (
        <div data-testid="storage-warning" className={`${warningClass} mb-4 flex flex-col items-start gap-2`}>
          <p>{t("storageWarning")}</p>
          <button type="button" data-testid="storage-warning-export" onClick={onExport} className="font-medium underline underline-offset-2">
            {backupT("exportOpen")}
          </button>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <OverviewItem
          testId="security-passkey-open"
          title={t("passkeyTitle")}
          hint={isOn ? t("passkeyOnHint") : t("passkeyIntro")}
          status={{ value: protection, label: isOn ? t("passkeyOn") : t("passkeyOff") }}
          onClick={() => onOpen("passkey")}
        />
        <OverviewItem testId="security-phrase-open" title={t("phraseTitle")} hint={t("phraseIntro")} onClick={() => onOpen("phrase")} />
        <OverviewItem testId="security-restore-open" title={t("restoreTitle")} hint={t("restoreAbout")} onClick={() => onOpen("restore")} />
      </div>
      <div className="mt-5 flex justify-end">
        <button type="button" data-testid="security-close" onClick={onClose} className={secondaryButton}>
          {t("close")}
        </button>
      </div>
    </Modal>
  );
}

function OverviewItem({
  testId,
  title,
  hint,
  status,
  onClick,
}: {
  testId: string;
  title: string;
  hint: string;
  status?: { value: Protection; label: string };
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-protection={status?.value}
      onClick={onClick}
      className="rounded-lg border border-gray-200 p-3 text-left transition hover:bg-gray-50 dark:border-zinc-700 dark:hover:bg-zinc-700/50"
    >
      <span className="flex items-baseline justify-between gap-3 text-sm font-medium">
        {title}
        {status && <span className="shrink-0 text-xs font-normal text-gray-500 dark:text-zinc-400">{status.label}</span>}
      </span>
      <span className="mt-1 block text-sm text-gray-600 dark:text-zinc-400">{hint}</span>
    </button>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" data-testid="security-error" className="mt-3 text-sm text-red-600 dark:text-red-400">
      {text}
    </p>
  );
}

/**
 * Фраза: сначала предупреждение, слова — только по отдельной кнопке, затем
 * проверка трёх случайных слов. Проверка отмечается для владельца, и только
 * после неё можно включить passkey: потеряв passkey без записанной фразы,
 * человек потерял бы данные.
 */
function PhraseFlow({ db, onVerified, onCancel }: { db: Database; onVerified: () => void; onCancel: () => void }) {
  const t = useTranslations("LocalFirst.security");
  const words = useMemo(() => phraseWords(db), [db]);
  const [step, setStep] = useState<"intro" | "show" | "check">("intro");
  const [positions, setPositions] = useState<number[]>([]);
  const [typed, setTyped] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function startCheck() {
    setPositions(pickCheckPositions(words.length));
    setTyped([]);
    setError(null);
    setStep("check");
  }

  function check() {
    const correct = positions.every((position, index) => wordMatches(words[position] ?? "", typed[index] ?? ""));
    if (!correct) return setError(t("checkFailed"));
    markPhraseVerified(db.appOwner.id);
    toast.success(t("checkPassed"));
    onVerified();
  }

  if (step === "intro") {
    return (
      <div>
        <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("phraseIntro")}</p>
        <p className={warningClass}>{t("phraseWarning")}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-testid="security-cancel" onClick={onCancel} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button type="button" data-testid="phrase-reveal" onClick={() => setStep("show")} className={primaryButton}>
            {t("phraseReveal")}
          </button>
        </div>
      </div>
    );
  }

  if (step === "show") {
    return (
      <div>
        <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("phraseWriteDown")}</p>
        <ol data-testid="phrase-words" className="grid grid-cols-3 gap-x-3 gap-y-1.5 rounded-md border border-gray-200 p-3 font-mono text-sm dark:border-zinc-700">
          {words.map((word, index) => (
            <li key={index} data-testid="phrase-word" className="flex gap-1.5">
              <span className="w-5 text-right text-gray-400 select-none dark:text-zinc-500">{index + 1}</span>
              <span>{word}</span>
            </li>
          ))}
        </ol>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-testid="security-cancel" onClick={onCancel} className={secondaryButton}>
            {t("phraseHide")}
          </button>
          <button type="button" data-testid="phrase-check-start" onClick={startCheck} className={primaryButton}>
            {t("phraseWritten")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        check();
      }}
    >
      <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("checkHint")}</p>
      <div className="flex flex-col gap-2">
        {positions.map((position, index) => (
          <label key={position} className="flex items-center gap-3 text-sm">
            <span className="w-24 shrink-0 text-gray-600 dark:text-zinc-400">{t("checkWord", { number: position + 1 })}</span>
            <input
              data-testid="phrase-check-input"
              data-position={position + 1}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed[index] ?? ""}
              onChange={(event) => {
                const next = [...typed];
                next[index] = event.target.value;
                setTyped(next);
              }}
              className={inputClass}
            />
          </label>
        ))}
      </div>
      <ErrorLine text={error} />
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" data-testid="phrase-show-again" onClick={() => setStep("show")} className={secondaryButton}>
          {t("phraseShowAgain")}
        </button>
        <button type="submit" data-testid="phrase-check-submit" className={primaryButton}>
          {t("checkSubmit")}
        </button>
      </div>
    </form>
  );
}

/** `onDone` — шаг начал замену базы: окно закрывается целиком. */
type StepProps = { onCancel: () => void; onDone: () => void };

const lockedState: PasskeyAuthState = { type: "Locked", hasDeviceSecret: false };
const noopSubscribe = () => () => undefined;

/** Состояние passkey для React; пока объект создаётся — «заперто». */
function usePasskeyState(auth: PasskeyAuth | null): PasskeyAuthState {
  return useSyncExternalStore(
    auth ? auth.state.subscribe : noopSubscribe,
    auth ? auth.state.get : () => lockedState,
  );
}

/**
 * Passkey: включение (после проверки фразы) или отключение. Включение
 * создаёт passkey (запрос менеджера паролей), сразу проверяет, что он отдаёт
 * ключ PRF, и только потом переносит данные под защиту.
 */
function PasskeyDialog({ db, onCancel, onDone }: { db: Database } & StepProps) {
  const t = useTranslations("LocalFirst.security");
  const [verified, setVerified] = useState(() => isPhraseVerified(db.appOwner.id));
  return (
    <Modal closeOnBackdrop={false} testId="security-passkey-dialog" title={t("passkeyTitle")} onClose={onCancel}>
      {db.protection === "passkey" ? (
        <DisablePasskey onCancel={onCancel} onDone={onDone} />
      ) : verified ? (
        <EnablePasskey onCancel={onCancel} onDone={onDone} />
      ) : (
        <div>
          <p data-testid="passkey-needs-phrase" className="mb-4 text-sm text-gray-600 dark:text-zinc-400">
            {t("passkeyNeedsPhrase")}
          </p>
          <PhraseFlow db={db} onVerified={() => setVerified(true)} onCancel={onCancel} />
        </div>
      )}
    </Modal>
  );
}

function EnablePasskey({ onCancel, onDone }: StepProps) {
  const t = useTranslations("LocalFirst.security");
  const [auth, setAuth] = useState<PasskeyAuth | null>(null);
  const [busy, setBusy] = useState(false);
  const state = usePasskeyState(auth);
  const authRef = useRef<PasskeyAuth | null>(null);

  useEffect(() => {
    let active = true;
    void createPasskey().then((created) => {
      if (!active) return void created[Symbol.asyncDispose]();
      authRef.current = created;
      setAuth(created);
    });
    return () => {
      active = false;
      void authRef.current?.[Symbol.asyncDispose]();
      authRef.current = null;
    };
  }, []);

  async function enable() {
    if (!auth || (state.type !== "Locked" && state.type !== "Failed")) return;
    setBusy(true);
    await auth.unlock();
    const result = auth.state.get();
    if (result.type !== "Unlocked") return setBusy(false);
    dismissPasskeyOffer();
    // Диалог закрывается сразу: на время замены базы вкладка показывает загрузку.
    onDone();
    const next = await replaceDatabase((current) => enablePasskey(current, result.secret), { lockOthersFirst: true });
    if (next) toast.success(t("passkeyEnabled"));
  }

  const notPersisted = state.type === "NotPersisted";
  const working = busy || state.type === "Unlocking" || state.type === "StartingOver";
  return (
    <div>
      <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("passkeyIntro")}</p>
      <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("passkeyPrfNote")}</p>
      {notPersisted && <ErrorLine text={t("passkeyNotPersisted")} />}
      {state.type === "Failed" && (
        <p role="alert" data-testid="security-error" data-error={state.error.type} className="mt-3 text-sm text-red-600 dark:text-red-400">
          {t(`passkeyErrors.${passkeyErrorKey(state.error)}`)}
        </p>
      )}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" data-testid="security-cancel" onClick={onCancel} className={secondaryButton}>
          {t("cancel")}
        </button>
        {state.type === "Failed" && state.canStartOver && (
          // Незавершённая настройка помнит созданный ключ и повторяет его; чтобы
          // выбрать другой менеджер паролей, этот ключ нужно забыть. Сохранённой
          // защиты здесь нет, поэтому `confirm` не понадобится.
          <button
            type="button"
            data-testid="passkey-other-provider"
            disabled={working}
            onClick={() => void auth?.startOver({ confirm: () => false })}
            className={secondaryButton}
          >
            {t("passkeyOtherProvider")}
          </button>
        )}
        <button
          type="button"
          data-testid="passkey-enable"
          disabled={!auth || notPersisted || working}
          onClick={() => void enable()}
          className={primaryButton}
        >
          {working ? t("working") : state.type === "Failed" ? t("retry") : t("passkeyEnable")}
        </button>
      </div>
    </div>
  );
}

function DisablePasskey({ onCancel, onDone }: StepProps) {
  const t = useTranslations("LocalFirst.security");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  async function disable() {
    setBusy(true);
    onDone();
    const next = await replaceDatabase(disablePasskey);
    if (next) toast.success(t("passkeyDisabled"));
  }

  return (
    <div>
      <p data-testid="passkey-on" className="mb-3 text-sm text-gray-600 dark:text-zinc-400">
        {t("passkeyOnHint")}
      </p>
      {confirming && <p className={warningClass}>{t("passkeyDisableWarning")}</p>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" data-testid="security-cancel" onClick={onCancel} className={secondaryButton}>
          {t("cancel")}
        </button>
        {confirming ? (
          <button type="button" data-testid="passkey-disable-confirm" disabled={busy} onClick={() => void disable()} className={dangerButton}>
            {busy ? t("working") : t("passkeyDisableConfirm")}
          </button>
        ) : (
          <button type="button" data-testid="passkey-disable" onClick={() => setConfirming(true)} className={secondaryButton}>
            {t("passkeyDisable")}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Восстановление по фразе: данные этого устройства заменяются данными фразы.
 * Пока синхронизации нет, с другого устройства данные так не придут — только
 * то, что под этой фразой уже есть здесь (например, после сброса защиты).
 */
function RestoreDialog({ db, onCancel, onDone }: { db: Database } & StepProps) {
  const t = useTranslations("LocalFirst.security");
  const [text, setText] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function validate() {
    setError(null);
    const mnemonic = parsePhrase(text);
    if (!mnemonic) return setError(t("restoreInvalid"));
    if (mnemonic === db.appOwner.mnemonic) return setError(t("restoreSame"));
    setConfirming(true);
  }

  async function restore() {
    const mnemonic = parsePhrase(text);
    if (!mnemonic) return;
    setBusy(true);
    onDone();
    const next = await replaceDatabase((current) => restoreFromPhrase(current, mnemonic));
    if (!next) return;
    // Фразу человек только что ввёл сам — значит, она у него записана.
    markPhraseVerified(next.appOwner.id);
    toast.success(t("restored"));
  }

  return (
    <Modal closeOnBackdrop={false} testId="security-restore-dialog" title={t("restoreTitle")} onClose={onCancel}>
      <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("restoreHint")}</p>
      <textarea
        data-testid="restore-phrase"
        aria-label={t("restorePhraseLabel")}
        rows={4}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={text}
        disabled={confirming}
        onChange={(event) => setText(event.target.value)}
        className={`${inputClass} font-mono`}
      />
      {confirming && (
        <p data-testid="restore-warning" className={`${warningClass} mt-3`}>
          {t("restoreWarning")}
        </p>
      )}
      <ErrorLine text={error} />
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" data-testid="security-cancel" onClick={onCancel} className={secondaryButton}>
          {t("cancel")}
        </button>
        {confirming ? (
          <button type="button" data-testid="restore-confirm" disabled={busy} onClick={() => void restore()} className={dangerButton}>
            {busy ? t("working") : t("restoreConfirm")}
          </button>
        ) : (
          <button type="button" data-testid="restore-submit" disabled={!text.trim()} onClick={validate} className={primaryButton}>
            {t("restoreSubmit")}
          </button>
        )}
      </div>
    </Modal>
  );
}
