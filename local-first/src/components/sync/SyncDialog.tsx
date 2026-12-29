import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  Check,
  ChevronRight,
  CirclePause,
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudSync,
  Laptop,
  Link2,
  MonitorSmartphone,
  RefreshCw,
  type LucideIcon,
} from "lucide-react";

import {
  Modal,
  dangerButton,
  linkButton,
  primaryButton,
  secondaryButton,
  warningClass,
} from "@/components/ui/Dialog";
import { MenuButton } from "@/components/ui/Menu";
import { SettingToggle } from "@/components/ui/SettingsToggles";
import type { Database } from "@/data/database";
import type { SpaceInfo, SpacesStore } from "@/data/store";
import { useSpaces } from "@/data/use-spaces";
import toast from "@/lib/toast";
import type { Sync, SyncStatus } from "@/sync/engine";

import { JoinDevice } from "./JoinDevice";
import { OfferDevice } from "./OfferDevice";

/** Пункт меню настроек. Пока синхронизация не включена, состояния у него нет. */
export function SyncMenuItem({ sync, onOpen }: { sync: Sync; onOpen: () => void }) {
  const t = useTranslations("LocalFirst.sync");
  const { mode, paused } = useSyncSnapshot(sync);
  const state = mode === "on" ? (paused ? "paused" : "on") : "off";
  return (
    <MenuButton
      icon={RefreshCw}
      label={t("open")}
      hint={state === "off" ? undefined : t(state === "paused" ? "menuPaused" : "menuOn")}
      data-testid="sync-open"
      data-state={state}
      onClick={onOpen}
    />
  );
}

export function useSyncSnapshot(sync: Sync) {
  return useSyncExternalStore(sync.subscribe, sync.get);
}

type View = "main" | "choose" | "confirmOff" | "offer" | "join";

