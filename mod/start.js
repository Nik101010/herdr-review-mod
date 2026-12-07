// "Start review" dialog: pick Local or two branches, then open the review:
// in this tab (the focused terminal moves below the review pane) or in a new
// tab (a shell in the repo folder below the review pane).
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { exec, props, closeOverlay, theme, spaces, panes, focused } from "herdr";
import { repoRoot, branches, currentBranch, defaultBase, verify, worktrees } from "./git.js";
import { listReviews, branchPrefix, nextReview, checkName } from "./notes.js";

// `herdr-app do` prints what a command made; run() returns nothing.
async function app(command, args) {
  for (const [k, v] of Object.entries(args)) if (v === undefined || v === null) throw new Error(`${command}: missing ${k}`);
  const flags = Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]);
  const r = await exec("herdr-app", ["do", command, ...flags]);
  let out = null;
  try { out = JSON.parse(r.stdout); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr.trim() || `${command} failed`);
  return out;
}

// tab.new reports { space, tab, terminal } but no pane: find it once the model shows it.
async function paneOf(terminal, cx) {
  for (let i = 0; i < 40; i++) {
    const p = panes().find((x) => x.terminal === terminal);
    if (p) return p.pane;
    await cx.sleep(50);
  }
  throw new Error(`No pane appeared for terminal ${terminal}.`);
}

export default class StartDialog {
  constructor(cx) {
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
    this.mode = "local";
    this.root = undefined; // undefined: looking, null: not in git
    this.branches = [];
    this.field = null; // which input has the keyboard
    this.reviews = []; // existing review files in .review/
    this.current = null; // the checked-out branch
    this.trees = []; // the repo's worktrees: [{ path, branch, label }]
    this.tree = undefined; // the reviewed worktree's folder
    this.error = "";
    this.busy = false;
    this.base = this.input("base", "base branch (A)");
    this.head = this.input("head", "head branch (B)");
    this.file = this.input("file", "");
    this.request = this.input("request", "optional, e.g. !123 or a URL");
    this.worktree = this.input("worktree", "worktree");
    cx.spawn(async (cx) => {
      try {
        this.root = await repoRoot(this.folder, this.on);
        if (this.root) {
          this.branches = await branches(this.root, this.on);
          this.base.set_value((await defaultBase(this.root, this.on, this.branches)) ?? "");
          // Labels: paths relative to the main worktree, which is "main".
          const all = await worktrees(this.root, this.on), main = all[0]?.path;
          this.trees = all.map((w, i) => ({ ...w, label: i === 0 ? "main" : w.path.startsWith(`${main}/`) ? w.path.slice(main.length + 1) : w.path }));
          const here = this.trees.find((w) => w.path === this.root) ?? this.trees[0];
          if (here) this.worktree.set_value(here.label);
          await this.pickTree(here?.path ?? this.root);
        }
      } catch (e) { this.root = null; this.error = String(e); }
      cx.notify();
    });
  }

  // The worktree named in the field, if it names one.
  namedTree() {
    return this.trees.find((w) => w.label === this.worktree.value().trim()) ?? null;
  }

  // set_value() fires no "change": a picked suggestion calls this itself.
  followTree(cx) {
    const tree = this.namedTree();
    if (tree && tree.path !== this.tree) cx.spawn(async (cx) => { await this.pickTree(tree.path); cx.notify(); });
  }

  // The reviewed worktree: its branch is the default head, its .review/ holds the files.
  async pickTree(path) {
    this.tree = path;
    this.current = await currentBranch(path, this.on);
    this.head.set_value(this.current ?? "");
    this.reviews = await listReviews(path, this.on);
  }

  input(name, placeholder) {
    const state = InputState.new({ placeholder });
    state.on("focus", (_e, cx) => { this.field = name; cx.notify(); });
    state.on("blur", (_e, cx) => { if (this.field === name) this.field = null; cx.notify(); });
    state.on("change", (_e, cx) => {
      this.error = "";
      if (name === "worktree") this.followTree(cx);
      cx.notify();
    });
    state.on("submit", (_e, cx) => this.start(cx));
    return state;
  }

