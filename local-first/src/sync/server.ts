/** Список владельцев на сервере синхронизации (`relay/src/server.ts`). */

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
};

const TIMEOUT_MS = 10_000;

export function createSyncServer(url: string, token: string): SyncServer {
  async function request(method: "GET" | "PUT" | "DELETE", path: string): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(new URL(path, url), {
        method,
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
        credentials: "omit",
      });
    } catch {
      throw new SyncServerError("offline");
    }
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
  };
}
