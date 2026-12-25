/**
 * IDEF1X diagram layout, in layers from top to bottom.
 *
 * Parents go above their children. Between two layers of entities is a layer for the labels of
 * the relations, so a label always has room of its own. A relation runs down through the layers,
 * one point per layer; between layers it is a vertical line, or two joined by a horizontal piece
 * on a track of its own. The steps are: assign entities to layers, order each layer to avoid
 * crossings, find the horizontal positions with the straightest lines (network simplex), and
 * give the horizontal pieces their tracks. This is done for several limits on the width of a
 * layer, and the diagram that fills the page best is kept.
 */
import { countCrossings, type Pt, type Rect, type TextBlock } from '../layout.ts';
import { networkSimplex, type Span1D } from '../simplex.ts';
import { widestLine, wrapBalanced, wrapGreedy, type Measure } from '../text.ts';
import type { Attribute, Category, DataView, Entity, Level, Relation } from './model.ts';

export interface DataStyle {
  nameFont: number;
  attributeFont: number;
  labelFont: number;
  /** Line height as a multiple of the font size. */
  lineGap: number;
  minBoxW: number;
  /** Width at which attributes and entity names wrap. */
  maxTextW: number;
  boxPadX: number;
  boxPadY: number;
  /** Corner radius of dependent entities. */
  radius: number;
  /** Minimum distance between lines that end on the same side of an entity. */
  portGap: number;
  /** Distance between parallel lines. */
  trackGap: number;
  /** Minimum distance between entities next to each other. */
  entityGap: number;
  /** Width at which relation labels wrap. */
  maxLabelW: number;
}

export const DEFAULT_DATA_STYLE: DataStyle = {
  nameFont: 9.5,
  attributeFont: 8.5,
  labelFont: 8,
  lineGap: 1.25,
  minBoxW: 88,
  maxTextW: 190,
  boxPadX: 7,
  boxPadY: 4,
  radius: 9,
  portGap: 16,
  trackGap: 10,
  entityGap: 32,
  maxLabelW: 92,
};

export interface EntityLayout {
  entity: Entity;
  /** The box, under the name. */
  rect: Rect;
  name: TextBlock;
  attributes: TextBlock[];
  /** Height of the line between the primary key and the other attributes. An ER model has none. */
  divider?: number;
}

export interface RelationLayout {
  relation: Relation;
  /** From the parent to the child. */
  path: Pt[];
  dashed: boolean;
  /** Centres of the dots: at the child, and at both ends of a many-to-many relation. */
  dots: Pt[];
  /** Centre of the diamond at the parent of an optional relation. */
  diamond?: Pt;
  label: TextBlock;
  cardinalities: TextBlock[];
}

export interface CategoryLayout {
  category: Category;
  /** From the generic entity to the circle. */
  stem: [Pt, Pt];
  circle: Pt;
  /** One line under the circle, or two if the categories are complete. */
  bars: [Pt, Pt][];
  discriminator?: TextBlock;
  /** From the lines under the circle to each category entity. */
  paths: Pt[][];
}

export interface DataLayout {
  view: DataView;
  /** Size of the content coordinate system. Draw it scaled by `scale` into the available area. */
  width: number;
  height: number;
  scale: number;
  entities: EntityLayout[];
  relations: RelationLayout[];
  categories: CategoryLayout[];
  /** Number of places where lines cross. */
  crossings: number;
}

export interface DataLayoutOptions {
  measure: Measure;
  /** Available drawing area, in points. */
  width: number;
  height: number;
  level: Level;
  style?: Partial<DataStyle>;
}

const DOT = 3;
const DIAMOND_W = 3.6;
const DIAMOND_H = 5;
const CIRCLE = 6;
const STEM = 9;
const BAR = 12;
/** How far a line of an entity with itself goes out to the right. */
const LOOP = 16;
/** Between a line and its label. */
const LABEL_GAP = 4;
/** Lines closer than this look like one. */
const CLEARANCE = 5;
/** How many labels are tried on the other side of their line. */
const MAX_TRIES = 12;
/** Space around the diagram. */
const PADDING = 14;

export function layoutView(view: DataView, options: DataLayoutOptions): DataLayout {
  return new Layouter(view, options).run();
}

/** An attribute as the box shows it: `manager-no.employee-no (O) (FK) (AK1)`. */
export function attributeText(a: Attribute): string {
  const marks = [...(a.optional ? ['O'] : []), ...(a.foreign ? ['FK'] : []), ...a.alternate.map((n) => `AK${n}`)];
  return [a.base === undefined ? a.name : `${a.name}.${a.base}`, ...marks.map((m) => `(${m})`)].join(' ');
}

// ---------------------------------------------------------------------------------------------
// The graph

/** What leaves or enters an entity at one place on its top or bottom. */
interface Port {
  /** The edges that end here: one relation, or all categories of a cluster. */
  edges: Edge[];
  /** Room it needs on both sides of its line. */
  left: number;
  right: number;
  /** Room it needs below the box, for ports at the bottom. */
  below: number;
}

/** A relation, or one category of a cluster, drawn from the higher entity to the lower one. */
interface Edge {
  id: number;
  upper: number;
  lower: number;
  relation?: Relation;
  cluster?: Category;
  /** The parent is the lower one, because the relations around it form a loop. */
  flipped: boolean;
  label?: { lines: string[]; w: number; h: number };
}

