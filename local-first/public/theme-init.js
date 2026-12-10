// Применяет тему до первой отрисовки, иначе тёмная тема мигала бы светлым
// кадром. Классический скрипт, а не модуль: модули исполняются после разбора
// документа. Встроить его в index.html нельзя — CSP запрещает inline-скрипты.
// Правило совпадает с src/theme.ts: явный выбор, иначе системная тема.
(function () {
  var preference = null;
  try {
    preference = window.localStorage.getItem("sl.theme");
  } catch {
    // Хранилище недоступно: следуем системной теме.
  }
  var dark =
    preference === "dark" ||
    (preference !== "light" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
})();
