import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { checkIdef1x } from '../src/index.ts';
import { attributeText, layoutView, segmentsOf, type DataLayout } from '../src/idef1x/layout.ts';
import type { Pt, Rect } from '../src/layout.ts';
import { measure } from './helpers.ts';

const ORDERS = readFileSync(new URL('../examples/orders.idef1x', import.meta.url), 'utf8');
const PAGE = { width: 798, height: 467 };

function layoutOf(source: string): DataLayout {
  const { model } = checkIdef1x(source);
  return layoutView(model.views[0]!, { measure, ...PAGE, level: model.meta.level });
}

const box = (layout: DataLayout, name: string) => layout.entities.find((e) => e.entity.name === name)!;
const relation = (layout: DataLayout, phrase: string) => layout.relations.find((r) => r.relation.phrase === phrase)!;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 && a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;

/** Everything that would make a diagram hard or impossible to read. */
function problemsOf(layout: DataLayout): string[] {
  const out: string[] = [];
  const lines = [
    ...layout.relations.map((r) => ({ name: r.relation.phrase, paths: [r.path] })),
    ...layout.categories.map((c) => ({ name: `categories of ${c.category.generic.name}`, paths: [c.stem, ...c.paths] })),
  ];
  const segments = lines.flatMap(({ name, paths }, i) => paths.flatMap((path) => segmentsOf(path, i).map((s) => ({ ...s, name, rect: segmentRect(s) }))));
  const texts: { name: string; rect: Rect }[] = [
    ...layout.relations.flatMap((r) => [r.label, ...r.cardinalities].map((t) => ({ name: `text "${t.lines.join(' ')}"`, rect: t.rect }))),
    ...layout.categories.flatMap((c) => (c.discriminator ? [{ name: `text "${c.discriminator.lines[0]}"`, rect: c.discriminator.rect }] : [])),
    ...layout.entities.map((e) => ({ name: `name "${e.entity.name}"`, rect: e.name.rect })),
  ];

  for (const { name, paths } of lines) {
    for (const p of paths.flat()) if (p.x < 0 || p.y < 0 || p.x > layout.width || p.y > layout.height) out.push(`${name} leaves the page`);
    for (const path of paths) {
      path.slice(1).forEach((b, i) => {
        if (Math.abs(b.x - path[i]!.x) > 0.01 && Math.abs(b.y - path[i]!.y) > 0.01) out.push(`${name} is slanted`);
      });
    }
  }
  for (const s of segments) {
    for (const e of layout.entities) if (overlaps(shrink(s.rect), e.rect)) out.push(`${s.name} runs through ${e.entity.name}`);
    for (const t of texts) if (overlaps(s.rect, t.rect)) out.push(`${s.name} runs through ${t.name}`);
  }
  segments.forEach((a, i) => {
    for (const b of segments.slice(i + 1)) {
      if (a.arrow === b.arrow || a.axis !== b.axis || Math.abs(a.c - b.c) > 2) continue;
      if (Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) > 0.5) out.push(`${a.name} and ${b.name} run on top of each other`);
    }
  });
  texts.forEach((a, i) => {
    for (const b of texts.slice(i + 1)) if (overlaps(a.rect, b.rect)) out.push(`${a.name} covers ${b.name}`);
    for (const e of layout.entities) if (overlaps(a.rect, e.rect)) out.push(`${a.name} covers ${e.entity.name}`);
  });
  layout.entities.forEach((a, i) => {
    for (const b of layout.entities.slice(i + 1)) if (overlaps(a.rect, b.rect)) out.push(`${a.entity.name} covers ${b.entity.name}`);
    for (const t of a.attributes) if (t.rect.y < a.rect.y || t.rect.y + t.rect.h > a.rect.y + a.rect.h) out.push(`${a.entity.name} is too small`);
  });
  return out;
}

/** A segment as a thin rectangle. */
function segmentRect(s: { axis: 'h' | 'v'; c: number; lo: number; hi: number }): Rect {
  return s.axis === 'h' ? { x: s.lo, y: s.c - 0.4, w: s.hi - s.lo, h: 0.8 } : { x: s.c - 0.4, y: s.lo, w: 0.8, h: s.hi - s.lo };
}

/** Without the very ends, which touch the boxes they belong to. */
function shrink(r: Rect): Rect {
  return r.w > r.h ? { ...r, x: r.x + 0.5, w: r.w - 1 } : { ...r, y: r.y + 0.5, h: r.h - 1 };
}

