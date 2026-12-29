/** Помощники тестов: сервер во временном каталоге и упрощённое устройство. */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createId,
  createRandomBytes,
  createRun,
  createXChaCha20Poly1305,
  ok,
  type ConsoleEntry,
  type NonNegativeInt,
} from "@evolu/common";
import {
  applyProtocolMessageAsClient,
  createAppOwner,
  createOwnerSecret,
  createProtocolMessageForSync,
  createProtocolUploadFromCrdtMessages,
  decryptAndDecodeDbChange,
  SubscriptionFlags,
  testCreateCrdtMessage,
  zeroFingerprint,
  type AppOwner,
  type EncryptedCrdtMessage,
  type Storage,
} from "@evolu/common/local-first";

import { startSyncServer, type SyncServer, type SyncServerConfig } from "./server.ts";

// Evolu открывает базу только по имени в текущем каталоге. Каждый файл тестов
// выполняется в своём процессе, поэтому смена каталога никому не мешает.
process.chdir(mkdtempSync(join(tmpdir(), "relay-")));

// Метка времени записи служит и её ключом, поэтому не должна повторяться даже
// у разных устройств.
let millis = Date.now();

const cryptoDeps = { randomBytes: createRandomBytes(), xChaCha20Poly1305: createXChaCha20Poly1305() };

export type TestServer = {
  /** Всё, что сервер хранит на диске, одной строкой байтов. */
  readFiles(): Buffer;
  readonly token: string;
  readonly log: ReadonlyArray<ConsoleEntry>;
  readonly port: number;
  request(method: string, path: string, headers?: Record<string, string>, body?: string): Promise<Response>;
  /** Запрос к `/owners/<id>` с ключом доступа. */
  owner(method: "PUT" | "DELETE", ownerId: string): Promise<number>;
  restart(): Promise<void>;
  close(): Promise<void>;
};

export async function startTestServer(options: Partial<SyncServerConfig> = {}): Promise<TestServer> {
  const name = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const log: ConsoleEntry[] = [];
  const start = () =>
    startSyncServer({
      port: 0,
      name,
      accessHash: createHash("sha256").update(token).digest("hex"),
      maxTotalBytes: 1024 * 1024,
      clientIpHeader: null,
      requestsPerMinute: 10_000,
      maxMonthlyTrafficBytes: 1024 ** 3,
      onTrafficLimit: () => {},
      logOutput: { write: (entry) => void log.push(entry) },
      ...options,
    });
  let server: SyncServer = await start();

  const request: TestServer["request"] = (method, path, headers = {}, body) =>
    fetch(`http://127.0.0.1:${server.port}${path}`, { method, headers, ...(body !== undefined && { body }) });

  return {
    readFiles: () => Buffer.concat(readdirSync(".").filter((file) => file.startsWith(name)).map((file) => readFileSync(file))),
    token,
    log,
    get port() {
      return server.port;
    },
    request,
    owner: async (method, ownerId) =>
      (await request(method, `/owners/${ownerId}`, { authorization: `Bearer ${token}` })).status,
    async restart() {
      await server.close();
      server = await start();
    },
    close: () => server.close(),
  };
}

export const createTestOwner = (): AppOwner => createAppOwner(createOwnerSecret(cryptoDeps));

export type TestDevice = {
  /** Прочитанные и расшифрованные названия в порядке получения. */
  readonly received: ReadonlyArray<string>;
  readonly closed: Promise<void>;
  isOpen(): boolean;
  /** Отправляет запись; ответ сервера — в `replies`. */
  send(name: string, owner?: AppOwner): void;
  /** Просит всё, что есть на сервере, и подписывается на новое. */
  sync(): void;
  /** Исход каждого разобранного ответа: "ok" или тип ошибки. */
  readonly replies: ReadonlyArray<string>;
  close(): void;
};

/**
 * Устройство без базы: шифрует, отправляет, принимает и расшифровывает
 * настоящими функциями протокола Evolu, но ничего не хранит. Полный клиент
 * Evolu работает только в браузере — его проверяют E2E приложения.
 */
export async function connectDevice(server: TestServer, owner: AppOwner): Promise<TestDevice> {
  const socket = new WebSocket(`ws://127.0.0.1:${server.port}/?ownerId=${owner.id}`);
  socket.binaryType = "arraybuffer";
  const received: string[] = [];
  const replies: string[] = [];
  const storage = createReceivingStorage((message) => {
    const change = decryptAndDecodeDbChange(cryptoDeps)(message, owner.encryptionKey);
    received.push(change.ok ? String(change.value.values.name) : change.error.type);
  });
  const run = createRun({ storage });
  const closed = new Promise<void>((resolve) => socket.addEventListener("close", () => resolve()));

  socket.addEventListener("message", (event: MessageEvent<ArrayBuffer | string>) => {
    if (typeof event.data === "string") return;
    void run(applyProtocolMessageAsClient(new Uint8Array(event.data))).then((result) => {
      replies.push(result.ok ? "ok" : result.error.type);
    });
  });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve());
    socket.addEventListener("error", () => reject(new Error("connection refused")));
  });

  return {
    received,
    replies,
    closed,
    isOpen: () => socket.readyState === WebSocket.OPEN,
    send(name, target = owner) {
      const message = testCreateCrdtMessage(createId(cryptoDeps), millis++, name);
      socket.send(new Uint8Array(createProtocolUploadFromCrdtMessages(cryptoDeps)(target, [message]).message));
    },
    sync() {
      socket.send(new Uint8Array(createProtocolMessageForSync({ storage })(owner.id, SubscriptionFlags.Subscribe)));
    },
    close: () => socket.close(),
  };
}

/** Хранилище, которое всегда пусто, поэтому сервер присылает всё, что знает. */
function createReceivingStorage(onMessage: (message: EncryptedCrdtMessage) => void): Storage {
  return {
    getSize: () => 0 as NonNegativeInt,
    fingerprint: () => zeroFingerprint,
    fingerprintRanges: () => [],
    findLowerBound: (_ownerId, _begin, end) => end,
    iterate: () => {},
    readDbChange: () => {
      throw new Error("the test device stores nothing");
    },
    writeMessages: (_ownerId, messages) => () => {
      messages.forEach(onMessage);
      return ok();
    },
  };
}

/** Ждёт условия; если его нет за две секунды, тест падает с пояснением. */
export async function waitFor(what: string, condition: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
