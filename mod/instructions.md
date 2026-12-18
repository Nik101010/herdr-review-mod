# Herdr review mod: instructions for agents

The reviewer looks at a diff in the Herdr review mod and talks to you in the
terminal below it. Two things come from the mod: references to lines, pasted
into the chat, and a review file in this folder with the reviewer's notes.
This file is written by the mod and replaced when the mod changes; don't edit it.

## References

- `path:N` or `path:A-B` (followed by the lines in a code block) points at
  the **new** side: the working tree in a local review, the head branch in a
  branch review.
- A trailing ` (old)` points at the **base** side. Read it with
  `git show <base>:<path>` (local: `git show HEAD:<path>`), not from the
  working file.
- `Note <review file> › <heading> ("<start of the note>…")` points at a note
  in the review file: the section with that `##` heading (several may share
  it; the quoted start of its Note tells them apart). `Hint …` points at one
  of your hints the same way.
- Paths are relative to the folder the chat runs in. When the reviewed repo
  is another worktree (e.g. `.claude/worktrees/<name>/`), they start with
  that folder; `- repo:` in the review file names the reviewed worktree, and
  git commands such as `git show` run there with the path inside it.
- In a review of several repos (see Projects), a path starts with its repo's
  folder as seen from the chat's folder (relative, else absolute).
- Line numbers are those of the given side when the reference was made.
  If they no longer match, find the lines by the pasted code.

## Review file

`.review/<name>-<version>.md`, in the reviewed repo or in the folder the
review was started from. A review can have several versions (one per step,
e.g. after you implemented the reviewed changes): same name, the two-digit
version counted up (`-01`, `-02`, …). The reviewer tells you which file is
current; earlier versions of the same review are useful history. The mod
shows changes to the file right away; the reviewer sees what you write.

- Files the mod creates are named after the branch with a review number,
  e.g. `feature-login-01-02.md` (name `feature-login-01`, version `02`).
- When you create a review file, choose a name that says what the review is
  about, e.g. `login-rate-limit-01.md`: lower case, words joined by `-`,
  always with the version, and not the name of another review in that folder.

````markdown
# Review: feature/login → main

> If you do not remember how to process this file, read
> herdr-review-mod-instructions.md in this folder first.

- mode: branches
- base: main @ a1b2c3d
- head: feature/login @ e4f5g6h
- repo: /path/to/repo
- request: !123

---

## src/auth/login.ts:42-47
- side: new
- status: drafted
- remote: <id or URL of the posted comment, once posted>

```ts
<the referenced lines, verbatim, as they were when the note was written>
```

**Note:** <the reviewer's words>

**Discussion:** <what was discussed and decided>

**Comment:** <final comment text>
````

### Header

- `mode`: `local` | `branches`
- `base`: `<ref> @ <short sha>`; local mode: `HEAD @ <sha>`
- `head`: `<ref> @ <short sha>`; local mode: `working tree`
- `repo`: absolute path on the machine the repo lives on
- `request` (optional): the MR/PR (number or URL). Add or fix it when you learn
  it. Other `- key: value` lines may appear; keep them.
- Context for a note: `git diff <base>...<head> -- <path>` (branches) or
  `git diff HEAD -- <path>` (local), run in `repo`.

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

- Each note and hint names its repo with `- project: <name>` under its
  heading; paths are relative to that repo. A section without it belongs to
  the first project.
- Each project has its own `request`: post a note's Comment on its project's
  MR/PR. A `(review)` note is about its project's MR/PR as a whole.
- Write new hints with `- project:` when the header lists projects.

### Notes

Each note is one `##` section, preceded by a `---` line:

- `- project:` (several repos only): the repo the note is about.
- Heading: `<path>:<line>` or `<path>:<start>-<end>`, line numbers of the
  given side at the time of writing. If they no longer match, locate the note
  by its code excerpt.
- A note on a whole file has only `<path>` as heading, and neither `side` nor
  a code block.
- A note on the change as a whole (the MR/PR, not one file) has the heading
  `(review)`, likewise without `side` and code block. Its Comment is posted as
  a general comment on the MR/PR. Hints can use `(review)` too (e.g. where to
  start reading).
- `side`: `new` | `old` (`old` = the base version).
- `status`: see below.
- Code block: the referenced lines, verbatim (tabs expanded to spaces). The
  fence may be longer than three backticks when the code contains backticks.
- `**Note:**` the reviewer's text, possibly several lines. Change it only when
  the reviewer asks. A line starting with `\## ` is an escaped `## `.
- `- remote:` (optional): where the posted comment lives on the code host
  (e.g. its id or URL), so it can be found, answered or updated later. Set it
  when posting.
- Replies (optional): a thread under the Note (or Hint), oldest first, each a
  paragraph of its own: `**Reply from reviewer:** <text>` (written by the
  mod) or `**Reply from agent:** <text>` (yours). When the reviewer replied,
  answer with a `**Reply from agent:**` right after the last reply, unless
  the reviewer only wants it in the chat. Replies go before Discussion and
  Comment; the mod shows them in the note's card.