/**
 * Окно «Синхронизация». Пока она выключена, оно спрашивает одно: начать с этого
 * устройства или подключиться к другому. Дальше показывает состояние, выбор
 * пространств и подключение ещё одного устройства.
 *
 * Выбор вступает в силу только по «Сохранить»: случайное нажатие не должно ни
 * отправлять списки на сервер, ни стирать их там. Выключение ещё и
 * переспрашивает, потому что стирает копию на сервере.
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
  const { spaces, refresh } = useSpaces(db, spacesStore);
  const { mode, paused, status } = useSyncSnapshot(sync);
  const [view, setView] = useState<View>("main");
  /** Несохранённый выбор; null — показывается то, что действует сейчас. */
  const [draft, setDraft] = useState<ReadonlySet<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => setView("main");

  if (view === "join") return <JoinDevice db={db} spacesStore={spacesStore} onBack={back} onClose={onClose} />;
  if (view === "offer") return <OfferDevice sync={sync} onBack={back} />;

  const all = spaces ?? [];
  const displayName = (space: SpaceInfo) => space.name ?? spacesT("defaultName");
  const isSelected = (space: SpaceInfo) => (draft ? draft.has(space.id) : space.synced);
  // Пока синхронизация выключена, отметки в реестре ничего не значат.
  const turningOn = all.filter((space) => isSelected(space) && (mode === "off" || !space.synced));
  const turningOff = all.filter((space) => !isSelected(space) && space.synced);

  async function apply() {
    setBusy(true);
    let saved = true;
    // Сначала включение: не останься включённым ни одного пространства, сервер
    // стёр бы всё, хотя человек лишь заменил одно другим.
    for (const { id } of turningOn) saved = (await sync.setSynced(id, true).catch(() => false)) && saved;
    for (const { id } of turningOff) saved = (await sync.setSynced(id, false).catch(() => false)) && saved;
    if (!saved) toast.error(t("saveFailed"));
    await refresh();
    setDraft(null);
    back();
    setBusy(false);
  }

  const cancelChoice = () => {
    setDraft(null);
    back();
  };

  if (view === "confirmOff") {
    return (
      <Modal testId="sync-off-dialog" title={t("offTitle")} onClose={back}>
        <ul data-testid="sync-off-spaces" className="mb-3 list-disc pl-5 text-sm [overflow-wrap:anywhere]">
          {turningOff.map((space) => (
            <li key={space.id}>{displayName(space)}</li>
          ))}
        </ul>
        <p className={mutedText}>{t("offBody")}</p>
        <Footer>
          <button type="button" data-testid="sync-off-cancel" onClick={back} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button type="button" data-testid="sync-off-confirm" disabled={busy} onClick={() => void apply()} className={dangerButton}>
            {t("offConfirm")}
          </button>
        </Footer>
      </Modal>
    );
  }

  const choice = (disabled: boolean) => (
    <SpaceChoice
      spaces={all.map((space) => ({ id: space.id, name: displayName(space), selected: isSelected(space) }))}
      disabled={disabled}
      onChange={setDraft}
    />
  );

  if (view === "choose") {
    return (
      <Modal testId="sync-choose-dialog" title={t("chooseTitle")} onClose={cancelChoice}>
        {choice(busy)}
        <Footer>
          <button type="button" data-testid="sync-cancel" onClick={cancelChoice} className={secondaryButton}>
            {t("cancel")}
          </button>
          <button
            type="button"
            data-testid="sync-save"
            disabled={busy || turningOn.length === 0}
            onClick={() => void apply()}
            className={primaryButton}
          >
            {t("save")}
          </button>
        </Footer>
      </Modal>
    );
  }

  if (mode === "off") {
    return (
      <Modal testId="sync-dialog" title={t("open")} onClose={onClose}>
        <p className={mutedText}>{t("intro")}</p>
        <div className="mt-4 flex flex-col gap-3">
          <Way
            testId="sync-start"
            icon={Laptop}
            title={t("startTitle")}
            hint={t("startHint")}
            onClick={() => {
              const [first] = all;
              setDraft(new Set(first ? [first.id] : []));
              setView("choose");
            }}
          />
          <Way testId="sync-join" icon={Link2} title={t("joinTitle")} hint={t("joinHint")} onClick={() => setView("join")} />
        </div>
        <Footer>
          <button type="button" data-testid="sync-close" onClick={onClose} className={secondaryButton}>
            {t("close")}
          </button>
        </Footer>
      </Modal>
    );
  }

  const isChanged = turningOn.length + turningOff.length > 0;
  return (
    <Modal testId="sync-dialog" title={t("open")} onClose={onClose}>
      {status !== "off" && <StatusLine status={status} />}
      {status === "refused" && <Refused serverCode={sync.serverCode} onJoin={() => setView("join")} />}
      {/* На паузе выбирать нечего: сервер об этом не узнал бы. */}
      {choice(busy || paused || mode === "checking")}
      <div className="mt-4 border-t border-gray-100 pt-4 dark:border-zinc-700">
        <SettingToggle testId="sync-pause" label={t("pause")} checked={paused} onChange={() => sync.setPaused(!paused)} />
      </div>
      {mode === "on" && status !== "refused" && (
        <button
          type="button"
          data-testid="sync-offer"
          disabled={paused}
          onClick={() => setView("offer")}
          className={`${secondaryButton} mt-4 flex w-full items-center justify-center gap-2`}
        >
          <MonitorSmartphone size={16} aria-hidden />
          {t("offerOpen")}
        </button>
      )}
      <Footer>
        {isChanged ? (
          <>
            <button type="button" data-testid="sync-cancel" onClick={cancelChoice} className={secondaryButton}>
              {t("cancel")}
            </button>
            <button
              type="button"
              data-testid="sync-save"
              disabled={busy}
              // Пока сервер не принял устройство, стирать там нечего.
              onClick={() => (turningOff.length > 0 && mode === "on" ? setView("confirmOff") : void apply())}
              className={primaryButton}
            >
              {t("save")}
            </button>
          </>
        ) : (
          <button type="button" data-testid="sync-close" onClick={onClose} className={secondaryButton}>
            {t("close")}
          </button>
        )}
      </Footer>
    </Modal>
  );
}

const mutedText = "text-sm text-gray-600 dark:text-zinc-400";

function Footer({ children }: { children: ReactNode }) {
  return <div className="mt-5 flex justify-end gap-2">{children}</div>;
}

function Way({
  testId,
  icon: Icon,
  title,
  hint,
  onClick,
}: {
  testId: string;
  icon: LucideIcon;
  title: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-lg border border-gray-200 p-3 text-left transition hover:bg-gray-50 dark:border-zinc-600 dark:hover:bg-zinc-700/50"
    >
      <Icon size={22} aria-hidden className="shrink-0 text-gray-500 dark:text-zinc-300" />
      <span className="flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-sm text-gray-500 dark:text-zinc-400">{hint}</span>
      </span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-gray-400 dark:text-zinc-500" />
    </button>
  );
}