/** A box with its text, placed relative to the top left corner of the entity's name. */
interface Box {
  entity: Entity;
  /** Of the box; the whole is `nameH` higher and `loopW` wider. */
  w: number;
  h: number;
  nameW: number;
  nameH: number;
  nameLines: string[];
  rows: { lines: string[]; y: number }[];
  divider?: number;
  /** Relations of the entity with itself, drawn at its right side, one above the other. */
  loops: { relation: Relation; lines: string[]; h: number }[];
  loopW: number;
  top: Port[];
  bottom: Port[];
}

/** Something in a layer: an entity, or the place where an edge passes through. */
interface Node {
  layer: number;
  box?: number;
  edge?: Edge;
  /** The edge's label stands here, next to its line. */
  labelled: boolean;
}

/** An assignment of entities to layers, and the order in every layer. */
interface Plan {
  nodes: Node[];
  /** Node numbers per layer, from left to right. Entities are in the even layers. */
  layers: number[][];
  /** The nodes each edge goes through, from top to bottom. */
  chains: Map<Edge, number[]>;
  /** What ends on the top and on the bottom of every entity, from left to right. */
  tops: Port[][];
  bottoms: Port[][];
  /** The edges whose label is left of the line instead of right. */
  left: Set<Edge>;
}

/** Where things stand horizontally: every node, and the upper and lower end of every edge. */
interface Positions {
  x: number[];
  portX: Map<Edge, [number, number]>;
  /** The solver's points, to start a similar problem from. */
  at: number[];
}

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
const bends = (layout: DataLayout) => sum([...layout.relations.map((r) => r.path), ...layout.categories.flatMap((c) => c.paths)].map((path) => path.length - 2));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

class Layouter {
  private readonly view: DataView;
  private readonly options: DataLayoutOptions;
  private readonly style: DataStyle;
  private readonly measure: Measure;
  private readonly boxes: Box[] = [];
  private readonly edges: Edge[] = [];

  constructor(view: DataView, options: DataLayoutOptions) {
    this.view = view;
    this.options = options;
    this.style = { ...DEFAULT_DATA_STYLE, ...options.style };
    this.measure = options.measure;
  }

  run(): DataLayout {
    this.buildGraph();
    let best: { plan: Plan; found: Positions; layout: DataLayout; score: number } | undefined;
    const candidates = this.layerings().map((layerOf) => ({ layerOf, bound: this.scaleBound(layerOf) }));
    for (const { layerOf, bound } of candidates.sort((a, b) => b.bound - a.bound)) {
      if (bound <= (best?.score ?? 0)) break;
      const plan = this.order(layerOf);
      const found = this.positions(plan, 1);
      const layout = this.place(plan, found);
      const score = layout.scale / (1 + 0.05 * layout.crossings);
      if (score > (best?.score ?? 0) + 1e-6) best = { plan, found, layout, score };
    }
    if (!best) return { view: this.view, width: this.options.width, height: this.options.height, scale: 1, entities: [], relations: [], categories: [], crossings: 0 };

    // Use room that is left over on the page: first wider gaps, then taller ones.
    const { plan } = best;
    let { found, layout } = this.improveSides(plan, best.found, best.layout);
    for (const gap of [1.25, 1.5, 1.8]) {
      const wider = this.positions(plan, gap, found);
      const next = this.place(plan, wider);
      if (next.scale < layout.scale - 1e-6 || next.crossings > layout.crossings) break;
      layout = next;
      found = wider;
    }
    for (const stretch of [22, 14, 8, 4]) {
      const next = this.place(plan, found, stretch);
      if (next.scale >= layout.scale - 1e-6) return next;
    }
    return layout;
  }

  // -- entities and edges ---------------------------------------------------------------------

  private get attributeLine(): number {
    return this.style.attributeFont * this.style.lineGap;
  }

  private get labelLine(): number {
    return this.style.labelFont * this.style.lineGap;
  }

  private buildGraph(): void {
    const { view, style: s } = this;
    const indexOf = new Map(view.entities.map((e, i) => [e, i]));
    for (const entity of view.entities) this.boxes.push(this.buildBox(entity));

    // An edge that would close a loop is turned upside down. Categories come first: they never
    // form a loop among themselves, so generic entities are always above their categories.
    const below = view.entities.map(() => new Set<number>());
    const reaches = (a: number, b: number): boolean => a === b || [...below[a]!].some((c) => reaches(c, b));
    const add = (parent: number, child: number, what: Partial<Edge>) => {
      const flipped = reaches(child, parent);
      const [upper, lower] = flipped ? [child, parent] : [parent, child];
      below[upper]!.add(lower);
      const edge: Edge = { id: this.edges.length, upper, lower, flipped, ...what };
      this.edges.push(edge);
      return edge;
    };
    for (const cluster of view.categories) {
      const generic = indexOf.get(cluster.generic)!;
      const edges = cluster.members.map((m) => add(generic, indexOf.get(m)!, { cluster }));
      const label = cluster.discriminator ? this.measure(cluster.discriminator, s.labelFont) + CIRCLE + 4 : 0;
      this.boxes[generic]!.bottom.push({ edges, left: BAR, right: Math.max(BAR, label), below: STEM + 2 * CIRCLE + (cluster.complete ? 5 : 2) });
      for (const e of edges) this.boxes[e.lower]!.top.push({ edges: [e], left: 0, right: 0, below: 0 });
    }
    for (const relation of view.relations) {
      if (relation.parent === relation.child) continue;
      const edge = add(indexOf.get(relation.parent)!, indexOf.get(relation.child)!, { relation });
      const lines = this.labelLines(relation, edge.flipped);
      edge.label = { lines, w: widestLine(this.measure, lines, s.labelFont), h: lines.length * this.labelLine };
      const port = (atParent: boolean): Port => {
        const cardinality = atParent ? relation.parentCardinality : relation.cardinality;
        const mark = atParent ? (this.isOptional(relation) ? 2 * DIAMOND_H : relation.kind === 'many-to-many' ? 2 * DOT : 0) : 2 * DOT;
        const text = cardinality ? this.measure(cardinality, s.labelFont) + DOT + 4 : 0;
        return { edges: [edge], left: DIAMOND_W, right: Math.max(DIAMOND_W, text), below: Math.max(mark, cardinality ? this.labelLine + 4 : 0) };
      };
      this.boxes[edge.upper]!.bottom.push(port(!edge.flipped));
      this.boxes[edge.lower]!.top.push(port(edge.flipped));
    }

    // Widen the boxes for what ends on them, in whatever order that will be. At the top, the
    // lines go past the entity's name.
    for (const box of this.boxes) {
      const need = (ports: readonly Port[]) => {
        const left = Math.max(...ports.map((p) => p.left));
        const gaps = ports.map((p) => Math.max(this.style.portGap, p.right + left + 6));
        return left + sum(gaps) - Math.min(...gaps) + Math.max(...ports.map((p) => p.right));
      };
      if (box.top.length > 0) box.w = Math.max(box.w, this.topStart(box) + need(box.top) + this.inset);
      if (box.bottom.length > 0) box.w = Math.max(box.w, this.inset + need(box.bottom) + this.inset);
    }
  }

