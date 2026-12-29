import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";

import { installPolyfills } from "@evolu/common/polyfills";

import { connectDevice, createTestOwner, startTestServer, waitFor, type TestServer } from "./testing.ts";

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

  test("браузеру разрешён только заголовок с ключом, а без ключа ответа нет", async () => {
    const path = `/owners/${createTestOwner().id}`;
    const origin = "https://any.example";
    const preflight = await server.request("OPTIONS", path, { origin });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
    assert.equal(preflight.headers.get("access-control-allow-headers"), "authorization");
    // Без этого заголовка браузер не приложит к запросу ничего сохранённого.
    assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
    assert.equal((await server.request("PUT", path, { origin })).status, 401);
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

describe("подключение устройства по коду", () => {
  let server: TestServer;
  before(async () => void (server = await startTestServer()));
  after(() => server.close());

  const newId = () => randomBytes(16).toString("hex");
  const newSealed = () => randomBytes(72).toString("hex");
  const access = () => ({ authorization: `Bearer ${server.token}` });
  const waiting = async (id: string) =>
    ((await (await server.request("GET", `/pairing/${id}`, access())).json()) as { waiting: boolean }).waiting;

  test("оставить, проверить и отменить можно только с ключом, забрать — без него и один раз", async () => {
    const [path, sealed] = [`/pairing/${newId()}`, newSealed()];
    for (const method of ["PUT", "GET", "DELETE"]) {
      const response = await server.request(method, path, { authorization: "Bearer wrong" }, method === "PUT" ? sealed : undefined);
      assert.equal(response.status, 401, method);
    }
    assert.equal((await server.request("POST", path)).status, 404);
    const created = await server.request("PUT", path, access(), sealed);
    assert.deepEqual(await created.json(), { expiresInSeconds: 300 });
    assert.ok(await waiting(path.slice("/pairing/".length)));

    const taken = await server.request("POST", path);
    assert.equal(taken.headers.get("cache-control"), "no-store");
    assert.deepEqual(await taken.json(), { sealed });
    assert.equal((await server.request("POST", path)).status, 404);
    assert.ok(!(await waiting(path.slice("/pairing/".length))));
  });

  test("отменённый код не действует", async () => {
    const path = `/pairing/${newId()}`;
    await server.request("PUT", path, access(), newSealed());
    assert.equal((await server.request("DELETE", path, access())).status, 204);
    assert.equal((await server.request("POST", path)).status, 404);
  });

  test("сервер не хранит ничего, кроме шифртекста точной длины", async () => {
    const path = `/pairing/${newId()}`;
    for (const body of [undefined, "", "hello", newSealed().slice(1), `${newSealed()}0`, "a".repeat(100_000)]) {
      assert.equal((await server.request("PUT", path, access(), body)).status, 400);
    }
    assert.equal((await server.request("POST", path)).status, 404);
    for (const id of ["", "abc", newId().slice(1), `${newId()}/x`, newId().toUpperCase().replace(/[0-9]/g, "A")]) {
      assert.equal((await server.request("PUT", `/pairing/${id}`, access(), newSealed())).status, 404, id);
    }
    assert.equal((await server.request("PATCH", path, access())).status, 405);
  });

  test("на диск и в журнал не попадает ни шифртекст, ни номер ячейки, а перезапуск их забывает", async () => {
    const [id, sealed] = [newId(), newSealed()];
    await server.request("PUT", `/pairing/${id}`, access(), sealed);
    for (const secret of [id, sealed, Buffer.from(id, "hex"), Buffer.from(sealed, "hex")]) {
      assert.ok(!server.readFiles().includes(secret));
    }
    await server.restart();
    assert.equal((await server.request("POST", `/pairing/${id}`)).status, 404);
    const log = JSON.stringify(server.log);
    assert.match(log, /pairing created/);
    assert.match(log, /pairing used/);
    assert.ok(!log.includes(id));
    assert.ok(!log.includes(sealed));
  });

  test("браузеру разрешены все нужные методы", async () => {
    const preflight = await server.request("OPTIONS", `/pairing/${newId()}`, { origin: "https://any.example" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-methods"), "GET, PUT, POST, DELETE");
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

describe("частота запросов", () => {
  const from = (address: string) => ({ "x-client": address });

  test("лишние запросы и подключения с одного адреса отклоняются, с другого — нет", async () => {
    const server = await startTestServer({ requestsPerMinute: 2, clientIpHeader: "x-client" });
    const status = async (address: string) => (await server.request("GET", "/owners", from(address))).status;
    assert.deepEqual([await status("192.0.2.1"), await status("192.0.2.1"), await status("192.0.2.1")], [401, 401, 429]);
    assert.equal(await status("192.0.2.2"), 401);
    // Приложение должно прочитать отказ, а не принять его за обрыв CORS.
    const refused = await server.request("GET", "/owners", from("192.0.2.1"));
    assert.equal(refused.headers.get("access-control-allow-origin"), "*");
    await server.close();
  });

  test("подключения WebSocket считаются вместе с запросами", async () => {
    const server = await startTestServer({ requestsPerMinute: 2 });
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    const device = await connectDevice(server, owner);
    await assert.rejects(connectDevice(server, owner), /refused/);
    // Уже открытое подключение предел не трогает.
    device.send("Молоко");
    await waitFor("ответ", () => device.replies.length === 1);
    assert.deepEqual(device.replies, ["ok"]);
    device.close();
    await server.close();
  });

  test("без настроенного прокси присланному адресу не верят", async () => {
    const server = await startTestServer({ requestsPerMinute: 1 });
    assert.equal((await server.request("GET", "/owners", from("192.0.2.1"))).status, 401);
    assert.equal((await server.request("GET", "/owners", from("192.0.2.2"))).status, 429);
    await server.close();
  });
});

describe("предел трафика", () => {
  /** Сервер и обещание, которое исполнится, когда он попросит себя остановить. */
  async function startLimited(maxMonthlyTrafficBytes: number) {
    let calls = 0;
    let stop = () => {};
    const reached = new Promise<void>((resolve) => (stop = resolve));
    const server = await startTestServer({ maxMonthlyTrafficBytes, onTrafficLimit: () => (calls++, stop()) });
    return { server, reached, calls: () => calls };
  }
  const pause = () => new Promise((resolve) => setTimeout(resolve, 1_500));

  test("в счёт идут и отказы без ключа, просьба остановиться одна", async () => {
    const { server, reached, calls } = await startLimited(5 * 8 * 1024);
    for (let i = 0; i < 4; i++) assert.equal((await server.request("GET", "/owners")).status, 401);
    await pause();
    assert.equal(calls(), 0);
    await server.request("GET", "/owners");
    await reached;
    await server.request("GET", "/owners");
    await pause();
    assert.equal(calls(), 1);
    await server.close();
  });

  test("в счёт идёт то, что уходит по открытому подключению", async () => {
    const limit = 200 * 1024;
    const { server, reached, calls } = await startLimited(limit);
    const owner = createTestOwner();
    await server.owner("PUT", owner.id);
    const [phone, laptop] = [await connectDevice(server, owner), await connectDevice(server, owner)];
    laptop.sync();
    await waitFor("подписка", () => laptop.replies.length === 1);
    phone.send("а".repeat(50 * 1024));
    await waitFor("первая запись", () => laptop.received.length === 1);
    await pause();
    assert.equal(calls(), 0);
    phone.send("б".repeat(50 * 1024));
    await reached;
    for (const device of [phone, laptop]) device.close();
    await server.close();
  });

  test("счёт переживает перезапуск", async () => {
    const { server, reached, calls } = await startLimited(5 * 8 * 1024);
    for (let i = 0; i < 3; i++) await server.request("GET", "/owners");
    await server.restart();
    assert.equal(calls(), 0);
    for (let i = 0; i < 2; i++) await server.request("GET", "/owners");
    await reached;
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