- `**Discussion:**` (optional): your notes on what you and the reviewer
  discussed about this note and what was decided, so it can be looked up
  later. Keep it short and update it as the discussion goes on. It goes after
  the Note and the replies; the mod doesn't show it.
- `**Comment:**` the final text to post. Absent until you draft it; it goes
  last, separated by a blank line.

### Hints

Hints are yours: places you want the reviewer to look at closely (risky
logic, a decision worth questioning, something you're unsure about). They are
never posted.

````markdown
---

## src/auth/login.ts:42-47
- side: new
- kind: hint
- status: open

```ts
<the referenced lines, verbatim>
```

**Hint:** <why the reviewer should look here>
````

- Same heading, side and code block rules as notes; a hint on a whole file
  has only `<path>` as heading. Keep each hint short and specific.
- A hint may point at code the diff doesn't contain (another file, say); the
  reviewer reads it with its code block in the mod's notes list, so include
  the code block.
- `status`: `open` (new) → set by the reviewer in the mod: `done` (agreed and
  handled, e.g. the reviewer wrote a note of their own) or `dismissed`
  (the reviewer disagrees). Write new hints as `open`; don't change the status
  of existing ones unless asked.
- Preparing a review before the reviewer opens it: create the review file
  yourself with the header described above (a name of your choice, version
  `01`) and add hints; the reviewer picks that file when
  starting the review, or you open it (see Opening the review). If a review
  file is already current, add hints to it. If the reviewer pasted these
  instructions into the chat and `.review/herdr-review-mod-instructions.md`
  doesn't exist yet, save them there unchanged.

### Status flow

| status    | meaning                                    | set by |
|-----------|--------------------------------------------|--------|
| `note`    | only the reviewer's Note exists            | mod    |
| `drafted` | you wrote a Comment and presented it       | you    |
| `posted`  | the Comment was posted to the code host    | you    |
| `discarded` | not to be posted (e.g. found irrelevant) | reviewer, or you when agreed |

- Drafting: write the `**Comment:**`, set `status: drafted`, show the reviewer
  the drafts.
- Posting happens when the reviewer says the whole review is finished:
  present all `drafted` comments, post them, set each posted one to
  `status: posted` and record its `remote`. A failed post stays `drafted`, so
  a retry only covers those.
- Never post a note that is still `note`, nor a `discarded` one.
- `discarded`: the reviewer marks it in the mod, or you set it when you and
  the reviewer agree the note doesn't matter (say why in the Discussion).
  The reviewer may set a discarded note back to `note`.

### Ownership

| Part                                  | Written by               |
|---------------------------------------|--------------------------|
| Header, heading, side, code, Note     | mod (you only when asked)|
| `status: note`, `discarded`           | mod                      |
| Comment, `drafted`, `posted`          | you (`discarded` when agreed) |
| `remote`, Discussion, `request`       | you                      |
| Hints (`kind: hint`, `**Hint:**`)     | you; their status: mod   |
| `**Reply from reviewer:**`            | mod                      |
| `**Reply from agent:**`               | you                      |

- Edit sections in place. Keep lines you don't know about intact, and don't
  reorder, reformat or renumber sections.
- The mod may add or delete sections while you work: re-read the file right
  before editing it.

## Opening the review

You can open the review in the reviewer's Herdr window, e.g. after preparing
it with hints, or to show the place you are talking about. It opens above
your terminal, with the repos and diffs its review file's header names, and
replaces a review open there. The target is the review file, optionally with
where to start:

```
/path/to/.review/feature-login-01-02.md?project=api&path=src/auth/login.ts&line=42-47
```

- `project`: the project to show (several repos only).
- `path`, `line` (`N` or `A-B`), `side` (`new`, default, or `old`): the file
  and the lines to select.
- `view`: `diff` (default) or `file` (the whole new file).
- `notes=open`: the list of all notes and hints, open.
- `show`: the statuses to show, separated by `+`: `note`, `drafted`,
  `posted`, `discarded`, `hint:open`, `hint:done`, `hint:dismissed`, or
  `all`. Without it, the reviewer's default.
- Percent-encode spaces and other special characters in values.

How:

- Local terminal (`herdr-app` and `$HC_TERMINAL_ID` exist): run
  `~/.config/herdr-app/mods/review/open '<target>'`. It shows your terminal's
  tab.
- Otherwise (e.g. a remote machine): write the target as a `file://` URL
  with its absolute path, on a line of its own with nothing after it (no
  period, no bracket, no backticks), e.g.
  `file:///path/to/.review/feature-login-01-02.md?path=src/a.ts&line=42`;
  the reviewer opens it with a Cmd-click. (A plain path works only without
  `?…`.)

## Rules

- Don't change source code during a review unless asked.
- Never commit `.review/` (the mod lists it in `.git/info/exclude`). Other
  files there are working files too.
- How comments are worded and how they are posted is not defined here: follow
  the project's and the machine's own instructions and tools.
