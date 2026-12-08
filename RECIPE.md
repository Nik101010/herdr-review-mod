# Review

A tab for reviewing a code change with an agent. On top, one mod pane holds
the changed files and a side-by-side diff with syntax colours. Below it is the
agent's terminal (Claude, another agent or a plain shell). Line references are
pasted into that chat. The reviewer's notes go to a Markdown file in
`.review/`, which the agent turns into comments and posts. One review can
span several repos, shown one at a time.

![Review](preview.png)

## What you see

**Start dialog** (palette entry *Start review*). An overlay dialog, 480×640,
on `t.popover`, 13px text, 16px padding. From top to bottom:

- Title *Start review*; at its right a muted *Agent instructions → chat*
  (only when a terminal pane has the keyboard) that pastes the instructions
  into that terminal.
- The repos added so far (only after *+ Add another repository*), one row
  each, `name · head → base` with ✕.
- *Repository · `<top folder>`*: a folder relative to the start folder
  (`.`, `api`, `../web`), absolute or `~/…`. Suggests `.` and the git repos
  among the start folder's subfolders and siblings.
- *Worktree* field, only when the repo has more than one. The main worktree is
  labelled `main`, the others by their path relative to it.
- A two-way choice *Local changes | Branches*, with one muted line explaining
  it.
- *Base (A)* and *Head (B)* fields with branch suggestions (only for
  Branches).
- *Request (MR/PR)*.
- A muted *+ Add another repository* link.
- *Review file in: Start folder · `<name>` | Repository · `<name>`*, with
  the `.review/` path in dim text, only when the first repo isn't the start
  folder's repository.
- *Review file · empty: new `<name>`*, suggesting the files in `.review/`
  (shown also in a folder outside git that has review files). For an
  existing file whose header names repos, a muted *↺ Restore its
  repositories: …* link takes them into the list.
- *Open in*: *This tab | New tab*, with one dim line about what happens.
- An error line in `t.blocked`.
- Bottom right: *esc cancel* and a solid *Start review* button.

A field's suggestions list up to 8 options under it while it has focus. A
field that holds exactly one option lists all the others.

**Review pane**, top to bottom:

1. **Header**, one 30px line of 12px text:
   - the title, semibold (`<head> → <base>` or *Local changes · HEAD ↔
     working tree*);
   - `N files`, a green `+add` and a red `−del`;
   - the request;
   - the notes button `Notes ● n | ● n | ● n`:
     - dots coloured `accent` (note), `ansi3` (drafted), `ansi2` (posted),
       plus `ansi1` (discarded) when there are any;
     - `Hints ● open[/total]` in `ansi5`;
   - a 14px sliders icon (`mod/filter.svg`, `svg("mods/review/filter.svg")`).
     It turns accent-coloured with `n hidden` while the status filter hides
     something;
   - a spacer;
   - *Review file: `<file>` → chat* and *New version*;
   - dim `repo · chat: <terminal>`.

   A `⋯` at the right end wraps the line onto several lines (it turns into
   `⌃`). The diff toolbar has the same toggle.
2. **Body**, a row:
   - **File list**, 12% of the width, on `t.surface`:
     - a 30px project switcher on top: the shown project's name, semibold,
       `n/m` and ▾. Its list (absolute, under it) has a row per project and
       *+ Add repository*, which shows the start dialog's repo form over the
       pane;
     - a 30px filter field;
     - a folder tree with 22px rows at 12px. Folders have ▾/▸. Files show
       a kind letter (A/U `ansi2`, M/T `ansi3`, D `ansi1`), the name, one
       `● n` per note status and one for open hints, then `+n` and `−n`;
     - the selected file is on `t.selected`;
     - at the end, *Notes outside this diff*.
   - A 6px divider with a 1px line.
   - **Diff area:**
     - **Toolbar**, 30px with 12px UI font:
       - the path;
       - a *Diff | File* segment;
       - *File note* (or *File notes n*, coloured by the least advanced
         status, purple for open hints only);
       - *→ chat*;
       - `Changes n ↑ ↓`, `Notes n ↑ ↓`;
       - a 120px *Search* field with a `current/total` counter and `↑ ↓`;
       - a 64px *Line* field.
     - **Rows:** old and new columns in the code font at the app font size.
       Rows are `ceil(size·1.8)` px tall. Each column starts with a gutter: a
       3px status bar, a 9px note count and the line number.
       - Removed lines are tinted `ansi1+"26"`, added ones `ansi2+"26"`.
       - A side without a line shows a filler on `raised+"60"`.
       - Selected lines are on `t.selection`.
       - Search matches are on `ansi3+"55"`.
       - Each column has its own 4px horizontal position bar at the bottom.
     - **Selection bar** at the bottom of the selected side, as a popover
       card: `path:A-B`, *Send to chat*, *Add note* and ✕. The cards of the
       selected lines' notes sit above it.
