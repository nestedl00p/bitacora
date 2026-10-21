// What a model call costs, priced when it's made and stored with the usage row, so a later
// price change never rewrites history. USD per million tokens, Claude API, October 2026.
// Check https://docs.claude.com/en/docs/about-claude/pricing before budgeting.

interface Price {
  input: number;
  output: number;
  /** Haiku costs more per token once a prompt passes 100K tokens. */
  long?: { above: number; input: number; output: number };
}

export const PRICES: Record<string, Price> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, long: { above: 100_000, input: 0.5, output: 2.5 } },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

/** Cache writes (5-minute TTL) cost 1.25× input; cache reads 0.1×. The Batch API halves everything. */
const CACHE_WRITE = 1.25;
const CACHE_READ = 0.1;
const BATCH = 0.5;

export interface CallUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export interface PricedCall {
  inputTokens: number;
  outputTokens: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
  /** What the plan's monthly cap counts: everything processed, cache reads at a tenth. */
  countedTokens: number;
  costMicrousd: number;
}

/**
 * Prices one call. An unknown model is priced as Opus, the dearest, so a typo never makes
 * usage look cheap. $/MTok is the same number as micro-dollars per token.
 */
export function priceCall(model: string, usage: CallUsage, opts: { batch?: boolean } = {}): PricedCall {
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  const write = usage.cache_creation_input_tokens ?? 0;
  const read = usage.cache_read_input_tokens ?? 0;
  const base = PRICES[model] ?? PRICES["claude-opus-5-5"]!;
  const prompt = input + write + read;
  const p = base.long && prompt > base.long.above ? base.long : base;
  const micro = (input + write * CACHE_WRITE + read * CACHE_READ) * p.input + output * p.output;
  return {
    inputTokens: input,
    outputTokens: output,
    cacheWriteTokens: write,
    cacheReadTokens: read,
    countedTokens: input + write + output + Math.ceil(read * CACHE_READ),
    costMicrousd: Math.ceil(micro * (opts.batch ? BATCH : 1)),
  };
}

/** "$0.0042", "$1.37": four decimals under a cent, two above. */
export function formatUsd(microusd: number): string {
  const usd = microusd / 1e6;
  return `$${usd < 0.01 && usd > 0 ? usd.toFixed(4) : usd.toFixed(2)}`;
}
