// What an agent's `open` call or a clicked link names: a review file and,
// optionally, where the pane starts:
//   /repo/.review/feature-01-01.md?project=api&path=src/a.ts&line=42-47&side=old&view=file&notes=open&show=note+drafted+hint:open
// Values may be percent-encoded; `+` and `,` separate the statuses of `show`.

const decode = (v) => { try { return decodeURIComponent(v.replace(/\+/g, " ")); } catch { return v; } };

// → { file, entry }: file as written (maybe relative), entry {} when only the file is named.
export function parseTarget(text) {
  // A link in a sentence takes punctuation with it: `….md.`, `…&line=42).`, a backtick in front.
  const raw = String(text ?? "").trim().replace(/^[(<"'`]+/, "").replace(/^file:\/\/[^/]*/, "").replace(/[.,;:!?)\]}>"'`]+$/, "");
  const q = raw.indexOf("?");
  const file = decode(q < 0 ? raw : raw.slice(0, q));
  const params = {};
  for (const pair of (q < 0 ? "" : raw.slice(q + 1)).split("&")) {
    const i = pair.indexOf("=");
    if (pair) params[decode(i < 0 ? pair : pair.slice(0, i))] = i < 0 ? "" : decode(pair.slice(i + 1));
  }
  const entry = {};
  if (params.project) entry.project = params.project;
  if (params.path) entry.path = params.path.replace(/^\.\//, "");
  const lines = params.line?.match(/^(\d+)(?:-(\d+))?$/);
  if (entry.path && lines) {
    entry.side = params.side === "old" ? 0 : 1;
    entry.from = +lines[1];
    entry.to = Math.max(entry.from, +(lines[2] ?? lines[1]));
  }
  if (params.view === "file" || params.view === "diff") entry.view = params.view;
  if (["open", "1", "true", ""].includes(params.notes)) entry.notes = true;
  if (params.show !== undefined) entry.show = params.show.split(/[\s,]+/).filter(Boolean);
  return { file, entry };
}
