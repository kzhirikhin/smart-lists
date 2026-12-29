/**
 * Подключение второго устройства коротким кодом вместо 24 слов.
 *
 * Первое устройство придумывает код, шифрует им фразу восстановления и
 * оставляет шифртекст на сервере, второе по этому коду его забирает. Сам код
 * серверу не передаётся. Из кода выводятся номер ячейки (его сервер видит) и
 * ключ шифра (его не видит никто, кроме устройств).
 *
 * Код короче пароля, а перехваченный шифртекст можно подбирать без сервера и
 * без ограничения по времени. Поэтому вывод намеренно дорогой: 2^50 кодов,
 * каждый — отдельный Argon2id с теми же параметрами, что у резервной копии.
 * Сервер вдобавок хранит шифртекст только в памяти, не дольше пяти минут и до
 * первого чтения (`relay/src/pairing.ts`).
 */

import { bytesToHex, mnemonicToOwnerSecret, ownerSecretToMnemonic, OwnerSecret, type Mnemonic } from "@evolu/common";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hexToBytes } from "@noble/hashes/utils.js";

import { KDF_PARAMS } from "@/backup/file";

/**
 * 32 знака, то есть 5 бит на каждый. Нет I, L, O и U: их путают с 1, 0 и V.
 */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const CODE_LENGTH = 10;

/**
 * Соль общая: второму устройству неоткуда узнать другую. Таблицу на все коды
 * заранее не построить, их 2^50. Назначение и версия в соли не дают
 * использовать вывод где-то ещё.
 */
const SALT = new TextEncoder().encode("smart-lists/pairing/v1");
const ID_BYTES = 16;
const KEY_BYTES = 32;
const NONCE_BYTES = 24;

const hex = (bytes: Uint8Array) => bytesToHex(bytes as Parameters<typeof bytesToHex>[0]);
const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

export function createCode(random: (length: number) => Uint8Array = randomBytes): string {
  // 256 делится на 32 без остатка, поэтому все знаки равновероятны.
  return [...random(CODE_LENGTH)].map((byte) => ALPHABET[byte % ALPHABET.length]).join("");
}

/** Код для чтения с экрана: `K7MP-4XQ2-9D`. */
export function formatCode(code: string): string {
  return code.replace(/.{4}(?=.)/g, "$&-");
}

/**
 * Русские буквы, неотличимые на вид от латинских: код набирают, глядя на экран
 * другого устройства, и раскладку при этом легко забыть переключить.
 */
const LOOKALIKES: Record<string, string> = {
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "0", Р: "P", С: "C", Т: "T", Х: "X", У: "Y",
  O: "0", I: "1", L: "1",
};

/** Введённый код или null. Прощает регистр, пробелы, дефисы и похожие буквы. */
export function parseCode(text: string): string | null {
  const code = [...text.toUpperCase().replace(/[\s\-‐-―]/g, "")].map((char) => LOOKALIKES[char] ?? char).join("");
  return code.length === CODE_LENGTH && [...code].every((char) => ALPHABET.includes(char)) ? code : null;
}

async function deriveKeys(code: string): Promise<{ id: string; key: Uint8Array }> {
  const bytes = await argon2idAsync(new TextEncoder().encode(code), SALT, { ...KDF_PARAMS, dkLen: ID_BYTES + KEY_BYTES });
  return { id: hex(bytes.subarray(0, ID_BYTES)), key: bytes.subarray(ID_BYTES) };
}

export type SealedPhrase = { readonly id: string; readonly sealed: string };

export async function sealPhrase(code: string, mnemonic: Mnemonic): Promise<SealedPhrase> {
  const { id, key } = await deriveKeys(code);
  const nonce = randomBytes(NONCE_BYTES);
  // Шифруется ключ, а не слова: их длина разная и выдала бы себя размером.
  const ciphertext = xchacha20poly1305(key, nonce, SALT).encrypt(mnemonicToOwnerSecret(mnemonic));
  key.fill(0);
  return { id, sealed: hex(nonce) + hex(ciphertext) };
}

/**
 * Фраза с другого устройства; null — код не подошёл, истёк или уже
 * использован. `take` забирает шифртекст с сервера.
 */
export async function openPhrase(code: string, take: (id: string) => Promise<string | null>): Promise<Mnemonic | null> {
  const { id, key } = await deriveKeys(code);
  const sealed = await take(id);
  if (sealed === null) return null;
  try {
    const bytes = hexToBytes(sealed);
    const secret = xchacha20poly1305(key, bytes.subarray(0, NONCE_BYTES), SALT).decrypt(bytes.subarray(NONCE_BYTES));
    const parsed = OwnerSecret.fromUnknown(secret);
    return parsed.ok ? ownerSecretToMnemonic(parsed.value) : null;
  } catch {
    return null;
  } finally {
    key.fill(0);
  }
}
