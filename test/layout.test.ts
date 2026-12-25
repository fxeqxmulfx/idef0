import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DiagramLayout } from '../src/layout.ts';
import { checkAll, layout } from './diagram-checks.ts';
import { EXAMPLE } from './helpers.ts';

const SIX = `
  activity "Run Project" {
    input "Request"
    control "Budget", "Standards"
    output "Product", "Report"
    mechanism "Team", "Tools"
    activity "Scope"   { input "Request", "Lessons"; control "Budget"; output "Scope"; mechanism "Team" }
    activity "Design"  { input "Scope"; control "Standards", "Review Notes"; output "Design"; mechanism "Team", "Tools" }
    activity "Build"   { input "Design"; control "Standards"; output "Build"; mechanism "Team", "Tools" }
    activity "Test"    { input "Build"; control "Standards"; output "Defects", "Tested Build"; mechanism "Tools" }
    activity "Review"  { input "Defects"; control "Budget"; output "Review Notes", "Lessons"; mechanism "Team" }
    activity "Release" { input "Tested Build"; control "Budget"; output "Product", "Report"; mechanism "Team" }
  }`;

describe('layout', () => {
  it('keeps every diagram of the example well-formed', () => {
    const { layouts } = layout(EXAMPLE);
    assert.equal(layouts.length, 3);
    checkAll(layouts);
  });

  it('lays out six boxes with feedback loops and shared resources', () => {
    const { layouts } = layout(SIX);
    checkAll(layouts);
    assert.equal(layouts[1]!.boxes.length, 6);
  });

  it('takes feedback to every side of a box, and tunnels at both ends', () => {
    checkAll(
      layout(`
        activity "Run" {
          input "A"; control "R", ("Law"); output "Z"; mechanism "M"
          activity "First"  { input "A", "Scrap"; control "R", "Notes"; output "B"; mechanism "M", "Tool" }
          activity "Second" { input "B"; control "R", ("Norm"); output "C", "Notes"; mechanism "M", "Tool" }
          activity "Third"  { input "C"; control "R"; output "Z", "Scrap", "Tool", ("Fumes"); mechanism "M", ("Booth") }
        }`).layouts,
    );
  });

  it('handles a single-box decomposition, crowded sides and long labels', () => {
    checkAll(
      layout(`
        activity "Assemble Bicycle" {
          input "Frame", "Wheels", "Seat", "Handlebars", "Chain", "Pedals"
          control "Specification of the customer's custom build"
          output "Bicycle"
          mechanism "Fitter"
          activity "Fit Everything" {
            input "Frame", "Wheels", "Seat", "Handlebars", "Chain", "Pedals"
            control "Specification of the customer's custom build"
            output "Bicycle"
            mechanism "Fitter"
          }
        }`).layouts,
    );
  });

  it('scales a diagram down instead of letting it overflow a small page', () => {
    const { layouts } = layout(SIX, { width: 300, height: 200 });
    const a0 = layouts[1]!;
    assert.ok(a0.scale < 1, `scale ${a0.scale}`);
    assert.ok(Math.abs(a0.width * a0.scale - 300) < 0.5 && Math.abs(a0.height * a0.scale - 200) < 0.5);
    checkAll(layouts, { labels: false });
  });

  it('reads ICOM codes in order along each frame side when that costs no crossings', () => {
    for (const source of [EXAMPLE, SIX]) {
      for (const l of layout(source).layouts) {
        const codes = l.arrows.flatMap((a) => a.codes.map((c) => ({ code: c.lines[0]!, rect: c.rect })));
        for (const letter of ['I', 'C', 'O', 'M']) {
          const along = codes
            .filter((c) => c.code[0] === letter)
            .sort((a, b) => (letter === 'I' || letter === 'O' ? a.rect.y - b.rect.y : a.rect.x - b.rect.x))
            .map((c) => c.code);
          assert.deepEqual(along, [...along].sort(), `${l.spec.node}: ${letter} codes along the frame`);
        }
      }
    }
  });

  it('is deterministic', () => {
    const strip = (ls: DiagramLayout[]) => JSON.stringify(ls.map((l) => ({ boxes: l.boxes.map((b) => b.rect), arrows: l.arrows })));
    assert.equal(strip(layout(SIX).layouts), strip(layout(SIX).layouts));
  });
});
