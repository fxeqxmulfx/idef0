/** What every IDEF0 diagram must satisfy, for the layout tests. */
import assert from 'node:assert/strict';
import { countCrossings, DEFAULT_STYLE, layoutModel, type ArrowLabel, type DiagramLayout, type Pt, type Rect } from '../src/layout.ts';
import { analyze, type Activity, type BoxEnd, type End, type Model } from '../src/model.ts';
import { parse } from '../src/parser.ts';
import { measure } from './helpers.ts';

type Side = 'left' | 'right' | 'top' | 'bottom';

const EPS = 0.01;
/** Diagram area of an A4 page with the IDEF0 form. */
const A4_AREA = { width: 798, height: 467 };
const SIDE_OF_ROLE = { input: 'left', control: 'top', output: 'right', mechanism: 'bottom' } as const;
const LETTER = { input: 'I', control: 'C', output: 'O', mechanism: 'M' } as const;
/** Direction of travel into a box (or into the diagram) through each side. */
const INWARD: Record<Side, [number, number]> = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] };

/** Checks and lays out a model given as source. */
export function layout(source: string, area = A4_AREA): { model: Model; layouts: DiagramLayout[] } {
  const { model } = analyze(parse(source));
  return { model, layouts: layoutModel(model, { measure, area: () => area }) };
}

