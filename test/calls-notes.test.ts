import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compile } from '../src/index.ts';
import { analyze } from '../src/model.ts';
import { needsUnicodeFont } from '../src/pdf.ts';
import { parse } from '../src/parser.ts';
import { checkAll, layout } from './diagram-checks.ts';
import { diagnosticsOf, findError, textOf } from './helpers.ts';

const check = (source: string) => analyze(parse(source));
const errorsOf = (source: string) => diagnosticsOf(() => check(source));

/** Three boxes in a row; `extra` goes into each. The second is decomposed. */
const shop = (first = '', second = '', third = '', settings = '') => `
  purpose p viewpoint v ${settings}
  activity "Run Shop" {
    input a; control c; output z
    activity "Plan"  { input a; control c; output b; ${first} }
    activity "Build" { input b; control c; output d; ${second}
      activity "Cut" { input b; control c; output e }
      activity "Glue" { input e; control c; output f }
      activity "Paint" { input f; control c; output d }
    }
    activity "Ship"  { input d; control c; output z; ${third} }
  }`;
const warningsOf = (source: string) => check(source).warnings.map((w) => w.message);

describe('call arrows', () => {
  it('lead to boxes of this model or another one', () => {
    for (const call of ['"MFG/A2"', '"MFG/A21"', '"MFG/A2.1"', '"MFG/A0"', '"Other Shop/A2"']) assert.deepEqual(warningsOf(shop(`call ${call}`)), [], call);
    // Inside the model, with or without its name.
    for (const [call, settings] of [['A2', ''], ['A0.2', ''], ['WS/A2', 'abbreviation WS']] as const) {
      assert.deepEqual(warningsOf(shop('', '', `call "${call}" (note "d is b there")`, settings)), [], call);
    }
    assert.match(findError(errorsOf(shop('call "A7"')), 'A1 calls A7, but this model has no A7').hint ?? '', /call "MFG\/A7"/);
    for (const bad of ['Build', 'MFG', 'A20', 'MFG/', 'A2.0']) findError(errorsOf(shop(`call "${bad}"`)), `A1 calls "${bad}", which is not a node reference`);
  });

  it('replace a decomposition, once', () => {
    findError(errorsOf(shop('', 'call "MFG/A1"')), 'A2 "Build" has a call arrow, so another box details it');
    findError(errorsOf(shop('call "MFG/A1"; call "MFG/A2"')), 'A1 "Plan" has two call arrows');
    findError(errorsOf(shop('call A1')), 'A1 calls itself');
    findError(errorsOf(shop('call A0')), 'A1 calls A0, whose detail leads back to A1');
    const messages = errorsOf(shop('call A3', '', 'call A1')).filter((d) => d.severity === 'error').map((d) => d.message);
    assert.deepEqual(messages, ['A1 calls A3, whose detail leads back to A1', 'A3 calls A1, whose detail leads back to A3']);
  });

  it('need notes where the standard asks for them, and a box with detail', () => {
    assert.deepEqual(warningsOf(shop('call A2')), ['A1 calls A2, but their arrows differ; IDEF0 requires a model note that relates them']);
    assert.deepEqual(warningsOf(shop('call "MFG/A1", "MFG/A2"')), ['A1 calls one of 2 boxes; IDEF0 requires a model note that says when it calls which']);
    assert.deepEqual(warningsOf(shop('call "MFG/A1", "MFG/A2" (note "A2 on Mondays")')), []);
    assert.deepEqual(warningsOf(shop('call A3 (note n)')), ['A1 calls A3, which is not decomposed and so gives no detail']);
  });

  it('point down from the box, next to its mechanisms, without an ICOM code', () => {
    const { layouts } = layout(shop('mechanism ("Clerk"), ("Printer"); call "MFG/A21"').replace('("Clerk"), ("Printer")', '("Clerk", ("Printer"').replace('("Clerk"', '("Clerk")').replace('("Printer"', '("Printer")'));
    checkAll(layouts);
    const [call] = layouts[1]!.calls;
    assert.deepEqual(call!.label!.text.lines, ['MFG/A21']);
    assert.deepEqual([...layouts[1]!.icomCodes].filter(([i]) => i.owner.node === 'A1' && i.role === 'mechanism').map(([, code]) => code), ['M1', 'M2']);
  });
});

describe('model notes', () => {
  it('are numbered on each diagram, the same text once', () => {
    const { model } = check(shop('note "Every day"; note "Every day"', '', '', '').replace('output b;', 'output b (note "On paper");').replace('input a; control c; output z\n', 'input a (note "Every day"); control c; output z; note "Small"\n').replace('output e }', 'output e (note "Every day") }'));
    const notes = model.diagrams.map((d) => [d.node, d.notes.map((n) => `${n.number} ${n.text}: ${n.places.map((p) => (typeof p.on === 'string' ? p.on : p.on.label)).join(', ')}`)]);
    assert.deepEqual(notes, [
      ['A-0', ['1 Small: box', '2 Every day: a']],
      ['A0', ['1 Every day: box, box', '2 On paper: b']],
      ['A2', ['1 Every day: e']],
    ]);
  });

  it('must say something', () => {
    findError(errorsOf(shop('note " "')), 'empty note on A1 "Plan"');
    findError(errorsOf(shop('input x (note "")')), 'empty note on A1 "Plan"');
  });

  it('are marked where they belong and written below the diagram', async () => {
    const source = shop('note "Every day"; call "MFG/A21" (note "Made elsewhere")', '', 'mechanism ("Van") (note "Rented")');
    const { pdf, layouts } = await compile(source);
    checkAll(layouts);
    const a0 = await textOf(pdf, 2);
    const y = (text: string) => (a0.find((t) => t.text === text) ?? assert.fail(`no "${text}"`)).y;
    assert.ok(y('Every day') > y('Made elsewhere') && y('Made elsewhere') > y('Rented') && y('Rented') > y('TITLE:'), 'in order, above the footer');
    assert.ok(a0.some((t) => t.text === 'MFG/A21'));
    assert.equal(a0.filter((t) => t.text === '3').length >= 2, true, 'the number at the arrow and in the list');
    // On A-0 they follow the purpose and viewpoint.
    const context = await textOf((await compile(source.replace('output z\n', 'output z; note "Small"\n'))).pdf, 1);
    const line = (text: string) => context.find((t) => t.text.startsWith(text))!.y;
    assert.ok(line('Viewpoint:') > line('Small'));
  });

  it('make room for long texts without squeezing out the diagram', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `note "Rule ${i}: ${'words that go on '.repeat(12)}"`).join('; ');
    const { layouts } = await compile(shop(long));
    assert.ok(layouts[1]!.height * layouts[1]!.scale > 200);
    checkAll(layouts, { labels: false });
  });

  it('count when choosing a font', () => {
    assert.equal(needsUnicodeFont(check(shop('note "Every day"')).model), false);
    assert.equal(needsUnicodeFont(check(shop('note "Каждый день"')).model), true);
    assert.equal(needsUnicodeFont(check(shop('call "Склад/A2"')).model), true);
  });
});
