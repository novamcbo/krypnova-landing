export const ANALYZE_INPUT_MAX_LENGTH = 32;

const ANALYZE_COMMAND = /^(?:analyze|analyse|analiza|analizar|analise|analisar|analyser)(?:[ \t]+|$)/i;
const SYMBOL_PATTERN = /^[A-Z0-9]+(?:[._:][A-Z0-9]+)*(?:[/\-][A-Z0-9]+(?:[._:][A-Z0-9]+)*)?$/;

/** Accept a single ticker or pair, optionally preceded by an analysis command. */
export function parseAnalyzeSymbol(value: unknown): string | null {
  if (typeof value !== "string" || value.length > ANALYZE_INPUT_MAX_LENGTH) return null;
  if (/[\r\n\u0000-\u001f\u007f]/.test(value)) return null;

  const symbol = value.trim().replace(ANALYZE_COMMAND, "").toUpperCase();
  if (symbol.length < 2 || symbol.length > 15 || !SYMBOL_PATTERN.test(symbol)) return null;
  return symbol;
}
