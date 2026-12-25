import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { attributeText } from '../src/idef1x/layout.ts';
import { check, checkIdef1x } from '../src/index.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

for (const [name, path] of [['idef0', '../skill/SKILL.md'], ['idef1x', '../skill/idef1x/SKILL.md']] as const) {
  const skill = read(path);
  describe(path.slice(3), () => {
    it('starts with the front matter an Agent Skill needs', () => {
      const front = /^---\n([\s\S]*?)\n---\n/.exec(skill)?.[1];
      assert.ok(front, 'front matter');
      assert.match(front, new RegExp(`^name: ${name}$`, 'm'));
      const description = /^description: (.+)$/m.exec(front)?.[1] ?? '';
      assert.ok(description.length > 50 && description.length <= 1024, `description of ${description.length} characters`);
    });

    it('has examples that compile without warnings', () => {
      const blocks = [...skill.matchAll(new RegExp(`^\`\`\`${name}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!);
      const inline = [...skill.matchAll(/`((?:activity|entity) "[^`]*)`/g)].map((m) => m[1]!);
      assert.ok(blocks.length > 0 && inline.length > 0, 'examples found');
      const warningsOf = (source: string) => (name === 'idef0' ? check : checkIdef1x)(source).warnings.map((w) => w.message);
      for (const source of blocks) assert.deepEqual(warningsOf(source), [], source);
      // One activity on a line shows the syntax; it is not a whole model.
      for (const source of inline) assert.deepEqual(warningsOf(source).filter((m) => !/no purpose|not decomposed/.test(m)), [], source);
    });
  });
}

it('skill/idef1x/SKILL.md says which foreign keys its example gets', () => {
  const [source] = /(?<=^```idef1x\n)[\s\S]*?(?=^```$)/m.exec(read('../skill/idef1x/SKILL.md'))!;
  const { entities } = checkIdef1x(source).model;
  const box = (name: string) => {
    const e = entities.find((x) => x.name === name)!;
    return [e.primaryKey, e.attributes].map((list) => list.filter((a) => a.foreign || e.primaryKey.includes(a)).map(attributeText).join(', '));
  };
  assert.deepEqual(box('Copy'), ['item-no (FK), copy-no', '']);
  assert.deepEqual(box('Loan'), ['loan-no', 'item-no (FK), copy-no (FK), member-no (FK)']);
});

it('README.md has examples that compile', () => {
  const readme = read('../README.md');
  for (const [name, compile] of [['idef0', check], ['idef1x', checkIdef1x]] as const) {
    const blocks = [...readme.matchAll(new RegExp(`^\`\`\`${name}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]!);
    assert.ok(blocks.length > 3, name);
    // The others show single statements, or leave something out.
    const whole = blocks.filter((b) => (name === 'idef0' ? /^activity/m : /^entity/m).test(b) && !b.includes('# ...'));
    assert.ok(whole.length > 1, name);
    for (const source of whole) assert.doesNotThrow(() => compile(source), source);
  }
});
