import { describe, expect, it } from "vitest";

import {
  buildSpaceView,
  buildTrash,
  deriveParentStatus,
  isTrashExpired,
  markNoteHistory,
  normalizeNote,
  planDeleteForever,
  planPurge,
  type ItemRow,
  type ListRow,
  type SpaceRows,
} from "./rules";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const DAYS_AGO = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const list = (id: string, extra: Partial<ListRow> = {}): ListRow => ({
  id,
  title: id,
  note: null,
  noteRev: null,
  trashedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  ...extra,
});

const item = (id: string, listId: string, position: string, extra: Partial<ItemRow> = {}): ItemRow => ({
  id,
  listId,
  parentId: null,
  name: id,
  status: "NOT_STARTED",
  statusText: null,
  note: null,
  noteRev: null,
  position,
  trashedAt: null,
  ...extra,
});

const rows = (partial: Partial<SpaceRows>): SpaceRows => ({
  lists: [],
  items: [],
  groups: [],
  memberships: [],
  ...partial,
});

describe("deriveParentStatus", () => {
  it("повторяет правило облачной версии", () => {
    expect(deriveParentStatus([])).toBe("NOT_STARTED");
    expect(deriveParentStatus(["COMPLETED", "COMPLETED"])).toBe("COMPLETED");
    expect(deriveParentStatus(["COMPLETED", "NOT_STARTED"])).toBe("IN_PROGRESS");
    expect(deriveParentStatus(["DEFERRED", "COMPLETED"])).toBe("DEFERRED");
    expect(deriveParentStatus(["NOT_STARTED", "NOT_STARTED"])).toBe("NOT_STARTED");
  });
});

describe("buildSpaceView", () => {
  it("упорядочивает пункты, ставит подпункты за родителем и выводит его статус", () => {
    const view = buildSpaceView(
      rows({
        lists: [list("L")],
        items: [
          item("b", "L", "a1"),
          item("a", "L", "a0"),
          item("a2", "L", "a1", { parentId: "a", status: "COMPLETED" }),
          item("a1", "L", "a0", { parentId: "a", status: "NOT_STARTED" }),
        ],
      }),
    );
    const items = view.lists[0]?.items ?? [];
    expect(items.map((i) => i.id)).toEqual(["a", "a1", "a2", "b"]);
    expect(items[0]?.status).toBe("IN_PROGRESS");
  });

  it("прячет удалённое и всё, что внутри удалённого", () => {
    const view = buildSpaceView(
      rows({
        lists: [list("L"), list("T", { trashedAt: DAYS_AGO(1) })],
        items: [
          item("p", "L", "a0", { trashedAt: DAYS_AGO(1) }),
          item("c", "L", "a0", { parentId: "p" }),
          item("t", "T", "a0"),
          item("gone", "L", "a1", { isDeleted: 1 }),
        ],
      }),
    );
    expect(view.lists.map((l) => l.id)).toEqual(["L"]);
    expect(view.lists[0]?.items).toEqual([]);
  });

  it("подпункт следует за родителем, даже если родителя перенесли в другой список", () => {
    const view = buildSpaceView(
      rows({
        lists: [list("A"), list("B")],
        items: [item("p", "B", "a0"), item("c", "A", "a0", { parentId: "p" })],
      }),
    );
    const b = view.lists.find((l) => l.id === "B");
    expect(b?.items.map((i) => [i.id, i.listId])).toEqual([
      ["p", "B"],
      ["c", "B"],
    ]);
  });

  it("собирает группы и размещения только живых списков", () => {
    const view = buildSpaceView(
      rows({
        lists: [list("A"), list("B", { trashedAt: DAYS_AGO(1) })],
        groups: [{ id: "G", name: "G", position: "a0", trashedAt: null }],
        memberships: [
          { id: "m1", groupId: "G", listId: "A", position: "a0" },
          { id: "m2", groupId: "G", listId: "B", position: "a1" },
        ],
      }),
    );
    expect(view.groups).toEqual([{ id: "G", name: "G", listIds: ["A"] }]);
    expect(view.lists[0]?.groupIds).toEqual(["G"]);
  });
});

describe("buildTrash", () => {
  it("показывает только верхние удалённые объекты", () => {
    const trash = buildTrash(
      rows({
        lists: [list("L"), list("T", { trashedAt: DAYS_AGO(2) })],
        items: [
          item("t1", "T", "a0", { trashedAt: DAYS_AGO(3) }),
          item("p", "L", "a0", { trashedAt: DAYS_AGO(1) }),
          item("c", "L", "a0", { parentId: "p", trashedAt: DAYS_AGO(1) }),
          item("c2", "L", "a1", { parentId: "p" }),
          item("solo", "L", "a1", { trashedAt: DAYS_AGO(5) }),
        ],
      }),
    );
    expect(trash.map((e) => [e.kind, e.id, e.contains])).toEqual([
      ["item", "p", 2],
      ["list", "T", 1],
      ["item", "solo", 0],
    ]);
  });
});

