/**
 * Дробные ключи порядка.
 *
 * В облачной версии порядок задаёт число `position`, а при исчерпании
 * точности сервер перенумеровывает весь список. При синхронизации так нельзя:
 * перенумерация переписывает позиции всех соседей и проигрывает любой
 * параллельной правке. Строковый ключ между двумя соседями существует всегда,
 * поэтому перемещение меняет ровно одно поле одной строки.
 *
 * Алгоритм — «fractional indexing» Дэвида Гринспена в варианте
 * rocicorp/fractional-indexing (CC0): целая часть с префиксом длины плюс
 * дробная часть в base62. Добавление в конец растит ключ логарифмически.
 *
 * Два устройства могут независимо выдать одинаковый ключ. Поэтому
 * сортировка всегда идёт по паре (ключ, id) — см. `compareByOrder`.
 */

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO = DIGITS[0] as string;
const LAST = DIGITS[DIGITS.length - 1] as string;
const SMALLEST_INTEGER = "A" + ZERO.repeat(26);

function fail(message: string): never {
  throw new Error(`Ключ порядка: ${message}`);
}

function midpoint(a: string, b: string | null): string {
  if (b !== null && a >= b) fail(`${a} >= ${b}`);
  if (a.endsWith(ZERO) || (b !== null && b.endsWith(ZERO))) fail("ноль в конце");
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? ZERO) === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? DIGITS.indexOf(a[0] as string) : 0;
  const digitB = b !== null ? DIGITS.indexOf(b[0] as string) : DIGITS.length;
  if (digitB - digitA > 1) {
    return DIGITS[Math.round((digitA + digitB) / 2)] as string;
  }
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return (DIGITS[digitA] as string) + midpoint(a.slice(1), null);
}

function integerLength(head: string): number {
  if (head >= "a" && head <= "z") return head.charCodeAt(0) - 97 + 2;
  if (head >= "A" && head <= "Z") return 90 - head.charCodeAt(0) + 2;
  return fail(`неверная голова ${head}`);
}

function integerPart(key: string): string {
  const length = integerLength(key[0] ?? "");
  if (length > key.length) fail(`короткий ключ ${key}`);
  return key.slice(0, length);
}

/** true, если строку можно использовать как ключ порядка. */
export function isValidOrderKey(key: string): boolean {
  try {
    validate(key);
    return true;
  } catch {
    return false;
  }
}

function validate(key: string): void {
  if (key === SMALLEST_INTEGER) fail("минимальный ключ");
  for (const char of key) if (!DIGITS.includes(char)) fail(`символ ${char}`);
  const integer = integerPart(key);
  if (key.slice(integer.length).endsWith(ZERO)) fail("ноль в конце");
}

function increment(integer: string): string | null {
  const [head, ...digits] = integer.split("") as [string, ...string[]];
  let carry = true;
  for (let i = digits.length - 1; carry && i >= 0; i--) {
    const next = DIGITS.indexOf(digits[i] as string) + 1;
    if (next === DIGITS.length) {
      digits[i] = ZERO;
    } else {
      digits[i] = DIGITS[next] as string;
      carry = false;
    }
  }
  if (!carry) return head + digits.join("");
  if (head === "Z") return "a" + ZERO;
  if (head === "z") return null;
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1);
  if (nextHead > "a") digits.push(ZERO);
  else digits.pop();
  return nextHead + digits.join("");
}

function decrement(integer: string): string | null {
  const [head, ...digits] = integer.split("") as [string, ...string[]];
  let borrow = true;
  for (let i = digits.length - 1; borrow && i >= 0; i--) {
    const next = DIGITS.indexOf(digits[i] as string) - 1;
    if (next === -1) {
      digits[i] = LAST;
    } else {
      digits[i] = DIGITS[next] as string;
      borrow = false;
    }
  }
  if (!borrow) return head + digits.join("");
  if (head === "a") return "Z" + LAST;
  if (head === "A") return null;
  const nextHead = String.fromCharCode(head.charCodeAt(0) - 1);
  if (nextHead < "Z") digits.push(LAST);
  else digits.pop();
  return nextHead + digits.join("");
}

/**
 * Ключ строго между `a` и `b`. null означает край: `a = null` — в начало,
 * `b = null` — в конец.
 *
 * Если соседи пришли с одинаковыми или перепутанными ключами (два устройства
 * выдали одно значение), точного места между ними нет. Тогда ключ ставится
 * сразу после `a`: строка встанет рядом, а не упадёт с ошибкой.
 */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null) validate(a);
  if (b !== null) validate(b);
  if (a !== null && b !== null && a >= b) return keyBetween(a, null);
  if (a === null) {
    if (b === null) return "a" + ZERO;
    const integerB = integerPart(b);
    const fractionB = b.slice(integerB.length);
    if (integerB === SMALLEST_INTEGER) return integerB + midpoint("", fractionB);
    if (integerB < b) return integerB;
    return decrement(integerB) ?? fail("ключи исчерпаны снизу");
  }
  const integerA = integerPart(a);
  const fractionA = a.slice(integerA.length);
  if (b === null) {
    return increment(integerA) ?? integerA + midpoint(fractionA, null);
  }
  const integerB = integerPart(b);
  if (integerA === integerB) return integerA + midpoint(fractionA, b.slice(integerB.length));
  const next = increment(integerA) ?? fail("ключи исчерпаны сверху");
  if (next < b) return next;
  return integerA + midpoint(fractionA, null);
}

/** Сравнение строк по (ключ, id): совпавшие ключи упорядочиваются одинаково везде. */
export function compareByOrder(
  a: { readonly position: string; readonly id: string },
  b: { readonly position: string; readonly id: string },
): number {
  if (a.position !== b.position) return a.position < b.position ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}
