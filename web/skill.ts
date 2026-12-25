/**
 * The Skill dialog: short guides to writing IDEF0 and IDEF1X models. Each guide is a SKILL.md,
 * which is also an Agent Skill, so the dialog offers it for copying and saving. This module is
 * loaded the first time the dialog opens.
 */
import { marked } from 'marked';
import idef0 from '../skill/SKILL.md?raw';
import idef1x from '../skill/idef1x/SKILL.md?raw';
import type { Notation } from '../src/browser.ts';
import { downloadFile } from './files.ts';

const SKILLS: Record<Notation, string> = { idef0, idef1x };

/** The YAML block at the top of a skill file, which tells an AI assistant when to use it. */
const FRONT_MATTER = /^---\n[\s\S]*?\n---\n/;

let ready = false;
let shown: Notation = 'idef0';

/** Opens the dialog with the guide to one of the languages, setting it up the first time. */
export function showSkill(dialog: HTMLDialogElement, notation: Notation): void {
  if (!ready) {
    setUp(dialog);
    ready = true;
  }
  show(dialog, notation);
  dialog.showModal();
}

function show(dialog: HTMLDialogElement, notation: Notation): void {
  shown = notation;
  // The guides are part of this site, so their HTML can be used as it is.
  find(dialog, '.guide').innerHTML = marked.parse(SKILLS[notation].replace(FRONT_MATTER, ''), { async: false });
  find(dialog, '.skill-path').textContent = `~/.claude/skills/${notation}/SKILL.md`;
  find(dialog, '.skill-body').scrollTop = 0;
  for (const tab of dialog.querySelectorAll<HTMLButtonElement>('button[data-notation]')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.notation === notation));
  }
}

function find(dialog: HTMLDialogElement, selector: string): HTMLElement {
  const found = dialog.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

function setUp(dialog: HTMLDialogElement): void {
  for (const tab of dialog.querySelectorAll<HTMLButtonElement>('button[data-notation]')) {
    tab.addEventListener('click', () => show(dialog, tab.dataset.notation as Notation));
  }
  for (const button of dialog.querySelectorAll<HTMLButtonElement>('button[data-action]')) {
    const action = button.dataset.action;
    if (action === 'copy') button.addEventListener('click', () => void copy(button));
    if (action === 'download') button.addEventListener('click', () => downloadFile(SKILLS[shown], 'SKILL.md', 'text/markdown'));
    if (action === 'close') button.addEventListener('click', () => dialog.close());
  }

  // A click on the backdrop lands on the dialog itself; its content covers the rest of it.
  // Both ends of the click must be there, so letting go of a text selection outside does not close it.
  let downOnBackdrop = false;
  dialog.addEventListener('pointerdown', (e) => (downOnBackdrop = e.target === dialog));
  dialog.addEventListener('click', (e) => {
    if (downOnBackdrop && e.target === dialog) dialog.close();
  });
}

async function copy(button: HTMLButtonElement): Promise<void> {
  const label = 'Copy';
  try {
    await navigator.clipboard.writeText(SKILLS[shown]);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Copy failed';
  }
  setTimeout(() => (button.textContent = label), 1500);
}
