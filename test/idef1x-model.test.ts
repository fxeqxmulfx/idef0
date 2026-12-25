import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { attributeText } from '../src/idef1x/layout.ts';
import type { DataModel } from '../src/idef1x/model.ts';
import { checkIdef1x } from '../src/index.ts';
import { diagnosticsOf, findError } from './helpers.ts';

const errorsOf = (source: string) => diagnosticsOf(() => checkIdef1x(source));

/** The attributes of an entity as its box shows them, with the primary key before the line. */
function boxOf(model: DataModel, name: string): string {
  const e = model.entities.find((x) => x.name === name);
  assert.ok(e, `no entity ${name}`);
  return `${e.primaryKey.map(attributeText).join(', ')} | ${e.attributes.map(attributeText).join(', ')}`;
}

/** Checks a model that must be free of warnings. */
function modelOf(source: string): DataModel {
  const { model, warnings } = checkIdef1x(source);
  assert.deepEqual(warnings, []);
  return model;
}

/** A single error, whose message and hint match. */
function expectError(source: string, message: string, hint?: RegExp): void {
  const diagnostics = errorsOf(source);
  const d = findError(diagnostics, message);
  assert.equal(diagnostics.filter((x) => x.severity === 'error').length, 1, `more errors than one:\n${diagnostics.map((x) => x.message).join('\n')}`);
  if (hint) assert.match(d.hint ?? '', hint);
}

const SHOP = `
  entity Customer { key customer-no; attribute customer-name }
  entity Order { key order-no; attribute order-date }
  entity Line { key line-no; attribute quantity }
  relation Customer places Order
  relation Order "consists of" Line identifying`;

