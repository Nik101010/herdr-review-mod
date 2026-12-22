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

Cmd-clicking review files (see Use) needs a personal layout: Herdr uses mod
link handlers only there. Clone `main` once (palette → *Duplicate layout*,
or `herdr-app do layout.clone '{"name":"main","as":"main-mine"}'`); Herdr
adds the mod to the clone's `link_handlers` itself. A clone isn't updated
with Herdr's `main`; clone again to pick up its changes.

A **Review** button beside *Files* and *Changes* opens Start review. The tab
row can't take buttons from mods, so the button is a block of its own: in the
clone, replace the `tabs` block (`"mod": "sheet-tabs"`, 46 px high) with a row
of that block (`"size": {"weight": 1}`) and
`{"id": "review-button", "type": "block", "content": {"mod": "review", "props": {"button": true}}, "size": {"px": 92}, "window_drag": true}`,
the row taking the 46 px.

## Use

1. Command palette → **Start review**.
2. Pick the **Repository**: the one you're in (`.`), or another folder
   (`../web`, an absolute path). Then **Local changes** (HEAD ↔ working
   tree) or **Branches** (what B adds since it branched off A). Optionally
   pick:
   - a worktree, when the repo has several;
   - more repos with *+ Add another repository*, for a change that spans
     several;
   - where the review file goes, when the repo isn't the one you started in:
     the start folder or the repo;
   - an existing review file to continue;
   - the MR/PR reference.
3. Open it in **This tab** (your focused terminal moves below the review) or
   in a **New tab** (a plain shell in the folder you started in). Start your
   agent there yourself.

To pick up an earlier review, pick its file in step 2 and click *↺ Restore
its repositories*: the repos and branches come from the file's header. A
branch deleted since then is compared at the commit the header recorded.
Cmd-clicking a review file's path in a terminal does the same in one step.

In the review pane:

- **Projects:** the switcher above the file tree shows one repo of the review
  at a time. Its list switches and has *+ Add repository*. The notes list
  covers all repos, grouped by repo.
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
  - `Notes ● n | ● n · n closed` counts open notes, yours and the agent's.
    Click it for the list of all notes and the notes on the whole review.
  - The sliders icon filters notes by author, status, agreement, category and
    comment, each value with how many notes have it. Hidden ones leave the notes list, the file list and the diff;
    the counts in the header stay. By default closed notes are hidden. *Save as default*
    makes your choice the default for new reviews. *Reset* goes back to the
    default, *Reset default* back to the built-in one.
  - The review file's name shows what the review compares, per repo:
    branches, tags or commits (or local changes against HEAD), where they
    are now, whether they moved since the review started, the merge base and
    what of the base isn't in the diff. *Path → chat* there pastes the review
    file's path into the chat.
  - *New version* starts the next version of the review file.

### Notes

There is one kind of note, written by you (blue) or by the agent (purple).
Each has:

- a **category**, picked by its author: *comment* (a plain remark;
  the default), *explanation*, *hint*, *question* or *finding* (you pick it in the
  note editor). It comes first on a card and in the notes list, tagged in
  its own colour;
- a **status**: *open* or *closed* (*Close* / *Reopen*; closed notes fade);
- **agreement**: the other party agrees, disagrees or hasn't said yet. You
  answer the agent's notes and replies with *Agree* / *Disagree* (a second
  click takes it back); the agent marks yours in the file;
- **replies**: *Reply* adds yours under the note, the agent answers there
  too; the card shows the thread. Hover one of yours for *Edit* / *Delete*;
- a **comment** the agent drafts to post on the code host, and when it was
  posted. This is independent of open/closed: a posted note can stay open
  while the discussion goes on.

Category, status, agreement and comment are only for filtering. *Edit* and
*Delete* are for your own notes. A note on code outside the diff opens in
place in the notes list (with its code), or from *Notes outside this diff*
under the file list.

### Working with the agent

When a review opens, the mod copies the format description to
`.review/herdr-review-mod-instructions.md` next to the review file. The review
file's header points there. So *Path → chat* (under the review file's name) plus a sentence like
"draft comments for my notes" is enough for an agent to find its way.

An agent that is to prepare or open reviews itself needs the format first,
especially one on another machine: *Agent instructions → chat* at the top of
the start dialog pastes them into the focused terminal (not sent), with a
line asking the agent to keep them and save them next to review files it
creates.

Agents can also bring up the review for you, with a file, lines, view and
filter of their choosing. An agent on the machine the Herdr app runs on can
open it directly with `mod/open`. Any agent, remote ones included, can print
the same target as a `file://` link for you to Cmd-click. Which of these
your agent does, if any, is up to you.
The review opens above the agent's terminal, in place of the review already
open there.

The instructions are a pure format reference: references, the review file,
what the mod writes, opening a review. They don't tell the agent how to work
(when to reply, draft or post comments, close notes, or leave source code
alone), nor how to word comments. Teach your agent that yourself, per person
or project. Nothing under `.review/` is committed:
the mod adds it to `.git/info/exclude`.

## Keys

The review pane is focusable: clicking a line or a file gives it the
keyboard, and so does `pane.go` (`cmd-alt-↑/↓` by default). The mod binds
no keys itself. Bind the actions you want in the `mod:review` section of
`~/.config/herdr-app/keys.json`. They work only while a review pane has the
keyboard:

```json
"mod:review": {
  "d": "review.next_change", "shift-d": "review.prev_change",
  "c": "review.next_note",   "shift-c": "review.prev_note",
  "n": "review.add_note",    "shift-n": "review.add_file_note",
  "cmd-f": "review.search",  "g": "review.filter",
  "l": "review.line",
  "v": "review.toggle_view", "o": "review.notes",
  "escape": "review.close"
}
```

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

Single letters are fine. Herdr's bindings come before a text field, so while
the search, line or filter field or the note editor has the keyboard, the
mod types the bound character into it instead of running the action. It
looks the character up in `keys.json`, so a letter (or `shift-`letter) bound
twice types the first match. Keys with `cmd`, `ctrl` or `alt`, and `escape`,
always run their action.
Don't bind `enter`: the search and line fields need it.

## Docs

- [SPEC.md](SPEC.md): the full behaviour and the review file format.
- [RECIPE.md](RECIPE.md): the brief for building the mod from scratch, as
  Herdr's mod gallery expects.
- [mod/instructions.md](mod/instructions.md): what the agent gets.
