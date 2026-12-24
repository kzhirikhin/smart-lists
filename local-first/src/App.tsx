import { useEffect, useRef, useState } from "react";
import { IntlProvider, type AbstractIntlMessages } from "use-intl";

import { LocalHome } from "./LocalHome";
import { LOCALE_STORAGE_KEY, type Locale } from "./locale";
import { loadMessages } from "./messages";
import { writeSetting } from "./storage";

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
      <LocalHome locale={state.locale} onLocaleChange={changeLocale} />
    </IntlProvider>
  );
}
