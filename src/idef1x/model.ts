/**
 * Checks a data model against the IDEF1X rules (FIPS 184) and completes it: the primary key of
 * every parent migrates to its children as a foreign key, so nobody has to write foreign keys.
 */
import { error, Idef0Error, warning, type Diagnostic, type Span } from '../diagnostics.ts';
import { buildMeta, metaText, type Meta } from '../meta.ts';
import { closest, flatLabel, labelKey, normalizeLabel } from '../util.ts';
import type { AttributeDecl, CategoryDecl, DataModelAst, EntityDecl, Named, RelationDecl, RelationKind } from './ast.ts';
import { relationProblem } from './cardinality.ts';

/** Entity-relationship, key-based or fully attributed: how much of the model a view shows. */
export type Level = 'ER' | 'KB' | 'FA';
export const LEVELS: readonly Level[] = ['ER', 'KB', 'FA'];

export interface DataMeta extends Meta {
  level: Level;
}

export interface Attribute {
  name: string;
  /** Matching key: two attributes of an entity are the same when their keys are equal. */
  key: string;
  /** The parent's name for a foreign key attribute that has a role name here. */
  base?: string;
  foreign: boolean;
  optional: boolean;
  /** Numbers of the alternate keys it is part of. */
  alternate: number[];
  span?: Span;
}

export interface Entity {
  name: string;
  key: string;
  span?: Span;
  /** Identified through another entity; drawn with rounded corners. */
  dependent: boolean;
  /** The attributes above the line. Empty in an ER model, which has no keys. */
  primaryKey: Attribute[];
  attributes: Attribute[];
}

export interface Relation {
  parent: Entity;
  child: Entity;
  phrase: string;
  kind: RelationKind;
  /** `P`, `Z`, `3` or `2-5`; undefined means zero, one or more. */
  cardinality?: string;
  parentCardinality?: string;
  span?: Span;
}

export interface Category {
  generic: Entity;
  discriminator?: string;
  members: Entity[];
  /** Every instance of the generic entity is in one of the categories. */
  complete: boolean;
}

/** One diagram: some of the entities and what connects them. */
export interface DataView {
  name: string;
  entities: Entity[];
  relations: Relation[];
  categories: Category[];
}

export interface DataModel {
  meta: DataMeta;
  entities: Entity[];
  relations: Relation[];
  categories: Category[];
  /** The diagrams, in order. A model without views has one that shows everything. */
  views: DataView[];
}

/** All text the PDF shows. */
export function dataModelText(model: DataModel): string {
  const attribute = (a: Attribute) => `${a.name} ${a.base ?? ''}`;
  return [
    ...metaText(model.meta),
    ...model.entities.flatMap((e) => [e.name, ...[...e.primaryKey, ...e.attributes].map(attribute)]),
    ...model.relations.map((r) => r.phrase),
    ...model.categories.map((c) => c.discriminator ?? ''),
    ...model.views.map((v) => v.name),
  ].join(' ');
}

/** A name in quotes, on one line. */
const q = (name: string) => `"${flatLabel(name)}"`;

/**
 * Checks a parsed data model and migrates its keys. Throws {@link Idef0Error} (with all problems
 * found) if the model breaks the rules.
 */
export function analyzeIdef1x(doc: DataModelAst): { model: DataModel; warnings: Diagnostic[] } {
  return new Analyzer(doc).run();
}

interface Link {
  relation: Relation;
  decl: RelationDecl;
}

interface Cluster {
  category: Category;
  decl: CategoryDecl;
}

/** A key attribute of a parent on its way into a child, under the name `as`. */
interface Migrant {
  from: Attribute;
  as: string;
}

class Analyzer {
  private readonly doc: DataModelAst;
  private readonly errors: Diagnostic[] = [];
  private readonly warnings: Diagnostic[] = [];
  private readonly level: Level;
  private readonly meta: DataMeta;
  private readonly entities = new Map<string, Entity>();
  private readonly links: Link[] = [];
  private readonly clusters: Cluster[] = [];
  /** The category cluster each category entity belongs to. */
  private readonly clusterOf = new Map<Entity, Category>();
  /** Foreign key attributes that a relation has brought in, and whether every such relation is optional. */
  private readonly migrated = new Map<Attribute, boolean>();
  private readonly keyState = new Map<Entity, 'busy' | 'done'>();
  /**
   * Entities whose keys are incomplete because of an error already reported. Their children become
   * unsure too, so that one mistake does not lead to a list of errors.
   */
  private readonly unsure = new Set<Entity>();

