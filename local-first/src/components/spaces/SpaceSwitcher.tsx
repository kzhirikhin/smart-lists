import { useEffect, useRef, useState, useTransition } from "react";
import { Check, ChevronDown, Eraser, Pencil, Plus, Trash2, X } from "lucide-react";
import { useTranslations } from "use-intl";

import ClearHistoryDialog from "@/components/spaces/ClearHistoryDialog";
import Tooltip from "@/components/ui/Tooltip";
import type { Database } from "@/data/database";
import { createSpaceStore, type SpaceInfo, type SpacesStore } from "@/data/store";
import { navigate, spacePath } from "@/router";

/**
 * Переключатель пространств и управление ими.
 *
 * Вёрстка — из облачной версии, поведение — локальное: нет лимита в пять
 * пространств (его заменит квота relay), а удаление отправляет пространство
 * в корзину на 30 дней, поэтому вместо ввода названия хватает подтверждения
 * с перечнем того, что уйдёт вместе с ним.
 */
export default function SpaceSwitcher({
  db,
  spacesStore,
  spaces,
  currentSpaceId,
}: {
  db: Database;
  spacesStore: SpacesStore;
  spaces: SpaceInfo[];
  currentSpaceId: string;
}) {
  const t = useTranslations("Spaces");
  const local = useTranslations("LocalFirst.spaces");
  const historyT = useTranslations("LocalFirst.clearHistory");
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"idle" | "create" | "rename" | "delete">("idle");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [impact, setImpact] = useState<{ lists: number; groups: number } | null>(null);
  const [clearing, setClearing] = useState<SpaceInfo | null>(null);
  const [isPending, startTransition] = useTransition();
  const current = spaces.find((space) => space.id === currentSpaceId) ?? spaces[0];
  const displayName = (space: SpaceInfo) => space.name ?? t("defaultName");

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
        setMode("idle");
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  const showError = (code?: string) => {
    setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t("errors.unknownError"));
  };

  const closeMenu = () => {
    setOpen(false);
    setMode("idle");
    setValue("");
  };

  const switchTo = (spaceId: string) => {
    closeMenu();
    navigate(spacePath(spaceId));
  };

  const submitCreate = () => {
    startTransition(async () => {
      const result = await spacesStore.create(value);
      if (!result.success || !result.id) {
        showError(result.error === "tooLong" || result.error === "validationError" ? "invalidName" : result.error);
        return;
      }
      switchTo(result.id);
    });
  };

  const submitRename = () => {
    if (!current) return;
    startTransition(async () => {
      const result = await spacesStore.rename(current.id, value);
      if (!result.success) {
        showError(result.error === "tooLong" || result.error === "validationError" ? "invalidName" : result.error);
        return;
      }
      closeMenu();
    });
  };

  const prepareDelete = () => {
    if (!current || current.isDefault) return;
    startTransition(async () => {
      const view = await createSpaceStore(db, current).view();
      setImpact({ lists: view.lists.length, groups: view.groups.length });
      setError(null);
      setMode("delete");
    });
  };

  const submitDelete = () => {
    if (!current) return;
    startTransition(async () => {
      const result = await spacesStore.trash(current.id);
      if (!result.success) {
        showError(result.error);
        return;
      }
      const fallback = spaces.find((space) => space.isDefault);
      closeMenu();
      if (fallback) navigate(spacePath(fallback.id));
    });
  };

  return (
    <div ref={rootRef} data-testid="space-switcher" className="relative w-max max-w-64 shrink-0">
      <button
        type="button"
        data-testid="space-switcher-trigger"
        onClick={() => {
          setOpen((value) => !value);
          setMode("idle");
          setError(null);
        }}
        className="inline-flex max-w-64 items-center gap-2 rounded-xl px-3 py-2 text-left transition hover:bg-gray-50 dark:hover:bg-zinc-800"
        aria-expanded={open}
      >
        <span className="min-w-0">
          <span className="block text-xs text-gray-400 dark:text-zinc-500">{t("label")}</span>
          <span
            // Новый key при смене пространства перезапускает `fade-enter`.
            key={current?.id}
            data-testid="space-current-name"
            className="fade-enter block truncate font-semibold text-gray-800 dark:text-zinc-100"
          >
            {current ? displayName(current) : t("defaultName")}
          </span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className={`shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-gray-100 bg-white p-2 shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
          <div className="max-h-64 overflow-y-auto">
            {spaces.map((space) => (
              <button
                key={space.id}
                type="button"
                data-testid="space-option"
                data-space-id={space.id}
                onClick={() => switchTo(space.id)}
                disabled={isPending}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                  space.id === currentSpaceId
                    ? "bg-gray-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "text-gray-700 hover:bg-gray-50 dark:text-zinc-200 dark:hover:bg-zinc-800"
                }`}
              >
                <span className="truncate">{displayName(space)}</span>
                {space.id === currentSpaceId && <Check size={16} aria-hidden />}
              </button>
            ))}
          </div>

          <div className="my-2 h-px bg-gray-100 dark:bg-zinc-800" />

          {mode === "create" || mode === "rename" ? (
            <div className="flex gap-2 p-1">
              <input
                autoFocus
                data-testid="space-name-input"
                value={value}
                maxLength={50}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && value.trim()) {
                    if (mode === "create") submitCreate();
                    else submitRename();
                  }
                  if (event.key === "Escape") setMode("idle");
                }}
                placeholder={mode === "create" ? t("newPlaceholder") : t("renamePlaceholder")}
                className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-gray-500 dark:border-zinc-700 dark:bg-zinc-800"
              />
              <button
                type="button"
                data-testid="space-name-save"
                disabled={isPending || !value.trim()}
                onClick={mode === "create" ? submitCreate : submitRename}
                className="rounded-lg bg-gray-900 px-3 text-sm text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {t("save")}
              </button>
              <Tooltip label={t("cancel")}>
                <button type="button" aria-label={t("cancel")} onClick={() => setMode("idle")}>
                  <X size={18} />
                </button>
              </Tooltip>
            </div>
          ) : mode === "delete" && current && impact ? (
            <div className="space-y-3 p-2 text-sm">
              <p className="font-semibold text-red-600">{t("deleteTitle")}</p>
              <p data-testid="space-delete-impact" className="text-gray-500 dark:text-zinc-400">
                {local("deleteImpact", impact)}
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode("idle")} className="px-3 py-2">
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  data-testid="space-delete-confirm"
                  onClick={submitDelete}
                  disabled={isPending}
                  className="rounded-lg bg-red-600 px-3 py-2 text-white disabled:opacity-40"
                >
                  {t("delete")}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid gap-1">
              <button
                type="button"
                data-testid="space-create-open"
                onClick={() => {
                  setValue("");
                  setError(null);
                  setMode("create");
                }}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                <Plus size={16} /> {local("create")}
              </button>
              {!current?.isDefault && (
                <>
                  <button
                    type="button"
                    data-testid="space-rename-open"
                    onClick={() => {
                      setValue(current ? displayName(current) : "");
                      setError(null);
                      setMode("rename");
                    }}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    <Pencil size={16} /> {t("rename")}
                  </button>
                </>
              )}
              {current && (
                <button
                  type="button"
                  data-testid="space-clear-history-open"
                  onClick={() => {
                    closeMenu();
                    setClearing(current);
                  }}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  <Eraser size={16} /> {historyT("open")}
                </button>
              )}
              {!current?.isDefault && (
                <button
                  type="button"
                  data-testid="space-delete-open"
                  onClick={prepareDelete}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                >
                  <Trash2 size={16} /> {t("delete")}
                </button>
              )}
            </div>
          )}

          {error && (
            <p data-testid="space-error" className="px-3 py-2 text-sm text-red-600">
              {error}
            </p>
          )}
        </div>
      )}

      {clearing && (
        <ClearHistoryDialog
          spacesStore={spacesStore}
          space={clearing}
          onClose={() => setClearing(null)}
        />
      )}
    </div>
  );
}
