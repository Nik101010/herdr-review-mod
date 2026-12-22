# herdr-review — Spec

A Herdr mod for reviewing code changes side by side with an agent (mostly
Claude) in the same tab. The mod also hands the agent instructions for the
review file format.

Status: built step by step (see git history). Open technical risks are listed at the end.

## Goals

- Review either **local changes** or **two branches** without leaving Herdr.
- See every changed file; open one in a side-by-side old/new view with
  highlighted changes and syntax highlighting on both sides.
- Talk about the diff with an agent in a terminal below the diff; push
  references to lines or code blocks into the chat with a click.
- Attach notes to lines. Notes are stored in a Markdown review file that the
  agent later turns into final comments and posts.

## Non-goals

- No code-host integration in the mod (no `gh`, `glab`, PR fetching).
  PRs are checked out locally before reviewing; posting is done by the agent
  with whatever tooling the machine has.
- No rules about comment wording. Tone and conventions are the concrete
  project's business; the agent instructions only specify the formats and
  the mod's behaviour, never the agent's workflow.
- No keys bound by the mod: the person binds its actions in keys.json (see Keys).
- No remembered sizes across reviews.

## Diff modes

| Mode     | Old side                   | New side                                       |
|----------|----------------------------|------------------------------------------------|
| Local    | `HEAD`                     | working tree (staged + unstaged + untracked)   |
| Branches | `git merge-base A B`       | `B` (i.e. `git diff A...B`)                    |

Two-dot (`A..B`) is not offered in v1.

## Starting a review

- Palette entry **Start review** (declared in `mod.json` `palette`).
- **Agent instructions → chat** (top right, when a terminal pane has the
  keyboard): pastes a lead line and `mod/instructions.md` into that terminal
  (pasted, not sent) and closes the dialog. For agents that start reviews
  themselves, e.g. on another machine, where the mod hasn't copied the
  instructions yet. A palette entry of its own isn't possible: entries call
  `mod.open` without props, and mod commands reach only shown copies.
- Opens a dialog: choose *Local* or *Branches* (pick base A and head B).
  The space may be on another machine (`exec(..., { on: space.machine })`).
- **Start folder:** the focused pane's cwd (as the shipped mods do), or its
  repo's top folder when it's in git. It needn't be a repo, e.g. a folder
  holding the repos of a feature.
- **Repository:** the repo to review, as a folder: relative to the start
  folder, absolute, or `~/…`. Defaults to `.` when the start folder is a
  repo; suggestions list `.`, the start folder's repos (`api`) and its
  sibling repos (`../web`). The label shows the repo's top folder, or that
  the folder isn't in git.
- **Several repos** (a feature that spans repos): *+ Add another repository*
  checks the form and moves its repo into a list above it (each with ✕);
  the form is then free for the next one. *Start review* takes the list plus
  the form when it names a repo. Each repo has its own worktree, mode,
  branches and request. Its project name is its folder's name (`-2`, … when
  taken).
- **Review file in** (shown when the first repo is another repository than
  the start folder's; worktrees of one repo count as the same):
  *Start folder* (default) or *Repository*. Otherwise the file goes into the
  reviewed worktree. The path of the `.review/` folder is shown below.
- **Worktree** (shown when the repo has more than one): which worktree is
  reviewed. Defaults to the focused folder's; suggestions list the others by
  path relative to the main worktree (e.g. `.claude/worktrees/<name>`), the
  main one as `main`. Picking one makes its branch the default head and lists
  its `.review/`. The review's `repo` is the worktree's folder: local mode
  compares its HEAD with its working tree, the review file is saved in it
  (unless it goes to the start folder), while *New tab* still starts the
  shell in the start folder (agents such as Claude keep sessions per folder,
  so resume keeps working). Useful when the chat runs in the main worktree
  while the agent works in another one.
- **Review file** (optional): the file the notes go to. Suggestions list the
  existing files in `.review/` (picking one continues it); left empty, a new
  file with the next number is started (see Review file → Naming). A start
  folder outside git that has review files shows this field too.
- **Restore** (an existing file whose header names repos): *↺ Restore its
  repositories* below the field replaces the dialog's repos with the
  header's (each checked: still a git repo, branches or the commits recorded
  for them still there) and empties the form. The review file stays in the
  folder it was found in; removing a repo or picking another file ends that.
