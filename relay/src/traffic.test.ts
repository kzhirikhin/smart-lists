import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { openTrafficMeter } from "./traffic.ts";

const newFile = () => join(mkdtempSync(join(tmpdir(), "traffic-")), "traffic.db");

test("предел общий на месяц, с нового месяца счёт с нуля", () => {
  let now = Date.UTC(2027, 0, 31, 23, 59);
  const meter = openTrafficMeter(":memory:", 100, () => now);
  assert.equal(meter.add(60), false);
  assert.equal(meter.add(39), false);
  now = Date.UTC(2027, 1, 1);
  assert.equal(meter.add(99), false);
  assert.equal(meter.add(1), true);
  meter.close();
});

test("перезапуск счёт не сбрасывает, а запуск после остановки по пределу начинает его заново", () => {
  const file = newFile();
  const add = (bytes: number) => {
    const meter = openTrafficMeter(file, 100, () => Date.UTC(2027, 0, 1));
    const reached = meter.add(bytes);
    meter.close();
    return reached;
  };
  assert.equal(add(60), false);
  assert.equal(add(40), true);
  assert.equal(add(99), false);
  assert.equal(add(1), true);
});
