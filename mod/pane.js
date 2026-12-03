// The review pane: file list and side-by-side diff, above the chat terminal.
import { div } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { run, theme, settings, panes, watchFolder, window } from "herdr";
import { changedFiles, treeRows, MAX_FILES } from "./changes.js";
import { loadDiff } from "./diff.js";
import { reference, pasteInto } from "./send.js";
import { reviewPath, reviewFile, readReview, parseReview, prepareReview, addNote, editNote, deleteNote, listReviews, nextVersion } from "./notes.js";

// Share of the tab the chat terminal gets when a review opens.
const CHAT_SHARE = 0.28;
// Share of the pane width the file list gets when a review opens.
const LIST_SHARE = 0.12;
// Width of a divider's grab area (px); a 1px line is drawn in its middle.
const HANDLE = 6;
// A divider dropped this close to an edge collapses that part to 0 (px).
const SNAP = 12;
// Height of the toolbar above the diff and of the file filter (px).
const TOOLBAR = 30;
// Remote repos can't be watched: poll them this often (ms).
const REMOTE_POLL = 10000;

// Diff rows are 1.8 lines tall; a code character is about 0.62 em wide.
const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.62;

// Marker colours by note status, least advanced first.
const STATUS = { note: "accent", drafted: "ansi3", posted: "ansi2" };
const ORDER = Object.keys(STATUS);
const rank = (status) => { const i = ORDER.indexOf(status); return i < 0 ? -1 : i; };

const KIND = { A: ["A", "ansi2"], M: ["M", "ansi3"], D: ["D", "ansi1"], T: ["T", "ansi3"], U: ["U", "ansi2"] };

export default class ReviewPane {
  constructor(p, cx) {
    // review.file can change in the pane (New version); the change outlives reloads.
    this.review = { ...p.review };
    try {
      this.review.file = localStorage.getItem("file") ?? this.review.file;
      // The dialog's request goes into the header once; later the agent may fix it.
      if (localStorage.getItem("request") === "set") delete this.review.request;
    } catch {}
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
    this.notes = []; // parsed sections of the review file
    this.fields = {}; // the review file header's `- key: value` lines
    this.reviewText = null; // the review file as last read; null: none yet
    this.editor = null; // { note?: the edited note, side, from, to, code, state, error, saving }
    this.fileNotes = false; // the open file's file-level notes are shown
    this.nav = null; // { row, y }: the last jump, so repeated jumps go on from it
    this.filter = "";
    this.filterInput = InputState.new({ placeholder: "Filter files" });
    this.filterInput.on("change", (_e, cx) => { this.filter = this.filterInput.value(); cx.notify(); });
    this.lineInput = InputState.new({ placeholder: "Line" });
    this.lineInput.on("submit", (_e, cx) => this.goToLine(this.lineInput.value(), cx));
    this.closed = false;
    this.prepare(cx);
    this.refresh(cx);
    this.follow(cx);
  }

  close() {
    this.closed = true;
    this.watch?.cancel();
    this.editor?.state.release();
    this.filterInput.release();
    this.lineInput.release();
  }

