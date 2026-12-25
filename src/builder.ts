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
import { ROLES, type ActivityDecl, type DocumentAst, type IcomDecl, type MetaDecl } from './ast.ts';
import type { PageSize, Status } from './meta.ts';

/** A tunneled arrow, made with {@link tunnel}. */
export interface TunneledArrow {
  readonly tunneled: string;
}

/** An arrow label, or a tunneled arrow. */
export type Arrow = string | TunneledArrow;

/** One arrow or several, per ICOM role. */
export interface Icoms {
  input?: Arrow | readonly Arrow[];
  control?: Arrow | readonly Arrow[];
  output?: Arrow | readonly Arrow[];
  mechanism?: Arrow | readonly Arrow[];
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

/** An activity (a box), its arrows and its sub-activities. A `\n` in a label forces a line break. */
export function activity(name: string, icoms: Icoms = {}, children: readonly ActivityDecl[] = []): ActivityDecl {
  const decls: IcomDecl[] = [];
  for (const role of ROLES) {
    const value = icoms[role];
    const list: readonly Arrow[] = value === undefined ? [] : typeof value === 'string' || 'tunneled' in value ? [value] : value;
    for (const a of list) {
      decls.push(typeof a === 'string' ? { role, label: a, tunneled: false } : { role, label: a.tunneled, tunneled: true });
    }
  }
  return { name, icoms: decls, children: [...children] };
}

/** A whole model: its settings and its top activity (A0). Compile it with `compile()`. */
export function model(settings: Settings, top: ActivityDecl): DocumentAst {
  return { meta: metaDecls(settings), activities: [top] };
}

/** The settings as declarations, in the order they are given. */
export function metaDecls(settings: Settings): MetaDecl[] {
  return Object.entries(settings)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({ key, value: String(value) }));
}
