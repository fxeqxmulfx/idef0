import type { ActivityDecl, DocumentAst, NoteDecl, Role } from './ast.ts';
import { Bundles, type Bundle } from './bundles.ts';
import { error, Idef0Error, warning, type Diagnostic, type Span } from './diagnostics.ts';
import { buildMeta, type Meta } from './meta.ts';
import { closest, flatLabel, labelKey, normalizeLabel } from './util.ts';

/** An arrow attachment on an activity box. */
export interface Icom {
  role: Role;
  /** Display text; may contain explicit line breaks. */
  label: string;
  /** Matching key: two ICOMs are the same arrow when their keys are equal. */
  key: string;
  tunneled: boolean;
  /** Model notes on the arrow where it touches the box. */
  notes: string[];
  span?: Span;
  owner: Activity;
}

/** A call arrow: another box, here or in another model, details this one. */
export interface Call {
  /** Node references as written, such as `MFG/A21`. With several, a note says when each applies. */
  references: string[];
  notes: string[];
  span?: Span;
}

export interface Activity {
  /** Node number: A0, A1, A12, ... */
  node: string;
  /** Box number shown in the corner of the box: "0" for A0, otherwise the last digit. */
  number: string;
  name: string;
  span?: Span;
  icoms: Icom[];
  call?: Call;
  /** Model notes on the box. */
  notes: string[];
  children: Activity[];
  parent: Activity | null;
}

export type FrameSide = 'left' | 'top' | 'right' | 'bottom';

/** What an arrow carries at one of its ends. The ends differ where a bundle forks into its parts or joins from them. */
interface Content {
  label: string;
  /** How deep the bundles inside the label go. Of the two ends of an arrow, the part ranks lower. */
  rank: number;
}

/** Arrow end attached to a box side. `tunnel` = parentheses at the box end (not shown on the box's decomposition). */
export interface BoxEnd extends Content {
  kind: 'box';
  box: number;
  role: Role;
  icom: Icom;
  tunnel: boolean;
}

/**
 * Arrow end on the diagram frame (a boundary arrow).
 * `parentIcom` links it to the parent box's arrow (for the ICOM code); `tunnel` = parentheses at the frame end.
 */
export interface FrameEnd extends Content {
  kind: 'frame';
  side: FrameSide;
  parentIcom: Icom | null;
  tunnel: boolean;
}

export type End = BoxEnd | FrameEnd;

/**
 * One arrow on a diagram. Several sources = join, several targets = fork; every source connects to
 * every target. Two arrows can share a source, when one of them joins it with others.
 */
export interface ArrowSpec {
  id: number;
  /** The label of the whole, if some ends have only a part of it. */
  label: string;
  sources: End[];
  targets: End[];
}

/** A model note of a diagram, and what it is about: boxes, their arrows or their call arrows. */
export interface NoteSpec {
  /** From 1, on each diagram. */
  number: number;
  text: string;
  places: { box: number; on: 'box' | 'call' | Icom }[];
}

export interface DiagramSpec {
  /** "A-0" for the context diagram, otherwise the node number of the activity being detailed. */
  node: string;
  kind: 'context' | 'decomposition';
  /** The activity this diagram details. */
  activity: Activity;
  boxes: Activity[];
  arrows: ArrowSpec[];
  notes: NoteSpec[];
}

export interface Model {
  meta: Meta;
  top: Activity;
  /** All diagrams in node-tree order: A-0, A0, A1, A11, ..., A2, ... */
  diagrams: DiagramSpec[];
}

export interface AnalysisResult {
  model: Model;
  warnings: Diagnostic[];
}

const ROLE_SIDE: Record<Role, FrameSide> = { input: 'left', control: 'top', output: 'right', mechanism: 'bottom' };
const ROLE_KEYWORD: Record<Role, string> = { input: 'input', control: 'control', output: 'output', mechanism: 'mechanism' };

export function roleSide(role: Role): FrameSide {
  return ROLE_SIDE[role];
}

const isConsumer = (role: Role) => role !== 'output';

function article(role: Role): string {
  return role === 'input' || role === 'output' ? 'an' : 'a';
}

