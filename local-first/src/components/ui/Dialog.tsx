import { useEffect, type ReactNode } from "react";

/**
 * Общее окно диалогов настроек (резервные копии, защита, синхронизация).
 * Закрывается кнопкой или по Esc. Клик мимо ничего не делает, как и во всех
 * диалогах приложения: случайный клик не должен обрывать начатое.
 */
export function Modal({
  testId,
  title,
  children,
  onClose,
}: {
  testId: string;
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4 dark:bg-black/60">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid={testId}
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
/** Второстепенное действие строкой текста. */
export const linkButton =
  "text-sm text-gray-500 underline underline-offset-4 hover:text-gray-800 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-400 dark:hover:text-zinc-100";
/** Пункт меню настроек. */
export const menuItemClass =
  "self-start rounded-md border border-gray-200 px-2.5 py-1 text-sm text-gray-700 transition hover:bg-gray-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800";
/** Предупреждение внутри диалога. */
export const warningClass =
  "rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200";
