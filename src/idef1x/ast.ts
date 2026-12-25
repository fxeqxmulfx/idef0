import type { MetaDecl } from '../ast.ts';
import type { Span } from '../diagnostics.ts';

/** A name or phrase where it was written. */
export interface Named {
  text: string;
  span?: Span;
}

/** An attribute of an entity, with the marks IDEF1X writes after it: `"email" (O) (AK1)`. */
export interface AttributeDecl {
  name: string;
  span?: Span;
  /** (FK): a migrated attribute, listed only to give it a place or an alternate key. */
  foreign: boolean;
  /** (O): may have no value. */
  optional: boolean;
  /** (AK1), (AK2), ...: the alternate keys it is part of. */
  alternate: number[];
}

export interface EntityDecl {
  name: Named;
  key: AttributeDecl[];
  attributes: AttributeDecl[];
}

/** `role "employee-id" as "manager-id"`: the name a migrated attribute gets in the child. */
export interface RoleDecl {
  attribute: Named;
  role: Named;
}

/** How the child depends on the parent. `mandatory` and `optional` are the non-identifying kinds. */
export type RelationKind = 'identifying' | 'mandatory' | 'optional' | 'many-to-many';
export const RELATION_KINDS: readonly RelationKind[] = ['identifying', 'mandatory', 'optional', 'many-to-many'];

export interface RelationDecl {
  parent: Named;
  /** The verb phrase, from the parent's side or from both: `places / is placed by`. */
  phrase: Named;
  child: Named;
  kind: RelationKind;
  /** Written by the dot at the child: `P`, `Z`, `3` or `2-5`. Without it: zero, one or more. */
  cardinality?: string;
  /** The same at the first entity of a many-to-many relation. */
  parentCardinality?: string;
  roles: RoleDecl[];
}

export interface CategoryDecl {
  generic: Named;
  discriminator?: Named;
  members: Named[];
  complete: boolean;
}

export interface ViewDecl {
  name: Named;
  entities: Named[];
}

/** A parsed `.idef1x` file. */
export interface DataModelAst {
  meta: MetaDecl[];
  entities: EntityDecl[];
  relations: RelationDecl[];
  categories: CategoryDecl[];
  views: ViewDecl[];
}
