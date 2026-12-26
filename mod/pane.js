// The review pane: file list and side-by-side diff, above the chat terminal.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle, TextareaState, Textarea, InputState, Input } from "gpui-base";
import { run, theme, settings, panes, watchFolder, window, nextCommand, shared, setShared } from "herdr";
import { changedFiles, treeRows, MAX_FILES } from "./changes.js";
import { loadDiff } from "./diff.js";
import { reference, pasteInto } from "./send.js";
import { reviewPath, reviewFile, readReview, parseReview, prepareReview, addNote, editNote, deleteNote, setField, setReplyAgreement, addReply, editReply, listReviews, nextVersion, projectName, usableRef, REVIEW_NOTE, CATEGORIES } from "./notes.js";
import StartDialog from "./start.js";
import { compared, kinds } from "./info.js";
import { typeKey } from "./keys.js";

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

// What a project's compared refs were checked for (checkRefs).
const refKey = (p) => `${p.base}...${p.head}`;

// Diff rows are 1.8 lines tall; a code character is about 0.62 em wide.
const rowHeight = (size) => Math.ceil(size * 1.8), charWidth = (size) => size * 0.62;

// Notes are the reviewer's (accent) or the agent's (purple); faded once closed.
const isAgent = (n) => n.by === "agent";
// Notes on the change as a whole (the MR/PR), under the heading `## (review)`.
const isReview = (n) => n.path === REVIEW_NOTE;
const authorColor = (by, t) => by === "agent" ? t.ansi5 : t.accent;
const colorOf = (n, t) => n.status === "closed" ? authorColor(n.by, t) + "60" : authorColor(n.by, t);
const authorOf = (by) => by === "agent" ? "Agent" : "You";
// Categories come first on a note, each in its own colour; a plain comment stays neutral.
const CATEGORY_COLOR = { comment: "muted", explanation: "ansi6", hint: "ansi4", question: "ansi3", finding: "ansi1" };
const categoryColor = (c, t) => t[CATEGORY_COLOR[c] ?? "muted"];
const categoryTag = (c, t, faded = false) => div().flex_none().px(6).rounded(4).text_size(10).font_semibold()
  .bg(categoryColor(c, t) + "26").text_color(faded ? t.dim : categoryColor(c, t)).child(c);
// The note's Comment: none yet, drafted or posted (independent of open/closed).
const commentOf = (n) => n.posted || n.remote ? "posted" : n.comment ? "drafted" : "no-comment";
const COMMENT = { drafted: ["comment drafted", "ansi3"], posted: ["comment posted", "ansi2"] };
// File list dots: open notes by author, then closed ones.
const DOTS = ["reviewer", "agent", "closed"];
const dotOf = (n) => n.status === "closed" ? "closed" : n.by;
const dotColor = (key, t) => key === "closed" ? t.dim : authorColor(key, t);
const textOf = (n) => n.note ?? "";
// Size of a note's text, its replies and its Comment on a card, and of the note editor (px).
const TEXT = 14;
// The same note across re-reads of the file (its section's text changes with each reply).
const noteKey = (n) => [n.project, n.by, n.path, n.from, n.to, n.side, n.code.join("\n"), textOf(n)].join("\0");
// The filter: groups of values; a note shows unless one of its values is hidden.
const FILTERS = [
  ["Author", [["reviewer", "You", (t) => t.accent], ["agent", "Agent", (t) => t.ansi5]]],
  ["Status", [["open", "open", null], ["closed", "closed", null]]],
  ["Agreement", [["agreed", "agreed", (t) => t.ansi2], ["disagreed", "disagreed", (t) => t.ansi1], ["undecided", "not yet", null]]],
  ["Category", CATEGORIES.map((c) => [c, c, (t) => categoryColor(c, t)])],
  ["Comment", [["no-comment", "none", null], ["drafted", "drafted", (t) => t.ansi3], ["posted", "posted", (t) => t.ansi2]]],
];
const FILTER_KEYS = FILTERS.flatMap(([, list]) => list.map(([key]) => key));
const filterKeys = (n) => [n.by, n.status, n.agreement ?? "undecided", n.category, commentOf(n)].filter(Boolean);
// How the other party's agreement shows, and what it is written as in the file.
const AGREEMENT = { agreed: ["✓ agreed", "ansi2", "yes"], disagreed: ["✗ disagreed", "ansi1", "no"] };
// New panes hide these unless the reviewer saved another default; a saved
// list from an older version (other keys) doesn't count.
const DEFAULT_HIDDEN = ["closed"];
const known = (v) => Array.isArray(v) && v.every((k) => FILTER_KEYS.includes(k));
const defaultHidden = () => { const v = shared("review.hidden"); return known(v) ? v : DEFAULT_HIDDEN; };
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
// Of several notes on the same place, the one whose colour shows: an open one, the reviewer's first.
const leading = (notes) => notes.find((n) => n.status === "open" && !isAgent(n)) ?? notes.find((n) => n.status === "open") ?? notes[0];

const KIND = { A: ["A", "ansi2"], M: ["M", "ansi3"], D: ["D", "ansi1"], T: ["T", "ansi3"], U: ["U", "ansi2"] };

