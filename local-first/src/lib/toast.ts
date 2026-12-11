/**
 * Короткие уведомления вместо `react-hot-toast`.
 *
 * Библиотека облачной версии вставляет стили тегом `<style>` во время работы,
 * а CSP нового приложения запрещает inline-стили (`style-src 'self'`).
 * Ослаблять CSP ради уведомлений незачем: здесь тот же вызов
 * (`toast.error`, `toast.success`), а показывает их `<Toaster />`.
 */

export type ToastKind = "error" | "success";
export type ToastMessage = { id: number; kind: ToastKind; text: string };

/** Сколько уведомление видно на экране. Как у react-hot-toast по умолчанию. */
export const TOAST_DURATION_MS = { error: 4000, success: 2000 } as const;
const MAX_VISIBLE = 3;

let messages: readonly ToastMessage[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(next: readonly ToastMessage[]) {
  messages = next;
  for (const listener of listeners) listener();
}

function show(kind: ToastKind, text: string): number {
  const id = nextId++;
  emit([...messages, { id, kind, text }].slice(-MAX_VISIBLE));
  setTimeout(() => dismiss(id), TOAST_DURATION_MS[kind]);
  return id;
}

export function dismiss(id: number): void {
  if (messages.some((message) => message.id === id)) {
    emit(messages.filter((message) => message.id !== id));
  }
}

export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getToasts(): readonly ToastMessage[] {
  return messages;
}

const toast = {
  error: (text: string) => show("error", text),
  success: (text: string) => show("success", text),
};

export default toast;
