// Git helpers. Every call runs on the repo's machine (`on`: null = this computer).
import { exec } from "herdr";

// Reads write nothing under .git, so folder watches don't trigger themselves.
const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

export async function git(cwd, args, on) {
  const r = await exec("git", [...READ, ...args], { cwd, on });
  return { ok: r.code === 0, out: r.stdout.replace(/\n$/, ""), err: r.stderr.trim() };
}

// The repo's top folder, or null outside git.
export async function repoRoot(folder, on) {
  if (!folder) return null;
  const r = await git(folder, ["rev-parse", "--show-toplevel"], on);
  return r.ok ? r.out : null;
}

// Local and remote branches, most recently committed first.
export async function branches(root, on) {
  // Full names: the short name of refs/remotes/origin/HEAD is just "origin".
  const r = await git(root, ["for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes"], on);
  if (!r.ok) return [];
  return r.out.split("\n")
    .filter((ref) => ref && !ref.endsWith("/HEAD"))
    .map((ref) => ref.replace(/^refs\/(heads|remotes)\//, ""));
}

export async function currentBranch(root, on) {
  const r = await git(root, ["branch", "--show-current"], on);
  return r.ok && r.out ? r.out : null;
}

// The branch a feature branch is usually compared with: origin's default,
// else main, master or develop if one exists.
export async function defaultBase(root, on, known) {
  const r = await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], on);
  if (r.ok && r.out) {
    const local = r.out.replace(/^origin\//, "");
    return known.includes(local) ? local : r.out;
  }
  return ["main", "master", "develop"].find((b) => known.includes(b)) ?? null;
}

// What local mode compares the working tree with: HEAD, or git's empty tree
// in a repo without commits (then every file is added).
export async function localBase(root, on) {
  if ((await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], on)).ok) return "HEAD";
  const empty = await git(root, ["hash-object", "-t", "tree", "/dev/null"], on);
  if (!empty.ok) throw new Error(empty.err || "Couldn't find git's empty tree.");
  return empty.out;
}

export async function verify(root, ref, on) {
  return (await git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], on)).ok;
}

// The repo's worktrees, main first: [{ path, branch }] (branch null when detached).
export async function worktrees(root, on) {
  const r = await git(root, ["worktree", "list", "--porcelain"], on);
  if (!r.ok) return [];
  return r.out.split("\n\n").map((block) => {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null;
    return path && !/^(bare|prunable)/m.test(block) ? { path, branch } : null;
  }).filter(Boolean);
}
