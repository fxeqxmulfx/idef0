/**
 * Building IDEF1X data models in TypeScript instead of the text DSL.
 *
 *     const doc = dataModel(
 *       { title: 'Orders', status: 'draft' },
 *       {
 *         entities: [
 *           entity('Customer', { key: 'customer-no', attributes: ['customer-name', attribute('email', { alternateKey: 1 })] }),
 *           entity('Order', { key: 'order-no', attributes: 'order-date' }),
 *         ],
 *         relations: [relation('Customer', 'places / is placed by', 'Order')],
 *       },
 *     );
 *     const { pdf } = await compileIdef1x(doc);
 */
import { metaDecls, type Settings } from '../builder.ts';
import type { AttributeDecl, CategoryDecl, DataModelAst, EntityDecl, RelationDecl, RelationKind, ViewDecl } from './ast.ts';
import { setCardinality } from './cardinality.ts';
import type { Level } from './model.ts';

/** Model settings, as at the top of an `.idef1x` file. */
export interface DataSettings extends Settings {
  /** `ER` (entities and relations), `KB` (key-based) or `FA` (fully attributed, the default). */
  level?: Level;
}

/** The marks IDEF1X writes after an attribute. */
export interface AttributeMarks {
  /** (O): it may have no value. */
  optional?: boolean;
  /** (AK1), (AK2), …: the alternate key it is part of, or several of them. */
  alternateKey?: number | readonly number[];
  /** (FK): it comes from a parent. Foreign keys are filled in; list one only to place or mark it. */
  foreign?: boolean;
}

/** An attribute name, or an attribute with marks made with {@link attribute}. */
export type AttributeLike = string | AttributeDecl;

export interface EntityAttributes {
  /** The primary key, without the attributes that come from parents. */
  key?: AttributeLike | readonly AttributeLike[];
  attributes?: AttributeLike | readonly AttributeLike[];
}

/** `P` (one or more), `Z` (zero or one), an exact number, or a range such as `2-5`. */
export type CardinalityEnd = 'P' | 'Z' | `${number}` | `${number}-${number}`;

export interface RelationOptions {
  /** `mandatory` (the default) and `optional` relations are non-identifying. */
  kind?: RelationKind;
  /**
   * How many children a parent has; without it zero, one or more. A many-to-many relation can
   * have both ends, the one at the second entity first: `P/Z`.
   */
  cardinality?: number | CardinalityEnd | `${CardinalityEnd}/${CardinalityEnd}`;
  /** Names that key attributes of the parent get in the child: `{ 'employee-no': 'manager-no' }`. */
  roles?: Readonly<Record<string, string>>;
}

export interface CategoryOptions {
  /** The discriminator: the attribute that tells the categories apart. */
  by?: string;
  /** The category entities. */
  into: string | readonly string[];
  /** Whether every instance of the generic entity is in one of the categories. */
  complete?: boolean;
}

/** What a data model consists of. Without views, one diagram shows everything. */
export interface DataModelParts {
  entities: readonly EntityDecl[];
  relations?: readonly RelationDecl[];
  categories?: readonly CategoryDecl[];
  views?: readonly ViewDecl[];
}

const listOf = <T extends string | object>(value: T | readonly T[] | undefined): readonly T[] =>
  value === undefined ? [] : Array.isArray(value) ? (value as readonly T[]) : [value as T];

const named = (text: string) => ({ text });

/** An attribute with marks, like `"email" (O) (AK1)` in the DSL. Without marks, a string does. */
export function attribute(name: string, marks: AttributeMarks = {}): AttributeDecl {
  const { alternateKey, foreign = false, optional = false } = marks;
  const alternate = alternateKey === undefined ? [] : typeof alternateKey === 'number' ? [alternateKey] : [...new Set(alternateKey)];
  return { name, foreign, optional, alternate };
}

/** An entity (a box), its primary key and its other attributes. */
export function entity(name: string, { key, attributes }: EntityAttributes = {}): EntityDecl {
  const read = (list: EntityAttributes['key']) => listOf(list).map((a) => (typeof a === 'string' ? attribute(a) : a));
  return { name: named(name), key: read(key), attributes: read(attributes) };
}

/** A relation from a parent entity to a child, such as `relation('Customer', 'places', 'Order')`. */
export function relation(parent: string, phrase: string, child: string, options: RelationOptions = {}): RelationDecl {
  const { kind = 'mandatory', cardinality, roles = {} } = options;
  const decl: RelationDecl = {
    parent: named(parent),
    phrase: named(phrase),
    child: named(child),
    kind,
    roles: Object.entries(roles).map(([from, to]) => ({ attribute: named(from), role: named(to) })),
  };
  if (cardinality !== undefined) setCardinality(decl, String(cardinality));
  return decl;
}

/** Splits a generic entity into categories: `category('Payment', { by: 'method', into: ['Card', 'Cash'] })`. */
export function category(generic: string, { by, into, complete = false }: CategoryOptions): CategoryDecl {
  return { generic: named(generic), discriminator: by === undefined ? undefined : named(by), members: listOf(into).map(named), complete };
}

/** A diagram that shows only some of the entities. */
export function view(name: string, entities: string | readonly string[]): ViewDecl {
  return { name: named(name), entities: listOf(entities).map(named) };
}

/** A whole data model. Compile it with `compileIdef1x()`. */
export function dataModel(settings: DataSettings, parts: DataModelParts): DataModelAst {
  const { entities, relations = [], categories = [], views = [] } = parts;
  return { meta: metaDecls(settings), entities: [...entities], relations: [...relations], categories: [...categories], views: [...views] };
}
