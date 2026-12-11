import { useEffect, useState } from "react";

import { deferRefreshWhileDragging } from "@/lib/drag-gate";

import type { Database } from "./database";
import type { SpaceView } from "./rules";
import type { SpaceStore } from "./store";

/**
 * Вид пространства, который сам обновляется при изменениях в базе: из этой
 * вкладки, из другой вкладки этого браузера, а позже — пришедших
 * синхронизацией.
 *
 * Это замена `router.refresh()` по событию Pusher в облачной версии. Как и
 * там, перерисовка во время перетаскивания записи откладывается до
 * отпускания (`drag-gate.ts`): иначе жест сорвался бы.
 */
export function useSpaceView(
  db: Database,
  store: SpaceStore,
  /** Уже прочитанный вид: с ним первая отрисовка обходится без заглушки. */
  initialView: SpaceView | null = null,
): SpaceView | null {
  const [view, setView] = useState<SpaceView | null>(initialView);

  useEffect(() => {
    let active = true;
    // Ответы чтения могут прийти не по порядку: применяется последний запрос.
    let latest = 0;
    const reload = () => {
      const request = ++latest;
      void store.view().then((next) => {
        if (active && request === latest) setView(next);
      });
    };
    const onChange = () => {
      if (deferRefreshWhileDragging(reload)) return;
      reload();
    };

    const { evolu } = db;
    const { lists, items, groups, memberships } = store.queries;
    const unsubscribes = [
      evolu.subscribeQuery(lists)(onChange),
      evolu.subscribeQuery(items)(onChange),
      evolu.subscribeQuery(groups)(onChange),
      evolu.subscribeQuery(memberships)(onChange),
    ];
    // Подписка срабатывает на запросы, которые Evolu держит загруженными.
    void evolu.loadQuery(lists);
    void evolu.loadQuery(items);
    void evolu.loadQuery(groups);
    void evolu.loadQuery(memberships);
    reload();

    return () => {
      active = false;
      for (const unsubscribe of unsubscribes) unsubscribe();
    };
  }, [db, store]);

  return view;
}
