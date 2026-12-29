/**
 * Синхронизация выбранных пространств через свой сервер.
 *
 * Что синхронизировать, записано в реестре пространств (`space.synced`), и он
 * сам синхронизируется первым. Поэтому второму устройству хватает фразы, а
 * сервер лишь приводится в соответствие с реестром: чего там не хватает —
 * добавляется, чему там не место — стирается. Отдельных очередей «удалить,
 * когда появится связь» нет: каждый проход начинается с чтения обеих сторон, и
 * прерванное доделывает следующий, на любом устройстве.
 *
 * Главное правило: менять сервер можно только после того, как реестр получен с
 * него целиком. Устройство, долго пролежавшее без сети, иначе вернуло бы на
 * сервер то, что с него уже удалили.
 */

import {
  createOwnerWebSocketTransport,
  RelayUrl,
  type AppOwner,
  type OwnerId,
  type ShardOwner,
  type UnuseOwner,
} from "@evolu/common";
import { syncStateToOwnerSyncStatus } from "@evolu/common/local-first";

import { syncState, type Database } from "@/data/database";
import type { SpaceInfo, SpacesStore } from "@/data/store";

import { accessToken, serverCode } from "./access";
import { DEVICE_SYNC_KEY, readDeviceSync, writeDeviceSync, type DeviceSync, type SyncMode } from "./device";
import { createCode, sealPhrase } from "./pairing";
import { createSyncServer, SyncServerError } from "./server";

export type SyncStatus = "off" | "paused" | "syncing" | "synced" | "offline" | "refused" | "full" | "failed";

export type SyncSnapshot = {
  readonly mode: SyncMode;
  readonly paused: boolean;
  readonly status: SyncStatus;
};

export type Sync = {
  subscribe(listener: () => void): () => void;
  get(): SyncSnapshot;
  /** Код, который сервер должен знать, чтобы впустить эту фразу. */
  readonly serverCode: string;
  setSynced(spaceId: string, synced: boolean): Promise<boolean>;
  setPaused(paused: boolean): void;
  /** Спрашивает сервер заново: не включена ли уже синхронизация этой фразы. */
  recheck(): void;
  /** Код, по которому второе устройство получит фразу. */
  offerPairing(): Promise<Pairing>;
  /** Выгружает новую копию пространства до переключения; см. `emptyTrash`. */
  uploadOwner(space: SpaceInfo): Promise<boolean>;
  dispose(): void;
};

/** Показанный код подключения. */
export type Pairing = {
  readonly code: string;
  readonly expiresAt: number;
  /** false — фразу забрали или срок вышел. */
  isWaiting(): Promise<boolean>;
  /** Код больше не показывают: он перестаёт действовать. */
  cancel(): Promise<void>;
};

/** Проходы идут по одному на все вкладки. */
const SYNC_LOCK = "smart-lists-sync";
const DEBOUNCE_MS = 100;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 30_000;

