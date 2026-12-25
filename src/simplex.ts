/** `x[to] - x[from]` must be at least `gap`, and costs `weight` per unit. */
export interface Span1D {
  from: number;
  to: number;
  gap: number;
  weight: number;
}

const EPS = 1e-6;

/** The spans as columns, which the inner loops read much faster than objects. */
interface Columns {
  count: number;
  from: Int32Array;
  to: Int32Array;
  gap: Float64Array;
}

/**
 * Network simplex (Gansner et al., "A Technique for Drawing Directed Graphs"): positions for `n`
 * points on a line that keep every span at least its gap and have the smallest total cost.
 * A negative gap sets a limit: `b` is at most 5 right of `a` when the span from `b` to `a` has the
 * gap -5. Throws if the gaps contradict each other.
 *
 * To make `b` want to be `d` right of `a`, add a point `m` with a span of gap 0 to `a` and one of
 * gap `d` to `b`. The two then cost their weight times the distance of `b` from `a + d`.
 *
 * `start` can be the solution of a similar problem with the same points. It saves most of the work.
 */
export function networkSimplex(n: number, spans: readonly Span1D[], start?: readonly number[]): number[] {
  if (n === 0) return [];
  // A root before every point connects the graph.
  const root = n;
  const total = n + 1;
  const count = spans.length + n;
  const from = new Int32Array(count).fill(root);
  const to = new Int32Array(count);
  const gap = new Float64Array(count);
  /** Cost of everything that starts at a point minus the cost of everything that ends there. */
  const net = new Float64Array(total);
  spans.forEach((s, i) => {
    from[i] = s.from;
    to[i] = s.to;
    gap[i] = s.gap;
    net[s.from]! += s.weight;
    net[s.to]! -= s.weight;
  });
  for (let v = 0; v < n; v++) to[spans.length + v] = v;
  const edges: Columns = { count, from, to, gap };

  const x = new Float64Array(total);
  if (start) {
    // The root stays left of all points, wherever they were.
    x.set(start.slice(0, n));
    x[root] = Math.min(...start.slice(0, n));
  }
  separate(edges, x);
  pullRight(spans, x);
  /** The tree's edges at every point, by their numbers. */
  const near: number[][] = Array.from({ length: total }, () => []);
  for (const i of tightTree(edges, x)) {
    near[from[i]!]!.push(i);
    near[to[i]!]!.push(i);
  }

  // The tree from its root: the points, each after the one above it, and the edge that leads up.
  const order = new Int32Array(total);
  const up = new Int32Array(total);
  const sum = new Float64Array(total);
  const below = new Uint8Array(total);
  const walk = () => {
    up[root] = -1;
    order[0] = root;
    for (let done = 0, size = 1; done < size; done++) {
      const v = order[done]!;
      for (const i of near[v]!) {
        if (i === up[v]) continue;
        const w = from[i] === v ? to[i]! : from[i]!;
        up[w] = i;
        order[size++] = w;
      }
    }
  };

  // Every tree edge splits the tree in two. If pulling the halves apart lowers the cost, do it
  // until another edge gets tight, and let that edge replace the first one.
  for (let round = 0; round < 40 * total; round++) {
    walk();
    sum.set(net);
    let leaving = -1;
    let worst = -EPS;
    for (let i = total - 1; i > 0; i--) {
      const v = order[i]!;
      const e = up[v]!;
      const starts = from[e] === v;
      sum[starts ? to[e]! : from[e]!]! += sum[v]!;
      const cut = starts ? sum[v]! : -sum[v]!;
      if (cut < worst) {
        worst = cut;
        leaving = v;
      }
    }
    if (leaving < 0) break;

    below.fill(0);
    below[leaving] = 1;
    for (let i = 1; i < total; i++) {
      const v = order[i]!;
      if (v === leaving) continue;
      const e = up[v]!;
      below[v] = below[from[e] === v ? to[e]! : from[e]!]!;
    }
    const out = up[leaving]!;
    // The half that `out` starts from; the entering edge has to lead into it.
    const startHalf = below[from[out]!]!;
    let entering = -1;
    let shift = Infinity;
    for (let i = 0; i < count; i++) {
      const a = from[i]!;
      const b = to[i]!;
      if (below[a] === startHalf || below[b] !== startHalf) continue;
      const slack = x[b]! - x[a]! - gap[i]!;
      if (slack < shift) {
        shift = slack;
        entering = i;
      }
    }
    if (entering < 0) break;
    const step = startHalf ? -shift : shift;
    if (step !== 0) for (let v = 0; v < total; v++) if (below[v]) x[v]! += step;
    for (const v of [from[out]!, to[out]!]) near[v]!.splice(near[v]!.indexOf(out), 1);
    for (const v of [from[entering]!, to[entering]!]) near[v]!.push(entering);
  }

  const points = Array.from(x.subarray(0, n));
  const least = points.reduce((a, b) => Math.min(a, b));
  return points.map((v) => v - least);
}

/** Moves points right until every gap is kept. */
function separate({ count, from, to, gap }: Columns, x: Float64Array): void {
  for (let round = 0; round <= x.length; round++) {
    let moved = false;
    for (let i = 0; i < count; i++) {
      const least = x[from[i]!]! + gap[i]!;
      if (x[to[i]!]! < least - EPS / 10) {
        x[to[i]!] = least;
        moved = true;
      }
    }
    if (!moved) return;
  }
  throw new Error('internal error: the gaps contradict each other');
}

/** Moves the points that no span leads to as far right as the others allow: a start near the best. */
function pullRight(spans: readonly Span1D[], x: Float64Array): void {
  const ends = new Set(spans.map((s) => s.to));
  const room = new Map<number, number>();
  for (const s of spans) if (!ends.has(s.from)) room.set(s.from, Math.min(room.get(s.from) ?? Infinity, x[s.to]! - s.gap));
  for (const [v, at] of room) x[v] = Math.max(x[v]!, at);
}

/** Moves the points until edges without slack connect them all; returns the edges of such a tree. */
function tightTree({ count, from, to, gap }: Columns, x: Float64Array): number[] {
  const total = x.length;
  const tree: number[] = [];
  const inside = new Uint8Array(total);
  inside[total - 1] = 1;
  for (let size = 1; size < total; ) {
    let nearest = -1;
    let least = Infinity;
    let grown = false;
    for (let i = 0; i < count; i++) {
      const a = from[i]!;
      const b = to[i]!;
      if (inside[a] === inside[b]) continue;
      const slack = x[b]! - x[a]! - gap[i]!;
      if (slack < EPS) {
        inside[a] = inside[b] = 1;
        tree.push(i);
        size++;
        grown = true;
      } else if (slack < least) {
        least = slack;
        nearest = i;
      }
    }
    if (grown) continue;
    const step = inside[from[nearest]!] ? least : -least;
    for (let v = 0; v < total; v++) if (inside[v]) x[v]! += step;
  }
  return tree;
}
