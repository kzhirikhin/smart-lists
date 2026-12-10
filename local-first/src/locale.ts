/**
 * Язык интерфейса — настройка устройства, а не часть адреса.
 *
 * В облачном приложении язык жил в пути (`/ru/...`), потому что его выбирал
 * сервер. Здесь сервера нет, данные и настройки остаются на устройстве, а
 * адрес понадобится для пространства. Поэтому язык читается из сохранённого
 * выбора, затем из языков браузера, затем берётся английский — тот же порядок,
 * что у next-intl в старом приложении (кука → Accept-Language → умолчание).
 */

export const LOCALES = ["ru", "vi", "en", "ja"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

export const LOCALE_STORAGE_KEY = "sl.locale";

/** Названия языков на самих языках: переключатель понятен при любом текущем. */
export const LOCALE_NAMES: Record<Locale, string> = {
  ru: "Русский",
  vi: "Tiếng Việt",
  en: "English",
  ja: "日本語",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

/**
 * Выбирает язык: сохранённый выбор, затем первый поддерживаемый из
 * предпочтений браузера (по основному подтегу: `ru-RU` → `ru`), затем умолчание.
 */
export function detectLocale(
  stored: string | null,
  preferred: readonly string[],
): Locale {
  if (isLocale(stored)) return stored;

  for (const tag of preferred) {
    const primary = tag.toLowerCase().split("-")[0];
    if (isLocale(primary)) return primary;
  }

  return DEFAULT_LOCALE;
}
