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
- Line numbers are those of the given side when the reference was made.
  If they no longer match, find the lines by the pasted code.

## Review file

`.review/<name>.md`: `local.md` for local changes, `<head>..<base>.md` for two
branches (`/` in branch names becomes `-`). The mod shows changes to the file
right away; the reviewer sees what you write.

````markdown
# Review: feature/login → main

> If you do not remember how to process this file, read
> herdr-review-mod-instructions.md in this folder first.

- mode: branches
- base: main @ a1b2c3d
- head: feature/login @ e4f5g6h
- repo: /path/to/repo

---

## src/auth/login.ts:42-47
- side: new
- status: note

```ts
<the referenced lines, verbatim, as they were when the note was written>
```

**Note:** <the reviewer's words>

**Comment:** <final comment text>
````

### Header

- `mode`: `local` | `branches`
- `base`: `<ref> @ <short sha>`; local mode: `HEAD @ <sha>`
- `head`: `<ref> @ <short sha>`; local mode: `working tree`
- `repo`: absolute path on the machine the repo lives on
- Context for a note: `git diff <base>...<head> -- <path>` (branches) or
  `git diff HEAD -- <path>` (local).

### Notes

Each note is one `##` section, preceded by a `---` line:

- Heading: `<path>:<line>` or `<path>:<start>-<end>`, line numbers of the
  given side at the time of writing. If they no longer match, locate the note
  by its code excerpt.
- `side`: `new` | `old` (`old` = the base version).
- `status`: see below.
- Code block: the referenced lines, verbatim (tabs expanded to spaces). The
  fence may be longer than three backticks when the code contains backticks.
- `**Note:**` the reviewer's text, possibly several lines. Change it only when
  the reviewer asks. A line starting with `\## ` is an escaped `## `.
- `**Comment:**` the final text to post. Absent until you draft it; it goes
  after the Note, separated by a blank line.

### Status flow

| status    | meaning                                    | set by |
|-----------|--------------------------------------------|--------|
| `note`    | only the reviewer's Note exists            | mod    |
| `drafted` | you wrote a Comment and presented it       | you    |
| `posted`  | the Comment was posted to the code host    | you    |

- Drafting: write the `**Comment:**`, set `status: drafted`, show the reviewer
  the drafts.
- Posting happens when the reviewer says the whole review is finished:
  present all `drafted` comments, post them, set each posted one to
  `status: posted`. A failed post stays `drafted`, so a retry only covers those.
- Never post a note that is still `note`.

### Ownership

| Part                                  | Written by               |
|---------------------------------------|--------------------------|
| Header, heading, side, code, Note     | mod (you only on request)|
| `status: note`                        | mod                      |
| Comment, `drafted`, `posted`          | you                      |

- Edit sections in place. Keep lines you don't know about intact, and don't
  reorder, reformat or renumber sections.
- The mod may add or delete sections while you work: re-read the file right
  before editing it.

## Rules

- Don't change source code during a review unless asked.
- Never commit `.review/` (the mod lists it in `.git/info/exclude`). Other
  files there are working files too.
- How comments are worded and how they are posted is not defined here: follow
  the project's and the machine's own instructions and tools.
