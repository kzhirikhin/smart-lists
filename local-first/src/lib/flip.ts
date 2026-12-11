import { useLayoutEffect, useRef, type RefObject } from "react";

/** Длительность переезда карточек. */
const FLIP_MS = 250;

/**
 * Плавный переезд карточек при изменении их набора или порядка (FLIP).
 *
 * Карточки раскладываются по колонкам подряд, поэтому новый список в начале
 * сдвигает остальные, и часть их перескакивает в соседнюю колонку. Без
 * облака это происходит за один кадр — рывком. Здесь каждая карточка после
 * перестройки стартует со своего прежнего места и доезжает до нового.
 *
 * Анимация — Web Animations API: это изменение стилей через CSSOM, CSP его
 * не запрещает (в отличие от вставки `<style>`). Карточка, перескочившая в
 * другую колонку, — новый DOM-узел; прежнее место берётся по `data-flip-id`.
 * Её старая копия ещё доигрывает исчезновение в прежней колонке и держала бы
 * там место, поэтому её сразу прячем.
 *
 * @param orderKey — порядок id; анимация только при его изменении, а не при
 *   любой перерисовке или прокрутке.
 * @param scopeKey — смена контекста (группа): прежние места не сравниваются.
 * @param enabled — выключено во время перетаскивания: там карточки двигает
 *   dnd-kit, и вторая анимация того же трансформа дала бы скачок назад.
 */
export function useFlipPositions(
  containerRef: RefObject<HTMLElement | null>,
  orderKey: string,
  scopeKey: string,
  enabled: boolean,
): void {
  const previous = useRef<{
    orderKey: string;
    scopeKey: string;
    rects: Map<string, DOMRect>;
    nodes: WeakSet<Element>;
  } | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    // Уже спрятанные копии не считаем: иначе на следующей перерисовке у id
    // снова два узла из прошлого снимка, и выбор стал бы случайным.
    const nodes = [
      ...container.querySelectorAll<HTMLElement>("[data-flip-id]"),
    ].filter((node) => node.style.display !== "none");
    const before = previous.current;

    // У перескочившей карточки на миг два узла: уходящий из старой колонки и
    // новый. Берём тот, которого не было в прошлом снимке.
    const current = new Map<string, HTMLElement>();
    const ghosts: HTMLElement[] = [];
    for (const node of nodes) {
      const id = node.dataset.flipId;
      if (!id) continue;
      const known = current.get(id);
      if (!known) {
        current.set(id, node);
      } else if (before?.nodes.has(known) && !before.nodes.has(node)) {
        current.set(id, node);
        ghosts.push(known);
      } else {
        ghosts.push(node);
      }
    }
    for (const ghost of ghosts) ghost.style.display = "none";

    const rects = new Map<string, DOMRect>();
    for (const [id, node] of current) rects.set(id, node.getBoundingClientRect());

    const animate =
      enabled &&
      before !== null &&
      before.scopeKey === scopeKey &&
      before.orderKey !== orderKey &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (animate) {
      for (const [id, node] of current) {
        const from = before.rects.get(id);
        const to = rects.get(id);
        if (!from || !to) continue;
        const dx = from.left - to.left;
        const dy = from.top - to.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
        node.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
          { duration: FLIP_MS, easing: "ease-out" },
        );
      }
    }

    previous.current = {
      orderKey,
      scopeKey,
      rects,
      nodes: new WeakSet(current.values()),
    };
  });
}
