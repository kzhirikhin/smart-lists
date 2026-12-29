/**
 * Открытие локальной базы и смена её защиты.
 *
 * Evolu хранит секреты владельцев (AppOwner — то, что записано во фразе
 * восстановления) в «базе устройства». Её ключ задаёт режим входа, и режим
 * фиксирован на имя приложения: другой режим открывает другую базу
 * устройства. Данные владельца лежат в его собственной базе, зашифрованной
 * ключом из его секрета, поэтому смена режима — это перенос секретов в другую
 * базу устройства, а списки остаются на месте.
 *
 * - InstantStart (по умолчанию, решение 2026-12-04): ключ базы устройства
 *   публичный, база открывается без вопроса. Кто может прочитать хранилище
 *   браузера, тот прочитает и фразу, а с ней все данные.
 * - Passkey (этап 5.2): ключ базы устройства (DeviceSecret) завёрнут ключом,
 *   который выдаёт passkey через WebAuthn PRF. Без passkey базу не открыть.
 *
 * При включении passkey старая база устройства InstantStart удаляется
 * целиком: пока она есть, фраза лежит в ней с публичным ключом, и защита
 * ничего бы не значила.
 *
 * База открывается без сети: `transports: []` — без этого Evolu подключился бы
 * к своему публичному relay. Выбранные пространства подключает к своему
 * серверу `src/sync/engine.ts`, и только после явного включения.
 */

import {
  AppName,
  createEvoluApp,
  createOwnerSecret,
  forgetWrappedDeviceSecret,
  hasWrappedDeviceSecret,
  mnemonicToOwnerSecret,
  subscribeAppOwnerState,
  type AppOwner,
  type AppOwnerEvolu,
  type DeviceSecret,
  type EvoluApp,
  type EvoluAppAuth,
  type Mnemonic,
  type NonEmptyTrimmedString100,
  type OwnerId,
  type OwnerSecret,
} from "@evolu/common";
import { createEvoluDeps, createPasskeyAuth, createRun, type PasskeyAuth } from "@evolu/web";

import { APP_NAME, deviceDirectoryName } from "./device-directory";
import { Schema, type AppSchema } from "./schema";

export { APP_NAME };

export type Protection = "none" | "passkey";

export type Database = {
  readonly app: EvoluApp<AppSchema>;
  readonly evolu: AppOwnerEvolu<AppSchema>;
  readonly appOwner: AppOwner;
  readonly protection: Protection;
};

const appName = AppName.orThrow(APP_NAME);

/**
 * Один Run на вкладку: приложение Evolu и passkey должны жить не дольше
 * Run, который их создал, а смена защиты пересоздаёт приложение.
 */
const deps = createEvoluDeps();
const run = createRun(deps);

/** Что воркер Evolu знает о соединениях; читает `src/sync/engine.ts`. */
export const syncState = deps.syncState;

/** Есть ли на устройстве защита passkey — без вопроса пользователю. */
export function hasPasskeyProtection(): Promise<boolean> {
  return run.orThrow(hasWrappedDeviceSecret(appName));
}

/**
 * Passkey для разблокировки или включения защиты. Подписи видны в менеджере
 * паролей. Объект нужно закрыть (`asyncDispose`), когда он больше не нужен.
 */
export function createPasskey(): Promise<PasskeyAuth> {
  return run.orThrow(createPasskeyAuth({ appName, rpName: "Smart Lists", userName: "Smart Lists" }));
}

function createApp(auth: EvoluAppAuth, createFirstAppOwner: boolean): Promise<EvoluApp<AppSchema>> {
  return run.orThrow(createEvoluApp(Schema, { appName, auth, createFirstAppOwner, transports: [] }));
}

/** Ждёт, когда во вкладке откроется владелец (`id` — конкретный). */
function openCurrent(app: EvoluApp<AppSchema>, protection: Protection, id?: OwnerId): Promise<Database> {
  return new Promise<Database>((resolve) => {
    const unsubscribe = subscribeAppOwnerState(app.current, (state) => {
      if (state.type !== "Open") return;
      if (id && state.current.appOwner.id !== id) return;
      queueMicrotask(() => unsubscribe());
      resolve({ app, evolu: state.evolu, appOwner: state.current.appOwner, protection });
    });
  });
}

/** Открывает владельца и отдаёт его, когда вкладка на него переключилась. */
function ownerOf(app: EvoluApp<AppSchema>, id: OwnerId): Promise<AppOwner> {
  return new Promise<AppOwner>((resolve) => {
    const check = () => {
      const current = app.current.get();
      if (current?.appOwner.id !== id) return false;
      queueMicrotask(() => unsubscribe());
      resolve(current.appOwner);
      return true;
    };
    const unsubscribe = app.current.subscribe(() => void check());
    if (!check()) app.open(id);
  });
}

type OwnerBackup = { secret: OwnerSecret; name: NonEmptyTrimmedString100 | null };

