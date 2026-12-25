import { tokenize, type Token } from '../lexer.ts';
import { META_KEYS } from '../meta.ts';
import { ACTIVITY_KEYWORDS, BUNDLE_KEYWORD, DATA_KEYWORDS } from '../notation.ts';
import { describe, TokenReader } from '../reader.ts';
import { closest } from '../util.ts';
import type { AttributeDecl, CategoryDecl, DataModelAst, EntityDecl, Named, RelationDecl, RelationKind, ViewDecl } from './ast.ts';
import { CARDINALITY, relationProblem, setCardinality } from './cardinality.ts';

/** Settings of an IDEF1X model: the shared ones and the view level. */
export const DATA_META_KEYS: readonly string[] = [...META_KEYS, 'level'];

const KEY_KEYWORDS: readonly string[] = ['key', 'keys'];
const ATTRIBUTE_KEYWORDS: readonly string[] = ['attribute', 'attributes', 'attr'];
/** Words that start a list of attributes inside an entity. */
export const ATTRIBUTE_LIST_KEYWORDS: readonly string[] = [...KEY_KEYWORDS, ...ATTRIBUTE_KEYWORDS];

const KINDS: readonly RelationKind[] = ['identifying', 'optional', 'many-to-many'];
/** Words that may follow the names in a relation or category, besides cardinalities. */
export const MODIFIER_KEYWORDS: readonly string[] = [...KINDS, 'role', 'as', 'by', 'into', 'complete', 'shows'];

const RELATION_FORM = 'a relation is written: relation "Customer" "places" "Order"';

/**
 * Parses IDEF1X DSL source into an AST.
 *
 * ```
 * title "Orders"
 *
 * entity "Customer" { key "customer-no"; attribute "customer-name", "email" (O) (AK1) }
 * entity "Order"    { key "order-no"; attribute "order-date" }
 *
 * relation "Customer" "places / is placed by" "Order"
 * ```
 *
 * Throws {@link Idef0Error} on the first syntax error.
 */
export function parseIdef1x(source: string): DataModelAst {
  return new Parser(tokenize(source)).document();
}

class Parser extends TokenReader {
  document(): DataModelAst {
    const doc: DataModelAst = { meta: [], entities: [], relations: [], categories: [], views: [] };
    for (;;) {
      const t = this.peek();
      if (t.kind === 'eof') return doc;
      if (t.kind === ';') this.next();
      else if (this.isWord(t, DATA_META_KEYS)) doc.meta.push(this.meta());
      else if (this.isWord(t, ['entity'])) doc.entities.push(this.entity());
      else if (this.isWord(t, ['relation', 'relationship'])) doc.relations.push(this.relation());
      else if (this.isWord(t, ['category'])) doc.categories.push(this.category());
      else if (this.isWord(t, ['view'])) doc.views.push(this.view());
      else this.unexpected(t);
    }
  }

  private unexpected(t: Token): never {
    if (this.isWord(t, [...ACTIVITY_KEYWORDS, BUNDLE_KEYWORD])) {
      this.fail(`'${t.text}' belongs to IDEF0, but this is an IDEF1X model`, t.span, 'a file holds one model, in either IDEF0 or IDEF1X; put the activities in a file of their own');
    }
    if (this.isWord(t, ATTRIBUTE_LIST_KEYWORDS)) {
      this.fail(`'${t.text}' must be inside an entity`, t.span, `write it between the braces of an entity: entity "Name" { ${t.text} ... }`);
    }
    const guess = t.kind === 'word' ? closest(t.text, [...DATA_META_KEYS, ...DATA_KEYWORDS, ...KINDS, 'complete']) : undefined;
    this.fail(
      `expected a setting (${DATA_META_KEYS.join(', ')}), entity, relation, category or view, found ${describe(t)}`,
      t.span,
      guess ? `did you mean '${guess}'?` : undefined,
    );
  }

  /** A name. A bare word that starts a statement is not one: the name before it is missing. */
  private name(what: string, hint?: string): Named {
    const t = this.peek();
    if (this.isWord(t, DATA_KEYWORDS)) this.fail(`expected ${what}, found ${describe(t)}`, t.span, hint);
    return this.label(what, hint);
  }

  private names(what: string): Named[] {
    const out = [this.name(what)];
    while (this.peek().kind === ',') {
      this.next();
      out.push(this.name(what));
    }
    return out;
  }

  /** Takes the word `word`, or fails with an example of the statement. */
  private expectWord(word: string, after: string, example: string): void {
    const t = this.peek();
    if (!this.isWord(t, [word])) this.fail(`expected '${word}' after ${after}, found ${describe(t)}`, t.span, `for example: ${example}`);
    this.next();
  }

