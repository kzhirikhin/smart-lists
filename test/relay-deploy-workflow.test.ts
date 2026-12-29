/**
 * @file relay-deploy-workflow.test.ts
 * @description Контракт выкладки сервера синхронизации (A134, A135).
 *
 * Токен Fly.io умеет заменить программу на сервере. Поэтому закреплено, где он
 * появляется: только в main, только в job со средой и только в шагах, которые не
 * исполняют код зависимостей. Настройки сервера, от которых зависят обещания
 * приложения («выключение стирает копию», «без кода не пускает»), — здесь же.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

const workflow = read(".github/workflows/deploy-relay.yml");
const check = read(".github/workflows/check-relay.yml");
const fly = read("relay/fly.toml");
const dockerfile = read("relay/Dockerfile");

const [head = "", deployJob = ""] = workflow.split(/^ {2}deploy:$/m);
const tokenSteps = deployJob
  .split(/(?=^ {6}- )/m)
  .filter((step) => step.includes("FLY_API_TOKEN"))
  .map((step) => /name: (.+)/.exec(step)?.[1]);

describe("выкладка сервера синхронизации", () => {
  it("запускается только кнопкой, только из main и без прав на запись", () => {
    expect(workflow).toMatch(/^on:\n {2}workflow_dispatch:\n\n/m);
    expect(head).toContain("if: github.ref == 'refs/heads/main'");
    expect(deployJob).toContain("needs: test");
    expect(workflow).toContain("permissions:\n  contents: read\n");
    expect(workflow).not.toMatch(/: write\b/);
  });

  it("токен есть только у отправки образа и выкладки", () => {
    expect(deployJob).toContain("environment: Sync Server");
    expect(head).not.toContain("secrets.");
    expect(tokenSteps).toEqual(["Push image", "Deploy"]);
    // Токен на уровне job достался бы и сборке, где работает npm.
    expect(deployJob.slice(0, deployJob.indexOf("steps:"))).not.toContain("secrets.");
  });

  it("включает машину, остановленную пределом трафика", () => {
    const deploy = deployJob.slice(deployJob.indexOf("name: Deploy"));
    expect(deploy.indexOf(" deploy --config")).toBeLessThan(deploy.indexOf('select(.state == "stopped")'));
    expect(deploy).toMatch(/machine start --config relay\/fly\.toml --wait "\$machine"/);
  });

  it("чужие образы закреплены по содержимому", () => {
    expect(deployJob).toMatch(/FLYCTL_IMAGE: flyio\/flyctl:v[\d.]+@sha256:[0-9a-f]{64}$/m);
    const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((match) => match[1]);
    expect(bases).toHaveLength(2);
    for (const base of bases) expect(base).toMatch(/^node:24-slim@sha256:[0-9a-f]{64}$/);
  });
});

describe("проверка, что сервер синхронизации отвечает", () => {
  it("идёт по расписанию на адрес из приложения, без секретов и прав", () => {
    const address = /SYNC_SERVER_URL = "(.+)"/.exec(read("local-first/src/sync/config.ts"))?.[1];
    expect(address).toMatch(/^https:/);
    expect(check).toContain(`${address}/health`);
    expect(check).toMatch(/^ {4}- cron: '\d+ \*\/6 \* \* \*'$/m);
    expect(check).toContain("permissions: {}\n");
    expect(check).not.toMatch(/secrets\.|uses:|environment:/);
  });
});

describe("настройки сервера синхронизации", () => {
  it("без кода владельца сервер закрыт, а код в репозитории не лежит", () => {
    expect(/RELAY_ACCESS_HASH = "(.*)"/.exec(fly)?.[1]).toBe("0".repeat(64));
  });

  it("снимков диска нет: стёртое не остаётся в копиях", () => {
    expect(fly).toMatch(/^ {2}scheduled_snapshots = false$/m);
  });

  it("выключенный сервер сам не включается, предел трафика задан", () => {
    // Программа, которая сама закончила работу, остаётся выключенной…
    expect(fly).toMatch(/^\[\[restart\]\]\n {2}policy = "on-failure"$/m);
    // …и чужой запрос её не будит.
    expect(fly).toMatch(/^ {2}auto_start_machines = false$/m);
    expect(fly).not.toContain("min_machines_running");
    expect(fly).toMatch(/^ {2}RELAY_MAX_MONTHLY_TRAFFIC_BYTES = "21474836480"$/m);
  });

  it("наружу — только HTTPS, адрес устройства берётся у прокси Fly", () => {
    expect(fly).toMatch(/^ {2}force_https = true$/m);
    expect(fly).not.toContain("[[services]]");
    expect(fly).toContain('RELAY_CLIENT_IP_HEADER = "fly-client-ip"');
  });
});
