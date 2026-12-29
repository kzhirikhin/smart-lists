import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { installPolyfills } from "@evolu/common/polyfills";

import { connectDevice, createTestOwner, ORIGIN, startTestServer, waitFor, type TestServer } from "./testing.ts";

installPolyfills();

describe("доступ", () => {
  let server: TestServer;
  before(async () => void (server = await startTestServer()));
  after(() => server.close());

  test("добавить и удалить владельца можно только с ключом", async () => {
    const path = `/owners/${createTestOwner().id}`;
    for (const authorization of [undefined, "", "Bearer ", "Bearer wrong", server.token, `Basic ${server.token}`]) {
      for (const method of ["PUT", "DELETE"]) {
        const response = await server.request(method, path, authorization === undefined ? {} : { authorization });
        assert.equal(response.status, 401, `${method} ${authorization}`);
      }
    }
    assert.equal(await server.owner("PUT", path.slice("/owners/".length)), 204);
  });

  test("список владельцев виден только с ключом", async () => {
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    assert.equal((await server.request("GET", "/owners")).status, 401);
    const list = async () => {
      const response = await server.request("GET", "/owners", { authorization: `Bearer ${server.token}` });
      return (await response.json()) as string[];
    };
    assert.ok((await list()).includes(owner.id));
    await server.owner("DELETE", owner.id);
    assert.ok(!(await list()).includes(owner.id));
  });

  test("чужие пути, методы и неверный id отклоняются", async () => {
    const authorization = `Bearer ${server.token}`;
    assert.equal(await server.owner("PUT", "not-an-owner"), 400);
    assert.equal((await server.request("GET", `/owners/${createTestOwner().id}`, { authorization })).status, 405);
    assert.equal((await server.request("PUT", "/owners", { authorization })).status, 405);
    for (const path of ["/", "/owners/", "/owners/a/b", "/relay.db"]) {
      assert.equal((await server.request("GET", path, { authorization })).status, 404, path);
    }
  });

  test("браузер пустит к /owners только страницу приложения", async () => {
    const path = `/owners/${createTestOwner().id}`;
    const own = await server.request("OPTIONS", path, { origin: ORIGIN });
    assert.equal(own.status, 204);
    assert.equal(own.headers.get("access-control-allow-origin"), ORIGIN);
    assert.equal(own.headers.get("access-control-allow-headers"), "authorization");
    const foreign = await server.request("OPTIONS", path, { origin: "https://evil.example" });
    assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  });

  test("проверка здоровья открыта и ничего не сообщает", async () => {
    const response = await server.request("GET", "/health");
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
  });

  test("незнакомый владелец не подключается", async () => {
    await assert.rejects(connectDevice(server, createTestOwner()), /refused/);
  });

  test("подключённый владелец не может писать за незнакомого", async () => {
    const [known, stranger] = [createTestOwner(), createTestOwner()];
    await server.owner("PUT", known.id);
    const device = await connectDevice(server, known);
    device.send("чужое", stranger);
    await waitFor("отказ", () => device.replies.length === 1);
    assert.deepEqual(device.replies, ["ProtocolQuotaError"]);
    device.close();

    await server.owner("PUT", stranger.id);
    const other = await connectDevice(server, stranger);
    other.sync();
    await waitFor("ответ", () => other.replies.length === 1);
    assert.deepEqual(other.received, []);
    other.close();
  });
});

