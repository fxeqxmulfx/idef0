/** Random IDEF0 models that use every feature, for the layout tests. */
type Role = 'input' | 'control' | 'mechanism';
const ROLES: readonly Role[] = ['input', 'control', 'mechanism'];
type Arrows = Record<Role | 'output', string[]>;

/**
 * The source of a model with `seed`: two or three bundles whose parts come in, go out or pass
 * between boxes, call arrows, notes and tunnels.
 */
export function randomModel(seed: number): string {
  let s = (seed * 2654435761) >>> 0;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!;
  const n = int(3, 6);
  const arrows = (): Arrows => ({ input: [], control: [], output: [], mechanism: [] });
  const top = arrows();
  const boxes = Array.from({ length: n }, arrows);
  /** Adds an arrow to a box, unless the box has it on a side already. */
  const give = (box: Arrows, role: Role, label: string) => {
    if (!ROLES.some((r) => box[r].includes(label))) box[role].push(label);
  };
  const bundles: string[] = [];

  for (let b = 0, m = int(2, 3); b < m; b++) {
    const whole = pick(['Papers', 'Customer Documents', 'Parts']) + ` ${b}`;
    const parts = Array.from({ length: int(2, 3) }, (_, i) => `${pick(['Order', 'Drawing', 'Packing List', 'Steel'])} ${b}${i}`);
    bundles.push(`bundle "${whole}" of ${parts.map((p) => `"${p}"`).join(', ')}`);
    const kind = pick(['in', 'out', 'between', 'made', 'half']);
    const taker = () => give(pick(boxes), pick(ROLES), rnd() < 0.2 ? whole : pick(parts));
    if (kind === 'in') {
      top[pick(ROLES)].push(whole);
      for (const p of parts) give(pick(boxes), pick(ROLES), p);
      if (rnd() < 0.5) taker();
    } else if (kind === 'out') {
      top.output.push(whole);
      for (const p of parts) pick(boxes).output.push(p);
      // A part that goes out in the bundle and is used here as well shares its source.
      if (rnd() < 0.5) give(pick(boxes), pick(ROLES), pick(parts));
    } else if (kind === 'between') {
      pick(boxes).output.push(whole);
      for (const p of parts) if (rnd() < 0.8) give(pick(boxes), pick(ROLES), p);
      give(pick(boxes), pick(ROLES), parts[0]!);
    } else if (kind === 'half') {
      // One part comes in and is used by itself, too; the others are made here, one of them twice.
      top[pick(ROLES)].push(parts[0]!);
      for (const p of [...parts.slice(1), parts[1]!]) {
        const box = pick(boxes);
        if (!box.output.includes(p)) box.output.push(p);
      }
      give(pick(boxes), pick(ROLES), whole);
      give(pick(boxes), pick(ROLES), parts[0]!);
      give(pick(boxes), pick(ROLES), parts[1]!);
    } else {
      for (const p of parts) pick(boxes).output.push(p);
      give(pick(boxes), pick(ROLES), whole);
    }
  }
  for (let i = 0, m = int(1, 3); i < m; i++) {
    const [role, label] = [pick(ROLES), `Item ${i}`];
    top[role].push(label);
    give(pick(boxes), role, label);
    if (rnd() < 0.4) give(pick(boxes), pick(ROLES), label);
  }
  boxes.forEach((box, b) => {
    const label = `Result ${b}`;
    box.output.push(label);
    if (rnd() < 0.3 || b === n - 1) top.output.push(label);
    else give(pick(boxes), pick(ROLES), label);
  });

  const note = () => (rnd() < 0.15 ? ` (note "${pick(['Checked twice', 'Only on weekdays', 'See the manual'])}")` : '');
  const list = (a: Arrows) =>
    (['input', 'control', 'output', 'mechanism'] as const).flatMap((r) => (a[r].length > 0 ? [`  ${r} ${a[r].map((l) => `"${l}"${note()}`).join(', ')}`] : []));
  const body = boxes.map((box, b) => {
    const extra = [
      ...(rnd() < 0.3 ? [`  call "MFG/A${b + 1}1"${note()}`] : []),
      ...(rnd() < 0.25 ? [`  note "${pick(['Checked twice', 'Every Monday'])}"`] : []),
      ...(rnd() < 0.15 ? ['  mechanism ("Outside Help")'] : []),
    ];
    return `activity "Do Step ${b + 1}" {\n${[...list(box), ...extra].join('\n')}\n}`;
  });
  return `${bundles.join('\n')}\nactivity "Run Everything" {\n${list(top).join('\n')}\n${body.join('\n')}\n}\n`;
}
