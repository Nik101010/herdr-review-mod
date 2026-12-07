# herdr-review

A [Herdr](https://herdr.dev) mod for reviewing code changes together with an
agent. The review tab shows the changed files and a side-by-side diff on top
and your agent's terminal (Claude, another agent, a shell) below. Line
references go into the chat with a click. Your notes live in a Markdown file
in `.review/`. The agent turns them into comments and posts them.

The mod has no code-host integration. Check out the MR/PR locally first. The
agent posts with whatever tooling your machine has (`gh`, `glab`, …).

## Install

Needs the Herdr app on macOS (Apple Silicon) and git. Repos on remote
machines (`hc machine`) need only git there.

```sh
git clone git@github.com:Nik101010/herdr-review-mod.git
cd herdr-review-mod
scripts/fetch-bat.sh                                  # pinned bat for syntax colours, into mod/bin/
ln -s "$PWD/mod" ~/.config/herdr-app/mods/review      # the mod must be called "review"
herdr-app check ~/.config/herdr-app/mods/review
```

Nothing is installed globally. Without `mod/bin/bat` the diff shows without
syntax colours.

## Use

1. Command palette → **Start review**.
2. Pick **Local changes** (HEAD ↔ working tree) or **Branches** (what B adds
   since it branched off A). Optionally pick:
   - a worktree, when the repo has several;
   - an existing review file to continue;
   - the MR/PR reference.
3. Open it in **This tab** (your focused terminal moves below the review) or
   in a **New tab** (a plain shell in the repo folder). Start your agent there
   yourself.

In the review pane:

- **Files:** the tree on the left with change kind, `+/−` counts and note
  dots. A filter field sits above it.
- **Diff:** old and new side by side, syntax-highlighted. *File* shows the
  whole new file instead.
- **Toolbar:**
  - *File note*: notes on the whole file.
  - *→ chat*: pastes the file's path into the chat.
  - *Changes ↑↓* and *Notes ↑↓* jump between changes and notes.
  - *Search*, and *Line* to go to a line (`120`, or `o120` for the old side).
- **Select lines:** press, drag, or shift-press. The bar at the bottom offers
  *Send to chat* and *Add note*. Text is pasted into the chat, never
  submitted.
- **Header:**
  - `Notes ● n | ● n | ● n` counts notes by status. Click it for the list of
    all notes and the notes on the whole review.
  - *Review file → chat* pastes the review file's path into the chat.
  - *New version* starts the next version of the review file.

### Notes, statuses and hints

| Status      | Colour | Meaning                                    |
|-------------|--------|--------------------------------------------|
| `note`      | blue   | your note, nothing drafted yet             |
| `drafted`   | yellow | the agent wrote a comment for it           |
| `posted`    | green  | the comment is on the code host            |
| `discarded` | red    | not going to be posted                     |

**Hints** (purple) are the agent's pointers to code you should look at
closely, for example written while it prepares the review. For each hint you
can:

- **Agree:** a note on the same lines, prefilled with the hint's text.
- **Done:** handled otherwise.
- **Dismiss:** you disagree.

### Working with the agent

When a review opens, the mod copies the format description to
`.review/herdr-review-mod-instructions.md` in the reviewed repo. The review
file's header points there. So *Review file → chat* plus a sentence like
"draft comments for my notes" is enough for an agent to find its way.

The instructions cover only the file format, never comment style. Your
project's conventions stay in charge. Nothing under `.review/` is committed:
the mod adds it to `.git/info/exclude`.

## Docs

- [SPEC.md](SPEC.md): the full behaviour and the review file format.
- [RECIPE.md](RECIPE.md): the brief for building the mod from scratch, as
  Herdr's mod gallery expects.
- [mod/instructions.md](mod/instructions.md): what the agent gets.
