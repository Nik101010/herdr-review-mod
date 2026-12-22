// The review file: <dir>/.review/<name>.md, notes as `##` sections (SPEC.md).
// `review`: { dir, machine, file, projects }; dir is where .review/ lives, each
// project { name, repo, mode, base, head, request } one reviewed repo.
// Each section is one note, the reviewer's or the agent's. The mod adds
// sections, edits a section's Note, fields and replies, and deletes sections;
// every other line (the agent's Comment, anything unknown) is kept as is.
import { exec, readTextFile, appHome } from "herdr";
import { git, repoRoot, verify } from "./git.js";
import { fenceLanguage } from "./send.js";

// The review file's name in .review/: review.file, e.g. "feature-login-01-02.md".
// Reviews started before names were chosen have none: "local", "<head>..<base>".
export function reviewFile(review) {
  if (review.file) return review.file;
  return `${review.mode === "local" ? "local" : `${review.head}..${review.base}`.replaceAll("/", "-")}.md`;
}

export const reviewPath = (review) => `${review.dir}/.review/${reviewFile(review)}`;

// How agents read the review file; the mod's instructions.md, copied next to it.
const INSTRUCTIONS = "herdr-review-mod-instructions.md";

// The review files in dir's .review/, most recently changed first.
export async function listReviews(dir, on) {
  const r = await exec("sh", ["-c", 'cd "$1/.review" 2>/dev/null && ls -1t -- *.md 2>/dev/null', "sh", dir], { on });
  return r.stdout.split("\n").filter((f) => f && f !== INSTRUCTIONS);
}

// Names: <branch>-<review>-<version>.md, both numbers two digits.
const pad = (n) => String(n).padStart(2, "0");
const NAMED = /^(.*)-(\d{2,})-(\d{2,})\.md$/;

export const branchPrefix = (branch) => (branch || "local").replaceAll("/", "-");

// The next review for a branch: its highest review number + 1, version 01.
export function nextReview(prefix, files) {
  let max = 0;
  for (const f of files) {
    const m = f.match(NAMED);
    if (m && m[1] === prefix) max = Math.max(max, +m[2]);
  }
  return `${prefix}-${pad(max + 1)}-01.md`;
}

// The next version of the review `file` belongs to. The version is the last
// number: the mod's `<branch>-<review>-<version>.md` and an agent's
// `<name>-<version>.md` alike.
const VERSIONED = /^(.*)-(\d{2,})\.md$/;
export function nextVersion(file, files) {
  const m = file.match(VERSIONED);
  if (!m) return `${file.replace(/\.md$/, "")}-02.md`;
  let max = +m[2];
  for (const f of files) {
    const o = f.match(VERSIONED);
    if (o && o[1] === m[1]) max = Math.max(max, +o[2]);
  }
  return `${m[1]}-${pad(max + 1)}.md`;
}

// A typed name → a file name in .review/, or an error message.
export function checkName(name) {
  const file = name.trim().replace(/(\.md)?$/, ".md");
  if (file === ".md") return { error: "Name the review file." };
  if (/[/\\]|^\./.test(file)) return { error: "A file name only, without folders." };
  if (file === INSTRUCTIONS) return { error: "That name is taken by the agent instructions." };
  return { file };
}

// The heading of a note on the change as a whole (the MR/PR), not a file.
export const REVIEW_NOTE = "(review)";

// Under the review file's title: where an agent finds the format.
const POINTER = [
  "> The format of this file is described in",
  `> ${INSTRUCTIONS} in this folder.`,
].join("\n");
// The earlier wording, replaced on the mod's next write.
const OLD_POINTER = [
  "> If you do not remember how to process this file, read",
  `> ${INSTRUCTIONS} in this folder first.`,
].join("\n");

// What a note is, for filtering: the author picks one. `comment` is a plain remark, the default.
export const CATEGORIES = ["comment", "explanation", "hint", "question", "finding"];

// The start of the next bold label (Note, Reply from agent (disagreed), Comment, …) in a section.
const LABEL = String.raw`\n\*\*[A-Z][\w ()]*:\*\*`;