describe("planPurge", () => {
  it("удаляет истёкшее с зависимыми и не трогает свежее", () => {
    const plan = planPurge(
      rows({
        lists: [list("old", { trashedAt: DAYS_AGO(31) }), list("L")],
        items: [
          item("i1", "old", "a0"),
          item("p", "L", "a0", { trashedAt: DAYS_AGO(30) }),
          item("c", "L", "a0", { parentId: "p" }),
          item("fresh", "L", "a1", { trashedAt: DAYS_AGO(29) }),
        ],
        groups: [{ id: "G", name: "G", position: "a0", trashedAt: DAYS_AGO(40) }],
        memberships: [{ id: "m", groupId: "G", listId: "L", position: "a0" }],
      }),
      NOW,
    );
    expect(plan).toEqual({ lists: ["old"], items: ["i1", "p", "c"], groups: ["G"], memberships: ["m"] });
  });

  it("сироту удаляет, только если контейнер есть и удалён", () => {
    const plan = planPurge(
      rows({
        lists: [list("dead", { isDeleted: 1 })],
        items: [item("orphan", "dead", "a0"), item("early", "not-synced-yet", "a0")],
      }),
      NOW,
    );
    expect(plan.items).toEqual(["orphan"]);
  });

  it("срок — ровно 30 дней", () => {
    expect(isTrashExpired(DAYS_AGO(30), NOW)).toBe(true);
    expect(isTrashExpired(new Date(NOW.getTime() - 30 * 86_400_000 + 1).toISOString(), NOW)).toBe(false);
    expect(isTrashExpired(null, NOW)).toBe(false);
  });
});

describe("planDeleteForever", () => {
  const space = rows({
    lists: [list("T", { trashedAt: DAYS_AGO(1) }), list("L"), list("T2", { trashedAt: DAYS_AGO(2) })],
    items: [
      item("ti", "T", "a0"),
      item("p", "L", "a0", { trashedAt: DAYS_AGO(1) }),
      item("c", "L", "a0", { parentId: "p" }),
      item("live", "L", "a1"),
      item("t2i", "T2", "a0"),
    ],
    groups: [
      { id: "G", name: "G", position: "a0", trashedAt: DAYS_AGO(1) },
      { id: "H", name: "H", position: "a1", trashedAt: null },
    ],
    memberships: [
      { id: "mT", groupId: "H", listId: "T", position: "a0" },
      { id: "mG", groupId: "G", listId: "L", position: "a0" },
    ],
  });

  it("список уходит с записями и членствами, остальная корзина остаётся", () => {
    expect(planDeleteForever(space, "list", "T")).toEqual({
      lists: ["T"],
      items: ["ti"],
      groups: [],
      memberships: ["mT"],
    });
  });

  it("пункт уходит с подпунктами", () => {
    expect(planDeleteForever(space, "item", "p")).toEqual({
      lists: [],
      items: ["p", "c"],
      groups: [],
      memberships: [],
    });
  });

  it("группа уходит со своими членствами, списки остаются", () => {
    expect(planDeleteForever(space, "group", "G")).toEqual({
      lists: [],
      items: [],
      groups: ["G"],
      memberships: ["mG"],
    });
  });

  it("живое и спрятанное внутри удалённого так не удаляется", () => {
    const empty = { lists: [], items: [], groups: [], memberships: [] };
    expect(planDeleteForever(space, "list", "L")).toEqual(empty);
    expect(planDeleteForever(space, "item", "live")).toEqual(empty);
    // Запись удалённого списка вернётся вместе с ним — отдельно её нет.
    expect(planDeleteForever(space, "item", "ti")).toEqual(empty);
    expect(planDeleteForever(space, "group", "H")).toEqual(empty);
  });
});

describe("markNoteHistory", () => {
  it("помечает версию, которую никто не продолжил", () => {
    const history = markNoteHistory([
      { timestamp: "1", at: "", note: "a", rev: "r1", baseRev: null },
      { timestamp: "2", at: "", note: "b (устройство A)", rev: "r2", baseRev: "r1" },
      { timestamp: "3", at: "", note: "c (устройство B)", rev: "r3", baseRev: "r1" },
    ]);
    expect(history.map((h) => [h.rev, h.current, h.lostInConflict])).toEqual([
      ["r3", true, false],
      ["r2", false, true],
      ["r1", false, false],
    ]);
  });

  it("обычная цепочка правок без конфликтов", () => {
    const history = markNoteHistory([
      { timestamp: "1", at: "", note: "a", rev: "r1", baseRev: null },
      { timestamp: "2", at: "", note: "b", rev: "r2", baseRev: "r1" },
    ]);
    expect(history.some((h) => h.lostInConflict)).toBe(false);
  });
});

describe("normalizeNote", () => {
  it("как в облачной версии", () => {
    expect(normalizeNote("  a\r\nb  ")).toBe("a\nb");
    expect(normalizeNote("   ")).toBeNull();
  });
});
