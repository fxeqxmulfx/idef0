import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { analyze, type ArrowSpec, type End } from '../src/model.ts';
import { parse } from '../src/parser.ts';
import { checkAll, layout } from './diagram-checks.ts';
import { diagnosticsOf, findError } from './helpers.ts';
import { randomModel } from './random-idef0.ts';

const HEAD = 'purpose p viewpoint v bundle "Papers" of "Order", "Drawing"';
const check = (source: string) => analyze(parse(source));
const errorsOf = (source: string) => diagnosticsOf(() => check(source));

const at = (e: End) => `${e.label}@${e.kind === 'box' ? e.box + 1 : e.tunnel ? 'tunnel' : 'frame'}`;
const show = (a: ArrowSpec) => `${a.label}: ${a.sources.map(at).join(' + ')} -> ${a.targets.map(at).join(' + ')}`;

/** The arrows of A0 that touch a bundle or its parts, and the warnings. */
function arrowsOf(top: string, boxes: string[], head = HEAD): { arrows: string[]; warnings: string[] } {
  const body = boxes.map((b, i) => `activity "Do ${i + 1}" { control "Rules"; ${b} }`).join('\n');
  const { model, warnings } = check(`${head} activity "Run" { control "Rules"; ${top}\n${body} }`);
  checkAll(layout(`${head} activity "Run" { control "Rules"; ${top}\n${body} }`).layouts);
  return { arrows: model.diagrams[1]!.arrows.map(show).filter((a) => /Papers|Order|Drawing|Mail/.test(a)), warnings: warnings.map((w) => w.message) };
}