  refresh(cx) {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      do {
        this.again = false;
        try {
          await this.loadNotes();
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

  // Writes the agent instructions and the review file's header.
  prepare(cx) {
    cx.spawn(async (cx) => {
      try {
        await prepareReview(this.review);
        try { localStorage.setItem("request", "set"); } catch {}
        delete this.review.request;
        await this.loadNotes();
      }
      catch (e) { this.notesError = String(e.message ?? e); }
      if (!this.closed) cx.notify();
    });
  }

  // The review file changes with the mod's writes and the agent's edits.
  async loadNotes() {
    try {
      const text = await readReview(this.review);
      if (text !== this.reviewText) { this.reviewText = text; ({ notes: this.notes, fields: this.fields } = parseReview(text)); }
      this.notesError = "";
    } catch (e) { this.notesError = String(e.message ?? e); }
  }

  select(path, cx) {
    if (this.selected !== path) {
      this.closeEditor();
      this.selected = path; this.diff = null; this.x = [0, 0]; this.sel = null; this.nav = null; this.fileNotes = false;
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
        const plain = (lines) => lines.map((spans) => spans.map((s) => s.text).join(""));
        this.diff = { path: file.path, ...d, text: [plain(d.old), plain(d.new)] };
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

  // Rows are drawn at whole device pixels: at zoom 1.2 a 26 px row is 31 device
  // px, i.e. 25.83 px. The list's own height tells the real row height.
  rowPx() {
    const n = this.diff?.rows?.length ?? 0, content = this.scroll.content_size().height;
    return n && content > 0 ? content / n : rowHeight(settings().font_size ?? 13);
  }

  // The diff row under a y position (px from the top of the diff area).
  rowAt(y) {
    const n = this.diff?.rows?.length ?? 0;
    return Math.min(n - 1, Math.max(0, Math.floor((y + this.scroll.offset().y) / this.rowPx())));
  }

  // Where jumps go on from: the last jump while the view hasn't moved since,
  // else the row in the middle of the view.
  navFrom() {
    const y = this.scroll.offset().y;
    if (this.nav && Math.abs(this.nav.y - y) < 1) return this.nav.row;
    return this.rowAt(this.scroll.viewport_size().height / 2);
  }

  jumpTo(row, cx) {
    this.scroll.scroll_to_item(row, "center");
    cx.timer.after(50, (cx) => { this.nav = { row, y: this.scroll.offset().y }; });
    this.nav = { row, y: NaN };
    cx.notify();
  }

  // First rows of the open file's change blocks.
  blocks() {
    const rows = this.diff.rows;
    return rows.flatMap((r, i) => r.kind !== "same" && (i === 0 || rows[i - 1].kind === "same") ? [i] : []);
  }

  // Rows where the open file's line notes start, with the note's line range as a selection.
  noteRows() {
    const rowOf = this.diff.rowOf ??= [new Map(), new Map()];
    if (!rowOf[0].size && !rowOf[1].size) this.diff.rows.forEach((r, i) => { if (r.o) rowOf[0].set(r.o, i); if (r.n) rowOf[1].set(r.n, i); });
    const out = [];
    for (const side of [0, 1]) for (const p of this.placed()[side]) {
      const from = rowOf[side].get(p.from), to = rowOf[side].get(p.to) ?? from;
      if (from !== undefined) out.push({ row: from, sel: { side, from, to } });
    }
    return out.sort((a, b) => a.row - b.row);
  }

  // dir: 1 next, -1 previous. kind: "change" | "note".
  step(kind, dir, cx) {
    const from = this.navFrom();
    const targets = kind === "change" ? this.blocks().map((row) => ({ row })) : this.noteRows();
    const t = dir > 0 ? targets.find((x) => x.row > from) : targets.findLast((x) => x.row < from);
    if (!t) return;
    if (t.sel) { this.sel = t.sel; this.fileNotes = false; }
    this.jumpTo(t.row, cx);
  }

  // "120": line 120 on the new side; "o120": on the old side.
  goToLine(text, cx) {
    const m = text.trim().match(/^(o)?\s*(\d+)$/i), d = this.diff;
    if (!m || !d?.rows?.length) return;
    const side = m[1] ? 0 : 1, line = +m[2], key = side ? "n" : "o";
    let row = d.rows.findIndex((r) => r[key] === line);
    if (row < 0) { // past the end: the side's last line
      row = d.rows.findLastIndex((r) => r[key] !== null && r[key] <= line);
      if (row < 0) return;
    }
    this.sel = { side, from: row, to: row };
    this.fileNotes = false;
    this.jumpTo(row, cx);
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

  // The selected lines' text on their side.
  selectedCode(lines) {
    return lines.map((n) => this.diff.text[this.sel.side][n - 1]).join("\n");
  }

  sendSelection(cx) {
    const term = this.terminal(), lines = this.selectedLines();
    if (!term || !lines.length) return;
    const ref = reference(this.chatPath(this.diff.path, term), this.sel.side, lines[0], lines.at(-1), this.selectedCode(lines));
    this.sel = null;
    cx.spawn(async (cx) => { await pasteInto(term.terminal, ref, cx); });
  }

  // A repo path as the chat terminal sees it: the review may be of a worktree
  // while the chat runs in the main one (e.g. .claude/worktrees/<name>/).
  chatPath(path, term) {
    const repo = this.review.repo, cwd = term?.cwd;
    if (!cwd || cwd === repo || cwd.startsWith(`${repo}/`)) return path;
    return repo.startsWith(`${cwd}/`) ? `${repo.slice(cwd.length + 1)}/${path}` : `${repo}/${path}`;
  }

  sendFile(cx) {
    const term = this.terminal();
    if (term && this.diff) cx.spawn(async (cx) => { await pasteInto(term.terminal, `${this.chatPath(this.diff.path, term)} `, cx); });
  }

  // Starts the next version of the review file (e.g. after the agent
  // implemented a step); its header records the current base and head.
  newVersion(cx) {
    if (this.switching) return;
    this.switching = true;
    cx.spawn(async (cx) => {
      try {
        const file = nextVersion(reviewFile(this.review), await listReviews(this.review.repo, this.review.machine));
        this.review = { ...this.review, file, request: this.fields.request };
        try { localStorage.setItem("file", file); } catch {}
        this.closeEditor();
        this.sel = null; this.notes = []; this.fields = {}; this.reviewText = null; this.placedFor = null;
        await prepareReview(this.review);
        delete this.review.request;
        await this.loadNotes();
        this.notesError = "";
      } catch (e) { this.notesError = String(e.message ?? e); }
      this.switching = false;
      if (!this.closed) cx.notify();
    });
  }

  sendReviewFile(cx) {
    const term = this.terminal();
    if (term) cx.spawn(async (cx) => { await pasteInto(term.terminal, `${reviewPath(this.review)} `, cx); });
  }

  // Where the open file's notes show, per side: [{ note, from, to }]. Line
  // numbers drift while you edit (local mode): then a note follows its code.
  placed() {
    const d = this.diff;
    if (this.placedFor?.diff === d && this.placedFor.notes === this.notes) return this.placedFor.sides;
    const sides = [[], []];
    for (const note of this.notes) {
      if (note.path !== d.path || note.from === null) continue;
      const lines = d.text[note.side], code = note.code;
      const at = (s) => code.every((c, k) => lines[s - 1 + k] === c);
      let from = note.from;
      if (code.length && !at(from)) {
        let best = null;
        for (let s = 1; s + code.length - 1 <= lines.length; s++) {
          if (at(s) && (best === null || Math.abs(s - note.from) < Math.abs(best - note.from))) best = s;
        }
        from = best ?? from;
      }
      sides[note.side].push({ note, from, to: from + (note.to - note.from) });
    }
    this.placedFor = { diff: d, notes: this.notes, sides };
    return sides;
  }

  // Notes touching the selected lines.
  selectedNotes() {
    const lines = this.selectedLines();
    if (!lines.length) return [];
    const lo = lines[0], hi = lines.at(-1);
    return this.placed()[this.sel.side].filter((p) => p.from <= hi && p.to >= lo);
  }

  openEditor(target, cx) {
    this.closeEditor();
    const state = TextareaState.new({ value: target.note?.note ?? "", placeholder: "Note for the agent…" });
    state.set_auto_grow(3, 10);
    state.on("submit", (_e, cx) => this.saveNote(cx));
    this.editor = { ...target, state, error: "", saving: false };
    state.focus();
    cx.timer.after(100, () => state.focus());
  }

  closeEditor() {
    this.editor?.state.release();
    this.editor = null;
  }

  saveNote(cx) {
    const ed = this.editor;
    if (!ed || ed.saving) return;
    const text = ed.state.value().trim();
    if (!text) { ed.error = "Write a note first."; cx.notify(); return; }
    ed.saving = true;
    cx.spawn(async (cx) => {
      try {
        if (ed.note) await editNote(this.review, ed.note, text);
        else await addNote(this.review, { path: ed.path, side: ed.side, from: ed.from, to: ed.to, code: ed.code, note: text });
        await this.loadNotes();
        if (this.editor === ed) { this.closeEditor(); if (ed.from !== null && !ed.note) this.sel = null; }
      } catch (e) { ed.error = String(e.message ?? e); ed.saving = false; }
      if (!this.closed) cx.notify();
    });
  }

  removeNote(note, cx) {
    cx.spawn(async (cx) => {
      try { await deleteNote(this.review, note); await this.loadNotes(); this.notesError = ""; }
      catch (e) { this.notesError = String(e.message ?? e); }
      if (!this.closed) cx.notify();
    });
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
      .when(Boolean(row.notes), (el) => el.children(Object.entries(row.notes ?? {})
        .sort(([a], [b]) => rank(a) - rank(b))
        .map(([status, n]) => div().flex_none().text_size(10).text_color(t[STATUS[status] ?? "dim"]).child(`● ${n}`))))
      .when(f.binary, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child("bin")))
      .when(!f.binary && f.add > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi2).child(`+${f.add}`)))
      .when(!f.binary && f.del > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi1).child(`−${f.del}`)));
  }

  fileList(t, width) {
    const counts = new Map(); // path → { status: count }
    for (const n of this.notes) {
      const c = counts.get(n.path) ?? {};
      c[n.status] = (c[n.status] ?? 0) + 1;
      counts.set(n.path, c);
    }
    // Every word must appear in the path; while filtering, folders stay open.
    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const files = (this.files ?? []).filter((f) => words.every((w) => f.path.toLowerCase().includes(w)));
    const rows = (this.files ? treeRows(files, words.length ? new Set() : this.collapsed) : [])
      .map((row) => row.type === "file" ? { ...row, notes: counts.get(row.file.path) ?? null } : row);
    const listed = new Set((this.files ?? []).map((f) => f.path));
    const outside = [...counts].filter(([path]) => !listed.has(path) && words.every((w) => path.toLowerCase().includes(w)));
    const note = this.files === null ? "Loading…" : this.error || (!this.files.length ? "No changes." : !files.length ? "No matches." : "");
    const dots = (c) => Object.entries(c).sort(([a], [b]) => rank(a) - rank(b))
      .map(([status, n]) => div().flex_none().text_size(10).text_color(t[STATUS[status] ?? "dim"]).child(`● ${n}`));
    return v_flex().w(width).flex_none().h_full().min_w(0).overflow_hidden().bg(t.surface)
      .child(h_flex().h(TOOLBAR).flex_none().px(6).items_center().border_b(1).border_color(t.border)
        .child(Input.new(this.filterInput).w_full().h(22).px(6).rounded(5).border(1).border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)))
      .child(div().relative().flex_1().min_h(0)
        .child(v_flex().id("review-files").size_full().py(4).overflow_y_scroll().text_size(12)
          .children(rows.map((row) => this.fileRow(row, t)))
          .when(Boolean(note), (el) => el.child(div().p(10).text_color(this.error ? t.blocked : t.dim).child(note)))
          .when(this.limited, (el) => el.child(div().p(10).text_size(11).text_color(t.dim).child(`Showing the first ${MAX_FILES} files.`)))
          .when(outside.length > 0, (el) => el
            .child(div().px(8).pt(12).pb(4).text_size(11).text_color(t.dim).child("Notes outside this diff"))
            .children(outside.map(([path, c]) => h_flex().h(22).flex_none().pl(22).pr(8).gap(6).items_center()
              .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(path))
              .children(dots(c))))))
        .child(Scrollbar.vertical("review-files").absolute().inset_0()));
  }

  // One side of a row: line number, then the code shifted by that side's scroll.
  // mark: { color, count } of the notes on this line, or null.
  cell(spans, number, which, tint, mark, gutter, width, t) {
    const num = h_flex().w(gutter).flex_none().h_full()
      .child(div().w(3).h_full().flex_none().when(Boolean(mark), (el) => el.bg(mark.color)))
      .child(div().w(10).flex_none().text_size(9).text_color(mark?.color ?? t.dim).child(mark?.count > 1 ? String(mark.count) : ""))
      .child(div().flex_1().pr(8).text_right().text_color(mark?.color ?? t.dim).child(number ? String(number) : ""));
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

  // Notes on the selection (or the file's own notes) and what to do with them.
  notePanel(t, size) {
    const ed = this.editor, forFile = ed ? ed.from === null || ed.note?.from === null : this.fileNotes;
    const lines = this.sel && !forFile ? this.selectedLines() : [];
    // File notes sit over the wider side.
    const side = forFile ? (size.new >= size.old ? 1 : 0) : ed?.side ?? this.sel.side;
    const label = !lines.length ? "No lines on this side"
      : `${this.diff.path}:${lines[0]}${lines.length > 1 ? `-${lines.at(-1)}` : ""}${side === 0 ? " (old)" : ""}`;
    const button = (id, text, action, enabled = true) => div().id(id).px(8).py(2).rounded(5).text_size(12)
      .when(enabled, (el) => el.cursor_pointer().bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.85)))
      .when(!enabled, (el) => el.bg(t.raised).text_color(t.dim))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); cx.notify(); })
      .child(text);
    const quiet = (id, text, action) => div().id(id).px(6).py(2).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); action(cx); cx.notify(); })
      .child(text);
    const sideWidth = side ? size.new : size.old;
    const card = () => v_flex().gap(6).px(10).py(8).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md();
    const bar = ed ? null : forFile ? h_flex().gap(8).items_center().px(10).py(6).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(div().text_color(t.foreground).max_w(Math.max(120, sideWidth - 230)).truncate().child(`${this.diff.path} · whole file`))
      .child(button("file-note", "Add file note", (cx) => this.openEditor({ path: this.diff.path, side: null, from: null, to: null, code: "" }, cx)))
      .child(quiet("file-clear", "✕", () => { this.fileNotes = false; }))
      : h_flex().gap(8).items_center().px(10).py(6).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(div().text_color(t.foreground).max_w(Math.max(120, sideWidth - 330)).truncate().child(label))
      .child(button("sel-send", "Send to chat", (cx) => this.sendSelection(cx), lines.length > 0 && Boolean(this.terminal())))
      .child(button("sel-note", "Add note", (cx) => this.openEditor({ path: this.diff.path, side, from: lines[0], to: lines.at(-1), code: this.selectedCode(lines) }, cx), lines.length > 0))
      .child(quiet("sel-clear", "✕", () => { this.sel = null; }));
    const noteCard = ({ note }, k) => card().id(`note-${k}`)
      .child(h_flex().gap(8).items_center()
        .child(div().text_size(10).font_semibold().text_color(t[STATUS[note.status] ?? "dim"]).child(note.status))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim)
          .child(note.from === null ? `${note.path} · whole file` : `${note.path}:${note.from}${note.to > note.from ? `-${note.to}` : ""}${note.side === 0 ? " (old)" : ""}`))
        .child(quiet(`note-edit-${k}`, "Edit", (cx) => this.openEditor({ note, side: note.side }, cx)))
        .child(quiet(`note-del-${k}`, "Delete", (cx) => this.removeNote(note, cx))))
      .child(div().text_color(t.foreground).child(note.note || "—"))
      .when(Boolean(note.remote), (el) => el.child(div().text_size(11).text_color(t.dim).truncate().child(`remote: ${note.remote}`)))
      .when(Boolean(note.comment), (el) => el.child(div().pt(4).border_t(1).border_color(t.border).text_color(t.muted).child(note.comment)));
    const editor = ed && card()
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.closeEditor(); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control)) { this.saveNote(cx); cx.stop_propagation(); }
      })
      .child(div().text_color(t.dim).truncate()
        .child(forFile ? `${ed.note ? "Edit" : "New"} file note · ${this.diff.path}`
          : ed.note ? `Edit note · ${ed.note.path}:${ed.note.from}${ed.note.to > ed.note.from ? `-${ed.note.to}` : ""}` : `New note · ${label}`))
      .child(Textarea.new(ed.state).w_full().px(8).py(6).rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground))
      .when(Boolean(ed.error), (el) => el.child(div().text_color(t.blocked).child(ed.error)))
      .child(h_flex().gap(8).items_center().justify_end()
        .child(div().text_color(t.dim).text_size(11).child("⌘↩ save · Esc cancel"))
        .child(quiet("note-cancel", "Cancel", () => this.closeEditor()))
        .child(button("note-save", ed.saving ? "Saving…" : "Save", (cx) => this.saveNote(cx), !ed.saving)));
    const notes = ed ? [] : forFile ? this.notes.filter((n) => n.path === this.diff.path && n.from === null).map((note) => ({ note })) : this.selectedNotes();
    return v_flex().id("sel-panel").absolute().bottom(12).left((side ? size.old + HANDLE : 0) + 12)
      .w(Math.max(200, Math.min(560, sideWidth - 24))).gap(6).items_start()
      .font_family(settings().ui_font ?? "Geist").text_size(12)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .children(notes.map((p, k) => noteCard(p, k).w_full()))
      .when(Boolean(editor), (el) => el.child(editor.w_full()))
      .when(Boolean(bar), (el) => el.child(bar));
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
    const digits = String(Math.max(d.old.length, d.new.length)).length, gutter = Math.ceil(digits * cw) + 26;
    const sides = [size.old, size.new], columns = sides.map((w) => Math.max(0, w - gutter));
    const maxX = d.longest.map((chars, i) => Math.max(0, Math.ceil(chars * cw) + 16 - columns[i]));
    this.x = this.x.map((x, i) => Math.min(x, maxX[i])); // a wider side needs less scrolling
    const red = t.ansi1 + "26", green = t.ansi2 + "26", id = `diff:${d.path}`;
    const sel = this.sel, lo = sel ? Math.min(sel.from, sel.to) : -1, hi = sel ? Math.max(sel.from, sel.to) : -1;
    const picked = (i, side) => sel?.side === side && i >= lo && i <= hi;
    // The least advanced status shows: that's where work is left.
    const placed = this.placed(), mark = (side, n) => {
      if (!n) return null;
      const here = placed[side].filter((p) => n >= p.from && n <= p.to);
      if (!here.length) return null;
      const least = here.reduce((a, b) => rank(b.note.status) < rank(a.note.status) ? b : a);
      return { color: t[STATUS[least.note.status] ?? "dim"], count: here.length };
    };
    const row = (r, i) => h_flex().w_full().h_full()
      .child(this.cell(d.old[r.o - 1] ?? [], r.o, 0, picked(i, 0) && r.o ? t.selection : r.kind === "del" || r.kind === "change" ? red : null, mark(0, r.o), gutter, size.old, t))
      .child(div().w(HANDLE).h_full().flex_none())
      .child(this.cell(d.new[r.n - 1] ?? [], r.n, 1, picked(i, 1) && r.n ? t.selection : r.kind === "add" || r.kind === "change" ? green : null, mark(1, r.n), gutter, size.new, t));
    const hbar = (which) => {
      const column = columns[which];
      if (!maxX[which] || !column) return null;
      const view = column * column / (column + maxX[which]);
      return div().absolute().bottom(2).left((which ? size.old + HANDLE : 0) + gutter).h(4).w(view)
        .ml((column - view) * this.x[which] / maxX[which]).rounded(2).bg(t.muted + "80");
    };
    const list = div().id("review-diff").absolute().top(TOOLBAR).bottom(0).left(0).w(width).bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(font)
      // Press selects a line on the side under the pointer; drag extends it,
      // shift-press extends the current selection.
      .on_mouse_down("left", (e, cx) => {
        if (this.editor) return; // the note being written keeps its lines
        this.fileNotes = false;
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
      .children([hbar(0), hbar(1)].filter(Boolean))
      .when((Boolean(sel) && !this.selecting) || Boolean(this.editor) || this.fileNotes, (el) => el.child(this.notePanel(t, size)))
      // The old|new divider lies over the rows, so it works wherever you grab it.
      .child(div().absolute().top(0).bottom(0).left(size.old)
        .child(this.divider("divider-sides", "sides", t, () => { this.split = 0.5; })));
    return div().relative().w(width).flex_none().h_full().bg(t.background)
      .child(this.toolbar(t, d))
      .child(list);
  }

  // Above the diff: the file, its notes, and jumps within it.
  toolbar(t, d) {
    const fileNotes = this.notes.filter((n) => n.path === d.path && n.from === null);
    const least = fileNotes.reduce((a, n) => a === null || rank(n.status) < rank(a) ? n.status : a, null);
    const tool = (id, text, action, enabled = true, on = false) => div().id(id).flex_none().px(6).py(1).rounded(5)
      .text_color(enabled ? t.muted : t.dim)
      .when(on, (el) => el.bg(t.selected))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { action(cx); cx.notify(); }))
      .child(text);
    const blocks = this.blocks().length, notes = this.noteRows().length;
    return h_flex().absolute().top(0).left(0).right(0).h(TOOLBAR).px(10).gap(4).items_center()
      .border_b(1).border_color(t.border).font_family(settings().ui_font ?? "Geist").text_size(12)
      .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(d.path))
      .child(tool("t-file-notes", fileNotes.length ? `File notes ${fileNotes.length}` : "File note", () => {
        this.closeEditor(); this.fileNotes = !this.fileNotes; if (this.fileNotes) this.sel = null;
      }, true, this.fileNotes).when(Boolean(least), (el) => el.text_color(t[STATUS[least] ?? "dim"])))
      .child(tool("t-send-file", "→ chat", (cx) => this.sendFile(cx), Boolean(this.terminal())))
      .child(div().w(1).h(14).mx(4).bg(t.border))
      .child(div().text_color(t.dim).child(`Changes ${blocks}`))
      .child(tool("t-change-prev", "↑", (cx) => this.step("change", -1, cx), blocks > 0))
      .child(tool("t-change-next", "↓", (cx) => this.step("change", 1, cx), blocks > 0))
      .child(div().w(1).h(14).mx(4).bg(t.border))
      .child(div().text_color(t.dim).child(`Notes ${notes}`))
      .child(tool("t-note-prev", "↑", (cx) => this.step("note", -1, cx), notes > 0))
      .child(tool("t-note-next", "↓", (cx) => this.step("note", 1, cx), notes > 0))
      .child(div().w(1).h(14).mx(4).bg(t.border))
      .child(Input.new(this.lineInput).w(64).h(22).px(6).rounded(5).border(1).border_color(t.input).bg(t.surface).text_size(12).text_color(t.foreground));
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
        .when(Boolean(this.fields.request), (el) => el.child(div().text_color(t.muted).truncate().child(this.fields.request)))
        .when(this.notes.length > 0, (el) => el.child(div().text_color(t.accent).child(`${this.notes.length} note${this.notes.length === 1 ? "" : "s"}`)))
        .when(Boolean(this.notesError), (el) => el.child(div().text_color(t.blocked).truncate().child(this.notesError)))
        .when(Boolean(this.diff?.plain), (el) => el.child(div().text_color(t.blocked)
          .child("No syntax colours: run scripts/fetch-bat.sh in the herdr-review repo")))
        .child(div().flex_1())
        .when(this.reviewText !== null && Boolean(term), (el) => el.child(div().id("review-file").flex_none().px(8).py(2).rounded(5).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.sendReviewFile(cx))
          .child(`Review file: ${reviewFile(this.review)} → chat`)))
        .child(div().id("new-version").flex_none().px(8).py(2).rounded(5).cursor_pointer()
          .text_color(t.muted).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.newVersion(cx))
          .child(this.switching ? "Starting…" : "New version"))
        .child(div().text_color(t.dim).truncate().child(`${r.repo}${r.machine ? ` · ${r.machine}` : ""} · chat: ${term ? term.terminal : "none"}`)))
      .child(h_flex().id("review-body").flex_1().min_h(0).overflow_hidden()
        .on_window_mouse_move((e, cx) => {
          if (this.selecting) {
            if (e.pressed_button !== "left") { this.selecting = false; cx.notify(); return; }
            const row = this.rowAt(e.local_position.y / (settings().zoom ?? 1) - TOOLBAR);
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
