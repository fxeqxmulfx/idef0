/** Writing a model back as DSL text, in either language, e.g. to save a model built in code. */
import type { ActivityDecl, BundleDecl, DocumentAst, MetaDecl, NoteDecl } from './ast.ts';
import type { AttributeDecl, CategoryDecl, DataModelAst, EntityDecl, RelationDecl, ViewDecl } from './idef1x/ast.ts';

/** Writes a model as DSL source: an IDEF0 model as `.idef0`, an IDEF1X model as `.idef1x`. */
export function toSource(doc: DocumentAst | DataModelAst): string {
  const blocks = [settings(doc.meta), ...('entities' in doc ? dataBlocks(doc) : [(doc.bundles ?? []).map(bundleLine), ...doc.activities.map((a) => activityLines(a, ''))])];
  const text = blocks.filter((lines) => lines.length > 0).map((lines) => lines.join('\n'));
  return `${text.join('\n\n')}\n`;
}

function quote(text: string): string {
  const escaped = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n|\r/g, '\\n').replace(/\t/g, ' ');
  return `"${escaped}"`;
}

/** Settings whose values read better as bare words when they are one. */
const BARE = new Set(['status', 'page', 'level']);

function settings(meta: readonly MetaDecl[]): string[] {
  const width = Math.max(0, ...meta.map((m) => m.key.length));
  return meta.map((m) => `${m.key.padEnd(width)} ${BARE.has(m.key) && /^[A-Za-z0-9]+$/.test(m.value) ? m.value : quote(m.value)}`);
}

// -- IDEF0 --------------------------------------------------------------------------------------

const names = (list: readonly { text: string }[]) => list.map((n) => quote(n.text)).join(', ');

function bundleLine(b: BundleDecl): string {
  return `bundle ${quote(b.whole.text)} of ${names(b.parts)}`;
}

/** Notes after an arrow or a call. */
const attached = (notes: readonly NoteDecl[] = []) => notes.map((n) => ` (note ${quote(n.text)})`).join('');

function activityLines(a: ActivityDecl, indent: string): string[] {
  const head = `${indent}activity ${a.node ? `${a.node} ` : ''}${quote(a.name)}`;
  const { calls = [], notes = [] } = a;
  const own = a.icoms.length + calls.length + notes.length;
  if (own === 0 && a.children.length === 0) return [head];
  const out = [`${head} {`];
  const width = Math.max(...a.icoms.map((d) => d.role.length), own > a.icoms.length ? 4 : 0);
  // Arrows keep their order; a run of one role shares a line.
  for (let i = 0; i < a.icoms.length; ) {
    const role = a.icoms[i]!.role;
    const run: string[] = [];
    for (; i < a.icoms.length && a.icoms[i]!.role === role; i++) {
      const d = a.icoms[i]!;
      run.push((d.tunneled ? `(${quote(d.label)})` : quote(d.label)) + attached(d.notes));
    }
    out.push(`${indent}  ${role.padEnd(width)} ${run.join(', ')}`);
  }
  for (const c of calls) out.push(`${indent}  ${'call'.padEnd(width)} ${names(c.references)}${attached(c.notes)}`);
  for (const n of notes) out.push(`${indent}  ${'note'.padEnd(width)} ${quote(n.text)}`);
  for (const child of a.children) {
    if (own > 0 || child !== a.children[0]) out.push('');
    out.push(...activityLines(child, `${indent}  `));
  }
  out.push(`${indent}}`);
  return out;
}

// -- IDEF1X -------------------------------------------------------------------------------------

function dataBlocks(doc: DataModelAst): string[][] {
  return [...doc.entities.map(entityLines), doc.relations.map(relationLine), doc.categories.map(categoryLine), doc.views.map(viewLine)];
}

function entityLines(e: EntityDecl): string[] {
  const head = `entity ${quote(e.name.text)}`;
  const lists = ([['key', e.key], ['attribute', e.attributes]] as const).filter(([, list]) => list.length > 0);
  if (lists.length === 0) return [head];
  const width = Math.max(...lists.map(([word]) => word.length));
  return [`${head} {`, ...lists.map(([word, list]) => `  ${word.padEnd(width)} ${list.map(attributeSource).join(', ')}`), '}'];
}

function attributeSource(a: AttributeDecl): string {
  const marks = [...(a.optional ? ['O'] : []), ...(a.foreign ? ['FK'] : []), ...a.alternate.map((n) => `AK${n}`)];
  return [quote(a.name), ...marks.map((m) => `(${m})`)].join(' ');
}

function relationLine(r: RelationDecl): string {
  const out = ['relation', quote(r.parent.text), quote(r.phrase.text), quote(r.child.text)];
  if (r.kind !== 'mandatory') out.push(r.kind);
  if (r.cardinality) out.push(r.parentCardinality ? `${r.cardinality}/${r.parentCardinality}` : r.cardinality);
  if (r.roles.length > 0) out.push('role', r.roles.map((x) => `${quote(x.attribute.text)} as ${quote(x.role.text)}`).join(', '));
  return out.join(' ');
}

function categoryLine(c: CategoryDecl): string {
  const by = c.discriminator ? ` by ${quote(c.discriminator.text)}` : '';
  return `category ${quote(c.generic.text)}${by} into ${names(c.members)}${c.complete ? ' complete' : ''}`;
}

function viewLine(v: ViewDecl): string {
  return `view ${quote(v.name.text)} shows ${names(v.entities)}`;
}