  constructor(doc: DataModelAst) {
    this.doc = doc;
    this.level = this.readLevel();
    this.meta = { ...buildMeta(doc.meta.filter((m) => m.key !== 'level'), this.errors), level: this.level };
  }

  run(): { model: DataModel; warnings: Diagnostic[] } {
    if (this.doc.entities.length === 0) {
      this.fail('the model has no entity', undefined, 'add one: entity "Customer" { key "customer-no"; attribute "customer-name" }');
      throw new Idef0Error(this.errors);
    }
    for (const decl of this.doc.entities) this.readEntity(decl);
    for (const decl of this.doc.relations) this.readRelation(decl);
    this.checkPhrases();
    for (const decl of this.doc.categories) this.readCategory(decl);
    if (this.level === 'ER') this.dropKeys();
    this.checkDiscriminators();
    if (this.level !== 'ER') this.migrateKeys();
    const views = this.readViews();
    if (this.errors.length > 0) throw new Idef0Error([...this.errors, ...this.warnings]);

    if (this.level !== 'ER') this.checkOwners();
    if (this.level === 'KB') {
      for (const e of this.entities.values()) e.attributes = e.attributes.filter((a) => a.foreign || a.alternate.length > 0);
    }
    const model: DataModel = {
      meta: this.meta,
      entities: [...this.entities.values()],
      relations: this.links.map((l) => l.relation),
      categories: this.clusters.map((c) => c.category),
      views,
    };
    return { model, warnings: this.warnings };
  }

  private fail(message: string, span?: Span, hint?: string): void {
    this.errors.push(error(message, span, hint));
  }

  private warn(message: string, span?: Span, hint?: string): void {
    this.warnings.push(warning(message, span, hint));
  }

  // -- reading the declarations ---------------------------------------------------------------

  private readLevel(): Level {
    const [first, ...rest] = this.doc.meta.filter((m) => m.key === 'level');
    for (const m of rest) this.fail("'level' is set more than once", m.keySpan);
    if (!first) return 'FA';
    const level = LEVELS.find((l) => l === first.value.trim().toUpperCase());
    if (!level) this.fail(`unknown level "${first.value}"`, first.valueSpan, 'use ER (entities and relations), KB (key-based) or FA (fully attributed)');
    return level ?? 'FA';
  }

  private readEntity(decl: EntityDecl): void {
    const name = normalizeLabel(decl.name.text);
    const key = labelKey(name);
    if (key === '') return this.fail('entity name is empty', decl.name.span);
    if (this.entities.has(key)) {
      return this.fail(`entity ${q(name)} is declared twice`, decl.name.span, 'put all its attributes in one place, or give the second entity its own name');
    }
    const seen = new Set<string>();
    const read = (attributes: readonly AttributeDecl[]): Attribute[] =>
      attributes.flatMap((a) => {
        const attribute = flatLabel(a.name);
        const id = labelKey(a.name);
        if (id === '') this.fail(`empty attribute name in ${q(name)}`, a.span);
        else if (seen.has(id)) this.fail(`${q(attribute)} is listed twice in ${q(name)}`, a.span);
        else {
          seen.add(id);
          const bad = a.alternate.find((n) => !Number.isInteger(n) || n < 1);
          if (bad !== undefined) this.fail(`${q(attribute)} of ${q(name)} cannot be in alternate key ${bad}`, a.span, 'alternate keys are numbered 1, 2, 3, ...');
          const alternate = [...a.alternate].sort((x, y) => x - y);
          return [{ name: attribute, key: id, foreign: a.foreign, optional: a.optional, alternate, span: a.span }];
        }
        return [];
      });
    const entity: Entity = { name, key, span: decl.name.span, dependent: false, primaryKey: read(decl.key), attributes: read(decl.attributes) };
    for (const a of entity.primaryKey) {
      if (a.optional) this.fail(`${q(a.name)} is part of the primary key of ${q(name)}, so it cannot be optional`, a.span);
    }
    this.entities.set(key, entity);
  }

  /** The entity called `name`; reports it when there is none. */
  private find(name: Named): Entity | undefined {
    const entity = this.entities.get(labelKey(name.text));
    if (!entity) {
      const guess = closest(flatLabel(name.text), [...this.entities.values()].map((e) => flatLabel(e.name)));
      this.fail(`there is no entity ${q(name.text)}`, name.span, guess ? `did you mean "${guess}"?` : `declare it: entity ${q(name.text)} { key "..." }`);
    }
    return entity;
  }

