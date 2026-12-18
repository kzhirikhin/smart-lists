import { createOwnerSecret, createRandomBytes, ownerSecretToMnemonic, testAppOwner } from "@evolu/common";
import { describe, expect, it } from "vitest";

import { deviceDirectoryName } from "@/data/device-directory";
import { passkeyErrorKey } from "@/components/security/passkey-errors";
import { CHECK_WORDS, parsePhrase, pickCheckPositions, wordMatches } from "./phrase";

// Разбор проверяется на фиксированной фразе: у случайной перестановка слов
// с вероятностью 1/256 сохранила бы контрольную сумму, и тест мигал бы.
const mnemonic = testAppOwner.mnemonic;

describe("фраза восстановления", () => {
  it("у владельца 24 слова", () => {
    const fresh = ownerSecretToMnemonic(createOwnerSecret({ randomBytes: createRandomBytes() }));
    expect(fresh.split(" ")).toHaveLength(24);
    expect(mnemonic.split(" ")).toHaveLength(24);
  });

  it("проверяются три разных слова по возрастанию номеров", () => {
    for (let run = 0; run < 200; run++) {
      const positions = pickCheckPositions(24);
      expect(positions).toHaveLength(CHECK_WORDS);
      expect(new Set(positions).size).toBe(CHECK_WORDS);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      for (const position of positions) {
        expect(position).toBeGreaterThanOrEqual(0);
        expect(position).toBeLessThan(24);
      }
    }
  });

  it("повторы случайных номеров не уменьшают число проверяемых слов", () => {
    const sequence = [5, 5, 5, 1, 1, 20];
    const positions = pickCheckPositions(24, 3, () => sequence.shift() ?? 0);
    expect(positions).toEqual([1, 5, 20]);
  });

  it("слово сравнивается без учёта регистра и пробелов по краям", () => {
    expect(wordMatches("apple", " Apple ")).toBe(true);
    expect(wordMatches("apple", "appl")).toBe(false);
    expect(wordMatches("apple", "")).toBe(false);
  });

  it("фраза разбирается с регистром, переносами и нумерацией", () => {
    const words = mnemonic.split(" ");
    const written = words.map((word, index) => `${index + 1}. ${word.toUpperCase()}`).join("\n");
    expect(parsePhrase(written)).toBe(mnemonic);
    expect(parsePhrase(`  ${mnemonic.replaceAll(" ", "   ")}  `)).toBe(mnemonic);
  });

  it("неверная фраза отклоняется", () => {
    const words = mnemonic.split(" ");
    // Перестановка слов ломает контрольную сумму BIP-39.
    const swapped = [words[1], words[0], ...words.slice(2)].join(" ");
    expect(words[0]).not.toBe(words[1]);
    expect(parsePhrase(swapped)).toBeNull();
    expect(parsePhrase(words.slice(0, 23).join(" "))).toBeNull();
    expect(parsePhrase("not a phrase")).toBeNull();
    expect(parsePhrase("")).toBeNull();
  });
});

describe("база устройства", () => {
  it("каталог InstantStart совпадает с тем, что создаёт Evolu", () => {
    // Значение снято из OPFS настоящего Chromium (E2E проверяет то же вживую).
    expect(deviceDirectoryName(null)).toBe(".smart-lists-2Ys4s_5pq5PB9xYtTVAZ4Q");
  });

  it("у каждого секрета устройства свой каталог", () => {
    const secret = new Uint8Array(32).fill(7);
    expect(deviceDirectoryName(secret)).not.toBe(deviceDirectoryName(null));
    expect(deviceDirectoryName(secret)).toBe(deviceDirectoryName(new Uint8Array(32).fill(7)));
  });
});

describe("ошибки passkey", () => {
  it("каждый вид ошибки получает свой текст", () => {
    expect(passkeyErrorKey({ type: "DeviceSecretKeyRefused" })).toBe("refused");
    expect(passkeyErrorKey({ type: "DeviceSecretKeyUnavailable" })).toBe("unavailable");
    expect(passkeyErrorKey({ type: "DeviceSecretUnwrapError" })).toBe("wrongKey");
    expect(passkeyErrorKey({ type: "UnknownError", error: new Error("x") })).toBe("unknown");
  });
});
