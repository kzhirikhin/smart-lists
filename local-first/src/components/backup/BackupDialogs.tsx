import { useState } from "react";
import { useFormatter, useTranslations } from "use-intl";
import { Download, Upload } from "lucide-react";

import { MAX_BACKUP_BYTES, summarizeSpace, type BackupData } from "@/backup/format";
import { MIN_PASSWORD_LENGTH, createBackupFile, inspectBackupFile, openBackupFile } from "@/backup/file";
import { collectBackup, importBackup } from "@/backup/service";
import type { Database } from "@/data/database";
import type { SpacesStore } from "@/data/store";
import { Modal, inputClass, primaryButton, secondaryButton } from "@/components/ui/Dialog";
import { MenuButton, MenuSection } from "@/components/ui/Menu";
import toast from "@/lib/toast";
import { navigate, spacePath } from "@/router";

export type BackupDialogKind = "exportFile" | "importFile";

type Props = {
  kind: BackupDialogKind;
  db: Database;
  spaces: SpacesStore;
  onClose: () => void;
};

/**
 * Резервная копия: выгрузка в файл и загрузка из файла. Формат, шифрование
 * и проверка — в `src/backup/`; здесь только шаги для человека.
 */
export function BackupDialog({ kind, db, spaces, onClose }: Props) {
  return kind === "exportFile" ? (
    <ExportDialog db={db} spaces={spaces} onClose={onClose} />
  ) : (
    <ImportDialog db={db} spaces={spaces} onClose={onClose} />
  );
}

function ErrorLine({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p role="alert" data-testid="backup-error" className="mt-3 text-sm text-red-600 dark:text-red-400">
      {text}
    </p>
  );
}

