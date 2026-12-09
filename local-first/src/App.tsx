import { useEffect, useRef, useState } from "react";
import {
  IntlProvider,
  useTranslations,
  type AbstractIntlMessages,
} from "use-intl";

import {
  LOCALES,
  LOCALE_NAMES,
  LOCALE_STORAGE_KEY,
  isLocale,
  type Locale,
} from "./locale";
import { loadMessages } from "./messages";
import { writeSetting } from "./storage";
import { ThemeToggle } from "./ThemeToggle";

// Часовой пояс устройства: даты показываются так, как их видит пользователь,
// а use-intl без явного пояса предупреждает о расхождении сред.
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

type Props = {
  initialLocale: Locale;
  initialMessages: AbstractIntlMessages;
};

export function App({ initialLocale, initialMessages }: Props) {
  const [state, setState] = useState({
    locale: initialLocale,
    messages: initialMessages,
  });
  // Словарь грузится асинхронно: при быстрой смене языка ответы могут прийти
  // не по порядку, и применяется только последний запрошенный.
  const requested = useRef(initialLocale);

  useEffect(() => {
    document.documentElement.lang = state.locale;
  }, [state.locale]);

  async function changeLocale(locale: Locale) {
    requested.current = locale;
    try {
      const messages = await loadMessages(locale);
      if (requested.current !== locale) return;
      writeSetting(LOCALE_STORAGE_KEY, locale);
      setState({ locale, messages });
    } catch {
      // Словарь не загрузился (например, без сети до появления офлайн-кеша):
      // интерфейс остаётся на прежнем языке.
      requested.current = state.locale;
    }
  }

  return (
    <IntlProvider locale={state.locale} messages={state.messages} timeZone={timeZone}>
      <Shell locale={state.locale} onLocaleChange={changeLocale} />
    </IntlProvider>
  );
}

function Shell({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const t = useTranslations("LocalFirst");

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-4">
        <h1 data-testid="app-title" className="text-xl font-semibold">
          Smart Lists
        </h1>
        <div className="flex items-center gap-2">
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
            className="rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700"
          >
            {LOCALES.map((option) => (
              <option key={option} value={option}>
                {LOCALE_NAMES[option]}
              </option>
            ))}
          </select>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-8">
        <p
          data-testid="shell-placeholder"
          className="text-neutral-600 dark:text-zinc-400"
        >
          {t("placeholder")}
        </p>
      </main>
    </div>
  );
}
