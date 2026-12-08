// Cmd-click on a review file's path in a terminal (target.js: optionally with
// where to start): the review opens above that terminal, in place of a review
// already open in its tab. Works for remote terminals too.
import { exec, panes } from "herdr";
import { parseTarget } from "./target.js";
import { app } from "./app.js";

const INSTRUCTIONS = "herdr-review-mod-instructions.md";

// A path as written in the terminal (relative to its folder, ~/…) → absolute, on its machine.
async function absolute(file, cwd, on) {
  const r = await exec("sh", ["-c", 'cd "${1:-/}" 2>/dev/null || exit 1; p=$2; case $p in "~"|"~/"*) p="$HOME${p#\\~}";; esac; cd -- "$(dirname -- "$p")" 2>/dev/null && printf "%s/%s" "$(pwd)" "$(basename -- "$p")"', "sh", cwd ?? "", file], { on });
  return r.code === 0 && r.stdout ? r.stdout : null;
}

export async function handleLink({ link, source }) {
  const raw = link.kind === "url" ? link.url : link.raw;
  const { file } = parseTarget(raw);
  if (file.split("/").pop() === INSTRUCTIONS || !source.pane || !source.tab) return "pass";
  const path = (file.startsWith("/") ? file : null) ?? (await absolute(file, source.cwd, source.machine));
  if (!path) return "pass";
  const query = raw.includes("?") ? raw.slice(raw.indexOf("?")) : "";
  for (const p of panes().filter((x) => x.mod === "review" && x.tab === source.tab)) await app("pane.close", { pane: p.pane });
  const opened = Date.now();
  const props = { open: `${path}${query}`, machine: source.machine ?? null, tab: source.tab, terminal: source.terminal, opened };
  const pane = await app("pane.split", { pane: source.pane, direction: "down", mod: "review", props });
  try { localStorage.setItem(`${opened}:pane`, pane.pane); } catch {}
  await app("pane.swap", { pane: pane.pane, target: source.pane });
  return "handled";
}
