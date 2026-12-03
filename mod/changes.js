// The files a review covers: { path, kind, add, del, binary }.
// kind: "A" added, "M" modified, "D" deleted, "T" type change, "U" untracked.
import { readTextFile } from "herdr";
import { git, localBase } from "./git.js";

// Most files a review lists; more would make the list unusable anyway.
export const MAX_FILES = 2000;

const countLines = (text) => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0);

// `--numstat -z --no-renames`: "add\tdel\tpath\0"; binary files show "-\t-".
function numstat(out) {
  const counts = new Map();
  for (const entry of out.split("\0")) {
    const [add, del, ...rest] = entry.split("\t");
    if (!rest.length) continue;
    counts.set(rest.join("\t"), add === "-" ? { binary: true, add: 0, del: 0 } : { binary: false, add: +add, del: +del });
  }
  return counts;
}

// `--name-status -z --no-renames`: "M\0path\0".
function nameStatus(out) {
  const kinds = new Map(), parts = out.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i]) kinds.set(parts[i + 1], parts[i][0]);
  return kinds;
}

async function local(root, on) {
  const status = await git(root, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], on);
  if (!status.ok) throw new Error(status.err || "git status failed");
  const base = await localBase(root, on);
  const diff = await git(root, ["diff", base, "--numstat", "-z", "--no-renames"], on);
  if (!diff.ok) throw new Error(diff.err || "git diff failed");
  const counts = numstat(diff.out);
  const files = [];
  for (const entry of status.out.split("\0")) {
    if (entry.length < 4) continue;
    const xy = entry.slice(0, 2), path = entry.slice(3);
    const kind = xy === "??" ? "U" : xy.includes("D") ? "D" : xy.includes("A") ? "A" : xy.includes("T") ? "T" : "M";
    files.push({ path, kind, ...(counts.get(path) ?? { binary: false, add: 0, del: 0 }) });
  }
  // Untracked files aren't in `git diff <base>`: all their lines are additions.
  for (const f of files.filter((f) => f.kind === "U").slice(0, 300)) {
    const text = await readTextFile(`${root}/${f.path}`, { on }).catch(() => null);
    if (text === null || text.includes("\0")) f.binary = true;
    else f.add = countLines(text);
  }
  return files;
}

async function branches(root, on, base, head) {
  const range = `${base}...${head}`;
  const names = await git(root, ["diff", "--name-status", "-z", "--no-renames", range], on);
  if (!names.ok) throw new Error(names.err || `git diff ${range} failed`);
  const counts = numstat((await git(root, ["diff", "--numstat", "-z", "--no-renames", range], on)).out);
  return [...nameStatus(names.out)].map(([path, kind]) => ({ path, kind, ...(counts.get(path) ?? { binary: false, add: 0, del: 0 }) }));
}

export async function changedFiles(review) {
  const { repo, machine, mode, base, head } = review;
  const files = mode === "local" ? await local(repo, machine) : await branches(repo, machine, base, head);
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// Paths → tree rows to draw: folders (merged while they hold a single folder)
// and files, depth-first, folders before files. `collapsed` holds folder paths.
export function treeRows(files, collapsed) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      if (!node.dirs.has(dir)) node.dirs.set(dir, { dirs: new Map(), files: [] });
      node = node.dirs.get(dir);
    }
    node.files.push(f);
  }
  const rows = [];
  const walk = (node, prefix, depth) => {
    for (const [name, child] of [...node.dirs].sort(([a], [b]) => (a < b ? -1 : 1))) {
      let label = name, dir = child, path = prefix + name;
      while (dir.files.length === 0 && dir.dirs.size === 1) {
        const [next, nextDir] = [...dir.dirs][0];
        label += `/${next}`; path += `/${next}`; dir = nextDir;
      }
      rows.push({ type: "dir", path, label, depth });
      if (!collapsed.has(path)) walk(dir, `${path}/`, depth + 1);
    }
    for (const f of node.files) rows.push({ type: "file", path: f.path, label: f.path.split("/").pop(), depth, file: f });
  };
  walk(root, "", 0);
  return rows;
}
