# Herdr review mod: instructions for agents

The reviewer looks at a diff in the Herdr review mod and talks to you in the
terminal below it. Two things come from the mod: references to lines, pasted
into the chat, and a review file in this folder with notes on the code, the
reviewer's and yours.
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
  it; the quoted start of its Note tells them apart).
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

**Reply from agent:** <your answer>

**Reply from reviewer (disagreed):** <the reviewer's answer, which you disagree with>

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

- Each note names its repo with `- project: <name>` under its heading;
  paths are relative to that repo. A section without it belongs to the first
  project.
- Each project has its own `request`: post a note's Comment on its project's
  MR/PR. A `(review)` note is about its project's MR/PR as a whole.
- Write new notes with `- project:` when the header lists projects.

### Notes

Each note is one `##` section, preceded by a `---` line. Notes are written
by the reviewer (in the mod) or by you; both kinds work the same way.

- `- project:` (several repos only): the repo the note is about.
- Heading: `<path>:<line>` or `<path>:<start>-<end>`, line numbers of the
  given side at the time of writing. If they no longer match, locate the note
  by its code excerpt.
- A note on a whole file has only `<path>` as heading, and neither `side` nor
  a code block.
- A note on the change as a whole (the MR/PR, not one file) has the heading
  `(review)`, likewise without `side` and code block (e.g. where to start
  reading). Its Comment is posted as a general comment on the MR/PR.
- `side`: `new` | `old` (`old` = the base version).
- `by`: `reviewer` | `agent`, who wrote the Note.
- `category`: what the note is, chosen by its author:
  - `comment`: a plain remark, nothing more implied (the default for the
    reviewer's new notes);
  - `explanation`: how something works or why it is there;
  - `hint`: a place worth a close look (risky logic, a decision worth
    questioning, something you're unsure about);
  - `question`: something the author wants answered;
  - `finding`: a problem or a change to ask for.
- `status`: `open` | `closed` (nothing left to do about it, whether it was
  handled, answered or found irrelevant).
- `agreed: yes` | `no` (optional): the other party (not the author) agrees or
  disagrees with the note; without it, the other party hasn't said yet.
- Code block: the referenced lines, verbatim (tabs expanded to spaces). The
  fence may be longer than three backticks when the code contains backticks.
  Include it for code the diff doesn't contain too (another file, say): the
  reviewer reads that note with its code in the mod's notes list.
- `**Note:**` the author's text, possibly several lines. Change another's
  Note only when the reviewer asks. A line starting with `\## ` is an escaped
  `## `.
- Replies (optional): a thread under the Note, oldest first, each a paragraph
  of its own: `**Reply from reviewer:** <text>` (written by the mod) or
  `**Reply from agent:** <text>` (yours). A reply the other party agrees with
  is labelled `**Reply from reviewer (agreed):**`, one it disagrees with
  `**Reply from reviewer (disagreed):**` (`… agent (agreed):` etc. when the
  reviewer agrees or disagrees with yours). When the reviewer replied, answer with a
  `**Reply from agent:**` right after the last reply, unless the reviewer only
  wants it in the chat. Replies go before Discussion and Comment; the mod
  shows them in the note's card.
- `**Discussion:**` (optional): your notes on what you and the reviewer
  discussed about this note and what was decided, so it can be looked up
  later. Keep it short and update it as the discussion goes on. It goes after
  the Note and the replies; the mod doesn't show it.
- `**Comment:**` (optional): the text to post on the code host; it goes
  last, separated by a blank line.
- `posted: <date>`, `remote: <id or URL>`: set when the Comment was posted
  (`remote` where it lives on the code host, so it can be found, answered or
  updated later).

Your own notes: write them where the reviewer should look, e.g. while
preparing a review, with `by: agent`, a `category` and `status: open`.
Keep each one short and specific. Preparing a review before the reviewer
opens it: create the review file yourself with the header described above (a
name of your choice, version `01`) and add your notes; the reviewer picks that
file when starting the review, or you open it (see Opening the review). If a
review file is already current, add them to it. If the reviewer pasted these
instructions into the chat and `.review/herdr-review-mod-instructions.md`
doesn't exist yet, save them there unchanged.

### Agreeing and closing

- Agreeing is optional and only for filtering. The reviewer agrees or
  disagrees with your notes and replies in the mod; you do so with the
  reviewer's by adding `- agreed: yes` / `no` or the `(agreed)` /
  `(disagreed)` label, when the reviewer wants it (e.g. "say where you agree").
- `status: closed` is set by the reviewer in the mod, or by you when asked
  or when you and the reviewer agreed the note is done (say why in the
  Discussion). A closed note can be reopened.
- Open/closed and the Comment are independent: a posted note may stay open
  while the discussion on the MR/PR goes on, and be closed later.

### Comments

- Drafting: when the reviewer asks for comments, write a `**Comment:**` for
  each note meant for the MR/PR's author (usually open findings and
  questions, and the notes the reviewer agreed with; ask when unsure) and show
  the reviewer the drafts.
- Posting happens when the reviewer says the whole review is finished:
  present the open notes with a Comment and no `posted`, post them, and set
  `posted` and `remote` on each one posted. A failed post gets neither, so a
  retry only covers those. Never post a closed note's Comment unless asked.

### Ownership

| Part                                        | Written by                |
|---------------------------------------------|---------------------------|
| Header, heading, side, code, Note, `by`, `category` | the note's author (mod for the reviewer; you otherwise only when asked) |
| `status`                                    | mod (you when asked or agreed) |
| `agreed`, `(agreed)`/`(disagreed)` on yours | mod                     |
| the same on the reviewer's notes and replies | you                     |
| Comment, `posted`, `remote`, Discussion, `request` | you             |
| `**Reply from reviewer:**`                  | mod                       |
| `**Reply from agent:**`                     | you                       |

- Edit sections in place. Keep lines you don't know about intact, and don't
  reorder, reformat or renumber sections.
- The mod may add or delete sections while you work: re-read the file right
  before editing it.

## Opening the review

You can open the review in the reviewer's Herdr window, e.g. after preparing
it with your notes, or to show the place you are talking about. It opens above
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
- `notes=open`: the list of all notes, open.
- `show`: the notes to show, values separated by `+`: `reviewer`, `agent`;
  `open`, `closed`; `agreed`, `disagreed`, `undecided`; the categories; `no-comment`,
  `drafted`, `posted`; or `all`. Within each of these groups that `show`
  names a value of, only the named values show; the other groups show all
  (`show=agent+open`: your open notes). Without it, the reviewer's default.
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
