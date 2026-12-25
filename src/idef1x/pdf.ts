import { Sheet } from '../form.ts';
import type { Pt, Rect } from '../layout.ts';
import type { PageSize } from '../meta.ts';
import { fitsWinAnsi, type FontFiles } from '../text.ts';
import { DEFAULT_DATA_STYLE, layoutView, type DataLayout, type DataStyle } from './layout.ts';
import { dataModelText, type DataModel, type Level } from './model.ts';

export interface DataRenderOptions {
  /** Overrides the model's `page` setting. */
  page?: PageSize;
  /** Fonts for all text; see {@link needsUnicodeFont} for when they are needed. */
  fonts?: FontFiles;
  style?: Partial<DataStyle>;
}

export interface DataRenderResult {
  pdf: Uint8Array<ArrayBuffer>;
  layouts: DataLayout[];
}

const LEVEL_NAMES: Record<Level, string> = { ER: 'ENTITY-RELATIONSHIP', KB: 'KEY-BASED', FA: 'FULLY ATTRIBUTED' };

/** Lays out every view of the data model and renders them as pages of one PDF. */
export async function renderIdef1x(model: DataModel, options: DataRenderOptions = {}): Promise<DataRenderResult> {
  if (!options.fonts && !fitsWinAnsi(dataModelText(model))) {
    throw new Error('the model contains characters the built-in PDF fonts cannot show; pass a Unicode font in `fonts`');
  }
  const { meta, views } = model;
  const style: DataStyle = { ...DEFAULT_DATA_STYLE, ...options.style };
  const title = meta.title ?? views[0]!.name;
  const sheet = new Sheet({
    page: options.page ?? meta.page,
    fonts: options.fonts,
    meta,
    title,
    subject: `IDEF1X model: ${title.replace(/\n/g, ' ')}`,
    lineGap: style.lineGap,
  });

  const layouts = views.map((view, i) => {
    // The purpose and viewpoint are those of the whole model, so the first page has them.
    const area = i === 0 ? sheet.areaAbove(sheet.statements()) : sheet.area;
    const layout = layoutView(view, { measure: sheet.measure, width: area.w, height: area.h, level: meta.level, style });
    const node = `V${i + 1}`;
    sheet.addPage(
      { node, title: view.name, number: i + 1, total: views.length, cell: (cell) => drawLevel(sheet, meta.level, cell) },
      node,
      `${node}  ${view.name.replace(/\n/g, ' ')}`,
    );
    if (i === 0) sheet.drawNotes(sheet.statements());
    const { doc } = sheet;
    doc.save();
    doc.translate(area.x, area.y).scale(layout.scale);
    drawView(sheet, layout, style);
    doc.restore();
    return layout;
  });
  return { pdf: await sheet.finish(), layouts };
}

/** The last header cell: how much of the model the view shows. IDEF0 has its context there. */
function drawLevel(sheet: Sheet, level: Level, cell: Rect): void {
  const name = LEVEL_NAMES[level];
  sheet.line('LEVEL:', cell.x + 3, cell.y + 8, 5.5, true);
  sheet.line(name, cell.x + (cell.w - sheet.measure(name, 8, true)) / 2, cell.y + 31, 8, true);
}

function drawView(sheet: Sheet, layout: DataLayout, style: DataStyle): void {
  const { doc } = sheet;
  doc.lineJoin('miter').lineCap('butt').strokeColor('black').fillColor('black');
  const line = (points: readonly Pt[]) => {
    doc.moveTo(points[0]!.x, points[0]!.y);
    for (const p of points.slice(1)) doc.lineTo(p.x, p.y);
    doc.stroke();
  };

  for (const r of layout.relations) {
    doc.lineWidth(0.9);
    if (r.dashed) doc.dash(4.5, { space: 3 });
    line(r.path);
    doc.undash();
    for (const dot of r.dots) doc.circle(dot.x, dot.y, 3).fill('black');
    if (r.diamond) {
      const [end, next] = [r.path[0]!, r.path[1]!];
      const { x, y } = r.diamond;
      const [dx, dy] = end.y === next.y ? [5, 3.6] : [3.6, 5];
      doc.lineWidth(0.8).polygon([x - dx, y], [x, y - dy], [x + dx, y], [x, y + dy]).fillAndStroke('white', 'black');
      doc.fillColor('black');
    }
  }

  for (const c of layout.categories) {
    doc.lineWidth(0.9);
    line(c.stem);
    for (const path of c.paths) line(path);
    for (const bar of c.bars) line(bar);
    doc.circle(c.circle.x, c.circle.y, 6).fillAndStroke('white', 'black');
    doc.fillColor('black');
    if (c.discriminator) sheet.block(c.discriminator);
  }

  for (const e of layout.entities) {
    const { x, y, w, h } = e.rect;
    doc.lineWidth(1.2);
    if (e.entity.dependent) doc.roundedRect(x, y, w, h, style.radius);
    else doc.rect(x, y, w, h);
    doc.fillAndStroke('white', 'black');
    doc.fillColor('black').lineWidth(0.8);
    if (e.divider !== undefined) line([{ x, y: e.divider }, { x: x + w, y: e.divider }]);
    sheet.block(e.name);
    for (const a of e.attributes) sheet.block(a);
  }

  for (const r of layout.relations) {
    sheet.block(r.label);
    for (const c of r.cardinalities) sheet.block(c);
  }
}