describe('IDEF1X keys', () => {
  it('migrates keys into the key of a dependent entity and below the line of others', () => {
    const model = modelOf(SHOP);
    assert.equal(boxOf(model, 'Customer'), 'customer-no | customer-name');
    assert.equal(boxOf(model, 'Order'), 'order-no | order-date, customer-no (FK)');
    assert.equal(boxOf(model, 'Line'), 'order-no (FK), line-no | quantity');
    assert.deepEqual(model.entities.map((e) => e.dependent), [false, false, true]);
  });

  it('gives the function view of the standard (FIPS 184, figure A3.24) its foreign keys', () => {
    const model = modelOf(`
      entity Student { key Soc-Sec-No }  entity Course { key Course-Code }  entity Semester { key Semester-No }
      entity Instructor { key Instructor-ID; attribute Instructor-Type }  entity Textbook { key Textbook-No }
      entity Offering { attribute Act-Crd-Hrs }  entity Class-Section { key Section-No }
      entity Enrollment { attribute Date-Enrolled, Enrollment-Type }  entity Class-Text
      entity Full-time { attribute Annual-Salary }  entity Grade
      entity Attendance { key Class-Date; attribute Attendance-Status }
      relation Course has Offering identifying
      relation Semester has Offering identifying P
      relation Offering "implemented by" Class-Section identifying
      relation Instructor teaches Class-Section
      relation Student "matriculates in" Enrollment identifying
      relation Class-Section has Enrollment identifying
      relation Enrollment has Attendance identifying
      relation Textbook "is used as" Class-Text identifying
      relation Class-Section uses Class-Text identifying
      category Instructor by Instructor-Type into Full-time
      category Enrollment by Enrollment-Type into Grade`);
    assert.equal(boxOf(model, 'Offering'), 'Course-Code (FK), Semester-No (FK) | Act-Crd-Hrs');
    assert.equal(boxOf(model, 'Class-Section'), 'Course-Code (FK), Semester-No (FK), Section-No | Instructor-ID (FK)');
    assert.equal(boxOf(model, 'Class-Text'), 'Textbook-No (FK), Course-Code (FK), Semester-No (FK), Section-No (FK) | ');
    assert.equal(boxOf(model, 'Attendance'), 'Soc-Sec-No (FK), Course-Code (FK), Semester-No (FK), Section-No (FK), Class-Date | Attendance-Status');
    assert.equal(boxOf(model, 'Full-time'), 'Instructor-ID (FK) | Annual-Salary');
    assert.equal(boxOf(model, 'Grade'), 'Soc-Sec-No (FK), Course-Code (FK), Semester-No (FK), Section-No (FK) | ');
  });

  it('tells two migrated copies apart by role names, and passes only the role name on', () => {
    // The bill of materials of section 3.9.1.
    const model = modelOf(`
      entity Part { key part-ident }  entity Structure  entity Note { key note-no }
      relation Part "is a component in" Structure identifying role part-ident as component-ident
      relation Part "is assembled from" Structure identifying role part-ident as assembly-ident
      relation Structure "is described by" Note`);
    assert.equal(boxOf(model, 'Structure'), 'component-ident.part-ident (FK), assembly-ident.part-ident (FK) | ');
    assert.equal(boxOf(model, 'Note'), 'note-no | component-ident (FK), assembly-ident (FK)');
  });

  it('rejects two relations that bring the same foreign key', () => {
    for (const kind of ['identifying', '']) {
      expectError(
        `entity Part { key part-ident }  entity Structure { key structure-no }
         relation Part "is a component in" Structure ${kind}
         relation Part "is assembled from" Structure ${kind}`,
        'the same foreign key, "part-ident"',
        /role "part-ident" as/,
      );
    }
  });

  it('merges the same key arriving by different paths, and allows a split key', () => {
    const model = modelOf(`
      entity Company { key company-no }  entity Department { key department-no }  entity Employee { key employee-no }
      relation Company "is divided into" Department identifying
      relation Company employs Employee identifying
      relation Department "is staffed by" Employee`);
    // company-no is one attribute: the department is one of the employee's own company.
    assert.equal(boxOf(model, 'Employee'), 'company-no (FK), employee-no | department-no (FK)');
  });

  it('marks the foreign key of an optional relation as optional', () => {
    const model = modelOf(`${SHOP}
      entity Clerk { key clerk-no }
      relation Clerk takes Order optional
      relation Clerk manages Clerk optional role clerk-no as manager-no`);
    assert.equal(boxOf(model, 'Order'), 'order-no | order-date, customer-no (FK), clerk-no (O) (FK)');
    assert.equal(boxOf(model, 'Clerk'), 'clerk-no | manager-no.clerk-no (O) (FK)');
  });

  it('keeps a foreign key where the source lists it with (FK)', () => {
    const model = modelOf(SHOP.replace('key line-no', 'key line-no, order-no (FK)').replace('attribute order-date', 'attribute customer-no (FK) (AK1), order-date (AK1)'));
    assert.equal(boxOf(model, 'Line'), 'line-no, order-no (FK) | quantity');
    assert.equal(boxOf(model, 'Order'), 'order-no | customer-no (FK) (AK1), order-date (AK1)');
  });

  it('explains keys that do not fit together', () => {
    expectError(SHOP.replace('order-date', 'customer-no'), '"customer-no" of "Order" has the name of the key that "Customer" gives it', /mark it "customer-no" \(FK\)/);
    expectError(SHOP.replace('order-date', 'custmer-no (FK)'), 'marked (FK), but no relation brings it there', /did you mean "customer-no"/);
    expectError(SHOP.replace('quantity', 'order-no (FK)'), 'so it belongs in its key', /move it to `key`/);
    expectError(SHOP.replace('attribute order-date', 'attribute customer-no (FK) (O)'), 'cannot be optional', /mark the relation `optional`/);
    expectError(SHOP.replace('key order-no;', 'key order-no, customer-no (FK);'), 'is an identifying relation', /add `identifying`/);
    expectError(SHOP.replace('key customer-no;', ''), '"Customer" has no primary key', /level ER/);
    expectError(SHOP.replace('key line-no', 'key line-no (O)'), 'cannot be optional');
    expectError(`${SHOP} relation Line follows Line optional role lin-no as previous-no`, '"lin-no" is not in the primary key of "Line"', /did you mean "line-no"/);
    expectError('entity A { key a }  relation A leads A', 'needs a role name', /role "a" as "parent-a"/);
    expectError('entity A { key a }  relation A leads A identifying', 'cannot identify itself');
    expectError('entity A { key a }  entity B  relation A x B identifying  relation B y A identifying', '"A" is identified by itself: A → B → A', /non-identifying/);
  });
});

