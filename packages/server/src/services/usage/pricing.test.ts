import { describe, expect, it } from 'vitest';
import { createPricer, normalizeModelId, type TokenCounts } from './pricing.js';

const tokens = (over: Partial<TokenCounts> = {}): TokenCounts =>
  ({ input: 0, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, ...over });

const builtin = createPricer();

describe('normalizeModelId', () => {
  it('drops a trailing date stamp', () => {
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
  });

  it('strips bedrock and vertex prefixes', () => {
    expect(normalizeModelId('us.anthropic.claude-opus-5-v1:0')).toBe('claude-opus-5');
  });

  it('keeps a known id untouched', () => {
    expect(normalizeModelId('claude-opus-5')).toBe('claude-opus-5');
    expect(normalizeModelId('gpt-5.6-codex')).toBe('gpt-5.6-codex');
  });

  it('lowercases and trims', () => {
    expect(normalizeModelId('  Claude-Opus-5  ')).toBe('claude-opus-5');
  });
});

describe('cost, at the built-in rates', () => {
  it('prices a million input tokens at the table rate', () => {
    const { cost, known } = builtin.cost('claude-opus-5', tokens({ input: 1_000_000 }));
    expect(known).toBe(true);
    expect(cost).toBeCloseTo(5, 6);
  });

  it('prices output higher than input', () => {
    const input = builtin.cost('claude-opus-5', tokens({ input: 1_000_000 })).cost;
    const output = builtin.cost('claude-opus-5', tokens({ output: 1_000_000 })).cost;
    expect(output).toBeGreaterThan(input);
  });

  it('prices cache reads at a tenth of input', () => {
    const read = builtin.cost('claude-opus-5', tokens({ cacheRead: 1_000_000 })).cost;
    const input = builtin.cost('claude-opus-5', tokens({ input: 1_000_000 })).cost;
    expect(read).toBeCloseTo(input / 10, 6);
  });

  it('prices a one-hour cache write at twice input, above the 5m rate', () => {
    const oneHour = builtin.cost('claude-opus-5', tokens({ cacheWrite1h: 1_000_000 })).cost;
    const fiveMinute = builtin.cost('claude-opus-5', tokens({ cacheWrite: 1_000_000 })).cost;
    const input = builtin.cost('claude-opus-5', tokens({ input: 1_000_000 })).cost;
    expect(oneHour).toBeCloseTo(input * 2, 6);
    expect(oneHour).toBeGreaterThan(fiveMinute);
  });

  it('prices cache writes above input', () => {
    const write = builtin.cost('claude-opus-5', tokens({ cacheWrite: 1_000_000 })).cost;
    const input = builtin.cost('claude-opus-5', tokens({ input: 1_000_000 })).cost;
    expect(write).toBeGreaterThan(input);
  });

  it('sums every token class', () => {
    const t = tokens({ input: 1_000, cacheWrite: 2_000, cacheRead: 500_000, output: 10_000 });
    const parts =
      builtin.cost('claude-sonnet-5', tokens({ input: 1_000 })).cost
      + builtin.cost('claude-sonnet-5', tokens({ cacheWrite: 2_000 })).cost
      + builtin.cost('claude-sonnet-5', tokens({ cacheRead: 500_000 })).cost
      + builtin.cost('claude-sonnet-5', tokens({ output: 10_000 })).cost;
    expect(builtin.cost('claude-sonnet-5', t).cost).toBeCloseTo(parts, 10);
  });

  it('falls back to the family rate for an unlisted variant', () => {
    expect(builtin.cost('gpt-5.6-nova', tokens({ input: 100_000 })))
      .toEqual(builtin.cost('gpt-5.6', tokens({ input: 100_000 })));
    expect(builtin.cost('claude-opus-5-preview', tokens({ output: 1_000_000 })))
      .toEqual(builtin.cost('claude-opus-5', tokens({ output: 1_000_000 })));
  });

  it('never guesses a price for an unknown model', () => {
    expect(builtin.cost('llama-4-maverick', tokens({ input: 1_000_000 }))).toEqual({ cost: 0, known: false });
  });

  it('prices codex models at their published rates', () => {
    // Kept under the 272K long-context threshold, then scaled to a million.
    const perMillion = (model: string, over: Partial<TokenCounts>) => {
      const scale = 100_000;
      const scaled = Object.fromEntries(
        Object.entries(over).map(([key, value]) => [key, (value as number) * (scale / 1_000_000)]),
      );
      return builtin.cost(model, tokens(scaled)).cost * (1_000_000 / scale);
    };
    expect(perMillion('gpt-5.6-sol', { input: 1_000_000 })).toBeCloseTo(4, 6);
    expect(perMillion('gpt-5.6-sol', { output: 1_000_000 })).toBeCloseTo(20, 6);
    expect(perMillion('gpt-5.6-terra', { input: 1_000_000 })).toBeCloseTo(2, 6);
    expect(perMillion('gpt-5.6-luna', { input: 1_000_000 })).toBeCloseTo(0.2, 6);
  });

  it('treats a bare gpt-5.6 as the sol variant Codex defaults to', () => {
    expect(normalizeModelId('gpt-5.6')).toBe('gpt-5.6-sol');
    expect(builtin.cost('gpt-5.6', tokens({ input: 1_000 })))
      .toEqual(builtin.cost('gpt-5.6-sol', tokens({ input: 1_000 })));
  });

  it('bills a long prompt at the long-context band', () => {
    const pricer = createPricer();
    const long = tokens({ input: 300_000, output: 1_000 });

    expect(pricer.band('gpt-5.6-sol', long)).toBe('long');
    // Input doubles and output is 1.5x once the prompt passes 272K tokens.
    expect(pricer.cost('gpt-5.6-sol', long, 'long').cost)
      .toBeCloseTo(300_000 * (4 / 1e6) * 2 + 1_000 * (20 / 1e6) * 1.5, 6);
  });

  it('counts cache tokens towards the long-context threshold', () => {
    const pricer = createPricer();

    expect(pricer.band('gpt-5.6-sol', tokens({ input: 10_000, cacheRead: 100_000 }))).toBe('std');
    expect(pricer.band('gpt-5.6-sol', tokens({ input: 10_000, cacheRead: 300_000 }))).toBe('long');
  });

  it('leaves models with one price band in the standard band', () => {
    const pricer = createPricer();

    expect(pricer.band('claude-opus-5', tokens({ cacheRead: 900_000 }))).toBe('std');
    expect(pricer.cost('claude-opus-5', tokens({ input: 1_000 }), 'long').cost)
      .toBe(pricer.cost('claude-opus-5', tokens({ input: 1_000 })).cost);
  });

  it('prices from an overriding table when one is supplied', () => {
    const pricer = createPricer({
      'claude-opus-5': {
        input: 7, output: 30, cacheRead: 0.7, cacheWrite: 8.75, cacheWrite1h: 14,
      },
    });

    expect(pricer.cost('claude-opus-5', tokens({ input: 1_000_000 })).cost).toBeCloseTo(7, 6);
    expect(pricer.known('gpt-5.6-sol')).toBe(false);
  });

  it('keeps a single price band for current claude models', () => {
    const huge = tokens({ input: 500_000 });
    expect(builtin.cost('claude-opus-5', huge).cost).toBeCloseTo(500_000 * 5 / 1e6, 6);
  });
});

describe('fullRate, at the built-in rates', () => {
  it('charges cache reads and writes as plain input', () => {
    const t = tokens({ input: 100, cacheWrite: 1_000, cacheRead: 1_000_000 });
    const plain = builtin.cost('claude-opus-5', tokens({ input: 1_001_100 })).cost;
    expect(builtin.fullRate('claude-opus-5', t)).toBeCloseTo(plain, 6);
  });

  it('is zero for an unknown model', () => {
    expect(builtin.fullRate('llama-4-maverick', tokens({ cacheRead: 1_000_000 }))).toBe(0);
  });
});
