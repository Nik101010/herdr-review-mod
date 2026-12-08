// Herdr commands that report what they made: `herdr-app do` prints it; run() returns nothing.
import { exec } from "herdr";

export async function app(command, args) {
  for (const [k, v] of Object.entries(args)) if (v === undefined || v === null) throw new Error(`${command}: missing ${k}`);
  const flags = Object.entries(args).flatMap(([k, v]) => [`--${k}`, typeof v === "string" ? v : JSON.stringify(v)]);
  const r = await exec("herdr-app", ["do", command, ...flags]);
  let out = null;
  try { out = JSON.parse(r.stdout); } catch {}
  if (r.code !== 0 || !out || out.error) throw new Error(out?.error || r.stderr.trim() || `${command} failed`);
  return out;
}