  start(cx) {
    if (this.busy || !this.root || !this.tree) return;
    cx.spawn(async (cx) => {
      this.busy = true;
      this.error = "";
      cx.notify();
      try {
        let review;
        if (this.mode === "local") review = { mode: "local", base: "HEAD", head: null };
        else {
          const base = this.base.value().trim(), head = this.head.value().trim();
          if (!base || !head) throw new Error("Pick both branches.");
          if (base === head) throw new Error("Base and head are the same branch.");
          for (const ref of [base, head]) if (!(await verify(this.tree, ref, this.on))) throw new Error(`${ref} is not a branch or commit here.`);
          review = { mode: "branches", base, head };
        }
        if (this.trees.length > 1) {
          const tree = this.namedTree();
          if (!tree) throw new Error("Pick one of the worktrees.");
          if (tree.path !== this.tree) await this.pickTree(tree.path);
        }
        review.repo = this.tree;
        review.machine = this.on;
        // Empty: a new review with the next number; an existing file continues.
        const typed = this.file.value().trim();
        const named = typed ? checkName(typed) : { file: this.newFile() };
        if (named.error) throw new Error(named.error);
        review.file = named.file;
        const request = this.request.value().trim();
        if (request) review.request = request;
        const name = review.mode === "local" ? "review: local" : `review: ${review.head} → ${review.base}`;
        let tab, terminal, below;
        if (this.target === "this") {
          ({ tab, terminal, pane: below } = this.here);
        } else {
          // A plain shell: the reviewer decides which agent to start in it. It starts
          // in the dialog's repo folder, not the reviewed worktree: agents keep
          // their sessions per folder, so resuming one works as usual.
          const shell = await app("tab.new", { space: this.space.id, folder: this.root, name });
          ({ tab, terminal } = shell);
          below = await paneOf(terminal, cx);
        }
        // `opened` names the review: its pane prefixes its localStorage keys with it.
        const pane = await app("pane.split", { pane: below, direction: "down", mod: "review", props: { review, tab, terminal, opened: Date.now() } });
        await app("pane.swap", { pane: pane.pane, target: below });
        closeOverlay(props().overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
        this.busy = false;
        cx.notify();
      }
    });
  }

  // What an empty file field starts: the next review of the head branch.
  newFile() {
    const branch = this.mode === "local" ? this.current : this.head.value().trim();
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
            if (name === "worktree") this.followTree(cx);
            cx.stop_propagation(); cx.notify();
          })
          .child(b))));
  }

  treeLabel() {
    const w = this.trees.find((x) => x.label === this.worktree.value().trim());
    const others = this.trees.length - 1;
    return w ? `Worktree · ${w.branch ?? "detached"} · ${others} other${others === 1 ? "" : "s"}` : "Worktree · pick one";
  }

  // One segment of a two-way choice; `key` is the field it sets.
  choice(t, key, value, label, enabled = true) {
    const on = this[key] === value;
    return div().id(`${key}-${value}`).px(12).py(5).rounded(6).text_size(12)
      .when(on, (el) => el.bg(t.selected).text_color(t.foreground))
      .when(!on && enabled, (el) => el.cursor_pointer().text_color(t.muted).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this[key] = value; this.error = ""; cx.notify(); }))
      .when(!enabled, (el) => el.text_color(t.dim))
      .child(label);
  }

  render() {
    const t = theme(), r = this.root;
    const repo = r ? r.split("/").pop() : "";
    const ready = Boolean(r) && !this.busy;
    return v_flex().id("review-start").size_full().p(16).gap(12).bg(t.popover).text_size(13).text_color(t.foreground)
      .child(div().font_semibold().child(`Start review${repo ? ` of ${repo}` : ""}`))
      .when(r === undefined, (el) => el.child(div().text_color(t.muted).child("…")))
      .when(r === null, (el) => el.child(div().text_color(t.muted).child(`${this.folder ?? "This folder"} is not in a git repository.`)))
      .when(Boolean(r), (el) => el
        .when(this.trees.length > 1, (el) => el.child(this.textField(t, this.treeLabel(), "worktree", this.worktree, this.trees.map((w) => w.label))))
        .child(h_flex().gap(4).child(this.choice(t, "mode", "local", "Local changes")).child(this.choice(t, "mode", "branches", "Branches")))
        .when(this.mode === "local", (el) => el.child(div().text_color(t.muted)
          .child("HEAD compared with the working tree: staged, unstaged and untracked changes.")))
        .when(this.mode === "branches", (el) => el
          .child(div().text_color(t.muted).child("What B adds since it branched off A (A...B)."))
          .child(this.textField(t, "Base (A)", "base", this.base, this.branches))
          .child(this.textField(t, "Head (B)", "head", this.head, this.branches)))
        .child(this.textField(t, `Review file · empty: new ${this.newFile()}`, "file", this.file, this.reviews))
        .child(this.textField(t, "Request (MR/PR)", "request", this.request))
        .child(h_flex().gap(4).items_center()
          .child(div().text_size(11).text_color(t.muted).mr(6).child("Open in"))
          .child(this.choice(t, "target", "this", "This tab", Boolean(this.here)))
          .child(this.choice(t, "target", "new", "New tab")))
        .child(div().text_size(11).text_color(t.dim).child(this.target === "this"
          ? "Your terminal moves below the review."
          : this.here ? "A new tab with a shell in the repo folder." : "A new tab with a shell in the repo folder. (This tab needs a focused terminal.)")))
      .when(Boolean(this.error), (el) => el.child(div().text_color(t.blocked).child(this.error)))
      .child(div().flex_1())
      .child(h_flex().justify_end().items_center().gap(10)
        .child(div().text_size(11).text_color(t.dim).child(this.busy ? "opening…" : "esc cancel"))
        .child(div().id("start").h(30).px(14).flex().items_center().rounded(7).text_size(12)
          .bg(ready ? t.solid : t.raised).text_color(ready ? t.solid_foreground : t.dim)
          .when(ready, (el) => el.cursor_pointer())
          .on_click((_e, cx) => this.start(cx))
          .child("Start review")));
  }
}
