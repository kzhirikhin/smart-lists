/**
 * Файл, который выгружает нынешнее облачное приложение, должен открываться
 * здесь без особого импорта. Выгрузку собирает настоящий модуль облачного
 * приложения, читает настоящий разбор копии: разойдутся форматы — упадёт тест.
 */

import { describe, expect, it } from "vitest";

import { keyBetween } from "@/data/order";

import { buildCloudExport, orderKeyAt, type CloudSpaceRows } from "../../../src/lib/cloud-export";
import { openBackupFile } from "./file";
import { summarizeSpace } from "./format";

const item = (id: string, name: string, parentId: string | null = null) => ({
  id,
  parentId,
  name,
  note: null,
  statusText: null,
  isCompleted: false,
  status: "NOT_STARTED" as const,
});

const SPACES: CloudSpaceRows[] = [
  {
    name: null,
    isDefault: true,
    lists: [
      // Предельные размеры: граница у двух приложений одна.
      {
        id: "cmabc0001",
        title: "x".repeat(50),
        note: "n".repeat(4000),
        items: [
          ...Array.from({ length: 500 }, (_, n) => item(`top${n}`, `Пункт ${n}`)),
          ...Array.from({ length: 100 }, (_, n) => item(`sub${n}`, "y".repeat(200), "top0")),
        ],
      },
      {
        id: "cmabc0002",
        title: "Дела",
        note: null,
        items: [{ ...item("i1", " "), isCompleted: true, statusText: "s".repeat(120), note: "" }],
      },
    ],
    groups: [
      { id: "g1", name: "Быт", listIds: ["cmabc0002", "cmabc0001"] },
      { id: "g2", name: "Пустая", listIds: [] },
    ],
  },
  { name: "Работа", isDefault: false, lists: [], groups: [] },
];

describe("файл из облачного приложения", () => {
  it("открывается без пароля, количество и порядок сходятся", async () => {
    const file = buildCloudExport(SPACES, new Date("2026-12-28T10:00:00.000Z"));
    if (!file.ok) throw new Error(file.where);
    const opened = await openBackupFile(file.text, null);
    if (!opened.ok) throw new Error(opened.error);

    expect(opened.encrypted).toBe(false);
    expect(opened.data).toEqual(JSON.parse(file.text).data);
    expect(opened.data.spaces.map((space) => [space.name, summarizeSpace(space)])).toEqual([
      [null, { lists: 2, items: 601, groups: 2, trashed: 0 }],
      ["Работа", { lists: 0, items: 0, groups: 0, trashed: 0 }],
    ]);
    const [main] = opened.data.spaces;
    const byPosition = (main?.items ?? [])
      .filter((row) => row.listRef === "cmabc0001" && row.parentRef === null)
      .toSorted((a, b) => (a.position < b.position ? -1 : 1));
    expect(byPosition.map((row) => row.name)).toEqual(Array.from({ length: 500 }, (_, n) => `Пункт ${n}`));
  });

  it("ключи порядка — те же, что при добавлении в конец", () => {
    let key: string | null = null;
    for (let index = 0; index < 5000; index++) {
      key = keyBetween(key, null);
      expect(orderKeyAt(index)).toBe(key);
    }
  });
});
