# idef0-dsl

A small text language for [IDEF0](https://en.wikipedia.org/wiki/IDEF0) function models and
[IDEF1X](https://en.wikipedia.org/wiki/IDEF1X) data models, and a compiler that turns a model
into a PDF. You write activities and their arrows, or entities and their relations; the compiler
connects them, checks the model against the rules of the standard, lays out every diagram and
draws it on the standard form.

Try it in the browser: [fxeqxmulfx.github.io/idef0](https://fxeqxmulfx.github.io/idef0/).

```idef0
title     "Custom Furniture Workshop"
purpose   "Show how a customer order becomes delivered furniture"
viewpoint "Workshop manager"

activity "Make Custom Furniture" {
  input     "Customer Order", "Raw Timber"
  control   "Building Codes", "Budget"
  output    "Delivered Furniture", "Invoice"
  mechanism "Carpenters", "Workshop Tools"

  activity "Design Piece" {
    input     "Customer Order"
    control   "Building Codes"
    output    "Drawings"
    mechanism "Carpenters"
  }
  # ... more sub-activities
}
```

```sh
idef0 examples/workshop.idef0      # writes examples/workshop.pdf
```

The PDF has one page per diagram: the A-0 context diagram first, then each decomposition in
node order (A0, A1, A11, …). See [examples/workshop.idef0](examples/workshop.idef0) and the PDF
made from it, [examples/workshop.pdf](examples/workshop.pdf).

A data model looks like this; see [Data models (IDEF1X)](#data-models-idef1x),
[examples/orders.idef1x](examples/orders.idef1x) and its PDF,
[examples/orders.pdf](examples/orders.pdf):

```idef1x
entity "Customer"   { key "customer-no"; attribute "customer-name" }
entity "Order"      { key "order-no"; attribute "order-date" }
entity "Order Line" { key "line-no"; attribute "quantity" }

relation "Customer" "places"      "Order"
relation "Order"    "consists of" "Order Line" identifying P
```

## Install

You need Node.js 22.18 or later. The package is not in the npm registry; install it from GitHub:

```sh
npm install github:fxeqxmulfx/idef0                     # npm 11 or older
npm install --allow-git=root github:fxeqxmulfx/idef0    # npm 12 or newer
```

This adds `idef0-dsl` to your project, with its [API](#typescript-api) and the `idef0` command
(`npx idef0 model.idef0`). To stay on one version, add a commit: `github:fxeqxmulfx/idef0#<commit>`.

npm 12 installs from git only when it is told to; put `allow-git=root` in your project's `.npmrc`
and `npm ci` will do so too. It may also report that the package's `prepare` script is not
approved. The package is built all the same, so there is nothing to approve.

To work on the code, or to use the command everywhere, clone the repository instead:

```sh
git clone https://github.com/fxeqxmulfx/idef0.git
cd idef0
npm install       # also compiles src/ to dist/
npm link          # optional: puts the idef0 command on your PATH
```

Without `npm link`, run `npm exec idef0 -- model.idef0` inside this folder. You can also run
`node src/cli.ts model.idef0`, which runs the TypeScript sources directly and needs no build.

## Function models (IDEF0)

### Activities and arrows

An `activity` is a box. Its body lists the arrows on each of its four sides, by ICOM role:

| Keyword     | Short forms         | Side of the box |
| ----------- | ------------------- | --------------- |
| `input`     | `inputs`, `in`, `I` | left            |
| `control`   | `controls`, `ctrl`, `C` | top         |
| `output`    | `outputs`, `out`, `O` | right         |
| `mechanism` | `mechanisms`, `mech`, `M` | bottom    |

Separate several labels with commas. A role can appear more than once; `;` between statements
is optional, so short activities fit on one line:

```idef0
activity "Bake" { input "Dough"; control "Recipe"; output "Bread"; mechanism "Oven", "Baker" }
```

Name an activity with a verb phrase ("Bake Bread") and an arrow with a noun phrase ("Fresh
Bread"). A name that is only "Process" or "Input" gets a warning, as do two boxes of one diagram
with the same name.

Labels are strings in double quotes. A label that is a single word may go without quotes.
Inside a string, `\n` forces a line break in the drawn label, and `\"` and `\\` write a quote
and a backslash. A string ends on the line it starts on.

Comments are `# …`, `// …` and `/* … */`. `function` is accepted as a synonym of `activity`.

### Decomposition and how arrows connect

Nesting activities decomposes the outer one: its sub-activities become the boxes of its own
diagram. The file has exactly one top-level activity, the A0 function. Node numbers follow from
the nesting: the children of A0 are A1, A2, …, the children of A3 are A31, A32, … You may write
a node number before a name (`activity A2 "Prepare Materials"`) and the compiler checks it.

Arrows connect **by label**. Within one decomposition:

- an output of one sub-activity connects to every input, control or mechanism of a sibling
  with the same label. One source and several destinations draws as a fork; several sources
  and one destination draws as a join;
- an input, control or mechanism of the parent comes in from the edge of the diagram (the
  frame) to the sub-activities that use it;
- an output of the parent leaves through the right edge, from the sub-activities that produce it.

Matching ignores case, extra spaces and line breaks. If the same arrow is spelled differently
in two places, the compiler warns you, because the diagram can show only one spelling.

Every arrow has to go somewhere. A sub-activity input with no source, an output nobody uses, or
a parent arrow that no sub-activity picks up is an error. The error message suggests the closest
existing label when you have probably mistyped one.

### Tunneled arrows

Put a label in parentheses to tunnel the arrow: it is drawn with IDEF0's parentheses and is
exempt from the connection rules at one level.

- On an activity that has a decomposition, `control ("Safety Rules")` means the arrow is not
  shown on the decomposition. The parentheses are drawn at the box end.
- On a sub-activity, `mechanism ("Spray Booth")` means the arrow comes from outside the
  parent: it enters at the frame, parentheses at the frame end, with no ICOM code. A tunneled
  output leaves through the frame the same way.

```idef0
activity "Sand and Finish" {
  input     "Frame"
  control   "Drawings", ("Finish Spec")
  output    "Finished Frame"
  mechanism "Carpenters", ("Spray Booth")
}
```

### Arrows made up of others

One arrow can carry several things: on the A-0 diagram "Papers" is enough, while inside one
activity needs the order and another the drawing. Say once, outside the activities, what the
arrow consists of:

```idef0
purpose   "Show who needs which papers"
viewpoint "Workshop manager"

bundle "Papers" of "Order", "Drawing"

activity "Make Furniture" {
  input   "Papers"
  control "Budget"
  output  "Furniture"

  activity "Plan Work"   { input "Order"; control "Budget"; output "Work Plan" }
  activity "Build Piece" { input "Drawing"; control "Work Plan"; output "Piece" }
  activity "Pack Piece"  { input "Piece"; control "Order"; output "Furniture" }
}
```

On A0, "Papers" comes in and forks, and each branch is labelled with the part it carries. It works
the other way around as well: when sub-activities output the parts and their parent, or another
sub-activity, has "Papers", the parts join into it.

- It holds for the whole model, on every diagram, and a part can be a bundle itself.
- An arrow with the same label comes first. If a sibling outputs an "Order", that is the one the
  others get.
- An activity that takes "Papers" gets the whole.
- The compiler warns you when a diagram leaves out a part, such as a "Drawing" that comes in with
  the papers but that nobody takes.

### Call arrows

`call` says that another box details this activity, in this model or a different one. The activity
then has no sub-activities. The call is drawn as a short arrow down from the box, labelled with
the box it leads to.

```idef0
activity "Upholster Seat" {
  input   "Frame"
  control "Drawing"
  output  "Seat"
  call    "MFG/A21"
}
```

Write a node number (`A21`, or `A2.1` for box 1 on diagram A2), after the name of the model and a
slash if it is in another one. The name of this model is its `abbreviation`. The compiler checks
calls inside the model: the box must exist, must not lead back to the caller, and should be
decomposed.

A call can list several boxes: `call "MFG/A21", "MFG/A22"`. The standard requires a model note
that says when it calls which, and also one that relates the arrows when a box and the one it
calls have different ones. The compiler warns you when such a note is missing.

### Model notes

A `note` in an activity is about its box. One in parentheses is about the arrow or call before it:

```idef0
activity "Saw Timber" {
  input   "Timber" (note "Oak or ash")
  control "Cut List"
  output  "Parts", "Offcuts" (note "Sold as firewood")
  call    "MFG/A21" (note "Timber is called Stock there")
  note    "Every Monday"
}
```

The notes of a diagram are numbered from 1. The number appears in a small box next to what the
note is about, and the text below the diagram. The same text in several places of a diagram is one
note.

### Settings

Settings go at the top of the file, one per line:

| Setting     | Used for                                                                 |
| ----------- | ------------------------------------------------------------------------ |
| `title`     | PDF title; also the PROJECT field when `project` is not set              |
| `author`    | AUTHOR field                                                             |
| `project`   | PROJECT field                                                            |
| `abbreviation` | short name of the model, put before the number in the NODE field: `MFG/A21` |
| `date`      | DATE field                                                               |
| `rev`       | REV field                                                                |
| `status`    | `working` (default), `draft`, `recommended` or `publication`, ticked in the header |
| `purpose`   | why the model exists, printed on the A-0 diagram; IDEF0 requires it      |
| `viewpoint` | whose view the model takes, printed on the A-0 diagram; IDEF0 requires it |
| `page`      | `A4` (default), `A3`, `letter` or `tabloid`, always landscape            |
| `font`      | a TrueType/OpenType file for all text, relative to the model file        |

### What the PDF shows

Each page is an IDEF0 diagram on the standard form:

- **Header:** USED AT, AUTHOR, PROJECT, NOTES 1–10, DATE, REV, the status boxes, READER and
  DATE. The CONTEXT cell shows the parent diagram in miniature with this diagram's box filled
  in and the parent's number below it, or "TOP" on A-0.
- **Footer:** NODE (with the model's `abbreviation`, if it has one), TITLE (the name of the activity being decomposed) and NUMBER (`page / pages`).
- **Boxes** are placed on a diagonal "staircase", with their box numbers in the lower right
  corner.
- **Arrows** are routed automatically with rounded bends. Forks and joins share their common
  line, and branches with only a part of a bundle have a label of their own. Feedback to a control goes "up and over"; feedback to an input or mechanism goes "down
  and under".
- **ICOM codes** (I1, C2, O1, M1, …) mark each boundary arrow with its position on the parent
  box.
- **Tunnels** are drawn with parentheses.
- **Detail references** (`p. 3`) appear under a box that has its own decomposition.
- **Call arrows** point down from a box that another one details.
- **Model notes** have their number in the diagram and their text below it.

Codes are kept in order along each edge (I1 above I2, C1 left of C2) wherever that costs no
crossings.

The PDF also has links: click a decomposed box to go to its diagram, or the CONTEXT cell to go
to the parent. The bookmarks list every diagram.

Text uses the built-in Helvetica when every character fits its encoding. For other scripts
(Cyrillic, Greek, CJK, …) the compiler embeds a Unicode font it finds on the system (DejaVu,
Noto or Liberation Sans on Linux, Arial on macOS and Windows). If it finds none, pass one with
`--font` or the `font` setting.

The layout is automatic; there is no manual positioning. IDEF0 requires 3 to 6 boxes on a
diagram. The compiler warns about other numbers and accepts at most 9. Diagrams that do not fit
the page at full size are scaled down.

The rules are those of the standard,
[FIPS 183](https://nvlpubs.nist.gov/nistpubs/Legacy/FIPS/fipspub183.pdf). Context diagrams above
A-0 and pages for text, glossary or illustrations are not supported.

## Data models (IDEF1X)

An IDEF1X model has the same settings, names and comments as an IDEF0 one, but its statements are
entities, relations, categories and views. A file holds one model, in one of the two languages;
the text tells which. The rules are those of the standard,
[FIPS 184](https://nvlpubs.nist.gov/nistpubs/Legacy/FIPS/fipspub184.pdf).

### Entities

```idef1x
entity "Customer" {
  key       "customer-no"
  attribute "customer-name", "email" (AK1), "phone" (O)
}
```

`key` lists the primary key, drawn above the line in the box, and `attribute` (or `attr`)
everything else. Marks follow an attribute as they do in the diagram:

| Mark            | Meaning                                                                      |
| --------------- | ---------------------------------------------------------------------------- |
| `(O)`           | optional: it may have no value                                               |
| `(AK1)`, `(AK2)`, … | part of alternate key 1, 2, …                                            |
| `(FK)`          | a foreign key; only needed to choose its place or add it to an alternate key |

### Relations and foreign keys

A relation names the parent, a verb phrase and the child, and then says what is special about it:

```idef1x
relation "Customer" "places / is placed by" "Order"
relation "Order"    "consists of"           "Order Line" identifying P
relation "Employee" "supervises"            "Employee"   optional role "employee-no" as "supervisor-no"
```

| Written                | Meaning                                                      | Drawn                              |
| ---------------------- | ------------------------------------------------------------ | ---------------------------------- |
| nothing                | the child has a key of its own and always one parent         | dashed line                        |
| `optional`             | the same, but a child can be without a parent                | dashed line, diamond at the parent |
| `identifying`          | the parent's key is part of the child's key                  | solid line, rounded child          |
| `many-to-many`         | only with `level ER`                                         | solid line, dots at both ends      |
| `P`, `Z`, `3`, `2-5`   | a parent has one or more, zero or one, 3, or 2 to 5 children; otherwise zero or more | beside the dot |
| `role "a" as "b"`      | the parent's key attribute `a` is called `b` in the child    | `b.a (FK)`                         |

**You don't write foreign keys.** The compiler copies the primary key of every parent into its
children: above the line for an identifying relation, below it for others, and marked `(O)` if
the relation is optional. Keys that arrive by several paths under one name are one attribute, as
the standard has it. When two relations join the same two entities, or an entity is related to
itself, `role` keeps the keys apart; the compiler tells you when one is missing.

A many-to-many relation can give the cardinality at both ends: `many-to-many P/2-5` is `P` at the
second entity and `2-5` at the first.

### Categories

```idef1x
category "Payment" by "payment-method" into "Card Payment", "Bank Transfer" complete
```

Each category entity is a kind of the generic entity and gets its key. The attribute after `by`,
the discriminator, belongs to the generic entity and tells the kinds apart. `complete` says that
there are no other kinds, which draws a second line under the circle.

### Levels and views

`level`, a setting, chooses how much the diagram shows: `ER` (entities and relations, without
keys; for a first sketch), `KB` (only attributes that are part of a key) or `FA` (everything; the
default). At the ER level entities need no keys, and relations can be many-to-many.

A model is drawn on one page. A large one is easier to read as several views, each with a page of
its own that shows some of the entities and everything between them:

```idef1x
view "Ordering" shows "Customer", "Order", "Order Line"
view "Paying"   shows "Order", "Payment", "Card Payment", "Bank Transfer"
```

The form is the same as for IDEF0, except that the last cell of the header shows the level, NODE
is the number of the view, and the purpose and viewpoint are on the first page.

## Command line

```
Usage: idef0 <model.idef0 | model.idef1x> [options]

Options:
  -o, --output <file>  PDF to write (default: the input name with .pdf)
      --page <size>    page size: A4, A3, letter, tabloid (default: the model's, else A4)
      --font <file>    TrueType/OpenType font for all text (for scripts Helvetica lacks)
      --check          check the model and report problems, but write nothing
  -h, --help           show this help
  -v, --version        show the version
```

Problems are reported the way compilers report them, with the line, the source and a hint:

```
model.idef0:40:17: error: input "Cut Part" of A31 "Assemble Frame" has no source: no activity in A3 outputs it, and A3 does not take it as an input, control or mechanism
  40 |       input     "Cut Part"
     |                 ^^^^^^^^^^
  = hint: did you mean "Cut Parts"?
```

Warnings point out things the standards discourage but that still compile, such as an activity
without a control, a decomposition with fewer than 3 boxes, or two entities with an attribute of
the same name. The exit code is 0 on success (warnings
included), 1 when the model has errors or a file cannot be read or written, and 2 for wrong usage.

## Web editor

```sh
npm run web            # serves the editor at http://localhost:5173
```

The editor shows the model source on the left and the PDF on the right, redrawn as you type,
with a **Download PDF** button. The source has syntax highlighting, and problems are underlined
in it and listed under it; click one in the list to jump to it. While the source has errors,
the last good PDF stays on screen, dimmed. The source is kept in the browser between visits.

**Open** and **Save** (Ctrl+O and Ctrl+S, or ⌘O and ⌘S on a Mac) read and write `.idef0` and
`.idef1x` files. The editor sees from the text which of the two languages it is in, and
**Examples** has a model in each to start from.
In Chrome and Edge, Save writes back to the file you opened, and Shift+Ctrl+S saves to a new
file. Other browsers can't write to your files, so Save downloads the source instead. Opening a
file or an example can be undone with Ctrl+Z.

For text that Helvetica cannot show (Cyrillic, Greek, …) the editor uses DejaVu Sans, which it
loads the first time a model needs it. The `font` setting only works on the command line.

The **Skill** button shows short guides to writing models,
[skill/SKILL.md](skill/SKILL.md) for IDEF0 and [skill/idef1x/SKILL.md](skill/idef1x/SKILL.md) for
IDEF1X. The same files are Agent Skills for AI assistants: paste one into a chat, or save it as
`~/.claude/skills/idef0/SKILL.md` or `~/.claude/skills/idef1x/SKILL.md`, and Claude Code will use
it when you ask for such a model.

Everything runs in the browser, so `npm run web:build` makes a static site in `web/dist/` that
any static host can serve. `npm run web:preview` serves that build locally.

### Installing it as an app

The built site is a progressive web app: it can be installed, and then has its own window and
icon and works without a network. In Chrome and Edge, use the **Install** button, which appears
when the browser offers it. In Safari, choose *Share → Add to Home Screen* on an iPhone or iPad,
or *File → Add to Dock* on a Mac. Installing needs HTTPS or localhost.

After the first visit the site also opens offline without being installed. Online, it opens in its
newest version.

## TypeScript API

```ts
import { writeFile } from 'node:fs/promises';
import { compile } from 'idef0-dsl';

const { pdf, warnings } = await compile(source);   // source: the text of a .idef0 file
await writeFile('model.pdf', pdf);
```

`compile(source, options?)` returns `{ pdf, model, layouts, warnings }` and throws an
`Idef0Error` whose `diagnostics` list every problem. Print them with
`formatDiagnostic(diagnostic, source, fileName)`. The options are `page`, `font`, `boldFont`,
`baseDir` (the folder a relative `font` setting is relative to) and `style` (layout sizes and
font sizes; see `DEFAULT_STYLE`). `check(source)` validates a model without rendering it.

`compileIdef1x` and `checkIdef1x` do the same for data models:

```ts
import { compileIdef1x } from 'idef0-dsl';

const { pdf, model } = await compileIdef1x(`
  entity "Customer" { key "customer-no" }
  entity "Order"    { key "order-no" }
  relation "Customer" "places" "Order"
`);
model.entities[1].attributes;   // customer-no, with foreign: true
```

`notationOf(source)` tells which language a source is in: `'idef0'`, `'idef1x'`, or `undefined` if
it has no statement yet.

The package is an ES module with types; CommonJS code can `require` it. In a browser, import from
`idef0-dsl/browser`. It has the same functions without the parts that need Node: PDFs are
`Uint8Array`s, and a font is passed as bytes in the `fonts` option instead of `font`.

### Building models in code

Instead of text, you can build a model with functions and compile that. For IDEF0:

```ts
import { activity, compile, model, toSource, tunnel } from 'idef0-dsl';

const doc = model(
  { title: 'Tea', purpose: 'Show how tea is made', viewpoint: 'Host' },
  activity('Make Tea', { input: ['Water', 'Tea Leaves'], control: 'Recipe', output: 'Cup of Tea', mechanism: 'Kettle' }, [
    activity('Boil Water', { input: 'Water', control: 'Recipe', output: 'Hot Water', mechanism: 'Kettle' }),
    activity('Steep', { input: ['Hot Water', 'Tea Leaves'], control: ['Recipe', tunnel('Taste')], output: 'Brewed Tea', mechanism: 'Kettle' }),
    activity('Serve', { input: 'Brewed Tea', control: 'Recipe', output: 'Cup of Tea', mechanism: 'Kettle' }),
  ]),
);

const { pdf } = await compile(doc);
const text = toSource(doc);   // the same model as .idef0 source
```

`activity(name, arrows, children)` takes one label or an array per role. `tunnel(label)` marks
a tunneled arrow, and `model(settings, top)` takes the settings listed above. Next to the arrows,
an activity can have a `call` and a `note`; `withNote` attaches a note to an arrow or a call; and
bundles are the third argument of `model`:

```ts
import { activity, bundle, model, withNote } from 'idef0-dsl';

const saw = activity('Saw Timber', {
  input: 'Timber',
  control: 'Cut List',
  output: ['Parts', withNote('Offcuts', 'Sold as firewood')],
  call: 'MFG/A21',
  note: 'Every Monday',
});
const doc = model({ title: 'Saw Mill' }, saw, [bundle('Papers', ['Order', 'Drawing'])]);
```

For IDEF1X:

```ts
import { attribute, category, compileIdef1x, dataModel, entity, relation, toSource } from 'idef0-dsl';

const doc = dataModel(
  { title: 'Orders', level: 'FA' },
  {
    entities: [
      entity('Customer', { key: 'customer-no', attributes: ['customer-name', attribute('email', { alternateKey: 1 })] }),
      entity('Order', { key: 'order-no', attributes: 'order-date' }),
      entity('Order Line', { key: 'line-no', attributes: 'quantity' }),
      entity('Payment', { key: 'payment-no', attributes: 'payment-method' }),
      entity('Card Payment', { attributes: 'card-type' }),
    ],
    relations: [
      relation('Customer', 'places / is placed by', 'Order'),
      relation('Order', 'consists of', 'Order Line', { kind: 'identifying', cardinality: 'P' }),
      relation('Order', 'is paid with', 'Payment'),
    ],
    categories: [category('Payment', { by: 'payment-method', into: 'Card Payment' })],
  },
);

const { pdf } = await compileIdef1x(doc);
const text = toSource(doc);   // the same model as .idef1x source
```

| Function                                 | Options                                                       |
| ---------------------------------------- | ------------------------------------------------------------- |
| `entity(name, { key, attributes })`      | one attribute or an array for each; leave out foreign keys, as in text |
| `attribute(name, marks)`                 | `optional`, `alternateKey` (a number or several), `foreign`   |
| `relation(parent, phrase, child, options)` | `kind`: `'mandatory'` (default), `'identifying'`, `'optional'` or `'many-to-many'`; `cardinality`: `'P'`, `'Z'`, `3`, `'2-5'`, or both ends as in `'P/Z'`; `roles`: `{ 'employee-no': 'manager-no' }` |
| `category(generic, options)`             | `by` (the discriminator), `into`, `complete`                  |
| `view(name, entities)`                   |                                                               |
| `dataModel(settings, parts)`             | `entities`, `relations`, `categories`, `views`                |

The checks and error messages are the same as for text, without line numbers.

### Lower-level pieces

Each stage is exported on its own, for example to render diagrams some other way:

| Function                  | Does                                                                       |
| ------------------------- | -------------------------------------------------------------------------- |
| `parse(source)`           | text → syntax tree (`DocumentAst`)                                         |
| `analyze(ast)`            | syntax tree → checked `Model` with one `DiagramSpec` per diagram, plus warnings |
| `layoutModel(model, opts)` | lays out every diagram: box rectangles, arrow polylines, label and code positions |
| `renderPdf(model, opts)`  | the PDF                                                                    |

For IDEF1X these are `parseIdef1x`, `analyzeIdef1x` (whose `DataModel` has the migrated foreign
keys and one `DataView` per page), `layoutView` (one view at a time) and `renderIdef1x`.

## Development

```sh
npm test            # type-check, then run the tests
npm run build       # compile to dist/
```

The sources are in `src/`:

| File             | Contents                                                        |
| ---------------- | --------------------------------------------------------------- |
| `lexer.ts`       | tokenizer, for both languages                                   |
| `reader.ts`      | what both parsers do with tokens                                |
| `meta.ts`        | the settings                                                    |
| `notation.ts`    | telling the languages apart                                     |
| `parser.ts`      | the IDEF0 parser                                                |
| `model.ts`       | semantic checks: node numbers, connecting arrows by label, tunnels, calls, notes |
| `bundles.ts`     | arrows made up of others                                        |
| `layout.ts`      | layout: box placement, routing, port order, labels, note marks  |
| `strokes.ts`     | splitting shared fork and join lines                            |
| `form.ts`        | the standard form, for both languages                           |
| `pdf.ts`         | drawing IDEF0 diagrams                                          |
| `idef1x/parser.ts` | the IDEF1X parser                                             |
| `idef1x/cardinality.ts` | the cardinalities of a relation                          |
| `idef1x/model.ts` | the IDEF1X rules and the migration of keys                     |
| `idef1x/layout.ts` | layout in layers: order, positions, tracks for the lines      |
| `idef1x/pdf.ts`  | drawing IDEF1X views                                            |
| `simplex.ts`     | network simplex, which finds the positions with the straightest lines |
| `idef1x/builder.ts` | building IDEF1X models in TypeScript                         |
| `builder.ts`     | building IDEF0 models in TypeScript                             |
| `source.ts`      | `toSource`, which writes a model as text, for both languages    |
| `browser.ts`     | the library entry point without Node                            |
| `fonts.ts`       | finding fonts on disk (Node)                                    |
| `index.ts`       | the library entry point for Node                                |
| `cli.ts`         | the command                                                     |

The web editor is in `web/`; its service worker is `web/sw.js`, and the build adds the list of
files to keep offline. The skills are in `skill/`; a test compiles their examples, so keep them
valid when the languages change.

## License

MIT. See [LICENSE](LICENSE).
