import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { useTranslations } from "use-intl";
import { Trash2 } from "lucide-react";

import HeaderSettings from "@/components/layout/HeaderSettings";
import ListsContainer from "@/components/lists/ListsContainer";
import ListsSkeleton from "@/components/lists/ListsSkeleton";
import { ListsApiProvider } from "@/components/providers/ListsApiProvider";
import SpaceSwitcher from "@/components/spaces/SpaceSwitcher";
import { SettingsProvider } from "@/components/providers/SettingsProvider";
import ScrollToTop from "@/components/ui/ScrollToTop";
import { BackupDialog, BackupMenuItems, type BackupDialogKind } from "@/components/backup/BackupDialogs";
import { AppSettings } from "@/components/pwa/AppSettings";
import { UpdateBanner } from "@/components/pwa/UpdateBanner";
import SettingsToggles from "@/components/ui/SettingsToggles";
import { MenuLink, MenuSection } from "@/components/ui/Menu";
import { Toaster } from "@/components/ui/Toaster";
import { SyncDialog, SyncMenuItem, useSyncSnapshot } from "@/components/sync/SyncDialog";
import type { Database } from "@/data/database";
import { currentSession, startSession, subscribeSession } from "@/data/session";
import { LockScreen } from "@/components/security/LockScreen";
import { PasskeyOffer } from "@/components/security/PasskeyOffer";
import { SecurityDialog, SecurityMenuItem, type SecurityDialogKind } from "@/components/security/SecurityDialogs";
import { createLocalListsApi, isSaving, subscribeSaving, toListData } from "@/data/lists-api";
import {
  createSpaceStore,
  type SpaceInfo,
  type SpacesStore,
  type SpaceStore,
} from "@/data/store";
import { useSpaces } from "@/data/use-spaces";
import type { SpaceView } from "@/data/rules";
import { useSpaceView } from "@/data/use-space-view";
import TrashScreen from "@/components/trash/TrashScreen";
import type { Sync } from "@/sync/engine";
import { isTrashPath, navigate, spaceIdFromPath, spacePath, trashPath, usePathname } from "@/router";

import { LOCALES, LOCALE_NAMES, isLocale, type Locale } from "./locale";
import { readSetting, writeSetting } from "./storage";
import { ThemeToggle } from "./ThemeToggle";

/** Владелец всех списков устройства для компонентов облачной версии. */
const LOCAL_USER_ID = "local";

/** Последнее открытое пространство: в него ведёт адрес без пространства. */
const LAST_SPACE_KEY = "lastSpaceId";

/** Очистка корзины пространства — при первом его открытии во вкладке. */
const purgedSpaces = new Set<string>();
function openSpaceStore(db: Database, space: SpaceInfo): SpaceStore {
  const store = createSpaceStore(db, space);
  if (!purgedSpaces.has(space.id)) {
    purgedSpaces.add(space.id);
    void store.purgeExpired().catch(() => undefined);
  }
  return store;
}

