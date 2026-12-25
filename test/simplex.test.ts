import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { networkSimplex, type Span1D } from '../src/simplex.ts';

const costOf = (x: readonly number[], spans: readonly Span1D[]) => spans.reduce((sum, s) => sum + s.weight * (x[s.to]! - x[s.from]!), 0);

/** Repeatable pseudo-random numbers in [0, 1). */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

describe('networkSimplex', () => {
  it('pulls a point to the side that costs more', () => {
    // 0 and 2 are 10 apart; 1 is between them and tied more strongly to 2.
    const x = networkSimplex(3, [
      { from: 0, to: 2, gap: 10, weight: 5 },
      { from: 0, to: 1, gap: 2, weight: 1 },
      { from: 1, to: 2, gap: 3, weight: 4 },
    ]);
    assert.deepEqual(x, [0, 7, 10]);
  });

  it('places points that nothing connects', () => {
    assert.deepEqual(networkSimplex(3, []), [0, 0, 0]);
    assert.deepEqual(networkSimplex(0, []), []);
  });

  it('finds the cheapest positions: no better ones on a grid', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = random(seed);
      const n = 5;
      const spans: Span1D[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = a + 1; b < n; b++) {
          if (b === a + 1 || next() < 0.5) spans.push({ from: a, to: b, gap: Math.floor(next() * 4), weight: Math.floor(next() * 5) });
        }
      }
      const x = networkSimplex(n, spans);
      for (const s of spans) assert.ok(x[s.to]! - x[s.from]! >= s.gap - 1e-6, `seed ${seed}: a span is too short`);

      // With whole gaps some optimum is on whole numbers, so trying them all finds the best cost.
      let best = Infinity;
      const limit = 13;
      const at = [0, 0, 0, 0, 0];
      const search = (v: number) => {
        if (v === n) {
          best = Math.min(best, costOf(at, spans));
          return;
        }
        const low = spans.reduce((m, s) => (s.to === v ? Math.max(m, at[s.from]! + s.gap) : m), 0);
        for (at[v] = low; at[v]! <= limit; at[v]!++) search(v + 1);
      };
      search(0);
      assert.ok(Math.abs(costOf(x, spans) - best) < 1e-6, `seed ${seed}: cost ${costOf(x, spans)}, best ${best}`);
      // Starting from somewhere else leads to the same cost.
      const start = Array.from({ length: n }, () => Math.floor(next() * 20) - 5);
      assert.ok(Math.abs(costOf(networkSimplex(n, spans, start), spans) - best) < 1e-6, `seed ${seed}: from ${start}`);
    }
  });

  it('keeps a limit, written as a negative gap', () => {
    // 1 is pulled 10 right of 0, but may be at most 4 away.
    const x = networkSimplex(3, [
      { from: 1, to: 0, gap: -4, weight: 0 },
      { from: 2, to: 0, gap: 0, weight: 1 },
      { from: 2, to: 1, gap: 10, weight: 1 },
    ]);
    assert.equal(x[1]! - x[0]!, 4);
  });

  it('refuses gaps that contradict each other', () => {
    assert.throws(() => networkSimplex(2, [{ from: 0, to: 1, gap: 3, weight: 1 }, { from: 1, to: 0, gap: -2, weight: 1 }]), /contradict/);
  });
});