  private readRelation(decl: RelationDecl): void {
    const parent = this.find(decl.parent);
    const child = this.find(decl.child);
    if (!parent || !child) {
      if (child) this.unsure.add(child);
      return;
    }
    const { kind, cardinality, parentCardinality } = decl;
    const phrase = flatLabel(decl.phrase.text);
    if (phrase === '') this.fail(`the relation of ${q(parent.name)} with ${q(child.name)} has no verb phrase`, decl.phrase.span, 'say what the parent does, such as "places"');
    // The parser has checked this in source text, but not in a model built in code.
    const problem = relationProblem(decl);
    if (problem) this.fail(`${q(parent.name)} ${phrase} ${q(child.name)}: ${problem.message}`, decl.phrase.span, problem.hint);
    if (kind === 'identifying' && parent === child) {
      this.unsure.add(child);
      return this.fail(`${q(child.name)} cannot identify itself`, decl.child.span, 'a relation of an entity with itself is non-identifying: leave out `identifying`');
    }
    if (kind === 'many-to-many') {
      if (this.level !== 'ER') {
        this.fail(
          `${q(parent.name)} ${phrase} ${q(child.name)} is many-to-many, which only an ER-level model can have`,
          decl.phrase.span,
          'put an entity between the two, with an identifying relation from each; or set `level ER`',
        );
      }
      if (decl.roles.length > 0) this.fail('a many-to-many relation has no foreign key to give a role name', decl.roles[0]!.attribute.span);
    }
    if (kind === 'identifying') child.dependent = true;
    this.links.push({ decl, relation: { parent, child, phrase, kind, cardinality, parentCardinality, span: decl.phrase.span } });
  }

  /** Relations between the same two entities must have different names. */
  private checkPhrases(): void {
    const seen = new Set<string>();
    for (const { relation: r } of this.links) {
      const id = [...[r.parent.key, r.child.key].sort(), labelKey(r.phrase)].join('\n');
      if (seen.has(id)) {
        this.fail(`two relations between ${q(r.parent.name)} and ${q(r.child.name)} are called ${q(r.phrase)}`, r.span, 'give each relation between the same entities its own name');
      }
      seen.add(id);
    }
  }

  private readCategory(decl: CategoryDecl): void {
    const generic = this.find(decl.generic);
    const members = decl.members.map((m) => ({ entity: this.find(m), span: m.span }));
    if (!generic) {
      for (const { entity } of members) if (entity) this.unsure.add(entity);
      return;
    }
    const category: Category = { generic, members: [], complete: decl.complete };
    if (decl.discriminator) category.discriminator = flatLabel(decl.discriminator.text);
    for (const { entity, span } of members) {
      if (!entity) continue;
      const other = this.clusterOf.get(entity);
      if (other) {
        this.fail(`${q(entity.name)} is already a category of ${q(other.generic.name)}`, span, 'an entity can be a category of one generic entity only');
        continue;
      }
      // Follow the generic entities up; meeting this one there would make it its own ancestor.
      let ancestor: Entity | undefined = generic;
      while (ancestor && ancestor !== entity) ancestor = this.clusterOf.get(ancestor)?.generic;
      if (ancestor) {
        this.unsure.add(entity);
        this.fail(`${q(entity.name)} cannot be a category of itself${generic === entity ? '' : `, by way of ${q(generic.name)}`}`, span);
        continue;
      }
      this.clusterOf.set(entity, category);
      entity.dependent = true;
      category.members.push(entity);
    }
    this.clusters.push({ category, decl });
  }

