# Herdr review mod: format reference for agents

The reviewer looks at a diff in the Herdr review mod and talks to an agent in
the terminal below it. Two things come from the mod: references to lines,
pasted into the chat, and a review file in this folder with notes on the
code, by the reviewer and by the agent.

This file describes those formats and what the mod does with them. It does
not say when or how the agent should act: that comes from the reviewer, the
project and the machine. The mod writes this file and replaces it when the
mod changes, so edits to it are lost.

## References

- `path:N` or `path:A-B` (followed by the lines in a code block) points at
  the **new** side: the working tree in a local review, the head branch in a
  branch review.
- A trailing ` (old)` points at the **old** side, the one the diff compares
  against: in a branch review the merge base of base and head
  (`git show $(git merge-base <base> <head>):<path>`), in a local review
  `HEAD` (`git show HEAD:<path>`), not the working file.
- `Note <review file> › <heading> ("<start of the note>…")` points at a note
  in the review file: the section with that `##` heading (several may share
  it; the quoted start of its Note tells them apart). `<review file>` is the
  file's path relative to the chat's folder when it lies inside it, else
  absolute.
- Paths in references are relative to the folder the chat runs in (paths in
  the review file are not; see Notes). When the reviewed repo is another
  worktree (e.g. `.claude/worktrees/<name>/`), they start with that folder;
  `- repo:` in the review file names the reviewed worktree, and git commands
  such as `git show` run there with the path inside it.
- In a review of several repos (see Projects), a path starts with its repo's
  folder as seen from the chat's folder (relative, else absolute).
- Line numbers are those of the given side when the reference was made. They
  may have drifted since; the pasted code identifies the lines.

## Review file

`.review/<name>-<version>.md` in the folder a review is started from: the
reviewed repo's top folder, or any other folder (e.g. one above several
repos). The start dialog lists the review files of that folder; a review
file anywhere can be opened by its path (see Opening the review).

