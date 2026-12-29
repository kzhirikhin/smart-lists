/** Запросы к серверу синхронизации (`relay/src/server.ts`). */

import type { SealedPhrase } from "./pairing";

/** `refused` — сервер не принял ключ доступа, `offline` — ответа нет. */
export class SyncServerError extends Error {
  constructor(readonly reason: "refused" | "offline") {
    super(reason);
  }
}

export type SyncServer = {
  list(): Promise<ReadonlySet<string>>;
  add(ownerId: string): Promise<void>;
  /** Стирает данные владельца. Повтор и незнакомый владелец — не ошибка. */
  erase(ownerId: string): Promise<void>;
  /** Оставляет зашифрованную фразу для второго устройства; см. `pairing.ts`. */
  offer(phrase: SealedPhrase): Promise<{ expiresInSeconds: number }>;
  /** Фразу ещё не забрали, и её срок не вышел. */
  isOffered(id: string): Promise<boolean>;
  withdraw(id: string): Promise<void>;
};

const TIMEOUT_MS = 10_000;

async function send(url: string, path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(new URL(path, url), {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new SyncServerError("offline");
  }
}

async function readField(response: Response, field: string): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Record<string, unknown>)[field] : undefined;
}

/**
 * Забирает зашифрованную фразу; null — её там нет. Ключа доступа у этого
 * устройства ещё нет: он выводится из той самой фразы.
 */
export async function takeOffer(url: string, id: string): Promise<string | null> {
  const response = await send(url, `/pairing/${id}`, { method: "POST" });
  if (response.status === 404) return null;
  const sealed = response.ok ? await readField(response, "sealed") : undefined;
  if (typeof sealed !== "string") throw new SyncServerError("offline");
  return sealed;
}

export function createSyncServer(url: string, token: string): SyncServer {
  async function request(method: "GET" | "PUT" | "DELETE", path: string, body?: string): Promise<Response> {
    const response = await send(url, path, {
      method,
      headers: { authorization: `Bearer ${token}` },
      ...(body !== undefined && { body }),
    });
    if (response.status === 401) throw new SyncServerError("refused");
    if (!response.ok) throw new SyncServerError("offline");
    return response;
  }

  return {
    async list() {
      const response = await request("GET", "/owners");
      const ids: unknown = await response.json().catch(() => null);
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) throw new SyncServerError("offline");
      return new Set(ids);
    },
    add: async (ownerId) => void (await request("PUT", `/owners/${ownerId}`)),
    erase: async (ownerId) => void (await request("DELETE", `/owners/${ownerId}`)),
    async offer({ id, sealed }) {
      const expiresInSeconds = await readField(await request("PUT", `/pairing/${id}`, sealed), "expiresInSeconds");
      if (typeof expiresInSeconds !== "number") throw new SyncServerError("offline");
      return { expiresInSeconds };
    },
    isOffered: async (id) => (await readField(await request("GET", `/pairing/${id}`), "waiting")) !== false,
    withdraw: async (id) => void (await request("DELETE", `/pairing/${id}`)),
  };
}
