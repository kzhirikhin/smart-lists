/**
 * Сервер синхронизации: relay Evolu, закрытый от посторонних.
 *
 * Relay хранит и пересылает зашифрованные изменения и прочитать их не может.
 * Сам по себе он принимает любого, поэтому перед ним стоит эта обёртка:
 *
 * - пускает только владельцев из реестра (`registry.ts`). Evolu проверяет
 *   владельца лишь при подключении, а каждое сообщение может назвать другого.
 *   Поэтому запись проверяется ещё раз, в `isOwnerWithinQuota`;
 * - владельцев смотрит, добавляет и удаляет приложение, предъявляя ключ доступа. Ключ
 *   выводится из фразы восстановления, а сервер знает лишь его SHA-256:
 *   утечка настроек сервера доступа не даёт;
 * - удаление владельца стирает его данные с сервера;
 * - исходящий трафик считается, и на месячном пределе сервер просит себя
 *   остановить (`traffic.ts`);
 * - фразу восстановления второму устройству он передаёт зашифрованной, один
 *   раз и только через память (`pairing.ts`).
 *
 * Наружу смотрит один порт. Relay открывает собственный, и подключения
 * WebSocket передаются ему байт в байт.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type AddressInfo, type Socket } from "node:net";
import type { Duplex } from "node:stream";

import { createConsole, createRun, Name, OwnerId, Port, type ConsoleOutput } from "@evolu/common";
import { createRelay, createRelayDeps } from "@evolu/nodejs";

import { createPairings, isSealed, PAIRING_PATH, SEALED_LENGTH } from "./pairing.ts";
import { clientAddress, createRateLimit } from "./rate-limit.ts";
import { openRegistry } from "./registry.ts";
import { openTrafficMeter } from "./traffic.ts";

export type SyncServerConfig = {
  /** 0 — любой свободный порт. */
  readonly port: number;
  /** Имя файлов данных в текущем каталоге: `<name>.db`, `<name>-owners.db`, `<name>-traffic.db`. */
  readonly name: string;
  /** SHA-256 ключа доступа, 64 шестнадцатеричных символа. */
  readonly accessHash: string;
  /** Предел на данные всех владельцев вместе. */
  readonly maxTotalBytes: number;
  /** Заголовок с адресом устройства, который ставит прокси; null — прокси нет. */
  readonly clientIpHeader: string | null;
  /** Предел запросов и подключений с одного адреса в минуту. */
  readonly requestsPerMinute: number;
  /** Предел исходящего трафика за календарный месяц. */
  readonly maxMonthlyTrafficBytes: number;
  /** Предел трафика достигнут: сервер пора остановить. Вызывается один раз. */
  readonly onTrafficLimit: () => void;
  /** Куда писать журнал; по умолчанию — в консоль. Нужно тестам. */
  readonly logOutput?: ConsoleOutput;
};

export type SyncServer = {
  readonly port: number;
  close(): Promise<void>;
};

/** Личному серверу хватает; больше означает, что что-то пошло не так. */
const MAX_CONNECTIONS = 200;
/**
 * Надбавка к каждому запросу. Шифрование HTTPS устанавливает прокси хостинга, и
 * его ответы серверу не видны, а платить за них, возможно, придётся. Берём с
 * запасом: сертификаты с обменом ключами занимают несколько килобайт.
 */
const REQUEST_OVERHEAD_BYTES = 8 * 1024;
const TRAFFIC_INTERVAL_MS = 1_000;
const OWNER_PATH = /^\/owners\/([^/?]+)$/;