describe('bundles', () => {
  it('fork into the parts that the boxes take, and join from the parts they produce', () => {
    const fork = arrowsOf('input "Papers"; output "x"', ['input "Order"; output "a"', 'mechanism "Drawing"; input "a"; output "b"', 'input "b"; output "x"']);
    assert.deepEqual(fork, { arrows: ['Papers: Papers@frame -> Order@1 + Drawing@2'], warnings: [] });
    const join = arrowsOf('output "Papers"', ['output "Order", "a"', 'input "a"; output "b"', 'input "b"; output "Drawing"']);
    assert.deepEqual(join, { arrows: ['Papers: Order@1 + Drawing@3 -> Papers@frame'], warnings: [] });
    const within = arrowsOf('output "x"', ['output "Papers"', 'input "Drawing"; output "a"', 'input "a"; control "Order"; output "x"']);
    assert.deepEqual(within, { arrows: ['Papers: Papers@1 -> Drawing@2 + Order@3'], warnings: [] });
  });

  it('go whole to the boxes that take the whole', () => {
    const { arrows, warnings } = arrowsOf('input "Papers"; output "x"', ['input "Order"; output "a"', 'input "Papers"; control "a"; output "b"', 'input "b"; output "x"']);
    assert.deepEqual([arrows, warnings], [['Papers: Papers@frame -> Papers@2 + Order@1'], []]);
  });

  it('let a part be used by a box and leave in the bundle as well', () => {
    const { arrows, warnings } = arrowsOf('output "Papers"', ['output "Order"', 'input "Order"; output "a"', 'input "a"; output "Drawing"']);
    assert.deepEqual([arrows, warnings], [['Papers: Order@1 + Drawing@3 -> Papers@frame', 'Order: Order@1 -> Order@2'], []]);
  });

  it('let a boundary arrow go to a box and into a bundle, from one place on the frame', () => {
    const { arrows, warnings } = arrowsOf('input "Order"; output "x"', ['output "Drawing"', 'input "Order"; output "a"', 'input "a"; control "Papers"; output "x"']);
    assert.deepEqual([arrows, warnings], [['Order: Order@frame -> Order@2', 'Papers: Order@frame + Drawing@1 -> Papers@3'], []]);
  });

  it('label every source of a part that several boxes make', () => {
    const { arrows } = arrowsOf('output "Papers"', ['output "Order"', 'output "Order", "a"', 'input "Order", "a"; output "Drawing"']);
    assert.deepEqual(arrows, ['Papers: Order@1 + Order@2 + Drawing@3 -> Papers@frame', 'Order: Order@1 + Order@2 -> Order@3']);
  });

  it('come second to an arrow with the same label', () => {
    // Do 2 gets the order from Do 1, not from the papers.
    const { arrows } = arrowsOf('input "Papers"; output "x"', ['output "Order"', 'input "Order"; output "a"', 'input "a", "Drawing"; output "x"']);
    assert.deepEqual(arrows, ['Order: Order@1 -> Order@2', 'Papers: Papers@frame -> Drawing@3']);
  });

  it('can be inside other bundles', () => {
    const head = `${HEAD} bundle "Mail" of "Papers", "Parcel"`;
    const { arrows, warnings } = arrowsOf('input "Mail"; output "x"', ['input "Order"; output "a"', 'input "a", "Parcel"; output "b"', 'input "b", "Drawing"; output "x"'], head);
    assert.deepEqual([arrows, warnings], [['Mail: Mail@frame -> Order@1 + Parcel@2 + Drawing@3'], []]);
  });

  it('match over several levels, with ICOM codes and tunnels', () => {
    const source = `${HEAD}
      activity "Run" { input "Papers", ("Letters"); control "Rules"; output "x"
        activity "One" { input "Papers"; control "Rules"; output "a"
          activity "In" { input "Order"; control "Rules"; output "c" }
          activity "Mid" { input "c"; control "Drawing"; output "d" }
          activity "Out" { input "d"; control "Rules"; output "a" }
        }
        activity "Two" { input "a"; control "Rules", ("Drawing"); output "b" }
        activity "Three" { input "b"; control "Rules"; output "x" }
      }`;
    const { layouts, model } = layout(source);
    checkAll(layouts);
    assert.deepEqual(model.diagrams[2]!.arrows.map(show).filter((a) => a.startsWith('Papers')), ['Papers: Papers@frame -> Order@1 + Drawing@2']);
    // The parts are found on the diagram below, so the parentheses do not mean "left out".
    assert.ok(model.diagrams[1]!.arrows.every((a) => a.targets.every((t) => !t.tunnel)));
  });

  it('warn about parts that get lost, and about labels that look mistyped', () => {
    const lost = arrowsOf('input "Papers"; output "x"', ['input "Order"; output "a"', 'input "a"; output "b"', 'input "b"; output "x", ("Drawing")']);
    assert.deepEqual(lost.warnings, ['"Papers" in A0 forks into its parts, but nothing there takes "Drawing"']);
    const missing = arrowsOf('output "Papers"', ['output "Order"', 'input "Order"; output "a"', 'input "a"; output ("b")'], `${HEAD}, "Stamp"`);
    assert.deepEqual(missing.warnings, ['"Papers" in A0 joins from its parts, but nothing there provides "Drawing" or "Stamp"']);
    const produced = arrowsOf('output "Papers"', ['output "Order"', 'input "Order"; mechanism ("Drawing"); output "a"', 'input "a"; output ("b")']);
    assert.deepEqual(produced.warnings, ['"Papers" in A0 joins from its parts, but nothing there provides "Drawing"']);
    const { warnings } = check(`purpose p viewpoint v bundle "Papres" of "Order" bundle "Papers" of "Ordre" activity A { input "Papers"; control c; output o
      activity B { input "Papers"; control c; output d } activity C { input d; control c; output e } activity D { input e; control "Order"; output o } }`.replace('control "Order"', 'control c, ("Order")'));
    assert.deepEqual(warnings.map((w) => [w.message, w.hint]), [
      ['no arrow is called "Papres", so its bundle has no effect', 'did you mean "Papers"?'],
      ['no arrow is called "Ordre", which is a part of "Papers"', 'did you mean "Order"?'],
    ]);
  });

  it('reject contradictions', () => {
    const TOP = 'activity A { control c; output o }';
    findError(errorsOf(`bundle a of b bundle A of d ${TOP}`), 'the bundle "A" is declared twice');
    findError(errorsOf(`bundle a of b, B ${TOP}`), '"B" is listed twice in the bundle "a"');
    findError(errorsOf(`bundle a of a ${TOP}`), 'the bundle "a" cannot contain itself');
    assert.match(findError(errorsOf(`bundle a of b bundle b of d bundle d of a ${TOP}`), 'the bundle "d" cannot contain itself').hint ?? '', /"a" already contains "d"/);
    findError(errorsOf(`bundle "" of b ${TOP}`), 'empty label for a bundle');
    // Without a bundle, the hint offers one.
    const d = findError(errorsOf('activity A { input "Papers"; control c; output o activity B { input "Order"; control c; output o } }'), 'none of its sub-activities uses it');
    assert.match(d.hint ?? '', /bundle "Papers" of/);
  });
});

describe('random models with bundles, calls and notes', () => {
  // Seeds 1 to 1000 ran clean. The last four here have lines of the same part that meet right before a box.
  for (const seeds of [[1, 2, 3, 4, 5, 6, 7, 8], [9, 10, 11, 12, 13, 14, 15, 16], [17, 18, 19, 20, 21, 22, 23, 24], [129, 322, 553, 942]]) {
    it(`seeds ${seeds.join(', ')}`, () => {
      for (const seed of seeds) {
        const { layouts } = layout(randomModel(seed));
        try {
          checkAll(layouts);
        } catch (e) {
          throw new Error(`seed ${seed}: ${(e as Error).message}`);
        }
      }
    });
  }
});