  private checkDiscriminators(): void {
    this.clusters.forEach(({ category, decl }, i) => {
      const { generic, discriminator } = category;
      const span = decl.discriminator?.span ?? decl.generic.span;
      if (discriminator === undefined) {
        if (this.level !== 'ER') {
          this.warn(`the categories of ${q(generic.name)} have no discriminator`, span, `name the attribute that tells them apart: category ${q(generic.name)} by "..." into ...`);
        }
        return;
      }
      const id = labelKey(discriminator);
      if (this.clusters.slice(0, i).some(({ category: c }) => c.generic === generic && labelKey(c.discriminator ?? '') === id)) {
        this.fail(`${q(discriminator)} already tells other categories of ${q(generic.name)} apart`, span, 'each set of categories needs its own discriminator');
      }
      if (this.level === 'ER') return;

      // It is an attribute of the generic entity or of one of its own generic entities.
      const available: Attribute[] = [];
      for (let e: Entity | undefined = generic; e; e = this.clusterOf.get(e)?.generic) available.push(...e.primaryKey, ...e.attributes);
      const attribute = available.find((a) => a.key === id);
      if (!attribute) {
        const guess = closest(discriminator, available.map((a) => a.name));
        this.fail(`the discriminator ${q(discriminator)} is not an attribute of ${q(generic.name)}`, span, guess ? `did you mean "${guess}"?` : `add it to the entity: attribute ${q(discriminator)}`);
        return;
      }
      category.discriminator = attribute.name;
      if (category.complete && attribute.optional) {
        this.fail(`the categories of ${q(generic.name)} are complete, so the discriminator ${q(attribute.name)} cannot be optional`, span, 'remove its (O), or remove `complete`');
      }
    });
  }

  // -- keys -----------------------------------------------------------------------------------

  /** An ER model says nothing about keys: attributes are only names, and only categories are dependent. */
  private dropKeys(): void {
    for (const e of this.entities.values()) {
      e.attributes = [...e.primaryKey, ...e.attributes].filter((a) => !a.foreign).map((a) => ({ ...a, optional: false, alternate: [] }));
      e.primaryKey = [];
      e.dependent = this.clusterOf.has(e);
    }
  }

  private migrateKeys(): void {
    for (const e of this.entities.values()) this.completeKey(e, []);
    for (const link of this.links) {
      if (link.relation.kind === 'mandatory' || link.relation.kind === 'optional') this.addForeignKey(link);
    }

    for (const e of this.entities.values()) {
      if (this.unsure.has(e)) continue;
      // A dependent entity without a key has a parent without one, which is reported there.
      if (e.primaryKey.length === 0 && !e.dependent) {
        this.fail(`${q(e.name)} has no primary key`, e.span, 'add one: key "..."; or set `level ER` to draw the model without keys');
      }
      for (const a of [...e.primaryKey, ...e.attributes]) if (a.foreign) this.checkForeign(e, a);
    }
  }

  /** Checks a foreign key attribute's marks against the relations that bring it in. */
  private checkForeign(e: Entity, a: Attribute): void {
    const optional = this.migrated.get(a);
    if (optional === undefined) {
      const parents = this.links.filter((l) => l.relation.child === e).map((l) => l.relation.parent);
      if (parents.some((p) => p.primaryKey.length === 0)) return;
      const guess = closest(a.name, parents.flatMap((p) => p.primaryKey.map((k) => k.name)));
      this.fail(`${q(a.name)} of ${q(e.name)} is marked (FK), but no relation brings it there`, a.span, guess ? `did you mean "${guess}"?` : 'add the relation it comes from, or remove the (FK)');
    } else if (optional && !e.primaryKey.includes(a)) {
      a.optional = true;
    } else if (a.optional) {
      this.fail(`${q(a.name)} of ${q(e.name)} cannot be optional, because the relation it comes from is not`, a.span, 'mark the relation `optional`, or remove the (O)');
    }
  }

  /** Fills in the primary key of `e` from its generic entity and its identifying parents. */
  private completeKey(e: Entity, path: readonly Entity[]): void {
    const state = this.keyState.get(e);
    if (state === 'done') return;
    if (state === 'busy') {
      const loop = path.slice(path.indexOf(e));
      for (const x of loop) this.unsure.add(x);
      this.fail(`${q(e.name)} is identified by itself: ${[...loop, e].map((x) => flatLabel(x.name)).join(' → ')}`, e.span, 'make one of the relations between them non-identifying');
      return;
    }
    this.keyState.set(e, 'busy');
    const added: Attribute[] = [];
    const cluster = this.clusterOf.get(e);
    if (cluster) {
      const { generic } = cluster;
      this.completeKey(generic, [...path, e]);
      if (this.unsure.has(generic)) this.unsure.add(e);
      const own = e.primaryKey.find((a) => !a.foreign);
      if (own) {
        this.unsure.add(e);
        this.fail(`${q(e.name)} is a category of ${q(generic.name)}, so it has the same key`, own.span, `remove ${q(own.name)} from the key; the key of ${q(generic.name)} is filled in for you`);
      } else {
        for (const from of generic.primaryKey) this.place(e, { from, as: from.name }, generic, { inKey: true, optional: false, added });
      }
    }
    for (const link of this.links) {
      const { relation, decl } = link;
      if (relation.child !== e || relation.kind !== 'identifying') continue;
      this.completeKey(relation.parent, [...path, e]);
      if (this.unsure.has(relation.parent)) {
        this.unsure.add(e);
        continue;
      }
      if (!this.checkRoles(link) || this.repeatsKey(link)) continue;
      for (const migrant of migrants(relation, decl)) {
        if (cluster && !cluster.generic.primaryKey.some((a) => a.key === labelKey(migrant.as))) {
          this.fail(`${q(e.name)} is a category of ${q(cluster.generic.name)}, so ${q(relation.parent.name)} cannot add ${q(migrant.as)} to its key`, relation.span, 'leave out `identifying`');
        } else {
          this.place(e, migrant, relation.parent, { inKey: true, optional: false, added, span: relation.span });
        }
      }
    }
    e.primaryKey = [...added, ...e.primaryKey];
    this.keyState.set(e, 'done');
  }

