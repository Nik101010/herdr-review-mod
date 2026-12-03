// bat's coloured output → lines of spans { text, fg, bold, italic }.
// fg: "#rrggbb" (true colour), 0–15 (a theme ANSI colour) or null (default).

const hex = (n) => n.toString(16).padStart(2, "0");
// Text draws a tab as nothing: expand to 4-column stops.
const TAB = 4;

export function parseAnsi(out) {
  const lines = [];
  let fg = null, bold = false, italic = false;
  if (!out) return lines;
  for (const raw of out.replace(/\n$/, "").split("\n")) {
    const spans = [];
    const re = /\x1b\[([0-9;]*)m/g;
    let last = 0, m;
    const push = (text) => { if (text) spans.push({ text, fg, bold, italic }); };
    while ((m = re.exec(raw))) {
      push(raw.slice(last, m.index));
      last = re.lastIndex;
      const codes = (m[1] || "0").split(";").map(Number);
      for (let i = 0; i < codes.length; i++) {
        const c = codes[i];
        if (c === 0) { fg = null; bold = false; italic = false; }
        else if (c === 1) bold = true;
        else if (c === 22) bold = false;
        else if (c === 3) italic = true;
        else if (c === 23) italic = false;
        else if (c >= 30 && c <= 37) fg = c - 30;
        else if (c >= 90 && c <= 97) fg = c - 90 + 8;
        else if (c === 39) fg = null;
        else if (c === 38 && codes[i + 1] === 2) { fg = `#${hex(codes[i + 2])}${hex(codes[i + 3])}${hex(codes[i + 4])}`; i += 4; }
        else if (c === 38 && codes[i + 1] === 5) { fg = codes[i + 2] < 16 ? codes[i + 2] : null; i += 2; }
        else if ((c === 48 || c === 58) && codes[i + 1] === 2) i += 4;
        else if ((c === 48 || c === 58) && codes[i + 1] === 5) i += 2;
      }
    }
    push(raw.slice(last));
    let col = 0;
    for (const s of spans) {
      let text = "";
      for (const ch of s.text) {
        if (ch === "\t") { const n = TAB - (col % TAB); text += " ".repeat(n); col += n; }
        else if (ch !== "\r") { text += ch; col++; }
      }
      s.text = text;
    }
    lines.push(spans.filter((s) => s.text));
  }
  return lines;
}

export const lineLength = (spans) => spans.reduce((n, s) => n + s.text.length, 0);
