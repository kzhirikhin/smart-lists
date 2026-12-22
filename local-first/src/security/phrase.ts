/**
 * Фраза восстановления: проверка, что человек её записал, и разбор
 * введённой фразы. Сама фраза — мнемоника владельца Evolu (BIP-39), из неё
 * выводятся все ключи данных.
 */

import { Mnemonic } from "@evolu/common";

import { readSetting, writeSetting } from "@/storage";

/** Сколько слов спрашивать при проверке. */
export const CHECK_WORDS = 3;

/**
 * Номера слов для проверки (с нуля), по возрастанию, без повторов.
 * `random` возвращает целое из [0, max) — криптостойкое по умолчанию:
 * предсказуемые номера позволили бы запомнить только их.
 */
export function pickCheckPositions(
  total: number,
  count = CHECK_WORDS,
  random: (max: number) => number = secureRandomInt,
): number[] {
  const picked = new Set<number>();
  while (picked.size < Math.min(count, total)) picked.add(random(total));
  return [...picked].sort((a, b) => a - b);
}

function secureRandomInt(max: number): number {
  // Отбрасывание хвоста убирает перекос остатка от деления.
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0] ?? 0;
    if (value < limit) return value % max;
  }
}

/** Слово введено верно: без учёта регистра и пробелов по краям. */
export function wordMatches(expected: string, typed: string): boolean {
  return typed.trim().toLowerCase() === expected;
}

/**
 * Введённая фраза → мнемоника или null. Прощает регистр, переносы строк,
 * лишние пробелы и нумерацию вида «1. word», как её часто записывают.
 */
export function parsePhrase(text: string): Mnemonic | null {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(/^\d+[.)]?$/, ""))
    .filter(Boolean);
  const result = Mnemonic.fromUnknown(words.join(" "));
  return result.ok ? result.value : null;
}

/**
 * Отметка «фраза проверена» — для владельца, а не для устройства: после
 * восстановления другой фразы отметка прежней не действует.
 */
const VERIFIED_KEY = "phraseVerifiedOwner";

export function isPhraseVerified(ownerId: string): boolean {
  return readSetting(VERIFIED_KEY) === ownerId;
}

export function markPhraseVerified(ownerId: string): void {
  writeSetting(VERIFIED_KEY, ownerId);
}

/** Предложение passkey при первом запуске: «Не сейчас» скрывает его насовсем. */
const OFFER_KEY = "passkeyOfferDismissed";

export function isPasskeyOfferDismissed(): boolean {
  return readSetting(OFFER_KEY) === "1";
}

export function dismissPasskeyOffer(): void {
  writeSetting(OFFER_KEY, "1");
}

/** Браузер вообще умеет passkey. Поддержку PRF заранее не узнать. */
export function supportsPasskeys(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}