  /** Adds the foreign key of a non-identifying relation to its child. */
  private addForeignKey(link: Link): void {
    const { relation, decl } = link;
    const { parent, child, phrase, kind, span } = relation;
    if (this.unsure.has(parent)) {
      this.unsure.add(child);
      return;
    }
    if (!this.checkRoles(link)) return;
    const incoming = migrants(relation, decl);

    const same = parent === child ? incoming.find((m) => m.from.key === labelKey(m.as)) : undefined;
    if (same) {
      this.unsure.add(child);
      return this.fail(`${q(child.name)} refers to itself, so its foreign key needs a role name to differ from its key`, span, `for example: role ${q(same.as)} as ${q(`parent-${same.as}`)}`);
    }
    if (this.repeatsKey(link)) return;

    const placed = incoming.map((m) => this.place(child, m, parent, { inKey: false, optional: kind === 'optional', added: child.attributes, span }));
    if (placed.length > 0 && placed.every((a) => a && child.primaryKey.includes(a))) {
      this.fail(`the whole key of ${q(parent.name)} is in the key of ${q(child.name)}, so ${q(phrase)} is an identifying relation`, span, 'add `identifying` after the names');
    }
  }

  /**
   * Reports a relation that gives its child the very foreign key an earlier relation with the same
   * parent gives it. The two would merge, and both lead to the same instance of the parent.
   */
  private repeatsKey(link: Link): boolean {
    const { parent, child, phrase, span } = link.relation;
    const names = (l: Link) => migrants(l.relation, l.decl).map((m) => m.as);
    const same = (l: Link) => labelKey(names(l).join('\n')) === labelKey(names(link).join('\n'));
    const twin = this.links
      .slice(0, this.links.indexOf(link))
      .find((l) => l.relation.parent === parent && l.relation.child === child && l.relation.kind !== 'many-to-many' && same(l));
    const [first] = migrants(link.relation, link.decl);
    if (!twin || !first) return false;
    this.fail(
      `${q(phrase)} and ${q(twin.relation.phrase)} give ${q(child.name)} the same foreign key, ${names(link).map(q).join(', ')}`,
      span,
      `both would always lead to the same ${q(parent.name)}; give one a role name: role ${q(first.from.name)} as "other-${first.as}"`,
    );
    return true;
  }

  /** Whether the relation's role names are for key attributes of its parent; reports it if not. */
  private checkRoles({ relation: { parent, child }, decl }: Link): boolean {
    const before = this.errors.length;
    const seen = new Set<string>();
    for (const { attribute, role } of decl.roles) {
      const key = labelKey(attribute.text);
      const keys = parent.primaryKey.map((a) => a.name);
      if (keys.length > 0 && !parent.primaryKey.some((a) => a.key === key)) {
        const guess = closest(flatLabel(attribute.text), keys);
        this.fail(`${q(attribute.text)} is not in the primary key of ${q(parent.name)}`, attribute.span, guess ? `did you mean "${guess}"?` : `its key is ${keys.map(q).join(', ')}`);
      } else if (seen.has(key)) {
        this.fail(`${q(attribute.text)} gets two role names`, role.span);
      } else if (labelKey(role.text) === '') {
        this.fail('the role name is empty', role.span);
      }
      seen.add(key);
    }
    if (this.errors.length === before) return true;
    this.unsure.add(child);
    return false;
  }