// The `- key: value` lines right under a section's heading, as line indexes: [first, end).
function fieldLines(lines) {
  const h = lines.findIndex((l) => l.startsWith("## "));
  let end = h + 1;
  while (end < lines.length && /^- [\w-]+:/.test(lines[end])) end++;
  return [h + 1, end];
}

// Sets a field of a section's raw text; value null removes it. A new one goes last.
function withField(raw, name, value) {
  const lines = raw.split("\n"), [first, end] = fieldLines(lines);
  const at = lines.slice(first, end).findIndex((l) => l.startsWith(`- ${name}:`));
  if (at >= 0 && value === null) lines.splice(first + at, 1);
  else if (at >= 0) lines[first + at] = `- ${name}: ${value}`;
  else if (value !== null) lines.splice(end, 0, `- ${name}: ${value}`);
  return lines.join("\n");
}

// A section starts at a `## ` line outside code; the `---` before it belongs to it.
function split(text) {
  const lines = text.split("\n"), starts = [];
  let fence = null;
  lines.forEach((line, i) => {
    const m = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) fence = null; }
    else if (m) fence = m[1];
    else if (line.startsWith("## ")) starts.push(i);
  });
  // Pull a preceding `---` (and blank lines around it) into the section.
  const begin = starts.map((s) => {
    let b = s;
    while (b > 0 && /^\s*$/.test(lines[b - 1])) b--;
    if (b > 0 && lines[b - 1].trim() === "---") b--;
    return b;
  });
  const head = lines.slice(0, begin[0] ?? lines.length).join("\n");
  const sections = begin.map((b, k) => lines.slice(b, begin[k + 1] ?? lines.length).join("\n"));
  return { head, sections };
}

