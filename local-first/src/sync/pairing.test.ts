import { createRandomBytes, ownerSecretToMnemonic } from "@evolu/common";
import { createOwnerSecret } from "@evolu/common/local-first";
import { describe, expect, it } from "vitest";

import { CODE_LENGTH, createCode, formatCode, openPhrase, parseCode, sealPhrase } from "./pairing";

const newPhrase = () => ownerSecretToMnemonic(createOwnerSecret({ randomBytes: createRandomBytes() }));

describe("код подключения", () => {
  it("состоит из 10 знаков, которые не спутать", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = createCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
      for (const char of code) seen.add(char);
    }
    expect(seen.size).toBe(32);
  });

  it("все знаки равновероятны: на каждый приходится поровну значений байта", () => {
    const counts = new Map<string, number>();
    for (let byte = 0; byte < 256; byte++) {
      const char = createCode((length) => new Uint8Array(length).fill(byte))[0] ?? "";
      counts.set(char, (counts.get(char) ?? 0) + 1);
    }
    expect([...counts.values()]).toEqual(Array(32).fill(8));
  });

  it("читается так, как показан, и прощает регистр, пробелы и похожие буквы", () => {
    expect(formatCode("K7MP4XQ29D")).toBe("K7MP-4XQ2-9D");
    for (let i = 0; i < 50; i++) {
      const code = createCode();
      expect(parseCode(formatCode(code))).toBe(code);
    }
    expect(parseCode(" k7mp 4xq2–9d\n")).toBe("K7MP4XQ29D");
    expect(parseCode("OoIiLl0011")).toBe("0011110011");
    // Набрано в русской раскладке.
    expect(parseCode("АВЕК-МНОР-СТ")).toBe("ABEKMH0PCT");
  });

  it("отклоняет неполный, лишний и посторонний ввод", () => {
    for (const wrong of ["", "K7MP-4XQ2-9", "K7MP-4XQ2-9DD", "K7MP-4XQ2-9U", "K7MP-4XQ2-9Ж", "K7MP_4XQ29D"]) {
      expect(parseCode(wrong)).toBeNull();
    }
    expect("K7MP4XQ29D").toHaveLength(CODE_LENGTH);
  });
});

// Каждый вывод ключа намеренно дорогой, поэтому срок у этих тестов больше обычного.
describe("передача фразы", { timeout: 30_000 }, () => {
  it("серверу достаются номер ячейки и шифртекст постоянной длины, а код и фразу по ним не прочитать", async () => {
    const [code, phrase] = [createCode(), newPhrase()];
    const { id, sealed } = await sealPhrase(code, phrase);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    // Такую длину требует сервер: `SEALED_LENGTH` в `relay/src/pairing.ts`.
    expect(sealed).toMatch(/^[0-9a-f]{144}$/);
    expect(sealed).not.toContain(id);

    const asked: string[] = [];
    const opened = await openPhrase(code, (requested) => (asked.push(requested), Promise.resolve(sealed)));
    expect(opened).toBe(phrase);
    expect(asked).toEqual([id]);
  });

  it("другой код, подмена и мусор вместо шифртекста дают отказ, а не другую фразу", async () => {
    const [code, phrase] = [createCode(), newPhrase()];
    const { sealed } = await sealPhrase(code, phrase);
    const flipped = sealed.slice(0, -1) + (sealed.endsWith("0") ? "1" : "0");
    const wrongCode = (code[0] === "A" ? "B" : "A") + code.slice(1);
    expect(await openPhrase(wrongCode, () => Promise.resolve(sealed))).toBeNull();
    for (const answer of [flipped, "zz", sealed.slice(2), null]) {
      expect(await openPhrase(code, () => Promise.resolve(answer))).toBeNull();
    }
  });

  it("тот же код в другой раз шифрует иначе", async () => {
    const [code, phrase] = [createCode(), newPhrase()];
    const [first, second] = [await sealPhrase(code, phrase), await sealPhrase(code, phrase)];
    expect(first.id).toBe(second.id);
    expect(first.sealed).not.toBe(second.sealed);
  });
});