export function LocalHome({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const t = useTranslations("LocalFirst");
  const status = useSyncExternalStore(subscribeSession, currentSession);
  const [backupDialog, setBackupDialog] = useState<BackupDialogKind | null>(null);
  const [securityDialog, setSecurityDialog] = useState<SecurityDialogKind | null>(null);
  const [syncDialog, setSyncDialog] = useState(false);
  const sync = status.state === "ready" ? status.sync : null;
  const saving = useSyncExternalStore(subscribeSaving, isSaving);

  useEffect(() => startSession(), []);

  return (
    <SettingsProvider>
      <main
        className="mx-auto max-w-7xl p-4 sm:p-10"
        data-testid="local-home"
        data-saving={saving}
      >
        <header className="mb-8 flex items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm sm:gap-4 sm:p-5 dark:border-zinc-700 dark:bg-zinc-900 dark:shadow-md dark:shadow-black/40">
          <div className="min-w-0">
            <h1 data-testid="app-title" className="truncate text-lg font-semibold sm:text-xl">
              Smart Lists
            </h1>
            <p data-testid="device-hint" className="truncate text-sm text-gray-400 dark:text-zinc-400">
              {sync ? <SyncHint sync={sync} /> : t("deviceHint")}
            </p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2 sm:gap-4">
            <ThemeToggle />
            <div className="h-5 w-px bg-gray-200 dark:bg-zinc-700" />
            <label htmlFor="locale-select" className="sr-only">
              {t("language")}
            </label>
            <select
              id="locale-select"
              data-testid="locale-select"
              value={locale}
              onChange={(event) => {
                const next = event.target.value;
                if (isLocale(next)) onLocaleChange(next);
              }}
              className="rounded-md border border-gray-200 bg-transparent px-2 py-1 text-sm dark:border-zinc-700"
            >
              {LOCALES.map((option) => (
                <option key={option} value={option}>
                  {LOCALE_NAMES[option]}
                </option>
              ))}
            </select>
            <div className="h-5 w-px bg-gray-200 dark:bg-zinc-700" />
            <HeaderSettings testId="settings-trigger">
              <MenuSection>
                <SettingsToggles />
              </MenuSection>
              <MenuSection>
                {sync && <SyncMenuItem sync={sync} onOpen={() => setSyncDialog(true)} />}
                <SecurityMenuItem onOpen={() => setSecurityDialog("overview")} disabled={status.state !== "ready"} />
                {status.state === "ready" && <TrashMenuItem />}
              </MenuSection>
              <BackupMenuItems onOpen={setBackupDialog} disabled={status.state !== "ready"} />
              <AppSettings />
            </HeaderSettings>
          </div>
        </header>

        {status.state === "opening" && <ListsSkeleton />}
        {status.state === "switching" && (
          <p data-testid="session-switching" role="status" className="fade-enter mt-10 text-center text-sm text-gray-500 dark:text-zinc-400">
            {t("security.switching")}
          </p>
        )}
        {status.state === "locked" && <LockScreen auth={status.auth} />}
        {status.state === "failed" && (
          <p data-testid="storage-error" role="alert" className="text-red-600 dark:text-red-400">
            {t("storageError")}
          </p>
        )}
        {status.state === "ready" && (
          <>
            <PasskeyOffer db={status.db} onAccept={() => setSecurityDialog("passkey")} />
            <ReadyHome key={status.generation} db={status.db} spacesStore={status.spaces} sync={sync} />
          </>
        )}
      </main>
      <ScrollToTop />
      {backupDialog && status.state === "ready" && (
        <BackupDialog
          kind={backupDialog}
          db={status.db}
          spaces={status.spaces}
          onClose={() => setBackupDialog(null)}
        />
      )}
      {securityDialog && status.state === "ready" && (
        <SecurityDialog
          initial={securityDialog}
          db={status.db}
          onClose={() => setSecurityDialog(null)}
          onExport={() => {
            setSecurityDialog(null);
            setBackupDialog("exportFile");
          }}
        />
      )}
      {syncDialog && sync && status.state === "ready" && (
        <SyncDialog db={status.db} spacesStore={status.spaces} sync={sync} onClose={() => setSyncDialog(false)} />
      )}
      <Toaster />
      <UpdateBanner />
    </SettingsProvider>
  );
}

/** Подпись под названием: где лежат списки. */
function SyncHint({ sync }: { sync: Sync }) {
  const t = useTranslations("LocalFirst");
  const { mode, paused } = useSyncSnapshot(sync);
  if (mode !== "on") return t("deviceHint");
  return t(paused ? "sync.hintPaused" : "sync.hintOn");
}

/**
 * Пространство из адреса. Адрес без пространства или с неизвестным id
 * (удалённым, с другого устройства) заменяется на последнее открытое, а
 * если его нет — на основное.
 */
function ReadyHome({ db, spacesStore, sync }: { db: Database; spacesStore: SpacesStore; sync: Sync | null }) {
  const { spaces, refresh } = useSpaces(db, spacesStore);
  const pathname = usePathname();
  const requestedId = spaceIdFromPath(pathname);
  const inTrash = isTrashPath(pathname);
  const current = spaces?.find((space) => space.id === requestedId) ?? null;
  const currentId = current?.id ?? null;
  const verifiedId = useRef<string | null>(null);

  useEffect(() => {
    if (!spaces) return;
    if (currentId) {
      writeSetting(LAST_SPACE_KEY, currentId);
      return;
    }
    // Неизвестный id один раз сверяется с базой напрямую: подписка могла
    // ещё не принести только что созданное пространство. Свежий список
    // перезапустит эффект, и тогда уже решается, куда вести.
    if (requestedId && verifiedId.current !== requestedId) {
      verifiedId.current = requestedId;
      void refresh();
      return;
    }
    const remembered = readSetting(LAST_SPACE_KEY);
    const target = spaces.find((space) => space.id === remembered) ?? spaces[0];
    if (target) navigate(spacePath(target.id), { replace: true });
  }, [spaces, currentId, requestedId, refresh]);

  // Хранилище зависит только от id и владельца: переименование пространства
  // не должно сбрасывать открытый вид, а очистка корзины меняет владельца.
  const currentOwnerId = current?.owner.id ?? null;
  const store = useMemo(
    () => (current ? openSpaceStore(db, current) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- см. выше
    [db, currentId, currentOwnerId],
  );

  // Показанное пространство отстаёт от выбранного на время смены: старое
  // содержимое плавно уходит, пока новое читается из базы, и заглушка
  // загрузки не мелькает между ними.
  const [shown, setShown] = useState<{ store: SpaceStore; view: SpaceView } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const hasShown = useRef(false);

  useEffect(() => {
    if (!store) return;
    let active = true;
    const delay = hasShown.current && !prefersReducedMotion() ? LEAVE_MS : 0;
    if (hasShown.current) setLeaving(true);
    void Promise.all([store.view(), wait(delay)]).then(([view]) => {
      if (!active) return;
      hasShown.current = true;
      setShown({ store, view });
      setLeaving(false);
    });
    return () => {
      active = false;
    };
  }, [store]);

  const shownSpace = spaces?.find((space) => space.id === shown?.store.space.id);
  const switcherSpaceId = current?.id ?? shownSpace?.id;
  if (!spaces || !shown || !switcherSpaceId) return <ListsSkeleton />;
  return (
    <>
      <div className="mb-5 flex items-center justify-between gap-3">
        <SpaceSwitcher
          db={db}
          spacesStore={spacesStore}
          spaces={spaces}
          currentSpaceId={switcherSpaceId}
        />
        {inTrash && <BackToLists spaceId={switcherSpaceId} />}
      </div>
      {/* key: состояние интерфейса (вкладки, свёрнутое, оптимистичное) у
          каждого пространства своё. Без облака смена мгновенна, поэтому она
          оформлена переходом: старое уходит (`content-leave`), новое
          проявляется (`content-enter`). */}
      <div
        key={`${shown.store.space.owner.id}:${inTrash ? "trash" : "lists"}`}
        data-testid="space-content"
        data-space-id={shown.store.space.id}
        className={leaving ? "content-leave" : "content-enter"}
        // Уходящее содержимое — прежнего пространства: ввод туда попал бы
        // не в то пространство, которое уже выбрано в переключателе.
        inert={leaving}
      >
        {inTrash ? (
          <TrashScreen db={db} store={shown.store} spacesStore={spacesStore} sync={sync} />
        ) : (
          <SpaceLists db={db} store={shown.store} initialView={shown.view} />
        )}
      </div>
    </>
  );
}

/** Переход по ссылке без перезагрузки; с Ctrl и колесом — в новой вкладке. */
function followLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  navigate(href);
}

/**
 * Корзина в меню настроек. Ссылка, а не кнопка: у корзины свой адрес, и его
 * можно открыть в новой вкладке. Меню после перехода закрывает `HeaderSettings`.
 */
function TrashMenuItem() {
  const t = useTranslations("LocalFirst.trash");
  const spaceId = spaceIdFromPath(usePathname());
  if (!spaceId) return null;
  const href = trashPath(spaceId);
  return (
    <MenuLink
      icon={Trash2}
      label={t("open")}
      href={href}
      data-testid="trash-open"
      onClick={(event) => followLink(event, href)}
    />
  );
}

function BackToLists({ spaceId }: { spaceId: string }) {
  const t = useTranslations("LocalFirst.trash");
  const href = spacePath(spaceId);
  return (
    <a
      href={href}
      data-testid="trash-close"
      onClick={(event) => followLink(event, href)}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
    >
      <span aria-hidden>←</span>
      {t("back")}
    </a>
  );
}

/** Длительность ухода старого содержимого; совпадает с `content-leave`. */
const LEAVE_MS = 150;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const prefersReducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function SpaceLists({
  db,
  store,
  initialView,
}: {
  db: Database;
  store: SpaceStore;
  initialView: SpaceView;
}) {
  const view = useSpaceView(db, store, initialView);
  const api = useMemo(() => createLocalListsApi(store), [store]);
  const data = useMemo(() => (view ? toListData(view) : null), [view]);

  if (!data) return <ListsSkeleton />;
  return (
    <ListsApiProvider api={api}>
      <ListsContainer
        allLists={data.lists}
        currentUserId={LOCAL_USER_ID}
        currentUserName={null}
        currentUserEmail=""
        userGroups={data.groups}
        spaceId={store.space.id}
      />
    </ListsApiProvider>
  );
}
