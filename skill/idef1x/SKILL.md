---
name: idef1x
description: Writes IDEF1X data models in the idef0 text language (.idef1x files), which compiles them to IDEF1X diagrams in PDF. Use when asked to model data, a database schema or entities and their relationships in IDEF1X, or to write, extend or fix a .idef1x file.
---

# Writing IDEF1X models

IDEF1X shows what a system keeps data about: entities (boxes), their attributes, and the
relations between them (lines). You write what each entity owns and how the entities relate. The
compiler works out the foreign keys and draws the diagram.

## How to build a model

1. List the entities: the things data is kept about, each named with a singular noun ("Order").
2. Give each one a primary key, and the attributes that belong to it and to nothing else.
3. Relate them. Every relation goes from a parent to a child: one parent has many children, and
   the child is the one that refers to the parent. Name it with a verb phrase.
4. For every relation ask: is a child identified only together with its parent? An order line is
   line 3 *of an order*, so that relation is `identifying`. An order has its own number, so its
   relation with the customer is not.
5. Turn every many-to-many relation into an entity between the two, with an identifying relation
   from each.

## Example

```idef1x
title  "Library"
status draft

entity "Member" {
  key       "member-no"
  attribute "member-name", "email" (AK1), "phone" (O)
}

entity "Item" {
  key       "item-no"
  attribute "item-title", "item-type"
}

entity "Book" { attribute "isbn" (AK1), "author" }
entity "Disc" { attribute "playing-time" }

entity "Copy" {
  key       "copy-no"
  attribute "shelf"
}

entity "Loan" {
  key       "loan-no"
  attribute "lent-on", "returned-on" (O)
}

relation "Item"   "is available as"  "Copy"   identifying P
relation "Copy"   "is lent in"       "Loan"
relation "Member" "takes / is of"    "Loan"
relation "Member" "is guarantor for" "Member" optional role "member-no" as "guarantor-no"

category "Item" by "item-type" into "Book", "Disc" complete
```

Here Copy gets the key `item-no (FK), copy-no`, and Loan gets `item-no (FK)`, `copy-no (FK)` and
`member-no (FK)` below its key. None of them is written in the source.

## Syntax

- Settings come first, one per line: `title`, `author`, `project`, `abbreviation`, `date`, `rev`, `status`
  (`working`, `draft`, `recommended` or `publication`), `purpose`, `viewpoint`, `page` (`A4`,
  `A3`, `letter` or `tabloid`) and `level`.
- `entity "Name" { key "a", "b"; attribute "c", "d" }`. Both lists are optional: an entity can get
  its whole key from its parents.
- Marks go after an attribute: `(O)` optional, `(AK1)` part of alternate key 1. Attributes with
  the same number form one key.
- `relation "Parent" "verb phrase" "Child"`, then any of the words below, in any order.
- `category "Generic" by "attribute" into "Kind A", "Kind B"`, with `complete` at the end if there
  are no other kinds. The attribute after `by` belongs to the generic entity and tells the kinds
  apart.
- `view "Name" shows "Entity", "Entity"` makes a page with only these entities. Without views, one
  page shows everything. Use views when a model has more than about 15 entities.
- Names go in double quotes; a single word may go without. Comments start with `#`.

| After a relation       | Meaning                                                                |
| ---------------------- | ---------------------------------------------------------------------- |
| nothing                | not identifying: the parent's key goes below the line in the child     |
| `identifying`          | the parent's key becomes part of the child's key                       |
| `optional`             | not identifying, and a child may have no parent                        |
| `P`, `Z`, `3`, `2-5`   | children per parent: one or more, zero or one, exactly 3, from 2 to 5; without it, zero or more |
| `role "a" as "b"`      | the parent's key attribute `a` is called `b` in the child              |
| `many-to-many`         | only in a first sketch, with `level ER`                                |

`level ER` draws a sketch without keys, `level KB` keys only, and `level FA` (the default)
everything.

## Foreign keys

Do not write them. The compiler copies the parent's key into the child and marks it `(FK)`. You
need to say something about them only when:

- **two relations lead from the same parent to the same child**, or an entity relates to itself:
  give the foreign keys different names with `role`;
- a foreign key should stand at a certain place, or be part of an alternate key: list it with
  `(FK)`, as in `attribute "customer-no" (FK) (AK1)`.

A category entity has the key of its generic entity, so it has no `key` of its own.

## Before you finish

- Attribute names are unique in the whole model: "customer-name" and "product-name", not "name"
  twice. A name says whose attribute it is.
- Every attribute depends on the whole key of its entity and on nothing else. If it does not, it
  belongs to another entity.
- Read every relation aloud: "a Member takes zero or more Loans". If the other direction is the
  true one, the parent and the child are swapped.
- If the `idef0` command is available, run `idef0 --check model.idef1x`. It reports every problem
  with its line number and a hint.
