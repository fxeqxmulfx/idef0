import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { DataModelAst } from '../src/idef1x/ast.ts';
import { attribute, category, dataModel, entity, relation, view, type RelationOptions } from '../src/idef1x/builder.ts';
import { parseIdef1x } from '../src/idef1x/parser.ts';
import { checkIdef1x, compileIdef1x } from '../src/index.ts';
import { toSource } from '../src/source.ts';
import { diagnosticsOf } from './helpers.ts';

const ORDERS = readFileSync(new URL('../examples/orders.idef1x', import.meta.url), 'utf8');

/** The workshop's orders, built in code. */
const orders = dataModel(
  {
    title: 'Workshop Orders',
    author: 'M. Petrov',
    project: 'Workshop data model',
    date: '2026-12-25',
    rev: '1',
    status: 'draft',
    purpose: 'Show what the workshop records about an order, from the customer to the materials and the payment.',
    viewpoint: 'Workshop manager',
  },
  {
    entities: [
      entity('Customer', { key: 'customer-no', attributes: ['customer-name', attribute('email', { alternateKey: 1 }), attribute('phone', { optional: true })] }),
      entity('Order', { key: 'order-no', attributes: ['order-date', attribute('due-date', { optional: true })] }),
      entity('Order Line', { key: 'line-no', attributes: ['quantity', 'agreed-price'] }),
      entity('Product', { key: 'product-code', attributes: [attribute('product-name', { alternateKey: 1 }), 'list-price'] }),
      entity('Material', { key: 'material-code', attributes: ['material-name', 'unit'] }),
      entity('Product Material', { attributes: 'amount-needed' }),
      entity('Carpenter', { key: 'carpenter-no', attributes: ['carpenter-name', 'hired-on'] }),
      entity('Payment', { key: 'payment-no', attributes: ['amount', 'payment-date', 'payment-method'] }),
      entity('Card Payment', { attributes: ['card-type', 'approval-code'] }),
      entity('Bank Transfer', { attributes: ['account-no', attribute('bank-reference', { optional: true })] }),
    ],
    relations: [
      relation('Customer', 'places / is placed by', 'Order'),
      relation('Order', 'consists of', 'Order Line', { kind: 'identifying', cardinality: 'P' }),
      relation('Product', 'is ordered on', 'Order Line'),
      relation('Product', 'is made of', 'Product Material', { kind: 'identifying', cardinality: 'P' }),
      relation('Material', 'goes into', 'Product Material', { kind: 'identifying' }),
      relation('Carpenter', 'builds', 'Order', { kind: 'optional' }),
      relation('Carpenter', 'supervises', 'Carpenter', { kind: 'optional', roles: { 'carpenter-no': 'supervisor-no' } }),
      relation('Order', 'is paid with / pays for', 'Payment'),
    ],
    categories: [category('Payment', { by: 'payment-method', into: ['Card Payment', 'Bank Transfer'], complete: true })],
  },
);

/** The AST without source positions and empty fields. */
const bare = (doc: DataModelAst): unknown => JSON.parse(JSON.stringify(doc, (key, value) => (/span$/i.test(key) ? undefined : value)));