export default class ReviewPane {
  constructor(p, cx) {
    // Herdr shares localStorage between copies of the mod, so each review
    // keeps its values under its own prefix: the time it was opened.
    this.opened = p.opened ?? 0;
    // Reviews opened before projects existed name a single repo.
    const r = p.review;
    this.dir = r.dir ?? r.repo; // where .review/ is
    this.machine = r.machine ?? null;
    this.file = r.file;
    // The repos the review was started with; the review file's header lists them
    // all once it's written (another may have been added there).
    this.started = r.projects ?? [{ name: projectName(r.repo, []), repo: r.repo, mode: r.mode, base: r.base, head: r.head, request: r.request }];
    this.projects = this.started;
    this.current = this.started[0].name; // the project shown
    try {
      // The file can change in the pane (New version); the change outlives reloads.
      this.file = localStorage.getItem(this.key("file")) ?? this.file;
      this.current = localStorage.getItem(this.key("project")) ?? this.current;
      // The dialog's requests go into the header once; later the agent may fix them.
      if (localStorage.getItem(this.key("request")) === "set") this.started = this.started.map(({ request, ...rest }) => rest);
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
    this.notes = []; // parsed sections of the review file, of every project
    this.fields = {}; // the review file header's `- key: value` lines
    this.reviewText = null; // the review file as last read; null: none yet
    this.editor = null; // { note?: the edited note, reply?: the replied one, side, from, to, code, category, state, error, saving }
    this.fileNotes = false; // the open file's file-level notes are shown
    this.expanded = new Set(); // noteKey()s of notes list rows outside the diff, opened in place
    this.nav = null; // { row, y }: the last jump, so repeated jumps go on from it
    this.filter = "";
    this.filterInput = InputState.new({ placeholder: "Filter files" });
    this.filterInput.on("change", (_e, cx) => { this.filter = this.filterInput.value(); cx.notify(); });
    this.lineInput = InputState.new({ placeholder: "Line" });
    this.lineInput.on("submit", (_e, cx) => this.goToLine(this.lineInput.value(), cx));
    this.preview = false; // the new file instead of the diff
    this.search = ""; // text searched in the open file
    this.hit = -1; // the current search hit
    this.searchInput = InputState.new({ placeholder: "Search" });
    this.searchInput.on("change", (_e, cx) => { this.search = this.searchInput.value(); this.hit = -1; cx.notify(); });
    this.searchInput.on("submit", (_e, cx) => this.stepSearch(1, cx));
    this.notesOpen = false; // the list of all notes, under the header
    this.filterOpen = false; // the status filter, under the header
    this.projectsOpen = false; // the project switcher's list
    this.infoOpen = false; // what the review compares, under the review file's name
    this.info = null; // { [project]: compared() } while infoOpen; null: loading
    this.adder = null; // the form that adds a repo (a StartDialog)
    this.over = new Set(); // the popups under the pointer (hover)
    this.watches = {}; // what follow() watches: { key: { folder, promise } }
    // Filter values whose notes the list and the diff leave out: this pane's choice, else the default.
    this.hidden = new Set(defaultHidden());
    try { const own = JSON.parse(localStorage.getItem(this.key("hidden"))); if (known(own)) this.hidden = new Set(own); } catch {}
    this.pending = null; // a note to show once its file's diff is loaded
    this.wide = { header: false, toolbar: false }; // bars wrapped onto several lines
    this.headerHeight = 30;
    this.typing = null; // the field that has the keyboard: filter, line, search or editor
    for (const [name, state] of [["filter", this.filterInput], ["line", this.lineInput], ["search", this.searchInput]]) {
      state.on("focus", () => { this.typing = name; });
      state.on("blur", () => { if (this.typing === name) this.typing = null; });
    }
    this.handle = cx.focus_handle(); // the pane's keyboard, for key commands
    this.refs = {}; // per project: the refs compared, { key, base, head } (usableRef)
    this.paneId = null; // this pane's id, once known (pane())
    this.replaces = Boolean(p.replaces); // a review pane opened earlier in this tab gives way (giveWay)
    this.closed = false;
    // Where an `open` call or a link starts the pane (target.js); once, not on reloads.
    let fresh = true;
    try { fresh = localStorage.getItem(this.key("entry")) !== "1"; localStorage.setItem(this.key("entry"), "1"); } catch {}
    if (p.entry && fresh) this.enter(p.entry);
    this.listen(cx);
    this.prepare(cx);
    this.refresh(cx);
    this.follow(cx);
  }

  // The shown project with where the review file is: what changes.js,
  // diff.js and notes.js take.
  get review() {
    const p = this.project(), refs = this.refs[p.name];
    const own = refs?.key === refKey(p) ? { base: refs.base, head: refs.head } : {};
    return { ...p, ...own, dir: this.dir, machine: this.machine, file: this.file, projects: this.projects };
  }

  // A branch gone since the review started (merged and deleted) is compared
  // at the commit the header recorded for it.
  async checkRefs() {
    const p = this.project();
    if (p.mode !== "branches" || this.refs[p.name]?.key === refKey(p)) return;
    const use = { key: refKey(p) };
    for (const side of ["base", "head"]) use[side] = (await usableRef(p, side, this.machine)) ?? p[side];
    this.refs[p.name] = use;
  }

  // The entry an `open` call or a link asks for: project, file and lines, view, lists.
  enter(e) {
    if (e.project && this.projects.some((p) => p.name === e.project)) {
      this.current = e.project;
      try { localStorage.setItem(this.key("project"), e.project); } catch {}
    }
    if (e.path) this.pending = { path: e.path, side: e.side ?? 1, from: e.from ?? null, to: e.to ?? null, spot: true };
    if (e.view) this.preview = e.view === "file" && e.side !== 0;
    if (e.notes) this.notesOpen = true;
    // In each group `show` names values of, only those show; the other groups show all.
    if (e.show) {
      const shown = e.show.includes("all") ? FILTER_KEYS : e.show;
      const hidden = FILTERS.flatMap(([, list]) => list.some(([k]) => shown.includes(k)) ? list.filter(([k]) => !shown.includes(k)).map(([k]) => k) : []);
      this.setHidden(new Set(hidden));
    }
  }

  project() {
    return this.projects.find((p) => p.name === this.current) ?? this.projects[0];
  }

  // A note's project; notes without one belong to the first.
  ownerOf(note) {
    return note.project ?? this.projects[0]?.name;
  }

  // Key commands: keys.json binds keys to them in its "mod:review" section,
  // e.g. "d": "review.next_change". pane.go sends "focus".
  listen(cx) {
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const name = await nextCommand();
        if (this.closed) return;
        if (!(await this.typed(name, cx))) this.command(name, cx);
        cx.notify();
      }
    });
  }

  command(name, cx) {
    const d = this.diff?.path === this.selected && this.diff?.rows?.length ? this.diff : null;
    const actions = {
      focus: () => this.handle.focus(),
      next_change: () => d && this.step("change", 1, cx),
      prev_change: () => d && this.step("change", -1, cx),
      next_note: () => d && this.step("note", 1, cx),
      prev_note: () => d && this.step("note", -1, cx),
      next_file: () => this.stepFile(1, cx),
      prev_file: () => this.stepFile(-1, cx),
      add_note: () => this.sel && this.noteSelection(cx),
      add_file_note: () => d && this.noteFile(cx),
      send: () => this.sel ? this.sendSelection(cx) : this.sendFile(cx),
      review_file: () => this.sendReviewFile(cx),
      toggle_view: () => d && this.togglePreview(cx),
      search: () => this.searchInput.focus(),
      filter: () => this.filterInput.focus(),
      line: () => this.lineInput.focus(),
      notes: () => { this.notesOpen = !this.notesOpen; },
      close: () => this.dismiss(),
    };
    actions[name]?.();
  }

  // A bound letter while a field or the note editor has the keyboard: typed into it (keys.js).
  async typed(name, cx) {
    if (this.adder?.focusedInput()) return this.adder.typed(name, cx);
    const field = { filter: this.filterInput, line: this.lineInput, search: this.searchInput, editor: this.editor?.state }[this.typing];
    if (!field || !(await typeKey(name, field))) return false;
    // In case replace() reports no "change" of its own.
    this.filter = this.filterInput.value();
    if (this.searchInput.value() !== this.search) { this.search = this.searchInput.value(); this.hit = -1; }
    return true;
  }

  // Esc: closes the innermost open thing, one per press.
  dismiss() {
    if (this.adder) this.closeAdder();
    else if (this.projectsOpen) this.projectsOpen = false;
    else if (this.editor) this.closeEditor();
    else if (this.notesOpen) this.notesOpen = false;
    else if (this.filterOpen) this.filterOpen = false;
    else if (this.infoOpen) this.infoOpen = false;
    else if (this.typing) this.typing = null;
    else if (this.fileNotes) this.fileNotes = false;
    else this.sel = null;
    this.handle.focus();
  }

  // The next or previous file in the list (filtered; folded folders count too).
  stepFile(dir, cx) {
    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const files = (this.files ?? []).filter((f) => words.every((w) => f.path.toLowerCase().includes(w)));
    const paths = treeRows(files, new Set()).filter((row) => row.type === "file").map((row) => row.path);
    const next = paths[paths.indexOf(this.selected) + dir];
    if (next) this.select(next, cx);
  }

  key(name) {
    return `${this.opened}:${name}`;
  }

  close() {
    this.closed = true;
    for (const w of Object.values(this.watches)) w.promise?.cancel();
    this.adder?.release();
    this.editor?.state.release();
    this.filterInput.release();
    this.lineInput.release();
    this.searchInput.release();
  }

  refresh(cx) {
    if (this.loading) { this.again = true; return; }
    this.loading = true;
    cx.spawn(async (cx) => {
      do {
        this.again = false;
        try {
          await this.loadNotes();
          await this.checkRefs();
          const files = await changedFiles(this.review);
          this.limited = files.length > MAX_FILES;
          this.files = files.slice(0, MAX_FILES);
          this.error = "";
          if (this.selected && !this.files.some((f) => f.path === this.selected)) this.selected = null;
          // A note picked in another project: its file, if it's in the diff.
          const wanted = this.pending && this.files.some((f) => f.path === this.pending.path) ? this.pending.path : null;
          if (this.pending && !wanted && !this.selected) this.pending = null;
          // Open the first file of the tree; otherwise keep the open one current.
          const first = treeRows(this.files, new Set()).find((row) => row.type === "file");
          if (wanted && wanted !== this.selected) this.select(wanted, cx);
          else if (!this.selected && first) this.select(first.path, cx);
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
        await prepareReview({ ...this.review, projects: this.started });
        try { localStorage.setItem(this.key("request"), "set"); } catch {}
        this.started = this.started.map(({ request, ...rest }) => rest);
        await this.loadNotes();
        this.follow(cx);
      }
      catch (e) { this.notesError = String(e.message ?? e); }
      if (!this.closed) cx.notify();
    });
  }

  // The review file changes with the mod's writes and the agent's edits.
  async loadNotes() {
    try {
      const text = await readReview(this.review);
      if (text !== this.reviewText) {
        this.reviewText = text;
        const parsed = parseReview(text);
        ({ notes: this.notes, fields: this.fields } = parsed);
        if (parsed.projects.length) this.projects = parsed.projects;
        if (!this.projects.some((p) => p.name === this.current)) this.current = this.projects[0].name;
      }
      this.notesError = "";
    } catch (e) { this.notesError = String(e.message ?? e); }
  }

  select(path, cx) {
    if (this.selected !== path) {
      this.closeEditor();
      this.selected = path; this.diff = null; this.x = [0, 0]; this.sel = null; this.nav = null; this.fileNotes = false; this.hit = -1;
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
        if (this.pending) cx.timer.after(50, (cx) => this.showPending(cx));
      } catch (e) {
        if (seq !== this.diffSeq || this.closed) return;
        this.diffError = String(e.message ?? e);
      }
      cx.notify();
    });
  }

  // Local repos: refresh when anything under the shown repo or in .review/
  // changes. Remote: poll. Called again when another project is shown.
  follow(cx) {
    if (this.machine) {
      if (this.polling) return;
      this.polling = true;
      cx.timer.every(REMOTE_POLL, (cx) => { if (window()?.visible !== false) this.refresh(cx); });
      return;
    }
    const repo = this.review.repo, inside = this.dir === repo || this.dir.startsWith(`${repo}/`);
    this.watchFolder("repo", repo, cx);
    this.watchFolder("review", inside ? null : `${this.dir}/.review`, cx);
  }

  // One watch per key; a new folder ends the old watch.
  watchFolder(key, folder, cx) {
    const old = this.watches[key];
    if (old?.folder === folder) return;
    old?.promise?.cancel();
    const entry = { folder, promise: null };
    this.watches[key] = entry;
    if (!folder) return;
    cx.spawn(async (cx) => {
      while (!this.closed && this.watches[key] === entry) {
        entry.promise = watchFolder(folder);
        try { await entry.promise; } catch { await cx.sleep(REMOTE_POLL); }
        if (this.closed || this.watches[key] !== entry) return;
        await cx.sleep(300); // let a burst of writes settle
        this.refresh(cx);
      }
    });
  }

  // Shows another project: its files and diff, the same review file.
  showProject(name, cx) {
    if (name === this.current) return;
    this.current = name;
    try { localStorage.setItem(this.key("project"), name); } catch {}
    this.closeEditor();
    this.files = null; this.error = ""; this.selected = null; this.diff = null; this.diffError = ""; this.diffSeq++;
    this.sel = null; this.nav = null; this.fileNotes = false; this.hit = -1; this.collapsed = new Set();
    this.follow(cx);
    this.refresh(cx);
  }

  // The form for one more repo, over the pane.
  openAdder(cx) {
    this.projectsOpen = false;
    if (this.adder) return;
    this.adder = new StartDialog(cx, {
      folder: this.dir, machine: this.machine, taken: this.projects,
      // Both get the cx of the moment: the one that opened the form is gone by then.
      done: (project, cx) => this.addProject(project, cx),
      cancel: (cx) => { this.closeAdder(); cx.notify(); },
    });
  }

  closeAdder() {
    this.adder?.release();
    this.adder = null;
    this.handle.focus();
  }

  // Writes the repo into the header and shows it.
  addProject(project, cx) {
    cx.spawn(async (cx) => {
      try {
        await prepareReview({ ...this.review, projects: [...this.projects, project] });
        await this.loadNotes();
        this.closeAdder();
        this.showProject(project.name, cx);
      } catch (e) {
        if (this.adder) { this.adder.error = String(e.message ?? e); this.adder.busy = false; }
      }
      if (!this.closed) cx.notify();
    });
  }

  // This pane. Mods don't learn their pane's id: whoever split it may have
  // recorded it, else it's the only review pane in our tab.
  pane() {
    const all = panes();
    if (!this.paneId) {
      try { this.paneId = localStorage.getItem(this.key("pane")); } catch {}
      const ours = all.filter((x) => x.mod === "review" && x.tab === this.tab);
      if (!this.paneId && ours.length === 1) this.paneId = ours[0].pane;
    }
    return all.find((x) => x.pane === this.paneId) ?? null;
  }

  // A review opened later in this tab by an `open` call takes over: this one closes.
  giveWay() {
    const latest = shared("review.latest");
    if (this.leaving || latest?.tab !== this.tab || !(latest.opened > this.opened)) return;
    const me = this.pane();
    if (!me) return;
    this.leaving = true;
    run("pane.close", { pane: me.pane });
  }

  // Where references go: the terminal we started with, else the first in our tab.
  // Whatever runs there (Claude, another agent, a shell) gets the text.
  terminal() {
    const all = panes().filter((x) => x.tab === this.tab && x.terminal);
    return all.find((x) => x.terminal === this.shell) ?? all[0] ?? null;
  }

  // Herdr splits 50:50, so the chat is as tall as this pane first was. Once
  // per review, move the boundary so the chat gets CHAT_SHARE of both. A
  // review this one replaces closes once that height is known (its space
  // comes to this pane); until then pane() isn't known and sizing waits.
  sizeOnce(cx) {
    let done = false;
    try { done = localStorage.getItem(this.key("sized")) === "1"; } catch {}
    if (this.chatHeight === undefined) {
      this.chatHeight = this.height;
      if (this.replaces) setShared("review.latest", { tab: this.tab, opened: this.opened });
    }
    if (done || this.sizing) return;
    this.sizing = true;
    cx.timer.after(250, () => {
      this.sizing = false;
      const me = this.pane();
      if (!me) return;
      if (this.height > 0) {
        const px = Math.round((1 - CHAT_SHARE) * (this.height + this.chatHeight) - this.height);
        if (px) run("pane.resize", { pane: me.pane, direction: px > 0 ? "down" : "up", px: Math.abs(px) });
      }
      try { localStorage.setItem(this.key("sized"), "1"); } catch {}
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

  // GPUI hands a press to every element under the pointer, and a popup's
  // stop_propagation only keeps it from the popup's ancestors, not from the
  // file list and the diff beneath it: their handlers ask this first.
  underPopup() {
    const open = { notes: this.notesOpen, filter: this.filterOpen, info: this.infoOpen, projects: this.projectsOpen, adder: Boolean(this.adder) };
    return [...this.over].some((name) => open[name]);
  }

  hover(name, over) {
    over ? this.over.add(name) : this.over.delete(name);
  }

  // A draggable divider; a double-click restores the default.
  divider(id, kind, t, reset) {
    const active = this.drag === kind;
    return div().id(id).w(HANDLE).h_full().flex_none().flex().justify_center().cursor_col_resize()
      .on_mouse_down("left", (e, cx) => {
        if (this.underPopup()) return;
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

  // The rows shown: the diff's, or in preview the new file's lines, untinted
  // (`changed` keeps the change jumps working).
  rows() {
    const d = this.diff;
    if (!this.preview) return d.rows;
    return d.fileRows ??= d.rows.filter((r) => r.n).map((r) => ({ kind: "same", changed: r.kind !== "same", o: null, n: r.n }));
  }

  // Line number → row index, per side, for the rows shown.
  rowIndex() {
    const key = this.preview ? "fileRowOf" : "rowOf";
    if (this.diff[key]) return this.diff[key];
    const rowOf = this.diff[key] = [new Map(), new Map()];
    this.rows().forEach((r, i) => { if (r.o) rowOf[0].set(r.o, i); if (r.n) rowOf[1].set(r.n, i); });
    return rowOf;
  }

  // A row's height in px. Rows are drawn at whole device pixels: at zoom 1.2 a
  // 26 px row is 31 device px, i.e. 25.83 px. A scrolling list's height tells
  // it exactly; a list shorter than its view reports the view's height, so
  // then it's computed.
  rowPx() {
    const n = this.diff?.rows ? this.rows().length : 0, content = this.scroll.content_size().height;
    const zoom = settings().zoom ?? 1, drawn = Math.round(rowHeight(settings().font_size ?? 13) * zoom) / zoom;
    return n && content > this.scroll.viewport_size().height + 1 ? content / n : drawn;
  }

  // The diff row under a y position (px from the top of the diff area).
  rowAt(y) {
    const n = this.diff?.rows ? this.rows().length : 0;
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
    const rows = this.rows();
    const changed = (r) => r.changed ?? r.kind !== "same";
    return rows.flatMap((r, i) => changed(r) && (i === 0 || !changed(rows[i - 1])) ? [i] : []);
  }

  // Rows where the open file's line notes start, with the note's line range as a selection.
  noteRows() {
    const rowOf = this.rowIndex();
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
    const m = text.trim().match(/^(o)?\s*(\d+)$/i);
    if (!m || !this.diff?.rows?.length) return;
    this.goToLines(m[1] ? 0 : 1, +m[2], +m[2], cx);
  }

  // Selects lines from–to of a side and shows them.
  goToLines(side, from, to, cx) {
    if (side === 0 && this.preview) this.preview = false; // the old side shows in the diff only
    const rows = this.rows(), key = side ? "n" : "o";
    const rowOf = (line) => {
      const row = rows.findIndex((r) => r[key] === line);
      // Past the end: the side's last line.
      return row >= 0 ? row : rows.findLastIndex((r) => r[key] !== null && r[key] <= line);
    };
    const first = rowOf(from);
    if (first < 0) return;
    this.sel = { side, from: first, to: Math.max(first, rowOf(to)) };
    this.fileNotes = false;
    this.jumpTo(first, cx);
  }

  // Rows whose text contains the search, per side: [{ row, side }] in row order.
  hits() {
    const q = this.search.trim().toLowerCase(), d = this.diff;
    if (!q || !d?.rows) return [];
    const key = `${this.preview}:${q}`;
    if (d.hits?.key === key) return d.hits.list;
    const list = [];
    this.rows().forEach((r, i) => {
      for (const side of [0, 1]) {
        const n = side ? r.n : r.o;
        if (n && d.text[side][n - 1].toLowerCase().includes(q)) { list.push({ row: i, side }); break; }
      }
    });
    d.hits = { key, list };
    return list;
  }

  stepSearch(dir, cx) {
    const hits = this.hits();
    if (!hits.length) return;
    // From the current hit while the view stays; else from the middle of the view.
    let next;
    if (this.hit >= 0 && this.hit < hits.length && this.nav?.row === hits[this.hit].row) next = (this.hit + dir + hits.length) % hits.length;
    else {
      const from = this.navFrom();
      next = dir > 0 ? hits.findIndex((h) => h.row > from) : hits.findLastIndex((h) => h.row < from);
      if (next < 0) next = dir > 0 ? 0 : hits.length - 1;
    }
    this.hit = next;
    const h = hits[next];
    this.sel = { side: h.side, from: h.row, to: h.row };
    this.fileNotes = false;
    this.jumpTo(h.row, cx);
  }

  // Diff ↔ the whole new file; the view stays on the same new-side line.
  togglePreview(cx) {
    const rows = this.rows(), at = rows[this.navFrom()];
    let line = at?.n;
    if (!line) { const i = this.navFrom(); line = rows.slice(i).find((r) => r.n)?.n ?? rows.slice(0, i).findLast((r) => r.n)?.n; }
    this.preview = !this.preview;
    this.sel = null; this.nav = null; this.hit = -1; this.fileNotes = false;
    this.closeEditor();
    const row = line ? this.rowIndex()[1].get(line) : undefined;
    if (row !== undefined) this.jumpTo(row, cx); else this.scroll.scroll_to_item(0);
    cx.notify();
  }

  // Opens a note's file and selects its lines (file notes: their panel).
  goToNote(note, cx) {
    this.notesOpen = false;
    if (this.ownerOf(note) !== this.current) {
      this.pending = note;
      this.showProject(this.ownerOf(note), cx);
      return;
    }
    if (!this.files?.some((f) => f.path === note.path)) return;
    this.pending = note;
    if (this.selected !== note.path) this.select(note.path, cx);
    else this.showPending(cx);
    cx.notify();
  }

  showPending(cx) {
    const note = this.pending, d = this.diff;
    if (!note || !d || d.path !== note.path) return;
    this.pending = null;
    if (d.binary) return;
    this.closeEditor();
    // A place an `open` call or a link names: a file, maybe lines in it.
    if (note.spot) { if (note.from !== null && d.rows?.length) this.goToLines(note.side, note.from, note.to, cx); return; }
    if (note.from === null) { this.sel = null; this.fileNotes = true; cx.notify(); return; }
    if (note.side === 0) this.preview = false;
    const p = this.placed()[note.side].find((x) => x.note.raw === note.raw);
    const rowOf = this.rowIndex()[note.side], from = p && rowOf.get(p.from);
    if (from === undefined) return;
    this.sel = { side: note.side, from, to: rowOf.get(p.to) ?? from };
    this.fileNotes = false;
    this.jumpTo(from, cx);
  }

  // `Note .review/<file> › <heading> ("<start>…")`: which note, for the chat.
  sendNote(note, cx) {
    const term = this.terminal();
    if (!term) return;
    const heading = note.raw.match(/^## (.+)$/m)?.[1].trim() ?? note.path;
    const words = textOf(note).replace(/\s+/g, " ").trim(), start = words.length > 60 ? `${words.slice(0, 60)}…` : words;
    const text = `Note ${this.fromChat(`${this.dir}/.review/${reviewFile(this.review)}`, term)} › ${heading}${start ? ` ("${start}")` : ""} `;
    cx.spawn(async (cx) => { await pasteInto(term.terminal, text, cx); });
  }

  // A field of a note (status, agreed), or a reply's agreement (`reply`: its index).
  changeNote(note, name, value, cx, reply = null) {
    cx.spawn(async (cx) => {
      try {
        if (reply !== null) await setReplyAgreement(this.review, note, reply, value);
        else await setField(this.review, note, name, value);
        await this.loadNotes(); this.notesError = "";
      }
      catch (e) { this.notesError = String(e.message ?? e); }
      if (!this.closed) cx.notify();
    });
  }

  // The selection's line numbers on its side (filler rows have none).
  selectedLines() {
    const { side, from, to } = this.sel, rows = this.rows();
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

  // An absolute path as the chat terminal sees it: relative inside its folder.
  fromChat(path, term) {
    const cwd = term?.cwd;
    return cwd && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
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
        // The projects as the header has them, requests included.
        const projects = this.projects;
        const file = nextVersion(reviewFile(this.review), await listReviews(this.dir, this.machine));
        this.file = file;
        try { localStorage.setItem(this.key("file"), file); } catch {}
        this.closeEditor();
        this.sel = null; this.notes = []; this.fields = {}; this.reviewText = null; this.placedFor = null;
        await prepareReview({ ...this.review, projects });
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

  // The notes the status filter lets through, of every project; the same
  // array until either changes.
  visible() {
    if (this.visibleFor?.notes !== this.notes || this.visibleFor.hidden !== this.hidden) {
      this.visibleFor = { notes: this.notes, hidden: this.hidden, list: this.notes.filter((n) => !filterKeys(n).some((k) => this.hidden.has(k))) };
    }
    return this.visibleFor.list;
  }

  // The visible notes of the shown project.
  shown() {
    const list = this.visible();
    if (this.shownFor?.list !== list || this.shownFor.current !== this.current || this.shownFor.projects !== this.projects) {
      this.shownFor = { list, current: this.current, projects: this.projects, notes: list.filter((n) => this.ownerOf(n) === this.current) };
    }
    return this.shownFor.notes;
  }

  // Shows or hides one filter value; a new set, so visible() recomputes.
  toggleFilter(key) {
    const next = new Set(this.hidden);
    next.has(key) ? next.delete(key) : next.add(key);
    this.setHidden(next);
  }

  setHidden(hidden) {
    this.hidden = hidden;
    try { localStorage.setItem(this.key("hidden"), JSON.stringify([...hidden])); } catch {}
  }

  // Where the open file's notes show, per side: [{ note, from, to }]. Line
  // numbers drift while you edit (local mode): then a note follows its code.
  placed() {
    const d = this.diff;
    const notes = this.shown();
    if (this.placedFor?.diff === d && this.placedFor.notes === notes) return this.placedFor.sides;
    const sides = [[], []];
    for (const note of notes) {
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
    this.placedFor = { diff: d, notes, sides };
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
    const state = TextareaState.new({ value: target.note?.note ?? target.value ?? "", placeholder: "Note for the agent…" });
    state.set_auto_grow(3, 10);
    // The textarea reports Enter as a submit too (after breaking the line): only ⌘↩ saves.
    state.on("submit", (e, cx) => { if (e.secondary) this.saveNote(cx); });
    state.on("focus", () => { this.typing = "editor"; });
    state.on("blur", () => { if (this.typing === "editor") this.typing = null; });
    this.editor = { ...target, category: target.note?.category ?? "comment", state, error: "", saving: false };
    state.focus();
    cx.timer.after(100, () => state.focus());
  }

  // A new note on the selected lines.
  noteSelection(cx) {
    const lines = this.selectedLines();
    if (lines.length) this.openEditor({ path: this.diff.path, side: this.sel.side, from: lines[0], to: lines.at(-1), code: this.selectedCode(lines) }, cx);
  }

  noteFile(cx) {
    this.sel = null;
    this.openEditor({ path: this.diff.path, side: null, from: null, to: null, code: "" }, cx);
  }

  closeEditor() {
    if (this.typing === "editor") this.typing = null;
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
        if (ed.reply && ed.index !== undefined) await editReply(this.review, ed.reply, ed.index, text);
        else if (ed.reply) await addReply(this.review, ed.reply, text);
        else if (ed.note) await editNote(this.review, ed.note, text, ed.category);
        else {
          // With several projects every new note names its own.
          const project = this.projects.length > 1 ? this.current : null;
          await addNote(this.review, { path: ed.path, side: ed.side, from: ed.from, to: ed.to, code: ed.code, note: text, category: ed.category, project });
        }
        await this.loadNotes();
        if (this.editor === ed) { this.closeEditor(); if (ed.from !== null && !ed.note && !ed.reply) this.sel = null; }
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

  removeReply(note, index, cx) {
    cx.spawn(async (cx) => {
      try { await editReply(this.review, note, index, null); await this.loadNotes(); this.notesError = ""; }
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
        .on_click((_e, cx) => { if (this.underPopup()) return; open ? this.collapsed.add(row.path) : this.collapsed.delete(row.path); cx.notify(); })
        .child(div().w(10).flex_none().text_color(t.dim).child(open ? "▾" : "▸"))
        .child(div().flex_1().min_w(0).truncate().child(row.label));
    }
    const f = row.file, [letter, color] = KIND[f.kind] ?? ["?", "dim"], on = this.selected === f.path;
    return h_flex().id(`f:${f.path}`).h(22).flex_none().pl(pad + 14).pr(8).gap(6).items_center().cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click((_e, cx) => { if (this.underPopup()) return; this.handle.focus(); this.select(f.path, cx); cx.notify(); })
      .child(div().w(10).flex_none().text_size(11).font_semibold().text_color(t[color]).child(letter))
      .child(div().flex_1().min_w(0).truncate().text_color(f.kind === "D" ? t.muted : t.foreground).child(row.label))
      .when(Boolean(row.notes), (el) => el.children(Object.entries(row.notes ?? {})
        .sort(([a], [b]) => DOTS.indexOf(a) - DOTS.indexOf(b))
        .map(([status, n]) => div().flex_none().text_size(10).text_color(dotColor(status, t)).child(`● ${n}`))))
      .when(f.binary, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child("bin")))
      .when(!f.binary && f.add > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi2).child(`+${f.add}`)))
      .when(!f.binary && f.del > 0, (el) => el.child(div().flex_none().text_size(10).text_color(t.ansi1).child(`−${f.del}`)));
  }

  // Above the file filter: the shown project; a click lists them all and
  // offers one more repo.
  switcher(t) {
    return h_flex().id("project-switcher").h(TOOLBAR).flex_none().px(8).gap(6).items_center().cursor_pointer()
      .border_b(1).border_color(t.border).text_size(12)
      .when(this.projectsOpen, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (this.underPopup() || (!this.projectsOpen && Date.now() - (this.projectsClosedAt ?? 0) < 300)) return;
        this.projectsOpen = !this.projectsOpen; this.notesOpen = false; this.filterOpen = false; cx.notify();
      })
      .child(div().flex_1().min_w(0).truncate().font_semibold().child(this.project()?.name ?? ""))
      .when(this.projects.length > 1, (el) => el.child(div().flex_none().text_color(t.dim).child(`${this.projects.indexOf(this.project()) + 1}/${this.projects.length}`)))
      .child(div().flex_none().text_color(t.dim).child("▾"));
  }

  // The review's projects with their visible notes; picking one shows it.
  projectsPopup(t) {
    const counts = new Map();
    for (const n of this.visible()) if (n.status === "open") counts.set(this.ownerOf(n), (counts.get(this.ownerOf(n)) ?? 0) + 1);
    return v_flex().id("projects-popup").absolute().top(this.headerHeight + TOOLBAR).left(6).w(Math.max(240, Math.min(440, this.width - 20))).py(4).rounded(8)
      .bg(t.popover).border(1).border_color(t.border).shadow_md().text_size(12)
      .on_mouse_down_out((_e, cx) => { this.projectsOpen = false; this.projectsClosedAt = Date.now(); cx.notify(); })
      .on_hover((over) => this.hover("projects", over))
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .children(this.projects.map((p, i) => h_flex().id(`project-${i}`).px(10).py(4).gap(8).items_center().cursor_pointer()
        .when(p.name === this.current, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.projectsOpen = false; this.showProject(p.name, cx); cx.notify(); })
        .child(div().flex_none().font_semibold().child(p.name))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(p.mode === "local" ? "local changes" : `${p.head} → ${p.base}`))
        .when(counts.get(p.name) > 0, (el) => el.child(div().flex_none().text_color(t.dim).child(`● ${counts.get(p.name)}`)))))
      .child(div().id("project-add").mt(4).mx(4).px(6).py(4).rounded(5).cursor_pointer().text_color(t.muted)
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.openAdder(cx); cx.notify(); })
        .child("+ Add repository"));
  }

  fileList(t, width) {
    const counts = new Map(); // path → { dotOf(): count }
    for (const n of this.shown()) {
      const c = counts.get(n.path) ?? {}, key = dotOf(n);
      c[key] = (c[key] ?? 0) + 1;
      counts.set(n.path, c);
    }
    // Every word must appear in the path; while filtering, folders stay open.
    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const files = (this.files ?? []).filter((f) => words.every((w) => f.path.toLowerCase().includes(w)));
    const rows = (this.files ? treeRows(files, words.length ? new Set() : this.collapsed) : [])
      .map((row) => row.type === "file" ? { ...row, notes: counts.get(row.file.path) ?? null } : row);
    const listed = new Set((this.files ?? []).map((f) => f.path));
    const outside = [...counts].filter(([path]) => path !== REVIEW_NOTE && !listed.has(path) && words.every((w) => path.toLowerCase().includes(w)));
    const note = this.files === null ? "Loading…" : this.error || (!this.files.length ? "No changes." : !files.length ? "No matches." : "");
    const dots = (c) => Object.entries(c).sort(([a], [b]) => DOTS.indexOf(a) - DOTS.indexOf(b))
      .map(([status, n]) => div().flex_none().text_size(10).text_color(dotColor(status, t)).child(`● ${n}`));
    return v_flex().w(width).flex_none().h_full().min_w(0).overflow_hidden().bg(t.surface)
      .child(this.switcher(t))
      .child(h_flex().h(TOOLBAR).flex_none().px(6).items_center().border_b(1).border_color(t.border)
        .child(Input.new(this.filterInput).w_full().h(22).px(6).rounded(5).border(1).border_color(t.input).bg(t.background).text_size(12).text_color(t.foreground)))
      .child(div().relative().flex_1().min_h(0)
        .child(v_flex().id("review-files").size_full().py(4).overflow_y_scroll().text_size(12)
          .children(rows.map((row) => this.fileRow(row, t)))
          .when(Boolean(note), (el) => el.child(div().p(10).text_color(this.error ? t.blocked : t.dim).child(note)))
          .when(this.limited, (el) => el.child(div().p(10).text_size(11).text_color(t.dim).child(`Showing the first ${MAX_FILES} files.`)))
          .when(outside.length > 0, (el) => el
            .child(div().px(8).pt(12).pb(4).text_size(11).text_color(t.dim).child("Notes outside this diff"))
            // A click shows their notes, opened, in the notes list.
            .children(outside.map(([path, c]) => h_flex().id(`o:${path}`).h(22).flex_none().pl(22).pr(8).gap(6).items_center()
              .cursor_pointer().hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => {
                if (this.underPopup()) return;
                for (const n of this.shown()) if (n.path === path && this.ownerOf(n) === this.current) this.expanded.add(noteKey(n));
                this.notesOpen = true; this.filterOpen = false; this.infoOpen = false; cx.notify();
              })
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
        .child(h_flex().h_full().ml(-this.x[which]).children(this.found(spans, t).map((s) => {
          let el = div().flex_none().whitespace_nowrap().child(s.text);
          if (s.found) el = el.bg(t.ansi3 + "55").rounded(2);
          if (s.fg !== null) el = el.text_color(typeof s.fg === "number" ? t[`ansi${s.fg}`] : s.fg);
          if (s.bold) el = el.font_bold();
          if (s.italic) el = el.italic();
          return el;
        }))));
  }

  // Spans with the search's matches cut out as { found: true }; a match may
  // run across several colours.
  found(spans) {
    const q = this.search.trim().toLowerCase();
    if (!q) return spans;
    const low = spans.map((s) => s.text).join("").toLowerCase(), ranges = [];
    for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, i + q.length)) ranges.push([i, i + q.length]);
    if (!ranges.length) return spans;
    // Cut every span at the range edges inside it.
    const out = [];
    let pos = 0;
    for (const s of spans) {
      const end = pos + s.text.length, cuts = [pos, end];
      for (const [a, b] of ranges) for (const c of [a, b]) if (c > pos && c < end) cuts.push(c);
      cuts.sort((x, y) => x - y);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const a = cuts[k], b = cuts[k + 1];
        if (a === b) continue;
        out.push({ ...s, text: s.text.slice(a - pos, b - pos), found: ranges.some(([x, y]) => a >= x && b <= y) });
      }
      pos = end;
    }
    return out;
  }

  // Notes on the selection (or the file's own notes) and what to do with them.
  // Controls of the note cards: a solid button, a quiet one, a card.
  controls(t) {
    const button = (id, text, action, enabled = true) => div().id(id).px(8).py(2).rounded(5).text_size(12)
      .when(enabled, (el) => el.cursor_pointer().bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.85)))
      .when(!enabled, (el) => el.bg(t.raised).text_color(t.dim))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); if (enabled) action(cx); cx.notify(); })
      .child(text);
    const quiet = (id, text, action) => div().id(id).px(6).py(2).rounded(5).cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); action(cx); cx.notify(); })
      .child(text);
    const card = () => v_flex().gap(6).px(10).py(8).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md();
    return { button, quiet, card };
  }

  // The other party's agreement: the reviewer's in the mod, the agent's in the file.
  agreementMark(agreement, t) {
    const [label, color] = AGREEMENT[agreement];
    return div().flex_none().text_size(10).text_color(t[color]).child(label);
  }

  // Agree and Disagree; the chosen one is marked, a click on it takes it back.
  agreeButtons(key, agreement, set, quiet, t) {
    return ["agreed", "disagreed"].map((value) => quiet(`${key}-${value}`, value === "agreed" ? "Agree" : "Disagree", (cx) => set(agreement === value ? null : value, cx))
      .when(agreement === value, (el) => el.bg(t.selected).text_color(t[AGREEMENT[value][1]])));
  }

  // One note with what can be done with it; `id` keeps cards apart.
  // `full`: with its code excerpt, for a note whose lines the diff doesn't show.
  noteCard(note, id, t, full = false) {
    const { quiet, card } = this.controls(t);
    // The reply editor on this card: a new reply (no index) or one of the reviewer's.
    const mine = this.editor?.reply && noteKey(this.editor.reply) === noteKey(note);
    const replying = mine && this.editor.index === undefined, editing = mine ? this.editor.index : undefined;
    const where = isReview(note) ? "whole review" : note.from === null ? `${note.path} · whole file`
      : `${note.path}:${note.from}${note.to > note.from ? `-${note.to}` : ""}${note.side === 0 ? " (old)" : ""}`;
    const comment = COMMENT[commentOf(note)], closed = note.status === "closed";
    return card().id(`note-${id}`)
      .child(h_flex().gap(8).items_center()
        .when(Boolean(note.category), (el) => el.child(categoryTag(note.category, t, closed)))
        .child(div().flex_none().text_size(10).font_semibold().text_color(colorOf(note, t)).child(authorOf(note.by)))
        .when(closed, (el) => el.child(div().flex_none().text_size(10).text_color(t.dim).child("closed")))
        .when(Boolean(note.agreement), (el) => el.child(this.agreementMark(note.agreement, t)))
        .when(Boolean(comment), (el) => el.child(div().flex_none().text_size(10).text_color(t[comment[1]]).child(comment[0])))
        .child(div().flex_1().min_w(0).truncate().text_right().text_color(t.dim).child(where)))
      .when(full && note.code.length > 0, (el) => el.child(v_flex().px(8).py(6).rounded(6).bg(t.background).overflow_hidden()
        .font_family(settings().font_family ?? "JetBrains Mono").text_size(11).text_color(t.muted)
        .children(note.code.slice(0, 40).map((line, i) => div().whitespace_nowrap().child(`${String((note.from ?? 1) + i).padStart(4)}  ${line}`)))))
      .child(div().text_size(TEXT).text_color(t.foreground).child(textOf(note) || "—"))
      // The thread: the reviewer's replies and the agent's; the agent's can be agreed or disagreed
      // with, the reviewer's edited and deleted (their buttons show on hover).
      .children(note.replies.map((r, i) => editing === i ? this.editorCard("Edit reply", t).w_full()
        : v_flex().id(`reply-${id}-${i}`).pl(8).border_l(2).border_color(authorColor(r.from, t))
        .on_hover((over, cx) => { const k = `${id}-${i}`; if (over) this.hoveredReply = k; else if (this.hoveredReply === k) this.hoveredReply = null; cx.notify(); })
        .child(h_flex().gap(8).items_center()
          .child(div().text_size(10).font_semibold().text_color(t.dim).child(authorOf(r.from)))
          .when(r.from === "reviewer", (el) => el.child(div().flex_1())
            .child(h_flex().gap(2).when(this.hoveredReply !== `${id}-${i}`, (el) => el.invisible())
              .child(quiet(`reply-edit-${id}-${i}`, "Edit", (cx) => this.openEditor({ reply: note, index: i, value: r.text, side: note.side }, cx)).text_size(11))
              .child(quiet(`reply-del-${id}-${i}`, "Delete", (cx) => this.removeReply(note, i, cx)).text_size(11))))
          .when(Boolean(r.agreement), (el) => el.child(this.agreementMark(r.agreement, t)))
          .when(r.from === "agent", (el) => el.child(div().flex_1())
            .children(this.agreeButtons(`reply-${id}-${i}`, r.agreement, (value, cx) => this.changeNote(note, null, value, cx, i), quiet, t).map((b) => b.text_size(11)))))
        .child(div().text_size(TEXT).text_color(t.foreground).child(r.text))))
      .when(replying, (el) => el.child(this.editorCard("Reply", t).w_full()))
      .when(Boolean(note.comment), (el) => el.child(div().pt(4).text_size(TEXT).border_t(1).border_color(t.border).text_color(t.muted).child(note.comment)))
      .when(Boolean(note.posted || note.remote), (el) => el.child(div().text_size(11).text_color(t.dim).truncate()
        .child(["posted", note.posted, note.remote].filter(Boolean).join(" · "))))
      // Agreeing is for the other party's notes; editing and deleting for your own.
      .child(h_flex().gap(2).items_center().justify_end().flex_wrap()
        .child(quiet(`note-chat-${id}`, "→ chat", (cx) => this.sendNote(note, cx)))
        .when(!replying, (el) => el.child(quiet(`note-reply-${id}`, "Reply", (cx) => this.openEditor({ reply: note, side: note.side }, cx))))
        .when(isAgent(note), (el) => el.children(this.agreeButtons(`note-${id}`, note.agreement, (value, cx) => this.changeNote(note, "agreed", value && AGREEMENT[value][2], cx), quiet, t)))
        .child(quiet(`note-close-${id}`, closed ? "Reopen" : "Close", (cx) => this.changeNote(note, "status", closed ? "open" : "closed", cx)))
        .when(!isAgent(note), (el) => el
          .child(quiet(`note-edit-${id}`, "Edit", (cx) => this.openEditor({ note, side: note.side, review: isReview(note) }, cx)))
          .child(quiet(`note-del-${id}`, "Delete", (cx) => this.removeNote(note, cx)))));
  }

  // The open note editor under a title (⌘↩ saves, Esc cancels).
  editorCard(title, t) {
    const ed = this.editor, { button, quiet, card } = this.controls(t);
    return card()
      .on_key_down((e, cx) => {
        if (e.key === "escape") { this.closeEditor(); this.handle.focus(); cx.stop_propagation(); cx.notify(); }
        else if (e.key === "enter" && (e.modifiers?.platform || e.modifiers?.control)) { this.saveNote(cx); cx.stop_propagation(); }
      })
      .child(div().text_color(t.dim).truncate().child(title))
      // A note's category; replies have none.
      .when(!ed.reply, (el) => el.child(h_flex().gap(4).flex_wrap().children(CATEGORIES.map((c) => div().id(`note-cat-${c}`).px(8).py(1).rounded(10)
        .text_size(11).cursor_pointer().border(1)
        .when(ed.category === c, (el) => el.bg(categoryColor(c, t) + "26").border_color(categoryColor(c, t)).text_color(categoryColor(c, t)))
        .when(ed.category !== c, (el) => el.border_color(t.border).text_color(t.muted).hover((s) => s.bg(t.hover)))
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); ed.category = c; ed.state.focus(); cx.notify(); })
        .child(c)))))
      .child(Textarea.new(ed.state).w_full().text_size(TEXT).px(8).py(6).rounded(6).border(1).border_color(t.input).bg(t.background).text_color(t.foreground))
      .when(Boolean(ed.error), (el) => el.child(div().text_color(t.blocked).child(ed.error)))
      .child(h_flex().gap(8).items_center().justify_end()
        .child(div().text_color(t.dim).text_size(11).child("⌘↩ save · Esc cancel"))
        .child(quiet("note-cancel", "Cancel", () => this.closeEditor()))
        .child(button("note-save", ed.saving ? "Saving…" : "Save", (cx) => this.saveNote(cx), !ed.saving)));
  }

  notePanel(t, size) {
    // A review note is written in the notes list, not here.
    const ed = this.editor?.review || this.editor?.reply ? null : this.editor, forFile = ed ? ed.from === null || ed.note?.from === null : this.fileNotes;
    const lines = this.sel && !forFile ? this.selectedLines() : [];
    // File notes sit over the wider side.
    const side = forFile ? (size.new >= size.old ? 1 : 0) : ed?.side ?? this.sel.side;
    const label = !lines.length ? "No lines on this side"
      : `${this.diff.path}:${lines[0]}${lines.length > 1 ? `-${lines.at(-1)}` : ""}${side === 0 ? " (old)" : ""}`;
    const { button, quiet } = this.controls(t);
    const sideWidth = side ? size.new : size.old;
    const bar = ed ? null : forFile ? h_flex().gap(8).items_center().px(10).py(6).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(div().text_color(t.foreground).max_w(Math.max(120, sideWidth - 230)).truncate().child(`${this.diff.path} · whole file`))
      .child(button("file-note", "Add file note", (cx) => this.noteFile(cx)))
      .child(quiet("file-clear", "✕", () => { this.fileNotes = false; }))
      : h_flex().gap(8).items_center().px(10).py(6).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .child(div().text_color(t.foreground).max_w(Math.max(120, sideWidth - 330)).truncate().child(label))
      .child(button("sel-send", "Send to chat", (cx) => this.sendSelection(cx), lines.length > 0 && Boolean(this.terminal())))
      .child(button("sel-note", "Add note", (cx) => this.noteSelection(cx), lines.length > 0))
      .child(quiet("sel-clear", "✕", () => { this.sel = null; }));
    const editor = ed && this.editorCard(forFile ? `${ed.note ? "Edit" : "New"} file note · ${this.diff.path}`
      : ed.note ? `Edit note · ${ed.note.path}:${ed.note.from}${ed.note.to > ed.note.from ? `-${ed.note.to}` : ""}` : `New note · ${label}`, t);
    const notes = ed ? [] : forFile ? this.shown().filter((n) => n.path === this.diff.path && n.from === null).map((note) => ({ note })) : this.selectedNotes();
    return v_flex().id("sel-panel").absolute().bottom(12).left((side ? size.old + HANDLE : 0) + 12)
      .w(Math.max(200, Math.min(560, sideWidth - 24))).gap(6).items_start()
      .font_family(settings().ui_font ?? "Geist").text_size(12)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .children(notes.map((p, k) => this.noteCard(p.note, k, t).w_full()))
      .when(Boolean(editor), (el) => el.child(editor.w_full()))
      .when(Boolean(bar), (el) => el.child(bar));
  }

  diffView(t, size) {
    const width = size.diff;
    // Preview: the new side takes the whole width.
    if (this.preview) size = { ...size, old: 0, new: Math.max(0, size.diff - HANDLE) };
    const d = this.diff, font = settings().font_size ?? 13, cw = charWidth(font);
    const message = (text, color = t.dim) => v_flex().w(width).flex_none().h_full().items_center().justify_center().text_color(color).child(text);
    if (!this.selected) return message(this.files?.length ? "Select a file." : "");
    if (this.diffError && d?.path !== this.selected) return message(this.diffError, t.blocked);
    if (!d || d.path !== this.selected) return message("Loading…");
    if (d.binary) return message("Binary file · no text diff");
    if (!d.rows.length) return message("No text changes (mode or empty file).");
    const rows = this.rows();
    const digits = String(Math.max(d.old.length, d.new.length)).length, gutter = Math.ceil(digits * cw) + 26;
    const sides = [size.old, size.new], columns = sides.map((w) => Math.max(0, w - gutter));
    const maxX = d.longest.map((chars, i) => Math.max(0, Math.ceil(chars * cw) + 16 - columns[i]));
    this.x = this.x.map((x, i) => Math.min(x, maxX[i])); // a wider side needs less scrolling
    const red = t.ansi1 + "26", green = t.ansi2 + "26", id = `diff:${this.preview ? "file" : "diff"}:${d.path}`;
    const sel = this.sel, lo = sel ? Math.min(sel.from, sel.to) : -1, hi = sel ? Math.max(sel.from, sel.to) : -1;
    const picked = (i, side) => sel?.side === side && i >= lo && i <= hi;
    // An open note's colour shows, the reviewer's first: that's where work is left.
    const placed = this.placed(), mark = (side, n) => {
      if (!n) return null;
      const here = placed[side].filter((p) => n >= p.from && n <= p.to).map((p) => p.note);
      if (!here.length) return null;
      return { color: colorOf(leading(here), t), count: here.length };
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
    const list = div().id("review-diff").absolute().inset_0().bg(t.background)
      .font_family(settings().font_family ?? "JetBrains Mono").text_size(font)
      // Press selects a line on the side under the pointer; drag extends it,
      // shift-press extends the current selection.
      .on_mouse_down("left", (e, cx) => {
        if (this.editor || this.underPopup()) return; // the note being written keeps its lines
        this.handle.focus();
        this.fileNotes = false;
        const zoom = settings().zoom ?? 1, x = (e.local_position?.x ?? 0) / zoom, y = (e.local_position?.y ?? 0) / zoom;
        const side = !this.preview && x < size.old + HANDLE / 2 ? 0 : 1, row = this.rowAt(y);
        if (e.modifiers?.shift && this.sel?.side === side) this.sel.to = row;
        else this.sel = { side, from: row, to: row };
        this.selecting = true;
        cx.notify();
      })
      .on_scroll_wheel((e, cx) => {
        if (this.underPopup()) return;
        let dx = e.delta.x;
        if (!dx && e.modifiers?.shift) dx = e.delta.y;
        if (!dx) return;
        // The column under the pointer scrolls; the other stays put.
        const which = (e.local_position?.x ?? 0) / (settings().zoom ?? 1) < size.old + HANDLE / 2 ? 0 : 1;
        const x = Math.min(maxX[which], Math.max(0, this.x[which] - dx));
        if (x !== this.x[which]) { this.x[which] = x; cx.notify(); }
      })
      // Drag-selecting follows the pointer over the rows.
      .on_mouse_move((e, cx) => {
        if (!this.selecting) return;
        const row = this.rowAt((e.local_position?.y ?? 0) / (settings().zoom ?? 1));
        if (row !== this.sel?.to) { this.sel.to = row; cx.notify(); }
      })
      .child(v_virtual_list(id, rows.length, rowHeight(font), (i) => String(i),
        (range) => rows.slice(range.start, range.end).map((r, k) => row(r, range.start + k))).track_scroll(this.scroll).size_full())
      .child(Scrollbar.vertical(id).viewport_from_layout().absolute().inset_0())
      .children([hbar(0), hbar(1)].filter(Boolean))
      .when((Boolean(sel) && !this.selecting) || (Boolean(this.editor) && !this.editor.review && !this.editor.reply) || this.fileNotes, (el) => el.child(this.notePanel(t, size)))
      // The old|new divider lies over the rows, so it works wherever you grab it.
      .when(!this.preview, (el) => el.child(div().absolute().top(0).bottom(0).left(size.old)
        .child(this.divider("divider-sides", "sides", t, () => { this.split = 0.5; }))));
    return v_flex().w(width).flex_none().h_full().bg(t.background)
      .child(this.toolbar(t, d))
      .child(div().relative().flex_1().min_h(0).child(list));
  }

  // A bar that keeps to one line and clips; its ⋯ wraps it onto several
  // lines instead, so every button can be reached in a narrow pane.
  bar(key, t, items) {
    const open = this.wide[key];
    return h_flex().id(`bar-${key}`).w_full().flex_none().min_h(TOOLBAR).items_start()
      .child(h_flex().flex_1().min_w(0).px(10).gap(4).items_center()
        .when(open, (el) => el.flex_wrap().py(4))
        .when(!open, (el) => el.h(TOOLBAR).overflow_hidden())
        .children(items))
      .child(div().id(`bar-${key}-more`).flex_none().h(TOOLBAR).px(8).flex().items_center().cursor_pointer()
        .text_color(open ? t.foreground : t.dim).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { if (this.underPopup()) return; this.wide[key] = !open; cx.notify(); })
        .child(open ? "⌃" : "⋯"));
  }

  // Above the diff: the file, its notes, jumps, search and the view.
  toolbar(t, d) {
    const fileNotes = this.shown().filter((n) => n.path === d.path && n.from === null);
    const lead = fileNotes.length ? leading(fileNotes) : null;
    const tool = (id, text, action, enabled = true, on = false) => div().id(id).flex_none().px(6).py(1).rounded(5)
      .text_color(enabled ? t.muted : t.dim)
      .when(on, (el) => el.bg(t.selected))
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { if (this.underPopup()) return; action(cx); cx.notify(); }))
      .child(text);
    const sep = () => div().w(1).h(14).mx(4).flex_none().bg(t.border);
    const field = (state, w) => Input.new(state).w(w).flex_none().h(22).px(6).rounded(5).border(1).border_color(t.input).bg(t.surface).text_size(12).text_color(t.foreground);
    const blocks = this.blocks().length, notes = this.noteRows().length, hits = this.hits().length;
    const found = !this.search.trim() ? "" : !hits ? "0" : this.hit >= 0 ? `${this.hit + 1}/${hits}` : String(hits);
    return v_flex().w_full().flex_none().border_b(1).border_color(t.border).font_family(settings().ui_font ?? "Geist").text_size(12)
      .child(this.bar("toolbar", t, [
        div().flex_1().min_w(80).truncate().text_color(t.foreground).child(d.path),
        h_flex().flex_none().rounded(5).bg(t.surface)
          .child(tool("t-diff", "Diff", (cx) => { if (this.preview) this.togglePreview(cx); }, true, !this.preview))
          .child(tool("t-file", "File", (cx) => { if (!this.preview) this.togglePreview(cx); }, true, this.preview)),
        tool("t-file-notes", fileNotes.length ? `File notes ${fileNotes.length}` : "File note", () => {
          this.closeEditor(); this.fileNotes = !this.fileNotes; if (this.fileNotes) this.sel = null;
        }, true, this.fileNotes).when(Boolean(lead), (el) => el.text_color(colorOf(lead, t))),
        tool("t-send-file", "→ chat", (cx) => this.sendFile(cx), Boolean(this.terminal())),
        sep(),
        div().flex_none().text_color(t.dim).child(`Changes ${blocks}`),
        tool("t-change-prev", "↑", (cx) => this.step("change", -1, cx), blocks > 0),
        tool("t-change-next", "↓", (cx) => this.step("change", 1, cx), blocks > 0),
        sep(),
        div().flex_none().text_color(t.dim).child(`Notes ${notes}`),
        tool("t-note-prev", "↑", (cx) => this.step("note", -1, cx), notes > 0),
        tool("t-note-next", "↓", (cx) => this.step("note", 1, cx), notes > 0),
        sep(),
        field(this.searchInput, 120),
        div().flex_none().min_w(24).text_color(hits || !found ? t.dim : t.blocked).child(found),
        tool("t-search-prev", "↑", (cx) => this.stepSearch(-1, cx), hits > 0),
        tool("t-search-next", "↓", (cx) => this.stepSearch(1, cx), hits > 0),
        sep(),
        field(this.lineInput, 64),
      ]));
  }

  // `Notes ● 3 | ● 2 · 4 closed`: open notes, yours and the agent's; a click lists them all.
  notesButton(t) {
    const open = (by) => this.notes.filter((n) => n.by === by && n.status === "open").length;
    const closed = this.notes.filter((n) => n.status === "closed").length;
    const count = (by) => div().text_color(this.hidden.has(by) || this.hidden.has("open") ? t.dim : authorColor(by, t)).child(`● ${open(by)}`);
    return h_flex().id("notes-button").flex_none().gap(4).px(6).py(2).rounded(5).items_center().cursor_pointer()
      .when(this.notesOpen, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        // The press that closed the list (outside it) shouldn't reopen it.
        if (!this.notesOpen && Date.now() - (this.notesClosedAt ?? 0) < 300) return;
        this.notesOpen = !this.notesOpen; this.filterOpen = false; this.infoOpen = false; cx.notify();
      })
      .child(div().text_color(t.muted).child("Notes"))
      .child(count("reviewer"))
      .child(div().text_color(t.dim).child("|"))
      .child(count("agent"))
      .when(closed > 0, (el) => el.child(div().text_color(t.dim).child(`· ${closed} closed`)));
  }

  // The sliders icon opens the filter; accent while it hides something.
  filterButton(t) {
    return h_flex().id("filter-button").flex_none().gap(4).px(6).py(2).rounded(5).items_center().cursor_pointer()
      .text_color(this.hidden.size ? t.accent : t.muted)
      .when(this.filterOpen, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (!this.filterOpen && Date.now() - (this.filterClosedAt ?? 0) < 300) return;
        this.filterOpen = !this.filterOpen; this.notesOpen = false; this.infoOpen = false; cx.notify();
      })
      .child(svg("mods/review/filter.svg").size(14).flex_none())
      .when(this.hidden.size > 0, (el) => el.child(`${this.hidden.size} hidden`));
  }

  // Which notes the notes list, the file list and the diff show, in two columns,
  // each value with how many notes (of all) have it.
  filterPopup(t) {
    const { quiet } = this.controls(t);
    const count = {};
    for (const n of this.notes) for (const k of filterKeys(n)) count[k] = (count[k] ?? 0) + 1;
    const group = ([title, entries]) => v_flex().py(2)
      .child(div().py(2).text_size(11).text_color(t.dim).child(title))
      .children(entries.map(([key, label, color]) => {
        const on = !this.hidden.has(key);
        return h_flex().id(`filter-${key}`).gap(8).px(4).py(2).rounded(5).items_center().cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.toggleFilter(key); cx.notify(); })
          .child(div().w(12).flex_none().text_color(on ? t.foreground : t.dim).child(on ? "☑" : "☐"))
          .when(Boolean(color), (el) => el.child(div().flex_none().text_size(10).text_color(on ? color(t) : t.dim).child("●")))
          .child(div().flex_1().text_color(on ? t.foreground : t.dim).child(label))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(count[key] ?? 0)));
      }));
    return v_flex().id("filter-popup").absolute().top(this.headerHeight).left(10).w(320).py(6).rounded(8)
      .bg(t.popover).border(1).border_color(t.border).shadow_md().text_size(12)
      .on_mouse_down_out((_e, cx) => { this.filterOpen = false; this.filterClosedAt = Date.now(); cx.notify(); })
      .on_hover((over) => this.hover("filter", over))
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(h_flex().px(10).gap(12).items_start()
        .child(v_flex().flex_1().children(FILTERS.slice(0, 3).map(group)))
        .child(v_flex().flex_1().children(FILTERS.slice(3).map(group))))
      .child(this.filterActions(t, quiet));
  }

  // Every new pane starts from the default; it's shared by all reviews.
  filterActions(t, quiet) {
    const atDefault = sameSet(this.hidden, new Set(defaultHidden()));
    const custom = !sameSet(new Set(defaultHidden()), new Set(DEFAULT_HIDDEN));
    return v_flex().px(10).pt(4).items_end()
      .child(h_flex().gap(4)
        .when(this.hidden.size > 0, (el) => el.child(quiet("filter-all", "Show all", () => this.setHidden(new Set()))))
        .when(!atDefault, (el) => el.child(quiet("filter-reset", "Reset", () => this.setHidden(new Set(defaultHidden()))))))
      .child(h_flex().gap(4)
        .when(custom, (el) => el.child(quiet("filter-builtin", "Reset default", () => {
          setShared("review.hidden", null);
          this.setHidden(new Set(DEFAULT_HIDDEN));
        })))
        .child(atDefault
          ? div().px(6).py(2).text_color(t.dim).child("Default")
          : quiet("filter-default", "Save as default", () => setShared("review.hidden", [...this.hidden]))));
  }

  // The review file's name; a click shows what the review compares.
  infoButton(t) {
    return h_flex().id("review-file").flex_none().gap(4).px(8).py(2).rounded(5).items_center().cursor_pointer()
      .text_color(t.muted)
      .when(this.infoOpen, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        if (!this.infoOpen && Date.now() - (this.infoClosedAt ?? 0) < 300) return;
        if (this.infoOpen) this.infoOpen = false;
        else this.openInfo(cx);
        cx.notify();
      })
      .child(reviewFile(this.review))
      .child(div().text_color(t.dim).child("▾"));
  }

  // Asks git afresh on every opening: branches move while the review runs.
  openInfo(cx) {
    this.infoOpen = true; this.notesOpen = false; this.filterOpen = false;
    this.info = null;
    const seq = this.infoSeq = (this.infoSeq ?? 0) + 1;
    cx.spawn(async (cx) => {
      const info = {};
      for (const p of this.projects) {
        try { info[p.name] = await compared(p, this.machine); } catch (e) { info[p.name] = { error: String(e.message ?? e) }; }
      }
      if (seq === this.infoSeq) this.info = info;
      cx.notify();
    });
  }

  // Per project: what is compared with what, the refs now and at the start.
  infoPopup(t, term) {
    const { quiet } = this.controls(t);
    const label = (text) => div().w(76).flex_none().text_color(t.dim).child(text);
    const row = (...cells) => h_flex().gap(8).items_start().children(cells.filter(Boolean));
    const warn = (text) => div().pl(84).text_color(t.ansi3).child(text);
    // `main` · branch · a1b2c3d Subject · 2 days ago
    const ref = (name, s) => row(label(name), v_flex().flex_1().min_w(0)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().font_semibold().child(s.ref))
        .child(div().flex_none().text_color(t.dim).child(s.kind === "HEAD" ? (s.branch ? `on ${s.branch}` : "detached") : s.gone ? "gone" : s.kind)))
      .when(Boolean(s.sha), (el) => el.child(h_flex().gap(6).min_w(0)
        .child(div().flex_none().text_color(t.accent).child(s.sha))
        .child(div().min_w(0).truncate().text_color(t.muted).child(s.subject ?? ""))
        .child(div().flex_none().text_color(t.dim).child(s.when ?? "")))));
    const moved = (s, who) => s.gone ? `${s.ref} no longer exists: compared at ${s.used}, where it was when the review started.`
      : s.moved === null ? null
      : `${who} moved since the review started (at ${s.recorded} then${s.moved > 0 ? `, ${s.moved} commit${s.moved === 1 ? "" : "s"} since` : ""}).`;
    const project = (p) => {
      const c = this.info?.[p.name];
      const box = v_flex().gap(4).px(12).py(8).border_t(1).border_color(t.border)
        .when(this.projects.length > 1, (el) => el.child(h_flex().gap(6)
          .child(div().font_semibold().text_color(p.name === this.current ? t.foreground : t.muted).child(p.name))
          .when(p.name === this.current, (el) => el.child(div().text_color(t.dim).child("shown")))));
      if (!c) return box.child(div().text_color(t.dim).child("Asking git…"));
      if (c.error) return box.child(div().text_color(t.blocked).child(c.error));
      if (c.local) return box
        .child(div().text_color(t.muted).child("Local changes: the working tree ↔ HEAD — uncommitted changes, untracked files included."))
        .child(ref("Base", c.base))
        .when(c.base.moved !== null, (el) => el.child(warn(moved(c.base, "HEAD"))))
        .child(row(label("Repo"), div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${p.repo}${this.machine ? ` · ${this.machine}` : ""}`)));
      return box
        .child(div().text_color(t.muted).child(`${kinds(c)}: what ${c.head.ref} adds since it branched off ${c.base.ref} (git diff base...head).`))
        .child(ref("Head", c.head))
        .when(Boolean(moved(c.head, c.head.ref)), (el) => el.child(warn(moved(c.head, c.head.ref))))
        .child(ref("Base", c.base))
        .when(Boolean(moved(c.base, c.base.ref)), (el) => el.child(warn(moved(c.base, c.base.ref))))
        .child(row(label("Merge base"), div().flex_1().min_w(0).text_color(t.muted)
          .child(!c.mergeBase ? "none: the two share no history"
            : c.ahead > 0 ? `${c.mergeBase} · ${c.base.ref} has ${c.ahead} commit${c.ahead === 1 ? "" : "s"} since, not in the diff`
            : `${c.mergeBase} · = ${c.base.ref}`)))
        .when(Boolean(p.request), (el) => el.child(row(label("Request"), div().text_color(t.muted).child(p.request))))
        .child(row(label("Repo"), div().flex_1().min_w(0).truncate().text_color(t.muted).child(`${p.repo}${this.machine ? ` · ${this.machine}` : ""}`)));
    };
    return v_flex().id("info-popup").absolute().top(this.headerHeight).right(10).w(Math.max(300, Math.min(560, this.width - 20)))
      .max_h(Math.max(120, this.height * 0.7)).overflow_y_scroll().pt(8).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .text_size(12)
      .on_mouse_down_out((_e, cx) => { this.infoOpen = false; this.infoClosedAt = Date.now(); cx.notify(); })
      .on_hover((over) => this.hover("info", over))
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(h_flex().px(12).pb(8).gap(8).items_center()
        .child(v_flex().flex_1().min_w(0)
          .child(div().font_semibold().truncate().child(reviewFile(this.review)))
          .child(div().text_color(t.dim).truncate().child(`${this.dir}/.review${this.machine ? ` · ${this.machine}` : ""}`)))
        .when(Boolean(term), (el) => el.child(quiet("info-chat", "Path → chat", (cx) => { this.infoOpen = false; this.sendReviewFile(cx); }))))
      .children(this.projects.map(project));
  }

  // Every note of the review, in file-list order; a click opens it.
  notesPopup(t) {
    const order = new Map((this.files ?? []).map((f, i) => [f.path, i]));
    const pos = (n) => order.get(n.path) ?? Infinity;
    // Several projects: grouped by project, the other projects' review notes too.
    const multi = this.projects.length > 1, index = new Map(this.projects.map((p, i) => [p.name, i]));
    const group = (n) => index.get(this.ownerOf(n)) ?? Infinity, mine = (n) => this.ownerOf(n) === this.current;
    const notes = this.visible().filter((n) => !isReview(n) || !mine(n))
      .sort((a, b) => group(a) - group(b) || (mine(a) ? pos(a) - pos(b) : 0) || a.path.localeCompare(b.path) || (a.from ?? 0) - (b.from ?? 0));
    const reviewNotes = this.shown().filter(isReview), ed = this.editor?.review ? this.editor : null;
    const { button } = this.controls(t);
    return v_flex().id("notes-popup").absolute().top(this.headerHeight).left(10).w(Math.max(260, Math.min(640, this.width - 20)))
      .max_h(Math.max(120, this.height * 0.6)).overflow_y_scroll().py(4).rounded(8).bg(t.popover).border(1).border_color(t.border).shadow_md()
      .text_size(12)
      .on_mouse_down_out((_e, cx) => {
        this.notesOpen = false; this.notesClosedAt = Date.now();
        if (this.editor?.review) this.closeEditor();
        cx.notify();
      })
      .on_hover((over) => this.hover("notes", over))
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      // The change as a whole: its notes as cards, written right here.
      .child(v_flex().flex_none().px(10).pt(4).pb(8).gap(6).border_b(1).border_color(t.border)
        .child(h_flex().items_center().gap(8)
          .child(div().flex_1().text_size(11).text_color(t.dim).child(multi ? `Whole review · ${this.current}` : "Whole review"))
          .when(!ed, (el) => el.child(button("review-note-add", "Add review note", (cx) => this.openEditor({ path: REVIEW_NOTE, side: null, from: null, to: null, code: "", review: true }, cx)))))
        .children(reviewNotes.map((n, k) => this.noteCard(n, `review-${k}`, t).w_full()))
        .when(Boolean(ed), (el) => el.child(this.editorCard(ed?.note ? "Edit review note" : "New review note", t).w_full())))
      .when(!notes.length, (el) => el.child(div().px(10).py(6).text_color(t.dim).child(this.hidden.size ? "No notes on files that the filter shows." : "No notes on files yet.")))
      .children(notes.flatMap((n, k) => {
        // Another project's notes open after switching to it; its review notes stay in this list.
        const here = !mine(n) || order.has(n.path);
        // Outside the diff (the agent's note on other code, say): opens in place.
        const key = noteKey(n), open_ = !here && this.expanded.has(key);
        const open = (cx) => {
          if (isReview(n)) { this.showProject(this.ownerOf(n), cx); cx.notify(); }
          else this.goToNote(n, cx);
        };
        const where = isReview(n) ? "whole review" : n.from === null ? `${n.path} · file` : `${n.path}:${n.from}${n.to > n.from ? `-${n.to}` : ""}${n.side === 0 ? " (old)" : ""}`;
        const title = multi && (k === 0 || this.ownerOf(notes[k - 1]) !== this.ownerOf(n))
          ? [div().px(10).pt(k ? 10 : 6).pb(2).text_size(11).font_semibold().text_color(mine(n) ? t.foreground : t.muted).child(this.ownerOf(n))] : [];
        const row = h_flex().id(`notes-${k}`).flex_none().px(10).py(4).gap(8).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            if (here) open(cx);
            else { this.expanded.has(key) ? this.expanded.delete(key) : this.expanded.add(key); cx.notify(); }
          })
          .child(div().flex_none().text_size(10).text_color(colorOf(n, t)).child("●"))
          .when(Boolean(n.category), (el) => el.child(categoryTag(n.category, t, n.status === "closed")))
          .child(div().flex_none().max_w(320).truncate().text_color(here ? t.foreground : t.dim).child(where))
          .when(!here, (el) => el.child(div().flex_none().text_color(t.dim).child(open_ ? "▾ not in the diff" : "▸ not in the diff")))
          .when(!open_, (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(textOf(n).replace(/\s+/g, " "))));
        return [...title, row, ...(open_ ? [div().flex_none().px(10).pb(6).child(this.noteCard(n, `out-${k}`, t, true).w_full())] : [])];
      }));
  }

  render(cx) {
    this.giveWay();
    const t = theme(), r = this.review, term = this.terminal();
    const title = `${this.projects.length > 1 ? `${r.name} · ` : ""}${r.mode === "local" ? "Local changes · HEAD ↔ working tree" : `${r.head} → ${r.base}`}`;
    if (this.diff && (settings().dark !== false) !== this.diffDark) this.loadDiff(cx);
    const size = this.layout();
    const files = this.files ?? [], add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
    return v_flex().id("review-root").relative().size_full().bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      // Esc in a toolbar field gives the keyboard back to the pane.
      .on_key_down((e, cx) => {
        if (e.key !== "escape" || (!this.typing && !this.adder)) return;
        if (this.adder) this.closeAdder();
        this.typing = null; this.handle.focus(); cx.stop_propagation(); cx.notify();
      })
      .on_size_change((size, cx) => {
        const zoom = settings().zoom ?? 1;
        this.height = size.height / zoom; this.width = size.width / zoom;
        this.sizeOnce(cx);
        cx.notify();
      })
      .child(div().id("review-header").w_full().flex_none().border_b(1).border_color(t.border).text_size(12)
        .on_size_change((size, cx) => {
          const h = size.height / (settings().zoom ?? 1);
          if (Math.abs(h - this.headerHeight) > 0.5) { this.headerHeight = h; cx.notify(); }
        })
        .child(this.bar("header", t, [
          div().flex_none().font_semibold().child(title),
          div().flex_none().text_color(t.dim).child(`${files.length} files`),
          add > 0 && div().flex_none().text_color(t.ansi2).child(`+${add}`),
          del > 0 && div().flex_none().text_color(t.ansi1).child(`−${del}`),
          r.request && div().flex_none().max_w(240).text_color(t.muted).truncate().child(r.request),
          this.notesButton(t),
          this.filterButton(t),
          this.notesError && div().flex_none().max_w(400).text_color(t.blocked).truncate().child(this.notesError),
          this.diff?.plain && div().flex_none().text_color(t.blocked).child("No syntax colours: run scripts/fetch-bat.sh in the herdr-review repo"),
          div().flex_1(),
          this.reviewText !== null && this.infoButton(t),
          div().id("new-version").flex_none().px(8).py(2).rounded(5).cursor_pointer()
            .text_color(t.muted).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.newVersion(cx))
            .child(this.switching ? "Starting…" : "New version"),
          div().flex_none().max_w(360).text_color(t.dim).truncate().child(`${r.repo}${r.machine ? ` · ${r.machine}` : ""} · chat: ${term ? term.terminal : "none"}`),
        ].filter(Boolean))))
      .child(h_flex().id("review-body").flex_1().min_h(0).overflow_hidden()
        .on_window_mouse_move((e, cx) => {
          if (this.selecting) {
            if (e.pressed_button !== "left") { this.selecting = false; cx.notify(); }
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
        .child(this.diffView(t, size)))
      .when(this.notesOpen, (el) => el.child(this.notesPopup(t)))
      .when(this.filterOpen, (el) => el.child(this.filterPopup(t)))
      .when(this.infoOpen, (el) => el.child(this.infoPopup(t, term)))
      .when(this.projectsOpen, (el) => el.child(this.projectsPopup(t)))
      .when(Boolean(this.adder), (el) => el.child(div().id("adder").absolute().top(this.headerHeight).left(10)
        .w(Math.max(320, Math.min(480, this.width - 20))).h(Math.max(240, Math.min(600, this.height - this.headerHeight - 10)))
        .rounded(8).border(1).border_color(t.border).shadow_md().overflow_hidden()
        .on_hover((over) => this.hover("adder", over))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_scroll_wheel((_e, cx) => cx.stop_propagation())
        .child(this.adder.render())));
  }
}
