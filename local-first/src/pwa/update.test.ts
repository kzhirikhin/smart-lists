import { describe, expect, it, vi } from "vitest";

import { SERVICE_WORKER_PATH } from "./precache";
import { SERVICE_WORKER_URL, createUpdater, type WorkerContainer } from "./update";

/** Регистрация и контейнер service worker'а без браузера. */
function setup({ controlled, waiting }: { controlled: boolean; waiting: boolean }) {
  const registration = Object.assign(new EventTarget(), {
    waiting: waiting ? { postMessage: vi.fn() } : null,
    installing: null as (EventTarget & { state: string }) | null,
    update: vi.fn(async () => undefined),
  });
  const container = Object.assign(new EventTarget(), {
    controller: controlled ? ({} as ServiceWorker) : null,
    register: vi.fn(async () => registration as unknown as ServiceWorkerRegistration),
  });
  const reload = vi.fn();
  let wake: () => void = () => undefined;
  const updater = createUpdater({
    container: container as unknown as WorkerContainer,
    reload,
    onWake: (check) => {
      wake = check;
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { updater, registration, container, reload, settle, wake: () => wake() };
}

describe("createUpdater", () => {
  it("регистрирует тот же адрес, что собирает сборка", () => {
    expect(SERVICE_WORKER_URL).toBe(SERVICE_WORKER_PATH);
  });

  it("регистрирует /sw.js на весь сайт мимо HTTP-кэша", async () => {
    const { container, settle } = setup({ controlled: false, waiting: false });
    await settle();
    expect(container.register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
  });

  it("при первой установке не предлагает обновление и не перезагружает", async () => {
    const { updater, container, reload, settle } = setup({ controlled: false, waiting: false });
    await settle();
    container.dispatchEvent(new Event("controllerchange"));
    expect(updater.isReady()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("ждущая версия при действующей — плашка, но без перезагрузки", async () => {
    const { updater, reload, settle } = setup({ controlled: true, waiting: true });
    await settle();
    expect(updater.isReady()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it("новая версия, найденная во время работы, тоже ждёт кнопки", async () => {
    const { updater, registration, settle, wake } = setup({ controlled: true, waiting: false });
    await settle();
    const listener = vi.fn();
    updater.subscribe(listener);
    wake();
    expect(registration.update).toHaveBeenCalled();

    const installing = Object.assign(new EventTarget(), { state: "installing" });
    registration.installing = installing;
    registration.dispatchEvent(new Event("updatefound"));
    registration.waiting = { postMessage: vi.fn() };
    installing.state = "installed";
    installing.dispatchEvent(new Event("statechange"));
    expect(updater.isReady()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("кнопка просит ждущую версию включиться, смена контроллера перезагружает", async () => {
    const { updater, registration, container, reload, settle } = setup({ controlled: true, waiting: true });
    await settle();
    updater.apply();
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reload).not.toHaveBeenCalled();
    container.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("если версию уже применила другая вкладка — просто перезагрузка", async () => {
    const { updater, registration, reload, settle } = setup({ controlled: true, waiting: true });
    await settle();
    registration.waiting = null;
    updater.apply();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
