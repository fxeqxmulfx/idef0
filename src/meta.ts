/** The settings at the top of a model file, which IDEF0 and IDEF1X models share. */
import type { MetaDecl } from './ast.ts';
import { error, type Diagnostic } from './diagnostics.ts';
import { closest, normalizeLabel } from './util.ts';

export type Status = 'working' | 'draft' | 'recommended' | 'publication';
export const STATUSES: readonly Status[] = ['working', 'draft', 'recommended', 'publication'];

export type PageSize = 'A4' | 'A3' | 'letter' | 'tabloid';
export const PAGE_SIZES: readonly PageSize[] = ['A4', 'A3', 'letter', 'tabloid'];

/** Page sizes in points, landscape (IDEF forms are landscape). */
export const PAGE_POINTS: Record<PageSize, [number, number]> = {
  A4: [841.89, 595.28],
  A3: [1190.55, 841.89],
  letter: [792, 612],
  tabloid: [1224, 792],
};

export interface Meta {
  title?: string;
  author?: string;
  project?: string;
  /** Short name of the model, which starts its node references: `MFG` in `MFG/A21`. */
  abbreviation?: string;
  date?: string;
  rev?: string;
  status: Status;
  purpose?: string;
  viewpoint?: string;
  page: PageSize;
  /** Path to a TrueType/OpenType font used for all text. */
  font?: string;
}

export const META_KEYS: readonly string[] = [
  'title',
  'author',
  'project',
  'abbreviation',
  'date',
  'rev',
  'status',
  'purpose',
  'viewpoint',
  'page',
  'font',
];

export function buildMeta(decls: readonly MetaDecl[], errors: Diagnostic[]): Meta {
  const meta: Meta = { status: 'working', page: 'A4' };
  const seen = new Set<string>();
  for (const m of decls) {
    if (seen.has(m.key)) {
      errors.push(error(`'${m.key}' is set more than once`, m.keySpan));
      continue;
    }
    seen.add(m.key);
    const value = m.value.trim();
    switch (m.key) {
      case 'status': {
        const status = STATUSES.find((s) => s === value.toLowerCase());
        if (status) meta.status = status;
        else {
          const guess = closest(value, STATUSES);
          errors.push(
            error(`unknown status "${value}"`, m.valueSpan, `use one of: ${STATUSES.join(', ')}${guess ? ` (did you mean '${guess}'?)` : ''}`),
          );
        }
        break;
      }
      case 'page': {
        const page = PAGE_SIZES.find((p) => p.toLowerCase() === value.toLowerCase());
        if (page) meta.page = page;
        else errors.push(error(`unknown page size "${value}"`, m.valueSpan, `use one of: ${PAGE_SIZES.join(', ')}`));
        break;
      }
      case 'title':
      case 'author':
      case 'project':
      case 'abbreviation':
      case 'date':
      case 'rev':
      case 'purpose':
      case 'viewpoint':
      case 'font':
        meta[m.key] = m.key === 'font' ? value : normalizeLabel(m.value);
        break;
      default:
        errors.push(error(`unknown setting '${m.key}'`, m.keySpan));
    }
  }
  return meta;
}

/** The text of the settings that the form shows. */
export function metaText(meta: Meta): string[] {
  return Object.entries(meta).flatMap(([key, value]) => (key !== 'font' && typeof value === 'string' ? [value] : []));
}
