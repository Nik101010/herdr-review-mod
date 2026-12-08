// "Start review" dialog: pick one or more repos and what to compare in each,
// then open the review: in this tab (the focused terminal moves below the
// review pane) or in a new tab (a shell in the start folder below it). In a
// review pane it adds one more repo to the running review (`add`).
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, props, closeOverlay, theme, spaces, panes, focused, nextCommand, readTextFile, appHome } from "herdr";
import { repoRoot, branches, currentBranch, defaultBase, verify, worktrees } from "./git.js";
import { listReviews, branchPrefix, nextReview, checkName, projectName, readReview, parseReview, restoreReview } from "./notes.js";
import { typeKey } from "./keys.js";
import { app } from "./app.js";
import { pasteInto } from "./send.js";

// Before the instructions, when they're pasted into an agent's chat.
const INSTRUCTIONS_LEAD = "Instructions for the Herdr review mod, which I review code with. Keep them in mind for this session. " +
  "When you create a review file yourself, also save them unchanged as herdr-review-mod-instructions.md in its .review folder.";

// tab.new reports { space, tab, terminal } but no pane: find it once the model shows it.
async function paneOf(terminal, cx) {
  for (let i = 0; i < 40; i++) {
    const p = panes().find((x) => x.terminal === terminal);
    if (p) return p.pane;
    await cx.sleep(50);
  }
  throw new Error(`No pane appeared for terminal ${terminal}.`);
}

// Git repos next to `dir`: its subfolders and its siblings, relative to it.
async function nearbyRepos(dir, on) {
  const r = await exec("sh", ["-c", 'cd "$1" 2>/dev/null || exit 0; for g in */.git ../*/.git; do [ -e "$g" ] && echo "${g%/.git}"; done', "sh", dir], { on });
  const self = `../${dir.split("/").pop()}`;
  return r.stdout.split("\n").filter((p) => p && p !== self);
}

