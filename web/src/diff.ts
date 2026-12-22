export interface Line { t: ' ' | '-' | '+'; s: string }

/** Line by line difference of two texts (longest common subsequence). */
export function diffLines(before: string, after: string): Line[] {
  const a = before.split('\n'), b = after.split('\n');
  let s = 0, ea = a.length, eb = b.length;
  while (s < ea && s < eb && a[s] === b[s]) s++;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const n = ea - s, m = eb - s;
  const mid: Line[] = [];
  if (n * m > 4_000_000) mid.push(...a.slice(s, ea).map((x) => ({ t: '-' as const, s: x })), ...b.slice(s, eb).map((x) => ({ t: '+' as const, s: x })));
  else {
    const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[s + i] === b[s + j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[s + i] === b[s + j]) { mid.push({ t: ' ', s: a[s + i] }); i++; j++; }
      else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) mid.push({ t: '-', s: a[s + i++] });
      else mid.push({ t: '+', s: b[s + j++] });
    }
  }
  const same = (x: string): Line => ({ t: ' ', s: x });
  return [...a.slice(0, s).map(same), ...mid, ...a.slice(ea).map(same)];
}

/** Only the changes with some lines around them; null marks a gap. */
export function hunks(lines: Line[], around = 3): (Line | null)[] {
  const keep = lines.map((_, i) => lines.slice(Math.max(0, i - around), i + around + 1).some((l) => l.t !== ' '));
  const out: (Line | null)[] = [];
  lines.forEach((l, i) => { if (keep[i]) out.push(l); else if (i === 0 || keep[i - 1]) out.push(null); });
  return out;
}
