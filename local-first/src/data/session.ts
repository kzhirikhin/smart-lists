/**
 * Сеанс вкладки: открыта ли база, заперта ли она passkey и какой экземпляр
 * сейчас в работе. Хранится вне React — база открывается один раз на вкладку,
 * а смена защиты или восстановление по фразе подменяют её целиком.
 */

import { createAppOwner, mnemonicToOwnerSecret, type Mnemonic } from "@evolu/common";
import type { PasskeyAuth } from "@evolu/web";

import {
  createPasskey,
  hasPasskeyProtection,
  openDatabase,
  openProtectedDatabase,
  restoreFromPhrase,
  type Database,
} from "./database";
import { createSpacesStore, type SpacesStore } from "./store";
import { refreshPersistence } from "@/pwa/persistence";
import { accessToken } from "@/sync/access";
import { syncServerUrl } from "@/sync/config";
import { writeDeviceSync } from "@/sync/device";
import { createSync, type Sync } from "@/sync/engine";
import { openPhrase } from "@/sync/pairing";
import { createSyncServer, SyncServerError, takeOffer } from "@/sync/server";

export type Session =
  | { state: "opening" }
  | { state: "failed" }
  | { state: "locked"; auth: PasskeyAuth }
  | { state: "switching" }
  | {
      state: "ready";
      db: Database;
      spaces: SpacesStore;
      /** null — сборка без адреса сервера: синхронизации нет вовсе. */
      sync: Sync | null;
      generation: number;
    };

let session: Session = { state: "opening" };
const listeners = new Set<() => void>();

export function currentSession(): Session {
  return session;
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(next: Session) {
  session = next;
  for (const listener of listeners) listener();
}

let generation = 0;

/**
 * Готовая база. При каждом открытии заодно окончательно удаляются
 * пространства, пролежавшие в корзине 30 дней, и повторяется просьба к
 * браузеру не удалять данные; ошибки этого не мешают работе.
 */
function ready(db: Database) {
  const spaces = createSpacesStore(db);
  void spaces.purgeExpired().catch(() => undefined);
  void refreshPersistence().catch(() => undefined);
  const url = syncServerUrl();
  const sync = url === null ? null : createSync(db, spaces, url);
  generation += 1;
  set({ state: "ready", db, spaces, sync, generation });
}

/**
 * Другие вкладки держат прежнюю базу: после смены защиты или владельца они
 * перезагружаются и открывают уже новую (с passkey — через экран разблокировки).
 */
const CHANNEL = "smart-lists-session";
let channel: BroadcastChannel | null = null;
function listenOtherTabs() {
  if (channel || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = () => window.location.reload();
}

let started = false;

/** Запуск — один раз на вкладку. */
export function startSession(): void {
  if (started) return;
  started = true;
  listenOtherTabs();
  void (async () => {
    try {
      if (await hasPasskeyProtection()) {
        set({ state: "locked", auth: await createPasskey() });
      } else {
        ready(await openDatabase());
      }
    } catch {
      set({ state: "failed" });
    }
  })();
}

/**
 * Разблокировка по кнопке экрана блокировки: браузеры разрешают запрос
 * passkey только в ответ на действие человека. Ошибка остаётся в состоянии
 * passkey, и экран предлагает повторить.
 */
export async function unlockSession(): Promise<void> {
  if (session.state !== "locked") return;
  const { auth } = session;
  await auth.unlock();
  const state = auth.state.get();
  if (state.type !== "Unlocked") return;
  set({ state: "opening" });
  try {
    ready(await openProtectedDatabase(state.secret));
  } catch {
    set({ state: "failed" });
  }
  await Promise.resolve(auth[Symbol.asyncDispose]()).catch(() => undefined);
}

/**
 * Восстановление по фразе. Синхронизацию для неё могли включить на другом
 * устройстве; новое устройство узнаёт об этом само, спросив сервер.
 */
export function restoreSession(mnemonic: Mnemonic): Promise<Database | null> {
  return replaceDatabase(async (current) => {
    const next = await restoreFromPhrase(current, mnemonic);
    if (syncServerUrl() !== null) writeDeviceSync(next.appOwner.id, { mode: "checking", paused: false });
    return next;
  });
}

export type SyncSource = { readonly code: string } | { readonly mnemonic: Mnemonic };
export type FindSyncError = "wrongCode" | "nothingThere" | "offline" | "failed";

/**
 * Находит на сервере списки, к которым подключают это устройство: по коду с
 * другого устройства или по фразе. Здешние списки потом заменяются, поэтому
 * сервер спрашивают до замены: под правильной, но не той фразой там пусто, и
 * человек остался бы вовсе без списков.
 */
export async function findSync(source: SyncSource): Promise<{ mnemonic: Mnemonic } | { error: FindSyncError }> {
  const url = syncServerUrl();
  if (url === null) return { error: "failed" };
  try {
    const mnemonic = "code" in source ? await openPhrase(source.code, (id) => takeOffer(url, id)) : source.mnemonic;
    if (mnemonic === null) return { error: "wrongCode" };
    const appOwner = createAppOwner(mnemonicToOwnerSecret(mnemonic));
    const onServer = await createSyncServer(url, accessToken(appOwner)).list();
    return onServer.has(appOwner.id) ? { mnemonic } : { error: "nothingThere" };
  } catch (error) {
    if (!(error instanceof SyncServerError)) return { error: "failed" };
    return { error: error.reason === "refused" ? "nothingThere" : "offline" };
  }
}

/** Подключает устройство к найденным спискам; null — не получилось. */
export async function joinSync(mnemonic: Mnemonic): Promise<Database | null> {
  if (session.state !== "ready") return null;
  if (session.db.appOwner.mnemonic !== mnemonic) return restoreSession(mnemonic);
  // Фраза и так здешняя: заменять нечего, достаточно снова спросить сервер.
  session.sync?.recheck();
  return session.db;
}

/**
 * Замена базы вкладки: включение и отключение passkey, восстановление по
 * фразе. Пока идёт замена, интерфейс показывает ожидание: прежний экземпляр
 * может быть уже закрыт.
 *
 * `lockOthersFirst` — для включения passkey: ключ уже сохранён, и другие
 * вкладки, перезагрузившись сразу, откроются экраном разблокировки и
 * отпустят старую базу, которую эта вкладка удаляет.
 */
export async function replaceDatabase(
  change: (db: Database) => Promise<Database>,
  { lockOthersFirst = false }: { lockOthersFirst?: boolean } = {},
): Promise<Database | null> {
  if (session.state !== "ready") return null;
  const { db, sync } = session;
  sync?.dispose();
  set({ state: "switching" });
  if (lockOthersFirst) channel?.postMessage("changed");
  try {
    const next = await change(db);
    ready(next);
    if (!lockOthersFirst) channel?.postMessage("changed");
    return next;
  } catch {
    // Все замены повторяемы: перезагрузка откроет то, что успело сохраниться.
    set({ state: "failed" });
    return null;
  }
}
