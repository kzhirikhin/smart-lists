import { describe, expect, it } from "vitest";

import { BACKUP_FORMAT, parseBackupData, summarizeSpace, type BackupData, type BackupSpace } from "./format";
import { createBackupFile, inspectBackupFile, openBackupFile, toBase64 } from "./file";
import { toBackupSpace, withoutTrash } from "./content";
import { uniqueSpaceName } from "./service";

const space = (overrides: Partial<BackupSpace> = {}): BackupSpace => ({
  name: "Дом",
  isDefault: false,
  trashedAt: null,
  lists: [
    { ref: "l1", title: "Покупки", note: "к выходным", trashedAt: null },
    { ref: "l2", title: "Старое", note: null, trashedAt: "2026-12-01T00:00:00.000Z" },
  ],
  items: [
    { ref: "i1", listRef: "l1", parentRef: null, name: "Молоко", status: "NOT_STARTED", statusText: null, note: null, position: "a0", trashedAt: null },
    { ref: "i2", listRef: "l1", parentRef: "i1", name: "Безлактозное", status: "COMPLETED", statusText: "есть", note: "заметка", position: "a0", trashedAt: null },
    { ref: "i3", listRef: "l1", parentRef: null, name: "Хлеб", status: "IN_PROGRESS", statusText: null, note: null, position: "a1", trashedAt: "2026-12-02T00:00:00.000Z" },
  ],
  groups: [{ ref: "g1", name: "Быт", position: "a0", trashedAt: null }],
  memberships: [{ groupRef: "g1", listRef: "l1", position: "a0" }],
  ...overrides,
});

const ITEM = space().items[0] as BackupSpace["items"][number];
const SUB = space().items[1] as BackupSpace["items"][number];
const LIST = space().lists[0] as BackupSpace["lists"][number];

const data = (): BackupData => ({ spaces: [{ ...space(), name: null, isDefault: true }, space()] });

// Детерминированная «случайность» и дешёвые параметры не нужны: тест
// проверяет настоящие параметры, просто их немного.
const fixedRandom = (length: number) => new Uint8Array(length).fill(7);

describe("parseBackupData", () => {
  it("принимает корректную копию", () => {
    const parsed = parseBackupData(data());
    expect(parsed).toEqual({ ok: true, data: data() });
  });

  it("обрезает пробелы по краям, как обычный ввод", () => {
    const parsed = parseBackupData({ spaces: [space({ name: "  Дом  " })] });
    expect(parsed.ok && parsed.data.spaces[0]?.name).toBe("Дом");
  });

  const broken: [string, unknown][] = [
    ["не объект", []],
    ["пустое имя пространства", { spaces: [space({ name: "" })] }],
    ["слишком длинное название", { spaces: [space({ lists: [{ ref: "l1", title: "x".repeat(51), note: null, trashedAt: null }], items: [], memberships: [] })] }],
    ["неизвестный статус", { spaces: [space({ items: [{ ...ITEM, status: "DONE" as unknown as "COMPLETED" }] })] }],
    ["запись чужого списка", { spaces: [space({ items: [{ ...ITEM, listRef: "nope" }] })] }],
    ["подпункт подпункта", { spaces: [space({ items: [...space().items, { ...SUB, ref: "i4", parentRef: "i2" }] })] }],
    ["повтор ссылки", { spaces: [space({ lists: [...space().lists, { ...LIST }] })] }],
    ["размещение без группы", { spaces: [space({ memberships: [{ groupRef: "g9", listRef: "l1", position: "a0" }] })] }],
    ["два основных", { spaces: [{ ...space(), isDefault: true, name: null }, { ...space(), isDefault: true, name: null }] }],
    ["ссылка со спецсимволами", { spaces: [space({ groups: [{ ref: "../x", name: "a", position: "a0", trashedAt: null }], memberships: [] })] }],
    ["не дата", { spaces: [space({ trashedAt: "вчера" })] }],
    [
      "больше записей, чем лимит списка",
      {
        spaces: [
          space({
            items: Array.from({ length: 501 }, (_, n) => ({ ...ITEM, ref: `x${n}` })),
          }),
        ],
      },
    ],
  ];
  for (const [title, value] of broken) {
    it(`отклоняет: ${title}`, () => {
      expect(parseBackupData(value)).toEqual({ ok: false, error: "invalidData" });
    });
  }
});

