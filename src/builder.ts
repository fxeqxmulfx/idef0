/**
 * Building IDEF0 models in TypeScript instead of the text DSL. `idef1x/builder.ts` does the same for
 * data models, and `source.ts` writes either back as text.
 *
 *     const doc = model(
 *       { title: 'Tea', status: 'draft' },
 *       activity('Make Tea', { input: ['Water', 'Tea Leaves'], control: 'Recipe', output: 'Cup of Tea', mechanism: 'Kettle' }, [
 *         activity('Boil Water', { input: 'Water', control: 'Recipe', output: 'Hot Water', mechanism: 'Kettle' }),
 *         activity('Steep', { input: ['Hot Water', 'Tea Leaves'], control: ['Recipe', tunnel('Taste')], output: 'Brewed Tea', mechanism: 'Kettle' }),
 *         activity('Serve', { input: 'Brewed Tea', control: 'Recipe', output: 'Cup of Tea', mechanism: 'Kettle' }),
 *       ]),
 *     );
 *     const { pdf } = await compile(doc);
 */
import { ROLES, type ActivityDecl, type BundleDecl, type DocumentAst, type IcomDecl, type MetaDecl } from './ast.ts';
import type { PageSize, Status } from './meta.ts';

/** A tunneled arrow, made with {@link tunnel}. */
export interface TunneledArrow {
  readonly tunneled: string;
}

/** Something with model notes, made with {@link withNote}. */
export interface Noted<T> {
  readonly noted: T;
  readonly notes: readonly string[];
}

/** An arrow label, or a tunneled arrow; either can have model notes. */
export type Arrow = string | TunneledArrow | Noted<string | TunneledArrow>;

/** The box a call arrow leads to, such as `MFG/A21`, or several boxes to choose from. */
export type CallTarget = string | readonly string[];

/** One arrow or several, per ICOM role, and what else an activity has. */
export interface Icoms {
  input?: Arrow | readonly Arrow[];
  control?: Arrow | readonly Arrow[];
  output?: Arrow | readonly Arrow[];
  mechanism?: Arrow | readonly Arrow[];
  /** A call arrow: the box that details this activity, instead of sub-activities. */
  call?: CallTarget | Noted<CallTarget>;
  /** Model notes on the box. */
  note?: string | readonly string[];
}

/** Model settings, as at the top of an `.idef0` file. */
export interface Settings {
  title?: string;
  author?: string;
  project?: string;
  /** Short name of the model, shown before the node number: `MFG` in `MFG/A21`. */
  abbreviation?: string;
  date?: string;
  rev?: string;
  status?: Status;
  purpose?: string;
  viewpoint?: string;
  page?: PageSize;
  /** TrueType or OpenType font file for all text. */
  font?: string;
}

/**
 * Marks an arrow as tunneled, like `("Label")` in the DSL. On a decomposed activity, the arrow is
 * left out of its decomposition; on a sub-activity, it comes from (or goes) outside the parent.
 */
export function tunnel(label: string): TunneledArrow {
  return { tunneled: label };
}

/**
 * Attaches a model note to an arrow or a call, like `(note "...")` in the DSL. The note gets a
 * number on the diagram, and its text is written below: `output: withNote('Offcuts', 'Sold as firewood')`.
 */
export function withNote<T extends string | TunneledArrow | readonly string[]>(on: T | Noted<T>, ...notes: string[]): Noted<T> {
  const before = isNoted<T>(on) ? on : { noted: on, notes: [] };
  return { noted: before.noted, notes: [...before.notes, ...notes] };
}

const isNoted = <T>(value: unknown): value is Noted<T> => typeof value === 'object' && value !== null && 'noted' in value;

/** Splits what may have notes into the thing itself and its notes, as declarations have them. */
function splitNotes<T>(value: T | Noted<T>): { on: T; notes?: { text: string }[] } {
  return isNoted<T>(value) ? { on: value.noted, notes: value.notes.map((text) => ({ text })) } : { on: value };
}

/** An activity (a box), its arrows and its sub-activities. A `\n` in a label forces a line break. */
export function activity(name: string, icoms: Icoms = {}, children: readonly ActivityDecl[] = []): ActivityDecl {
  const decls: IcomDecl[] = [];
  for (const role of ROLES) {
    const value = icoms[role];
    const list: readonly Arrow[] = value === undefined ? [] : typeof value === 'string' || 'tunneled' in value || 'noted' in value ? [value] : value;
    for (const a of list) {
      const { on, ...notes } = splitNotes<string | TunneledArrow>(a);
      decls.push(typeof on === 'string' ? { role, label: on, tunneled: false, ...notes } : { role, label: on.tunneled, tunneled: true, ...notes });
    }
  }
  const decl: ActivityDecl = { name, icoms: decls, children: [...children] };
  if (icoms.call !== undefined) {
    const { on, ...notes } = splitNotes<CallTarget>(icoms.call);
    decl.calls = [{ references: (typeof on === 'string' ? [on] : on).map((text) => ({ text })), ...notes }];
  }
  if (icoms.note !== undefined) decl.notes = (typeof icoms.note === 'string' ? [icoms.note] : icoms.note).map((text) => ({ text }));
  return decl;
}

/**
 * An arrow made up of others: `bundle('Papers', ['Order', 'Drawing'])`. On any diagram, "Papers"
 * can fork into its parts, and the parts can join into "Papers".
 */
export function bundle(whole: string, parts: string | readonly string[]): BundleDecl {
  return { whole: { text: whole }, parts: (typeof parts === 'string' ? [parts] : parts).map((text) => ({ text })) };
}

/** A whole model: its settings, its top activity (A0) and its bundles. Compile it with `compile()`. */
export function model(settings: Settings, top: ActivityDecl, bundles: readonly BundleDecl[] = []): DocumentAst {
  return { meta: metaDecls(settings), ...(bundles.length > 0 ? { bundles: [...bundles] } : {}), activities: [top] };
}

/** The settings as declarations, in the order they are given. */
export function metaDecls(settings: Settings): MetaDecl[] {
  return Object.entries(settings)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({ key, value: String(value) }));
}