export function createSync(db: Database, spaces: SpacesStore, url: string): Sync {
  const { evolu, appOwner } = db;
  const token = accessToken(appOwner);
  const server = createSyncServer(url, token);
  const relayUrl = RelayUrl.orThrow(new URL("/", url.replace(/^http/, "ws")).href);

  const listeners = new Set<() => void>();
  const used = new Map<OwnerId, UnuseOwner>();
  /** Копии, которые выгружает `uploadOwner`: реестр о них ещё не знает. */
  const uploading = new Set<OwnerId>();
  let device: DeviceSync = readDeviceSync(appOwner.id);
  let problem: SyncServerError["reason"] | null = null;
  let disposed = false;
  let timer: number | undefined;
  let retryMs = RETRY_MIN_MS;
  let running = false;
  let again = false;
  /** Последний проход дошёл до конца: до новых событий делать нечего. */
  let settled = false;

  const ownerStatus = (ownerId: OwnerId) => syncStateToOwnerSyncStatus(syncState.get(), evolu.name, ownerId);
  const isSynced = (ownerId: OwnerId) => ownerStatus(ownerId).type === "Synced";

  // ---- Состояние для экрана ----

  function computeStatus(): SyncStatus {
    if (device.mode === "off") return "off";
    if (device.paused) return "paused";
    if (problem) return problem;
    const statuses = [...used.keys()].map(ownerStatus);
    const error = statuses.find((status) => status.type === "Error");
    if (error?.type === "Error") return error.error.type === "ProtocolQuotaError" ? "full" : "failed";
    if (statuses.some((status) => status.type === "Disconnected")) return "offline";
    if (statuses.length === 0 || statuses.some((status) => status.type !== "Synced")) return "syncing";
    return "synced";
  }

  let snapshot: SyncSnapshot = { ...device, status: computeStatus() };
  function publish() {
    const status = computeStatus();
    if (status === snapshot.status && device.mode === snapshot.mode && device.paused === snapshot.paused) return;
    snapshot = { ...device, status };
    for (const listener of listeners) listener();
  }

  function setDevice(next: DeviceSync) {
    device = next;
    writeDeviceSync(appOwner.id, next);
    publish();
  }

  // ---- Подключённые владельцы ----

  function connect(owner: AppOwner | ShardOwner) {
    if (used.has(owner.id)) return;
    const transport = createOwnerWebSocketTransport({ url: relayUrl, ownerId: owner.id });
    used.set(owner.id, evolu.useOwner(owner, { transports: [transport] }));
  }

  function keepOnly(ids: ReadonlySet<OwnerId>) {
    for (const [id, unuse] of used) {
      if (ids.has(id) || uploading.has(id)) continue;
      used.delete(id);
      unuse();
    }
  }

  // ---- Проход ----

  function schedule(delay = DEBOUNCE_MS) {
    if (disposed) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void tick(), delay);
  }

  async function tick() {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await navigator.locks.request(SYNC_LOCK, async () => {
        if (!disposed) await reconcile();
      });
      retryMs = RETRY_MIN_MS;
    } catch (error) {
      if (disposed) return;
      problem = error instanceof SyncServerError ? error.reason : null;
      if (problem === "refused" && device.mode === "checking") {
        // Сервер не знает эту фразу — значит, и списков под ней там нет.
        problem = null;
        return setDevice({ ...device, mode: "off" });
      }
      // Сервер мог пропасть только для списка владельцев; соединение Evolu
      // восстановит само, поэтому реестр остаётся подключён.
      if (problem === "offline" && device.mode === "on") connect(appOwner);
      if (problem === "refused") keepOnly(new Set());
      schedule(retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    } finally {
      running = false;
      if (!disposed) publish();
      if (again) {
        again = false;
        schedule();
      }
    }
  }

  async function reconcile() {
    settled = false;
    device = readDeviceSync(appOwner.id);
    if (device.mode === "joining" && (await spaces.serverOwners()).wanted.length === 0) {
      // Включили и тут же выключили, пока не было связи.
      setDevice({ ...device, mode: "off" });
    }
    if (device.mode === "off" || device.paused) {
      problem = null;
      return keepOnly(new Set());
    }

    let onServer = await server.list();
    problem = null;
    if (device.mode === "joining") {
      await server.add(appOwner.id);
      setDevice({ ...device, mode: "on" });
    } else if (!onServer.has(appOwner.id)) {
      // Синхронизацию выключили на другом устройстве, либо по этой фразе её
      // никогда не включали. Здешние списки остаются как есть.
      keepOnly(new Set());
      if (device.mode === "on") await spaces.clearSynced();
      return setDevice({ ...device, mode: "off" });
    } else if (device.mode === "checking") {
      setDevice({ ...device, mode: "on" });
    }

    connect(appOwner);
    const { wanted: known } = await spaces.serverOwners();
    for (const owner of known) if (onServer.has(owner.id)) connect(owner);
    // Дальше — только с полученным реестром; его приход запустит новый проход.
    if (!isSynced(appOwner.id)) return;

    // Список перечитывается после реестра: другое устройство сначала меняет
    // реестр и лишь затем сервер.
    onServer = await server.list();
    const { wanted, unwanted } = await spaces.serverOwners();
    if (!isSynced(appOwner.id)) return;

    if (wanted.length === 0) {
      keepOnly(new Set());
      for (const owner of unwanted) if (onServer.has(owner.id)) await server.erase(owner.id);
      await server.erase(appOwner.id);
      return setDevice({ ...device, mode: "off" });
    }

    for (const owner of wanted) {
      if (!onServer.has(owner.id)) await server.add(owner.id);
      connect(owner);
    }
    keepOnly(new Set([appOwner.id, ...wanted.map((owner) => owner.id)]));
    // Прежние копии стираются последними: сначала новые должны дойти сюда.
    if (!wanted.every((owner) => isSynced(owner.id))) return;
    await spaces.purgeExpired(new Date(), (ownerId) => isSynced(ownerId as OwnerId));
    for (const owner of unwanted) {
      if (onServer.has(owner.id) && !uploading.has(owner.id)) await server.erase(owner.id);
    }
    settled = true;
  }

  // ---- События ----

  let previous = new Map<OwnerId, string>();
  function onSyncState() {
    const current = new Map<OwnerId, string>();
    let changed = false;
    for (const id of used.keys()) {
      const { type } = ownerStatus(id);
      current.set(id, type);
      if (type === previous.get(id)) continue;
      // Обрыв может значить и то, что владельца удалили с сервера.
      if (type === "Disconnected" || (type === "Synced" && !settled)) changed = true;
    }
    previous = current;
    publish();
    if (changed) schedule();
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== DEVICE_SYNC_KEY) return;
    device = readDeviceSync(appOwner.id);
    publish();
    schedule();
  }
  const onOnline = () => schedule();
  const unsubscribes = [
    syncState.subscribe(onSyncState),
    evolu.subscribeQuery(spaces.query)(() => {
      if (device.mode !== "off") schedule();
    }),
  ];
  window.addEventListener("storage", onStorage);
  window.addEventListener("online", onOnline);
  if (device.mode !== "off") schedule(0);

  return {
    serverCode: serverCode(token),
    get: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async setSynced(spaceId, synced) {
      const result = await spaces.setSynced(spaceId, synced);
      if (!result.success) return false;
      if (synced && device.mode !== "on") setDevice({ ...device, mode: "joining" });
      schedule(0);
      return true;
    },

    setPaused(paused) {
      setDevice({ ...device, paused });
      schedule(0);
    },

    recheck() {
      setDevice({ mode: "checking", paused: false });
      schedule(0);
    },

    async offerPairing() {
      const code = createCode();
      const phrase = await sealPhrase(code, appOwner.mnemonic);
      const { expiresInSeconds } = await server.offer(phrase);
      return {
        code,
        expiresAt: Date.now() + expiresInSeconds * 1_000,
        isWaiting: () => server.isOffered(phrase.id),
        // Не дошло — не страшно: код истечёт сам.
        cancel: () => server.withdraw(phrase.id).catch(() => undefined),
      };
    },

    async uploadOwner({ owner }) {
      if (disposed || device.mode !== "on" || device.paused) return false;
      uploading.add(owner.id);
      try {
        await server.add(owner.id);
        connect(owner);
        const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
        while (!isSynced(owner.id)) {
          if (disposed || Date.now() > deadline) return false;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return true;
      } catch {
        return false;
      } finally {
        uploading.delete(owner.id);
        schedule();
      }
    },

    dispose() {
      disposed = true;
      window.clearTimeout(timer);
      for (const unsubscribe of unsubscribes) unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("online", onOnline);
      used.clear();
    },
  };
}