  /**
   * Puts a migrated attribute into `e`, or finds it there: a foreign key of the same name is the
   * same attribute. An attribute of that name that `e` owns is a clash.
   */
  private place(
    e: Entity,
    { from, as }: Migrant,
    parent: Entity,
    { inKey, optional, added, span }: { inKey: boolean; optional: boolean; added: Attribute[]; span?: Span },
  ): Attribute | undefined {
    const key = labelKey(as);
    let attribute = [...added, ...e.primaryKey, ...e.attributes].find((a) => a.key === key);
    if (!attribute) {
      attribute = { name: as, key, foreign: true, optional: false, alternate: [], span };
      added.push(attribute);
    } else if (!attribute.foreign) {
      this.fail(
        `${q(attribute.name)} of ${q(e.name)} has the name of the key that ${q(parent.name)} gives it`,
        attribute.span,
        `if it is that foreign key, mark it ${q(attribute.name)} (FK); if not, rename it, or rename the foreign key: role ${q(from.name)} as "..."`,
      );
      return undefined;
    } else if (inKey && e.attributes.includes(attribute)) {
      this.fail(`${q(attribute.name)} helps to identify ${q(e.name)}, so it belongs in its key`, attribute.span, 'move it to `key`, or remove it: foreign keys are filled in for you');
    }
    if (key !== from.key) attribute.base ??= from.name;
    this.migrated.set(attribute, (this.migrated.get(attribute) ?? true) && optional);
    return attribute;
  }

  /** The single-owner rule: an attribute belongs to one entity, and gets into others by migrating. */
  private checkOwners(): void {
    const owners = new Map<string, { entity: Entity; attribute: Attribute }[]>();
    for (const entity of this.entities.values()) {
      for (const attribute of [...entity.primaryKey, ...entity.attributes]) {
        if (!attribute.foreign) owners.set(attribute.key, [...(owners.get(attribute.key) ?? []), { entity, attribute }]);
      }
    }
    for (const list of owners.values()) {
      const second = list[1];
      if (!second) continue;
      const names = list.map((o) => q(o.entity.name));
      const better = `${flatLabel(second.entity.name).toLowerCase().replaceAll(' ', '-')}-${second.attribute.name}`;
      this.warn(
        `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} each own an attribute ${q(second.attribute.name)}; in IDEF1X an attribute belongs to one entity`,
        second.attribute.span,
        `say whose it is, as in "${better}"`,
      );
    }
  }

  // -- views ----------------------------------------------------------------------------------

  private readViews(): DataView[] {
    const all = [...this.entities.values()];
    if (this.doc.views.length === 0) return [this.buildView(this.meta.title ?? this.meta.project ?? 'Data Model', all)];
    const names = new Set<string>();
    const shown = new Set<Entity>();
    const views = this.doc.views.map((decl) => {
      const name = normalizeLabel(decl.name.text);
      if (name === '') this.fail('view name is empty', decl.name.span);
      else if (names.has(labelKey(name))) this.fail(`two views are called ${q(name)}`, decl.name.span);
      names.add(labelKey(name));
      const entities = new Set(decl.entities.map((n) => this.find(n)).filter((e) => e !== undefined));
      for (const e of entities) shown.add(e);
      return this.buildView(name, [...entities]);
    });
    for (const e of all) if (!shown.has(e)) this.warn(`${q(e.name)} is in no view, so the PDF does not show it`, e.span);
    return views;
  }

  /** The view of `entities`, with every relation and category between them. */
  private buildView(name: string, entities: Entity[]): DataView {
    const has = (e: Entity) => entities.includes(e);
    return {
      name,
      entities,
      relations: this.links.map((l) => l.relation).filter((r) => has(r.parent) && has(r.child)),
      categories: this.clusters.flatMap(({ category: c }) => {
        const members = c.members.filter(has);
        if (!has(c.generic) || members.length === 0) return [];
        // With some categories left out, the ones shown are not the complete set.
        return [{ ...c, members, complete: c.complete && members.length === c.members.length }];
      }),
    };
  }
}

/** The parent's key attributes and the names they get in the child. */
function migrants({ parent }: Relation, decl: RelationDecl): Migrant[] {
  const roles = new Map(decl.roles.map((r) => [labelKey(r.attribute.text), flatLabel(r.role.text)]));
  return parent.primaryKey.map((from) => ({ from, as: roles.get(from.key) || from.name }));
}