  private isOptional(relation: Relation): boolean {
    return relation.kind === 'optional' && this.options.level !== 'ER';
  }

  /** How far from a box's corners lines may end. */
  private get inset(): number {
    return this.style.radius + 3;
  }

  /** Where lines can start to end on a box's top side: right of the name above it. */
  private topStart(box: Box): number {
    return Math.max(this.inset, box.nameW + 6);
  }

  private portGap(a: Port, b: Port): number {
    return Math.max(this.style.portGap, a.right + b.left + 6);
  }

  private labelLines(relation: Relation, flipped: boolean): string[] {
    let phrase = relation.phrase;
    // In a many-to-many relation the first phrase is read from the upper entity.
    const halves = phrase.split('/');
    if (flipped && relation.kind === 'many-to-many' && halves.length === 2) phrase = `${halves[1]!.trim()} / ${halves[0]!.trim()}`;
    return wrapBalanced(this.measure, phrase, this.style.labelFont, this.style.maxLabelW);
  }

  private buildBox(entity: Entity): Box {
    const { style: s, measure } = this;
    const er = this.options.level === 'ER';
    const nameLines = wrapBalanced(measure, entity.name, s.nameFont, s.maxTextW, true);
    const nameW = widestLine(measure, nameLines, s.nameFont, true);
    let w = Math.max(s.minBoxW, nameW);
    let y = s.boxPadY;
    const rows: Box['rows'] = [];
    const list = (attributes: readonly Attribute[]) => {
      for (const a of attributes) {
        const lines = wrapGreedy(measure, attributeText(a), s.attributeFont, s.maxTextW).map((line, i) => (i === 0 ? line : `   ${line}`));
        w = Math.max(w, widestLine(measure, lines, s.attributeFont) + 2 * s.boxPadX);
        rows.push({ lines, y });
        y += lines.length * this.attributeLine;
      }
      y += s.boxPadY;
    };
    list(entity.primaryKey);
    let divider: number | undefined;
    if (!er) {
      divider = y;
      y += s.boxPadY;
    }
    list(entity.attributes);
    let h = Math.max(y, 28);

    const loops = this.view.relations
      .filter((r) => r.parent === entity && r.child === entity)
      .map((relation) => {
        const lines = this.labelLines(relation, false);
        return { relation, lines, h: Math.max(lines.length * this.labelLine + 6, 34) };
      });
    const loopW = loops.length === 0 ? 0 : LOOP + LABEL_GAP + Math.max(...loops.map((l) => widestLine(measure, l.lines, s.labelFont)));
    h = Math.max(h, sum(loops.map((l) => l.h)) + 8);
    return { entity, w, h, nameW, nameH: nameLines.length * s.nameFont * s.lineGap + 2, nameLines, rows, divider, loops, loopW, top: [], bottom: [] };
  }

  // -- layers ---------------------------------------------------------------------------------

  /** Different ways to put the entities in layers, from the widest layers to the narrowest. */
  private layerings(): number[][] {
    if (this.boxes.length === 0) return [];
    const found = new Map<string, number[]>();
    for (const part of [Infinity, 1, 1.25, 1.5, 1.8, 2.2, 2.7, 3.4, 4.3, 5.5]) {
      const layerOf = this.assignLayers(part * (this.options.width - 2 * PADDING));
      found.set(layerOf.join(), layerOf);
    }
    return [...found.values()];
  }

  /** The largest scale a layering can have: its entities alone need this much room. */
  private scaleBound(layerOf: readonly number[]): number {
    const layers = Array.from({ length: Math.max(...layerOf) + 1 }, (_, l) => this.boxes.filter((_, v) => layerOf[v] === l));
    const width = Math.max(...layers.map((list) => sum(list.map((b) => b.w + b.loopW)) + (list.length - 1) * this.style.entityGap));
    const height = sum(layers.map((list) => Math.max(...list.map((b) => b.nameH + b.h))));
    return Math.min(1, (this.options.width - 2 * PADDING) / width, (this.options.height - 2 * PADDING) / height);
  }