describe("обмен", () => {
  let server: TestServer;
  before(async () => void (server = await startTestServer()));
  after(() => server.close());

  test("запись приходит на второе устройство сразу, а новому — при подключении", async () => {
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    const [phone, laptop] = [await connectDevice(server, owner), await connectDevice(server, owner)];
    laptop.sync();
    await waitFor("подписка", () => laptop.replies.length === 1);
    phone.send("Молоко");
    await waitFor("запись на втором устройстве", () => laptop.received.length === 1);
    assert.deepEqual(laptop.received, ["Молоко"]);

    laptop.send("Хлеб");
    await waitFor("ответ", () => laptop.replies.includes("ok") && laptop.replies.length >= 2);
    const tablet = await connectDevice(server, owner);
    tablet.sync();
    await waitFor("обе записи", () => tablet.received.length === 2);
    assert.deepEqual(tablet.received, ["Молоко", "Хлеб"]);
    for (const device of [phone, laptop, tablet]) device.close();
  });

  test("после перезапуска владельцы и записи на месте", async () => {
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    const device = await connectDevice(server, owner);
    device.send("Сыр");
    await waitFor("запись сохранена", () => device.replies.length === 1);
    await server.restart();
    await device.closed;
    const again = await connectDevice(server, owner);
    again.sync();
    await waitFor("запись", () => again.received.length === 1);
    assert.deepEqual(again.received, ["Сыр"]);
    again.close();
  });

  test("на диске и в журнале нет ни текста, ни ключей, а в журнале — и владельцев", async () => {
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    const device = await connectDevice(server, owner);
    device.send("Секретная запись");
    device.send("Secret item");
    await waitFor("записи сохранены", () => device.replies.length === 2);

    const files = server.readFiles();
    // Сами данные действительно здесь: иначе проверка ниже ничего не значит.
    assert.ok(files.includes(owner.id));
    const encryptionKey = Buffer.from(owner.encryptionKey);
    for (const secret of ["Секретная запись", "Secret item", "testTable", server.token, encryptionKey]) {
      assert.ok(!files.includes(secret));
    }

    device.close();
    await server.owner("DELETE", owner.id);
    const log = JSON.stringify(server.log);
    assert.match(log, /owner added/);
    assert.match(log, /owner deleted/);
    for (const secret of [owner.id, server.token, "Secret item"]) assert.ok(!log.includes(secret));
  });
});

describe("объём", () => {
  test("запись сверх общего предела отклоняется, удаление владельца освобождает место", async () => {
    const server = await startTestServer({ maxTotalBytes: 2_000 });
    const [first, second] = [createTestOwner(), createTestOwner()];
    await server.owner("PUT", first.id);
    await server.owner("PUT", second.id);
    const one = await connectDevice(server, first);
    one.send("a".repeat(1_200));
    await waitFor("первая запись", () => one.replies.length === 1);
    const two = await connectDevice(server, second);
    two.send("b".repeat(1_200));
    await waitFor("отказ", () => two.replies.length === 1);
    await server.owner("DELETE", first.id);
    two.send("b".repeat(1_200));
    await waitFor("вторая попытка", () => two.replies.length === 2);
    assert.deepEqual(one.replies, ["ok"]);
    assert.deepEqual(two.replies, ["ProtocolQuotaError", "ok"]);
    two.close();
    await server.close();
  });
});

describe("удаление владельца", () => {
  let server: TestServer;
  before(async () => void (server = await startTestServer()));
  after(() => server.close());

  test("стирает только его данные, отключает подписанных и не даёт залить обратно", async () => {
    const [removed, kept] = [createTestOwner(), createTestOwner()];
    for (const owner of [removed, kept]) await server.owner("PUT", owner.id);
    const survivor = await connectDevice(server, kept);
    survivor.send("Чужая запись");
    const subscribed = await connectDevice(server, removed);
    subscribed.sync();
    // Relay отключает только подписанных; остальным мешает писать реестр.
    const silent = await connectDevice(server, removed);
    silent.send("Запись");
    await waitFor("записи сохранены", () => survivor.replies.length === 1 && subscribed.received.length === 1);

    assert.equal(await server.owner("DELETE", removed.id), 204);
    await subscribed.closed;
    await assert.rejects(connectDevice(server, removed), /refused/);
    silent.send("Ещё запись");
    await waitFor("отказ", () => silent.replies.length === 2);
    assert.deepEqual(silent.replies, ["ok", "ProtocolQuotaError"]);

    // Владелец включён заново — прежних записей уже нет.
    await server.owner("PUT", removed.id);
    const empty = await connectDevice(server, removed);
    empty.sync();
    await waitFor("ответ", () => empty.replies.length === 1);
    assert.deepEqual(empty.received, []);
    survivor.sync();
    await waitFor("чужая запись цела", () => survivor.received.length === 1);
    for (const device of [survivor, silent, empty]) device.close();
  });

  test("повторное удаление и удаление незнакомого — не ошибка", async () => {
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    assert.equal(await server.owner("DELETE", owner.id), 204);
    assert.equal(await server.owner("DELETE", owner.id), 204);
  });
});