// A typed folder (relative to `dir`, absolute or ~/…) as an absolute path, or null.
async function resolveFolder(dir, path, on) {
  const r = await exec("sh", ["-c", 'cd "${1:-/}" 2>/dev/null || exit 1; p=$2; case $p in "~"|"~/"*) p="$HOME${p#\\~}";; esac; cd -- "$p" 2>/dev/null && pwd', "sh", dir ?? "", path], { on });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

// What goes into the pane's props: no dialog-only fields, no empty request.
const clean = ({ main, branch, request, ...p }) => request ? { ...p, request } : p;
const titleOf = (p) => p.mode === "local" ? `${p.name} · local` : `${p.name} · ${p.head} → ${p.base}`;

export default class StartDialog {
  // add: { folder, machine, taken (the review's projects), done(project, cx), cancel(cx) }.
  constructor(cx, add = null) {
    this.add = add;
    if (add) {
      this.folder = add.folder;
      this.on = add.machine ?? null;
      this.here = null;
      this.target = "new";
    } else {
      const f = focused();
      this.space = spaces().find((s) => s.id === f?.space) ?? spaces().find((s) => s.active);
      this.on = this.space?.machine ?? null;
      const focusedPane = panes().find((p) => p.pane === f?.pane);
      this.folder = focusedPane?.cwd || f?.cwd || this.space?.folder;
      // This tab works when a terminal pane has the keyboard; it's the default
      // when that terminal is the tab's only pane (a split only divides its pane).
      this.here = focusedPane?.terminal ? focusedPane : null;
      const alone = this.here && panes().filter((p) => p.tab === this.here.tab).length === 1;
      this.target = alone ? "this" : "new";
    }
    this.home = undefined; // the start folder: its repo's top folder, else the folder itself
    this.homeMain = null; // the start folder repo's main worktree
    this.nearby = []; // repos next to the start folder, relative to it
    this.projects = []; // repos already added to this review: [{ name, repo, mode, base, head, request, main, branch }]
    this.at = "home"; // where the review file goes when the repo isn't the start folder's: "home" | "repo"
    this.mode = "local";
    this.root = undefined; // the picked repo's top folder; undefined: looking, null: none
    this.repoSeq = 0;
    this.branches = [];
    this.field = null; // which input has the keyboard
    this.inputs = {};
    this.reviews = []; // existing review files in the review folder's .review/
    this.reviewsDir = null;
    this.restorable = null; // the picked review file's repos: { file, projects }
    this.pinned = null; // the review folder while its repos are restored from a file in it
    this.current = null; // the checked-out branch
    this.trees = []; // the repo's worktrees: [{ path, branch, label }]
    this.tree = undefined; // the reviewed worktree's folder
    this.error = "";
    this.busy = false;
    this.repo = this.input("repo", "folder of a git repository");
    this.base = this.input("base", "base branch (A)");
    this.head = this.input("head", "head branch (B)");
    this.file = this.input("file", "");
    this.request = this.input("request", "optional, e.g. !123 or a URL");
    this.worktree = this.input("worktree", "worktree");
    this.closed = false;
    if (!add) this.listen(cx); // in a review pane, the pane passes keys on
    cx.spawn(async (cx) => {
      try {
        const root = await repoRoot(this.folder, this.on);
        this.home = root ?? this.folder ?? null;
        if (root) this.homeMain = (await worktrees(root, this.on))[0]?.path ?? root;
        this.nearby = [...(root ? ["."] : []), ...(this.home ? await nearbyRepos(this.home, this.on) : [])];
        if (root && !add) { this.repo.set_value("."); await this.loadRepo(root); }
        else { this.root = null; this.repo.focus(); } // the suggestions show while it has the keyboard
        await this.syncReviews();
      } catch (e) { this.root = null; this.error = String(e); }
      cx.notify();
    });
  }

  // A repo's branches and worktrees; the worktree it's in is reviewed.
  async loadRepo(root) {
    this.root = root;
    this.branches = await branches(root, this.on);
    this.base.set_value((await defaultBase(root, this.on, this.branches)) ?? "");
    // Labels: paths relative to the main worktree, which is "main".
    const all = await worktrees(root, this.on), main = all[0]?.path;
    this.trees = all.map((w, i) => ({ ...w, label: i === 0 ? "main" : w.path.startsWith(`${main}/`) ? w.path.slice(main.length + 1) : w.path }));
    const here = this.trees.find((w) => w.path === root) ?? this.trees[0];
    this.worktree.set_value(here?.label ?? "");
    await this.pickTree(here?.path ?? root);
  }

  // set_value() fires no "change": a picked suggestion calls this itself.
  followRepo(cx) {
    const seq = ++this.repoSeq, typed = this.repo.value().trim();
    cx.spawn(async (cx) => {
      const folder = typed ? await resolveFolder(this.home, typed, this.on) : null;
      const root = folder ? await repoRoot(folder, this.on) : null;
      if (seq !== this.repoSeq || root === this.root) return;
      if (root) await this.loadRepo(root);
      else { this.root = null; this.trees = []; this.tree = undefined; }
      if (seq !== this.repoSeq) return;
      await this.syncReviews();
      cx.notify();
    });
  }

  // The worktree named in the field, if it names one.
  namedTree() {
    return this.trees.find((w) => w.label === this.worktree.value().trim()) ?? null;
  }

  followTree(cx) {
    const tree = this.namedTree();
    if (tree && tree.path !== this.tree) cx.spawn(async (cx) => { await this.pickTree(tree.path); await this.syncReviews(); cx.notify(); });
  }

  // The reviewed worktree: its branch is the default head.
  async pickTree(path) {
    this.tree = path;
    this.current = await currentBranch(path, this.on);
    this.head.set_value(this.current ?? "");
  }

  // The first repo of the review: an added one, else the one in the form.
  first() {
    return this.projects[0] ?? (this.tree ? { repo: this.tree, main: this.trees[0]?.path ?? this.root } : null);
  }

  // Whether the first repo is another repository than the start folder's
  // (worktrees of one repo are the same repository).
  elsewhere() {
    const first = this.first();
    return Boolean(first && this.home && first.main !== this.homeMain);
  }

  // Where .review/ goes: the reviewed worktree, or the start folder when the
  // review is of another repo and the reviewer keeps it there.
  dir() {
    if (this.pinned) return this.pinned;
    const first = this.first();
    if (!first) return this.home ?? null;
    return this.elsewhere() && this.at === "home" ? this.home : first.repo;
  }

  async syncReviews() {
    const dir = this.dir();
    if (this.add || dir === this.reviewsDir) return;
    this.reviewsDir = dir;
    this.reviews = dir ? await listReviews(dir, this.on) : [];
  }

  input(name, placeholder) {
    const state = InputState.new({ placeholder });
    state.on("focus", (_e, cx) => { this.field = name; cx.notify(); });
    state.on("blur", (_e, cx) => { if (this.field === name) this.field = null; cx.notify(); });
    state.on("change", (_e, cx) => {
      this.error = "";
      this.follow(name, cx);
      cx.notify();
    });
    state.on("submit", (_e, cx) => this.start(cx));
    this.inputs[name] = state;
    return state;
  }

  follow(name, cx) {
    if (name === "repo") this.followRepo(cx);
    if (name === "worktree") this.followTree(cx);
    if (name === "file") this.followFile(cx);
  }

  // An existing review file in the field: its header's repos can be restored.
  followFile(cx) {
    const file = this.file.value().trim(), dir = this.dir();
    if (this.pinned && file !== this.restored) this.pinned = null;
    if (this.restorable?.file === file) return;
    this.restorable = null;
    if (this.add || !dir || !this.reviews.includes(file)) return;
    cx.spawn(async (cx) => {
      const text = await readReview({ dir, file, machine: this.on }).catch(() => null);
      const projects = parseReview(text).projects;
      if (this.file.value().trim() !== file || !projects.length) return;
      this.restorable = { file, projects };
      cx.notify();
    });
  }

  // The picked file's repos become the review's, as its header has them;
  // the review file stays where it is.
  restore(cx) {
    const { file } = this.restorable ?? {};
    if (!file || this.busy) return;
    const dir = this.dir();
    cx.spawn(async (cx) => {
      this.busy = true;
      try {
        const { projects } = await restoreReview(`${dir}/.review/${file}`, this.on);
        for (const p of projects) p.main = (await worktrees(p.repo, this.on))[0]?.path ?? p.repo;
        this.projects = projects;
        this.pinned = dir; this.restored = file;
        this.repoSeq++;
        this.repo.set_value(""); this.request.set_value("");
        this.root = null; this.trees = []; this.tree = undefined;
        this.error = "";
      } catch (e) { this.error = String(e.message ?? e); }
      this.busy = false;
      cx.notify();
    });
  }

  // The field that has the keyboard: the review pane types into it.
  focusedInput() {
    return this.field ? this.inputs[this.field] ?? null : null;
  }

  // The keys bound to review commands reach the dialog too (keys.js).
  // Typing into a field comes first; review.close closes the dialog.
  listen(cx) {
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const name = await nextCommand();
        if (this.closed) return;
        if (!(await this.typed(name, cx)) && name === "close") closeOverlay(props().overlay);
        cx.notify();
      }
    });
  }

  // A bound letter into the field that has the keyboard; false when none typed.
  async typed(name, cx) {
    const field = this.focusedInput(), name0 = this.field;
    if (!field || !(await typeKey(name, field))) return false;
    // In case replace() reports no "change" of its own.
    this.error = "";
    this.follow(name0, cx);
    return true;
  }

  close() {
    this.closed = true;
  }

  release() {
    for (const state of Object.values(this.inputs)) state.release();
  }

  // The repo in the form, checked.
  async formProject() {
    if (!this.root || !this.tree) throw new Error(this.repo.value().trim() ? "That folder is not in a git repository." : "Pick a repository.");
    if (this.trees.length > 1) {
      const tree = this.namedTree();
      if (!tree) throw new Error("Pick one of the worktrees.");
      if (tree.path !== this.tree) await this.pickTree(tree.path);
    }
    const taken = [...this.projects, ...(this.add?.taken ?? [])];
    if (taken.some((p) => p.repo === this.tree)) throw new Error("This repository is in the review already.");
    const project = { name: projectName(this.tree, taken), repo: this.tree, main: this.trees[0]?.path ?? this.root, branch: this.current };
    if (this.mode === "local") Object.assign(project, { mode: "local", base: "HEAD", head: null });
    else {
      const base = this.base.value().trim(), head = this.head.value().trim();
      if (!base || !head) throw new Error("Pick both branches.");
      if (base === head) throw new Error("Base and head are the same branch.");
      for (const ref of [base, head]) if (!(await verify(this.tree, ref, this.on))) throw new Error(`${ref} is not a branch or commit here.`);
      Object.assign(project, { mode: "branches", base, head });
    }
    const request = this.request.value().trim();
    if (request) project.request = request;
    return project;
  }

  // The form's repo joins the list; the form is free for the next one.
  addAnother(cx) {
    if (this.busy) return;
    cx.spawn(async (cx) => {
      try {
        this.projects.push(await this.formProject());
        this.repoSeq++;
        this.repo.set_value(""); this.request.set_value("");
        this.root = null; this.trees = []; this.tree = undefined;
        this.error = "";
        await this.syncReviews();
      } catch (e) { this.error = String(e.message ?? e); }
      cx.notify();
    });
  }

  start(cx) {
    if (this.busy) return;
    cx.spawn(async (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      try {
        // An empty form adds nothing when repos are listed already.
        const list = [...this.projects];
        if (this.repo.value().trim() || !list.length) list.push(await this.formProject());
        if (this.add) { this.add.done(clean(list[0]), cx); return; }
        const review = { dir: this.dir(), machine: this.on, projects: list.map(clean) };
        // Empty: a new review with the next number; an existing file continues.
        const typed = this.file.value().trim();
        const named = typed ? checkName(typed) : { file: this.newFile() };
        if (named.error) throw new Error(named.error);
        review.file = named.file;
        const one = list.length === 1 ? list[0] : null;
        const name = !one ? `review: ${list.map((p) => p.name).join(", ")}` : one.mode === "local" ? "review: local" : `review: ${one.head} → ${one.base}`;
        let tab, terminal, below;
        if (this.target === "this") {
          ({ tab, terminal, pane: below } = this.here);
        } else {
          // A plain shell: the reviewer decides which agent to start in it. It starts
          // in the start folder, not the reviewed worktree: agents keep their
          // sessions per folder, so resuming one works as usual.
          const shell = await app("tab.new", { space: this.space.id, folder: this.home ?? list[0].repo, name });
          ({ tab, terminal } = shell);
          below = await paneOf(terminal, cx);
        }
        // `opened` names the review: its pane prefixes its localStorage keys with it.
        const opened = Date.now();
        const pane = await app("pane.split", { pane: below, direction: "down", mod: "review", props: { review, tab, terminal, opened } });
        try { localStorage.setItem(`${opened}:pane`, pane.pane); } catch {}
        await app("pane.swap", { pane: pane.pane, target: below });
        closeOverlay(props().overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
        cx.notify();
      }
      this.busy = false;
    });
  }

  // The agent instructions into the focused terminal's chat, e.g. for an agent
  // on another machine that is to prepare or open reviews itself.
  sendInstructions(cx) {
    if (!this.here || this.busy) return;
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${appHome()}/mods/review/instructions.md`);
        if (text === null) throw new Error("The mod's instructions.md is missing.");
        await pasteInto(this.here.terminal, `${INSTRUCTIONS_LEAD}\n\n${text.trim()}\n`, cx);
        closeOverlay(props().overlay);
      } catch (e) { this.error = String(e.message ?? e); cx.notify(); }
    });
  }

  // What an empty file field starts: the next review of the first repo's head branch.
  newFile() {
    const p = this.projects[0];
    const branch = p ? (p.mode === "local" ? p.branch : p.head) : this.mode === "local" ? this.current : this.head.value().trim();
    return nextReview(branchPrefix(branch), this.reviews);
  }

  // A field holding one of the options offers all the others.
  suggestions(state, options) {
    const typed = state.value().trim().toLowerCase();
    const exact = options.some((b) => b.toLowerCase() === typed);
    return options.filter((b) => (exact || b.toLowerCase().includes(typed)) && b !== state.value()).slice(0, 8);
  }

  textField(t, label, name, state, options = []) {
    const open = this.field === name;
    return v_flex().gap(4)
      .child(div().text_size(11).text_color(t.muted).child(label))
      .child(Input.new(state).h(32).px(10).items_center().rounded(6).border(1)
        .border_color(open ? t.accent : t.input).bg(t.background).text_color(t.foreground))
      .when(open, (el) => el.children(this.suggestions(state, options).map((b, i) =>
        div().id(`${name}-s-${i}`).px(10).py(3).rounded(5).text_size(12).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          // Pick on press: a click would land after the input's blur hides the list.
          .on_mouse_down("left", (_e, cx) => {
            state.set_value(b);
            this.follow(name, cx);
            cx.stop_propagation(); cx.notify();
          })
          .child(b))));
  }

  treeLabel() {
    const w = this.trees.find((x) => x.label === this.worktree.value().trim());
    const others = this.trees.length - 1;
    return w ? `Worktree · ${w.branch ?? "detached"} · ${others} other${others === 1 ? "" : "s"}` : "Worktree · pick one";
  }

  repoLabel() {
    if (this.root) return `Repository · ${this.root}`;
    if (this.root === undefined) return "Repository · …";
    return this.repo.value().trim() ? "Repository · not a git repository" : "Repository · pick one";
  }

  // One segment of a two-way choice; `key` is the field it sets.
  choice(t, key, value, label, enabled = true) {
    const on = this[key] === value;
    return div().id(`${key}-${value}`).px(12).py(5).rounded(6).text_size(12)
      .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(!on && enabled, (el) => el.cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          this[key] = value; this.error = "";
          if (key === "at") cx.spawn(async (cx) => { await this.syncReviews(); cx.notify(); });
          cx.notify();
        }))
      .when(!enabled, (el) => el.text_color(t.dim))
      .child(label);
  }

  // The repos added so far, each removable.
  projectList(t) {
    return v_flex().gap(2)
      .child(div().text_size(11).text_color(t.muted).child("Repositories"))
      .children(this.projects.map((p, i) => h_flex().gap(8).px(10).py(4).rounded(6).bg(t.surface).items_center()
        .child(div().flex_1().min_w(0).truncate().child(titleOf(p)))
        .child(div().id(`project-del-${i}`).px(6).rounded(5).cursor_pointer().text_color(t.dim).hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            this.projects.splice(i, 1);
            this.pinned = null;
            cx.spawn(async (cx) => { await this.syncReviews(); cx.notify(); });
            cx.notify();
          })
          .child("✕"))));
  }

  // Where the review file goes, when that's a choice.
  location(t) {
    const home = this.home?.split("/").pop(), first = this.first(), repo = this.projects[0]?.name ?? first?.repo.split("/").pop();
    return v_flex().gap(4)
      .child(h_flex().gap(4).items_center()
        .child(div().text_size(11).text_color(t.muted).mr(6).child("Review file in"))
        .child(this.choice(t, "at", "home", `Start folder · ${home}`))
        .child(this.choice(t, "at", "repo", `Repository · ${repo}`)))
      .child(div().text_size(11).text_color(t.dim).truncate().child(`${this.dir()}/.review/`));
  }

  render() {
    const t = theme(), r = this.root, add = this.add;
    const ready = (Boolean(r) || this.projects.length > 0) && !this.busy;
    const form = v_flex().gap(12)
      .child(this.textField(t, this.repoLabel(), "repo", this.repo, this.nearby))
      .when(Boolean(r), (el) => el
        .when(this.trees.length > 1, (el) => el.child(this.textField(t, this.treeLabel(), "worktree", this.worktree, this.trees.map((w) => w.label))))
        .child(h_flex().gap(4).child(this.choice(t, "mode", "local", "Local changes")).child(this.choice(t, "mode", "branches", "Branches")))
        .when(this.mode === "local", (el) => el.child(div().text_color(t.muted)
          .child("HEAD compared with the working tree: staged, unstaged and untracked changes.")))
        .when(this.mode === "branches", (el) => el
          .child(div().text_color(t.muted).child("What B adds since it branched off A (A...B)."))
          .child(this.textField(t, "Base (A)", "base", this.base, this.branches))
          .child(this.textField(t, "Head (B)", "head", this.head, this.branches)))
        .child(this.textField(t, "Request (MR/PR)", "request", this.request)));
    const button = (id, label, action) => div().id(id).h(30).px(14).flex().items_center().rounded(7).text_size(12)
      .bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.dim)
      .when(ready, (el) => el.cursor_pointer())
      .on_click((_e, cx) => action(cx))
      .child(label);
    return v_flex().id("review-start").size_full().p(16).gap(12).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().font_semibold().child(add ? "Add a repository to the review" : "Start review"))
        // For agents that start reviews themselves: they need the format first.
        .when(!add && Boolean(this.here), (el) => el.child(div().id("send-instructions").px(8).py(2).rounded(5).text_size(12)
          .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.sendInstructions(cx))
          .child("Agent instructions → chat"))))
      .child(v_flex().id("start-fields").flex_1().min_h(0).overflow_y_scroll().gap(12)
        .when(this.home === undefined, (el) => el.child(div().text_color(t.muted).child("…")))
        .when(this.home !== undefined, (el) => el
          .when(this.projects.length > 0, (el) => el.child(this.projectList(t)))
          .child(form)
          .when(!add && Boolean(r), (el) => el.child(div().id("add-another").text_size(12).text_color(t.muted).cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .on_click((_e, cx) => this.addAnother(cx))
            .child("+ Add another repository")))
          // A folder with review files but no repo still offers them to restore.
          .when(!add && (Boolean(r) || this.projects.length > 0 || this.reviews.length > 0), (el) => el
            .when(this.elsewhere() && !this.pinned, (el) => el.child(this.location(t)))
            .child(this.textField(t, `Review file · empty: new ${this.newFile()}`, "file", this.file, this.reviews))
            .when(Boolean(this.restorable) && this.pinned === null, (el) => el.child(div().id("restore").text_size(12).text_color(t.muted).cursor_pointer()
              .hover((s) => s.text_color(t.foreground))
              .on_click((_e, cx) => this.restore(cx))
              .child(`↺ Restore its repositories: ${this.restorable.projects.map(titleOf).join(", ")}`)))
            .child(h_flex().gap(4).items_center()
              .child(div().text_size(11).text_color(t.muted).mr(6).child("Open in"))
              .child(this.choice(t, "target", "this", "This tab", Boolean(this.here)))
              .child(this.choice(t, "target", "new", "New tab")))
            .child(div().text_size(11).text_color(t.dim).child(this.target === "this"
              ? "Your terminal moves below the review."
              : this.here ? "A new tab with a shell in the start folder." : "A new tab with a shell in the start folder. (This tab needs a focused terminal.)"))))
        .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error))))
      .child(h_flex().justify_end().items_center().gap(10)
        .child(div().text_size(11).text_color(t.dim).child(this.busy ? (add ? "adding…" : "opening…") : "esc cancel"))
        .when(Boolean(add), (el) => el.child(div().id("add-cancel").px(8).py(4).rounded(6).cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => add.cancel(cx)).child("Cancel")))
        .child(add ? button("add", "Add repository", (cx) => this.start(cx)) : button("start", "Start review", (cx) => this.start(cx))));
  }
}
