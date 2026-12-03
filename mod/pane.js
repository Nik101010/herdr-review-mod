// The review pane: file list and side-by-side diff, above the chat terminal.
import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { run, theme, settings, panes, watchFolder, window } from "herdr";
import { changedFiles, treeRows, MAX_FILES } from "./changes.js";
import { loadDiff } from "./diff.js";
import { reference, pasteInto } from "./send.js";

// Share of the tab the chat terminal gets when a review opens.
const CHAT_SHARE = 0.28;
// Share of the pane width the file list gets when a review opens.
const LIST_SHARE = 0.12;
// Width of a divider's grab area (px); a 1px line is drawn in its middle.
const HANDLE = 6;
// A divider dropped this close to an edge collapses that part to 0 (px).
const SNAP = 12;
// Remote repos can't be watched: poll them this often (ms).
const REMOTE_POLL = 10000;

// Diff rows are 1.8 lines tall; a code character is about 0.62 em wide.
const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.62;

const KIND = { A: ["A", "ansi2"], M: ["M", "ansi3"], D: ["D", "ansi1"], T: ["T", "ansi3"], U: ["U", "ansi2"] };

export default class ReviewPane {
  constructor(p, cx) {
    this.review = p.review;
    this.tab = p.tab;
    this.shell = p.terminal; // the terminal the review tab started with
    this.height = 0;
    this.width = 0;
    this.files = null; // null: loading
    this.error = "";
    this.selected = null;
    this.collapsed = new Set();
    this.diff = null; // { path, old, new, rows, longest } of the selected file
    this.diffError = "";
    this.diffSeq = 0;
    this.x = [0, 0]; // horizontal scroll per side: old, new
    // Sizes for this tab only; every review starts from the defaults.
    this.listWidth = null; // px; null: LIST_SHARE of the pane
    this.split = 0.5; // the old side's share of the diff area
    this.drag = null; // "list" | "sides" while a divider is dragged
    this.scroll = VirtualListScrollHandle.new(); // the diff's vertical position
    this.sel = null; // selected lines: { side: 0 old | 1 new, from, to } as row indexes
    this.selecting = false; // while the mouse is down on the diff
    this.closed = false;
    this.refresh(cx);
    this.follow(cx);
  }

  close() {
    this.closed = true;
    this.watch?.cancel();
  }

