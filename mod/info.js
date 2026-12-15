// What a project of the review compares, for the review file's info popup:
// which refs (branch, tag, commit), where they are now and where they were
// when the review started, and what the diff leaves out.
import { git } from "./git.js";
import { usableRef } from "./notes.js";

const KINDS = [["refs/heads/", "branch"], ["refs/remotes/", "remote branch"], ["refs/tags/", "tag"]];

// Short shas of different lengths name the same commit when one starts with the other.
const same = (a, b) => Boolean(a && b) && (a.startsWith(b) || b.startsWith(a));

async function count(repo, range, on) {
  const r = await git(repo, ["rev-list", "--count", range], on);
  return r.ok ? +r.out : null;
}

// One side: { ref, used, kind, sha, subject, when, recorded, moved, gone }.
async function side(p, which, on) {
  const ref = p[which], recorded = p.at?.[which] ?? null;
  const used = (await usableRef(p, which, on)) ?? ref;
  const gone = used !== ref; // the branch is gone: its recorded commit is compared
  const full = (await git(p.repo, ["rev-parse", "--symbolic-full-name", used], on)).out;
  const kind = used === "HEAD" ? "HEAD" : KINDS.find(([prefix]) => full.startsWith(prefix))?.[1] ?? "commit";
  const log = await git(p.repo, ["log", "-1", "--format=%h%x00%s%x00%cr", used, "--"], on);
  const [sha, subject, when] = log.ok ? log.out.split("\0") : [null, null, null];
  const info = { ref, used, kind, sha, subject, when, recorded, gone, moved: null };
  // Commits added since the review started (or 0 when it was reset elsewhere).
  if (!gone && recorded && sha && !same(recorded, sha)) info.moved = await count(p.repo, `${recorded}..${used}`, on);
  if (kind === "HEAD") info.branch = (await git(p.repo, ["branch", "--show-current"], on)).out || null;
  return info;
}

export async function compared(p, on) {
  const base = await side(p, "base", on);
  if (p.mode === "local") return { local: true, base };
  const head = await side(p, "head", on);
  const mb = await git(p.repo, ["merge-base", base.used, head.used], on);
  const mergeBase = mb.ok ? mb.out.slice(0, Math.max(7, base.sha?.length ?? 7)) : null;
  // Commits on base since head branched off: not in the diff.
  const ahead = mergeBase && !same(mergeBase, base.sha) ? await count(p.repo, `${mergeBase}..${base.used}`, on) : 0;
  return { local: false, base, head, mergeBase, ahead };
}

// "Branch ↔ branch", "Commit ↔ branch", …: head first, as in the title.
export function kinds(c) {
  const name = (s) => s.gone ? "commit" : s.kind;
  const text = `${name(c.head)} ↔ ${name(c.base)}`;
  return text[0].toUpperCase() + text.slice(1);
}