3. **Notes list** (header click), a popover under the header, 260–640px wide
   and at most 60% of the height:
   - *Whole review*: review-note cards and *Add review note*;
   - then one row per note: ● (or ◆ for a hint) in its status colour,
     `path:line`, and the start of its text.

**Note card:**
- the status in its colour, the place, *→ chat*;
- for notes: *Edit*, *Discard* (or *Restore*), *Delete*;
- for open hints: *Agree*, *Done*, *Dismiss*; for closed ones: *Reopen*;
- the text, `remote:` if set, and the Comment under a rule.

**Editor card:** a textarea with *⌘↩ save · Esc cancel*, *Cancel* and *Save*.

## How it behaves

**Start dialog**

- The repo is the focused pane's folder. The space may be on another machine.
- *This tab* is the default when the focused terminal is its tab's only pane.
  It needs a focused terminal: the review splits that pane and swaps itself
  on top, and the tab keeps its name.
- *New tab* starts a plain shell, no agent, in the start folder,
  even when another worktree is reviewed: agents resume sessions per folder.
  The tab is named `review: <head> → <base>` or `review: local`.
- An empty file field starts `<branch>-NN-01.md` with the next review number.
- On open, the pane resizes the split once so the chat gets 28% of the tab.

**Diff**

- **Local** compares HEAD with the working tree: staged, unstaged and
  untracked changes. **Branches** compares `merge-base(A,B)` with B.
- The pane refreshes when the repo changes. A remote machine is polled every
  10 s.
- Both columns are one virtual list, so they scroll together vertically.
  Horizontal scroll (trackpad or Shift+wheel) moves only the column under the
  pointer.
- Dividers drag. Dropped within 12px of an edge, a part collapses to 0.
  Double-clicking a divider resets it.

**Selecting and sending**

- Press selects a line on that side. Drag extends the selection, and so does
  Shift-press.
- *Send to chat* pastes `path:N ` or `path:A-B` plus a fenced code block, with
  ` (old)` for the old side. It pastes and never submits: the chat terminal is
  focused and keeps the focus.
- A note's *→ chat* pastes ``Note .review/<file> › <heading> ("<start>…")``,
  or ``Hint …`` for a hint.

**Toolbar**

- *File* shows the whole new file, keeping the green tint on changed lines.
  The view stays on the same line when switching.
- *Changes ↑↓* and *Notes ↑↓* jump within the file. Note jumps stop at hints
  too.
- *Search* is case-insensitive. Matches may span colours. Enter or ↓ goes to
  the next hit and selects its line.
- *Line* takes `120` (new side) or `o120` (old side).

**Notes**

- Statuses: `note` (blue, written by the mod), `drafted` (yellow, the agent
  wrote a Comment), `posted` (green), `discarded` (red, from the mod or the
  agent).
- A line marker shows the least advanced status. Hints rank after notes.
- Hints are written by the agent: `- kind: hint`, open/done/dismissed, shown
  in `ansi5`; done fades to `ansi5+"70"`, dismissed is dim.
  - *Agree* opens a note editor prefilled with the hint's text. Saving it sets
    the hint `done`.
- Review notes have the heading `## (review)` and are written in the notes
  list.
- The review file is re-read whenever it changes, so the agent's edits show
  up.
- In the editor, Enter breaks the line, ⌘↩ saves and Esc cancels.

