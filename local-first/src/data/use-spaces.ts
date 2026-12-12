import { useCallback, useEffect, useState } from "react";

import type { Database } from "./database";
import type { SpaceInfo, SpacesStore } from "./store";

/**
 * Пространства устройства, обновляемые при любом изменении реестра: из этой
 * вкладки, из другой вкладки, а позже — пришедшем синхронизацией.
 */
export function useSpaces(
  db: Database,
  spaces: SpacesStore,
): { spaces: SpaceInfo[] | null; refresh: () => Promise<SpaceInfo[]> } {
  const [list, setList] = useState<SpaceInfo[] | null>(null);

  /**
   * Чтение реестра в обход подписки: только что созданное пространство
   * может оказаться в адресе раньше, чем подписка принесёт его в список.
   */
  const refresh = useCallback(async () => {
    const next = await spaces.list();
    setList(next);
    return next;
  }, [spaces]);

  useEffect(() => {
    let active = true;
    let latest = 0;
    const reload = () => {
      const request = ++latest;
      void spaces.list().then((next) => {
        if (active && request === latest) setList(next);
      });
    };
    const unsubscribe = db.evolu.subscribeQuery(spaces.query)(reload);
    void db.evolu.loadQuery(spaces.query);
    reload();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [db, spaces]);

  return { spaces: list, refresh };
}