- **Request** (optional): free text such as an MR/PR number or URL, written to
  the review file's header as `- request:` (once: reopening the pane doesn't
  overwrite a later change by the agent).
- **Open in** *This tab* or *New tab*. *This tab* needs a focused terminal
  pane and is the default when it is the tab's only pane (a split only divides
  that pane); otherwise *New tab* is the default.
  - This tab: keep the tab's title, split the focused terminal's pane with the
    review mod, swap so the review is on top. The terminal (and whatever runs
    in it) becomes the chat area.
  - New tab: `tab.new { space, folder: start folder, name }` starts a **plain
    shell** there (no agent is started automatically), then split and
    swap the same way. `tab.new` reports no pane id; the dialog finds it via
    the terminal in `panes()`.
  - Commands go through `herdr-app do` (it prints ids; `run()` returns nothing).
  - Review pane props: `{ review: { dir, machine, file, projects: [{ name,
    repo, mode, base, head, request, at }] }, tab, terminal, opened }`
    (`at`: the commits the header recorded, restored reviews only); `dir` is
    the folder whose `.review/` holds the file. Panes from before projects
    have `{ mode, base, head, repo, machine, file, request }`: one project,
    `dir` = `repo`.
  - The review pane resizes the split once so the chat gets the default
    height (see Sizes). Verified working.
- Tab name: `review: <head> → <base>` or `review: local`; with several repos
  `review: <name>, <name>`.
- Paths sent to the chat are relative to the chat terminal's folder: when
  that is outside the reviewed worktree (e.g. the main worktree), they start
  with the worktree's relative path, else its absolute path.
- References are sent to the tab's start terminal, else its first terminal —
  whatever runs there (Claude, another agent, a shell).
- Several reviews can run in parallel as separate tabs. Closing the review
  pane ends the review session; the review file stays.

## Layout

```
┌ review: feature/login → main ─────────────────────────────────────┐
│┌─────────────────────────────────────────────────────────────────┐│
││ files        │ old                     │ new                     ││  review mod pane
││              │                         │                         ││
│└─────────────────────────────────────────────────────────────────┘│
│┌─────────────────────────────────────────────────────────────────┐│
││ terminal (shell, Claude, …)                                     ││  terminal pane
│└─────────────────────────────────────────────────────────────────┘│
└───────────────────────────────────────────────────────────────────┘
```

- File list and diff are **one mod pane** with an internal split, so they stay
  together under zoom/close/move. The agent terminal is a regular Herdr pane
  below it.

### Sizes

| Part            | Default                     | Resized by                  |
|-----------------|-----------------------------|-----------------------------|
| File list       | ~12 % of the pane width     | mod-internal drag handle    |
| Old / new       | 50:50 of the remaining width| mod-internal drag handle    |
| Agent chat      | ~28 % of the tab height     | Herdr split (native drag)   |
| Diff area       | ~72 % of the tab height     | Herdr split (native drag)   |

- Every new review starts with these defaults; changes live only in that tab.
- Mod-internal parts (file list, old side, new side) can be dragged to **0**;
  a divider dropped within 12 px of an edge snaps there. The divider (6 px
  grab area, 1 px line) stays visible to drag them back; double-click it to
  restore the default.
- Herdr split: dragged natively; `pane.zoom` gives the whole tab to either
  pane. Herdr shrinks a pane down to its header (verified, fine); zoom hides it fully.
- Drags use `on_window_mouse_move` / `on_window_mouse_up` so they keep
  tracking outside the handle.

## Projects

A review of several repos shows one at a time in the same pane, with one
review file and one chat.

