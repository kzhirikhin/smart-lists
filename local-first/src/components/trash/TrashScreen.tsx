import { useCallback, useEffect, useState } from "react";
import { useFormatter, useTranslations } from "use-intl";

import ConfirmModal from "@/components/ui/ConfirmModal";
import type { Database } from "@/data/database";
import { trashExpiresAt, type TrashEntry } from "@/data/rules";
import type { SpaceInfo, SpacesStore, SpaceStore } from "@/data/store";
import toast from "@/lib/toast";

const DAY_MS = 86_400_000;

/** Ошибки возврата, означающие «нет места», а не сбой. */
const LIMIT_ERRORS = new Set([
  "listLimitReached",
  "groupLimitReached",
  "itemLimitReached",
  "subItemLimitReached",
]);

type Pending =
  | { kind: TrashEntry["kind"]; id: string; title: string }
  | { kind: "space"; id: string; title: string };

type Contents = {
  entries: TrashEntry[];
  /** Названия списков пространства, включая удалённые, — для подписи записи. */
  listTitles: Map<string, string>;
  spaces: SpaceInfo[];
  /** Момент чтения: от него считаются оставшиеся дни. */
  loadedAt: number;
};

/**
 * Корзина пространства: списки, записи и группы, а ниже — удалённые
 * пространства этого устройства. Всё лежит 30 дней и затем удаляется само;
 * отсюда это можно вернуть или удалить сразу.
 */
export default function TrashScreen({
  db,
  store,
  spacesStore,
}: {
  db: Database;
  store: SpaceStore;
  spacesStore: SpacesStore;
}) {
  const t = useTranslations("LocalFirst.trash");
  const [contents, setContents] = useState<Contents | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [emptying, setEmptying] = useState(false);

  const load = useCallback(async (): Promise<Contents> => {
    const [entries, view, spaces] = await Promise.all([
      store.trash(),
      store.view(),
      spacesStore.trashed(),
    ]);
    const listTitles = new Map<string, string>();
    for (const list of view.lists) listTitles.set(list.id, list.title);
    for (const entry of entries) if (entry.kind === "list") listTitles.set(entry.id, entry.title);
    return { entries, listTitles, spaces, loadedAt: Date.now() };
  }, [store, spacesStore]);

  // Корзина обновляется сама при любом изменении: удалили в другой вкладке,
  // вернули здесь, пришло синхронизацией.
  useEffect(() => {
    let active = true;
    let latest = 0;
    const reload = () => {
      const request = ++latest;
      void load().then((next) => {
        if (active && request === latest) setContents(next);
      });
    };
    const { evolu } = db;
    const { lists, items, groups } = store.queries;
    const unsubscribes = [
      evolu.subscribeQuery(lists)(reload),
      evolu.subscribeQuery(items)(reload),
      evolu.subscribeQuery(groups)(reload),
      evolu.subscribeQuery(spacesStore.query)(reload),
    ];
    void evolu.loadQuery(lists);
    void evolu.loadQuery(items);
    void evolu.loadQuery(groups);
    void evolu.loadQuery(spacesStore.query);
    reload();
    return () => {
      active = false;
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [db, store, spacesStore, load]);

  const run = async (id: string, action: () => Promise<{ success: boolean; error?: string }>, done: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      const result = await action();
      if (result.success) {
        toast.success(done);
        setContents(await load());
      } else {
        toast.error(t(result.error && LIMIT_ERRORS.has(result.error) ? "limitReached" : "failed"));
      }
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusyId(null);
    }
  };

  const restore = (kind: Pending["kind"], id: string) =>
    run(
      id,
      () => (kind === "space" ? spacesStore.restore(id) : store.restore(kind, id)),
      t("restored"),
    );

  const confirmDelete = async () => {
    if (!pending) return;
    const { kind, id } = pending;
    await run(
      id,
      () => (kind === "space" ? spacesStore.deleteForever(id) : store.deleteForever(kind, id)),
      t("deleted"),
    );
    setPending(null);
  };

  // После успеха экран открывается заново: у пространства новый владелец.
  const emptyTrash = async () => {
    if (busyId) return;
    setBusyId("all");
    const result = await spacesStore
      .emptyTrash(store.space.id)
      .catch(() => ({ success: false, error: "storageFailed" }));
    if (result.success) toast.success(t("emptied"));
    else if (result.error === "erasePending") toast.success(t("emptiedPending"));
    else toast.error(t(result.error === "changedMeanwhile" ? "changedMeanwhile" : "failed"));
    setEmptying(false);
    setBusyId(null);
  };

  if (!contents) return null;
  const { entries, listTitles, spaces, loadedAt } = contents;

  return (
    <section data-testid="trash-screen" className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-bold">{t("title")}</h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-zinc-400">{t("hint")}</p>
        </div>
        {(entries.length > 0 || spaces.length > 0) && (
          <button
            type="button"
            data-testid="trash-empty-all"
            disabled={busyId !== null}
            onClick={() => setEmptying(true)}
            className="shrink-0 self-start rounded-md border border-gray-200 px-3 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:cursor-wait disabled:opacity-50 dark:border-zinc-700 dark:text-red-400 dark:hover:bg-red-950/30"
          >
            {t("emptyAll")}
          </button>
        )}
      </div>

      {entries.length === 0 && spaces.length === 0 && (
        <p
          data-testid="trash-empty"
          className="rounded-xl border-2 border-dashed border-gray-200 py-10 text-center text-gray-500 dark:border-zinc-800 dark:text-zinc-400"
        >
          {t("empty")}
        </p>
      )}

      {entries.length > 0 && (
        <ul className="space-y-2">
          {entries.map((entry) => (
            <TrashRow
              key={`${entry.kind}:${entry.id}`}
              kind={entry.kind}
              id={entry.id}
              title={entry.title}
              trashedAt={entry.trashedAt}
              now={loadedAt}
              details={[
                entry.kind === "item" && entry.listId && listTitles.has(entry.listId)
                  ? t("inList", { title: listTitles.get(entry.listId) ?? "" })
                  : null,
                entry.contains > 0 ? t("contains", { count: entry.contains }) : null,
              ]}
              busy={busyId !== null}
              onRestore={() => void restore(entry.kind, entry.id)}
              onDelete={() => setPending({ kind: entry.kind, id: entry.id, title: entry.title })}
            />
          ))}
        </ul>
      )}

      {spaces.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-500 dark:text-zinc-400">{t("spacesTitle")}</h3>
          <ul className="space-y-2">
            {spaces.map((space) => (
              <TrashRow
                key={space.id}
                kind="space"
                id={space.id}
                title={space.name ?? ""}
                trashedAt={space.trashedAt ?? new Date(loadedAt).toISOString()}
                now={loadedAt}
                details={[]}
                busy={busyId !== null}
                onRestore={() => void restore("space", space.id)}
                onDelete={() => setPending({ kind: "space", id: space.id, title: space.name ?? "" })}
              />
            ))}
          </ul>
        </div>
      )}

      {emptying && (
        <ConfirmModal
          title={t("emptyAllTitle")}
          body={
            spaces.length > 0
              ? t("emptyAllBodySpaces", { count: spaces.length })
              : t("emptyAllBody")
          }
          confirmLabel={t("emptyAllConfirm")}
          cancelLabel={t("cancel")}
          isConfirming={busyId !== null}
          onConfirm={() => void emptyTrash()}
          onCancel={() => {
            if (!busyId) setEmptying(false);
          }}
        />
      )}

      {pending && (
        <ConfirmModal
          title={t("confirmTitle")}
          body={t(pending.kind === "space" ? "confirmSpaceBody" : "confirmBody", { title: pending.title })}
          confirmLabel={t("deleteForever")}
          cancelLabel={t("cancel")}
          isConfirming={busyId !== null}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (!busyId) setPending(null);
          }}
        />
      )}
    </section>
  );
}