describe("summarizeSpace", () => {
  it("считает живое отдельно от корзины", () => {
    expect(summarizeSpace(space())).toEqual({ lists: 1, items: 2, groups: 1, trashed: 2 });
  });
});

// Ключ считается с настоящими параметрами Argon2id, до трёх раз за тест: на
// медленной машине это около 5 с — ровно предел Vitest по умолчанию.
describe("файл копии", { timeout: 30_000 }, () => {
  it("открытая копия читается без пароля", async () => {
    const text = await createBackupFile(data(), { password: null });
    expect(inspectBackupFile(text)).toMatchObject({ ok: true, encrypted: false });
    expect(await openBackupFile(text, null)).toMatchObject({ ok: true, data: data(), encrypted: false });
  });

  it("зашифрованная копия не содержит открытого текста и открывается только паролем", async () => {
    const text = await createBackupFile(data(), { password: "правильный пароль", random: fixedRandom });
    expect(text).not.toContain("Молоко");
    expect(text).not.toContain("Покупки");
    expect(await openBackupFile(text, null)).toEqual({ ok: false, error: "passwordRequired" });
    expect(await openBackupFile(text, "неправильный пароль")).toEqual({ ok: false, error: "wrongPassword" });
    expect(await openBackupFile(text, "правильный пароль")).toMatchObject({ ok: true, data: data(), encrypted: true });
  });

  it("подмена шифртекста или заголовка отвергается", async () => {
    const text = await createBackupFile(data(), { password: "правильный пароль", random: fixedRandom });
    const envelope = JSON.parse(text);
    const bytes = Uint8Array.from(atob(envelope.ciphertext), (c) => c.charCodeAt(0));
    bytes[10] = (bytes[10] ?? 0) ^ 1;
    const tampered = JSON.stringify({ ...envelope, ciphertext: toBase64(bytes) });
    expect(await openBackupFile(tampered, "правильный пароль")).toEqual({ ok: false, error: "wrongPassword" });
    const redated = JSON.stringify({ ...envelope, exportedAt: "2020-01-01T00:00:00.000Z" });
    expect(await openBackupFile(redated, "правильный пароль")).toEqual({ ok: false, error: "wrongPassword" });
  });

  it("не считает ключ с параметрами вне пределов", async () => {
    const text = await createBackupFile(data(), { password: "правильный пароль", random: fixedRandom });
    const envelope = JSON.parse(text);
    for (const kdf of [{ m: 10_000_000 }, { t: 1000 }, { p: 4 }, { salt: "AAAA" }]) {
      const changed = JSON.stringify({ ...envelope, encryption: { ...envelope.encryption, kdf: { ...envelope.encryption.kdf, ...kdf } } });
      expect(inspectBackupFile(changed), JSON.stringify(kdf)).toEqual({ ok: false, error: "invalidData" });
    }
  });

  it("отличает чужой файл, другую версию и мусор", () => {
    expect(inspectBackupFile("не json")).toEqual({ ok: false, error: "notJson" });
    expect(inspectBackupFile(JSON.stringify({ format: "other" }))).toEqual({ ok: false, error: "unknownFormat" });
    expect(inspectBackupFile(JSON.stringify({ format: BACKUP_FORMAT, version: 2 }))).toEqual({
      ok: false,
      error: "unsupportedVersion",
    });
  });

  it("не создаёт копию с коротким паролем", async () => {
    await expect(createBackupFile(data(), { password: "короткий" })).rejects.toThrow();
  });
});

