#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import { parseArgs } from 'node:util';
import { formatDiagnostic, Idef0Error, type Diagnostic } from './diagnostics.ts';
import { check, checkIdef1x, compile, compileIdef1x, notationOf } from './index.ts';
import { PAGE_SIZES, type PageSize } from './meta.ts';

const HELP = `Usage: idef0 <model.idef0 | model.idef1x> [options]

Compiles an IDEF0 function model or an IDEF1X data model to PDF. An IDEF0 model gets one page
per diagram: the A-0 context diagram first, then every decomposition in node order. An IDEF1X
model gets one page per view. The text of the file tells which of the two it is.

Options:
  -o, --output <file>  PDF to write (default: the input name with .pdf)
      --page <size>    page size: ${PAGE_SIZES.join(', ')} (default: the model's, else A4)
      --font <file>    TrueType/OpenType font for all text (for scripts Helvetica lacks)
      --check          check the model and report problems, but write nothing
  -h, --help           show this help
  -v, --version        show the version`;

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

function report(diagnostics: readonly Diagnostic[], source: string, file: string): void {
  for (const d of diagnostics) console.error(`${formatDiagnostic(d, source, file)}\n`);
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** What differs between the languages: what a page is called, and how to check and compile. */
const LANGUAGES = {
  idef0: {
    page: 'diagram',
    check(source: string) {
      const { model, warnings } = check(source);
      return { pages: model.diagrams.length, warnings };
    },
    compile,
  },
  idef1x: {
    page: 'view',
    check(source: string) {
      const { model, warnings } = checkIdef1x(source);
      return { pages: model.views.length, warnings };
    },
    compile: compileIdef1x,
  },
};

async function main(argv: string[]): Promise<number> {
  let args;
  try {
    args = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        page: { type: 'string' },
        font: { type: 'string' },
        check: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    console.error(`idef0: ${(e as Error).message}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = args;
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (values.version) {
    console.log(version());
    return 0;
  }
  if (positionals.length !== 1) {
    console.error(`idef0: expected exactly one input file\n\n${HELP}`);
    return 2;
  }
  let page: PageSize | undefined;
  if (values.page !== undefined) {
    page = PAGE_SIZES.find((p) => p.toLowerCase() === values.page!.toLowerCase());
    if (!page) {
      console.error(`idef0: unknown page size "${values.page}" (use ${PAGE_SIZES.join(', ')})`);
      return 2;
    }
  }

  const input = positionals[0]!;
  let source: string;
  try {
    source = await readFile(input, 'utf8');
  } catch (e) {
    console.error(`idef0: cannot read ${input}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
    return 1;
  }

  // Only a source without a single statement needs its file name to tell the language.
  const language = LANGUAGES[notationOf(source) ?? (extname(input).toLowerCase() === '.idef1x' ? 'idef1x' : 'idef0')];
  try {
    if (values.check) {
      const { pages, warnings } = language.check(source);
      report(warnings, source, input);
      console.error(`${input}: ok, ${count(pages, language.page)}${warnings.length ? `, ${count(warnings.length, 'warning')}` : ''}`);
      return 0;
    }
    const output = values.output ?? `${input.slice(0, input.length - extname(input).length) || basename(input)}.pdf`;
    const result = await language.compile(source, { page, font: values.font, baseDir: dirname(input) });
    report(result.warnings, source, input);
    await writeFile(output, result.pdf);
    console.error(`wrote ${output} (${count(result.layouts.length, language.page)})`);
    return 0;
  } catch (e) {
    if (e instanceof Idef0Error) {
      report(e.diagnostics, source, input);
      console.error(`${input}: ${count(e.diagnostics.filter((d) => d.severity === 'error').length, 'error')}`);
      return 1;
    }
    console.error(`idef0: ${(e as Error).message}`);
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
