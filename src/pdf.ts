import { Sheet, type FootNote } from './form.ts';
import { dataModelText, type DataModel } from './idef1x/model.ts';
import { layoutModel, type ArrowHead, type ArrowLabel, type DiagramLayout, type LayoutStyle, type NoteMark, DEFAULT_STYLE, type Pt, type Rect } from './layout.ts';
import { metaText, type PageSize } from './meta.ts';
import type { Activity, DiagramSpec, Model } from './model.ts';
import { strokePieces } from './strokes.ts';
import { fitsWinAnsi, type FontFiles } from './text.ts';

export interface RenderOptions {
  /** Overrides the model's `page` setting. */
  page?: PageSize;
  /**
   * Fonts for all text. Without them the PDF uses the built-in Helvetica, which only covers
   * Western European text; {@link needsUnicodeFont} tells whether a model needs more.
   */
  fonts?: FontFiles;
  style?: Partial<LayoutStyle>;
}

export interface RenderResult {
  pdf: Uint8Array<ArrayBuffer>;
  layouts: DiagramLayout[];
}

/** All text the PDF shows. */
function modelText(model: Model): string {
  const parts = metaText(model.meta);
  const visit = (a: Activity) => {
    parts.push(a.name, ...a.notes, ...a.icoms.flatMap((i) => [i.label, ...i.notes]));
    if (a.call) parts.push(...a.call.references, ...a.call.notes);
    a.children.forEach(visit);
  };
  visit(model.top);
  return parts.join(' ');
}

/** Whether the model has text the built-in Helvetica cannot show, so it needs a Unicode font. */
export function needsUnicodeFont(model: Model | DataModel): boolean {
  return !fitsWinAnsi('top' in model ? modelText(model) : dataModelText(model));
}

const CORNER_RADIUS = 6;
const HEAD_LENGTH = 7;

/** Lays out every diagram of the model and renders them as pages of one PDF. */
export async function renderPdf(model: Model, options: RenderOptions = {}): Promise<RenderResult> {
  if (!options.fonts && needsUnicodeFont(model)) {
    throw new Error('the model contains characters the built-in PDF fonts cannot show; pass a Unicode font in `fonts`');
  }
  const style: LayoutStyle = { ...DEFAULT_STYLE, ...options.style };
  const sheet = new Sheet({
    page: options.page ?? model.meta.page,
    fonts: options.fonts,
    meta: model.meta,
    title: model.meta.title ?? model.top.name,
    subject: `IDEF0 model: ${model.top.name}`,
    lineGap: style.lineGap,
  });
  const r = new Renderer(sheet);

  // Page numbers first, so boxes can refer to the page that details them.
  const pageOf = new Map<string, number>();
  model.diagrams.forEach((d, i) => pageOf.set(d.node, i + 1));

  const layouts = layoutModel(model, {
    measure: sheet.measure,
    area: (spec) => {
      const area = r.layoutArea(spec);
      return { width: area.w, height: area.h };
    },
    detailRef: (a) => (pageOf.has(a.node) ? `p. ${pageOf.get(a.node)}` : undefined),
    style,
  });

  layouts.forEach((layout, i) => r.page(layout, i + 1, model.diagrams.length));
  return { pdf: await sheet.finish(), layouts };
}

class Renderer {
  private readonly sheet: Sheet;
  private readonly doc: PDFKit.PDFDocument;

  constructor(sheet: Sheet) {
    this.sheet = sheet;
    this.doc = sheet.doc;
  }

  /** What is written below the diagram: the purpose and viewpoint on A-0, and the model notes. */
  private footNotes(spec: DiagramSpec): FootNote[] {
    return [...(spec.kind === 'context' ? this.sheet.statements() : []), ...spec.notes];
  }

  layoutArea(spec: DiagramSpec): Rect {
    return this.sheet.areaAbove(this.footNotes(spec));
  }

