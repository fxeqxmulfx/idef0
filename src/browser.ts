/**
 * The library without Node: parsing, checks, layout and PDF rendering. It runs in browsers.
 * There is no file system to find fonts on, so a model with text beyond Western European
 * scripts needs a Unicode font passed in as bytes; see {@link needsUnicodeFont}.
 */
import * as pdfkit from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import type { DocumentAst } from './ast.ts';
import type { Diagnostic } from './diagnostics.ts';
import type { DiagramLayout } from './layout.ts';
import { analyze, type Model } from './model.ts';
import { parse } from './parser.ts';
import { renderPdf, type RenderOptions } from './pdf.ts';
import type { DataModelAst } from './idef1x/ast.ts';
import type { DataLayout } from './idef1x/layout.ts';
import { analyzeIdef1x, type DataModel } from './idef1x/model.ts';
import { parseIdef1x } from './idef1x/parser.ts';
import { renderIdef1x, type DataRenderOptions } from './idef1x/pdf.ts';

// pdfkit's browser build has no files to read the built-in fonts' metrics from, so they are
// registered here. Its Node build loads them itself and has no such function.
(pdfkit as unknown as { registerStdFonts?: (...fonts: object[]) => void }).registerStdFonts?.(Helvetica, HelveticaBold);

export type { ActivityDecl, BundleDecl, CallDecl, DocumentAst, IcomDecl, MetaDecl, NoteDecl, Role } from './ast.ts';
export { activity, bundle, model, tunnel, withNote, type Arrow, type CallTarget, type Icoms, type Noted, type Settings, type TunneledArrow } from './builder.ts';
export { formatDiagnostic, Idef0Error, type Diagnostic, type Span } from './diagnostics.ts';
export {
  DEFAULT_STYLE,
  layoutDiagram,
  layoutModel,
  type ArrowLabel,
  type ArrowLayout,
  type CallLayout,
  type DiagramLayout,
  type LayoutOptions,
  type LayoutStyle,
  type ModelLayoutOptions,
  type NoteMark,
} from './layout.ts';
export { PAGE_POINTS, PAGE_SIZES, type PageSize } from './meta.ts';
export { analyze, type Activity, type ArrowSpec, type Call, type DiagramSpec, type Model, type NoteSpec } from './model.ts';
export { notationOf, type Notation } from './notation.ts';
export { parse } from './parser.ts';
export { needsUnicodeFont, renderPdf, type RenderOptions, type RenderResult } from './pdf.ts';
export { toSource } from './source.ts';
export type { FontFiles, FontSource } from './text.ts';

export type { AttributeDecl, CategoryDecl, DataModelAst, EntityDecl, Named, RelationDecl, RelationKind, RoleDecl, ViewDecl } from './idef1x/ast.ts';
export {
  attribute,
  category,
  dataModel,
  entity,
  relation,
  view,
  type AttributeLike,
  type AttributeMarks,
  type CardinalityEnd,
  type CategoryOptions,
  type DataModelParts,
  type DataSettings,
  type EntityAttributes,
  type RelationOptions,
} from './idef1x/builder.ts';
export { DEFAULT_DATA_STYLE, layoutView, type DataLayout, type DataLayoutOptions, type DataStyle } from './idef1x/layout.ts';
export { analyzeIdef1x, type Attribute, type Category, type DataModel, type DataView, type Entity, type Level, type Relation } from './idef1x/model.ts';
export { parseIdef1x } from './idef1x/parser.ts';
export { renderIdef1x, type DataRenderOptions, type DataRenderResult } from './idef1x/pdf.ts';

export interface CompileResult {
  pdf: Uint8Array<ArrayBuffer>;
  model: Model;
  layouts: DiagramLayout[];
  warnings: Diagnostic[];
}

/**
 * Compiles IDEF0 DSL source (or an AST built with the TypeScript API) to a PDF with one page
 * per diagram. Throws {@link Idef0Error} if the source is invalid.
 */
export async function compile(source: string | DocumentAst, options: RenderOptions = {}): Promise<CompileResult> {
  const { model, warnings } = check(source);
  const { pdf, layouts } = await renderPdf(model, options);
  return { pdf, model, layouts, warnings };
}

/** Parses and checks a model without rendering it. Throws {@link Idef0Error} if it is invalid. */
export function check(source: string | DocumentAst): { model: Model; warnings: Diagnostic[] } {
  return analyze(typeof source === 'string' ? parse(source) : source);
}

export interface Idef1xResult {
  pdf: Uint8Array<ArrayBuffer>;
  model: DataModel;
  layouts: DataLayout[];
  warnings: Diagnostic[];
}

/**
 * Compiles an IDEF1X data model, as source or as an AST, to a PDF with one page per view.
 * Throws {@link Idef0Error} if the source is invalid.
 */
export async function compileIdef1x(source: string | DataModelAst, options: DataRenderOptions = {}): Promise<Idef1xResult> {
  const { model, warnings } = checkIdef1x(source);
  const { pdf, layouts } = await renderIdef1x(model, options);
  return { pdf, model, layouts, warnings };
}

/** Parses and checks a data model without rendering it. Throws {@link Idef0Error} if it is invalid. */
export function checkIdef1x(source: string | DataModelAst): { model: DataModel; warnings: Diagnostic[] } {
  return analyzeIdef1x(typeof source === 'string' ? parseIdef1x(source) : source);
}
