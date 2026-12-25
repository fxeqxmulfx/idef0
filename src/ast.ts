import type { Span } from './diagnostics.ts';

/** The four ICOM roles of IDEF0: Input, Control, Output, Mechanism. */
export type Role = 'input' | 'control' | 'output' | 'mechanism';

export const ROLES: readonly Role[] = ['input', 'control', 'output', 'mechanism'];

/** The text of a model note. */
export interface NoteDecl {
  text: string;
  span?: Span;
}

/** One arrow attached to an activity, e.g. `control "Design Specs"`. */
export interface IcomDecl {
  role: Role;
  label: string;
  /** Written in parentheses: `("Weather")`. The arrow is tunneled (not shown on the other level). */
  tunneled: boolean;
  /** Model notes on the arrow where it touches this activity: `"Weather" (note "...")`. */
  notes?: NoteDecl[];
  span?: Span;
}

/** `call "MFG/A21"`: the box that details this activity, or several to choose from. */
export interface CallDecl {
  references: { text: string; span?: Span }[];
  notes?: NoteDecl[];
  /** The keyword, for problems with the call as a whole. */
  span?: Span;
}

export interface ActivityDecl {
  /** Optional explicit node number such as `A12`; checked against the position in the tree. */
  node?: string;
  nodeSpan?: Span;
  name: string;
  nameSpan?: Span;
  icoms: IcomDecl[];
  /** An activity has at most one call arrow; the model checker reports others. */
  calls?: CallDecl[];
  /** Model notes on the box. */
  notes?: NoteDecl[];
  children: ActivityDecl[];
}

/** `bundle "Papers" of "Order", "Drawing"`: an arrow that can fork into, or join from, its parts. */
export interface BundleDecl {
  whole: { text: string; span?: Span };
  parts: { text: string; span?: Span }[];
}

export interface MetaDecl {
  key: string;
  value: string;
  keySpan?: Span;
  valueSpan?: Span;
}

/** A parsed `.idef0` file (or the result of the TypeScript builder API). */
export interface DocumentAst {
  meta: MetaDecl[];
  /** Arrows made up of others, for the whole model. */
  bundles?: BundleDecl[];
  activities: ActivityDecl[];
}
