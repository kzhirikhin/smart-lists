import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslations } from "use-intl";

import HeaderSettings from "@/components/layout/HeaderSettings";
import ListsContainer from "@/components/lists/ListsContainer";
import ListsSkeleton from "@/components/lists/ListsSkeleton";
import { ListsApiProvider } from "@/components/providers/ListsApiProvider";
import { SettingsProvider } from "@/components/providers/SettingsProvider";
import ScrollToTop from "@/components/ui/ScrollToTop";
import SettingsToggles from "@/components/ui/SettingsToggles";
import { Toaster } from "@/components/ui/Toaster";
import { openDatabase, type Database } from "@/data/database";
import { createLocalListsApi, isSaving, subscribeSaving, toListData } from "@/data/lists-api";
import { createSpaceStore, createSpacesStore, defaultSpace, type SpaceStore } from "@/data/store";
import { useSpaceView } from "@/data/use-space-view";

import { LOCALES, LOCALE_NAMES, isLocale, type Locale } from "./locale";
import { ThemeToggle } from "./ThemeToggle";

/** Владелец всех списков устройства для компонентов облачной версии. */
const LOCAL_USER_ID = "local";

type Boot =
  | { state: "opening" }
  | { state: "failed" }
  | { state: "ready"; db: Database; store: SpaceStore };

/**
 * Открытие базы — один раз на вкладку. При запуске заодно окончательно
 * удаляется то, что пролежало в корзине 30 дней; ошибка очистки не мешает
 * работе — она повторится при следующем запуске.
 */
let booting: Promise<{ db: Database; store: SpaceStore }> | null = null;
function boot() {
  booting ??= openDatabase().then((db) => {
    const store = createSpaceStore(db, defaultSpace(db));
    void createSpacesStore(db).purgeExpired().catch(() => undefined);
    void store.purgeExpired().catch(() => undefined);
    return { db, store };
  });
  return booting;
}

export function LocalHome({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const t = useTranslations("LocalFirst");
  const [status, setStatus] = useState<Boot>({ state: "opening" });
  const saving = useSyncExternalStore(subscribeSaving, isSaving);

  useEffect(() => {
    let active = true;
    boot().then(
      ({ db, store }) => active && setStatus({ state: "ready", db, store }),
      () => active && setStatus({ state: "failed" }),
    );
    return () => {
      active = false;
    };
  }, []);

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
              {t("deviceHint")}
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
              <SettingsToggles />
            </HeaderSettings>
          </div>
        </header>

        {status.state === "opening" && <ListsSkeleton />}
        {status.state === "failed" && (
          <p data-testid="storage-error" role="alert" className="text-red-600 dark:text-red-400">
            {t("storageError")}
          </p>
        )}
        {status.state === "ready" && <SpaceLists db={status.db} store={status.store} />}
      </main>
      <ScrollToTop />
      <Toaster />
    </SettingsProvider>
  );
}

function SpaceLists({ db, store }: { db: Database; store: SpaceStore }) {
  const view = useSpaceView(db, store);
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