/**
 * Checks a parsed document against the IDEF0 rules and builds the diagrams.
 * Throws {@link Idef0Error} (with all problems found) if the model is inconsistent.
 */
export function analyze(doc: DocumentAst): AnalysisResult {
  const errors: Diagnostic[] = [];
  const warnings: Diagnostic[] = [];
  const meta = buildMeta(doc.meta, errors);

  const topDecl = doc.activities[0];
  if (!topDecl) {
    throw new Idef0Error([
      error('the model has no activity', undefined, 'add the top activity: activity "Make Product" { input ... output ... }'),
    ]);
  }
  for (const extra of doc.activities.slice(1)) {
    errors.push(
      error(
        `an IDEF0 model has exactly one top activity (A0), but "${extra.name}" is a second one`,
        extra.nameSpan,
        `nest it inside "${topDecl.name}" to make it a sub-activity`,
      ),
    );
  }

  const missing = (['purpose', 'viewpoint'] as const).filter((key) => !meta[key]);
  if (missing.length > 0) {
    warnings.push(
      warning(
        `the model has no ${missing.join(' and no ')}; IDEF0 requires a purpose and a viewpoint on the A-0 diagram`,
        undefined,
        `for example: ${missing.map((key) => (key === 'purpose' ? 'purpose "Show where delays come from"' : 'viewpoint "Workshop manager"')).join(' and ')}`,
      ),
    );
  }

  const bundles = new Bundles(doc.bundles ?? [], errors);
  const top = buildActivity(topDecl, null, 'A0', errors, warnings);
  if (top.children.length === 0) {
    warnings.push(warning(`A0 "${top.name}" is not decomposed; IDEF0 requires an A0 diagram with 3 to 6 activities`, topDecl.nameSpan));
  }
  checkNames(top, warnings);
  checkCalls(top, meta, errors, warnings);
  const unused = checkBundles(bundles, top, warnings);
  const diagrams: DiagramSpec[] = [buildContext(top, bundles)];
  const visit = (a: Activity) => {
    if (a.children.length === 0) return;
    diagrams.push(buildDecomposition(a, bundles, unused, errors, warnings));
    a.children.forEach(visit);
  };
  visit(top);

  if (errors.length > 0) throw new Idef0Error([...errors, ...warnings]);
  return { model: { meta, top, diagrams }, warnings };
}

