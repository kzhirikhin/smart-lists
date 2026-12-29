import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

/** Группа пунктов меню настроек. Черта отделяет её от предыдущей. */
export function MenuSection({ children }: { children: ReactNode }) {
  return <div className="border-t border-gray-100 py-1 first:border-t-0 dark:border-zinc-700">{children}</div>;
}

type RowProps = {
  icon: LucideIcon;
  label: string;
  /** Короткое состояние справа: пункт с ним не надо открывать, чтобы его узнать. */
  hint?: string;
};

const rowClass =
  "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm text-gray-700 transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent dark:text-zinc-200 dark:hover:bg-zinc-800 dark:disabled:hover:bg-transparent";

function RowContent({ icon: Icon, label, hint }: RowProps) {
  return (
    <>
      <Icon size={17} aria-hidden className="shrink-0 text-gray-400 dark:text-zinc-400" />
      <span className="min-w-0 flex-1">{label}</span>
      {hint && <span className="shrink-0 text-xs text-gray-500 dark:text-zinc-400">{hint}</span>}
    </>
  );
}

export function MenuButton({ icon, label, hint, ...rest }: RowProps & Omit<ComponentProps<"button">, "children" | "className">) {
  return (
    <button type="button" {...rest} className={rowClass}>
      <RowContent icon={icon} label={label} hint={hint} />
    </button>
  );
}

/** Пункт со своим адресом: его можно открыть в новой вкладке. */
export function MenuLink({ icon, label, hint, ...rest }: RowProps & Omit<ComponentProps<"a">, "children" | "className">) {
  return (
    <a {...rest} className={rowClass}>
      <RowContent icon={icon} label={label} hint={hint} />
    </a>
  );
}