  private assignLayers(maxWidth: number): number[] {
    const n = this.boxes.length;
    const width = (v: number) => this.boxes[v]!.w + this.boxes[v]!.loopW + this.style.entityGap;
    const above = this.boxes.map((_, v) => this.edges.filter((e) => e.lower === v).map((e) => e.upper));
    const below = this.boxes.map((_, v) => this.edges.filter((e) => e.upper === v).map((e) => e.lower));
    const memo: number[] = [];
    /** Length of the longest way down. The entities with most below them are placed first. */
    const depth = (v: number): number => (memo[v] ??= Math.max(0, ...below[v]!.map((w) => depth(w) + 1)));

    const layerOf = new Array<number>(n).fill(-1);
    const used: number[] = [];
    const move = (v: number, layer: number) => {
      if (layerOf[v]! >= 0) used[layerOf[v]!]! -= width(v);
      layerOf[v] = layer;
      used[layer] = (used[layer] ?? 0) + width(v);
    };
    const fits = (v: number, layer: number) => (used[layer] ?? 0) === 0 || used[layer]! + width(v) <= maxWidth;
    const waiting = this.boxes.map((_, v) => v);
    while (waiting.length > 0) {
      const ready = waiting.filter((v) => above[v]!.every((u) => layerOf[u]! >= 0));
      const v = ready.reduce((a, b) => (depth(b) > depth(a) ? b : a));
      let layer = Math.max(0, ...above[v]!.map((u) => layerOf[u]! + 1));
      while (!fits(v, layer)) layer++;
      move(v, layer);
      waiting.splice(waiting.indexOf(v), 1);
    }

    // Shorten the edges: move entities to the best layer between their parents and children.
    for (let pass = 0, changed = true; changed && pass < 12; pass++) {
      changed = false;
      for (let v = 0; v < n; v++) {
        const near = [...above[v]!, ...below[v]!];
        if (near.length === 0) continue;
        const cost = (layer: number) => sum(near.map((u) => Math.abs(layerOf[u]! - layer)));
        const lo = Math.max(0, ...above[v]!.map((u) => layerOf[u]! + 1));
        const hi = Math.min(used.length - 1, ...below[v]!.map((w) => layerOf[w]! - 1));
        for (let layer = lo; layer <= hi; layer++) {
          if (cost(layer) < cost(layerOf[v]!) && fits(v, layer)) {
            move(v, layer);
            changed = true;
          }
        }
      }
    }
    const layers = [...new Set(layerOf)].sort((a, b) => a - b);
    return layerOf.map((l) => layers.indexOf(l));
  }

  // -- order ----------------------------------------------------------------------------------