function buildActivity(
  decl: ActivityDecl,
  parent: Activity | null,
  node: string,
  errors: Diagnostic[],
  warnings: Diagnostic[],
): Activity {
  const activity: Activity = {
    node,
    number: node === 'A0' ? '0' : node.slice(-1),
    name: normalizeLabel(decl.name),
    span: decl.nameSpan,
    icoms: [],
    notes: [],
    children: [],
    parent,
  };
  const who = `${node} "${activity.name}"`;

  if (activity.name === '') errors.push(error('activity name is empty', decl.nameSpan));
  if (decl.node !== undefined && decl.node !== node) {
    errors.push(
      error(
        `activity "${activity.name}" is numbered ${decl.node}, but its position in the tree makes it ${node}`,
        decl.nodeSpan,
        'node numbers follow nesting and order; remove the number or move the activity',
      ),
    );
  }

  const notesOf = (notes: readonly NoteDecl[] = []): string[] =>
    notes.flatMap((n) => {
      const text = flatLabel(n.text);
      if (text === '') errors.push(error(`empty note on ${who}`, n.span));
      return text === '' ? [] : [text];
    });
  activity.notes = notesOf(decl.notes);
  const [call, second] = decl.calls ?? [];
  if (second) errors.push(error(`${who} has two call arrows; a box has at most one`, second.span, 'if it calls one of several boxes, list them in one call: call "MFG/A2", "MFG/A3" (note "...")'));
  if (call) {
    activity.call = { references: call.references.map((r) => flatLabel(r.text)), notes: notesOf(call.notes), span: call.references[0]?.span ?? call.span };
    if (decl.children.length > 0) {
      errors.push(error(`${who} has a call arrow, so another box details it; it cannot have sub-activities as well`, activity.call.span, 'remove the call, or the sub-activities'));
    }
  }

  // ICOMs: reject duplicates and arrows that would enter the box on two sides.
  const byKey = new Map<string, typeof activity.icoms>();
  for (const d of decl.icoms) {
    const label = normalizeLabel(d.label);
    if (label === '') {
      errors.push(error(`empty ${d.role} label on ${who}`, d.span));
      continue;
    }
    const icom = { role: d.role, label, key: labelKey(label), tunneled: d.tunneled, notes: notesOf(d.notes), span: d.span, owner: activity };
    const same = byKey.get(icom.key) ?? [];
    const clash = same.find((o) => o.role === icom.role || (isConsumer(o.role) && isConsumer(icom.role)));
    if (clash) {
      const message =
        clash.role === icom.role
          ? `"${label}" is listed twice as ${article(icom.role)} ${icom.role} of ${who}`
          : `"${label}" is both ${article(clash.role)} ${clash.role} and ${article(icom.role)} ${icom.role} of ${who}`;
      errors.push(error(message, d.span, 'an arrow attaches to one side of a box only'));
      continue;
    }
    if (same.length > 0) {
      warnings.push(
        warning(
          `"${label}" is both consumed and produced by ${who}; it will be drawn as a feedback loop into the same box`,
          d.span,
          'if these are different things, give them different labels (e.g. "Draft" and "Reviewed Draft")',
        ),
      );
    }
    same.push(icom);
    byKey.set(icom.key, same);
    activity.icoms.push(icom);
  }

  if (!activity.icoms.some((i) => i.role === 'output')) {
    warnings.push(warning(`${who} has no output; every IDEF0 activity should produce at least one`, decl.nameSpan));
  }
  if (!activity.icoms.some((i) => i.role === 'control')) {
    warnings.push(warning(`${who} has no control; every IDEF0 activity should have at least one`, decl.nameSpan));
  }

  const count = decl.children.length;
  if (count > 9) {
    errors.push(error(`${who} has ${count} sub-activities; at most 9 can be numbered`, decl.nameSpan, 'IDEF0 requires 3 to 6 boxes per diagram'));
  } else if (count > 0 && (count < 3 || count > 6)) {
    warnings.push(warning(`${who} is decomposed into ${count} ${count === 1 ? 'activity' : 'activities'}; IDEF0 requires 3 to 6`, decl.nameSpan));
  }
  decl.children.forEach((child, k) => {
    const childNode = node === 'A0' ? `A${k + 1}` : `${node}${k + 1}`;
    activity.children.push(buildActivity(child, activity, childNode, errors, warnings));
  });
  return activity;
}

/** Words that say nothing as a whole name or label (FIPS 183: 3.3.3 rule 15, 3.2.2.3 rule 5). */
const EMPTY_WORDS = new Set(['function', 'activity', 'process', 'input', 'output', 'control', 'mechanism', 'call']);

/** Warns about names and labels that say nothing, and about boxes of one diagram with the same name. */
function checkNames(top: Activity, warnings: Diagnostic[]): void {
  const reported = new Set<string>();
  const visit = (a: Activity) => {
    if (EMPTY_WORDS.has(labelKey(a.name))) {
      warnings.push(warning(`${a.node} is only called "${a.name}", which IDEF0 does not allow as a name`, a.span, 'say what the activity does, with a verb phrase such as "Bake Bread"'));
    }
    for (const icom of a.icoms) {
      // An arrow appears at every box it touches; once is enough.
      if (!EMPTY_WORDS.has(icom.key) || reported.has(icom.key)) continue;
      reported.add(icom.key);
      warnings.push(warning(`an arrow of ${a.node} is only called "${icom.label}", which IDEF0 does not allow as a label`, icom.span, 'say what the arrow carries, with a noun phrase such as "Fresh Bread"'));
    }
    const first = new Map<string, Activity>();
    for (const child of a.children) {
      const key = labelKey(child.name);
      const same = first.get(key);
      if (same && key !== '') {
        warnings.push(warning(`${same.node} and ${child.node} are both called "${flatLabel(child.name)}"; names on one diagram should differ`, child.span, 'say how the two activities differ'));
      } else {
        first.set(key, child);
      }
      visit(child);
    }
  };
  visit(top);
}

