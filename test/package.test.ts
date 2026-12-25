import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name: string; files: string[]; scripts: Record<string, string>; exports: Record<string, string> };
const TSC = join(root, 'node_modules/typescript/bin/tsc');
const app = mkdtempSync(join(tmpdir(), 'idef0-app-'));

function run(...args: string[]) {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: app });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return r.stdout;
}

/** Another project with the built package and what npm installs with it, and nothing else. */
before(() => {
  const home = join(app, 'node_modules', pkg.name);
  mkdirSync(home, { recursive: true });
  mkdirSync(join(app, 'node_modules/@types'));
  run(TSC, '-p', join(root, 'tsconfig.build.json'), '--outDir', join(home, 'dist'));
  cpSync(join(root, 'package.json'), join(home, 'package.json'));
  for (const name of ['pdfkit', '@types/node']) symlinkSync(join(root, 'node_modules', name), join(app, 'node_modules', name), 'junction');
  writeFileSync(join(app, 'package.json'), '{ "type": "module" }');
});
after(() => rmSync(app, { recursive: true, force: true }));

const DATA = 'entity A { key a }  entity B { key b }  relation A has B';

describe('the package in another project', () => {
  it('is built when npm installs it from GitHub', () => {
    // npm runs `prepare` for git dependencies, but not `prepack`.
    assert.equal(pkg.scripts.prepare, 'npm run build');
    assert.deepEqual(pkg.files, ['dist']);
    for (const file of Object.values(pkg.exports)) assert.ok(existsSync(join(app, 'node_modules', pkg.name, file)), file);
  });

  it('can be imported as an ES module, whole or without Node', () => {
    writeFileSync(
      join(app, 'use.js'),
      `import { compile, compileIdef1x } from '${pkg.name}';
       import * as browser from '${pkg.name}/browser';
       const show = (r) => console.log(new TextDecoder().decode(r.pdf.subarray(0, 5)), r.layouts.length);
       show(await compile('activity A { control c; output o }'));
       show(await compileIdef1x('${DATA}'));
       show(await browser.compileIdef1x('${DATA}'));`,
    );
    assert.equal(run('use.js'), '%PDF- 1\n'.repeat(3));
  });

  it('can be required by CommonJS', () => {
    writeFileSync(join(app, 'use.cjs'), `require('${pkg.name}').compileIdef1x('${DATA}').then((r) => console.log(r.pdf.subarray(0, 5).toString()));`);
    assert.equal(run('use.cjs'), '%PDF-\n');
  });

  it('has types that need no other packages', () => {
    writeFileSync(
      join(app, 'use.ts'),
      `import { activity, attribute, bundle, compile, compileIdef1x, dataModel, entity, model as idef0, relation, tunnel, withNote, type DataModel, type DocumentAst, type Model } from '${pkg.name}';
       import { layoutView, type DataLayout, type FontFiles } from '${pkg.name}/browser';
       const data: DataModel = (await compileIdef1x('entity A { key a }', { page: 'A3' })).model;
       const model: Model = (await compile('activity A { output o }')).model;
       const layout: DataLayout = layoutView(data.views[0]!, { measure: (text, size) => text.length * size, width: 800, height: 500, level: 'FA' });
       const built = await compileIdef1x(
         dataModel({ level: 'KB' }, {
           entities: [entity('A', { key: 'a', attributes: ['b', attribute('c', { alternateKey: 1 })] }), entity('B', { key: 'd' })],
           relations: [relation('A', 'has', 'B', { kind: 'optional', cardinality: '2-5' })],
         }),
       );
       // @ts-expect-error: not a cardinality
       relation('A', 'has', 'B', { cardinality: 'many' });
       const doc: DocumentAst = idef0({}, activity('A', { output: ['o', withNote(tunnel('x'), 'n')], call: withNote(['M/A1', 'M/A2'], 'n') }), [bundle('o', 'p')]);
       // @ts-expect-error: a note needs something to be about
       withNote(3, 'n');
       export type { FontFiles };
       export { built, doc, layout, model };`,
    );
    // Without skipLibCheck, so the declarations themselves are checked too.
    run(TSC, '--noEmit', '--strict', '--target', 'es2023', '--module', 'nodenext', '--types', 'node', 'use.ts');
  });
});
