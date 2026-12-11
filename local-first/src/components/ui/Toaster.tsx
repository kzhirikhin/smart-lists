import { useSyncExternalStore } from "react";

import { dismiss, getToasts, subscribeToasts } from "@/lib/toast";

/** Уведомления внизу по центру, как в облачной версии. */
export function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts, getToasts);
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((message) => (
        <div
          key={message.id}
          role={message.kind === "error" ? "alert" : "status"}
          data-testid={`toast-${message.kind}`}
          onClick={() => dismiss(message.id)}
          className="pointer-events-auto flex max-w-md items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm text-gray-800 shadow-lg ring-1 ring-black/5 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-white/10"
        >
          <span
            aria-hidden
            className={
              message.kind === "error"
                ? "h-2 w-2 flex-shrink-0 rounded-full bg-red-500"
                : "h-2 w-2 flex-shrink-0 rounded-full bg-green-500"
            }
          />
          {message.text}
        </div>
      ))}
    </div>
  );
}