/** Скачивание файла без сервера: ссылка на Blob, удаляется сразу после клика. */
function download(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ExportDialog({ db, spaces, onClose }: Omit<Props, "kind">) {
  const t = useTranslations("LocalFirst.backup");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [plain, setPlain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!plain) {
      if (password.length < MIN_PASSWORD_LENGTH) return setError(t("passwordTooShort", { min: MIN_PASSWORD_LENGTH }));
      if (password !== repeat) return setError(t("passwordMismatch"));
    }
    setBusy(true);
    try {
      const data = await collectBackup(db, spaces);
      const now = new Date();
      const text = await createBackupFile(data, { password: plain ? null : password, now });
      download(text, `smart-lists-${now.toISOString().slice(0, 10)}${plain ? "-open" : ""}.json`);
      toast.success(t("exported"));
      onClose();
    } catch {
      setError(t("exportFailed"));
      setBusy(false);
    }
  }

  return (
    <Modal testId="backup-export-dialog" title={t("exportTitle")} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="mb-4 text-sm text-gray-600 dark:text-zinc-400">{t("exportHint")}</p>
        {!plain && (
          <div className="flex flex-col gap-2">
            <input
              type="password"
              autoComplete="new-password"
              data-testid="backup-password"
              placeholder={t("password")}
              aria-label={t("password")}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={inputClass}
            />
            <input
              type="password"
              autoComplete="new-password"
              data-testid="backup-password-repeat"
              placeholder={t("passwordRepeat")}
              aria-label={t("passwordRepeat")}
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
              className={inputClass}
            />
            <p className="text-xs text-gray-500 dark:text-zinc-400">{t("passwordHint", { min: MIN_PASSWORD_LENGTH })}</p>
          </div>
        )}
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            data-testid="backup-plain-toggle"
            checked={plain}
            onChange={(event) => setPlain(event.target.checked)}
            className="mt-0.5"
          />
          <span>{t("plain")}</span>
        </label>
        {plain && (
          <p data-testid="backup-plain-warning" className="mt-2 text-sm text-red-600 dark:text-red-400">
            {t("plainWarning")}
          </p>
        )}
        <ErrorLine text={error} />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-testid="backup-cancel" onClick={onClose} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button type="submit" data-testid="backup-export-submit" disabled={busy} className={primaryButton}>
            {busy ? t("working") : t("download")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

type ImportStep =
  | { step: "file" }
  | { step: "password"; text: string }
  | { step: "preview"; data: BackupData; exportedAt: string; selected: boolean[] };

function ImportDialog({ db, spaces, onClose }: Omit<Props, "kind">) {
  const t = useTranslations("LocalFirst.backup");
  const spacesT = useTranslations("Spaces");
  const format = useFormatter();
  const [state, setState] = useState<ImportStep>({ step: "file" });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errorText = (code: string) => (t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.invalidData"));

  const toPreview = (data: BackupData, exportedAt: string) =>
    // Пространства из корзины по умолчанию не отмечены: обычно их не ждут.
    setState({ step: "preview", data, exportedAt, selected: data.spaces.map((space) => space.trashedAt === null) });

  async function pickFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) return setError(errorText("tooLarge"));
    const text = await file.text();
    const inspected = inspectBackupFile(text);
    if (!inspected.ok) return setError(errorText(inspected.error));
    if (inspected.encrypted) return setState({ step: "password", text });
    const opened = await openBackupFile(text, null);
    if (!opened.ok) return setError(errorText(opened.error));
    toPreview(opened.data, opened.exportedAt);
  }

  async function unlock(text: string) {
    setError(null);
    setBusy(true);
    const opened = await openBackupFile(text, password);
    setBusy(false);
    if (!opened.ok) return setError(errorText(opened.error));
    setPassword("");
    toPreview(opened.data, opened.exportedAt);
  }

  async function runImport(data: BackupData, selected: boolean[]) {
    setError(null);
    setBusy(true);
    const chosen = data.spaces.filter((_, index) => selected[index]);
    const result = await importBackup(db, spaces, chosen, spacesT("defaultName"));
    if (!result.ok) {
      setBusy(false);
      return setError(t("importFailed"));
    }
    toast.success(t("imported", { count: result.spaceIds.length }));
    const first = result.spaceIds.find((_, index) => chosen[index]?.trashedAt === null);
    if (first) navigate(spacePath(first));
    onClose();
  }

  return (
    <Modal testId="backup-import-dialog" title={t("importTitle")} onClose={onClose}>
      {state.step === "file" && (
        <>
          <p className="mb-4 text-sm text-gray-600 dark:text-zinc-400">{t("importHint")}</p>
          {/* Родная кнопка выбора файла без оформления выглядит как текст
              «Обзор… Файл не выбран», поэтому поле скрыто, а нажимается
              оформленная подпись. */}
          <label className={`${primaryButton} inline-block cursor-pointer`}>
            {t("chooseFileButton")}
            <input
              type="file"
              accept=".json,application/json"
              data-testid="backup-import-file"
              aria-label={t("chooseFile")}
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Тот же файл после ошибки можно выбрать снова.
                event.target.value = "";
                void pickFile(file);
              }}
              className="sr-only"
            />
          </label>
        </>
      )}
      {state.step === "password" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void unlock(state.text);
          }}
        >
          <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">{t("encryptedHint")}</p>
          <input
            type="password"
            autoComplete="current-password"
            autoFocus
            data-testid="backup-import-password"
            placeholder={t("password")}
            aria-label={t("password")}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={inputClass}
          />
          <div className="mt-4 flex justify-end">
            <button type="submit" data-testid="backup-import-unlock" disabled={busy || !password} className={primaryButton}>
              {busy ? t("working") : t("open")}
            </button>
          </div>
        </form>
      )}
      {state.step === "preview" && (
        <div data-testid="backup-import-preview">
          <p className="mb-3 text-sm text-gray-600 dark:text-zinc-400">
            {t("previewHint", { date: format.dateTime(new Date(state.exportedAt), { dateStyle: "medium", timeStyle: "short" }) })}
          </p>
          <ul className="flex flex-col gap-2">
            {state.data.spaces.map((space, index) => {
              const summary = summarizeSpace(space);
              const name = space.name ?? spacesT("defaultName");
              return (
                <li key={index} data-testid="backup-import-space" data-name={name}>
                  <label className="flex items-start gap-2 rounded-md border border-gray-200 p-2 text-sm dark:border-zinc-700">
                    <input
                      type="checkbox"
                      data-testid="backup-import-space-toggle"
                      checked={state.selected[index] ?? false}
                      onChange={(event) =>
                        setState({
                          ...state,
                          selected: state.selected.map((value, i) => (i === index ? event.target.checked : value)),
                        })
                      }
                      className="mt-0.5"
                    />
                    <span className="min-w-0">
                      <span className="block font-medium">
                        {name}
                        {space.trashedAt !== null && (
                          <span className="ml-1 font-normal text-gray-500 dark:text-zinc-400">{t("inTrash")}</span>
                        )}
                      </span>
                      <span className="block text-xs text-gray-500 dark:text-zinc-400">{t("summary", summary)}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs text-gray-500 dark:text-zinc-400">{t("importAsNew")}</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" data-testid="backup-cancel" onClick={onClose} className={secondaryButton}>
              {t("cancel")}
            </button>
            <button
              type="button"
              data-testid="backup-import-submit"
              disabled={busy || !state.selected.some(Boolean)}
              onClick={() => void runImport(state.data, state.selected)}
              className={primaryButton}
            >
              {busy ? t("working") : t("importSubmit", { count: state.selected.filter(Boolean).length })}
            </button>
          </div>
        </div>
      )}
      <ErrorLine text={error} />
      {state.step !== "preview" && (
        <div className="mt-5 flex justify-end">
          <button type="button" data-testid="backup-cancel" onClick={onClose} className={secondaryButton}>
            {t("cancel")}
          </button>
        </div>
      )}
    </Modal>
  );
}

/** Пункты меню настроек. Диалоги живут выше меню: меню закрывается от клика мимо. */
export function BackupMenuItems({ onOpen, disabled }: { onOpen: (kind: BackupDialogKind) => void; disabled: boolean }) {
  const t = useTranslations("LocalFirst.backup");
  return (
    <MenuSection>
      <MenuButton
        icon={Download}
        label={t("exportOpen")}
        data-testid="backup-export-open"
        disabled={disabled}
        onClick={() => onOpen("exportFile")}
      />
      <MenuButton
        icon={Upload}
        label={t("importOpen")}
        data-testid="backup-import-open"
        disabled={disabled}
        onClick={() => onOpen("importFile")}
      />
    </MenuSection>
  );
}