- **Switcher** above the file filter: the shown project's name, `n/m` with
  several. A click lists the projects (name, `head → base` or local changes,
  count of visible open notes) and *+ Add repository*.
- Picking a project shows its files and diff; the header names it
  (`api · feature/login → main`) with its request. The choice outlives
  reloads.
- *+ Add repository* opens the start dialog's repo form over the pane
  (repository, worktree, mode, branches, request; *Add repository*,
  *Cancel*, Esc). The repo is added to the review file's header and shown.
  Its fields get typed keys like the pane's own (see Keys).
- The review file's header is the list of projects: a pane opened on a file
  that lists more repos than it was started with shows them all.
- The file list, the diff, *File notes* and *Notes ↑↓* show the shown
  project's notes; the header counts and the notes list cover all. The
  notes list groups notes by project; a note of another project opens after
  switching to it (a review note there switches and keeps the list open).
  *Whole review* holds the shown project's review notes.
- Refreshes watch the shown repo and the `.review/` folder (when it's
  outside that repo).
- A branch that no longer exists (merged and deleted) is compared at the
  commit the header recorded for it (`head: gone @ 6360460`); the header then
  shows that commit.

## Opening from an agent or a link

A review can open from its review file alone: the header names the repos
and what to compare. The target is the file's path, optionally with where
the pane starts (`target.js`):

```
/path/.review/feature-01-01.md?project=api&path=src/a.ts&line=42-47&side=old&view=file&notes=open&show=agent+open
```

`project`, `path` with `line` (`N` | `A-B`) and `side` (`new` | `old`),
`view` (`diff` | `file`), `notes=open`, `show` (filter values separated by
`+` or `,`, `all`; replaces the filter: in each group it names a value of,
only the named values show, the other groups show all). Values are percent-decoded; unknown or
invalid ones are ignored. The entry applies once per review, not on reloads.

- **`mod/open <target>`** (local agents): needs `herdr-app` and
  `$HC_TERMINAL_ID`. Focuses that terminal's pane (to learn its id and tab
  from `herdr-app status`), splits it with the review pane (props `{ open:
  "<absolute target>", tab, terminal, opened }`) and swaps it on top.
- **Cmd-click** (`link.js`, `link_handlers` in `mod.json`: file links matching
  `.review/<name>.md`; not the instructions file): local and remote
  terminals. Herdr ends a plain path at `?`, so a target with a query is
  written as a `file://` URL (`link.raw` keeps the query). Herdr uses mod
  link handlers only in a personal layout (a clone of `main`; Herdr adds
  `"link_handlers": ["review"]` to it); shipped layouts open the file as usual. Relative paths and `~/` resolve against the
  terminal's folder on its machine. Review panes in that tab are closed,
  then the same split and swap; props add `machine`.
- **Review button** (`button.js`, props `{ button: true }`): a block beside
  the tab row in a personal layout (the shipped tab row draws only Files and
  Changes); a click runs `mod.open` → Start review.