**Keys:** the pane is focusable (`pane.go`, or a click on a line or file).
The mod binds no keys. The person binds its actions in `keys.json` under
`"mod:review"`, e.g. `"d": "review.next_change"`:
- `next_change`/`prev_change`, `next_note`/`prev_note`;
- `next_file`/`prev_file`;
- `add_note`, `add_file_note`;
- `send`, `review_file`;
- `search`, `filter`, `line`, `toggle_view`, `notes`;
- `close` (one level per press).

While a text field or the editor has the keyboard, a bound plain or shift
letter is typed into it instead of running its action.

**Status filter:** the sliders icon opens a 220px popover. It has ☑/☐ rows
with a coloured ● per note status and a ◆ per hint status, plus *Show all*.
Hidden statuses leave the notes list, the file list dots, the diff markers
and cards, and note jumps. The header counts dim them.

New panes start from the default, which hides `posted`, `discarded` and
done/dismissed hints. *Save as default* stores the current choice with
`setShared("review.hidden", [...])`, *Reset default* clears it again
(`null`), and *Reset* puts the pane back on the default. A pane's own choice
lives in its `localStorage`.

**New version** starts the same name with the next version in the same
pane (the version is the last two-digit number, so `<branch>-NN-<v+1>.md` or
an agent's `<name>-<v+1>.md`), with the current SHAs and the previous request.

## Built from

- `mod.json`:
  - `place: "none"`;
  - the overlay `{ kind: "dialog", width: 480, height: 640 }`;
  - the palette entry `mod.open {name: "review"}`.
- `mod.json` also says `"focusable": true`. The pane holds a
  `cx.focus_handle()` on its root (`track_focus`) and reads `nextCommand()`
  in a loop.
- `mod.json` declares a link handler for `.review/<name>.md` file links;
  `link.js` exports `handleLink`.
- `main.js`: with `props().review` it renders the pane; with `props().open`
  (a target: review file plus `?project=…&path=…&line=…`, see SPEC.md) it
  restores the review from the file's header first; otherwise the start
  dialog.
- `mod/open`: a shell script for local agents. It focuses `$HC_TERMINAL_ID`'s
  pane, reads its id and tab from `herdr-app status`, then splits and swaps
  like the dialog.
- Pane props: `{ review: { dir, machine, file, projects: [{ name, repo,
  mode, base, head, request }] }, tab, terminal, opened }`. Copies of a mod
  share one `localStorage`, so the pane prefixes its keys (`file`,
  `request`, `sized`, `hidden`, `project`, `entry`, `pane`) with `opened`.
- The review file's header is the list of projects: one repo as top-level
  `- repo:` lines, several as `- project: <name>` blocks. Notes of a
  several-repo review carry `- project:`.
- Commands:
  - The dialog runs `tab.new`, `pane.split {mod: "review", props}` and
    `pane.swap {target}` through `exec("herdr-app", ["do", …])`, because
    `run()` returns no ids. `tab.new` reports no pane, so it is found in
    `panes()` by terminal.
  - The pane uses `run("pane.resize")`, `run("pane.focus", {terminal})` and
    `run("terminal.paste")`.
- herdr functions:
  - `exec` with `on` for git on the repo's machine;
  - `readTextFile`, `appHome`, `watchFolder`, `panes`, `spaces`, `focused`,
    `settings`, `theme`, `window`, `closeOverlay`.
- Programs:
  - `git`, read-only except for appending to `.git/info/exclude`;
  - `pbcopy`/`pbpaste` with `LC_ALL=en_US.UTF-8`;
  - a pinned `bat` 0.27 in `mod/bin/`, run as
    `env COLORTERM=truecolor bat --color=always --style=plain --theme=…`.
    The theme is Monokai Extended in dark mode and GitHub in light mode. The
    ANSI output is parsed into spans.
- Files:
  - the review file `<dir>/.review/<name>.md` (the repo or the start folder);
  - `mod/instructions.md`, copied to
    `<dir>/.review/herdr-review-mod-instructions.md` on open;
  - temporary files for bat in `<appHome>/.review-tmp/`.
- gpui-base: `v_virtual_list`, `VirtualListScrollHandle`, `Scrollbar`,
  `Input`, `Textarea`.

## Watch out

- **The folder must be installed as `mods/review`.** The dialog splits with
  `mod: "review"`, and the pane finds itself in `panes()` by that name.
- **Pasting** goes through the clipboard. `hc send` presses Enter and there is
  no "type text" command. The old clipboard text is put back after 400ms;
  non-text clipboard content is lost. Without the UTF-8 locale, `›` arrives
  as `‚Ä∫`.
- **Row hit-testing:**
  - Positions are element-relative and must be divided by `settings().zoom`.
  - Use `content/n` as the row height only while the list scrolls. Otherwise
    use `round(rowHeight·zoom)/zoom`: a short list reports the viewport
    height as its content height.
- **Inputs and handlers:**
  - `set_value()` fires no `change` event, so a picked suggestion must update
    the dialog itself.
  - Pick suggestions on mouse down: the input's blur hides the list before a
    click lands.
  - The textarea reports Enter as `submit` after breaking the line. Save only
    when `secondary` (⌘) is set.
  - Handlers inside virtual-list rows don't fire. Use the list's own handlers
    (`on_mouse_down` with `local_position`).
- **Herdr's key bindings win over text fields.** Single-letter bindings need
  the mod to type the letter itself while a field has the keyboard. Track
  focus with the states' `focus`/`blur` events, look the key up in
  `keys.json` and call `state.replace(char)`.
- **`localStorage` is shared between copies of the mod**, even with
  different props. Without a per-review prefix, a new review picks up another
  review's file and filter.
- **A mod doesn't learn its pane's id**, and `herdr-app` can't list panes.
  Openers record the id from `pane.split`'s output; otherwise the only
  review pane in the tab is the pane's own. A review opened by target
  replaces the tab's review: it sets shared `review.latest` only after its
  first measurement (its height then is the chat's), and older panes close
  themselves.
- **Open panes don't hot-reload mod code.** Test in a freshly opened review.
- **Platform:** `exec` has no stdin, so file contents go through a temporary
  file. Mods may write only under Herdr's home. bat runs on the Mac even for
  remote repos.
- **The agent instructions** cover only the file format, never comment style
  or host tooling. There is no code-host integration at all.
- **Limits:** a maximum number of files in the list (`MAX_FILES`, with a
  "Showing the first …" note). Binary files show no diff.

## Done when

- *Start review* in a repo with local changes opens a review in this tab,
  with the terminal below at about 28% height.
- The file list shows the changes with kind and counts. The first file opens
  with syntax colours on both sides, and removed/added lines are tinted.
- Pressing line 10 and dragging to 14 selects those lines. *Send to chat*
  pastes `path:10-14` and a code block into the terminal without pressing
  Enter, and the clipboard is restored.
- *Add note*, typing two lines and ⌘↩ writes a `## path:10-14` section with
  `status: note` to `.review/<file>`. The gutter and file list show a blue
  dot.
- Changing that section's status to `drafted` in an editor turns the markers
  yellow within a second.
- A section with `- kind: hint` shows purple. *Agree* → save leaves a new note
  and sets the hint `done`.
- *File* shows the whole file. Searching a word highlights it, and Enter
  jumps between hits.
- In a terminal in the review's folder, `~/.config/herdr-app/mods/review/open
  '.review/<file>?path=<file>&line=3'` opens the review above it with line 3
  selected; running it again with `?notes=open` replaces that pane, and the
  chat keeps about 28%. In a personal layout, Cmd-clicking the same target as a
  `file://` URL in a terminal does the same.
- With `"mod:review": {"d": "review.next_change", "n": "review.add_note"}`
  in keys.json, clicking a line and pressing `d` jumps to the next change.
  `n` opens the editor, and typing `d` and `n` in it inserts the letters.
- Started from a folder holding two repos, with *+ Add another repository*,
  the review file lands in that folder's `.review/` with two `- project:`
  blocks. The switcher shows the second repo's files; a note there gets
  `- project:`, and picking it in the notes list from the first repo
  switches back to it.
- In a narrow pane, `⋯` wraps the header and toolbar so every button is
  reachable.
