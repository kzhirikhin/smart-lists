// Политика Trusted Types ставится первой, до любого кода, создающего воркеры.
import "./trusted-types";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";
// Ранний импорт: `beforeinstallprompt` может прийти до первого рендера
// меню, а регистрация service worker'а ждёт загрузки страницы сама.
import "./pwa/install";
import "./pwa/update";
import { LOCALE_STORAGE_KEY, detectLocale } from "./locale";
import { loadMessages } from "./messages";
import { readSetting } from "./storage";
import "./index.css";

const locale = detectLocale(readSetting(LOCALE_STORAGE_KEY), navigator.languages);
document.documentElement.lang = locale;

const root = document.getElementById("root");
if (!root) throw new Error("Нет элемента #root");

// Словарь загружается до первого рендера: так интерфейс сразу показывается на
// нужном языке, без промежуточного кадра с ключами вместо текста.
const messages = await loadMessages(locale);

createRoot(root).render(
  <StrictMode>
    <App initialLocale={locale} initialMessages={messages} />
  </StrictMode>,
);