  page(layout: DiagramLayout, number: number, total: number): void {
    const doc = this.doc;
    const spec = layout.spec;
    this.sheet.addPage(
      { node: spec.node, title: spec.activity.name, number, total, cell: (cell) => this.drawContextCell(spec, cell) },
      spec.node,
      `${spec.node}  ${spec.activity.name.replace(/\n/g, ' ')}`,
    );
    this.sheet.drawNotes(this.footNotes(spec));

    const area = this.layoutArea(spec);
    doc.save();
    doc.translate(area.x, area.y).scale(layout.scale);
    this.drawDiagram(layout);
    doc.restore();
  }

  /** The CONTEXT cell: "TOP" on A-0, otherwise the parent diagram in miniature with this box filled. */
  private drawContextCell(spec: DiagramSpec, cell: Rect): void {
    const doc = this.doc;
    this.sheet.line('CONTEXT:', cell.x + 3, cell.y + 8, 5.5, true);
    if (spec.kind === 'context') {
      this.sheet.line('TOP', cell.x + cell.w / 2 - this.sheet.measure('TOP', 10, true) / 2, cell.y + 32, 10, true);
      return;
    }
    const act = spec.activity;
    const siblings = act.parent ? act.parent.children : [act];
    const index = siblings.indexOf(act);
    const k = siblings.length;
    const inner = { x: cell.x + 8, y: cell.y + 12, w: cell.w - 16, h: cell.h - 16 };
    const bw = Math.min(16, (inner.w / k) * 0.75);
    const bh = Math.min(8, (inner.h / k) * 0.75);
    const stepX = k > 1 ? (inner.w - bw) / (k - 1) : 0;
    const stepY = k > 1 ? (inner.h - bh) / (k - 1) : 0;
    const x0 = k > 1 ? inner.x : inner.x + (inner.w - bw) / 2;
    const y0 = k > 1 ? inner.y : inner.y + (inner.h - bh) / 2;
    siblings.forEach((_, i) => {
      doc.lineWidth(0.6).rect(x0 + i * stepX, y0 + i * stepY, bw, bh);
      if (i === index) doc.fillAndStroke('black', 'black');
      else doc.stroke();
    });
    doc.fillColor('black');
    // Lower left (FIPS 183, C.4.1.5), which the staircase of boxes leaves free.
    const parentNode = act.parent ? act.parent.node : 'A-0';
    this.sheet.line(parentNode, cell.x + 3, cell.y + cell.h - 4, 6, true);
    doc.goTo(cell.x, cell.y, cell.w, cell.h, parentNode);
  }

  // -- diagram --------------------------------------------------------------------------------

  private drawDiagram(layout: DiagramLayout): void {
    const doc = this.doc;
    doc.lineJoin('miter').lineCap('butt').strokeColor('black').fillColor('black');

    for (const first of layout.arrows) {
      // Arrows that share a source are one line up to where they part.
      const drawn = layout.arrows.filter((a) => a.family === first.id);
      doc.lineWidth(0.9);
      for (const piece of strokePieces(drawn.flatMap((a) => a.paths), CORNER_RADIUS)) {
        this.strokePath(piece.pts, CORNER_RADIUS, piece.atEnd ? HEAD_LENGTH - 1 : 0);
      }
      for (const arrow of drawn) {
        for (const head of arrow.heads) this.drawHead(head);
        doc.lineWidth(0.8);
        for (const t of arrow.tunnels) this.drawTunnel(t.at, t.axis);
        for (const label of arrow.labels) this.drawLabelSquiggle(label);
      }
    }
    for (const call of layout.calls) {
      doc.lineWidth(0.9);
      this.strokePath(call.path, CORNER_RADIUS, HEAD_LENGTH - 1);
      this.drawHead(call.head);
      if (call.label) this.drawLabelSquiggle(call.label);
    }

    for (const box of layout.boxes) {
      const { rect } = box;
      doc.lineWidth(1.4).rect(rect.x, rect.y, rect.w, rect.h).fillAndStroke('white', 'black');
      doc.fillColor('black');
      this.sheet.block(box.label);
      this.sheet.block(box.number);
      if (box.detail) {
        this.sheet.block(box.detail);
        doc.goTo(rect.x, rect.y, rect.w, rect.h, box.activity.node);
      }
    }

    for (const arrow of layout.arrows) {
      for (const label of arrow.labels) this.sheet.block(label.text);
      for (const code of arrow.codes) this.sheet.block({ ...code, bold: true });
    }
    for (const call of layout.calls) if (call.label) this.sheet.block(call.label.text);
    for (const mark of layout.noteMarks) this.drawNoteMark(mark);
  }

