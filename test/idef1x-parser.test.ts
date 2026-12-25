import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseIdef1x } from '../src/idef1x/parser.ts';
import { notationOf } from '../src/notation.ts';
import { parse } from '../src/parser.ts';
import { diagnosticsOf } from './helpers.ts';

const only = (source: string) => {
  const [d] = diagnosticsOf(() => parseIdef1x(source));
  return d!;
};

describe('IDEF1X parser', () => {
  it('parses entities, attributes and their marks', () => {
    const [e] = parseIdef1x('entity Customer { key customer-no; attribute "name" (O) (AK2), "email" (AK1, AK2), phone (o), "x" (AK) }').entities;
    assert.equal(e!.name.text, 'Customer');
    assert.deepEqual(e!.key.map((a) => a.name), ['customer-no']);
    assert.deepEqual(
      e!.attributes.map((a) => [a.name, a.optional, a.foreign, a.alternate]),
      [
        ['name', true, false, [2]],
        ['email', false, false, [1, 2]],
        ['phone', true, false, []],
        ['x', false, false, [1]],
      ],
    );
  });

  it('parses relations: kind, cardinality and role names in any order', () => {
    const [plain, full, many] = parseIdef1x(`
      relation Customer places Order
      relation Order "consists of" "Order Line" P role order-no as parent-no, "a b" as "c d" identifying
      relationship A meets B many-to-many 2-5/z`).relations;
    assert.deepEqual([plain!.parent.text, plain!.phrase.text, plain!.child.text, plain!.kind, plain!.cardinality], ['Customer', 'places', 'Order', 'mandatory', undefined]);
    assert.deepEqual([full!.kind, full!.cardinality], ['identifying', 'P']);
    assert.deepEqual(full!.roles.map((r) => [r.attribute.text, r.role.text]), [['order-no', 'parent-no'], ['a b', 'c d']]);
    assert.deepEqual([many!.kind, many!.cardinality, many!.parentCardinality], ['many-to-many', '2-5', 'Z']);
  });

  it('parses categories and views', () => {
    const doc = parseIdef1x('category Party by party-type into Person, "Company" complete\ncategory A into B\nview "People" shows Party, Person');
    assert.deepEqual(
      doc.categories.map((c) => [c.generic.text, c.discriminator?.text, c.members.map((m) => m.text), c.complete]),
      [
        ['Party', 'party-type', ['Person', 'Company'], true],
        ['A', undefined, ['B'], false],
      ],
    );
    assert.deepEqual(doc.views.map((v) => [v.name.text, v.entities.map((e) => e.text)]), [['People', ['Party', 'Person']]]);
  });

  it('notices a relation without its phrase, instead of taking the next statement for a name', () => {
    const d = only('relation Customer Order\nentity Customer { key a }');
    assert.match(d.message, /expected the child entity, found 'entity'/);
    assert.match(d.hint ?? '', /relation "Customer" "places" "Order"/);
    assert.equal(d.span?.line, 2);
  });

  it('explains what is wrong', () => {
    const cases: [string, RegExp, RegExp?][] = [
      ['entty Customer', /expected a setting .*found 'entty'/, /did you mean 'entity'/],
      ['relation A b C identifing', /found 'identifing'/, /did you mean 'identifying'/],
      ['entity A { atribute x }', /expected key or attribute, found 'atribute'/, /did you mean 'attribute'/],
      ['entity A { attribute "x" "y" }', /found string "y"/, /separate several attributes with commas/],
      ['entity A { key "x"', /missing '}' to close entity "A"/],
      ['key x', /'key' must be inside an entity/],
      ['entity A { attribute x (PK) }', /expected FK, O or AK1 .*found 'PK'/],
      ['entity A { attribute x (O }', /expected '\)' after O/],
      ['relation A b C identifying optional', /cannot be both identifying and optional/],
      ['relation A b C P Z', /two cardinalities, P and Z/],
      ['relation A b C P/P', /only a many-to-many relation/, /write the one at the child: P/],
      ['relation A b C 5-2', /range 5-2 is empty/],
      ['relation A b C 0', /cardinality of 0/],
      ['relation A b C role x y', /expected 'as' after "x"/],
      ['category A by b C', /expected 'into' after the discriminator "b"/],
      ['view V A', /expected 'shows' after the view name "V"/],
      ['entity A { key x }\nactivity "B"', /'activity' belongs to IDEF0/],
    ];
    for (const [source, message, hint] of cases) {
      const d = only(source);
      assert.match(d.message, message, source);
      if (hint) assert.match(d.hint ?? '', hint, source);
    }
  });
});

describe('notationOf', () => {
  it('goes by the first statement that only one language has', () => {
    assert.equal(notationOf('title "entity"\nactivity "A"'), 'idef0');
    assert.equal(notationOf('title x\nbundle "Papers" of entity'), 'idef0');
    assert.equal(notationOf('title entity\n# activity\nfunction A { input entity }'), 'idef0');
    assert.equal(notationOf('title activity\nentity "A" { key x }'), 'idef1x');
    assert.equal(notationOf('level ER'), 'idef1x');
    assert.equal(notationOf('entty A { key x }\nrelation A b C'), 'idef1x');
  });

  it('does not need a source without mistakes, or any statement at all', () => {
    assert.equal(notationOf('entity "A" { key "x }'), 'idef1x');
    assert.equal(notationOf('title "unfinished\nentity A'), undefined);
    assert.equal(notationOf('title "A"'), undefined);
    assert.equal(notationOf(''), undefined);
  });

  it('is what the IDEF0 parser agrees with', () => {
    const [d] = diagnosticsOf(() => parse('activity "A" { output "b" }\nentity "C"'));
    assert.match(d!.message, /'entity' belongs to IDEF1X/);
    assert.match(diagnosticsOf(() => parse('entiti "C"'))[0]!.hint ?? '', /did you mean 'entity'/);
  });
});