describe('IDEF1X builder', () => {
  it('builds the same model as the DSL', () => {
    assert.deepEqual(bare(orders), bare(parseIdef1x(ORDERS)));
  });

  it('compiles to the same PDF as the DSL', async () => {
    const [built, written] = await Promise.all([compileIdef1x(orders), compileIdef1x(ORDERS)]);
    assert.equal(built.pdf.subarray(0, 5).toString(), '%PDF-');
    assert.deepEqual(built.warnings, []);
    const drawing = (r: typeof built) => JSON.stringify(r.layouts.map((l) => [l.width, l.height, l.entities.map((e) => e.rect), l.relations.map((x) => x.label)]));
    assert.equal(drawing(built), drawing(written));
  });

  it('takes levels, views, foreign keys, several alternate keys and every cardinality', () => {
    const doc = dataModel(
      { level: 'FA', author: undefined },
      {
        entities: [entity('A', { key: ['a', 'b'] }), entity('B', { key: attribute('x'), attributes: [attribute('a', { foreign: true, alternateKey: [2, 1, 2] })] }), entity('C')],
        relations: [relation('A', 'has', 'B', { cardinality: 3 }), relation('A', 'owns', 'C', { kind: 'identifying', cardinality: '2-5' })],
        views: [view('All', ['A', 'B', 'C']), view('One', 'A')],
      },
    );
    assert.deepEqual(doc.meta, [{ key: 'level', value: 'FA' }]);
    const { model } = checkIdef1x(doc);
    assert.deepEqual(model.relations.map((r) => r.cardinality), ['3', '2-5']);
    assert.deepEqual(model.views.map((v) => v.name), ['All', 'One']);
    assert.deepEqual(model.entities[1]!.attributes.map((a) => [a.name, a.foreign, a.alternate]), [['a', true, [1, 2]], ['b', true, []]]);
    const both = checkIdef1x(dataModel({ level: 'ER' }, { entities: [entity('A'), entity('B')], relations: [relation('A', 'meets', 'B', { kind: 'many-to-many', cardinality: 'P/Z' })] }));
    assert.deepEqual([both.model.relations[0]!.cardinality, both.model.relations[0]!.parentCardinality], ['P', 'Z']);
  });

  it('reports what the parser would have caught in text', () => {
    const problem = (options: object, key: object = {}) => {
      const doc = dataModel({}, { entities: [entity('A', { key: 'a' }), entity('B', { key: 'b', attributes: attribute('c', key) })], relations: [relation('A', 'has', 'B', options as RelationOptions)] });
      const found = diagnosticsOf(() => checkIdef1x(doc));
      assert.equal(found.length, 1, found.map((d) => d.message).join('\n'));
      assert.equal(found[0]!.span, undefined);
      return `${found[0]!.message} (${found[0]!.hint})`;
    };
    assert.equal(problem({ kind: 'identifing' }), '"A" has "B": unknown kind of relation "identifing" (did you mean "identifying"?)');
    assert.match(problem({ cardinality: 'many' }), /"MANY" is not a cardinality \(use P/);
    assert.match(problem({ cardinality: 1.5 }), /"1\.5" is not a cardinality/);
    assert.match(problem({ cardinality: 0 }), /cardinality of 0 allows no instances/);
    assert.match(problem({ cardinality: '5-2' }), /range 5-2 is empty/);
    assert.match(problem({ cardinality: 'P/Z' }), /only a many-to-many relation/);
    assert.match(problem({}, { alternateKey: 0 }), /"c" of "B" cannot be in alternate key 0/);
  });
});

describe('toSource for IDEF1X', () => {
  it('writes source that parses back to the same model', () => {
    for (const doc of [orders, parseIdef1x(ORDERS)]) assert.deepEqual(bare(parseIdef1x(toSource(doc))), bare(orders));
  });

  it('writes every part of the language', () => {
    const doc = dataModel(
      { title: 'All "of" it', level: 'ER' },
      {
        entities: [entity('A', { key: 'a', attributes: [attribute('b', { optional: true, alternateKey: [1, 2] }), attribute('c', { foreign: true })] }), entity('B', { attributes: 'd' }), entity('Two\nLines')],
        relations: [relation('A', 'meets', 'B', { kind: 'many-to-many', cardinality: '2-5/Z' }), relation('A', 'has', 'B', { kind: 'optional', roles: { a: 'x', b: 'y' } })],
        categories: [category('A', { into: 'B' }), category('B', { by: 'd', into: ['Two\nLines'], complete: true })],
        views: [view('V', ['A', 'B'])],
      },
    );
    const source = toSource(doc);
    assert.equal(
      source,
      [
        'title "All \\"of\\" it"',
        'level ER',
        '',
        'entity "A" {',
        '  key       "a"',
        '  attribute "b" (O) (AK1) (AK2), "c" (FK)',
        '}',
        '',
        'entity "B" {',
        '  attribute "d"',
        '}',
        '',
        'entity "Two\\nLines"',
        '',
        'relation "A" "meets" "B" many-to-many 2-5/Z',
        'relation "A" "has" "B" optional role "a" as "x", "b" as "y"',
        '',
        'category "A" into "B"',
        'category "B" by "d" into "Two\\nLines" complete',
        '',
        'view "V" shows "A", "B"',
        '',
      ].join('\n'),
    );
    assert.deepEqual(bare(parseIdef1x(source)), bare(doc));
  });
});
