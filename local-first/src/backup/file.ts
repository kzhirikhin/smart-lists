/**
 * Файл резервной копии: обёртка, шифрование паролем и разбор.
 *
 * Зашифрованная копия (по умолчанию): ключ из пароля — Argon2id
 * (64 МиБ, 3 прохода — второй профиль RFC 9106), шифр — XChaCha20-Poly1305.
 * Обе реализации — `@noble`, которыми уже шифрует Evolu; своих примитивов
 * нет. Заголовок (формат, версия, дата, параметры) не секретен, но входит в
 * проверку подлинности как связанные данные: правка любого его поля, как и
 * шифртекста, даёт отказ, а не другую копию.
 *
 * Открытая копия — тот же JSON без шифрования. Её целостность ничем не
 * защищена, поэтому импорт проверяет её содержимое так же строго
 * (`format.ts`), а интерфейс предупреждает при выгрузке.
 *
 * Пароль не хранится и восстановлению не подлежит.
 */

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  parseBackupData,
  type BackupData,
  type BackupError,
} from "./format";

export const MIN_PASSWORD_LENGTH = 10;

/** Параметры, с которыми создаются новые копии. */
export const KDF_PARAMS = { m: 65536, t: 3, p: 1 } as const;
/**
 * Пределы параметров при чтении: файл задаёт их сам, и без потолка
 * подменённый файл заставил бы устройство считать часами или исчерпать
 * память.
 */
const KDF_LIMITS = { mMin: 19456, mMax: 262144, tMin: 1, tMax: 10 } as const;

type KdfParams = { name: "argon2id"; m: number; t: number; p: number; salt: string };
type Encryption = { kdf: KdfParams; cipher: { name: "xchacha20-poly1305"; nonce: string } };

