import assert from "node:assert/strict";
import { test } from "node:test";

import { readConfig } from "./config.ts";

const valid = { RELAY_ACCESS_HASH: "a".repeat(64) };

test("обязателен только код сервера", () => {
  assert.deepEqual(readConfig(valid), {
    accessHash: "a".repeat(64),
    clientIpHeader: null,
    requestsPerMinute: 300,
    port: 4000,
    maxTotalBytes: 1024 ** 3,
    maxMonthlyTrafficBytes: 20 * 1024 ** 3,
  });
  const custom = readConfig({ ...valid, PORT: "8080", RELAY_CLIENT_IP_HEADER: "fly-client-ip", RELAY_MAX_TOTAL_BYTES: "5000" });
  assert.equal(custom.port, 8080);
  assert.equal(custom.clientIpHeader, "fly-client-ip");
  assert.equal(custom.maxTotalBytes, 5000);
});

for (const [name, value] of [
  ["RELAY_ACCESS_HASH", undefined],
  ["RELAY_ACCESS_HASH", ""],
  ["RELAY_ACCESS_HASH", "a".repeat(63)],
  ["RELAY_ACCESS_HASH", "A".repeat(64)],
  ["RELAY_CLIENT_IP_HEADER", ""],
  ["RELAY_CLIENT_IP_HEADER", "Fly-Client-IP"],
  ["RELAY_REQUESTS_PER_MINUTE", "0"],
  ["RELAY_MAX_MONTHLY_TRAFFIC_BYTES", "0"],
  ["PORT", "0"],
  ["PORT", "65536"],
  ["PORT", "порт"],
  ["RELAY_MAX_TOTAL_BYTES", "0"],
  ["RELAY_MAX_TOTAL_BYTES", "1.5"],
] as const) {
  test(`сервер не запускается: ${name}=${value}`, () => {
    assert.throws(() => readConfig({ ...valid, [name]: value }), new RegExp(name));
  });
}