  private drawLabelSquiggle(label: ArrowLabel): void {
    if (label.squiggle) this.drawSquiggle(label.squiggle[0], label.squiggle[1]);
  }

  /** The number of a model note in its small box, tied to what the note is about. */
  private drawNoteMark({ note, rect, squiggle }: NoteMark): void {
    this.drawSquiggle(squiggle[0], squiggle[1]);
    this.sheet.boxedNumber(note.number, rect);
  }

  /** Orthogonal polyline with rounded corners, shortened at the end to make room for the arrowhead. */
  private strokePath(pts: Pt[], radius: number, trimEnd: number): void {
    if (pts.length < 2) return;
    const doc = this.doc;
    const m = pts.length - 1;
    const a = pts[m - 1]!;
    const b = pts[m]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const t = Math.min(trimEnd, Math.max(0, len - 0.5)) / len;
    const path = [...pts.slice(0, m), { x: b.x - (b.x - a.x) * t, y: b.y - (b.y - a.y) * t }];

    doc.moveTo(path[0]!.x, path[0]!.y);
    for (let i = 1; i < path.length - 1; i++) {
      const p = path[i - 1]!;
      const c = path[i]!;
      const q = path[i + 1]!;
      const l1 = Math.hypot(c.x - p.x, c.y - p.y);
      const l2 = Math.hypot(q.x - c.x, q.y - c.y);
      const r = Math.min(radius, i === 1 ? l1 : l1 / 2, i === path.length - 2 ? l2 : l2 / 2);
      doc
        .lineTo(c.x + ((p.x - c.x) / l1) * r, c.y + ((p.y - c.y) / l1) * r)
        .quadraticCurveTo(c.x, c.y, c.x + ((q.x - c.x) / l2) * r, c.y + ((q.y - c.y) / l2) * r);
    }
    const last = path[path.length - 1]!;
    doc.lineTo(last.x, last.y).stroke();
  }

  private drawHead(h: ArrowHead): void {
    const len = HEAD_LENGTH;
    const half = 2.7;
    const bx = h.at.x - h.dx * len;
    const by = h.at.y - h.dy * len;
    this.doc
      .polygon([h.at.x, h.at.y], [bx - h.dy * half, by + h.dx * half], [bx + h.dy * half, by - h.dx * half])
      .fill('black');
  }

  /** Tunnel parentheses around an arrow: "( )" on horizontal arrows, rotated on vertical ones. */
  private drawTunnel(at: Pt, axis: 'h' | 'v'): void {
    const doc = this.doc;
    const s = 5;
    const d = 3.2;
    for (const sign of [-1, 1]) {
      if (axis === 'h') {
        const x = at.x + sign * d;
        doc.moveTo(x, at.y - s).bezierCurveTo(x + sign * 2.4, at.y - s / 2, x + sign * 2.4, at.y + s / 2, x, at.y + s).stroke();
      } else {
        const y = at.y + sign * d;
        doc.moveTo(at.x - s, y).bezierCurveTo(at.x - s / 2, y + sign * 2.4, at.x + s / 2, y + sign * 2.4, at.x + s, y).stroke();
      }
    }
  }

  /** The IDEF0 "squiggle" tying a label to its arrow. */
  private drawSquiggle(a: Pt, b: Pt): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const px = (-dy / len) * 3;
    const py = (dx / len) * 3;
    this.doc
      .lineWidth(0.6)
      .moveTo(a.x, a.y)
      .bezierCurveTo(a.x + dx / 3 + px, a.y + dy / 3 + py, a.x + (2 * dx) / 3 - px, a.y + (2 * dy) / 3 - py, b.x, b.y)
      .stroke();
  }
}