/**
 * Секреты всех владельцев базы устройства — для переноса в другую. Список
 * идёт от последнего открытого; возвращается в обратном порядке, чтобы
 * последним добавился и открылся тот, с которым работали.
 */
async function collectOwners(app: EvoluApp<AppSchema>): Promise<OwnerBackup[]> {
  const owners: OwnerBackup[] = [];
  for (const entry of app.appOwners.get()) {
    const owner = await ownerOf(app, entry.id);
    owners.push({ secret: mnemonicToOwnerSecret(owner.mnemonic), name: entry.name });
  }
  return owners.reverse();
}

async function addOwners(app: EvoluApp<AppSchema>, owners: readonly OwnerBackup[]): Promise<void> {
  for (const { secret, name } of owners) {
    const added = await app.add(secret, name ?? undefined);
    if (!added.ok) throw new Error("Не удалось перенести владельца");
  }
}

async function directoryExists(name: string): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    await root.getDirectoryHandle(name);
    return true;
  } catch {
    return false;
  }
}

/**
 * Удаляет каталог базы устройства. Воркер Evolu закрывает базу не сразу после
 * закрытия приложения (в Chromium ~3 с), а другая вкладка может держать её
 * дольше, поэтому попытки повторяются. Не вышло — повторится при следующем
 * запуске с passkey.
 */
async function removeDirectory(name: string, attempts = 120): Promise<boolean> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(name, { recursive: true });
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return true;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return false;
}

/** Обычный запуск без защиты. */
export async function openDatabase(): Promise<Database> {
  return openCurrent(await createApp({ type: "InstantStart" }, true), "none");
}

/**
 * Запуск с разблокированным passkey. Если на устройстве осталась база
 * InstantStart (защиту только что включили, или прошлый перенос прервался),
 * её владельцы переносятся сюда, а сама она удаляется. Перенос повторяемый:
 * тот же секрет добавляется в ту же строку.
 *
 * Удаление ждётся до конца: пока каталог цел, фраза лежит в нём с публичным
 * ключом, и закрытая раньше времени вкладка оставила бы её до следующей
 * разблокировки.
 */
export async function openProtectedDatabase(secret: DeviceSecret): Promise<Database> {
  const instantDirectory = deviceDirectoryName(null);
  let owners: OwnerBackup[] = [];
  const leftover = await directoryExists(instantDirectory);
  if (leftover) {
    const instant = await createApp({ type: "InstantStart" }, false);
    owners = await collectOwners(instant);
    await instant[Symbol.asyncDispose]();
  }
  const app = await createApp({ type: "DeviceSecret", secret }, false);
  await addOwners(app, owners);
  if (leftover) await removeDirectory(instantDirectory);
  if (app.appOwners.get().length === 0) {
    const added = await app.add(createOwnerSecret(run.deps));
    if (!added.ok) throw new Error("Не удалось создать владельца");
  }
  return openCurrent(app, "passkey");
}

/**
 * Включение защиты: passkey уже разблокирован (создан) в диалоге. Текущее
 * приложение закрывается — вкладка должна сразу перейти на возвращённую базу.
 */
export async function enablePasskey(db: Database, secret: DeviceSecret): Promise<Database> {
  await db.app[Symbol.asyncDispose]();
  return openProtectedDatabase(secret);
}

/**
 * Отключение защиты: владельцы переносятся обратно в базу InstantStart, и
 * только после этого ключ passkey забывается. Сбой посередине оставит защиту
 * включённой, а следующая разблокировка повторит перенос — данные не теряются.
 * Сам passkey остаётся в менеджере паролей: удалить его может только человек.
 */
export async function disablePasskey(db: Database): Promise<Database> {
  const owners = await collectOwners(db.app);
  await db.app[Symbol.asyncDispose]();
  const app = await createApp({ type: "InstantStart" }, false);
  await addOwners(app, owners);
  await run.orThrow(forgetWrappedDeviceSecret(appName));
  return openCurrent(app, "none");
}

/**
 * Восстановление по фразе: её владелец добавляется и открывается, прежний
 * удаляется с устройства вместе со своими данными. Порядок — как советует
 * Evolu: сбой между шагами оставит двух владельцев, а не ни одного.
 */
export async function restoreFromPhrase(db: Database, mnemonic: Mnemonic): Promise<Database> {
  const added = await db.app.add(mnemonicToOwnerSecret(mnemonic));
  if (!added.ok) throw new Error("Не удалось добавить владельца");
  const restored = await openCurrent(db.app, db.protection, added.value);
  for (const entry of db.app.appOwners.get()) {
    if (entry.id === added.value) continue;
    const removed = await db.app.remove(entry.id);
    if (!removed.ok) throw new Error("Не удалось удалить прежнего владельца");
  }
  return restored;
}

/** Слова фразы текущего владельца. */
export function phraseWords(db: Database): string[] {
  return db.appOwner.mnemonic.split(" ");
}