  refresh(cx) {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      do {
        this.again = false;
        try {
          const files = await changedFiles(this.review);
          this.limited = files.length > MAX_FILES;
          this.files = files.slice(0, MAX_FILES);
          this.error = "";
          if (this.selected && !this.files.some((f) => f.path === this.selected)) this.selected = null;
          // Open the first file of the tree; otherwise keep the open one current.
          const first = treeRows(this.files, new Set()).find((row) => row.type === "file");
          if (!this.selected && first) this.select(first.path, cx);
          else if (this.selected) this.loadDiff(cx);
        } catch (e) { this.error = String(e.message ?? e); this.files ??= []; }
        if (this.closed) return;
        cx.notify();
      } while (this.again);
      this.loading = false;
    });
  }

  select(path, cx) {
    if (this.selected !== path) {
      this.selected = path; this.diff = null; this.x = [0, 0]; this.sel = null;
      this.scroll.scroll_to_item(0);
    }
    this.loadDiff(cx);
  }

  // Loads the selected file's diff; a newer load (another file, a refresh) wins.
  loadDiff(cx) {
    const file = this.files?.find((f) => f.path === this.selected);
    if (!file) return;
    const seq = ++this.diffSeq, dark = settings().dark !== false;
    this.diffDark = dark;
    if (file.binary) { this.diff = { path: file.path, binary: true }; return; }
    cx.spawn(async (cx) => {
      try {
        const d = await loadDiff(this.review, file, dark);
        if (seq !== this.diffSeq || this.closed) return;
        this.diff = { path: file.path, ...d };
        this.diffError = "";
      } catch (e) {
        if (seq !== this.diffSeq || this.closed) return;
        this.diffError = String(e.message ?? e);
      }
      cx.notify();
    });
  }

  // Local repos: refresh when anything under the repo changes. Remote: poll.
  follow(cx) {
    const { repo, machine } = this.review;
    if (machine) {
      cx.timer.every(REMOTE_POLL, (cx) => { if (window()?.visible !== false) this.refresh(cx); });
      return;
    }
    cx.spawn(async (cx) => {
      while (!this.closed) {
        this.watch = watchFolder(repo);
        try { await this.watch; } catch { await cx.sleep(REMOTE_POLL); }
        if (this.closed) return;
        await cx.sleep(300); // let a burst of writes settle
        this.refresh(cx);
      }
    });
  }

  // This pane: the review mod pane in our tab.
  pane() {
    return panes().find((x) => x.mod === "review" && x.tab === this.tab) ?? null;
  }

  // Where references go: the terminal we started with, else the first in our tab.
  // Whatever runs there (Claude, another agent, a shell) gets the text.
  terminal() {
    const all = panes().filter((x) => x.tab === this.tab && x.terminal);
    return all.find((x) => x.terminal === this.shell) ?? all[0] ?? null;
  }

  // Herdr splits 50:50. Once per review, move the boundary so the chat gets
  // CHAT_SHARE: this pane is half the tab, so it grows by (1 - 2·share)·height.
  sizeOnce(cx) {
    let done = false;
    try { done = localStorage.getItem("sized") === "1"; } catch {}
    if (done || this.sizing) return;
    this.sizing = true;
    cx.timer.after(250, () => {
      const me = this.pane();
      if (me && this.height > 0) {
        const px = Math.round((1 - 2 * CHAT_SHARE) * this.height);
        run("pane.resize", { pane: me.pane, direction: "down", px });
      }
      try { localStorage.setItem("sized", "1"); } catch {}
    });
  }

  // Pixel widths of the list, the diff area and both sides, from this tab's sizes.
  layout() {
    const w = Math.max(0, this.width);
    const list = Math.min(Math.max(0, this.listWidth ?? Math.round(w * LIST_SHARE)), Math.max(0, w - HANDLE));
    const diff = Math.max(0, w - list - HANDLE);
    const old = Math.round(Math.max(0, diff - HANDLE) * this.split);
    return { list, diff, old, new: Math.max(0, diff - HANDLE - old) };
  }

  // A draggable divider; a double-click restores the default.
  divider(id, kind, t, reset) {
    const active = this.drag === kind;
    return div().id(id).w(HANDLE).h_full().flex_none().flex().justify_center().cursor_col_resize()
      .on_mouse_down("left", (e, cx) => {
        if (e.click_count >= 2) { reset(); this.drag = null; } else this.drag = kind;
        cx.stop_propagation();
        cx.notify();
      })
      .child(div().w(1).h_full().bg(active ? t.accent : t.border));
  }

  // Follows the pointer while a divider is dragged; x is against the list+diff area.
  dragTo(x, size) {
    const near = (v, edge) => Math.abs(v - edge) < SNAP;
    if (this.drag === "list") {
      const list = Math.min(Math.max(0, x - HANDLE / 2), this.width - HANDLE);
      this.listWidth = near(list, 0) ? 0 : list;
    } else if (this.drag === "sides") {
      const span = Math.max(1, size.diff - HANDLE), old = x - size.list - HANDLE - HANDLE / 2;
      this.split = near(old, 0) ? 0 : near(old, span) ? 1 : Math.min(1, Math.max(0, old / span));
    }
  }

  // The diff row under a y position (px from the top of the diff area).
  rowAt(y) {
    const n = this.diff?.rows?.length ?? 0, content = this.scroll.content_size().height;
    // Rows are drawn at whole device pixels: at zoom 1.2 a 26 px row is 31 device
    // px, i.e. 25.83 px. The list's own height tells the real row height.
    const rh = n && content > 0 ? content / n : rowHeight(settings().font_size ?? 13);
    return Math.min(n - 1, Math.max(0, Math.floor((y + this.scroll.offset().y) / rh)));
  }

  // The selection's line numbers on its side (filler rows have none).
  selectedLines() {
    const { side, from, to } = this.sel, rows = this.diff.rows;
    const out = [];
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
      const n = side === 0 ? rows[i].o : rows[i].n;
      if (n) out.push(n);
    }
    return out;
  }

  sendSelection(cx) {
    const term = this.terminal(), lines = this.selectedLines();
    if (!term || !lines.length) return;
    const side = this.sel.side, text = side === 0 ? this.diff.old : this.diff.new;
    const code = lines.map((n) => text[n - 1].map((s) => s.text).join("")).join("\n");
    const ref = reference(this.diff.path, side, lines[0], lines.at(-1), code);
    this.sel = null;
    cx.spawn(async (cx) => { await pasteInto(term.terminal, ref, cx); });
  }

  fileRow(row, t) {
    const pad = 8 + row.depth * 12;
    if (row.type === "dir") {
      const open = !this.collapsed.has(row.path);
      return h_flex().id(`d:${row.path}`).h(22).flex_none().pl(pad).pr(8).gap(4).items_center().cursor_pointer()
        .text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { open ? this.collapsed.add(row.path) : this.collapsed.delete(row.path); cx.notify(); })
        .child(div().w(10).flex_none().text_color(t.dim).child(open ? "▾" : "▸"))
        .child(div().flex_1().min_w(0).truncate().child(row.label));
    }
    const f = row.file, [letter, color] = KIND[f.kind] ?? ["?", "dim"], on = this.selected === f.path;
    return h_flex().id(`f:${f.path}`).h(22).flex_none().pl(pad + 14).pr(8).gap(6).items_center().cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { this.select(f.path, cx); cx.notify(); })
      .child(div().w(10).flex_none().text_size(11).font_semibold().text_color(t[color]).child(letter))
      .child(div().flex_1().min_w(0).truncate().text_color(f.kind === "D" ? t.muted : t.foreground).child(row.label))
      .when(f.binary, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child("bin")))
      .when(!f.binary && f.add > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi2).child(`+${f.add}`)))
      .when(!f.binary && f.del > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi1).child(`−${f.del}`)));
  }

  fileList(t, width) {
    const rows = this.files ? treeRows(this.files, this.collapsed) : [];
    const note = this.files === null ? "Loading…" : this.error || (this.files.length ? "" : "No changes.");
    return v_flex().w(width).flex_none().h_full().min_w(0).overflow_hidden().bg(t.surface)
      .child(div().relative().flex_1().min_h(0)
        .child(v_flex().id("review-files").size_full().py(4).overflow_y_scroll().text_size(12)
          .children(rows.map((row) => this.fileRow(row, t)))
          .when(Boolean(note), (el) => el.child(div().p(10).text_color(this.error ? t.blocked : t.dim).child(note)))
          .when(this.limited, (el) => el.child(div().p(10).text_size(11).text_color(t.dim).child(`Showing the first ${MAX_FILES} files.`))))
        .child(Scrollbar.vertical("review-files").absolute().inset_0()));
  }

  // One side of a row: line number, then the code shifted by that side's scroll.
  cell(spans, number, which, tint, gutter, width, t) {
    const num = div().w(gutter).flex_none().h_full().pr(8).text_right().text_color(t.dim).child(number ? String(number) : "");
    const box = h_flex().w(width).flex_none().h_full().overflow_hidden();
    if (!number) return box.child(num).child(div().flex_1().h_full().bg(t.raised + "60"));
    return box.when(tint, (el) => el.bg(tint)).child(num)
      .child(div().flex_1().min_w(0).h_full().overflow_hidden()
        .child(h_flex().h_full().ml(-this.x[which]).children(spans.map((s) => {
          let el = div().flex_none().whitespace_nowrap().child(s.text);
          if (s.fg !== null) el = el.text_color(typeof s.fg === "number" ? t[`ansi${s.fg}`] : s.fg);
          if (s.bold) el = el.font_bold();
          if (s.italic) el = el.italic();
          return el;
        }))));
  }

  // What the selection refers to, and what to do with it.
  selectionBar(t, size) {
    const lines = this.selectedLines(), side = this.sel.side;
    const label = !lines.length ? "No lines on this side"
      : `${this.diff.path}:${lines[0]}${lines.length > 1 ? `-${lines.at(-1)}` : ""}${side === 0 ? " (old)" : ""}`;
    const button = (id, text, action, enabled = true) => div().id(id).px(8).py(2).rounded(5).text_size(12)
      .when(enabled, (el) => el.cursor_pointer().bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.85)))
      .when(!enabled, (el) => el.bg(t.raised).text_color(t.dim))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); cx.notify(); })
      .child(text);
    return h_flex().absolute().bottom(12).left((side ? size.old + HANDLE : 0) + 12).gap(8).items_center()
      .px(10).py(6).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .font_family(settings().ui_font ?? "Geist").text_size(12)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().text_color(t.foreground).max_w(Math.max(120, (side ? size.new : size.old) - 260)).truncate().child(label))
      .child(button("sel-send", "Send to chat", (cx) => this.sendSelection(cx), lines.length > 0 && Boolean(this.terminal())))
      .child(div().id("sel-clear").px(6).py(2).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.sel = null; cx.notify(); })
        .child("✕"));
  }

  diffView(t, size) {
    const width = size.diff;
    const d = this.diff, font = settings().font_size ?? 13, cw = charWidth(font);
    const message = (text, color = t.dim) => v_flex().w(width).flex_none().h_full().items_center().justify_center().text_color(color).child(text);
    if (!this.selected) return message(this.files?.length ? "Select a file." : "");
    if (this.diffError && d?.path !== this.selected) return message(this.diffError, t.blocked);
    if (!d || d.path !== this.selected) return message("Loading…");
    if (d.binary) return message("Binary file · no text diff");
    if (!d.rows.length) return message("No text changes (mode or empty file).");
    const digits = String(Math.max(d.old.length, d.new.length)).length, gutter = Math.ceil(digits * cw) + 16;
    const sides = [size.old, size.new], columns = sides.map((w) => Math.max(0, w - gutter));
    const maxX = d.longest.map((chars, i) => Math.max(0, Math.ceil(chars * cw) + 16 - columns[i]));
    this.x = this.x.map((x, i) => Math.min(x, maxX[i])); // a wider side needs less scrolling
    const red = t.ansi1 + "26", green = t.ansi2 + "26", id = `diff:${d.path}`;
    const sel = this.sel, lo = sel ? Math.min(sel.from, sel.to) : -1, hi = sel ? Math.max(sel.from, sel.to) : -1;
    const picked = (i, side) => sel?.side === side && i >= lo && i <= hi;
    const row = (r, i) => h_flex().w_full().h_full()
      .child(this.cell(d.old[r.o - 1] ?? [], r.o, 0, picked(i, 0) && r.o ? t.selection : r.kind === "del" || r.kind === "change" ? red : null, gutter, size.old, t))
      .child(div().w(HANDLE).h_full().flex_none())
      .child(this.cell(d.new[r.n - 1] ?? [], r.n, 1, picked(i, 1) && r.n ? t.selection : r.kind === "add" || r.kind === "change" ? green : null, gutter, size.new, t));
    const bar = (which) => {
      const column = columns[which];
      if (!maxX[which] || !column) return null;
      const view = column * column / (column + maxX[which]);
      return div().absolute().bottom(2).left((which ? size.old + HANDLE : 0) + gutter).h(4).w(view)
        .ml((column - view) * this.x[which] / maxX[which]).rounded(2).bg(t.muted + "80");
    };
    return div().id("review-diff").relative().w(width).flex_none().h_full().bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(font)
      // Press selects a line on the side under the pointer; drag extends it,
      // shift-press extends the current selection.
      .on_mouse_down("left", (e, cx) => {
        const zoom = settings().zoom ?? 1, x = (e.local_position?.x ?? 0) / zoom, y = (e.local_position?.y ?? 0) / zoom;
        const side = x < size.old + HANDLE / 2 ? 0 : 1, row = this.rowAt(y);
        if (e.modifiers?.shift && this.sel?.side === side) this.sel.to = row;
        else this.sel = { side, from: row, to: row };
        this.selecting = true;
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => {
        let dx = e.delta.x;
        if (!dx && e.modifiers?.shift) dx = e.delta.y;
        if (!dx) return;
        // The column under the pointer scrolls; the other stays put.
        const which = (e.local_position?.x ?? 0) / (settings().zoom ?? 1) < size.old + HANDLE / 2 ? 0 : 1;
        const x = Math.min(maxX[which], Math.max(0, this.x[which] - dx));
        if (x !== this.x[which]) { this.x[which] = x; cx.notify(); }
      })
      .child(v_virtual_list(id, d.rows.length, rowHeight(font), (i) => String(i),
        (range) => d.rows.slice(range.start, range.end).map((r, k) => row(r, range.start + k))).track_scroll(this.scroll).size_full())
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())
      .children([bar(0), bar(1)].filter(Boolean))
      .when(Boolean(sel) && !this.selecting, (el) => el.child(this.selectionBar(t, size)))
      // The old|new divider lies over the rows, so it works wherever you grab it.
      .child(div().absolute().top(0).bottom(0).left(size.old)
        .child(this.divider("divider-sides", "sides", t, () => { this.split = 0.5; })));
  }

  render(cx) {
    const t = theme(), r = this.review, term = this.terminal();
    const title = r.mode === "local" ? "Local changes · HEAD ↔ working tree" : `${r.head} → ${r.base}`;
    if (this.diff && (settings().dark !== false) !== this.diffDark) this.loadDiff(cx);
    const size = this.layout();
    const files = this.files ?? [], add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
    return v_flex().id("review-root").size_full().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => {
        const zoom = settings().zoom ?? 1;
        this.height = size.height / zoom; this.width = size.width / zoom;
        this.sizeOnce(cx);
        cx.notify();
      })
      .child(h_flex().h(30).flex_none().px(10).gap(10).items_center().border_b(1).border_color(t.border).text_size(12)
        .child(div().font_semibold().child(title))
        .child(div().text_color(t.dim).child(`${files.length} files`))
        .when(add > 0, (el) => el.child(div().text_color(t.ansi2).child(`+${add}`)))
        .when(del > 0, (el) => el.child(div().text_color(t.ansi1).child(`−${del}`)))
        .when(Boolean(this.diff?.plain), (el) => el.child(div().text_color(t.blocked)
          .child("No syntax colours: run scripts/fetch-bat.sh in the herdr-review repo")))
        .child(div().flex_1())
        .child(div().text_color(t.dim).truncate().child(`${r.repo}${r.machine ? ` · ${r.machine}` : ""} · chat: ${term ? term.terminal : "none"}`)))
      .child(h_flex().id("review-body").flex_1().min_h(0).overflow_hidden()
        .on_window_mouse_move((e, cx) => {
          if (this.selecting) {
            if (e.pressed_button !== "left") { this.selecting = false; cx.notify(); return; }
            const row = this.rowAt(e.local_position.y / (settings().zoom ?? 1));
            if (row !== this.sel.to) { this.sel.to = row; cx.notify(); }
            return;
          }
          if (!this.drag) return;
          // Released outside the window: no up event came, so stop on the next move.
          if (e.pressed_button !== "left") { this.drag = null; cx.notify(); return; }
          this.dragTo(e.local_position.x / (settings().zoom ?? 1), size);
          cx.notify();
        })
        .on_window_mouse_up("left", (_e, cx) => {
          if (this.drag || this.selecting) { this.drag = null; this.selecting = false; cx.notify(); }
        })
        .child(this.fileList(t, size.list))
        .child(this.divider("divider-list", "list", t, () => { this.listWidth = null; }))
        .child(this.diffView(t, size)));
  }
}
