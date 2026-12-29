import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, statSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const MAIN = fileURLToPath(new URL("./main.ts", import.meta.url));

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, "close");
  return port;
}

async function waitForHealth(port: number): Promise<number> {
  for (;;) {
    try {
      return (await fetch(`http://127.0.0.1:${port}/health`)).status;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

test("процесс запускается по настройкам, хранит данные закрыто и завершается по сигналу", async () => {
  const dataDir = join(mkdtempSync(join(tmpdir(), "relay-main-")), "data");
  const port = await freePort();
  const child = spawn(process.execPath, [MAIN], {
    stdio: "ignore",
    env: {
      PORT: String(port),
      RELAY_DATA_DIR: dataDir,
      RELAY_ACCESS_HASH: "a".repeat(64),
      RELAY_ALLOWED_ORIGIN: "https://lists.example",
    },
  });
  const exited = once(child, "exit");
  assert.equal(await waitForHealth(port), 200);

  const files = readdirSync(dataDir);
  assert.ok(files.includes("relay.db") && files.includes("relay-owners.db"), files.join());
  for (const path of [dataDir, ...files.map((file) => join(dataDir, file))]) {
    assert.equal(statSync(path).mode & 0o077, 0, `${path} доступен другим пользователям`);
  }

  child.kill("SIGTERM");
  assert.deepEqual(await exited, [0, null]);
});

test("с неверными настройками процесс не запускается", async () => {
  const child = spawn(process.execPath, [MAIN], { stdio: "ignore", env: {} });
  const [code] = (await once(child, "exit")) as [number];
  assert.equal(code, 1);
});
