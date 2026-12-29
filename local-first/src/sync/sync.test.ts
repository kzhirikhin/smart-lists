import { createHash } from "node:crypto";

import { createRandomBytes } from "@evolu/common";
import { createAppOwner, createOwnerSecret } from "@evolu/common/local-first";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { accessToken, serverCode } from "./access";
import { SYNC_SERVER_URL, syncServerUrl } from "./config";
import { readDeviceSync, readPendingOwner, writeDeviceSync, writePendingOwner } from "./device";
import { createSyncServer, takeOffer } from "./server";

const newOwner = () => createAppOwner(createOwnerSecret({ randomBytes: createRandomBytes() }));

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    },
  });
  vi.stubGlobal("localStorage", (globalThis as unknown as { window: { localStorage: unknown } }).window.localStorage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ключ доступа к серверу", () => {
  it("одинаков у устройств с одной фразой и разный у разных фраз", () => {
    const owner = newOwner();
    expect(accessToken(owner)).toBe(accessToken({ ...owner }));
    expect(accessToken(owner)).not.toBe(accessToken(newOwner()));
  });

  it("не совпадает с ключами владельца, а код сервера не раскрывает ключ", () => {
    const owner = newOwner();
    const token = accessToken(owner);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(token).not.toBe(Buffer.from(owner.encryptionKey).toString("hex"));
    // Сервер считает код так же: SHA-256 от строки ключа.
    expect(serverCode(token)).toBe(createHash("sha256").update(token).digest("hex"));
  });
});

describe("состояние устройства", () => {
  it("по умолчанию синхронизация выключена, в том числе после порчи записи", () => {
    expect(readDeviceSync("a")).toEqual({ mode: "off", paused: false });
    for (const broken of ["{", "null", '{"owner":"a","mode":"always"}', '{"owner":"a"}']) {
      localStorage.setItem("sync", broken);
      expect(readDeviceSync("a")).toEqual({ mode: "off", paused: false });
    }
  });

  it("не переходит к другой фразе", () => {
    writeDeviceSync("a", { mode: "on", paused: true });
    expect(readDeviceSync("a")).toEqual({ mode: "on", paused: true });
    expect(readDeviceSync("b")).toEqual({ mode: "off", paused: false });
    writePendingOwner("a", "key");
    expect(readPendingOwner("a")).toBe("key");
    expect(readPendingOwner("b")).toBeNull();
    writePendingOwner("a", null);
    expect(readPendingOwner("a")).toBeNull();
  });
});

describe("адрес сервера", () => {
  it("задан в сборке, а тестовая настройка не действует", () => {
    localStorage.setItem("e2e-sync-url", "https://evil.example");
    expect(syncServerUrl()).toBe(SYNC_SERVER_URL);
  });
});

describe("запросы к серверу", () => {
  const server = createSyncServer("https://sync.example", "secret");
  const reply = (status: number, body: string | null = null) => {
    const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(body, { status })));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("ключ уходит только в заголовке, без cookie и кэша", async () => {
    const fetchMock = reply(204);
    await server.add("owner-1");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://sync.example/owners/owner-1");
    expect(init).toMatchObject({
      method: "PUT",
      headers: { authorization: "Bearer secret" },
      credentials: "omit",
      cache: "no-store",
    });
  });

  it("отличает отказ от отсутствия связи", async () => {
    reply(401);
    await expect(server.list()).rejects.toMatchObject({ reason: "refused" });
    reply(500);
    await expect(server.erase("x")).rejects.toMatchObject({ reason: "offline" });
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("network")));
    await expect(server.list()).rejects.toMatchObject({ reason: "offline" });
  });

  it("не принимает за список чужой ответ: иначе пропавшие владельцы выглядели бы стёртыми", async () => {
    reply(200, '["a","b"]');
    expect([...(await server.list())]).toEqual(["a", "b"]);
    for (const body of ["<html>", "{}", "[1]"]) {
      reply(200, body);
      await expect(server.list()).rejects.toMatchObject({ reason: "offline" });
    }
  });

  it("фразу для второго устройства забирает без ключа доступа", async () => {
    const fetchMock = reply(200, '{"sealed":"00"}');
    expect(await takeOffer("https://sync.example", "cell")).toBe("00");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://sync.example/pairing/cell");
    expect(init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store" });
    expect(init?.headers).toBeUndefined();
  });

  it("неверный код отличает от сервера, который не ответил или ещё не умеет передавать фразу", async () => {
    reply(404);
    expect(await takeOffer("https://sync.example", "cell")).toBeNull();
    await expect(server.offer({ id: "cell", sealed: "00" })).rejects.toMatchObject({ reason: "offline" });
    for (const [status, body] of [[429, ""], [200, "<html>"], [200, '{"sealed":1}']] as const) {
      reply(status, body);
      await expect(takeOffer("https://sync.example", "cell")).rejects.toMatchObject({ reason: "offline" });
    }
  });

  it("код считается использованным только по прямому ответу сервера", async () => {
    reply(200, '{"waiting":true}');
    expect(await server.isOffered("cell")).toBe(true);
    reply(200, '{"waiting":false}');
    expect(await server.isOffered("cell")).toBe(false);
    reply(200, "<html>");
    expect(await server.isOffered("cell")).toBe(true);
    reply(200, '{"expiresInSeconds":300}');
    expect(await server.offer({ id: "cell", sealed: "00" })).toEqual({ expiresInSeconds: 300 });
  });
});
