import { useEffect, type ReactNode } from "react";

/**
 * Общее окно диалогов настроек (резервные копии, защита). Закрывается по Esc
 * и клику мимо окна; многошаговые окна защиты отключают клик мимо
 * (`closeOnBackdrop={false}`), чтобы случайный клик не обрывал процесс.
 */
export function Modal({
  testId,
  title,
  children,
  onClose,
  closeOnBackdrop = true,
}: {
  testId: string;
  title: string;
  children: ReactNode;
  onClose: () => void;
  closeOnBackdrop?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4 dark:bg-black/60" onClick={closeOnBackdrop ? onClose : undefined}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-white p-5 shadow-lg dark:border dark:border-zinc-700 dark:bg-zinc-800 dark:shadow-2xl dark:shadow-black/70"
      >
        <h3 className="mb-3 text-lg font-semibold">{title}</h3>
        {children}
      </div>
    </div>
  );
}

export const inputClass =
  "w-full rounded-md border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-zinc-600";
export const secondaryButton =
  "rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-700";
export const primaryButton =
  "rounded-md bg-gray-900 px-3 py-2 text-sm text-white hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";
export const dangerButton =
  "rounded-md bg-red-600 px-3 py-2 text-sm text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50";
/** Пункт меню настроек. */
export const menuItemClass =
  "self-start rounded-md border border-gray-200 px-2.5 py-1 text-sm text-gray-700 transition hover:bg-gray-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
/** Предупреждение внутри диалога. */
export const warningClass =
  "rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200";
