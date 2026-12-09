/**
 * Regras monetárias únicas do DISK CHOPP.
 *
 * - Valores monetários finais são inteiros em centavos (Cents).
 * - Preços por litro são inteiros em 1/10.000 de real (E4), permitindo 4 casas.
 * - Todo arredondamento usa meio-para-cima (half-up, simétrico para negativos)
 *   com aritmética BigInt, sem ponto flutuante.
 */

export type Cents = number;
/** Preço por litro em décimos de milésimo de real (R$ 10,00/L = 100000). */
export type PriceE4 = number;
/** Percentual em pontos-base (5,5% = 550). */
export type Bps = number;

export function divRoundHalfUp(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new Error("Divisão por zero");
  const negative = a < 0n !== b < 0n;
  const absA = a < 0n ? -a : a;
  const absB = b < 0n ? -b : b;
  const q = (absA * 2n + absB) / (absB * 2n);
  return negative ? -q : q;
}

function big(n: number): bigint {
  if (!Number.isSafeInteger(n)) throw new Error(`Valor inteiro inválido: ${n}`);
  return BigInt(n);
}

/** Valor do barril (centavos) a partir do preço por litro E4. */
export function barrelCentsFromPerLiter(priceE4: PriceE4, liters: number): Cents {
  if (liters <= 0) throw new Error("Litragem deve ser positiva");
  return Number(divRoundHalfUp(big(priceE4) * big(liters), 100n));
}

/** Preço por litro E4 derivado do valor do barril (preserva 4 casas). */
export function perLiterE4FromBarrel(barrelCents: Cents, liters: number): PriceE4 {
  if (liters <= 0) throw new Error("Litragem deve ser positiva");
  return Number(divRoundHalfUp(big(barrelCents) * 100n, big(liters)));
}

/** Preço por litro para exibição, em centavos (arredondado). Nunca usado para totais. */
export function displayPerLiterCents(priceE4: PriceE4): Cents {
  return Number(divRoundHalfUp(big(priceE4), 100n));
}

export function e4ToCentsRounded(priceE4: PriceE4): Cents {
  return displayPerLiterCents(priceE4);
}

export function centsToE4(cents: Cents): PriceE4 {
  return cents * 100;
}

/** Custo total em centavos de `liters * quantity` a custo E4/L. */
export function costCents(costPerLiterE4: PriceE4, liters: number, quantity: number): Cents {
  return Number(divRoundHalfUp(big(costPerLiterE4) * big(liters) * big(quantity), 100n));
}

export function applyBps(baseCents: Cents, bps: Bps): Cents {
  return Number(divRoundHalfUp(big(baseCents) * big(bps), 10000n));
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((acc, v) => acc + v, 0);
}

/** Distribui `total` proporcionalmente aos pesos, sem perder centavos (maior resto). */
export function allocateProportionally(total: Cents, weights: number[]): Cents[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sumW);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (remainder <= 0) break;
    floors[i] += 1;
    remainder -= 1;
  }
  return floors;
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function formatBRL(cents: Cents | null | undefined): string {
  if (cents === null || cents === undefined) return "—";
  return brl.format(cents / 100);
}

/** Formata preço por litro E4 com até 4 casas quando necessário. */
export function formatPerLiter(priceE4: PriceE4 | null | undefined): string {
  if (priceE4 === null || priceE4 === undefined) return "—";
  const hasExtra = priceE4 % 100 !== 0;
  return (
    new Intl.NumberFormat("pt-BR", {
      style: "currency",
      currency: "BRL",
      minimumFractionDigits: 2,
      maximumFractionDigits: hasExtra ? 4 : 2,
    }).format(priceE4 / 10000) + "/L"
  );
}

/**
 * Converte texto digitado em formato brasileiro ("1.234,56", "10", "10,5")
 * para um inteiro na escala indicada (2 = centavos, 4 = E4).
 * Retorna null para entrada inválida.
 */
export function parseDecimalBR(input: string | number | null | undefined, scale: 2 | 4): number | null {
  if (input === null || input === undefined) return null;
  let s = String(input).trim().replace(/^R\$\s*/i, "").replace(/\s/g, "");
  if (s === "") return null;
  if (typeof input === "number") s = input.toFixed(scale);
  else if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const negative = s.startsWith("-");
  if (negative) s = s.slice(1);
  const [intPart, fracPartRaw = ""] = s.split(".");
  const fracPadded = (fracPartRaw + "0".repeat(scale + 1)).slice(0, scale + 1);
  let value = BigInt(intPart) * 10n ** BigInt(scale) + BigInt(fracPadded.slice(0, scale));
  if (Number(fracPadded[scale]) >= 5) value += 1n;
  const n = Number(negative ? -value : value);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseCents(input: string | number | null | undefined): Cents | null {
  return parseDecimalBR(input, 2);
}

export function parseE4(input: string | number | null | undefined): PriceE4 | null {
  return parseDecimalBR(input, 4);
}

/** Valor em centavos para string editável "1234,56". */
export function centsToInput(cents: Cents | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const neg = cents < 0;
  const abs = Math.abs(cents);
  return `${neg ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

export function e4ToInput(e4: PriceE4 | null | undefined): string {
  if (e4 === null || e4 === undefined) return "";
  const abs = Math.abs(e4);
  const int = Math.floor(abs / 10000);
  let frac = String(abs % 10000).padStart(4, "0");
  if (frac.endsWith("00")) frac = frac.slice(0, 2);
  else if (frac.endsWith("0")) frac = frac.slice(0, 3);
  return `${e4 < 0 ? "-" : ""}${int},${frac}`;
}

export function bpsToPercentLabel(bps: Bps | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  return `${(bps / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
}