- The version is the number (two digits or more) after the last `-`, right
  before `.md`; digits elsewhere in the name don't count. A review can
  have several versions, e.g. one per step of the work: same name, the
  version counted up (`-01`, `-02`, …). Whether and when there are new
  versions depends on the workflow. The mod's *New version* creates the next
  one with a fresh header (current SHAs, the previous version's `request`)
  and no notes; anyone else may create one too.
- The reviewer's pane shows one review file, the current one, and shows
  changes to it right away. That is usually the highest version, but the
  reviewer can switch to another file; nothing in the files records which
  one is shown.
- Names the mod gives: `<branch>-<review>-<version>.md`, the head branch
  with `/` replaced by `-` and a two-digit review number, e.g.
  `feature-login-01-02.md` (name `feature-login-01`, version `02`).
- Names chosen otherwise (e.g. by an agent): `<name>-<version>.md`, e.g.
  `login-rate-limit-01.md`: lower case, words joined by `-`, not the name
  of another review in that folder. A new file starts at version `01` with
  the header below.
- The quoted line under the title points to this file, so that any agent
  session that comes across a review file can find the format, even one
  that wasn't given these instructions. The mod adds it to files that lack
  it on its next write.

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
<the referenced lines, verbatim, as they were when the note was written>
```

**Note:** <the author's words>

**Reply from agent:** <the agent's answer>

**Reply from reviewer (disagreed):** <the reviewer's answer, which the agent disagrees with>

**Discussion:** <what was discussed and decided>

**Comment:** <final comment text>
````

### Header

- `mode`: `local` | `branches`
- `base`: `<ref> @ <short sha>`; local mode: `HEAD @ <sha>`
- `head`: `<ref> @ <short sha>`; local mode: `working tree`
- `repo`: absolute path on the machine the repo lives on
- `request` (optional): the MR/PR (number or URL).
- Other `- key: value` lines may appear and must be kept.
- The diff the mod shows: `git diff <base>...<head> -- <path>` (branches) or
  `git diff HEAD -- <path>` (local), run in `repo`, with the refs as they are
  now. The `@ <sha>` records where they were when the header was written;
  the mod uses it only when a branch no longer exists (e.g. merged and
  deleted). In a local review, commits made since move `HEAD`, and the diff
  with it.

### Projects

A review can span several repos, e.g. a feature that touches more than one.
Then the header has one `- project: <name>` per repo, with that repo's lines
indented below it:

```markdown
- project: api
  - mode: branches
  - base: main @ a1b2c3d
  - head: feature/login @ e4f5g6h
  - repo: /path/to/api
  - request: !123
- project: web
  - mode: local
  - base: HEAD @ 9f8e7d6
  - head: working tree
  - repo: /path/to/web
```

- Each note names its repo with `- project: <name>` under its heading;
  paths are relative to that repo. A section without it belongs to the first
  project, so in a multi-repo file every note on another project needs it
  (the mod writes it on all its new notes).
- Each project has its own `request`. A note's Comment belongs to its
  project's MR/PR; a `(review)` note is about its project's MR/PR as a whole.

### Notes

Each note is one `##` section, preceded by a `---` line. Notes are written
by the reviewer (in the mod) or by the agent; both kinds have the same
format. The mod appends new notes at the end of the file and lists notes in
the order of its file list, not of the file.

- `- project:` (several repos only): the repo the note is about.
- Heading: `<path>:<line>` or `<path>:<start>-<end>`. The path is relative
  to the reviewed repo (`- repo:`, or the note's project), not to the chat's
  folder. Line numbers are those of the given side at the time of writing;
  the mod never updates them. When they have drifted, the mod shows the note
  where its code excerpt now is.
- A note on a whole file has only `<path>` as heading, and neither `side` nor
  a code block.
- A note on the change as a whole (the MR/PR, not one file) has the heading
  `(review)`, likewise without `side` and code block (e.g. where to start
  reading). Its Comment is meant as a general comment on the MR/PR.
- `side`: `new` | `old` (`old` = the old side, see References). Missing:
  new.
- `by`: `reviewer` | `agent`, who wrote the Note. Missing: reviewer.
- `category`: what the note is, chosen by its author:
  - `comment`: a plain remark, nothing more implied (the mod's default for
    the reviewer's new notes);
  - `explanation`: how something works or why it is there;
  - `hint`: a place worth a close look (risky logic, a decision worth
    questioning, something the author is unsure about);
  - `question`: something the author wants answered;
  - `finding`: a problem or a change to ask for.

  Missing or unknown: `comment`.
- `status`: `open` | `closed` (nothing left to do about it, whether it was
  handled, answered or found irrelevant). Missing: open. A closed note can
  be reopened.
- `agreed: yes` | `no` (optional): the other party (not the author) agrees or
  disagrees with the note; without it, the other party hasn't said yet. It
  is about the Note only; the verdicts on replies (see Replies) are separate
  and don't change it.
- Code block: the referenced lines, verbatim, except that tabs are expanded
  to spaces (tab stops every 4 columns), as the mod shows them; with tabs
  left in, the mod can't find the excerpt again once line numbers drift. The
  fence may be longer than three backticks when the code contains backticks.
  Notes on code the diff doesn't contain (another file, say) have one too,
  and a `side` (normally `new`: the file as it is on the new side). The mod
  doesn't open such files; it shows these notes with their code excerpt in
  its notes list.
- `**Note:**` the author's text, possibly several lines.
- Escaping: any line of a section that starts with `## ` outside a code block
  would start a new section, wherever it is (Note, replies, Discussion,
  Comment). Write it as `\## `; it still means `## ` (e.g. in a Comment
  posted to the code host), and the mod shows it so in Notes and replies.
  Lines inside code blocks need no escaping, nor does a `---` line.
- Replies (optional): a thread under the Note, oldest first, each a paragraph
  of its own: `**Reply from reviewer:** <text>` or
  `**Reply from agent:** <text>`. The name in the label is the reply's
  author; a `(agreed)` or `(disagreed)` after it is the *other* party's
  verdict on that reply: `**Reply from reviewer (disagreed):**` is the
  reviewer's reply, which the agent disagrees with (likewise
  `… agent (agreed):`, the agent's reply the reviewer agrees with). A new
  reply goes right after the last one. Replies go before Discussion and
  Comment; the mod shows them in the note's card.
- `**Discussion:**` (optional): a place where the agent can keep notes on
  this note for itself, e.g. what was discussed and decided, to look up
  later. The mod neither shows nor writes it; it is not hidden, though:
  anyone reading the file sees it. Using it is up to the agent; any other
  means of remembering works as well. It goes after the Note and the
  replies.
- `**Comment:**` (optional): the text meant for the code host; it goes last,
  separated by a blank line.
- `posted: <YYYY-MM-DD>`, `remote: <id or URL>`: present only once the
  Comment was actually posted (`remote`: where it lives on the code host). A
  Comment without `posted` counts as a draft in the mod's filters.

Agreement, status and Comment are independent of each other: a posted note
may stay open, a closed one may have an unposted Comment. The mod uses
agreement only for display and filtering.

### What the mod writes

The format doesn't restrict who writes which part: the agent may write any
of them, as far as the reviewer lets it. The mod writes these parts, from
the reviewer's actions:

- the reviewer's notes (header fields, heading, `side`, code, Note, `by`,
  `category`) and `**Reply from reviewer:**`;
- `status` (Close / Reopen);
- `agreed` and the `(agreed)` / `(disagreed)` labels on the agent's notes and
  replies;
- `- project:` on new notes, and `request` from the start dialog.

Everything else (the agent's notes and replies, agreement on the reviewer's
notes and replies, Discussion, Comment, `posted`, `remote`) is never written
by the mod.

Rules for anyone writing the file, because the mod and the agent write it at
the same time:

- Edit sections in place. Keep lines you don't know about intact, and don't
  reorder or reformat sections.
- The mod may add or delete sections at any time: re-read the file right
  before editing it.
- The mod writes the whole file at once (through a temporary file), re-reads
  it just before and starts over if it changed meanwhile. There is no lock,
  but the window for a lost change is small, as long as others write the
  file in one go as well, not piece by piece.

## Opening the review

A review can be brought up in the reviewer's Herdr window from the agent's
terminal. It opens above that terminal, with the repos and diffs its review
file's header names, and replaces a review open there. The target is the
review file, optionally with where to start:

```
/path/to/.review/feature-login-01-02.md?project=api&path=src/auth/login.ts&line=42-47
```

- `project`: the project to show (several repos only).
- `path`, `line` (`N` or `A-B`), `side` (`new`, default, or `old`): the file
  and the lines to select.
- `view`: `diff` (default) or `file` (the whole new file).
- `notes=open`: the list of all notes, open.
- `show`: the notes to show, values separated by `+`: `reviewer`, `agent`;
  `open`, `closed`; `agreed`, `disagreed`, `undecided`; the categories; `no-comment`,
  `drafted`, `posted`; or `all`. Within each of these groups that `show`
  names a value of, only the named values show; the other groups show all
  (`show=agent+open`: the agent's open notes). Without it, the reviewer's
  default.
- Percent-encode spaces and other special characters in values.

There are two ways; which one is used, if any, is up to the reviewer:

- **Open it directly.** Possible only when the agent runs on the machine
  the Herdr app runs on: then `herdr-app` is on the `PATH` and
  `$HC_TERMINAL_ID` is set. Run
  `~/.config/herdr-app/mods/review/open '<target>'`; it shows the agent
  terminal's tab. On a remote machine the Herdr app is connected to, neither
  exists, and the agent cannot control the app.
- **Show a link** the reviewer opens with a Cmd-click. Works on any machine,
  remote ones included: write the target as a `file://` URL with its
  absolute path, on a line of its own with nothing after it (no period, no
  bracket, no backticks), e.g.
  `file:///path/to/.review/feature-login-01-02.md?path=src/a.ts&line=42`.
  (A plain path works only without `?…`.)

## The `.review/` folder

The mod lists `.review/` in `.git/info/exclude`: everything in it is a
working file, not part of the repo, including other files placed there.