// The parts of one section the mod reads; null when it isn't a note.
function parse(raw) {
  // `## path:N`, `## path:A-B`, or `## path` for a note on the whole file.
  const h = raw.match(/^## (.+?)(?::(\d+)(?:-(\d+))?)?[ \t]*$/m);
  if (!h) return null;
  const lines = raw.split("\n"), [first, end] = fieldLines(lines), fields = {};
  for (const l of lines.slice(first, end)) { const m = l.match(/^- ([\w-]+):[ \t]*(.*)$/); fields[m[1]] ??= m[2].trim(); }
  const field = (name) => fields[name] || null;
  const code = raw.match(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n {0,3}\1[ \t]*$/m);
  const text = (label) => {
    const m = raw.match(new RegExp(`\\*\\*${label}:\\*\\*[ \\t]*([\\s\\S]*?)(?=${LABEL}|$)`));
    return m ? m[1].trim().replace(/^\\## /gm, "## ") : null;
  };
  const from = h[2] ? +h[2] : null;
  return {
    raw, path: h[1], from, to: h[3] ? +h[3] : from,
    project: field("project"), // null: the first project's
    side: from === null ? null : field("side") === "old" ? 0 : 1,
    by: field("by") === "agent" ? "agent" : "reviewer",
    category: CATEGORIES.includes(field("category")) ? field("category") : "comment", // missing or unknown: comment
    status: field("status") === "closed" ? "closed" : "open",
    // What the other party says to it: "agreed" | "disagreed" | null (not yet).
    agreement: { yes: "agreed", no: "disagreed" }[field("agreed")] ?? null,
    remote: field("remote"),
    posted: field("posted"), // when the Comment was posted
    code: code ? code[2].split("\n") : [],
    note: text("Note") ?? "",
    comment: text("Comment"),
    // The thread under the Note, oldest first: { from: "reviewer" | "agent", agreement, text }.
    replies: [...raw.matchAll(new RegExp(`\\*\\*Reply from (reviewer|agent)(?: \\((agreed|disagreed)\\))?:\\*\\*[ \\t]*([\\s\\S]*?)(?=${LABEL}|$)`, "g"))]
      .map((m) => ({ from: m[1], agreement: m[2] ?? null, text: m[3].trim().replace(/^\\## /gm, "## ") })),
  };
}

// Notes, the header's `- key: value` fields and its projects.
export function parseReview(text) {
  const { head, sections } = split(text ?? "");
  const fields = {};
  for (const m of head.matchAll(/^- ([\w-]+):[ \t]*(.*)$/gm)) fields[m[1]] = m[2].trim();
  return { fields, projects: parseProjects(head), notes: sections.map(parse).filter(Boolean) };
}

const basename = (path) => path.replace(/\/+$/, "").split("/").pop();
// "main @ a1b2c3d" → "main", and the commit it was at: "a1b2c3d".
const refOf = (value) => (value ?? "").split(" @ ")[0].trim() || null;
const shaOf = (value) => { const sha = (value ?? "").split(" @ ")[1]?.trim(); return sha && sha !== "none" ? sha : null; };

// One repo: the header's `- repo:` and its neighbours at the top level, or
// several, each `- project: <name>` with its lines indented below it.
function parseProjects(head) {
  const blocks = [], top = {};
  let block = null;
  for (const line of head.split("\n")) {
    const named = line.match(/^- project:[ \t]*(\S+)/);
    if (named) { block = { name: named[1], fields: {} }; blocks.push(block); continue; }
    const inner = line.match(/^[ \t]+- ([\w-]+):[ \t]*(.*)$/);
    if (inner && block) { block.fields[inner[1]] = inner[2].trim(); continue; }
    const outer = line.match(/^- ([\w-]+):[ \t]*(.*)$/);
    if (outer) { block = null; top[outer[1]] = outer[2].trim(); }
  }
  const project = (name, f) => {
    if (!f.repo) return null;
    const local = f.mode === "local";
    return {
      name, repo: f.repo, mode: local ? "local" : "branches", base: local ? "HEAD" : refOf(f.base), head: local ? null : refOf(f.head), request: f.request || null,
      // Where the branches (local: HEAD) were when the review started: used when one is gone since.
      at: { base: shaOf(f.base), head: local ? null : shaOf(f.head) },
    };
  };
  const list = blocks.length ? blocks.map((b) => project(b.name, b.fields)) : [top.repo ? project(basename(top.repo), top) : null];
  return list.filter(Boolean);
}

// A name for a project that no other in `projects` has: the repo's folder name.
export function projectName(repo, projects) {
  const taken = new Set(projects.map((p) => p.name)), base = basename(repo).replace(/\s+/g, "-") || "repo";
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;
  return name;
}

// A note line starting with "## " would start a new section: escape it.
const escape = (note) => note.trim().replace(/^## /gm, "\\## ");

// A fence longer than any backtick run in the code.
function fenced(code, lang) {
  const run = Math.max(2, ...(code.match(/`+/g) ?? []).map((s) => s.length));
  const fence = "`".repeat(run + 1);
  return `${fence}${lang}\n${code}\n${fence}`;
}

// from === null: a note on the whole file, without side and code.
// project: set in a review of several repos.
function section({ path, side, from, to, code, note, category, project }) {
  const owner = project ? [`- project: ${project}`] : [];
  const fields = ["- by: reviewer", `- category: ${category}`, "- status: open"];
  if (from === null) return ["---", "", `## ${path}`, ...owner, ...fields, "", `**Note:** ${escape(note)}`, ""].join("\n");
  return [
    "---", "",
    `## ${path}:${from}${to > from ? `-${to}` : ""}`,
    ...owner,
    `- side: ${side === 0 ? "old" : "new"}`,
    ...fields, "",
    fenced(code, fenceLanguage(path)), "",
    `**Note:** ${escape(note)}`, "",
  ].join("\n");
}

async function short(on, repo, ref) {
  const r = await git(repo, ["rev-parse", "--short", ref], on);
  return r.ok ? r.out : "none";
}

// A project's header lines, as of now.
async function projectLines(on, p) {
  const local = p.mode === "local";
  const base = local ? "HEAD" : p.base;
  return [
    `- mode: ${local ? "local" : "branches"}`,
    `- base: ${base} @ ${await short(on, p.repo, base)}`,
    `- head: ${local ? "working tree" : `${p.head} @ ${await short(on, p.repo, p.head)}`}`,
    `- repo: ${p.repo}`,
    ...(p.request ? [`- request: ${p.request}`] : []),
  ];
}

const nested = (name, lines) => [`- project: ${name}`, ...lines.map((l) => `  ${l}`)];
const titleOf = (p) => p.mode === "local" ? "local changes" : `${p.head} → ${p.base}`;

// lines: projectLines() of each project.
function header(projects, lines) {
  const one = projects.length === 1;
  return [
    `# Review: ${one ? titleOf(projects[0]) : projects.map((p) => p.name).join(", ")}`, "",
    POINTER, "",
    ...(one ? lines[0] : projects.flatMap((p, i) => nested(p.name, lines[i]))), "",
  ].join("\n");
}

const headerOf = async (review) => header(review.projects, await Promise.all(review.projects.map((p) => projectLines(review.machine, p))));

// A review again from its file (absolute path): the repos its header names,
// each checked. A branch that's gone (merged and deleted) needs the commit the
// header recorded for it; the pane then compares that (usableRef).
export async function restoreReview(path, on) {
  const m = path.match(/^(.*)\/\.review\/([^/]+\.md)$/);
  if (!m) throw new Error(`Not a review file in a .review folder: ${path}`);
  const text = await readTextFile(path, { on });
  if (text === null) throw new Error(`No review file at ${path}.`);
  const { projects } = parseReview(text);
  if (!projects.length) throw new Error(`${m[2]} names no repository in its header.`);
  for (const p of projects) {
    if (!(await repoRoot(p.repo, on))) throw new Error(`${p.name}: ${p.repo} is no git repository${on ? ` on ${on}` : ""}.`);
    if (p.mode === "local") continue;
    for (const side of ["base", "head"]) {
      if (!(await usableRef(p, side, on))) throw new Error(`${p.name}: neither ${p[side]} nor the commit it was at is in ${p.repo}.`);
    }
  }
  return { dir: m[1], machine: on ?? null, file: m[2], projects };
}

// The ref to compare for a project's base or head: the branch, else the
// commit the header recorded for it, else null.
export async function usableRef(p, side, on) {
  if (await verify(p.repo, p[side], on)) return p[side];
  const sha = p.at?.[side];
  return sha && (await verify(p.repo, sha, on)) ? sha : null;
}

export async function readReview(review) {
  return readTextFile(reviewPath(review), { on: review.machine });
}

// `.review/` stays out of git: the repo's own exclude file, never .gitignore.
// Outside git (dir may be any folder) there is nothing to exclude it from.
async function exclude(review) {
  const r = await git(review.dir, ["rev-parse", "--git-path", "info/exclude"], review.machine);
  if (!r.ok) return;
  const file = r.out.startsWith("/") ? r.out : `${review.dir}/${r.out}`;
  const text = (await readTextFile(file, { on: review.machine })) ?? "";
  if (text.split("\n").some((l) => [".review", ".review/", "/.review", "/.review/"].includes(l.trim()))) return;
  await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && { [ ! -s "$1" ] || [ -z "$(tail -c1 "$1")" ] || echo >> "$1"; } && echo ".review/" >> "$1"', "sh", file],
    { on: review.machine });
}

// Writes through a temp file on the repo's machine. Arguments have a size
// limit (128 KiB each on Linux), so long text goes in pieces.
async function write(on, path, text) {
  const tmp = `${path}.${Date.now()}.tmp`;
  const step = 16384;
  let r = await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && : > "$1"', "sh", tmp], { on });
  for (let i = 0; r.code === 0 && i < text.length; i += step) {
    r = await exec("sh", ["-c", 'printf %s "$2" >> "$1"', "sh", tmp, text.slice(i, i + step)], { on });
  }
  if (r.code === 0) r = await exec("mv", ["-f", tmp, path], { on });
  if (r.code !== 0) {
    await exec("rm", ["-f", tmp], { on }).catch(() => {});
    throw new Error(r.stderr.trim() || `Couldn't write ${path}.`);
  }
}

// Applies change(text) → new text to the current file. If the file changed
// while writing (the agent edits it too), it starts over from the new text.
async function update(review, change) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await readReview(review);
    const next = change(before);
    if (next === null || next === before) return;
    if (before === null) await exclude(review);
    if ((await readReview(review)) !== before) continue;
    await write(review.machine, reviewPath(review), next);
    return;
  }
  throw new Error("The review file keeps changing; try again.");
}

// Files written before the pointer existed get it under their title; the
// earlier wording is replaced.
function withPointer(text) {
  if (text.includes(OLD_POINTER)) return text.replace(OLD_POINTER, () => POINTER);
  if (text.includes(INSTRUCTIONS)) return text;
  return text.replace(/^(# .*\n)\n?/, `$1\n${POINTER}\n\n`);
}

// On opening a review: the instructions as this mod version has them, and the
// review file (only its header until the first note).
export async function prepareReview(review) {
  const text = await readTextFile(`${appHome()}/mods/review/instructions.md`);
  if (text === null) throw new Error("The mod's instructions.md is missing.");
  const path = `${review.dir}/.review/${INSTRUCTIONS}`;
  if ((await readTextFile(path, { on: review.machine })) !== text) {
    await exclude(review);
    await write(review.machine, path, text);
  }
  const lines = await Promise.all(review.projects.map((p) => projectLines(review.machine, p)));
  await update(review, (current) => current === null ? header(review.projects, lines) : withProjects(withPointer(current), review.projects, lines));
}

// Adds the projects the header lacks (one repo's top-level lines move under
// `- project:` once there are two) and sets the requests given when starting.
function withProjects(text, projects, lines) {
  const { head, sections } = split(text);
  const known = parseProjects(head);
  const missing = projects.map((p, i) => [p, lines[i]]).filter(([p]) => !known.some((k) => k.repo === p.repo));
  let rows = head.replace(/\n*$/, "").split("\n");
  const flat = !rows.some((l) => /^- project:/.test(l));
  if (missing.length && known.length === 1 && flat) {
    const own = (l) => /^- (mode|base|head|repo|request):/.test(l);
    const at = rows.findIndex(own);
    const moved = rows.filter(own);
    rows = rows.filter((l) => !own(l));
    rows.splice(at, 0, ...nested(known[0].name, moved));
  }
  for (const [p, l] of missing) {
    if (!known.length && missing.length === 1 && flat) rows.push(...l);
    else rows.push(...nested(p.name, l));
  }
  for (const p of projects) if (p.request && !missing.some(([m]) => m === p)) rows = withRequest(rows, known.find((k) => k.repo === p.repo), p.request);
  return [`${rows.join("\n")}\n`, ...sections].join("\n");
}

// Sets `- request:` of one project: in its block, else at the top level.
function withRequest(rows, project, request) {
  let from = 0, to = rows.length, indent = "";
  const block = project ? rows.findIndex((l) => l.match(/^- project:[ \t]*(\S+)/)?.[1] === project.name) : -1;
  if (block >= 0) {
    from = block + 1; indent = "  ";
    to = rows.findIndex((l, i) => i >= from && !/^[ \t]+\S/.test(l));
    if (to < 0) to = rows.length;
  }
  const line = `${indent}- request: ${request}`, own = (re) => rows.findIndex((l, i) => i >= from && i < to && re.test(l));
  const at = own(/^[ \t]*- request:/), repo = own(/^[ \t]*- repo:/);
  const next = [...rows];
  if (at >= 0) next[at] = line;
  else next.splice(repo >= 0 ? repo + 1 : to, 0, line);
  return next;
}

// note: { path, side, from, to, code (text), note, category, project }.
export async function addNote(review, note) {
  const head = await headerOf(review);
  await update(review, (text) => {
    const base = text === null ? head : withPointer(text);
    return `${base.replace(/\n*$/, "\n")}\n${section(note)}`;
  });
}

// Finds `old` (a note read earlier) in the current text: same section, else
// the same heading, side and code.
function locate(sections, old) {
  const same = sections.findIndex((s) => s === old.raw);
  if (same >= 0) return same;
  return sections.findIndex((s) => {
    const p = parse(s);
    return p && p.path === old.path && p.project === old.project && p.from === old.from && p.to === old.to && p.side === old.side && p.code.join("\n") === old.code.join("\n");
  });
}

function replaceSection(old, make) {
  return (text) => {
    if (text === null) return null;
    const { head, sections } = split(withPointer(text));
    const i = locate(sections, old);
    if (i < 0) throw new Error("The note is gone from the review file.");
    const next = make(sections[i]);
    if (next === null) sections.splice(i, 1);
    else sections[i] = next;
    return [head, ...sections].join("\n");
  };
}

// Replaces the Note's text, up to the next label (or the section's end), and the category.
export async function editNote(review, old, note, category) {
  await update(review, replaceSection(old, (raw) => {
    const re = new RegExp(`\\*\\*Note:\\*\\*[ \\t]*[\\s\\S]*?(?=\\n+${LABEL.slice(2)}|\\s*$)`);
    const next = re.test(raw) ? raw.replace(re, () => `**Note:** ${escape(note)}`) : `${raw.replace(/\n*$/, "\n")}\n**Note:** ${escape(note)}\n`;
    return withField(next, "category", category);
  }));
}

// Sets a `- key: value` field (status, agreed); value null removes it.
export async function setField(review, old, name, value) {
  await update(review, replaceSection(old, (raw) => withField(raw, name, value)));
}

// The other party's word on the reply at `index` (oldest first): "agreed", "disagreed" or null.
export async function setReplyAgreement(review, old, index, agreement) {
  await update(review, replaceSection(old, (raw) => {
    let i = -1;
    return raw.replace(/\*\*Reply from (reviewer|agent)(?: \((?:agreed|disagreed)\))?:\*\*/g,
      (label, from) => ++i === index ? `**Reply from ${from}${agreement ? ` (${agreement})` : ""}:**` : label);
  }));
}

// The reviewer's reply: after the Note and the replies so far, before
// Discussion and Comment.
export async function addReply(review, old, reply) {
  await update(review, replaceSection(old, (raw) => {
    const own = raw.search(/^\*\*Note:\*\*/m); // past the code excerpt
    const after = own < 0 ? -1 : raw.slice(own).search(/\n+\*\*(Discussion|Comment):\*\*/);
    const text = `**Reply from reviewer:** ${escape(reply)}`;
    if (after >= 0) return `${raw.slice(0, own + after)}\n\n${text}${raw.slice(own + after)}`;
    const body = raw.replace(/\s*$/, "");
    return `${body}\n\n${text}${raw.slice(body.length) || "\n"}`;
  }));
}

// The reply at `index` (oldest first) gets new text, keeping its label; null removes it.
export async function editReply(review, old, index, reply) {
  await update(review, replaceSection(old, (raw) => {
    const re = new RegExp(`(\\*\\*Reply from (?:reviewer|agent)(?: \\((?:agreed|disagreed)\\))?:\\*\\*)[ \\t]*[\\s\\S]*?(?=\\n+${LABEL.slice(2)}|\\s*$)`, "g");
    const m = [...raw.matchAll(re)][index];
    if (!m) throw new Error("The reply is gone from the review file.");
    const end = m.index + m[0].length;
    if (reply !== null) return `${raw.slice(0, m.index)}${m[1]} ${escape(reply)}${raw.slice(end)}`;
    return `${raw.slice(0, m.index).replace(/\s*$/, "")}${raw.slice(end) || "\n"}`;
  }));
}

export async function deleteNote(review, old) {
  await update(review, replaceSection(old, () => null));
}