function TrashRow({
  kind,
  id,
  title,
  trashedAt,
  now,
  details,
  busy,
  onRestore,
  onDelete,
}: {
  kind: Pending["kind"];
  id: string;
  title: string;
  trashedAt: string;
  now: number;
  details: (string | null)[];
  busy: boolean;
  onRestore: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("LocalFirst.trash");
  const format = useFormatter();
  const kindLabel =
    kind === "list" ? t("kindList") : kind === "item" ? t("kindItem") : kind === "group" ? t("kindGroup") : null;
  const daysLeft = Math.max(
    0,
    Math.ceil((Date.parse(trashExpiresAt(trashedAt)) - now) / DAY_MS),
  );
  const meta = [
    ...details.filter((detail): detail is string => detail !== null),
    format.dateTime(new Date(trashedAt), { dateStyle: "medium" }),
    t("expiresIn", { days: daysLeft }),
  ];

  return (
    <li
      data-testid="trash-entry"
      data-kind={kind}
      data-id={id}
      className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 sm:flex-row sm:items-center dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {kindLabel && (
            <span className="shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-zinc-800 dark:text-zinc-300">
              {kindLabel}
            </span>
          )}
          <span data-testid="trash-entry-title" className="truncate font-medium">
            {title}
          </span>
        </div>
        <p className="mt-1 text-xs text-gray-500 dark:text-zinc-400">{meta.join(" · ")}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          data-testid="trash-restore"
          disabled={busy}
          onClick={onRestore}
          className="rounded-md bg-gray-800 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-gray-700 disabled:cursor-wait disabled:opacity-50 dark:bg-zinc-200 dark:text-zinc-900 dark:hover:bg-white"
        >
          {t("restore")}
        </button>
        <button
          type="button"
          data-testid="trash-delete"
          disabled={busy}
          onClick={onDelete}
          className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:cursor-wait disabled:opacity-50 dark:border-zinc-700 dark:text-red-400 dark:hover:bg-red-950/30"
        >
          {t("deleteForever")}
        </button>
      </div>
    </li>
  );
}