export async function startSyncServer(config: SyncServerConfig): Promise<SyncServer> {
  const accessHash = Buffer.from(config.accessHash, "hex");
  // Уровни debug и trace у Evolu пишут id владельцев, поэтому уровень
  // задан здесь и настройкой не меняется.
  const console = createConsole({ level: "info", ...(config.logOutput && { output: config.logOutput }) });
  const registry = openRegistry(`${config.name}-owners.db`, config.maxTotalBytes);
  const pairings = createPairings();
  const allowRequest = createRateLimit(config.requestsPerMinute);
  const traffic = openTrafficMeter(`${config.name}-traffic.db`, config.maxMonthlyTrafficBytes);
  const run = createRun({ ...createRelayDeps(), console });
  const relay = await run.ok(
    createRelay({
      port: Port.orThrow(0),
      name: Name.orThrow(config.name),
      isOwnerAllowed: (ownerId) => registry.has(ownerId),
      isOwnerWithinQuota: (ownerId, requiredBytes) => registry.reserve(ownerId, requiredBytes),
    }),
  );

  function hasAccess(request: IncomingMessage): boolean {
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (token === undefined) return false;
    return timingSafeEqual(createHash("sha256").update(token).digest(), accessHash);
  }

  /** Число — код ответа без тела, остальное — тело ответа 200. */
  async function handle(request: IncomingMessage): Promise<number | object> {
    const path = request.url ?? "";
    if (path === "/health" && request.method === "GET") {
      return (await fetch(`http://127.0.0.1:${relay.port}/health`, { method: "HEAD" })).status;
    }
    if (path === "/owners") {
      if (request.method === "OPTIONS") return 204;
      if (!hasAccess(request)) return 401;
      return request.method === "GET" ? registry.list() : 405;
    }
    const pairingId = PAIRING_PATH.exec(path)?.[1];
    if (pairingId !== undefined) return handlePairing(request, pairingId);
    const rawOwnerId = OWNER_PATH.exec(path)?.[1];
    if (rawOwnerId === undefined) return 404;
    if (request.method === "OPTIONS") return 204;
    if (!hasAccess(request)) return 401;
    const ownerId = OwnerId.fromUnknown(rawOwnerId);
    if (!ownerId.ok) return 400;

    if (request.method === "PUT") {
      registry.add(ownerId.value);
      console.info("owner added");
      return 204;
    }
    if (request.method === "DELETE") {
      // Сначала запрет записи: иначе подключённое устройство тут же залило бы
      // данные обратно. Стираем и незнакомого владельца — повтор после сбоя
      // должен доделать начатое.
      registry.remove(ownerId.value);
      await run.orThrow(relay.deleteOwner(ownerId.value));
      console.info("owner deleted");
      return 204;
    }
    return 405;
  }

  /**
   * Забрать шифртекст можно без ключа доступа: у второго устройства его ещё нет,
   * он выводится из той самой фразы. Номер ячейки не угадать, а без кода
   * шифртекст бесполезен. Остальное доступно только с ключом, иначе сервер
   * стал бы чужим почтовым ящиком.
   */
  async function handlePairing(request: IncomingMessage, id: string): Promise<number | object> {
    if (request.method === "OPTIONS") return 204;
    // POST, а не GET: чтение стирает, а GET браузер вправе повторить сам.
    if (request.method === "POST") {
      const sealed = pairings.take(id);
      if (sealed === null) return 404;
      console.info("pairing used");
      return { sealed };
    }
    if (!hasAccess(request)) return 401;
    if (request.method === "GET") return { waiting: pairings.has(id) };
    if (request.method === "DELETE") {
      pairings.remove(id);
      return 204;
    }
    if (request.method !== "PUT") return 405;
    const sealed = await readBody(request, SEALED_LENGTH);
    if (!isSealed(sealed)) return 400;
    console.info("pairing created");
    return { expiresInSeconds: pairings.put(id, sealed) };
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 10_000 }, (request, response) => {
    unsavedTraffic += REQUEST_OVERHEAD_BYTES;
    request.resume();
    allowAnyOrigin(response);
    if (!allowRequest(clientAddress(request, config.clientIpHeader))) {
      response.writeHead(429).end();
      return;
    }
    handle(request).then(
      (result) =>
        typeof result === "number"
          ? response.writeHead(result).end()
          : response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(result)),
      (error: unknown) => {
        console.error("request failed", error);
        response.writeHead(500).end();
      },
    );
  });
  server.maxConnections = MAX_CONNECTIONS;
  const tunnels = new Set<Duplex>();
  server.on("upgrade", (request, client, head) => {
    unsavedTraffic += REQUEST_OVERHEAD_BYTES;
    if (!allowRequest(clientAddress(request, config.clientIpHeader))) {
      client.on("error", () => client.destroy());
      client.end("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
      return;
    }
    tunnels.add(client);
    client.once("close", () => tunnels.delete(client));
    tunnel(request, client, head, relay.port);
  });

  // Считаем на сокетах, а не в обработчиках: так в счёт попадают и ответы, и
  // отказы, и всё, что идёт по WebSocket мимо этого кода.
  let unsavedTraffic = 0;
  const sockets = new Map<Socket, number>();
  function countSocket(socket: Socket): void {
    unsavedTraffic += socket.bytesWritten - (sockets.get(socket) ?? 0);
    sockets.set(socket, socket.bytesWritten);
  }
  server.on("connection", (socket) => {
    sockets.set(socket, 0);
    socket.once("close", () => {
      countSocket(socket);
      sockets.delete(socket);
    });
  });
  function saveTraffic(): boolean {
    for (const socket of sockets.keys()) countSocket(socket);
    if (unsavedTraffic === 0) return false;
    const reached = traffic.add(unsavedTraffic);
    unsavedTraffic = 0;
    return reached;
  }
  const trafficTimer = setInterval(() => {
    if (!saveTraffic()) return;
    clearInterval(trafficTimer);
    console.error("monthly traffic limit reached");
    config.onTrafficLimit();
  }, TRAFFIC_INTERVAL_MS);

  server.listen(config.port);
  await once(server, "listening");

  return {
    port: (server.address() as AddressInfo).port,
    async close() {
      clearInterval(trafficTimer);
      const closed = once(server, "close");
      server.close();
      await relay[Symbol.asyncDispose]();
      for (const client of tunnels) client.destroy();
      await closed;
      await run[Symbol.asyncDispose]();
      registry.close();
      saveTraffic();
      traffic.close();
    },
  };
}