/** `A21`, `A2.1` (box 1 on diagram A2) or either of them after the name of a model and a slash. */
const REFERENCE = /^(?:(.+)\/)?A(0|[1-9]+)(?:\.([1-9]))?$/;

/** Checks where call arrows lead, as far as that is in this model. */
function checkCalls(top: Activity, meta: Meta, errors: Diagnostic[], warnings: Diagnostic[]): void {
  const byNode = new Map<string, Activity>();
  const collect = (a: Activity) => {
    byNode.set(a.node, a);
    a.children.forEach(collect);
  };
  collect(top);

  /** The node a reference names in this model; undefined for other models and malformed references. */
  const localNode = (reference: string): string | undefined => {
    const m = REFERENCE.exec(reference);
    if (!m || (m[1] !== undefined && labelKey(m[1]) !== labelKey(meta.abbreviation ?? ''))) return undefined;
    return m[3] ? `A${m[2] === '0' ? '' : m[2]}${m[3]}` : `A${m[2]}`;
  };
  const calledBy = (a: Activity): Activity[] => (a.call?.references ?? []).flatMap((r) => byNode.get(localNode(r) ?? '') ?? []);
  /** Whether the detail of `a` has `goal` in it. */
  const leadsTo = (a: Activity, goal: Activity, seen = new Set<Activity>()): boolean => {
    if (a === goal) return true;
    if (seen.has(a)) return false;
    seen.add(a);
    return [...a.children, ...calledBy(a)].some((next) => leadsTo(next, goal, seen));
  };
  const arrowsOf = (a: Activity) => a.icoms.map((i) => `${i.role} ${i.key}`).sort().join('\n');

  for (const a of byNode.values()) {
    if (!a.call) continue;
    const { references, notes, span } = a.call;
    for (const reference of references) {
      const node = localNode(reference);
      if (node === undefined) {
        if (!REFERENCE.test(reference)) {
          errors.push(error(`${a.node} calls "${reference}", which is not a node reference`, span, 'write the number of the box, after the name of its model if that is another one: call "MFG/A21"'));
        }
        continue;
      }
      const called = byNode.get(node);
      if (!called) {
        errors.push(error(`${a.node} calls ${node}, but this model has no ${node}`, span, `to call a box of another model, put the name of the model before it: call "MFG/${node}"`));
      } else if (called === a) {
        errors.push(error(`${a.node} calls itself`, span, 'call the box that details it'));
      } else if (leadsTo(called, a)) {
        errors.push(error(`${a.node} calls ${node}, whose detail leads back to ${a.node}`, span, 'call a box that does not contain or call this one'));
      } else {
        if (called.children.length === 0 && !called.call) {
          warnings.push(warning(`${a.node} calls ${node}, which is not decomposed and so gives no detail`, span, `decompose ${node}, or remove the call`));
        }
        if (references.length === 1 && notes.length === 0 && arrowsOf(a) !== arrowsOf(called)) {
          warnings.push(
            warning(`${a.node} calls ${node}, but their arrows differ; IDEF0 requires a model note that relates them`, span, `for example: call "${reference}" (note "The ${flatLabel((a.icoms[0] ?? called.icoms[0])!.label)} here is the ... there")`),
          );
        }
      }
    }
    if (references.length > 1 && notes.length === 0) {
      warnings.push(warning(`${a.node} calls one of ${references.length} boxes; IDEF0 requires a model note that says when it calls which`, span, `add it after the call: call "${references[0]}", "${references[1]}" (note "...")`));
    }
  }
}

/**
 * Warns about bundles that no arrow is called, and about parts that look like a mistyped label.
 * (A part that no box takes by itself is fine.) Returns the keys of the parts it reported, so that
 * the diagrams need not report them again.
 */
