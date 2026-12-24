import type { AbstractIntlMessages } from "use-intl";

import type { Locale } from "./locale";

/**
 * Переводы общие со старым приложением: те же `messages/*.json` в корне
 * репозитория. Каждый язык собирается в отдельный чанк и грузится по
 * требованию, поэтому четыре словаря не утяжеляют первую загрузку.
 */
const loaders = import.meta.glob<AbstractIntlMessages>("../../messages/*.json", {
  import: "default",
});

export function messagesPath(locale: Locale): string {
  return `../../messages/${locale}.json`;
}

export async function loadMessages(locale: Locale): Promise<AbstractIntlMessages> {
  const load = loaders[messagesPath(locale)];
  if (!load) throw new Error(`Нет словаря для языка ${locale}`);
  return load();
}
