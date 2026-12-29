import { describe, expect, it } from "vitest";

import { buildCloudExport, orderKeyAt, type CloudSpaceRows } from "./cloud-export";
import { MAX_ITEMS_PER_LIST, MAX_SUB_ITEMS_PER_ITEM } from "./limits";

type Item = CloudSpaceRows["lists"][number]["items"][number];

const item = (id: string, overrides: Partial<Item> = {}): Item => ({
  id,
  parentId: null,
  name: id,
  note: null,
  statusText: null,
  isCompleted: false,
  status: "NOT_STARTED",
  ...overrides,
});

const space = (overrides: Partial<CloudSpaceRows> = {}): CloudSpaceRows => ({
  name: "Дом",
  isDefault: false,
  lists: [],
  groups: [],
  ...overrides,
});

const NOW = new Date("2026-12-28T10:00:00.000Z");

function build(...spaces: CloudSpaceRows[]) {
  const result = buildCloudExport(spaces, NOW);
  if (!result.ok) throw new Error(result.where);
  return JSON.parse(result.text);
}

describe("orderKeyAt", () => {
  it("повторяет ключи добавления в конец нового приложения", () => {
    expect([0, 1, 61, 62, 63, 62 + 62 ** 2 - 1, 62 + 62 ** 2].map(orderKeyAt)).toEqual([
      "a0", "a1", "az", "b00", "b01", "bzz", "c000",
    ]);
  });

  it("строго возрастает", () => {
    const keys = Array.from({ length: 5000 }, (_, index) => orderKeyAt(index));
    expect(keys.every((key, index) => index === 0 || (keys[index - 1] ?? "") < key)).toBe(true);
  });
});

describe("buildCloudExport", () => {
  it("пишет открытую копию формата нового приложения", () => {
    expect(build(space({ name: null, isDefault: true }))).toEqual({
      format: "smart-lists-backup",
      version: 1,
      exportedAt: "2026-12-28T10:00:00.000Z",
      encryption: null,
      data: {
        spaces: [
          { name: null, isDefault: true, trashedAt: null, lists: [], items: [], groups: [], memberships: [] },
        ],
      },
    });
  });

  it("нумерует пункты и подпункты каждого родителя отдельно", () => {
    const file = build(
      space({
        lists: [
          {
            id: "l1",
            title: "Покупки",
            note: "к выходным",
            items: [
              item("b"),
              item("b2", { parentId: "b" }),
              item("a", { statusText: "в пути", note: "ржаной" }),
              item("b1", { parentId: "b" }),
            ],
          },
          { id: "l2", title: "Дела", note: null, items: [item("c")] },
        ],
        groups: [{ id: "g1", name: "Быт", listIds: ["l2", "l1"] }],
      }),
    );
    const [exported] = file.data.spaces;
    expect(
      exported.items.map((row: Record<string, unknown>) => [row.ref, row.listRef, row.parentRef, row.position]),
    ).toEqual([
      ["b", "l1", null, "a0"],
      ["b2", "l1", "b", "a0"],
      ["a", "l1", null, "a1"],
      ["b1", "l1", "b", "a1"],
      ["c", "l2", null, "a0"],
    ]);
    expect(exported.items[2]).toMatchObject({ statusText: "в пути", note: "ржаной" });
    expect(exported.memberships).toEqual([
      { groupRef: "g1", listRef: "l2", position: "a0" },
      { groupRef: "g1", listRef: "l1", position: "a1" },
    ]);
  });

  it("берёт статус так же, как его показывает приложение", () => {
    const file = build(
      space({
        lists: [
          {
            id: "l1",
            title: "Статусы",
            note: null,
            items: [
              item("done", { isCompleted: true, status: "IN_PROGRESS" }),
              item("stale", { isCompleted: false, status: "COMPLETED" }),
              item("later", { status: "DEFERRED" }),
            ],
          },
        ],
      }),
    );
    expect(file.data.spaces[0].items.map((row: { status: string }) => row.status)).toEqual([
      "COMPLETED", "NOT_STARTED", "DEFERRED",
    ]);
  });

  it("обрезает края названий и не теряет строку с пустым названием", () => {
    const file = build(
      space({ lists: [{ id: "l1", title: "  Дача ", note: null, items: [item("x", { name: "   " })] }] }),
    );
    expect(file.data.spaces[0].lists[0].title).toBe("Дача");
    expect(file.data.spaces[0].items[0].name).toBe("—");
  });

  const list = (items: Item[], overrides: { title?: string; note?: string } = {}): CloudSpaceRows =>
    space({ lists: [{ id: "l1", title: "Список", note: null, items, ...overrides }] });
  const many = (count: number, parentId: string | null) =>
    Array.from({ length: count }, (_, index) => item(`${parentId ?? "top"}${index}`, { parentId }));

  it.each([
    ["длинное название списка", list([], { title: "я".repeat(51) }), `${"я".repeat(40)}…`],
    ["длинная заметка списка", list([], { note: "я".repeat(4001) }), "Список"],
    ["длинное название пункта", list([item("x", { name: "я".repeat(201) })]), `${"я".repeat(40)}…`],
    ["длинная заметка пункта", list([item("Хлеб", { note: "я".repeat(4001) })]), "Хлеб"],
    ["длинное состояние", list([item("Хлеб", { statusText: "я".repeat(121) })]), "Хлеб"],
    ["лишние пункты", list(many(MAX_ITEMS_PER_LIST + 1, null)), "Список"],
    ["лишние подпункты", list([item("p"), ...many(MAX_SUB_ITEMS_PER_ITEM + 1, "p")]), "Список"],
  ])("не обрезает молча: %s", (_title, rows, where) => {
    expect(buildCloudExport([rows], NOW)).toEqual({ ok: false, error: "doesNotFit", where });
  });
});
