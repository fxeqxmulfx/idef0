/** Telling the two languages apart. */
import { Idef0Error } from './diagnostics.ts';
import { tokenize, type Token } from './lexer.ts';
import { META_KEYS } from './meta.ts';

export type Notation = 'idef0' | 'idef1x';

/** Words that start a statement at the top level of an IDEF0 model. */
export const ACTIVITY_KEYWORDS: readonly string[] = ['activity', 'function'];
/** The word that starts the other statement of an IDEF0 model. */
export const BUNDLE_KEYWORD = 'bundle';
/** The same as {@link ACTIVITY_KEYWORDS} for an IDEF1X model. */
export const DATA_KEYWORDS: readonly string[] = ['entity', 'relation', 'relationship', 'category', 'view'];

/**
 * Which language a source is written in, from the first statement that only one of them has: an
 * activity or bundle, or an entity, relation, category, view or level. Undefined if there is none yet.
 */
export function notationOf(source: string): Notation | undefined {
  let depth = 0;
  const tokens = tokensOf(source);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.kind === '{') depth++;
    else if (t.kind === '}') depth--;
    if (t.kind !== 'word' || depth > 0) continue;
    if (ACTIVITY_KEYWORDS.includes(t.text) || t.text === BUNDLE_KEYWORD) return 'idef0';
    if (DATA_KEYWORDS.includes(t.text) || t.text === 'level') return 'idef1x';
    // The value of a setting can be any word.
    if (META_KEYS.includes(t.text)) i++;
  }
  return undefined;
}

/** The tokens up to the first one that is malformed. */
function tokensOf(source: string): Token[] {
  try {
    return tokenize(source);
  } catch (e) {
    const span = e instanceof Idef0Error ? e.diagnostics[0]?.span : undefined;
    if (!span) throw e;
    return tokensOf(source.slice(0, span.offset));
  }
}