/** A made-up model: relations in every direction, loops, categories and attributes of any length. */
function randomModel(seed: number): string {
  let s = seed * 7919;
  const next = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const pick = (n: number) => Math.floor(next() * n);
  const n = 3 + pick(14);
  const lines = [`level ER`];
  for (let i = 0; i < n; i++) {
    const attributes = Array.from({ length: pick(6) }, (_, k) => `"${'attribute-'.repeat(1 + pick(3))}${i}-${k}"`);
    lines.push(`entity "${pick(3) === 0 ? 'Quite Long Entity Name ' : 'E'}${i}"${attributes.length ? ` { attribute ${attributes.join(', ')} }` : ''}`);
  }
  const names = lines.slice(1).map((l) => /"([^"]+)"/.exec(l)![1]!);
  const free = names.slice(1);
  for (let c = pick(3); c > 0 && free.length > 3; c--) {
    const members = Array.from({ length: 1 + pick(3) }, () => free.splice(pick(free.length), 1)[0]!);
    lines.push(`category "${names[0]}" by "kind-${c}" into ${members.map((m) => `"${m}"`).join(', ')}${pick(2) ? ' complete' : ''}`);
  }
  const phrases = ['has', 'is made of', 'takes part in / is attended by', 'authorizes the purchase of'];
  for (let r = n + pick(n); r > 0; r--) {
    const cardinality = ['', 'P', 'Z', '2-15'][pick(4)];
    const kind = pick(5) === 0 ? `many-to-many ${cardinality && `${cardinality}/P`}` : cardinality;
    lines.push(`relation "${names[pick(n)]}" "${phrases[pick(4)]} ${r}" "${names[pick(n)]}" ${kind}`);
  }
  return lines.join('\n');
}

describe('IDEF1X layout', () => {
  it('draws the example without crossings, at nearly full size', () => {
    const layout = layoutOf(ORDERS);
    assert.deepEqual(problemsOf(layout), []);
    assert.equal(layout.crossings, 0);
    assert.ok(layout.scale > 0.9, `scale ${layout.scale}`);
  });

  it('puts parents above children and marks both ends', () => {
    const layout = layoutOf(ORDERS);
    const { path, dots, diamond, dashed } = relation(layout, 'builds');
    const [carpenter, order] = [box(layout, 'Carpenter').rect, box(layout, 'Order').rect];
    assert.equal(path[0]!.y, carpenter.y + carpenter.h);
    assert.equal(path.at(-1)!.y, order.y);
    assert.ok(carpenter.y + carpenter.h < order.y);
    assert.deepEqual(dots, [{ x: path.at(-1)!.x, y: order.y - 3 }]);
    assert.ok(diamond && dashed, 'optional relations have a diamond and a dashed line');
    const identifying = relation(layout, 'consists of');
    assert.ok(!identifying.diamond && !identifying.dashed);
    assert.deepEqual(identifying.cardinalities.map((c) => c.lines), [['P']]);
  });

  it('draws a relation of an entity with itself at its side', () => {
    const layout = layoutOf(ORDERS);
    const { rect } = box(layout, 'Carpenter');
    const { path } = relation(layout, 'supervises');
    for (const end of [path[0]!, path.at(-1)!]) assert.ok(end.x === rect.x + rect.w && end.y > rect.y && end.y < rect.y + rect.h);
  });

  it('branches categories off a circle with one line, or two if they are complete', () => {
    const [complete] = layoutOf(ORDERS).categories;
    assert.equal(complete!.bars.length, 2);
    assert.equal(complete!.paths.length, 2);
    const start = (p: Pt[]) => `${p[0]!.x},${p[0]!.y}`;
    assert.equal(new Set(complete!.paths.map(start)).size, 1, 'all branches start under the circle');
    assert.equal(layoutOf(ORDERS.replace(' complete', '')).categories[0]!.bars.length, 1);
  });

  it('turns a relation around when a loop needs it', () => {
    const layout = layoutOf(`
      entity A { key a }  entity B { key b }
      relation A employs B
      relation B heads A optional`);
    assert.ok(box(layout, 'A').rect.y < box(layout, 'B').rect.y);
    const { path, diamond } = relation(layout, 'heads');
    assert.equal(path[0]!.y, box(layout, 'B').rect.y);
    assert.ok(diamond!.y < box(layout, 'B').rect.y);
    assert.deepEqual(problemsOf(layout), []);
  });

  it('reads many-to-many phrases from the upper entity, as the standard asks', () => {
    const source = (kind: string) => `level ER
      entity A  entity B
      relation A employs B
      relation B "works for / has" A ${kind}`;
    const label = (kind: string) => layoutOf(source(kind)).relations[1]!.label.lines.join(' ');
    assert.equal(label('many-to-many'), 'has / works for');
    assert.equal(label(''), 'works for / has');
  });

  it('keeps made-up models readable', () => {
    // In the last one, two lines would swap places on top of each other without a nudge.
    for (const seed of [...Array.from({ length: 50 }, (_, i) => i + 1), 1330]) {
      const layout = layoutOf(randomModel(seed));
      assert.deepEqual([...new Set(problemsOf(layout))], [], `seed ${seed}`);
    }
  });

  it('spells out role names and marks like the standard', () => {
    const attribute = { name: 'manager-no', key: 'manager-no', base: 'employee-no', foreign: true, optional: true, alternate: [1, 3] };
    assert.equal(attributeText(attribute), 'manager-no.employee-no (O) (FK) (AK1) (AK3)');
  });
});
