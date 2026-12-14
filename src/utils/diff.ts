export interface DiffLine {
  type: "same" | "add" | "del" | "gap";
  text: string;
}

const MAX_CELLS = 4_000_000;

/** Prosty diff liniowy (LCS). Dla bardzo dużych zmian pokazuje całość jako usunięte + dodane. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const same = (text: string): DiffLine => ({ type: "same", text });
  const middle: DiffLine[] = [];

  if (midA.length * midB.length > MAX_CELLS) {
    midA.forEach((text) => middle.push({ type: "del", text }));
    midB.forEach((text) => middle.push({ type: "add", text }));
  } else {
    const width = midB.length + 1;
    const lcs = new Uint32Array((midA.length + 1) * width);
    for (let i = midA.length - 1; i >= 0; i--) {
      for (let j = midB.length - 1; j >= 0; j--) {
        lcs[i * width + j] =
          midA[i] === midB[j]
            ? lcs[(i + 1) * width + j + 1] + 1
            : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < midA.length || j < midB.length) {
      if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
        middle.push(same(midA[i]));
        i++;
        j++;
      } else if (i < midA.length && (j >= midB.length || lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])) {
        middle.push({ type: "del", text: midA[i++] });
      } else {
        middle.push({ type: "add", text: midB[j++] });
      }
    }
  }

  return [...a.slice(0, start).map(same), ...middle, ...a.slice(endA).map(same)];
}

/** Zostawia tylko zmiany z kilkoma liniami kontekstu. */
export function collapseDiff(lines: DiffLine[], context = 3): DiffLine[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((line, i) => {
    if (line.type === "same") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) keep[k] = true;
  });
  const out: DiffLine[] = [];
  let skipped = 0;
  const flush = () => {
    if (skipped) out.push({ type: "gap", text: `… ${skipped} linii bez zmian …` });
    skipped = 0;
  };
  lines.forEach((line, i) => {
    if (!keep[i]) {
      skipped++;
      return;
    }
    flush();
    out.push(line);
  });
  flush();
  return out;
}
