"use server";

/**
 * Выгрузка собственных данных в файл для переноса в новое приложение (этап 6
 * плана `docs/local-first-plan.md`). Только читает: в облаке ничего не меняется.
 */

import { auth } from "@/auth";
import { Prisma } from "@/generated/prisma/client";
import { buildCloudExport, type CloudSpaceRows } from "@/lib/cloud-export";
import { hashId, logger } from "@/lib/logger";
import { withSpaceDb, withUserDb } from "@/lib/scoped-db";
import { consumeMutationBudget } from "@/lib/usage";

/** Пространство читается несколькими запросами; снимок у них должен быть один. */
const READ_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 20_000,
};

type ExportResult =
  | { success: true; text: string }
  | { success: false; error: string; where?: string };

export async function exportCloudData(): Promise<ExportResult> {
  const session = await auth();
  if (!session?.user?.id) return { success: false, error: "unauthorized" };
  const userId = session.user.id;
  // Действие ничего не пишет, но читает всё сразу: бюджет не даёт гонять его в цикле.
  if (!(await consumeMutationBudget(userId))) {
    return { success: false, error: "dailyLimitReached" };
  }

  try {
    const spaces = await withUserDb(userId, (tx) =>
      tx.space.findMany({
        where: { userId },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: { id: true, name: true, isDefault: true },
      }),
    );

    const rows: CloudSpaceRows[] = [];
    for (const space of spaces) {
      rows.push(await readSpace(userId, space));
    }

    const file = buildCloudExport(rows, new Date());
    if (!file.ok) return { success: false, error: file.error, where: file.where };

    logger.info(
      {
        action: "exportCloudData",
        user: hashId(userId),
        spaces: rows.length,
        lists: rows.reduce((sum, space) => sum + space.lists.length, 0),
        bytes: file.text.length,
      },
      "Данные выгружены в файл",
    );
    return { success: true, text: file.text };
  } catch (error) {
    logger.error({ error, action: "exportCloudData" }, "Не удалось выгрузить данные");
    return { success: false, error: "unknownError" };
  }
}

async function readSpace(
  userId: string,
  space: { id: string; name: string | null; isDefault: boolean },
): Promise<CloudSpaceRows> {
  return withSpaceDb(
    userId,
    space.id,
    async (tx) => {
      // Чужие списки, которыми поделились с пользователем, принадлежат другому
      // человеку и в файл не попадают — отсюда ownerId, а не listInSpaceWhere.
      const own = { ownerId: userId, spaceId: space.id };
      const lists = await tx.list.findMany({
        where: own,
        // Обратный порядок показа: импорт создаёт списки по одному, и новые
        // оказываются сверху.
        orderBy: [{ createdAt: "asc" }, { id: "desc" }],
        select: {
          id: true,
          title: true,
          note: true,
          items: {
            orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              parentId: true,
              name: true,
              note: true,
              statusText: true,
              isCompleted: true,
              status: true,
            },
          },
        },
      });
      const groups = await tx.listGroup.findMany({
        where: { userId, spaceId: space.id },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          name: true,
          listMemberships: {
            where: { list: own },
            // При равных позициях интерфейс сохраняет порядок списков.
            orderBy: [
              { position: "asc" },
              { list: { createdAt: "desc" } },
              { listId: "asc" },
            ],
            select: { listId: true },
          },
        },
      });
      return {
        name: space.name,
        isDefault: space.isDefault,
        lists,
        groups: groups.map((group) => ({
          id: group.id,
          name: group.name,
          listIds: group.listMemberships.map(({ listId }) => listId),
        })),
      };
    },
    READ_OPTIONS,
  );
}