const sgn = (v: number) => (v > EPS ? 1 : v < -EPS ? -1 : 0);
const dir = (a: Pt, b: Pt) => [sgn(b.x - a.x), sgn(b.y - a.y)];
const key = (p: Pt) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`;

function sideOf(p: Pt, r: Rect): Side | undefined {
  const inX = p.x > r.x + EPS && p.x < r.x + r.w - EPS;
  const inY = p.y > r.y + EPS && p.y < r.y + r.h - EPS;
  if (inY && Math.abs(p.x - r.x) < EPS) return 'left';
  if (inY && Math.abs(p.x - (r.x + r.w)) < EPS) return 'right';
  if (inX && Math.abs(p.y - r.y) < EPS) return 'top';
  if (inX && Math.abs(p.y - (r.y + r.h)) < EPS) return 'bottom';
  return undefined;
}

function frameSide(p: Pt, l: DiagramLayout): Side | undefined {
  if (Math.abs(p.x) < EPS) return 'left';
  if (Math.abs(p.x - l.width) < EPS) return 'right';
  if (Math.abs(p.y) < EPS) return 'top';
  if (Math.abs(p.y - l.height) < EPS) return 'bottom';
  return undefined;
}

function throughBox(a: Pt, b: Pt, r: Rect): boolean {
  const [x0, x1, y0, y1] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
  return x0 < r.x + r.w - 0.5 && x1 > r.x + 0.5 && y0 < r.y + r.h - 0.5 && y1 > r.y + 0.5;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Checks what every IDEF0 diagram must satisfy: orthogonal arrows inside the frame that never cross
 * a box, outputs leaving right sides, inputs/controls/mechanisms entering left/top/bottom sides,
 * feedback going "up and over" or "down and under", one port per ICOM, codes I1..In per side, and boundary codes matching the parent diagram.
 */
function checkDiagram(l: DiagramLayout, parentCodes?: Map<unknown, string>, opts = { labels: true }): void {
  const node = l.spec.node;
  const rects = l.boxes.map((b) => b.rect);
  const ports = new Map<string, Set<string>>();
  const note = (box: number, side: Side, p: Pt) => {
    const k = `${box}:${side}`;
    ports.set(k, (ports.get(k) ?? new Set()).add(key(p)));
  };

  for (const arrow of l.arrows) {
    const name = `${node} "${arrow.label}"`;
    assert.ok(arrow.paths.length > 0, `${name} has no path`);
    for (const path of arrow.paths) {
      assert.ok(path.length >= 2, `${name} has a path with one point`);
      for (const p of path) {
        assert.ok(p.x > -EPS && p.x < l.width + EPS && p.y > -EPS && p.y < l.height + EPS, `${name} leaves the frame`);
      }
      for (let k = 1; k < path.length; k++) {
        const [a, b] = [path[k - 1]!, path[k]!];
        assert.ok((Math.abs(a.x - b.x) < EPS) !== (Math.abs(a.y - b.y) < EPS), `${name} has a diagonal or empty leg`);
        rects.forEach((r, i) => assert.ok(!throughBox(a, b, r), `${name} runs through box ${i + 1}`));
      }

      const [p0, p1] = [path[0]!, path[1]!];
      const from = rects.findIndex((r) => sideOf(p0, r));
      if (from >= 0) {
        assert.equal(sideOf(p0, rects[from]!), 'right', `${name} leaves box ${from + 1} elsewhere than its output side`);
        assert.deepEqual(dir(p0, p1), [1, 0], `${name} leaves box ${from + 1} sideways`);
        note(from, 'right', p0);
      } else {
        const side = frameSide(p0, l);
        assert.ok(side && side !== 'right', `${name} starts in mid-air at ${key(p0)}`);
        assert.deepEqual(dir(p0, p1), INWARD[side], `${name} enters the diagram sideways`);
      }

      const [q1, q0] = [path[path.length - 2]!, path[path.length - 1]!];
      const to = rects.findIndex((r) => sideOf(q0, r));
      if (to >= 0) {
        const side = sideOf(q0, rects[to]!)!;
        assert.notEqual(side, 'right', `${name} enters box ${to + 1} on its output side`);
        assert.deepEqual(dir(q1, q0), INWARD[side], `${name} enters box ${to + 1} sideways`);
        note(to, side, q0);
      } else {
        assert.equal(frameSide(q0, l), 'right', `${name} ends in mid-air at ${key(q0)}`);
        assert.deepEqual(dir(q1, q0), [1, 0], `${name} leaves the diagram sideways`);
      }

      if (from > to && to >= 0) {
        const ys = path.map((p) => p.y);
        if (sideOf(q0, rects[to]!) === 'top') assert.ok(Math.min(...ys) < rects[to]!.y, `${name} does not go up and over`);
        else assert.ok(Math.max(...ys) > rects[from]!.y + rects[from]!.h, `${name} does not go down and under`);
      }
    }
    const targets = new Set(arrow.paths.map((p) => key(p[p.length - 1]!)));
    assert.equal(arrow.heads.length, targets.size, `${name} needs one arrowhead per target`);
    for (const { at } of arrow.tunnels) {
      for (const head of arrow.heads) assert.ok(Math.hypot(at.x - head.at.x, at.y - head.at.y) > 12.5, `${name} has a tunnel mark on its arrowhead`);
    }

    if (opts.labels) {
      assert.ok(l.arrows.some((a) => a.family === arrow.family && a.labels.length > 0), `${name} has no label`);
      for (const { text } of arrow.labels) {
        const t = text.rect;
        assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.w <= l.width && t.y + t.h <= l.height, `${name} label is outside the frame`);
        rects.forEach((r, i) => assert.ok(!overlaps(t, r), `${name} label covers box ${i + 1}`));
      }
    }
  }

  l.boxes.forEach((box, b) => {
    for (const role of ['input', 'control', 'output', 'mechanism'] as const) {
      const icoms = box.activity.icoms.filter((i) => i.role === role);
      const where = `${node} box ${box.activity.node} ${role}s`;
      assert.equal(ports.get(`${b}:${SIDE_OF_ROLE[role]}`)?.size ?? 0, icoms.length, where);
      const codes = icoms.map((i) => l.icomCodes.get(i)).sort();
      assert.deepEqual(codes, icoms.map((_, k) => `${LETTER[role]}${k + 1}`).sort(), `${where}: codes`);
    }
  });

  if (opts.labels) checkBranchLabels(l);
  checkCalls(l);
  checkNoteMarks(l, opts);

  if (parentCodes) {
    const coded = new Set<End>();
    for (const [i, spec] of l.spec.arrows.entries()) {
      const expected: (string | undefined)[] = [];
      for (const e of [...spec.sources, ...spec.targets]) {
        // Arrows that share a boundary source have one code.
        if (e.kind !== 'frame' || !e.parentIcom || coded.has(e)) continue;
        coded.add(e);
        expected.push(parentCodes.get(e.parentIcom));
      }
      assert.deepEqual(l.arrows[i]!.codes.map((c) => c.lines[0]).sort(), expected.sort(), `${node} "${spec.label}" codes`);
    }
  }
}

const onLeg = (p: Pt, a: Pt, b: Pt, eps = 0.05) =>
  p.x > Math.min(a.x, b.x) - eps && p.x < Math.max(a.x, b.x) + eps && p.y > Math.min(a.y, b.y) - eps && p.y < Math.max(a.y, b.y) + eps;
const onPath = (p: Pt, path: readonly Pt[]) => path.some((b, k) => k > 0 && onLeg(p, path[k - 1]!, b));

/** The points of an arrow that a label may belong to: where its squiggle starts, or the line right next to it. */
function attachedTo({ text, squiggle }: ArrowLabel, paths: readonly Pt[][]): Pt[] {
  if (squiggle) return [squiggle[0]];
  const { x, y, w, h } = text.rect;
  const gap = DEFAULT_STYLE.labelGap;
  const sides: [Pt, Pt][] = [
    [{ x, y: y + h + gap }, { x: x + w, y: y + h + gap }],
    [{ x, y: y - gap }, { x: x + w, y: y - gap }],
    [{ x: x - gap, y }, { x: x - gap, y: y + h }],
    [{ x: x + w + gap, y }, { x: x + w + gap, y: y + h }],
  ];
  return sides.flatMap(([a, b]) => Array.from({ length: 41 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 40, y: a.y + ((b.y - a.y) * i) / 40 }))).filter((p) => paths.some((path) => onPath(p, path)));
}

/** Where a bundle forks or joins: every end finds its label on its own path, and no label is on a line that carries something else. */
function checkBranchLabels(l: DiagramLayout): void {
  for (const family of new Set(l.arrows.map((a) => a.family))) {
    const arrows = l.arrows.filter((a) => a.family === family);
    const routes = arrows.flatMap((a) => {
      const { sources, targets } = l.spec.arrows[a.id]!;
      const pairs = sources.flatMap((s) => targets.filter((t) => s.kind === 'box' || t.kind === 'box').map((t) => [s, t] as const));
      assert.equal(pairs.length, a.paths.length, `${l.spec.node} "${a.label}": one path for each pair`);
      return pairs.map(([src, dst], i) => ({ src, dst, path: a.paths[i]! }));
    });
    // An end is one place, whichever arrows meet there.
    const places = new Map<End, string>();
    for (const r of routes) {
      for (const [end, p] of [[r.src, r.path[0]!], [r.dst, r.path.at(-1)!]] as const) {
        assert.equal(places.get(end) ?? key(p), key(p), `${l.spec.node}: "${end.label}" has two ends for one`);
        places.set(end, key(p));
      }
    }
    const texts = new Set(routes.flatMap((r) => [r.src.label, r.dst.label]));
    if (texts.size === 1) continue;

    const labels = arrows.flatMap((a) => a.labels).map((label) => {
      const text = [...texts].find((t) => t.replace(/\s+/g, ' ') === label.text.lines.join(' '));
      assert.ok(text, `${l.spec.node}: "${label.text.lines.join(' ')}" is the label of an end`);
      return { text, points: attachedTo(label, routes.map((r) => r.path)) };
    });
    for (const { text, points } of labels) {
      const fits = points.some((p) => {
        const here = routes.filter((r) => onPath(p, r.path));
        if (!here.every((r) => r.src.label === text || r.dst.label === text)) return false;
        // Past the fork of a bundle, or before the join, the line carries a part of it.
        const parts = new Set(here.map((r) => (r.src.rank <= r.dst.rank ? r.src.label : r.dst.label)));
        if (parts.size > 1 || parts.has(text)) return true;
        const wholes = new Set(here.map((r) => (r.src.rank > r.dst.rank ? r.src : r.dst)));
        return routes.every((r) => here.includes(r) || !(wholes.has(r.src) || wholes.has(r.dst)));
      });
      assert.ok(fits, `${l.spec.node}: the label "${text}" is on a line that carries something else`);
    }
    for (const end of new Set(routes.flatMap((r) => [r.src, r.dst]))) {
      const own = routes.filter((r) => r.src === end || r.dst === end);
      assert.ok(labels.some((x) => x.text === end.label && x.points.some((p) => own.some((r) => onPath(p, r.path)))), `${l.spec.node}: no label "${end.label}" on the way to or from ${end.kind === 'box' ? `box ${end.box + 1}` : 'the frame'}`);
    }
  }
}

/** A box with a call has one short arrow down from its bottom, labelled, that nothing crosses. */
function checkCalls(l: DiagramLayout): void {
  const calling = l.spec.boxes.flatMap((b, i) => (b.call ? [i] : []));
  assert.deepEqual(l.calls.map((c) => c.box), calling, `${l.spec.node}: call arrows`);
  for (const { box, path, label, head } of l.calls) {
    const name = `${l.spec.node} call of box ${box + 1}`;
    const [a, b] = [path[0]!, path[1]!];
    assert.equal(sideOf(a, l.boxes[box]!.rect), 'bottom', name);
    assert.ok(path.length === 2 && a.x === b.x && b.y > a.y && head.at === b && head.dy === 1, `${name} points down`);
    assert.ok(b.y < l.height, `${name} stays inside`);
    const own = { arrow: -1, axis: 'v' as const, c: a.x, lo: a.y, hi: b.y };
    const others = l.arrows.flatMap((x) => x.paths.flatMap((p) => p.slice(1).map((q, i) => (p[i]!.y === q.y ? { arrow: 0, axis: 'h' as const, c: q.y, lo: Math.min(p[i]!.x, q.x), hi: Math.max(p[i]!.x, q.x) } : { arrow: 0, axis: 'v' as const, c: q.x, lo: Math.min(p[i]!.y, q.y), hi: Math.max(p[i]!.y, q.y) }))));
    assert.equal(countCrossings([own, ...others.filter((o) => o.axis === 'h')]), 0, `${name} is crossed`);
    assert.equal(label?.text.lines.join(' '), l.spec.boxes[box]!.call!.references.join(', '), `${name} label`);
  }
}

/** Every note has its number at each place it is about, clear of boxes and tied to that place. */
function checkNoteMarks(l: DiagramLayout, opts: { labels: boolean }): void {
  const { notes } = l.spec;
  assert.deepEqual(notes.map((n) => n.number), notes.map((_, i) => i + 1), `${l.spec.node}: note numbers`);
  const places = notes.flatMap((note) => note.places.map((place) => ({ note, place })));
  if (!opts.labels) return;
  assert.equal(l.noteMarks.length, places.length, `${l.spec.node}: a mark for each place`);
  places.forEach(({ note, place }, i) => {
    const mark = l.noteMarks[i]!;
    const name = `${l.spec.node} mark of note ${note.number}`;
    assert.equal(mark.note, note);
    const { rect: r, squiggle } = mark;
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= l.width && r.y + r.h <= l.height, `${name} is outside the frame`);
    l.boxes.forEach((b, k) => assert.ok(!overlaps(r, b.rect), `${name} covers box ${k + 1}`));
    l.noteMarks.slice(0, i).forEach((o) => assert.ok(!overlaps(r, o.rect), `${name} covers another mark`));
    if (place.on === 'box') assert.ok(sideOf(squiggle[0], l.boxes[place.box]!.rect), `${name} is not tied to its box`);
    else if (place.on === 'call') assert.ok(onPath(squiggle[0], l.calls.find((c) => c.box === place.box)!.path), `${name} is not tied to the call`);
    else {
      const touches = (e: End) => e.kind === 'box' && (e as BoxEnd).icom === place.on;
      const paths = l.spec.arrows.flatMap((a, k) => ([...a.sources, ...a.targets].some(touches) ? l.arrows[k]!.paths : []));
      assert.ok(paths.some((p) => onPath(squiggle[0], p)), `${name} is not tied to its arrow`);
    }
  });
}

/** Checks every diagram, each decomposition against the codes of the diagram above it. */
export function checkAll(layouts: DiagramLayout[], opts?: { labels: boolean }): void {
  const codesOf = new Map<Activity, Map<unknown, string>>();
  for (const l of layouts) {
    checkDiagram(l, l.spec.kind === 'decomposition' ? codesOf.get(l.spec.activity) : undefined, opts);
    for (const box of l.spec.boxes) codesOf.set(box, l.icomCodes);
  }
}
