/** The cardinalities of a relation, wherever it comes from: source text or code. */
import { closest } from '../util.ts';
import { RELATION_KINDS, type RelationDecl } from './ast.ts';

const END = /^(?:[PZ]|\d+(?:-\d+)?)$/;

/** `P`, `Z`, `3` or `2-5`; two of them with a slash give both ends of a many-to-many relation. */
export const CARDINALITY = /^(?:[PZ]|\d+(?:-\d+)?)(?:\/(?:[PZ]|\d+(?:-\d+)?))?$/i;

/** Sets the cardinality written as `text`: the end at the child, and after a slash the other one. */
export function setCardinality(decl: RelationDecl, text: string): void {
  const [child, parent] = text.toUpperCase().split('/');
  decl.cardinality = child;
  if (parent !== undefined) decl.parentCardinality = parent;
}

/** What is wrong with the kind and cardinalities of a relation, if anything. */
export function relationProblem(decl: RelationDecl): { message: string; hint: string } | undefined {
  if (!RELATION_KINDS.includes(decl.kind)) {
    const guess = closest(decl.kind, RELATION_KINDS);
    return { message: `unknown kind of relation "${decl.kind}"`, hint: guess ? `did you mean "${guess}"?` : `use one of: ${RELATION_KINDS.join(', ')}` };
  }
  for (const end of [decl.cardinality, decl.parentCardinality]) {
    if (end === undefined) continue;
    if (!END.test(end)) return { message: `"${end}" is not a cardinality`, hint: 'use P (one or more), Z (zero or one), a number, or a range such as 2-5' };
    const [low, high] = end.split('-').map(Number);
    if (high !== undefined && low! >= high) return { message: `the range ${end} is empty`, hint: 'write the smaller number first, as in 2-5' };
    if (low === 0 && high === undefined) return { message: 'a cardinality of 0 allows no instances', hint: 'Z means zero or one' };
  }
  if (decl.parentCardinality !== undefined && decl.kind !== 'many-to-many') {
    return { message: 'only a many-to-many relation has a cardinality at both ends', hint: `write the one at the child: ${decl.cardinality}` };
  }
  return undefined;
}