describe("toBackupSpace", () => {
  it("списки — от старых к новым, ссылки сходятся, сирот нет", () => {
    const result = toBackupSpace(
      { name: "Дом", isDefault: false, trashedAt: null },
      {
        lists: [
          { id: "b", title: "Новый", note: null, noteRev: null, trashedAt: null, createdAt: "2026-12-02" },
          { id: "a", title: "Старый", note: null, noteRev: null, trashedAt: null, createdAt: "2026-12-01" },
        ],
        items: [
          { id: "p", listId: "a", parentId: null, name: "Пункт", status: "NOT_STARTED", statusText: null, note: null, noteRev: null, position: "a0", trashedAt: null },
          { id: "c", listId: "a", parentId: "gone", name: "Сирота", status: "NOT_STARTED", statusText: null, note: null, noteRev: null, position: "a0", trashedAt: null },
        ],
        groups: [],
        memberships: [{ id: "m", groupId: "missing", listId: "a", position: "a0" }],
      },
    );
    expect(result.lists.map((l) => l.ref)).toEqual(["a", "b"]);
    expect(result.items.map((i) => i.ref)).toEqual(["p"]);
    expect(result.memberships).toEqual([]);
    expect(parseBackupData({ spaces: [result] }).ok).toBe(true);
  });

  it("без корзины остаётся только видимое", () => {
    const trashedAt = "2026-12-05";
    const list = { note: null, noteRev: null, trashedAt: null, createdAt: "2026-12-01" };
    const item = {
      parentId: null, status: "NOT_STARTED" as const, statusText: null, note: null, noteRev: null, position: "a0", trashedAt: null,
    };
    const result = toBackupSpace(
      { name: "Дом", isDefault: false, trashedAt: null },
      withoutTrash({
        lists: [
          { ...list, id: "live", title: "Живой" },
          { ...list, id: "dead", title: "Удалённый", trashedAt },
        ],
        items: [
          { ...item, id: "p", listId: "live", name: "Пункт" },
          // Список подпункта отстал после переноса родителя, но он виден.
          { ...item, id: "c", listId: "dead", parentId: "p", name: "Подпункт" },
          { ...item, id: "t", listId: "live", name: "В корзине", trashedAt },
          { ...item, id: "tc", listId: "live", parentId: "t", name: "Подпункт удалённого" },
          { ...item, id: "d", listId: "dead", name: "В удалённом списке" },
        ],
        groups: [
          { id: "g", name: "Группа", position: "a0", trashedAt: null },
          { id: "gt", name: "Удалённая", position: "a1", trashedAt },
        ],
        memberships: [
          { id: "1", groupId: "g", listId: "live", position: "a0" },
          { id: "2", groupId: "gt", listId: "live", position: "a0" },
          { id: "3", groupId: "g", listId: "dead", position: "a1" },
        ],
      }),
    );
    expect(result.lists.map((l) => l.ref)).toEqual(["live"]);
    expect(result.items.map((i) => [i.ref, i.listRef])).toEqual([["p", "live"], ["c", "live"]]);
    expect(result.groups.map((g) => g.ref)).toEqual(["g"]);
    expect(result.memberships).toEqual([{ groupRef: "g", listRef: "live", position: "a0" }]);
    expect(parseBackupData({ spaces: [result] }).ok).toBe(true);
  });
});

describe("uniqueSpaceName", () => {
  it("добавляет номер при совпадении и не выходит за 50 символов", () => {
    expect(uniqueSpaceName("Дом", new Set())).toBe("Дом");
    expect(uniqueSpaceName("Дом", new Set(["Дом", "Дом (2)"]))).toBe("Дом (3)");
    const long = "я".repeat(50);
    expect(uniqueSpaceName(long, new Set([long]))).toHaveLength(50);
  });
});
