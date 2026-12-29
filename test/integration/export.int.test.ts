/**
 * @file export.int.test.ts
 * @description Выгрузка собственных данных для переноса в новое приложение.
 *
 * Главное: в файл попадает всё своё и ничего чужого, а порядок совпадает с
 * тем, что человек видит на экране.
 */

import { describe, expect, it } from "vitest";

import { exportCloudData } from "@/app/actions/export";
import { makeItem, makeList, makeSpace, makeUser, shareList } from "./factories";
import { clearSession, prisma, setSessionUser } from "./setup";

type Row = Record<string, unknown>;
type ExportedSpace = {
  name: string | null;
  isDefault: boolean;
  lists: Row[];
  items: Row[];
  groups: Row[];
  memberships: Row[];
};

async function exported(): Promise<{ text: string; spaces: ExportedSpace[] }> {
  const result = await exportCloudData();
  if (!result.success) throw new Error(result.error);
  return { text: result.text, spaces: JSON.parse(result.text).data.spaces };
}

async function makeGroup(userId: string, spaceId: string, name: string, position: number) {
  return prisma.listGroup.create({ data: { userId, spaceId, name, position } });
}

async function place(groupId: string, listId: string, position: number) {
  await prisma.listGroupMembership.create({ data: { groupId, listId, position } });
}

/** Пункты одного уровня в порядке ключей. */
function names(space: ExportedSpace, listId: string, parentRef: string | null): unknown[] {
  return space.items
    .filter((row) => row.listRef === listId && row.parentRef === parentRef)
    .sort((a, b) => (String(a.position) < String(b.position) ? -1 : 1))
    .map((row) => row.name);
}

describe("exportCloudData", () => {
  it("отказывает без сессии", async () => {
    clearSession();
    expect(await exportCloudData()).toEqual({ success: false, error: "unauthorized" });
  });

  it("выгружает все пространства с содержимым и порядком", async () => {
    const user = await makeUser();
    const work = await makeSpace(user.id, "Работа");
    const older = await makeList(user.id, user.defaultSpaceId, { title: "Старый" });
    const newer = await makeList(user.id, user.defaultSpaceId, { title: "Новый" });
    await prisma.list.update({
      where: { id: older.id },
      data: { createdAt: new Date("2026-01-01T00:00:00Z"), note: "к выходным" },
    });
    const report = await makeList(user.id, work.id, { title: "Отчёт" });

    // Добавлены не в том порядке, в котором показываются.
    const bread = await makeItem(older.id, { name: "Хлеб", position: 2.5 });
    const milk = await makeItem(older.id, { name: "Молоко", position: -1 });
    await makeItem(older.id, { name: "Сыр", position: 2.75, isCompleted: true });
    await makeItem(older.id, { name: "Второй", position: 2, parentId: milk.id });
    await makeItem(older.id, { name: "Первый", position: 1, parentId: milk.id });
    await prisma.item.update({
      where: { id: bread.id },
      data: { status: "IN_PROGRESS", statusText: "в пекарне", note: "ржаной" },
    });

    const later = await makeGroup(user.id, user.defaultSpaceId, "Потом", 2);
    const home = await makeGroup(user.id, user.defaultSpaceId, "Быт", 1);
    await place(home.id, older.id, 5);
    await place(home.id, newer.id, 1);

    setSessionUser(user.id);
    const { spaces } = await exported();

    expect(spaces.map(({ name, isDefault }) => [name, isDefault])).toEqual([
      [null, true],
      ["Работа", false],
    ]);
    const [main, second] = spaces;
    expect(main.lists).toEqual([
      { ref: older.id, title: "Старый", note: "к выходным", trashedAt: null },
      { ref: newer.id, title: "Новый", note: null, trashedAt: null },
    ]);
    expect(names(main, older.id, null)).toEqual(["Молоко", "Хлеб", "Сыр"]);
    expect(names(main, older.id, milk.id)).toEqual(["Первый", "Второй"]);
    expect(main.items).toHaveLength(5);
    expect(main.items.find((row) => row.name === "Хлеб")).toMatchObject({
      status: "IN_PROGRESS",
      statusText: "в пекарне",
      note: "ржаной",
    });
    expect(main.items.find((row) => row.name === "Сыр")).toMatchObject({ status: "COMPLETED" });
    expect(main.groups.map((row) => row.ref)).toEqual([home.id, later.id]);
    expect(main.memberships).toEqual([
      { groupRef: home.id, listRef: newer.id, position: "a0" },
      { groupRef: home.id, listRef: older.id, position: "a1" },
    ]);
    expect(second.lists.map((row) => row.ref)).toEqual([report.id]);
  });

  it("не включает чужие списки, даже доступные и лежащие в своей группе", async () => {
    const owner = await makeUser();
    const user = await makeUser();
    const shared = await makeList(owner.id, owner.defaultSpaceId, { title: "Чужой общий" });
    await makeItem(shared.id, { name: "Чужой пункт" });
    await makeList(owner.id, owner.defaultSpaceId, { title: "Чужой личный" });
    await shareList(shared.id, user.id);
    const group = await makeGroup(user.id, user.defaultSpaceId, "Общее", 1);
    await place(group.id, shared.id, 1);
    // Чужое размещение моего списка тоже не моё.
    const mine = await makeList(user.id, user.defaultSpaceId, { title: "Мой" });
    await makeItem(mine.id, { name: "Добавил другой", addedById: owner.id });
    await shareList(mine.id, owner.id);
    const foreignGroup = await makeGroup(owner.id, owner.defaultSpaceId, "Чужая группа", 1);
    await place(foreignGroup.id, mine.id, 1);

    setSessionUser(user.id);
    const { text, spaces } = await exported();

    expect(text).not.toContain("Чуж");
    expect(text).not.toContain(owner.id);
    expect(text).not.toContain(user.id);
    expect(spaces).toHaveLength(1);
    expect(spaces[0].lists.map((row) => row.title)).toEqual(["Мой"]);
    expect(spaces[0].items.map((row) => row.name)).toEqual(["Добавил другой"]);
    expect(spaces[0].groups).toHaveLength(1);
    expect(spaces[0].memberships).toEqual([]);
  });

  it("называет место, которое не поместится, и ничего не отдаёт", async () => {
    const user = await makeUser();
    const list = await makeList(user.id, user.defaultSpaceId, { title: "Архив" });
    await prisma.list.update({ where: { id: list.id }, data: { note: "я".repeat(4001) } });

    setSessionUser(user.id);
    expect(await exportCloudData()).toEqual({
      success: false,
      error: "doesNotFit",
      where: "Архив",
    });
  });

  it("не меняет данные", async () => {
    const user = await makeUser();
    const list = await makeList(user.id, user.defaultSpaceId);
    await makeItem(list.id);
    const before = await prisma.list.findMany({ include: { items: true } });

    setSessionUser(user.id);
    await exported();

    expect(await prisma.list.findMany({ include: { items: true } })).toEqual(before);
  });
});
