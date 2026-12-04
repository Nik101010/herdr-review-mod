// References to lines, pasted into the chat terminal without submitting.
import { exec, run } from "herdr";

// Fence languages by extension, where the extension isn't already the name.
const LANG = { js: "js", mjs: "js", cjs: "js", ts: "ts", tsx: "tsx", jsx: "jsx", py: "python", rb: "ruby", rs: "rust", kt: "kotlin", kts: "kotlin", sh: "sh", zsh: "sh", bash: "sh", yml: "yaml", md: "markdown", tf: "hcl", cs: "csharp", h: "c", hpp: "cpp", cc: "cpp" };

export function fenceLanguage(path) {
  const name = path.split("/").pop(), ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  return LANG[ext] ?? ext;
}

// `path:N` or `path:A-B`, " (old)" for the base side; a range brings its code.
export function reference(path, side, from, to, code) {
  const ref = `${path}:${from}${to > from ? `-${to}` : ""}${side === 0 ? " (old)" : ""}`;
  if (to === from) return `${ref} `;
  return `${ref}\n\`\`\`${fenceLanguage(path)}\n${code}\n\`\`\`\n`;
}

// hc send always presses Enter and Herdr has no "type text" command, so this
// goes through Herdr's own paste: clipboard → focus the terminal → paste.
// The clipboard's text is put back afterwards (anything else on it is lost).
// pbcopy/pbpaste read and write UTF-8 only with a UTF-8 locale; without one
// "›" arrives as "‚Ä∫".
export async function pasteInto(terminal, text, cx) {
  const before = await exec("sh", ["-c", "LC_ALL=en_US.UTF-8 pbpaste"]).catch(() => null);
  const copy = (value) => exec("sh", ["-c", 'printf %s "$1" | LC_ALL=en_US.UTF-8 pbcopy', "sh", value]);
  await copy(text);
  run("pane.focus", { terminal });
  run("terminal.paste");
  await cx.sleep(400); // the paste reads the clipboard asynchronously
  if (before?.code === 0 && before.stdout) await copy(before.stdout);
}