function checkBundles(bundles: Bundles, top: Activity, warnings: Diagnostic[]): Set<string> {
  const labels = new Map<string, string>();
  const visit = (a: Activity) => {
    for (const i of a.icoms) if (!labels.has(i.key)) labels.set(i.key, flatLabel(i.label));
    a.children.forEach(visit);
  };
  visit(top);
  const declared = [...bundles.all.values()];
  /** The label that `key` is probably a misspelling of. The other labels in its bundle are not. */
  const guess = (key: string, bundle: Bundle) => {
    const k = closest(key, [...labels.keys()].filter((l) => l !== bundle.key && !bundle.parts.some((p) => p.key === l)));
    return k === undefined ? undefined : `did you mean "${labels.get(k)}"?`;
  };
  const unused = new Set<string>();
  for (const b of declared) {
    const inner = declared.some((o) => o.parts.some((p) => p.key === b.key));
    if (!labels.has(b.key) && !inner) {
      warnings.push(warning(`no arrow is called "${flatLabel(b.label)}", so its bundle has no effect`, b.span, guess(b.key, b)));
      continue;
    }
    for (const p of b.parts) {
      if (labels.has(p.key) || bundles.all.has(p.key) || unused.has(p.key)) continue;
      const hint = guess(p.key, b);
      if (hint === undefined) continue;
      unused.add(p.key);
      warnings.push(warning(`no arrow is called "${flatLabel(p.label)}", which is a part of "${flatLabel(b.label)}"`, p.span, hint));
    }
  }
  return unused;
}

/** Does the decomposition of the ICOM's owner pick this arrow, a part of it or a bundle with it up? */
function connectsDown(icom: Icom, bundles: Bundles): boolean {
  return icom.owner.children.some((c) =>
    c.icoms.some((o) => (icom.role === 'output' ? o.role === 'output' : isConsumer(o.role)) && bundles.related(o.key, icom.key)),
  );
}

/** Parentheses at the box end: the arrow is deliberately left out of the box's decomposition. */
function boxEndTunnel(icom: Icom, bundles: Bundles): boolean {
  return icom.tunneled && icom.owner.children.length > 0 && !connectsDown(icom, bundles);
}

function buildContext(top: Activity, bundles: Bundles): DiagramSpec {
  const arrows: ArrowSpec[] = top.icoms.map((icom, id) => {
    const { label, role } = icom;
    const content = { label, rank: bundles.rank(icom.key) };
    const box: BoxEnd = { kind: 'box', box: 0, role, icom, tunnel: boxEndTunnel(icom, bundles), ...content };
    const frame: FrameEnd = { kind: 'frame', side: ROLE_SIDE[role], parentIcom: null, tunnel: false, ...content };
    return role === 'output' ? { id, label, sources: [box], targets: [frame] } : { id, label, sources: [frame], targets: [box] };
  });
  return { node: 'A-0', kind: 'context', activity: top, boxes: [top], arrows, notes: collectNotes([top]) };
}

/** Numbers the notes of a diagram. The same text in several places is one note. */
function collectNotes(boxes: readonly Activity[]): NoteSpec[] {
  const notes = new Map<string, NoteSpec>();
  const add = (texts: readonly string[], place: NoteSpec['places'][number]) => {
    for (const text of texts) {
      const note = notes.get(text) ?? { number: notes.size + 1, text, places: [] };
      notes.set(text, note);
      note.places.push(place);
    }
  };
  boxes.forEach((activity, box) => {
    add(activity.notes, { box, on: 'box' });
    for (const icom of activity.icoms) add(icom.notes, { box, on: icom });
    add(activity.call?.notes ?? [], { box, on: 'call' });
  });
  return [...notes.values()];
}

/** The arrow ends of one label on a diagram. */
interface Group {
  key: string;
  label: string;
  /** Where the parent's arrow comes in, or an arrow tunneled in from outside. */
  frameSource?: FrameEnd;
  boxSources: BoxEnd[];
  frameTarget?: FrameEnd;
  boxTargets: BoxEnd[];
  icoms: Icom[];
}

/**
 * Targets of one label that get their arrow from the same labels: those on boxes, or the one on the
 * frame. (An arrow never goes from frame to frame.)
 */