describe('IDEF1X rules', () => {
  const PAYMENT = `
    entity Payment { key payment-no; attribute method }
    entity Card { attribute card-type }
    entity Transfer { attribute account }`;

  it('checks categories', () => {
    const [category] = modelOf(`${PAYMENT} category Payment by METHOD into Card, Transfer complete`).categories;
    assert.deepEqual([category!.generic.name, category!.discriminator, category!.members.map((m) => m.name), category!.complete], ['Payment', 'method', ['Card', 'Transfer'], true]);

    expectError(`${PAYMENT} category Payment by methd into Card, Transfer`, 'the discriminator "methd" is not an attribute of "Payment"', /did you mean "method"/);
    expectError(`${PAYMENT.replace('method', 'method (O)')} category Payment by method into Card, Transfer complete`, 'cannot be optional');
    expectError(`${PAYMENT} category Payment by method into Card, Transfer category Payment by method into Other entity Other`, 'already tells other categories');
    expectError(`${PAYMENT} entity Other { key o; attribute kind } category Payment by method into Card, Transfer category Other by kind into Card`, '"Card" is already a category of "Payment"');
    expectError(`${PAYMENT.replace('entity Card {', 'entity Card { key card-no;')} category Payment by method into Card, Transfer`, '"Card" is a category of "Payment", so it has the same key', /remove "card-no"/);
    expectError('entity A { key a; attribute t }  category A by t into A', '"A" cannot be a category of itself');
    expectError(
      'entity A { key a; attribute t }  entity B { attribute u }  category A by t into B  category B by u into A',
      '"A" cannot be a category of itself, by way of "B"',
    );
    const { warnings } = checkIdef1x(`${PAYMENT} category Payment into Card, Transfer`);
    assert.deepEqual(warnings.map((w) => w.message), ['the categories of "Payment" have no discriminator']);
  });

  it('finds a discriminator in a generic ancestor', () => {
    modelOf(`${PAYMENT} entity Credit entity Debit category Payment by method into Card, Transfer category Card by payment-no into Credit, Debit`);
  });

  it('checks names', () => {
    expectError(SHOP.replace('relation Customer', 'relation Custmer'), 'there is no entity "Custmer"', /did you mean "Customer"/);
    expectError(`${SHOP} entity ORDER { key x }`, 'entity "ORDER" is declared twice');
    expectError(SHOP.replace('quantity', 'line-no'), '"line-no" is listed twice in "Line"');
    expectError(`${SHOP} relation Order places Customer role order-no as last-order`, 'are called "places"');
    expectError('title x title y level FA entity A { key a }', "'title' is set more than once");
    expectError('level XX entity A { key a }', 'unknown level "XX"', /ER .*KB .*FA/);
    expectError('level ER', 'the model has no entity');
  });

  it('suggests only names that have something in common with the one written', () => {
    assert.match(errorsOf('entity A { key a }  relation A has B')[0]!.hint ?? '', /^declare it: entity "B"/);
  });

  it('allows many-to-many relations at the ER level only', () => {
    const source = 'entity A { key a }  entity B { key b }  relation A meets B many-to-many P/Z';
    expectError(source, '"A" meets "B" is many-to-many', /put an entity between the two/);
    const [r] = modelOf(`level ER ${source}`).relations;
    assert.deepEqual([r!.kind, r!.cardinality, r!.parentCardinality], ['many-to-many', 'P', 'Z']);
  });

  it('leaves keys out at the ER level, and plain attributes at the KB level', () => {
    const source = `${SHOP.replace('order-date', 'order-date (O) (AK1)')} entity Gift category Order by order-date into Gift`;
    const er = modelOf(`level ER ${source}`);
    assert.equal(boxOf(er, 'Order'), ' | order-no, order-date');
    assert.deepEqual(er.entities.filter((e) => e.dependent).map((e) => e.name), ['Gift']);
    const kb = modelOf(`level kb ${source}`);
    assert.equal(boxOf(kb, 'Order'), 'order-no | order-date (O) (AK1), customer-no (FK)');
    assert.equal(boxOf(kb, 'Line'), 'order-no (FK), line-no | ');
  });

  it('warns when two entities own an attribute of the same name', () => {
    const { warnings } = checkIdef1x(SHOP.replace('customer-name', 'name').replace('order-date', 'name').replace('quantity', 'name'));
    assert.deepEqual(warnings.map((w) => w.message), ['"Customer", "Order" and "Line" each own an attribute "name"; in IDEF1X an attribute belongs to one entity']);
    assert.match(warnings[0]!.hint ?? '', /"order-name"/);
  });

  it('shows everything in one view, or the views the model asks for', () => {
    assert.deepEqual(modelOf(`title Shop ${SHOP}`).views.map((v) => [v.name, v.entities.length, v.relations.length]), [['Shop', 3, 2]]);
    const source = `${PAYMENT} entity Order { key order-no } relation Order "is paid by" Payment
      category Payment by method into Card, Transfer complete
      view Paying shows Order, Payment
      view Cards shows Payment, Card`;
    const { model, warnings } = checkIdef1x(source);
    const [paying, cards] = model.views;
    assert.deepEqual([paying!.relations.length, paying!.categories.length], [1, 0]);
    // One of two categories is missing here, so this set is not drawn as complete.
    assert.deepEqual(cards!.categories.map((c) => [c.members.map((m) => m.name), c.complete]), [[['Card'], false]]);
    assert.deepEqual(warnings.map((w) => w.message), ['"Transfer" is in no view, so the PDF does not show it']);
    expectError(`${SHOP} view V shows Order, Lin`, 'there is no entity "Lin"');
  });

  it('reports independent mistakes together, without follow-up errors', () => {
    const messages = errorsOf(SHOP.replace('relation Customer', 'relation Custmer').replace('attribute order-date', 'attribute customer-no (FK)').replace('quantity', 'line-no')).map((d) => d.message);
    assert.deepEqual(messages, ['"line-no" is listed twice in "Line"', 'there is no entity "Custmer"']);
  });
});
