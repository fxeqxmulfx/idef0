/**
 * The library for Node: everything in the browser build, plus fonts found on disk and PDFs
 * returned as Buffers.
 */
import type { DocumentAst } from './ast.ts';
import { check, checkIdef1x, renderIdef1x as renderData, renderPdf as render } from './browser.ts';
import type { Diagnostic } from './diagnostics.ts';
import { findFonts, type FontOptions } from './fonts.ts';
import type { DataModelAst } from './idef1x/ast.ts';
import type { DataLayout } from './idef1x/layout.ts';
import type { DataModel } from './idef1x/model.ts';
import type { DataRenderOptions } from './idef1x/pdf.ts';
import type { DiagramLayout } from './layout.ts';
import type { Model } from './model.ts';
import type { RenderOptions } from './pdf.ts';

export * from './browser.ts';
export { findFonts, type FontOptions } from './fonts.ts';

export interface PdfOptions extends Omit<RenderOptions, 'fonts'>, FontOptions {}

export interface PdfResult {
  pdf: Buffer;
  layouts: DiagramLayout[];
}

export interface CompileResult extends PdfResult {
  model: Model;
  warnings: Diagnostic[];
}

/**
 * Lays out every diagram of the model and renders them as pages of one PDF. Text that the
 * built-in Helvetica cannot show gets a Unicode font found on the system.
 */
export async function renderPdf(model: Model, options: PdfOptions = {}): Promise<PdfResult> {
  const { pdf, layouts } = await render(model, { page: options.page, style: options.style, fonts: findFonts(model, options) });
  return { pdf: toBuffer(pdf), layouts };
}

function toBuffer(pdf: Uint8Array<ArrayBuffer>): Buffer {
  return Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength);
}

/**
 * Compiles IDEF0 DSL source (or an AST built with the TypeScript API) to a PDF with one page
 * per diagram. Throws {@link Idef0Error} if the source is invalid.
 */
export async function compile(source: string | DocumentAst, options: PdfOptions = {}): Promise<CompileResult> {
  const { model, warnings } = check(source);
  const { pdf, layouts } = await renderPdf(model, options);
  return { pdf, model, layouts, warnings };
}

export interface DataPdfOptions extends Omit<DataRenderOptions, 'fonts'>, FontOptions {}

export interface DataPdfResult {
  pdf: Buffer;
  layouts: DataLayout[];
}

export interface Idef1xResult extends DataPdfResult {
  model: DataModel;
  warnings: Diagnostic[];
}

/** Lays out every view of a data model and renders them as pages of one PDF; see {@link renderPdf}. */
export async function renderIdef1x(model: DataModel, options: DataPdfOptions = {}): Promise<DataPdfResult> {
  const { pdf, layouts } = await renderData(model, { page: options.page, style: options.style, fonts: findFonts(model, options) });
  return { pdf: toBuffer(pdf), layouts };
}

/**
 * Compiles an IDEF1X data model, as source or as an AST, to a PDF with one page per view.
 * Throws {@link Idef0Error} if the source is invalid.
 */
export async function compileIdef1x(source: string | DataModelAst, options: DataPdfOptions = {}): Promise<Idef1xResult> {
  const { model, warnings } = checkIdef1x(source);
  const { pdf, layouts } = await renderIdef1x(model, options);
  return { pdf, model, layouts, warnings };
}