interface Demand {
  group: Group;
  targets: End[];
  onFrame: boolean;
  /** Usually the label itself; otherwise its parts, or bundles it is in. */
  from: Set<string>;
}

function buildDecomposition(parent: Activity, bundles: Bundles, unusedParts: ReadonlySet<string>, errors: Diagnostic[], warnings: Diagnostic[]): DiagramSpec {
  const groups = new Map<string, Group>();
  const group = (icom: Icom): Group => {
    let g = groups.get(icom.key);
    if (!g) {
      g = { key: icom.key, label: icom.label, boxSources: [], boxTargets: [], icoms: [] };
      groups.set(icom.key, g);
    }
    g.icoms.push(icom);
    return g;
  };
  const contentOf = (g: Group) => ({ label: g.label, rank: bundles.rank(g.key) });

  for (const icom of parent.icoms) {
    const g = group(icom);
    const end: FrameEnd = { kind: 'frame', side: ROLE_SIDE[icom.role], parentIcom: icom, tunnel: false, ...contentOf(g) };
    if (icom.role === 'output') g.frameTarget = end;
    else g.frameSource = end;
  }
  parent.children.forEach((child, box) => {
    for (const icom of child.icoms) {
      const g = group(icom);
      const end: BoxEnd = { kind: 'box', box, role: icom.role, icom, tunnel: boxEndTunnel(icom, bundles), ...contentOf(g) };
      if (icom.role === 'output') g.boxSources.push(end);
      else g.boxTargets.push(end);
    }
  });

  // Labels available as sources / targets, for "did you mean" hints.
  const producible = [...groups.values()].filter((g) => g.frameSource || g.boxSources.length > 0).map((g) => g.key);
  const consumable = [...groups.values()].filter((g) => g.frameTarget || g.boxTargets.length > 0).map((g) => g.key);
  const p = `${parent.node} "${parent.name}"`;
  /** The label of the arrow with the closest key, as written, for "did you mean" hints. */
  const guessFrom = (key: string, keys: string[]) => {
    const k = closest(key, keys.filter((other) => other !== key));
    return k === undefined ? undefined : flatLabel(groups.get(k)!.label);
  };

  // Which labels each target gets its arrow from: its own, or else its parts or a bundle with it.
  const demands: Demand[] = [];
  for (const g of groups.values()) {
    if (g.frameTarget) demands.push({ group: g, targets: [g.frameTarget], onFrame: true, from: new Set() });
    if (g.boxTargets.length > 0) demands.push({ group: g, targets: g.boxTargets, onFrame: false, from: new Set() });
  }
  const incomplete = new Set<Group>();
  for (const d of demands) {
    const { key } = d.group;
    const supplies = (k: string) => (groups.get(k)?.boxSources.length ?? 0) > 0 || (!d.onFrame && groups.get(k)?.frameSource !== undefined);
    if (supplies(key)) {
      d.from.add(key);
      continue;
    }
    const parts = bundles.nearestParts(key, supplies);
    const wholes = bundles.nearestWholes(key, supplies);
    const joins = parts.found.length > 0 && (parts.missing.length === 0 || wholes.length === 0);
    for (const k of joins ? parts.found : wholes) d.from.add(k);
    const missing = parts.missing.filter((k) => !unusedParts.has(k));
    if (joins && missing.length > 0 && !incomplete.has(d.group)) {
      incomplete.add(d.group);
      warnings.push(warning(`"${flatLabel(d.group.label)}" in ${parent.node} joins from its parts, but nothing there provides ${quoteAll(missing, bundles)}`, d.group.icoms[0]!.span, 'output it from a sub-activity, or take it out of the bundle'));
    }
  }
  // A source nobody takes under its own label can still go to a bundle with it, or to its parts.
  const isUsed = (key: string, fromFrame: boolean) => demands.some((d) => d.from.has(key) && !(fromFrame && d.onFrame));
  for (const g of groups.values()) {
    for (const fromFrame of [true, false]) {
      if (fromFrame ? !g.frameSource : g.boxSources.length === 0) continue;
      if (isUsed(g.key, fromFrame)) continue;
      const takes = (k: string) => demands.some((d) => d.group.key === k && !(fromFrame && d.onFrame));
      const wholes = bundles.nearestWholes(g.key, takes);
      for (const k of wholes.length > 0 ? wholes : bundles.nearestParts(g.key, takes).found) {
        const takers = demands.filter((d) => d.group.key === k && !(fromFrame && d.onFrame));
        // Better out of the diagram than back into a box that already has a source.
        for (const d of takers.some((t) => t.onFrame) ? takers.filter((t) => t.onFrame) : takers) d.from.add(g.key);
      }
    }
  }

  for (const [key, g] of groups) {
    // The parent's own arrows must be picked up by some child (or be tunneled).
    if (g.frameSource && !isUsed(key, true)) {
      const icom = g.frameSource.parentIcom!;
      if (!icom.tunneled) {
        const guess = guessFrom(key, consumable);
        errors.push(
          error(
            `${p} has ${article(icom.role)} ${icom.role} "${icom.label}", but none of its sub-activities uses it`,
            icom.span,
            guess
              ? `did you mean "${guess}"?`
              : `use it in a sub-activity, tunnel it with ${ROLE_KEYWORD[icom.role]} ("${icom.label}") to leave it out of ${parent.node}'s decomposition, or name its parts: bundle "${icom.label}" of ...`,
          ),
        );
      }
      g.frameSource = undefined;
    }
    const frameDemand = demands.find((d) => d.group === g && d.onFrame);
    if (frameDemand && frameDemand.from.size === 0) {
      const icom = g.frameTarget!.parentIcom!;
      if (!icom.tunneled) {
        const guess = guessFrom(key, producible);
        errors.push(
          error(
            `${p} has output "${icom.label}", but none of its sub-activities produces it`,
            icom.span,
            guess ? `did you mean "${guess}"?` : `add it as an output of a sub-activity, or tunnel it with output ("${icom.label}")`,
          ),
        );
      }
      demands.splice(demands.indexOf(frameDemand), 1);
    }

    // A child consuming something nobody provides: error unless tunneled from outside.
    const boxDemand = demands.find((d) => d.group === g && !d.onFrame);
    if (boxDemand && boxDemand.from.size === 0) {
      const tunneled = g.boxTargets.find((e) => e.icom.tunneled);
      if (tunneled) {
        g.frameSource = { kind: 'frame', side: ROLE_SIDE[tunneled.role], parentIcom: null, tunnel: true, ...contentOf(g) };
        boxDemand.from.add(key);
      } else {
        for (const t of g.boxTargets) {
          const c = t.icom.owner;
          const guess = guessFrom(key, producible);
          errors.push(
            error(
              `${t.icom.role} "${t.icom.label}" of ${c.node} "${c.name}" has no source: no activity in ${parent.node} outputs it, and ${parent.node} does not take it as an input, control or mechanism`,
              t.icom.span,
              guess
                ? `did you mean "${guess}"?`
                : `add it to ${parent.node}, output it from a sibling, or tunnel it with ${ROLE_KEYWORD[t.icom.role]} ("${t.icom.label}")`,
            ),
          );
        }
      }
    }
    // A child producing something nobody uses: error unless tunneled out.
    if (g.boxSources.length > 0 && !isUsed(key, false)) {
      if (g.boxSources.some((e) => e.icom.tunneled)) {
        const out: FrameEnd = { kind: 'frame', side: 'right', parentIcom: null, tunnel: true, ...contentOf(g) };
        demands.push({ group: g, targets: [out], onFrame: true, from: new Set([key]) });
      } else {
        for (const s of g.boxSources) {
          const c = s.icom.owner;
          const guess = guessFrom(key, consumable);
          errors.push(
            error(
              `output "${s.icom.label}" of ${c.node} "${c.name}" goes nowhere: no activity in ${parent.node} uses it and ${parent.node} does not output it`,
              s.icom.span,
              guess
                ? `did you mean "${guess}"?`
                : `use it in a sibling, add it as an output of ${parent.node}, or tunnel it with output ("${s.icom.label}")`,
            ),
          );
        }
      }
    }

    // Matching ignores case, but the diagram can only show one spelling.
    const odd = g.icoms.find((i) => flatLabel(i.label) !== flatLabel(g.label));
    if (odd) {
      warnings.push(
        warning(
          `"${flatLabel(odd.label)}" and "${flatLabel(g.label)}" in ${parent.node} are taken as the same arrow, labelled "${flatLabel(g.label)}"`,
          odd.span,
          'write the label the same way everywhere',
        ),
      );
    }

    // A bundle that only its parts leave: is all of it used?
    if ((g.frameSource || g.boxSources.length > 0) && bundles.partsOf(key).length > 0 && !demands.some((d) => d.group === g && d.from.has(key))) {
      const taken = (k: string) => demands.some((d) => d.group.key === k);
      const { found, missing } = bundles.nearestParts(key, taken);
      const left = missing.filter((k) => !unusedParts.has(k));
      if (found.length > 0 && left.length > 0) {
        warnings.push(warning(`"${flatLabel(g.label)}" in ${parent.node} forks into its parts, but nothing there takes ${quoteAll(left, bundles)}`, g.icoms[0]!.span, 'use it in a sub-activity, or take it out of the bundle'));
      }
    }
  }

  return {
    node: parent.node,
    kind: 'decomposition',
    activity: parent,
    boxes: parent.children,
    arrows: joinArrows([...groups.values()], demands, parent, warnings),
    notes: collectNotes(parent.children),
  };
}

