import { useEffect, useState } from "react";

/** Дольше любой анимации появления из `index.css`. */
const SETTLE_MS = 400;

/**
 * id, которые появились после первого показа и ещё не «осели».
 *
 * Анимировать нужно только действительно новое: запись, добавленную сейчас
 * или пришедшую из другой вкладки. Всё, что было при первом показе, а также
 * строки, заново смонтированные при раскрытии свёрнутого, остаются без
 * анимации. Класс держится чуть дольше самой анимации: снять его раньше —
 * значит оборвать её на середине.
 */
export function useAppearing(ids: readonly string[]): ReadonlySet<string> {
  const [known, setKnown] = useState(() => new Set(ids));
  const fresh = ids.filter((id) => !known.has(id));
  const freshKey = fresh.join("\n");

  useEffect(() => {
    if (!freshKey) return;
    const timer = window.setTimeout(() => {
      setKnown((previous) => new Set([...previous, ...freshKey.split("\n")]));
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [freshKey]);

  return new Set(fresh);
}
