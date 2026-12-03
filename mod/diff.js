// One file's side-by-side diff: both versions highlighted, aligned into rows.
import { exec, readTextFile, appHome } from "herdr";
import * as fs from "fs/promises";
import { git, localBase } from "./git.js";
import { parseAnsi, lineLength } from "./ansi.js";

export const THEMES = { dark: "Monokai Extended", light: "GitHub" };

// bat is bundled (scripts/fetch-bat.sh) and runs here, whatever machine the
// repo is on. exec has no stdin, so the text goes through a temp file; the
// folder sits directly in Herdr's home (mods may only write there).
const bat = () => `${appHome()}/mods/review/bin/bat`;
const tmpDir = () => `${appHome()}/.review-tmp`;
let tmpSeq = 0;

// One side's text, from the repo's machine: "<rev>:<path>", or the working file.
async function content(root, on, rev, path) {
  if (rev === null) {
    const text = await readTextFile(`${root}/${path}`, { on });
    if (text === null) throw new Error(`Couldn't read ${path}`);
    return text;
  }
  const r = await exec("git", ["--no-pager", "show", `${rev}:${path}`], { cwd: root, on, timeout: 60000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `Couldn't read ${rev}:${path}`);
  return r.stdout;
}

// Highlighted lines; plain (uncoloured) when the bundled bat is missing or fails.
async function highlight(text, path, theme) {
  const file = `${tmpDir()}/${Date.now()}-${tmpSeq++}`;
  try {
    await fs.mkdir(tmpDir(), { recursive: true });
    await fs.writeFile(file, text);
    // bat run from Herdr doesn't detect true colour and would fall back to 256 colours.
    const r = await exec("env", ["COLORTERM=truecolor", bat(), "--color=always", "--style=plain", "--paging=never", `--theme=${theme}`, "--file-name", path, file], { timeout: 60000 });
    if (r.code === 0) return { lines: parseAnsi(r.stdout), plain: false };
  } catch {} finally {
    fs.unlink(file).catch(() => {});
  }
  return { lines: parseAnsi(text), plain: true };
}

async function side(root, on, rev, path, theme) {
  return highlight(await content(root, on, rev, path), path, theme);
}

// `git diff -U0` hunk headers → [{ o, ol, n, nl }] (start and length per side).
async function hunks(root, on, range, path) {
  const r = await git(root, ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", ...range, "--", path], on);
  if (!r.ok) throw new Error(r.err || "git diff failed");
  const out = [];
  for (const m of r.out.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    out.push({ o: +m[1], ol: m[2] === undefined ? 1 : +m[2], n: +m[3], nl: m[4] === undefined ? 1 : +m[4] });
  }
  return out;
}

// Rows { kind, o, n }: kind "same" | "change" | "del" | "add"; o, n are
// 1-based line numbers or null for a filler cell.
function align(oldCount, newCount, hs) {
  const rows = [];
  let o = 1, n = 1;
  const same = (oEnd) => { while (o < oEnd) rows.push({ kind: "same", o: o++, n: n++ }); };
  for (const h of hs) {
    // A zero-length side starts *after* the given line.
    const oStart = h.ol === 0 ? h.o + 1 : h.o, nStart = h.nl === 0 ? h.n + 1 : h.n;
    same(oStart);
    n = nStart;
    for (let k = 0; k < Math.max(h.ol, h.nl); k++) {
      const left = k < h.ol ? oStart + k : null, right = k < h.nl ? nStart + k : null;
      rows.push({ kind: left && right ? "change" : left ? "del" : "add", o: left, n: right });
    }
    o = oStart + h.ol; n = nStart + h.nl;
  }
  same(oldCount + 1);
  while (n <= newCount) rows.push({ kind: "same", o: null, n: n++ }); // only if counts disagree
  return rows;
}

// file: an entry from changedFiles().
// Returns { old, new, rows, longest: [old, new], plain: true when uncoloured }.
export async function loadDiff(review, file, dark) {
  const { repo, machine: on, mode, base, head } = review;
  const theme = dark ? THEMES.dark : THEMES.light;
  let oldRev, newRev, range;
  if (mode === "local") {
    oldRev = await localBase(repo, on);
    newRev = null; // the working file
    range = [oldRev];
  } else {
    const mb = await git(repo, ["merge-base", base, head], on);
    if (!mb.ok) throw new Error(mb.err || `No merge base for ${base} and ${head}`);
    oldRev = mb.out; newRev = head; range = [`${base}...${head}`];
  }
  const hasOld = !["A", "U"].includes(file.kind), hasNew = file.kind !== "D";
  const none = { lines: [], plain: false };
  const [oldSide, newSide] = await Promise.all([
    hasOld ? side(repo, on, oldRev, file.path, theme) : none,
    hasNew ? side(repo, on, newRev, file.path, theme) : none,
  ]);
  const oldLines = oldSide.lines, newLines = newSide.lines, plain = oldSide.plain || newSide.plain;
  const hs = hasOld && hasNew ? await hunks(repo, on, range, file.path) : [];
  const rows = !hasOld ? newLines.map((_, i) => ({ kind: "add", o: null, n: i + 1 }))
    : !hasNew ? oldLines.map((_, i) => ({ kind: "del", o: i + 1, n: null }))
    : align(oldLines.length, newLines.length, hs);
  const longest = [oldLines, newLines].map((ls) => ls.reduce((m, l) => Math.max(m, lineLength(l)), 0));
  return { old: oldLines, new: newLines, rows, longest, plain };
}
