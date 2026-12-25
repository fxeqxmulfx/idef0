/** The standard form both notations are drawn on: page sizes, fonts, header, footer and notes. */
import PDFDocument from 'pdfkit';
import type { Rect, TextBlock } from './layout.ts';
import { PAGE_POINTS, STATUSES, type Meta, type PageSize } from './meta.ts';
import { wrapGreedy, type FontFiles, type Measure } from './text.ts';

function concat(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const MARGIN = 22;
const HEADER_H = 50;
const FOOTER_H = 34;
const NOTES_FONT = 8.5;
const NOTES_LINE = 1.3;

export interface SheetOptions {
  page: PageSize;
  fonts?: FontFiles;
  meta: Meta;
  /** The PDF's title and subject. */
  title: string;
  subject: string;
  /** Line height as a multiple of the font size, for text blocks. */
  lineGap: number;
}

/** What the form of one page says about its diagram. */
export interface PageForm {
  /** The diagram's number; the form puts the model's abbreviation before it. */
  node: string;
  title: string;
  number: number;
  total: number;
  /** Draws the last cell of the header. */
  cell: (cell: Rect) => void;
}

/** Text below a diagram, after a label in bold or the boxed number of a model note. */
export interface FootNote {
  label?: string;
  number?: number;
  text: string;
}

/** A PDF whose pages are IDEF forms. */
export class Sheet {
  readonly doc: PDFKit.PDFDocument;
  readonly measure: Measure;
  readonly width: number;
  readonly height: number;
  /** The diagram area between header and footer. */
  readonly area: Rect;
  private readonly header: Rect;
  private readonly footer: Rect;
  private readonly fonts: { regular: string; bold: string };
  private readonly meta: Meta;
  private readonly lineGap: number;
  private readonly finished: Promise<Uint8Array<ArrayBuffer>>;

  constructor(options: SheetOptions) {
    const { meta } = options;
    const [width, height] = PAGE_POINTS[options.page];
    const w = width - 2 * MARGIN;
    this.width = width;
    this.height = height;
    this.header = { x: MARGIN, y: MARGIN, w, h: HEADER_H };
    this.footer = { x: MARGIN, y: height - MARGIN - FOOTER_H, w, h: FOOTER_H };
    this.area = { x: MARGIN, y: MARGIN + HEADER_H, w, h: height - 2 * MARGIN - HEADER_H - FOOTER_H };
    this.meta = meta;
    this.lineGap = options.lineGap;

    // pdfkit chokes on undefined entries, so only set the author when there is one.
    const info: PDFKit.DocumentInfo = { Title: options.title, Subject: options.subject, Creator: 'idef0-dsl' };
    if (meta.author) info.Author = meta.author;
    const doc = new PDFDocument({ autoFirstPage: false, size: [width, height], margin: 0, info });
    this.doc = doc;
    const chunks: Uint8Array[] = [];
    doc.on('data', (chunk: Uint8Array) => chunks.push(chunk));
    this.finished = new Promise((resolve, reject) => {
      doc.on('end', () => resolve(concat(chunks)));
      doc.on('error', reject);
    });

    this.fonts = options.fonts ? { regular: 'Body', bold: 'BodyBold' } : { regular: 'Helvetica', bold: 'Helvetica-Bold' };
    if (options.fonts) {
      doc.registerFont(this.fonts.regular, options.fonts.regular);
      doc.registerFont(this.fonts.bold, options.fonts.bold);
    }
    this.measure = (text, size, bold) => doc.font(this.font(bold)).fontSize(size).widthOfString(text);
  }

  /** Ends the document and returns the PDF. */
  finish(): Promise<Uint8Array<ArrayBuffer>> {
    this.doc.end();
    return this.finished;
  }

  // -- text -----------------------------------------------------------------------------------

  private font(bold = false): string {
    return bold ? this.fonts.bold : this.fonts.regular;
  }

  /** Writes one line with its baseline at `y`. */
  line(text: string, x: number, y: number, size: number, bold = false): void {
    this.doc.font(this.font(bold)).fontSize(size).text(text, x, y, { lineBreak: false, baseline: 'alphabetic' });
  }

  /** Writes a laid-out text block, each line vertically centred in its line box. */
  block(b: TextBlock): void {
    const doc = this.doc;
    doc.font(this.font(b.bold)).fontSize(b.size);
    const f = (doc as unknown as { _font: { ascender: number; descender: number } })._font;
    const ascent = f.ascender / 1000;
    const descent = f.descender / 1000;
    const lh = b.size * this.lineGap;
    b.lines.forEach((text, i) => {
      const w = doc.widthOfString(text);
      const x = b.align === 'center' ? b.rect.x + (b.rect.w - w) / 2 : b.align === 'right' ? b.rect.x + b.rect.w - w : b.rect.x;
      const baseline = b.rect.y + i * lh + (lh - (ascent - descent) * b.size) / 2 + ascent * b.size;
      doc.text(text, x, baseline, { lineBreak: false, baseline: 'alphabetic' });
    });
  }

  /** Largest size ≤ `size` at which `text` fits in `width` (never below `min`), and the text, truncated if needed. */
  private fit(text: string, width: number, size: number, bold = false, min = 5): [string, number] {
    let s = size;
    while (s > min && this.measure(text, s, bold) > width) s -= 0.25;
    if (this.measure(text, s, bold) <= width) return [text, s];
    let t = text;
    while (t.length > 1 && this.measure(`${t}…`, s, bold) > width) t = t.slice(0, -1);
    return [`${t}…`, s];
  }

  // -- the form -------------------------------------------------------------------------------

  /** Starts a page, with a named destination and a bookmark for it, and draws its form. */
  addPage(form: PageForm, destination: string, bookmark: string): void {
    const doc = this.doc;
    doc.addPage({ size: [this.width, this.height], margin: 0 });
    doc.addNamedDestination(destination);
    doc.outline.addItem(bookmark);

    const { header: hd, footer: ft, area, meta } = this;
    doc.lineWidth(1).strokeColor('black');
    doc.rect(hd.x, hd.y, hd.w, ft.y + ft.h - hd.y).stroke();
    doc.moveTo(hd.x, hd.y + hd.h).lineTo(hd.x + hd.w, hd.y + hd.h).stroke();
    doc.moveTo(ft.x, ft.y).lineTo(ft.x + ft.w, ft.y).stroke();

    // Header cells.
    const widths = [0.12, 0.34, 0.13, 0.14, 0.12, 0.15];
    const xs: number[] = [hd.x];
    for (const w of widths) xs.push(xs[xs.length - 1]! + w * hd.w);
    doc.lineWidth(0.6);
    for (const x of xs.slice(1, -1)) doc.moveTo(x, hd.y).lineTo(x, hd.y + hd.h).stroke();

    const small = 5.5;
    const value = 7.5;
    const row = (i: number) => hd.y + 10 + i * 13;
    const field = (x: number, y: number, w: number, label: string, text?: string) => {
      this.line(label, x + 3, y, small, true);
      if (!text) return;
      const lw = this.measure(label, small, true) + 6;
      const [t, s] = this.fit(text.replace(/\n/g, ' '), w - lw - 6, value);
      this.line(t, x + lw, y, s);
    };

    field(xs[0]!, row(0), xs[1]! - xs[0]!, 'USED AT:');
    field(xs[1]!, row(0), xs[2]! - xs[1]!, 'AUTHOR:', meta.author);
    field(xs[1]!, row(1), xs[2]! - xs[1]!, 'PROJECT:', meta.project ?? meta.title);
    this.line('NOTES:  1  2  3  4  5  6  7  8  9  10', xs[1]! + 3, row(2) + 4, small, true);
    field(xs[2]!, row(0), xs[3]! - xs[2]!, 'DATE:', meta.date);
    field(xs[2]!, row(1), xs[3]! - xs[2]!, 'REV:', meta.rev);

    // Status: a small box per state, the current one filled.
    STATUSES.forEach((status, i) => {
      const y = hd.y + 6 + i * 10.5;
      const x = xs[3]! + 5;
      doc.lineWidth(0.5).rect(x, y + 1, 5.5, 5.5);
      if (status === meta.status) doc.fillAndStroke('black', 'black');
      else doc.stroke();
      doc.fillColor('black');
      this.line(status.toUpperCase(), x + 9, y + 6.3, small + 0.5, status === meta.status);
    });

    field(xs[4]!, row(0), xs[5]! - xs[4]!, 'READER:');
    field(xs[4]!, row(1), xs[5]! - xs[4]!, 'DATE:');
    form.cell({ x: xs[5]!, y: hd.y, w: xs[6]! - xs[5]!, h: hd.h });

    // Footer: NODE | TITLE | NUMBER.
    const fx = [ft.x, ft.x + 0.12 * ft.w, ft.x + 0.84 * ft.w, ft.x + ft.w];
    doc.lineWidth(0.6);
    for (const x of fx.slice(1, -1)) doc.moveTo(x, ft.y).lineTo(x, ft.y + ft.h).stroke();
    const labelY = ft.y + 8;
    const textY = ft.y + ft.h - 9;
    this.line('NODE:', fx[0]! + 3, labelY, small, true);
    const reference = meta.abbreviation ? `${meta.abbreviation.replace(/\n/g, ' ')}/${form.node}` : form.node;
    const [node, nodeSize] = this.fit(reference, fx[1]! - fx[0]! - 14, 13, true, 7);
    this.line(node, fx[0]! + 10, textY, nodeSize, true);
    this.line('TITLE:', fx[1]! + 3, labelY, small, true);
    const [title, size] = this.fit(form.title.replace(/\n/g, ' '), fx[2]! - fx[1]! - 20, 14, true, 7);
    this.line(title, fx[1]! + 10, textY, size, true);
    this.line('NUMBER:', fx[2]! + 3, labelY, small, true);
    this.line(`${form.number} / ${form.total}`, fx[2]! + 10, textY, 11);

    // Make the frame unambiguous where arrows leave it.
    doc.lineWidth(1).rect(area.x, area.y, area.w, area.h).stroke();
  }

  // -- below the diagram ----------------------------------------------------------------------

  /** The purpose and the viewpoint, for the first page. */
  statements(): FootNote[] {
    const { purpose, viewpoint } = this.meta;
    return [
      { label: 'Purpose:', text: purpose },
      { label: 'Viewpoint:', text: viewpoint },
    ].flatMap(({ label, text }) => (text ? [{ label, text }] : []));
  }

  /** Breaks the notes into lines, in a smaller font if they would take more than half of the page. */
  private setNotes(notes: readonly FootNote[]): { size: number; height: number; entries: { note: FootNote; indent: number; lines: string[] }[] } {
    for (let size = NOTES_FONT; ; size -= 0.5) {
      const numbers = Math.max(0, ...notes.map((n) => (n.number === undefined ? 0 : this.numberWidth(n.number, size) + 5)));
      const entries = notes.map((note) => {
        const indent = note.label ? this.measure(`${note.label} `, size, true) : numbers;
        return { note, indent, lines: wrapGreedy(this.measure, note.text, size, this.area.w - 20 - indent) };
      });
      const count = entries.reduce((n, e) => n + e.lines.length, 0);
      const height = count === 0 ? 0 : count * size * NOTES_LINE + 12;
      if (height <= this.area.h / 2 || size <= 5) return { size, height, entries };
    }
  }

  private numberWidth(n: number, size: number): number {
    return Math.max(size + 1, this.measure(String(n), size - 1.5) + 4);
  }

  /** The diagram area left on a page with these notes at the bottom. */
  areaAbove(notes: readonly FootNote[]): Rect {
    return { ...this.area, h: this.area.h - this.setNotes(notes).height };
  }

  /** Writes notes at the bottom of the diagram area. */
  drawNotes(notes: readonly FootNote[]): void {
    const { size, height, entries } = this.setNotes(notes);
    if (entries.length === 0) return;
    const a = this.area;
    const top = a.y + a.h - height;
    this.doc.lineWidth(0.6).moveTo(a.x, top).lineTo(a.x + a.w, top).stroke();
    let y = top + 6 + size;
    for (const { note, indent, lines } of entries) {
      if (note.label) this.line(note.label, a.x + 10, y, size, true);
      if (note.number !== undefined) {
        const h = size + 1;
        this.boxedNumber(note.number, { x: a.x + 10, y: y - size * 0.36 - h / 2, w: this.numberWidth(note.number, size), h }, size - 1.5);
      }
      for (const l of lines) {
        this.line(l, a.x + 10 + indent, y, size);
        y += size * NOTES_LINE;
      }
    }
  }

  /** The number of a model note in a small box. */
  boxedNumber(n: number, r: Rect, size = 7): void {
    this.doc.lineWidth(0.6).rect(r.x, r.y, r.w, r.h).stroke();
    const text = String(n);
    this.line(text, r.x + (r.w - this.measure(text, size)) / 2, r.y + r.h / 2 + size * 0.36, size);
  }
}