  /** Adds the points where edges pass through layers, and orders every layer to avoid crossings. */
  private order(layerOf: readonly number[]): Plan {
    const nodes: Node[] = layerOf.map((layer, box) => ({ layer: 2 * layer, box, labelled: false }));
    const chains = new Map<Edge, number[]>();
    for (const e of this.edges) {
      const from = 2 * layerOf[e.upper]!;
      const to = 2 * layerOf[e.lower]!;
      // The label goes to the end where fewer lines come together.
      const nearLower = this.boxes[e.lower]!.top.length <= this.boxes[e.upper]!.bottom.length;
      const chain = [e.upper];
      for (let layer = from + 1; layer < to; layer++) {
        chain.push(nodes.length);
        nodes.push({ layer, edge: e, labelled: e.label !== undefined && layer === (nearLower ? to - 1 : from + 1) });
      }
      chain.push(e.lower);
      chains.set(e, chain);
    }

    const up: number[][] = nodes.map(() => []);
    const down: number[][] = nodes.map(() => []);
    for (const chain of chains.values()) {
      for (let i = 1; i < chain.length; i++) {
        down[chain[i - 1]!]!.push(chain[i]!);
        up[chain[i]!]!.push(chain[i - 1]!);
      }
    }
    const count = Math.max(...nodes.map((v) => v.layer)) + 1;
    const at = new Array<number>(nodes.length).fill(0);
    const setLayer = (layers: number[][], l: number, list: number[]) => {
      layers[l] = list;
      list.forEach((v, i) => (at[v] = i));
    };

    /** Crossings between the edges of `a` and `b` on one side, if `a` is left of `b`. */
    const crossingsOf = (a: number, b: number, side: number[][]) => {
      let c = 0;
      for (const x of side[a]!) for (const y of side[b]!) if (at[x]! > at[y]!) c++;
      return c;
    };
    const total = (layers: number[][]) => {
      let c = 0;
      for (const list of layers) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) c += crossingsOf(list[i]!, list[j]!, down);
      }
      return c;
    };
    /** How far apart the ends of the edges are, to choose between orders with equal crossings. */
    const spread = (layers: number[][]) => {
      let c = 0;
      const place = (v: number) => (at[v]! + 0.5) / layers[nodes[v]!.layer]!.length;
      down.forEach((list, v) => list.forEach((w) => (c += Math.abs(place(v) - place(w)))));
      return c;
    };

    let best: { layers: number[][]; crossings: number; spread: number } | undefined;
    const keep = (layers: number[][]) => {
      const crossings = total(layers);
      if (best && crossings > best.crossings) return;
      const s = spread(layers);
      if (!best || crossings < best.crossings || s < best.spread - 1e-9) best = { layers: layers.map((l) => [...l]), crossings, spread: s };
    };

    for (const backwards of [false, true]) {
      // Start with the order in which a walk along the edges meets the nodes.
      const layers: number[][] = Array.from({ length: count }, () => []);
      const visited = new Set<number>();
      const visit = (v: number) => {
        if (visited.has(v)) return;
        visited.add(v);
        layers[nodes[v]!.layer]!.push(v);
        for (const w of backwards ? up[v]! : down[v]!) visit(w);
        for (const w of backwards ? down[v]! : up[v]!) visit(w);
      };
      const starts = this.boxes.map((_, v) => v).sort((a, b) => (nodes[a]!.layer - nodes[b]!.layer) * (backwards ? -1 : 1));
      starts.forEach(visit);
      layers.forEach((list, l) => setLayer(layers, l, list));
      keep(layers);

      for (let round = 0; round < 16; round++) {
        const downwards = round % 2 === 0;
        const side = downwards ? up : down;
        for (let i = 1; i < count; i++) {
          const l = downwards ? i : count - 1 - i;
          const mean = (v: number) => (side[v]!.length === 0 ? at[v]! : sum(side[v]!.map((w) => at[w]!)) / side[v]!.length);
          const list = [...layers[l]!];
          const means = new Map(list.map((v) => [v, mean(v)]));
          setLayer(layers, l, list.sort((a, b) => means.get(a)! - means.get(b)!));
        }
        for (let pass = 0, changed = true; changed && pass < 8; pass++) {
          changed = false;
          layers.forEach((list, l) => {
            for (let i = 1; i < list.length; i++) {
              const [a, b] = [list[i - 1]!, list[i]!];
              const now = crossingsOf(a, b, up) + crossingsOf(a, b, down);
              if (now === 0 || crossingsOf(b, a, up) + crossingsOf(b, a, down) >= now) continue;
              list[i - 1] = b;
              list[i] = a;
              setLayer(layers, l, list);
              changed = true;
            }
          });
        }
        keep(layers);
      }
    }
    return this.withPorts(nodes, best!.layers, chains);
  }

  /** Puts the ends of the lines on every entity in the order of where the lines go. */
  private withPorts(nodes: Node[], layers: number[][], chains: Map<Edge, number[]>): Plan {
    const at = new Array<number>(nodes.length).fill(0);
    for (const list of layers) list.forEach((v, i) => (at[v] = i));
    const sorted = (ports: readonly Port[], next: 1 | -2) => {
      const goal = (p: Port) => sum(p.edges.map((e) => at[chains.get(e)!.at(next)!]!)) / p.edges.length;
      return [...ports].sort((a, b) => goal(a) - goal(b) || a.edges[0]!.id - b.edges[0]!.id);
    };
    const tops = this.boxes.map((b) => sorted(b.top, -2));
    const bottoms = this.boxes.map((b) => sorted(b.bottom, 1));

    // Where several labelled lines meet, the first label goes left of its line. The next line then
    // needs no detour around it.
    const left = new Set<Edge>();
    for (const [side, next] of [[tops, -2], [bottoms, 1]] as const) {
      for (const ports of side) {
        const near = ports.map((p) => p.edges[0]!).filter((e) => nodes[chains.get(e)!.at(next)!]!.labelled);
        if (near.length > 1) left.add(near[0]!);
      }
    }
    return { nodes, layers, chains, tops, bottoms, left };
  }

  /** Moves the labels of lines that bend twice to the other side where that saves bends. */
  private improveSides(plan: Plan, found: Positions, layout: DataLayout): { found: Positions; layout: DataLayout } {
    let best = { found, layout };
    let tries = 0;
    for (const e of this.edges) {
      const bent = best.layout.relations.find((r) => r.relation === e.relation);
      if (!e.label || !bent || bent.path.length < 6 || ++tries > MAX_TRIES) continue;
      const flip = () => (plan.left.has(e) ? plan.left.delete(e) : plan.left.add(e));
      flip();
      const other = this.positions(plan, 1, best.found);
      const next = this.place(plan, other);
      if (bends(next) < bends(best.layout) && next.crossings <= best.layout.crossings && next.scale >= best.layout.scale - 1e-6) best = { found: other, layout: next };
      else flip();
    }
    return best;
  }

  // -- positions ------------------------------------------------------------------------------

  /** Draws the plan with the horizontal positions `found`. `stretch` adds height between layers. */
  private place(plan: Plan, found: Positions, stretch = 0): DataLayout {
    const { nodes, layers, chains, left } = plan;
    // The channels below may move a few lines a little.
    const x = [...found.x];
    const portX = new Map([...found.portX].map(([e, ends]) => [e, [...ends]] as [Edge, [number, number]]));

    // Heights: every layer is as high as the highest thing in it, every channel between two
    // layers as high as its tracks need.
    const channels = layers.slice(1).map((_, l) => this.channel(plan, l, x, portX));
    const layerY: number[] = [];
    const layerH = layers.map((list) =>
      Math.max(0, ...list.map((v) => {
        const node = nodes[v]!;
        if (node.box === undefined) return node.labelled ? node.edge!.label!.h : 0;
        const box = this.boxes[node.box]!;
        return box.nameH + box.h + Math.max(0, ...box.bottom.map((p) => p.below));
      })),
    );
    const channelY: number[] = [];
    let y = 0;
    layers.forEach((_, l) => {
      layerY[l] = y;
      y += layerH[l]!;
      if (l === layers.length - 1) return;
      // Room above and below the tracks: less next to a label, which has room of its own.
      channelY[l] = y + (l % 2 === 0 ? 8 : 5) + stretch / 2;
      y = channelY[l]! + Math.max(0, channels[l]!.count - 1) * this.style.trackGap + (l % 2 === 0 ? 5 : 8) + stretch / 2;
    });
    const height = y;

    // Entities.
    const s = this.style;
    const entities = this.boxes.map((box, v): EntityLayout => {
      const top = layerY[nodes[v]!.layer]!;
      const rect: Rect = { x: x[v]!, y: top + box.nameH, w: box.w, h: box.h };
      const layout: EntityLayout = {
        entity: box.entity,
        rect,
        name: { lines: box.nameLines, size: s.nameFont, bold: true, align: 'left', rect: { x: rect.x + 1, y: top, w: box.nameW, h: box.nameH - 2 } },
        attributes: box.rows.map((row) => ({
          lines: row.lines,
          size: s.attributeFont,
          align: 'left',
          rect: { x: rect.x + s.boxPadX, y: rect.y + row.y, w: box.w - 2 * s.boxPadX, h: row.lines.length * this.attributeLine },
        })),
      };
      if (box.divider !== undefined) layout.divider = rect.y + box.divider;
      return layout;
    });

    // Lines.
    const pathOf = (e: Edge): Pt[] => {
      const chain = chains.get(e)!;
      const xs = chain.map((v, i) => (i === 0 ? portX.get(e)![0] : i === chain.length - 1 ? portX.get(e)![1] : x[v]!));
      const pts: Pt[] = [{ x: xs[0]!, y: entities[e.upper]!.rect.y + entities[e.upper]!.rect.h }];
      for (let i = 1; i < chain.length; i++) {
        const l = nodes[chain[i - 1]!]!.layer;
        const track = channels[l]!.trackOf.get(e);
        if (track === undefined) continue;
        const ty = channelY[l]! + track * s.trackGap;
        pts.push({ x: xs[i - 1]!, y: ty }, { x: xs[i]!, y: ty });
      }
      pts.push({ x: xs[xs.length - 1]!, y: entities[e.lower]!.rect.y });
      return pts;
    };
    const relations: RelationLayout[] = [];
    const categories: CategoryLayout[] = [];
    for (const e of this.edges) {
      if (!e.relation) continue;
      const chain = chains.get(e)!;
      const v = chain.find((n) => nodes[n]!.labelled)!;
      const l = nodes[v]!.layer;
      const label = e.label!;
      relations.push(
        this.relationLayout(e.relation, e.flipped ? pathOf(e).reverse() : pathOf(e), {
          lines: label.lines,
          size: s.labelFont,
          align: left.has(e) ? 'right' : 'left',
          rect: { x: left.has(e) ? x[v]! - LABEL_GAP - label.w : x[v]! + LABEL_GAP, y: layerY[l]! + (layerH[l]! - label.h) / 2, w: label.w, h: label.h },
        }),
      );
    }
    for (const [v, box] of this.boxes.entries()) {
      const { rect } = entities[v]!;
      let top = rect.y + (rect.h - sum(box.loops.map((l) => l.h))) / 2;
      for (const loop of box.loops) {
        const right = rect.x + rect.w;
        const [y1, y2] = [top + 9, top + loop.h - 7];
        const h = loop.lines.length * this.labelLine;
        relations.push(
          this.relationLayout(
            loop.relation,
            [{ x: right, y: y2 }, { x: right + LOOP, y: y2 }, { x: right + LOOP, y: y1 }, { x: right, y: y1 }],
            { lines: loop.lines, size: s.labelFont, align: 'left', rect: { x: right + LOOP + LABEL_GAP, y: (y1 + y2 - h) / 2, w: widestLine(this.measure, loop.lines, s.labelFont), h } },
          ),
        );
        top += loop.h;
      }
      for (const p of box.bottom) {
        const cluster = p.edges[0]!.cluster;
        if (cluster) categories.push(this.categoryLayout(cluster, p.edges.map(pathOf)));
      }
    }
    return this.finish(entities, relations, categories, height);
  }

  private relationLayout(relation: Relation, path: Pt[], label: TextBlock): RelationLayout {
    const { labelFont } = this.style;
    const layout: RelationLayout = {
      relation,
      path,
      dashed: this.options.level !== 'ER' && (relation.kind === 'mandatory' || relation.kind === 'optional'),
      dots: [],
      label,
      cardinalities: [],
    };
    /** The point `d` along the line from its end at an entity. */
    const along = (end: Pt, next: Pt, d: number): Pt => ({ x: end.x + Math.sign(next.x - end.x) * d, y: end.y + Math.sign(next.y - end.y) * d });
    const finishEnd = (end: Pt, next: Pt, cardinality?: string) => {
      layout.dots.push(along(end, next, DOT));
      if (!cardinality) return;
      const w = this.measure(cardinality, labelFont);
      const h = this.labelLine;
      // Right of the line; above a line that goes sideways.
      const rect: Rect =
        end.y === next.y ? { x: end.x + 5, y: end.y - h - 2, w, h } : { x: end.x + DOT + 2, y: next.y < end.y ? end.y - h - 1 : end.y + 3, w, h };
      layout.cardinalities.push({ lines: [cardinality], size: labelFont, align: 'left', rect });
    };
    const n = path.length;
    finishEnd(path[n - 1]!, path[n - 2]!, relation.cardinality);
    if (relation.kind === 'many-to-many') finishEnd(path[0]!, path[1]!, relation.parentCardinality);
    if (this.isOptional(relation)) layout.diamond = along(path[0]!, path[1]!, DIAMOND_H);
    return layout;
  }

  private categoryLayout(category: Category, paths: Pt[][]): CategoryLayout {
    const { x, y } = paths[0]![0]!;
    const circle = { x, y: y + STEM + CIRCLE };
    const under = circle.y + CIRCLE;
    const bars: [Pt, Pt][] = (category.complete ? [under, under + 3] : [under]).map((barY) => [{ x: x - BAR, y: barY }, { x: x + BAR, y: barY }]);
    const start = bars[bars.length - 1]![0].y;
    const layout: CategoryLayout = {
      category,
      stem: [{ x, y }, { x, y: y + STEM }],
      circle,
      bars,
      paths: paths.map(([, ...rest]) => [{ x, y: start }, ...rest]),
    };
    if (category.discriminator) {
      const w = this.measure(category.discriminator, this.style.labelFont);
      const h = this.labelLine;
      layout.discriminator = { lines: [category.discriminator], size: this.style.labelFont, align: 'left', rect: { x: x + CIRCLE + 4, y: circle.y - h / 2 - 1, w, h } };
    }
    return layout;
  }

  /**
   * Horizontal positions with the straightest lines: of every node (the left side of an entity,
   * the line of anything else), and of both ends of every edge. `gap` widens the gaps between
   * entities. Positions found before for a similar plan make this faster.
   */
  private positions(plan: Plan, gap: number, before?: Positions): Positions {
    const { nodes, layers, chains, tops, bottoms, left } = plan;
    const spans: Span1D[] = [];
    let n = nodes.length;
    /** Makes `b` want to be `offset` right of `a`. */
    const attract = (a: number, b: number, offset: number, weight: number) => {
      const m = n++;
      spans.push({ from: m, to: a, gap: 0, weight }, { from: m, to: b, gap: offset, weight });
    };

    const pointOf = new Map<Port, number>();
    this.boxes.forEach((box, v) => {
      const add = (ports: readonly Port[], from: number) => {
        const start = from + (ports[0]?.left ?? 0);
        const end = box.w - this.inset - (ports.at(-1)?.right ?? 0);
        ports.forEach((p, i) => {
          const point = n++;
          pointOf.set(p, point);
          const last = ports[i - 1];
          spans.push(last ? { from: pointOf.get(last)!, to: point, gap: this.portGap(last, p), weight: 0 } : { from: v, to: point, gap: start, weight: 0 });
          // A mild wish to spread evenly, for lines that cannot be straight anyway.
          attract(v, point, clamp((box.w * (i + 1)) / (ports.length + 1), start, end), 0.1);
        });
        const last = ports.at(-1);
        if (last) spans.push({ from: pointOf.get(last)!, to: v, gap: -end, weight: 0 });
      };
      add(tops[v]!, this.topStart(box));
      add(bottoms[v]!, this.inset);
    });

    const { entityGap, trackGap } = this.style;
    for (const list of layers) {
      for (let i = 1; i < list.length; i++) {
        const [a, b] = [nodes[list[i - 1]!]!, nodes[list[i]!]!];
        const labelAt = (node: Node, side: boolean) => (node.labelled && left.has(node.edge!) === side ? node.edge!.label!.w + LABEL_GAP : 0);
        const room = (a.box === undefined ? labelAt(a, false) : this.boxes[a.box]!.w + this.boxes[a.box]!.loopW) + labelAt(b, true);
        const boxes = Number(a.box !== undefined) + Number(b.box !== undefined);
        const space = boxes === 2 ? entityGap * gap : boxes === 1 ? 14 : trackGap;
        spans.push({ from: list[i - 1]!, to: list[i]!, gap: room + space, weight: 0.01 });
      }
    }

    const portsOf = new Map<Edge, [number, number]>();
    const ends = (list: Port[][], end: 0 | 1) => {
      for (const p of list.flat()) {
        for (const e of p.edges) {
          const pair = portsOf.get(e) ?? [0, 0];
          pair[end] = pointOf.get(p)!;
          portsOf.set(e, pair);
        }
      }
    };
    ends(bottoms, 0);
    ends(tops, 1);
    for (const [e, chain] of chains) {
      const [from, to] = portsOf.get(e)!;
      const points = [from, ...chain.slice(1, -1), to];
      for (let i = 1; i < points.length; i++) {
        // Long lines should be straight in the middle; their ends can bend. Categories branch off
        // right under the circle and go straight down from there.
        const loose = i === 1 || (i === points.length - 1 && !e.cluster);
        attract(points[i - 1]!, points[i]!, 0, loose ? (e.cluster ? 1 : 2) : 8);
      }
    }

    const at = networkSimplex(n, spans, before?.at);
    return { at, x: at.slice(0, nodes.length), portX: new Map([...portsOf].map(([e, [a, b]]) => [e, [at[a]!, at[b]!]])) };
  }

  // -- tracks ---------------------------------------------------------------------------------

  /** Gives the horizontal pieces between layer `l` and the next one their tracks, from the top. */
  private channel(plan: Plan, l: number, x: number[], portX: Map<Edge, [number, number]>): { count: number; trackOf: Map<Edge, number> } {
    interface Bend {
      edges: Edge[];
      from: number;
      to: number[];
    }
    const bends: Bend[] = [];
    const lowerEnd = new Map<Edge, number>();
    const byCluster = new Map<Category, Bend>();
    for (const [e, chain] of plan.chains) {
      const i = l - plan.nodes[chain[0]!]!.layer;
      if (i < 0 || i >= chain.length - 1) continue;
      const from = i === 0 ? portX.get(e)![0] : x[chain[i]!]!;
      const last = i === chain.length - 2;
      const to = last ? portX.get(e)![1] : x[chain[i + 1]!]!;
      if (Math.abs(from - to) < 0.01) continue;
      lowerEnd.set(e, last ? -1 : chain[i + 1]!);
      // The categories of a cluster branch off one line.
      const shared = i === 0 && e.cluster ? byCluster.get(e.cluster) : undefined;
      if (shared) {
        shared.edges.push(e);
        shared.to.push(to);
        continue;
      }
      const bend: Bend = { edges: [e], from, to: [to] };
      bends.push(bend);
      if (i === 0 && e.cluster) byCluster.set(e.cluster, bend);
    }

    const near = (a: number, b: number) => Math.abs(a - b) < CLEARANCE;
    // Two lines that swap places would run on top of each other, whichever goes first.
    for (const [i, a] of bends.entries()) {
      for (const b of bends.slice(i + 1)) {
        if (b.edges.length > 1 || !near(b.to[0]!, a.from) || !a.to.some((t) => near(t, b.from))) continue;
        const e = b.edges[0]!;
        const moved = a.from + (b.from > a.from ? CLEARANCE : -CLEARANCE);
        b.to[0] = moved;
        const node = lowerEnd.get(e)!;
        if (node < 0) portX.get(e)![1] = moved;
        else x[node] = moved;
      }
    }

    const low = (b: Bend) => Math.min(b.from, ...b.to);
    const high = (b: Bend) => Math.max(b.from, ...b.to);
    const overlap = (a: Bend, b: Bend) => low(a) < high(b) + CLEARANCE && low(b) < high(a) + CLEARANCE;
    const inside = (v: number, b: Bend) => v > low(b) && v < high(b);
    /** Crossings if `a` is above `b`. Lines on top of each other are far worse. */
    const cost = (a: Bend, b: Bend) => {
      if (!overlap(a, b)) return 0;
      return a.to.filter((t) => inside(t, b)).length + Number(inside(b.from, a)) + (a.to.some((t) => near(t, b.from)) ? 1000 : 0);
    };
    const order = [...bends].sort((a, b) => low(a) - low(b));
    for (let pass = 0, changed = true; changed && pass < 20; pass++) {
      changed = false;
      for (let i = 0; i < order.length; i++) {
        // Try the bend at every other place and keep the best one.
        const [bend] = order.splice(i, 1);
        const costAt = (k: number) => sum(order.slice(0, k).map((o) => cost(o, bend!))) + sum(order.slice(k).map((o) => cost(bend!, o)));
        let best = i;
        for (let k = 0; k <= order.length; k++) if (costAt(k) < costAt(best)) best = k;
        order.splice(best, 0, bend!);
        if (best !== i) changed = true;
      }
    }

    const track = new Map<Bend, number>();
    let count = 0;
    order.forEach((bend, i) => {
      const t = Math.max(0, ...order.slice(0, i).filter((o) => overlap(o, bend)).map((o) => track.get(o)! + 1));
      track.set(bend, t);
      count = Math.max(count, t + 1);
    });
    return { count, trackOf: new Map(bends.flatMap((b) => b.edges.map((e) => [e, track.get(b)!] as const))) };
  }

  // -- the result -----------------------------------------------------------------------------

  /** Scales the diagram to fit the page and centres it. */
  private finish(entities: EntityLayout[], relations: RelationLayout[], categories: CategoryLayout[], height: number): DataLayout {
    const { width: pageW, height: pageH } = this.options;
    const paths = [...relations.map((r) => r.path), ...categories.flatMap((c) => c.paths)];
    const xs = [
      ...entities.flatMap((e) => [e.rect.x, e.rect.x + e.rect.w]),
      ...relations.flatMap((r) => [r.label.rect.x, r.label.rect.x + r.label.rect.w]),
      ...paths.flat().map((p) => p.x),
    ];
    const left = Math.min(...xs);
    const width = Math.max(...xs) - left;
    const scale = Math.min(1, (pageW - 2 * PADDING) / width, (pageH - 2 * PADDING) / height);
    const dx = (pageW / scale - width) / 2 - left;
    const dy = (pageH / scale - height) / 2;

    const segments = [...relations.map((r) => [r.path]), ...categories.map((c) => [c.stem, ...c.paths])].flatMap((lines, arrow) => lines.flatMap((path) => segmentsOf(path, arrow)));
    const point = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
    const rect = (r: Rect): Rect => ({ ...r, ...point(r) });
    const text = (t: TextBlock): TextBlock => ({ ...t, rect: rect(t.rect) });
    return {
      view: this.view,
      width: pageW / scale,
      height: pageH / scale,
      scale,
      crossings: countCrossings(segments),
      entities: entities.map((e) => ({
        ...e,
        rect: rect(e.rect),
        name: text(e.name),
        attributes: e.attributes.map(text),
        ...(e.divider === undefined ? {} : { divider: e.divider + dy }),
      })),
      relations: relations.map((r) => ({
        ...r,
        path: r.path.map(point),
        dots: r.dots.map(point),
        label: text(r.label),
        cardinalities: r.cardinalities.map(text),
        ...(r.diamond ? { diamond: point(r.diamond) } : {}),
      })),
      categories: categories.map((c) => ({
        ...c,
        stem: [point(c.stem[0]), point(c.stem[1])],
        circle: point(c.circle),
        bars: c.bars.map(([a, b]) => [point(a), point(b)]),
        paths: c.paths.map((path) => path.map(point)),
        ...(c.discriminator ? { discriminator: text(c.discriminator) } : {}),
      })),
    };
  }
}

/** The horizontal and vertical pieces of a line. */
export function segmentsOf(path: readonly Pt[], arrow: number): { arrow: number; axis: 'h' | 'v'; c: number; lo: number; hi: number }[] {
  return path.slice(1).map((b, i) => {
    const a = path[i]!;
    return Math.abs(a.y - b.y) < Math.abs(a.x - b.x)
      ? { arrow, axis: 'h', c: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) }
      : { arrow, axis: 'v', c: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
  });
}
