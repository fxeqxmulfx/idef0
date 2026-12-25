/**
 * Bundles: arrows made up of others. `bundle "Papers" of "Order", "Drawing"` lets the arrow
 * "Papers" fork into its parts, and the parts join into "Papers", on any diagram of the model.
 */
import type { BundleDecl } from './ast.ts';
import { error, type Diagnostic, type Span } from './diagnostics.ts';
import { flatLabel, labelKey, normalizeLabel } from './util.ts';

export interface Bundle {
  label: string;
  key: string;
  /** The labels it consists of, in order. */
  parts: { label: string; key: string; span?: Span }[];
  span?: Span;
}

export class Bundles {
  /** By the key of the whole. */
  readonly all = new Map<string, Bundle>();
  /** The keys of the bundles a label is directly part of. */
  private readonly wholes = new Map<string, string[]>();

  constructor(decls: readonly BundleDecl[], errors: Diagnostic[]) {
    for (const decl of decls) this.add(decl, errors);
  }

  private add(decl: BundleDecl, errors: Diagnostic[]): void {
    const label = normalizeLabel(decl.whole.text);
    const key = labelKey(label);
    const { span } = decl.whole;
    if (key === '') {
      errors.push(error('empty label for a bundle', span));
      return;
    }
    if (this.all.has(key)) {
      errors.push(error(`the bundle "${flatLabel(label)}" is declared twice`, span, 'list all its parts in one place'));
      return;
    }
    const bundle: Bundle = { label, key, parts: [], span };
    for (const part of decl.parts) {
      const p = { label: normalizeLabel(part.text), key: labelKey(part.text), span: part.span };
      if (p.key === '') {
        errors.push(error(`empty label for a part of "${flatLabel(label)}"`, p.span));
      } else if (bundle.parts.some((o) => o.key === p.key)) {
        errors.push(error(`"${flatLabel(p.label)}" is listed twice in the bundle "${flatLabel(label)}"`, p.span));
      } else if (p.key === key || this.contains(p.key, key)) {
        errors.push(error(`the bundle "${flatLabel(label)}" cannot contain itself`, p.span, p.key === key ? undefined : `"${flatLabel(p.label)}" already contains "${flatLabel(label)}"`));
      } else {
        bundle.parts.push(p);
      }
    }
    this.all.set(key, bundle);
    for (const p of bundle.parts) this.wholes.set(p.key, [...(this.wholes.get(p.key) ?? []), key]);
  }

  partsOf(key: string): readonly string[] {
    return this.all.get(key)?.parts.map((p) => p.key) ?? [];
  }

  /** Whether the bundle `whole` contains `part`, directly or inside another bundle. */
  contains(whole: string, part: string): boolean {
    return this.partsOf(whole).some((p) => p === part || this.contains(p, part));
  }

  /** Whether an arrow with one label can branch from, or join, one with the other. */
  related(a: string, b: string): boolean {
    return a === b || this.contains(a, b) || this.contains(b, a);
  }

  /** How deep the bundles inside a label go: 0 without parts. A whole ranks above all its parts. */
  rank(key: string): number {
    return Math.max(0, ...this.partsOf(key).map((p) => this.rank(p) + 1));
  }

  /** The nearest labels below `key` that satisfy `has`, and whether they make up all of it. */
  nearestParts(key: string, has: (key: string) => boolean): { found: string[]; missing: string[] } {
    const found: string[] = [];
    const missing: string[] = [];
    for (const p of this.partsOf(key)) {
      if (has(p)) {
        found.push(p);
        continue;
      }
      const inner = this.nearestParts(p, has);
      found.push(...inner.found);
      if (inner.found.length === 0) missing.push(p);
      else missing.push(...inner.missing);
    }
    return { found: [...new Set(found)], missing: [...new Set(missing)] };
  }

  /** The nearest bundles around `key` that satisfy `has`: all of them at the first level with any. */
  nearestWholes(key: string, has: (key: string) => boolean): string[] {
    let level = this.wholes.get(key) ?? [];
    while (level.length > 0) {
      const found = level.filter(has);
      if (found.length > 0) return [...new Set(found)];
      level = level.flatMap((k) => this.wholes.get(k) ?? []);
    }
    return [];
  }

  /** The label of a part or whole as the declarations write it. */
  labelOf(key: string): string {
    const whole = this.all.get(key);
    if (whole) return flatLabel(whole.label);
    for (const b of this.all.values()) for (const p of b.parts) if (p.key === key) return flatLabel(p.label);
    return key;
  }
}