- The pane (`main.js`) reads the header (`restoreReview`): every repo must be
  a git repo and its branches or their recorded commits must exist; else it
  shows why it can't open. Then it is a review pane with props `{ review,
  tab, terminal, opened, entry, replaces }`.
- **One review per tab:** a pane opened this way replaces a review pane
  already in the tab. Mods don't learn their pane's id; the opener records
  it in localStorage (`<opened>:pane`), else a pane takes the only review
  pane in its tab as its own. Once the new pane has measured itself it sets
  shared `review.latest = { tab, opened }`; older review panes of that tab
  close themselves. Its first height is the chat's (50:50 split), so the
  chat still gets its share after the old pane's space came to the new one.

## File list

- All files changed in the selected mode, as a folder tree; per file the
  change kind (added, modified, deleted) and +/- counts.
- Files with notes are marked: a coloured dot with a count for open notes per
  author (yours accent, the agent's purple) and a grey one for closed notes.
- A filter field above the list: case-insensitive substring match on the
  path; several words must all match. The tree shows matches and their folders.
- Notes on files that aren't in the current diff are listed under
  *Notes outside this diff*; a click opens the notes list with their notes
  opened.
- Clicking a file opens it in the diff view. Refreshes when the repo changes
  (`watchFolder` locally, polling for remote spaces), like the shipped
  `changes` mod.

## Diff view

- Two columns, old and new, in **one** virtual list so they always scroll
  together. Rows are aligned: unchanged lines side by side, removed lines only
  left, added lines only right, filler rows where a side has no line.
  Modified line pairs are shown on the same row.
- Changed lines get a background tint (removed / added); line numbers per side.
- Syntax highlighting on both sides, from full-file highlighting so multi-line
  constructs (comments, strings) are correct. bat theme: **Monokai
  Extended** in dark appearance, **GitHub** in light appearance
  (`settings().dark`), both true colour.
- Long lines scroll horizontally **per column, independently**: trackpad
  swipe or Shift+wheel scrolls the column under the pointer. Line numbers stay
  fixed. Each column shows its own position bar. (Vertical scrolling is shared
  so rows stay aligned.)
- Lines with notes show a marker; clicking the line shows its notes. With
  several notes on a line the marker shows a count and the colour of an open
  note, the reviewer's first.
- A toolbar above the diff: the file path, *Diff | File*, *File note*,
  *→ chat* (pastes the file's path into the chat), previous/next change
  block, previous/next note, *Search* and *Go to line* (a number means the
  new side, `o120` the old side). Navigation stays within the file.
- *File* shows the whole new file instead of the diff (changed lines keep
  their green tint); selecting, notes and → chat work the same. The view stays
  on the same line when switching.
- *Search*: case-insensitive text in the open file (both sides in the diff,
  the new file in *File*). Matches are highlighted, the counter shows
  `current/total`, ↑↓ or Enter jump to the previous/next hit and select its
  line.
- The header and the toolbar keep to one line; their ⋯ button wraps them
  onto several lines so every button can be reached in a narrow pane.

## Keys

- `mod.json` says `"focusable": true`: `pane.go` gives a review pane the
  keyboard (it gets `"focus"` from `nextCommand()` and focuses its own
  handle). Clicking a diff line or a file does too; Esc in a note editor or a
  toolbar field hands the keyboard back to the pane.
- The mod binds no keys. Its actions are bound in the `mod:review` section of
  the person's `keys.json` (`"d": "review.next_change"`) and arrive through
  `nextCommand()`, so they act only while a review pane has the keyboard.

| Action               | What it does                                             | Suggested key |
|----------------------|----------------------------------------------------------|---------------|
| `review.next_change` / `review.prev_change` | next / previous change block | `d` / `shift-d` |
| `review.next_note` / `review.prev_note`     | next / previous note, selecting its lines         | `c` / `shift-c` |
| `review.add_note`      | note on the selected lines                             | `n` |
| `review.add_file_note` | note on the whole file                                 | `shift-n` |
| `review.search`        | into the search field                                  | `cmd-f` |
| `review.filter`        | into the file list's filter field                      | `g` |
| `review.line`          | into the line field                                    | `l` |
| `review.toggle_view`   | *Diff* ↔ *File*                                        | `v` |
| `review.notes`         | open / close the notes list                            | `o` |
| `review.close`         | closes the innermost open thing, one per press: editor, notes list, field, file notes, selection | `escape` |
| `review.next_file` / `review.prev_file` | next / previous file in the list (with the filter) | `]` / `[` |
| `review.send`          | the selection to the chat, else the file's path        | `s` |
| `review.review_file`   | the review file's path to the chat                     | `r` |

- Herdr's bindings come before text fields, so a bound letter would never
  reach the search, line or filter field or the note editor. While one of
  them has the keyboard, the mod reads `mod:review` from `keys.json`, finds
  a single-character key (optionally `shift-`) bound to the action and types
  that character with `replace()` instead. Modifier keys and `escape` always
  run the action.
- Don't bind `enter`: it would no longer submit the search and line fields.

## Agent interaction

References go to the chat terminal (the tab's start terminal, else its first
terminal), whatever runs there.

- **Select:** press on a line in the diff (anywhere on that side's row) to
  select it; drag to extend; shift-press extends the current selection. A
  selection belongs to one side. Filler rows have no line.
- A **selection bar** appears at the bottom of that side: the reference, a
  **Send to chat** button and ✕. (Notes add an *Add note* button there.)
  Nothing is sent by just selecting.

| Selection                   | Pasted text                                               |
|-----------------------------|-----------------------------------------------------------|
| One line                    | `src/auth/login.ts:42 `                                   |
| Several lines               | `src/auth/login.ts:42-47` + the code in a fenced block    |
| On the old side             | same, suffixed ` (old)`                                   |

- Text is **pasted, never submitted**: `hc send` always presses Enter and
  Herdr has no "type text" command, so the mod puts the text on the
  clipboard (`pbcopy`), focuses the chat terminal (`pane.focus {terminal}`),
  runs `terminal.paste`, then restores the clipboard's previous text
  (non-text clipboard content is lost). Focus stays in the chat.
- Code in a fenced block has tabs expanded to spaces.
- A "Review file" button that pastes the review file's path comes with notes.

## Notes

- One kind of note, by either author: `by: reviewer` (written in the mod) or
  `by: agent`. Colour by author: accent for the reviewer's, purple for the
  agent's, faded once closed.
- Add a note on a line or selected range: *Add note* on the selection bar opens
  an editor in place (⌘↩ saves, Esc cancels). The editor has category chips
  (comment, explanation, hint, question, finding); a new note starts as
  *comment*, a plain remark. Categories are tagged in colour, first on a card
  and in the notes list: comment neutral, explanation cyan, hint blue,
  question yellow, finding red.
- File notes: *File note* in the diff toolbar shows the file's notes (count
  and author colour on the button) and *Add file note*.
- Noted lines get a marker in the gutter; the file list shows note counts per
  file (open per author, closed).
- Selecting a noted line shows its notes above the selection bar. A card
  shows category and author, *closed*, *✓ agreed* / *✗ disagreed*, *comment drafted/posted*,
  the place, the Note, the replies, the Comment and when it was posted, and
  the actions *→ chat*, *Reply*, *Agree* / *Disagree* (the agent's notes only; the chosen one is marked, a second click takes it back),
  *Close*/*Reopen*, and *Edit*/*Delete* (the reviewer's own notes only; Edit
  changes text and category).
- **Review notes** are on the change as a whole (the MR/PR): heading
  `## (review)`, no side and no code block; the agent posts their Comment as a
  general MR/PR comment. The notes list in the header shows them first, under
  *Whole review*, as cards with *Add review note*, whose editor opens right
  there.
- **Agreement** is the other party's: the reviewer agrees or disagrees with
  the agent's notes (`- agreed: yes|no`) and replies (`**Reply from agent
  (agreed|disagreed):**`) in the mod; the agent marks the reviewer's in the
  file. Without it the other party hasn't said yet. Only for filtering.
- **Status** is `open` | `closed`; closing covers done, answered and
  dismissed alike. The Comment's state (none, drafted, posted) is separate.
- **Replies**: every card has *Reply*; its editor opens in the card and adds
  `**Reply from reviewer:** <text>` to the section, after the Note and earlier
  replies, before Discussion and Comment. The agent answers with
  `**Reply from agent:**`. The card shows the thread under the text (You /
  Agent, *✓ agreed* / *✗ disagreed*); the agent's replies have *Agree* / *Disagree*,
  the reviewer's show *Edit* / *Delete* on hover (Edit opens the editor in
  the reply's place and keeps its label).
- In the notes list, a note on code outside the diff (another file, say) shows
  *▸ not in the diff* and opens in place as a card with its code excerpt.
- A note's *→ chat* pastes `Note .review/<file> › <heading> ("<start of the
  Note>…")`, so the agent can find it to talk about it.
- When line numbers drift (local edits), a note is shown where its code
  excerpt now is (the nearest match); the file itself isn't rewritten.
- The header shows `Notes ● n | ● n · n closed` (open notes of the reviewer
  and of the agent). A click lists every note (author dot,
  category, `path:line`, start of the Note) in file-list order; picking one opens its file and
  selects its lines (file notes: their panel). Notes on files outside the diff
  are listed but can't be opened.
- **Filter:** the sliders icon in the header, next to the notes button,
  opens checkboxes in groups: author (You, Agent), status (open, closed),
  agreement (agreed, disagreed, not yet), category (the five) and comment (none,
  drafted, posted), each with how many notes (of all) have it. A note is left out when any of its values is unchecked,
  of:
  - the notes list (including *Whole review*);
  - the file list's dots;
  - the diff's markers and note cards;
  - *File notes*;
  - *Notes ↑↓*.

  The header counts keep counting them, dimmed. While something is hidden,
  the icon is accent-coloured with `n hidden`, and *Show all* shows
  everything.
- A new pane starts from the default filter. Built in, closed notes are
  hidden. *Save as default* in the filter makes the pane's
  current choice the default for every new review (`setShared("review.hidden")`).
  *Reset* puts the pane back on the default; *Reset default*, shown while a
  saved default differs from the built-in one, restores the built-in one.
  A pane's own changes are kept for that pane, across reloads.
- The review file's name in the header opens its **info popup** (`info.js`;
  git is asked afresh on every opening): the file's folder with *Path → chat*
  (the review file's path into the chat; key `r` does the same), then per
  project what is compared: the kinds (`Branch ↔ branch`, `Commit ↔ tag`,
  …; a gone branch counts as a commit) or *Local changes* (working tree ↔
  HEAD); head and base with ref, kind, short SHA, subject and age; a warning
  when a ref moved since the header recorded it (with the commits since) or is
  gone (compared at the recorded commit); the merge base, and how many base
  commits since it aren't in the diff; `request` and repo.
- The mod re-reads the review file when it changes, so edits made by the agent
  (status, agreement, replies, Comment) show up. Writes replace the whole file
  through a temp file; they re-read first and start over if the file changed
  meanwhile.

## Review file

Location: `<dir>/.review/<name>.md`: the reviewed worktree, or the start
folder (see Starting a review).

### Naming

`<branch>-<review>-<version>.md`, both numbers two digits, e.g.
`feature-login-01-01.md`.

- `<branch>`: the head branch (local mode: the current branch, `local` when
  detached), `/` replaced by `-`.
- A new review (start dialog, file left empty) takes the next `<review>`
  number with version `01`.
- Agents name the files they create themselves (`<name>-<version>.md`, e.g.
  `login-rate-limit-01.md`; lower case, words joined by `-`, unique in the
  folder).
  The version is always the number (two digits or more) after the last `-`
  before `.md`.
- **New version** in the review pane starts the same name with the next
  version (the highest in `.review/` + 1) in the same pane: a fresh header,
  no notes. When versions are made is up to the workflow (e.g. one per step
  of the work); an agent may create one too. The pane then shows and sends
  the new file.
- The pane header shows the current file's name (opening the info popup),
  next to *New version*. The pane remembers a switched file across
  reloads. A new version's header takes the current base/head SHAs and the
  previous version's `request`.
- Reviews from before named files keep `local.md` / `<head>..<base>.md`; their
  next version becomes `local-02.md` etc.
- Created (header only) when the review pane opens; notes are added later.
- Before the first write the mod adds `.review/` to `.git/info/exclude` if
  missing (nothing when the folder isn't in git). It never touches `.gitignore`.
- The name comes from the first repo's head branch.

### Format

````markdown
# Review: feature/login → main

> The format of this file is described in
> herdr-review-mod-instructions.md in this folder.

- mode: branches
- base: main @ a1b2c3d
- head: feature/login @ e4f5g6h
- repo: /path/to/repo
- request: !123

---

## src/auth/login.ts:42-47
- side: new
- by: reviewer
- category: finding
- status: open
- agreed: yes
- posted: 2026-03-14
- remote: <id or URL of the posted comment>

```ts
<selected lines, verbatim, as they were when the note was written>
```

**Note:** <the author's words>

**Reply from agent:** <answer>

**Reply from reviewer (disagreed):** <answer the agent disagrees with>

**Discussion:** <what was discussed and decided>

**Comment:** <final comment text>
````

Header:
- `mode`: `local` | `branches`
- `base`: `<ref> @ <short sha>`; local mode: `HEAD @ <sha>`
- `head`: `<ref> @ <short sha>`; local mode: `working tree`
- `repo`: absolute path on the machine the repo lives on
- `request` (optional): MR/PR number or URL; from the start dialog or the agent
- Further `- key: value` lines may be added (by the agent or later versions);
  everyone keeps them.
- Several repos: one `- project: <name>` per repo, its lines (mode, base,
  head, repo, request) indented below it. Title `# Review: <name>, <name>`.
  Adding a second repo to a one-repo file moves the top-level lines under
  `- project: <name>`; other lines stay. Reading a file without `- project:`
  gives one project named after its repo's folder.

Each note is one `##` section, separated by `---`:
- Heading: `<path>:<line>` or `<path>:<start>-<end>`, line numbers of the
  given side at the time of writing.
- `- project: <name>` under the heading: written by the mod for every new
  note while the header lists several repos. Without it a note belongs to
  the first project (so one-repo files need none).
- File notes (on the whole file): heading `<path>` only, no `side`, no code
  block.
- `side`: `new` | `old` (missing: new).
- `by`: `reviewer` | `agent` (missing: reviewer).
- `category`: `comment` | `explanation` | `hint` | `question` | `finding`
  (unknown or missing: `comment`).
- `status`: `open` | `closed` (missing: open).
- `agreed: yes|no` (optional): the other party agrees / disagrees; missing:
  not yet.
- The `- key: value` lines right under the heading are the section's fields;
  the mod reads and writes only those.
- Code block: the referenced lines, verbatim. Language tag from the file
  extension. This anchors the note when line numbers drift (especially in
  local mode).
- `**Note:**` the author's text.
- A `## ` line outside a code block starts a section wherever it stands, so
  such lines in a section are written as `\## `; the mod escapes and
  unescapes them in Notes and replies.
- Replies: `**Reply from reviewer|agent:**`, `(agreed)` or `(disagreed)`
  before the colon once the other party said so.
- `**Discussion:**` (optional): a place for the agent's own notes on the
  note (e.g. what was discussed and decided), to look up later. The mod
  neither shows nor writes it; using it is up to the agent.
- `**Comment:**` the text to post; absent until the agent drafts it.
- `- posted: <YYYY-MM-DD>`, `- remote: <ref>`: set by the agent once actually
  posted.
- Files in the earlier format (`kind: hint`, statuses note/drafted/…) are
  not supported.

### Comments

- A Comment without `posted` is a draft (filter *drafted*); `posted` and
  `remote` are only present once the Comment was actually posted, so a
  failed post leaves neither. When the agent drafts and posts is not the
  mod's business (see Agent instructions).

### Ownership

| Part                                  | Written by                  |
|---------------------------------------|-----------------------------|
| Header, heading, side, code, Note, `by`, `category` | the author (mod for the reviewer) |
| `status`                              | mod (Close/Reopen), agent   |
| `agreed` / `(agreed|disagreed)` on the agent's notes and replies | mod |
| the same on the reviewer's            | agent                       |
| Comment, `posted`, `remote`, Discussion | agent                   |
| `request`                             | start dialog or agent       |
| `Reply from reviewer` / `from agent`  | mod / agent                 |

The table says which parts the mod writes; the format sets no permissions:
the agent may write any part, as far as the reviewer lets it. Both sides must keep unknown lines intact when rewriting
a section.

## Agent instructions

No skill or plugin: the agent only needs the format during a review, and any
agent harness should work. The instructions live in the mod (`mod/instructions.md`)
and change together with it.

- When a review pane opens, the mod copies them to
  `<dir>/.review/herdr-review-mod-instructions.md` (on the repo's machine),
  replacing an outdated copy, and creates the review file with its header if
  it doesn't exist yet.
- The review file's header points to them: *"The format of this file is
  described in herdr-review-mod-instructions.md in this folder."* Files
  without the pointer get it on the mod's next write; the earlier wording
  (*"If you do not remember how to process this file, read …"*) is replaced
  then.
- *Review file → chat* pastes the review file's path; that is all an agent
  needs to find its way.
- Content: a pure format reference: references (`path:N`, `path:A-B`,
  ` (old)` → the merge base, local `HEAD`), the review file format and naming,
  what the mod writes, the rules for concurrent editing (in place, keep
  unknown lines, re-read first), opening a review, and that `.review/` is
  excluded from git. No workflow (when to reply, draft, post, close, agree,
  or whether to touch source code), no comment style, no host-specific
  posting instructions: those come from the reviewer, the project and the
  machine. The lead line of *Agent instructions → chat* is the reviewer's
  message and may ask for things (keep them, save them next to new review
  files).
- `.review/` is the agent's working area in general (other working files may
  live there); none of it is committed.

## Repo and distribution

One personal git repo (private identity, origin on GitHub):

```
herdr-review/
  README.md, RECIPE.md, SPEC.md
  mod/                          → symlink to ~/.config/herdr-app/mods/review
    main.js, mod.json, …
    instructions.md             copied into each repo's .review/ for agents
    bin/bat                     (git-ignored, from scripts/fetch-bat.sh)
  scripts/
    fetch-bat.sh                pinned bat release + SHA-256, macOS arm64
```

- Mod: installed on machines running the Herdr app (macOS arm64). After
  cloning, run `scripts/fetch-bat.sh`; nothing is installed globally.
- Syntax highlighting always runs on the Mac: file contents are read from the
  repo's machine (`git show` / `readTextFile` with `on`), written to a temp
  file in `~/.config/herdr-app/.review-tmp/` (mods may only write under
  Herdr's home; exec has no stdin), highlighted with the bundled `bat`, then
  deleted. Remote machines need only git. Without `bin/bat` the diff shows
  uncoloured and the pane header says how to fix it.

## Open technical risks

1. **Syntax highlighting.** Herdr's `Editor` widget can't paint line
   backgrounds or sync two scroll positions, so the diff draws its own rows.
   Plan: run `bat` on the full old and new file with the `ansi` theme, parse
   the ANSI SGR output into coloured spans, and map ANSI colours to
   `theme().ansi0..15` so highlighting follows the Herdr theme. `bat` runs
   locally (`exec` has no stdin: file contents are fetched with `git show` /
   `readTextFile`, written to a temp file, then highlighted).
   **Verified (spike, 2026-12-03):** works. 331 lines → bat 56 ms, parse
   10 ms, ~4.6k spans rendered as one element per span in a virtual list,
   smooth. bat alone: ~0.05 s for 2–4k lines, 0.33 s for 22k lines.
   The `ansi` theme has too few colours (comments and strings share green),
   so a true-colour theme is used. (bat 0.27 has no "Visual Studio Dark+": an
   unknown theme silently falls back to the default, Monokai Extended.) bat run from Herdr doesn't detect true
   colour and falls back to 256 colours: run it as
   `env COLORTERM=truecolor bat …`. Horizontal scrolling is done by the mod
   (`on_scroll_wheel` + shifting each column's content), not by a scroll
   container, because both columns live in one vertical virtual list.
2. **Default split height.** Herdr splits 50:50; `pane.resize` moves by px.
   The mod measures its own height after the split and resizes to ~72/28.
   **Verified:** works.
3. **Zero-height Herdr pane.** **Verified:** a pane shrinks down to its
   header, which is fine.
