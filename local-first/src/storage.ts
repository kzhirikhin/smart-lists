/**
 * Доступ к localStorage для настроек устройства.
 *
 * Хранилище может быть недоступно (запрет cookie и данных сайтов, ошибка
 * квоты). Настройки — удобство, а не данные пользователя: при сбое приложение
 * работает с умолчаниями, а не падает.
 */

export function readSetting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Выбор не сохранится между запусками, но применится в текущем.
  }
}