/**
 * Браузер пускает к серверу страницы с любого адреса. Защищает ключ в
 * заголовке: cookie здесь нет, и чужой странице предъявить нечего. Зато адрес
 * приложения может меняться без правки сервера.
 */
function allowAnyOrigin(response: ServerResponse): void {
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-methods", "GET, PUT, POST, DELETE");
  response.setHeader("access-control-allow-headers", "authorization");
  response.setHeader("access-control-max-age", "86400");
}

/** Тело запроса строкой; null — длиннее предела или оборвалось. */
function readBody(request: IncomingMessage, maxBytes: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    request.on("end", () => resolve(size <= maxBytes ? Buffer.concat(chunks).toString("latin1") : null));
    request.on("close", () => resolve(null));
  });
}

/** Повторяет запрос на WebSocket внутреннему relay и соединяет два сокета. */
function tunnel(request: IncomingMessage, client: Duplex, head: Buffer, relayPort: number): void {
  const upstream = connect(relayPort, "127.0.0.1");
  const headers: string[] = [];
  for (let i = 0; i < request.rawHeaders.length; i += 2) {
    headers.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
  }
  upstream.write(`GET ${request.url} HTTP/1.1\r\n${headers.join("\r\n")}\r\n\r\n`);
  upstream.write(head);
  client.pipe(upstream).pipe(client);
  // Обрыв с любой стороны закрывает обе, иначе relay держал бы мёртвое
  // подключение. Ошибки сокета здесь штатные: их причина — сеть.
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
  upstream.on("close", () => client.destroy());
}