function SpaceChoice({
  spaces,
  disabled,
  onChange,
}: {
  spaces: { id: string; name: string; selected: boolean }[];
  disabled: boolean;
  onChange: (selected: ReadonlySet<string>) => void;
}) {
  const t = useTranslations("LocalFirst.sync");
  const allSelected = spaces.every((space) => space.selected);
  const selectedIds = (among: typeof spaces) => new Set(among.filter((space) => space.selected).map((space) => space.id));
  return (
    <fieldset disabled={disabled} className="disabled:opacity-60">
      <legend className="sr-only">{t("spaces")}</legend>
      <div className="mb-1 flex items-center justify-between gap-3">
        <span aria-hidden className="text-sm font-medium">
          {t("spaces")}
        </span>
        <button
          type="button"
          data-testid="sync-toggle-all"
          onClick={() => onChange(selectedIds(spaces.map((space) => ({ ...space, selected: !allSelected }))))}
          className={linkButton}
        >
          {allSelected ? t("clearAll") : t("selectAll")}
        </button>
      </div>
      {spaces.map(({ id, name, selected }) => (
        <label key={id} className="flex items-center gap-3 py-1.5 text-sm">
          <span className="relative h-5 w-5 shrink-0">
            <input
              type="checkbox"
              data-testid="sync-space"
              data-id={id}
              checked={selected}
              onChange={() => onChange(selectedIds(spaces.map((space) => (space.id === id ? { ...space, selected: !selected } : space))))}
              className="peer block h-5 w-5 appearance-none rounded border border-gray-300 checked:border-gray-900 checked:bg-gray-900 dark:border-zinc-500 dark:checked:border-zinc-100 dark:checked:bg-zinc-100"
            />
            <Check
              size={14}
              strokeWidth={3}
              aria-hidden
              className="pointer-events-none absolute inset-0 m-auto hidden text-white peer-checked:block dark:text-zinc-900"
            />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        </label>
      ))}
      <p className="mt-2 text-sm text-gray-500 dark:text-zinc-400">{t("unselectedHint")}</p>
    </fieldset>
  );
}

const STATUS_ICONS: Record<Exclude<SyncStatus, "off">, { icon: LucideIcon; className: string }> = {
  synced: { icon: CloudCheck, className: "text-emerald-600 dark:text-emerald-400" },
  syncing: { icon: CloudSync, className: "text-gray-500 dark:text-zinc-400" },
  paused: { icon: CirclePause, className: "text-gray-500 dark:text-zinc-400" },
  offline: { icon: CloudOff, className: "text-amber-600 dark:text-amber-400" },
  refused: { icon: CloudAlert, className: "text-amber-600 dark:text-amber-400" },
  full: { icon: CloudAlert, className: "text-amber-600 dark:text-amber-400" },
  failed: { icon: CloudAlert, className: "text-amber-600 dark:text-amber-400" },
};

function StatusLine({ status }: { status: Exclude<SyncStatus, "off"> }) {
  const t = useTranslations("LocalFirst.sync");
  const { icon: Icon, className } = STATUS_ICONS[status];
  return (
    <p data-testid="sync-status" data-status={status} role="status" className="mb-4 flex items-start gap-2 text-sm">
      <Icon size={18} aria-hidden className={`mt-px shrink-0 ${className}`} />
      {t(`status.${status}`)}
    </p>
  );
}

/**
 * Сервер не знает эту фразу. Почти всегда это значит, что списки уже есть на
 * другом устройстве; настройка своего сервера нужна один раз и спрятана.
 */
function Refused({ serverCode, onJoin }: { serverCode: string; onJoin: () => void }) {
  const t = useTranslations("LocalFirst.sync");
  const [showCode, setShowCode] = useState(false);
  return (
    <div className={`${warningClass} mb-4`}>
      <p>{t("refusedHint")}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" data-testid="sync-refused-join" onClick={onJoin} className="font-medium underline underline-offset-4">
          {t("joinTitle")}
        </button>
        {!showCode && (
          <button type="button" data-testid="sync-own-server" onClick={() => setShowCode(true)} className="underline underline-offset-4 opacity-75">
            {t("ownServer")}
          </button>
        )}
      </div>
      {showCode && (
        <>
          <p className="mt-3">{t("codeHint")}</p>
          <code data-testid="sync-code" className="mt-1 block font-mono text-xs break-all select-all">
            {serverCode}
          </code>
        </>
      )}
    </div>
  );
}