const quoteAll = (keys: readonly string[], bundles: Bundles) => keys.map((k) => `"${bundles.labelOf(k)}"`).join(' or ');

/** Makes one arrow of all targets that get it from the same labels. */
function joinArrows(groups: readonly Group[], demands: readonly Demand[], parent: Activity, warnings: Diagnostic[]): ArrowSpec[] {
  const joined = new Map<string, { from: Group[]; targets: End[] }>();
  for (const g of groups) {
    for (const d of demands) {
      if (d.group !== g || d.from.size === 0) continue;
      const from = groups.filter((s) => d.from.has(s.key));
      const id = from.map((s) => s.key).join('\n');
      const arrow = joined.get(id) ?? { from, targets: [] };
      joined.set(id, arrow);
      arrow.targets.push(...d.targets);
    }
  }

  const arrows: ArrowSpec[] = [];
  for (const { from, targets } of joined.values()) {
    const toBox = targets.some((t) => t.kind === 'box');
    const sourcesOf = (g: Group): End[] => [...(g.frameSource && toBox ? [g.frameSource] : []), ...g.boxSources];
    const sources = from.flatMap(sourcesOf);
    // Only errors leave an arrow without a source, or with nothing but the frame to go to and from.
    if (sources.length === 0) continue;

    const several = from.find((g) => sourcesOf(g).length > 1 && g.boxSources.length > 0);
    if (several && targets.length > 1) {
      warnings.push(
        warning(
          `"${several.label}" in ${parent.node} has ${sourcesOf(several).length} sources and ${targets.length} destinations; every source will be drawn connected to every destination`,
          several.boxSources[0]!.icom.span,
          'if these are different arrows, give them different labels',
        ),
      );
    }
    // The whole is at the one end that all the parts share.
    const whole = [...sources, ...targets].reduce((a, b) => (b.rank > a.rank ? b : a));
    arrows.push({ id: arrows.length, label: whole.label, sources, targets });
  }
  return arrows;
}

/** For each arrow, the first arrow it is drawn with as one, because they share a source. */
export function arrowFamilies(arrows: readonly ArrowSpec[]): number[] {
  const family = arrows.map((_, i) => i);
  arrows.forEach((a, i) => {
    arrows.slice(0, i).forEach((b, j) => {
      if (family[i] === family[j] || !a.sources.some((s) => b.sources.includes(s))) return;
      const [from, to] = [Math.max(family[i]!, family[j]!), Math.min(family[i]!, family[j]!)];
      family.forEach((f, k) => {
        if (f === from) family[k] = to;
      });
    });
  });
  return family;
}
