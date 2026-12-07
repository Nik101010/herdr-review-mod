// The review file: <repo>/.review/<name>.md, notes as `##` sections (SPEC.md).
// The mod adds sections, edits a section's Note and deletes sections; every
// other line (the agent's Comment, status, anything unknown) is kept as is.
import { exec, readTextFile, appHome } from "herdr";
import { git } from "./git.js";
import { fenceLanguage } from "./send.js";

// The review file's name in .review/: review.file, e.g. "feature-login-01-02.md".
// Reviews started before names were chosen have none: "local", "<head>..<base>".
export function reviewFile(review) {
  if (review.file) return review.file;
  return `${review.mode === "local" ? "local" : `${review.head}..${review.base}`.replaceAll("/", "-")}.md`;
}

export const reviewPath = (review) => `${review.repo}/.review/${reviewFile(review)}`;

// How agents read the review file; the mod's instructions.md, copied next to it.
const INSTRUCTIONS = "herdr-review-mod-instructions.md";

// The review files in the repo's .review/, most recently changed first.
export async function listReviews(repo, on) {
  const r = await exec("sh", ["-c", 'cd "$1/.review" 2>/dev/null && ls -1t -- *.md 2>/dev/null', "sh", repo], { on });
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

// The next version of the review `file` belongs to.
export function nextVersion(file, files) {
  const m = file.match(NAMED);
  if (!m) return nextReview(file.replace(/\.md$/, ""), files);
  let max = +m[3];
  for (const f of files) {
    const o = f.match(NAMED);
    if (o && o[1] === m[1] && +o[2] === +m[2]) max = Math.max(max, +o[3]);
  }
  return `${m[1]}-${m[2]}-${pad(max + 1)}.md`;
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

// Under the review file's title: where an agent finds the instructions.
const POINTER = [
  "> If you do not remember how to process this file, read",
  `> ${INSTRUCTIONS} in this folder first.`,
].join("\n");

// The start of the next bold label (Note, Discussion, Comment, …) in a section.
const LABEL = String.raw`\n\*\*[A-Z][\w ]*:\*\*`;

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
  const field = (name) => raw.match(new RegExp(`^- ${name}:[ \\t]*(\\S+)`, "m"))?.[1] ?? null;
  const code = raw.match(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n {0,3}\1[ \t]*$/m);
  const text = (label) => {
    const m = raw.match(new RegExp(`\\*\\*${label}:\\*\\*[ \\t]*([\\s\\S]*?)(?=${LABEL}|$)`));
    return m ? m[1].trim().replace(/^\\## /gm, "## ") : null;
  };
  const from = h[2] ? +h[2] : null;
  // The agent's hints (`- kind: hint`) point the reviewer at something.
  const kind = field("kind") === "hint" ? "hint" : "note";
  return {
    raw, path: h[1], from, to: h[3] ? +h[3] : from,
    side: from === null ? null : field("side") === "old" ? 0 : 1,
    kind,
    status: field("status") ?? (kind === "hint" ? "open" : "note"),
    remote: raw.match(/^- remote:[ \t]*(.+)$/m)?.[1].trim() ?? null,
    code: code ? code[2].split("\n") : [],
    note: text("Note") ?? "",
    hint: kind === "hint" ? text("Hint") ?? "" : null,
    comment: text("Comment"),
  };
}

// Notes and the header's `- key: value` fields.
export function parseReview(text) {
  const { head, sections } = split(text ?? "");
  const fields = {};
  for (const m of head.matchAll(/^- ([\w-]+):[ \t]*(.*)$/gm)) fields[m[1]] = m[2].trim();
  return { fields, notes: sections.map(parse).filter(Boolean) };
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
function section({ path, side, from, to, code, note }) {
  if (from === null) return ["---", "", `## ${path}`, "- status: note", "", `**Note:** ${escape(note)}`, ""].join("\n");
  return [
    "---", "",
    `## ${path}:${from}${to > from ? `-${to}` : ""}`,
    `- side: ${side === 0 ? "old" : "new"}`,
    "- status: note", "",
    fenced(code, fenceLanguage(path)), "",
    `**Note:** ${escape(note)}`, "",
  ].join("\n");
}

async function short(review, ref) {
  const r = await git(review.repo, ["rev-parse", "--short", ref], review.machine);
  return r.ok ? r.out : "none";
}

async function header(review) {
  const local = review.mode === "local";
  const base = local ? "HEAD" : review.base;
  return [
    `# Review: ${local ? "local changes" : `${review.head} → ${review.base}`}`, "",
    POINTER, "",
    `- mode: ${local ? "local" : "branches"}`,
    `- base: ${base} @ ${await short(review, base)}`,
    `- head: ${local ? "working tree" : `${review.head} @ ${await short(review, review.head)}`}`,
    `- repo: ${review.repo}`,
    ...(review.request ? [`- request: ${review.request}`] : []), "",
  ].join("\n");
}

export async function readReview(review) {
  return readTextFile(reviewPath(review), { on: review.machine });
}

// `.review/` stays out of git: the repo's own exclude file, never .gitignore.
async function exclude(review) {
  const r = await git(review.repo, ["rev-parse", "--git-path", "info/exclude"], review.machine);
  if (!r.ok) return;
  const file = r.out.startsWith("/") ? r.out : `${review.repo}/${r.out}`;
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

// Files written before the pointer existed get it under their title.
function withPointer(text) {
  if (text.includes(INSTRUCTIONS)) return text;
  return text.replace(/^(# .*\n)\n?/, `$1\n${POINTER}\n\n`);
}

// On opening a review: the instructions as this mod version has them, and the
// review file (only its header until the first note).
export async function prepareReview(review) {
  const text = await readTextFile(`${appHome()}/mods/review/instructions.md`);
  if (text === null) throw new Error("The mod's instructions.md is missing.");
  const path = `${review.repo}/.review/${INSTRUCTIONS}`;
  if ((await readTextFile(path, { on: review.machine })) !== text) {
    await exclude(review);
    await write(review.machine, path, text);
  }
  const head = await header(review);
  await update(review, (current) => current === null ? head : withRequest(withPointer(current), review.request));
}

// Sets the header's `- request:` line (a request given when starting a review).
function withRequest(text, request) {
  if (!request) return text;
  const { head, sections } = split(text);
  const line = `- request: ${request}`;
  const next = /^- request:.*$/m.test(head) ? head.replace(/^- request:.*$/m, line)
    : /^- repo:.*$/m.test(head) ? head.replace(/^(- repo:.*)$/m, `$1\n${line}`)
    : `${head.replace(/\n*$/, "\n")}${line}\n`;
  return [next, ...sections].join("\n");
}

// note: { path, side, from, to, code (text), note }.
export async function addNote(review, note) {
  const head = await header(review);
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
    return p && p.path === old.path && p.from === old.from && p.to === old.to && p.side === old.side && p.code.join("\n") === old.code.join("\n");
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

// Replaces the Note's text, up to the Comment (or the section's end).
export async function editNote(review, old, note) {
  await update(review, replaceSection(old, (raw) => {
    const re = new RegExp(`\\*\\*Note:\\*\\*[ \\t]*[\\s\\S]*?(?=\\n+${LABEL.slice(2)}|\\s*$)`);
    return re.test(raw) ? raw.replace(re, () => `**Note:** ${escape(note)}`) : `${raw.replace(/\n*$/, "\n")}\n**Note:** ${escape(note)}\n`;
  }));
}

// Sets the `- status:` line (after the heading when there is none).
export async function setStatus(review, old, status) {
  await update(review, replaceSection(old, (raw) => /^- status:.*$/m.test(raw)
    ? raw.replace(/^- status:.*$/m, `- status: ${status}`)
    : raw.replace(/^(## .*)$/m, `$1\n- status: ${status}`)));
}

export async function deleteNote(review, old) {
  await update(review, replaceSection(old, () => null));
}