  private entity(): EntityDecl {
    this.next(); // 'entity'
    const name = this.name('an entity name', 'give the entity a name: entity "Name" { ... }');
    const decl: EntityDecl = { name, key: [], attributes: [] };
    if (this.peek().kind !== '{') return decl;
    const open = this.next();
    for (;;) {
      const t = this.peek();
      if (t.kind === '}') {
        this.next();
        return decl;
      }
      if (t.kind === ';') {
        this.next();
      } else if (t.kind === 'eof') {
        this.fail(`missing '}' to close entity "${name.text}"`, open.span);
      } else if (this.isWord(t, KEY_KEYWORDS)) {
        this.next();
        decl.key.push(...this.attributes());
      } else if (this.isWord(t, ATTRIBUTE_KEYWORDS)) {
        this.next();
        decl.attributes.push(...this.attributes());
      } else {
        const guess = t.kind === 'word' ? closest(t.text, ['key', 'attribute']) : undefined;
        const hint = guess
          ? `did you mean '${guess}'?`
          : t.kind === 'string'
            ? 'separate several attributes with commas: attribute "a", "b"'
            : undefined;
        this.fail(`expected key or attribute, found ${describe(t)}`, t.span, hint);
      }
    }
  }

  private attributes(): AttributeDecl[] {
    const out: AttributeDecl[] = [];
    for (;;) {
      const name = this.label('an attribute name');
      const decl: AttributeDecl = { name: name.text, span: name.span, foreign: false, optional: false, alternate: [] };
      while (this.peek().kind === '(') this.marks(decl);
      out.push(decl);
      if (this.peek().kind !== ',') return out;
      this.next();
    }
  }

  /** The marks in one pair of parentheses: `(FK)`, `(O)`, `(AK1)` or several, as in `(AK1, AK2)`. */
  private marks(decl: AttributeDecl): void {
    this.next(); // '('
    for (;;) {
      const t = this.next();
      const mark = t.kind === 'word' ? t.text.toUpperCase() : '';
      const alternate = /^AK([1-9]\d*)?$/.exec(mark);
      if (mark === 'FK') decl.foreign = true;
      else if (mark === 'O') decl.optional = true;
      else if (alternate) {
        const n = Number(alternate[1] ?? 1);
        if (!decl.alternate.includes(n)) decl.alternate.push(n);
      } else {
        this.fail(`expected FK, O or AK1 in the parentheses after "${decl.name}", found ${describe(t)}`, t.span, '(FK) is a foreign key, (O) an optional attribute, (AK1) alternate key 1');
      }
      const end = this.next();
      if (end.kind === ')') return;
      if (end.kind !== ',') this.fail(`expected ')' after ${t.text}, found ${describe(end)}`, end.span);
    }
  }

  private relation(): RelationDecl {
    this.next(); // 'relation'
    const parent = this.name('the parent entity', RELATION_FORM);
    const phrase = this.name('a verb phrase', RELATION_FORM);
    const child = this.name('the child entity', RELATION_FORM);
    const decl: RelationDecl = { parent, phrase, child, kind: 'mandatory', roles: [] };
    let kind: Token | undefined;
    let cardinality: Token | undefined;
    for (;;) {
      const t = this.peek();
      if (this.isWord(t, KINDS)) {
        this.next();
        if (kind) this.fail(`a relation cannot be both ${kind.text} and ${t.text}`, t.span);
        kind = t;
        decl.kind = t.text as RelationKind;
      } else if (t.kind === 'word' && CARDINALITY.test(t.text)) {
        this.next();
        if (cardinality) this.fail(`the relation has two cardinalities, ${cardinality.text} and ${t.text}`, t.span, 'for a range, write 2-5');
        cardinality = t;
      } else if (this.isWord(t, ['role'])) {
        this.next();
        this.roles(decl);
      } else {
        break;
      }
    }
    if (cardinality) {
      setCardinality(decl, cardinality.text);
      const problem = relationProblem(decl);
      if (problem) this.fail(problem.message, cardinality.span, problem.hint);
    }
    return decl;
  }

  private roles(decl: RelationDecl): void {
    const example = 'role "employee-no" as "manager-no"';
    for (;;) {
      const attribute = this.label("one of the parent's key attributes", `for example: ${example}`);
      this.expectWord('as', `"${attribute.text}"`, example);
      decl.roles.push({ attribute, role: this.label('a role name', `for example: ${example}`) });
      if (this.peek().kind !== ',') return;
      this.next();
    }
  }

  private category(): CategoryDecl {
    this.next(); // 'category'
    const example = 'category "Payment" by "payment-type" into "Card Payment", "Bank Transfer"';
    const generic = this.name('the generic entity', `for example: ${example}`);
    let discriminator: Named | undefined;
    if (this.isWord(this.peek(), ['by'])) {
      this.next();
      discriminator = this.label('the discriminator attribute');
    }
    this.expectWord('into', discriminator ? `the discriminator "${discriminator.text}"` : `"${generic.text}"`, example);
    const members = this.names('a category entity');
    const complete = this.isWord(this.peek(), ['complete']);
    if (complete) this.next();
    return { generic, discriminator, members, complete };
  }

  private view(): ViewDecl {
    this.next(); // 'view'
    const name = this.name('a view name');
    this.expectWord('shows', `the view name "${name.text}"`, 'view "Ordering" shows "Customer", "Order"');
    return { name, entities: this.names('an entity to show') };
  }
}
