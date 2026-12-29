import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("../../relay/src/main.ts", import.meta.url));

export type Relay = {
  readonly url: string;
  /** Запускает сервер; данные между запусками сохраняются. */
  start(accessHash: string): Promise<void>;
  /** Останавливает сервер: для устройств это обрыв связи. */
  stop(): Promise<void>;
  dispose(): Promise<void>;
};

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * Настоящий сервер синхронизации (`relay/`) в отдельном процессе: свой порт и
 * свои данные у каждого теста. Зависимости `relay/` ставятся отдельно.
 */
export async function createRelay(allowedOrigin: string): Promise<Relay> {
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const dataDir = mkdtempSync(join(tmpdir(), "sync-e2e-"));
  let child: ChildProcess | null = null;
  let output = "";

  async function stop() {
    const running = child;
    child = null;
    if (!running || running.exitCode !== null) return;
    const exited = new Promise((resolve) => running.once("exit", resolve));
    running.kill("SIGKILL");
    await exited;
  }

  return {
    url,
    async start(accessHash) {
      await stop();
      const started = spawn(process.execPath, [MAIN], {
        env: {
          PATH: process.env.PATH,
          PORT: String(port),
          RELAY_ACCESS_HASH: accessHash,
          RELAY_ALLOWED_ORIGIN: allowedOrigin,
          RELAY_DATA_DIR: dataDir,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = started;
      for (const stream of [started.stdout, started.stderr]) stream.on("data", (chunk) => (output += String(chunk)));
      const deadline = Date.now() + 15_000;
      for (;;) {
        const ready = await fetch(`${url}/owners`, { method: "GET" }).then((response) => response.status === 401, () => false);
        if (ready) return;
        if (started.exitCode !== null || Date.now() > deadline) throw new Error(`Сервер не запустился:\n${output}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    stop,
    async dispose() {
      await stop();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
