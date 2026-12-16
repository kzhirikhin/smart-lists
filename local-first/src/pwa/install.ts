/**
 * Установка приложения на устройство.
 *
 * Chrome, Edge и Android присылают `beforeinstallprompt`: событие
 * откладывается, и системное окно открывается по пункту меню, а не
 * всплывающей полосой браузера посреди работы. Safari на iPhone и iPad
 * такого события не знает — там пункт показывает подсказку, как добавить
 * приложение на экран «Домой» вручную.
 */

type InstallPromptEvent = Event & { prompt(): Promise<unknown> };

export type InstallOption = "prompt" | "ios" | "none";

/** iPhone, iPod или iPad (iPadOS представляется Mac'ом, но с сенсорным экраном). */
export function isAppleMobile(userAgent: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}

export function installOption(state: {
  standalone: boolean;
  canPrompt: boolean;
  appleMobile: boolean;
}): InstallOption {
  if (state.standalone) return "none";
  if (state.canPrompt) return "prompt";
  return state.appleMobile ? "ios" : "none";
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installed = true;
    emit();
  });
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentInstallOption(): InstallOption {
  const standalone =
    installed ||
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  return installOption({
    standalone,
    canPrompt: deferred !== null,
    appleMobile: isAppleMobile(navigator.userAgent, navigator.maxTouchPoints),
  });
}

/** Открыть системное окно установки. Событие одноразовое — после него пункт пропадает. */
export async function promptInstall(): Promise<void> {
  const event = deferred;
  if (!event) return;
  deferred = null;
  emit();
  await event.prompt();
}