type Envelope =
  | { format: string; version: number; exportedAt: string; encryption: null; data: BackupData }
  | { format: string; version: number; exportedAt: string; encryption: Encryption; ciphertext: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Пароль сравнивается в одной нормальной форме: иначе «ё» с двух клавиатур дала бы разные ключи. */
const passwordBytes = (password: string) => encoder.encode(password.normalize("NFC"));

/**
 * Связанные данные шифра: поля заголовка в фиксированном порядке, а не
 * JSON целиком — порядок ключей в разобранном файле не должен влиять.
 */
function associatedData(exportedAt: string, encryption: Encryption): Uint8Array {
  const { kdf, cipher } = encryption;
  return encoder.encode(
    [BACKUP_FORMAT, BACKUP_VERSION, exportedAt, kdf.name, kdf.m, kdf.t, kdf.p, kdf.salt, cipher.name, cipher.nonce].join(
      "\n",
    ),
  );
}

async function deriveKey(password: string, kdf: KdfParams, salt: Uint8Array): Promise<Uint8Array> {
  return argon2idAsync(passwordBytes(password), salt, { m: kdf.m, t: kdf.t, p: kdf.p, dkLen: 32 });
}

export async function createBackupFile(
  data: BackupData,
  options: { password: string | null; now?: Date; random?: (length: number) => Uint8Array },
): Promise<string> {
  const exportedAt = (options.now ?? new Date()).toISOString();
  const random = options.random ?? ((length: number) => crypto.getRandomValues(new Uint8Array(length)));
  const head = { format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt };
  if (options.password === null) {
    return JSON.stringify({ ...head, encryption: null, data } satisfies Envelope, null, 2);
  }
  if (options.password.length < MIN_PASSWORD_LENGTH) throw new Error("Пароль короче минимума");
  const salt = random(16);
  const nonce = random(24);
  const encryption: Encryption = {
    kdf: { name: "argon2id", ...KDF_PARAMS, salt: toBase64(salt) },
    cipher: { name: "xchacha20-poly1305", nonce: toBase64(nonce) },
  };
  const key = await deriveKey(options.password, encryption.kdf, salt);
  const ciphertext = xchacha20poly1305(key, nonce, associatedData(exportedAt, encryption)).encrypt(
    encoder.encode(JSON.stringify(data)),
  );
  key.fill(0);
  return JSON.stringify({ ...head, encryption, ciphertext: toBase64(ciphertext) } satisfies Envelope, null, 2);
}

export type OpenedBackup =
  | { ok: true; data: BackupData; exportedAt: string; encrypted: boolean }
  | { ok: false; error: BackupError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEncryption(value: unknown): Encryption | null {
  if (!isRecord(value) || !isRecord(value.kdf) || !isRecord(value.cipher)) return null;
  const { kdf, cipher } = value;
  const int = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (
    kdf.name !== "argon2id" ||
    !int(kdf.m, KDF_LIMITS.mMin, KDF_LIMITS.mMax) ||
    !int(kdf.t, KDF_LIMITS.tMin, KDF_LIMITS.tMax) ||
    kdf.p !== 1 ||
    typeof kdf.salt !== "string" ||
    fromBase64(kdf.salt)?.length !== 16 ||
    cipher.name !== "xchacha20-poly1305" ||
    typeof cipher.nonce !== "string" ||
    fromBase64(cipher.nonce)?.length !== 24
  ) {
    return null;
  }
  return {
    kdf: { name: "argon2id", m: kdf.m as number, t: kdf.t as number, p: 1, salt: kdf.salt },
    cipher: { name: "xchacha20-poly1305", nonce: cipher.nonce },
  };
}

/** Что известно о файле до пароля: нужен ли он вообще. */
export type InspectedBackup =
  | { ok: true; encrypted: boolean; exportedAt: string; envelope: Record<string, unknown> }
  | { ok: false; error: BackupError };

export function inspectBackupFile(text: string): InspectedBackup {
  if (text.length > MAX_BACKUP_BYTES) return { ok: false, error: "tooLarge" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "notJson" };
  }
  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) return { ok: false, error: "unknownFormat" };
  if (parsed.version !== BACKUP_VERSION) return { ok: false, error: "unsupportedVersion" };
  if (typeof parsed.exportedAt !== "string" || Number.isNaN(Date.parse(parsed.exportedAt))) {
    return { ok: false, error: "invalidData" };
  }
  if (parsed.encryption === null) return { ok: true, encrypted: false, exportedAt: parsed.exportedAt, envelope: parsed };
  if (parseEncryption(parsed.encryption) === null || typeof parsed.ciphertext !== "string") {
    return { ok: false, error: "invalidData" };
  }
  return { ok: true, encrypted: true, exportedAt: parsed.exportedAt, envelope: parsed };
}

/** Открывает копию: расшифровывает (если нужно) и проверяет содержимое. */
export async function openBackupFile(text: string, password: string | null): Promise<OpenedBackup> {
  const inspected = inspectBackupFile(text);
  if (!inspected.ok) return inspected;
  const { envelope, exportedAt } = inspected;
  if (!inspected.encrypted) {
    const data = parseBackupData(envelope.data);
    return data.ok ? { ok: true, data: data.data, exportedAt, encrypted: false } : data;
  }
  if (password === null || password === "") return { ok: false, error: "passwordRequired" };
  const encryption = parseEncryption(envelope.encryption) as Encryption;
  const salt = fromBase64(encryption.kdf.salt) as Uint8Array;
  const nonce = fromBase64(encryption.cipher.nonce) as Uint8Array;
  const ciphertext = fromBase64(envelope.ciphertext as string);
  if (ciphertext === null) return { ok: false, error: "invalidData" };
  const key = await deriveKey(password, encryption.kdf, salt);
  let plaintext: Uint8Array;
  try {
    plaintext = xchacha20poly1305(key, nonce, associatedData(exportedAt, encryption)).decrypt(ciphertext);
  } catch {
    // Неверный пароль и подмена неразличимы: оба ломают проверку подлинности.
    return { ok: false, error: "wrongPassword" };
  } finally {
    key.fill(0);
  }
  let value: unknown;
  try {
    value = JSON.parse(decoder.decode(plaintext));
  } catch {
    return { ok: false, error: "invalidData" };
  }
  const data = parseBackupData(value);
  return data.ok ? { ok: true, data: data.data, exportedAt, encrypted: true } : data;
}
