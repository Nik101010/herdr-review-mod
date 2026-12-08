// Herdr's key bindings come before a text field, so a letter bound to a
// review command never reaches the field that has the keyboard. While one
// has it, the command's key (looked up in keys.json) is typed there instead.
import { readTextFile, appHome } from "herdr";

// A key that types a character: "n", "shift-n" (N), "/".
const typable = (key) => /^(shift-)?[^-]$/.test(key) || key === "-";
const charOf = (key) => key.startsWith("shift-") ? key.slice(6).toUpperCase() : key;

// Types the key bound to review.<name> into `field`; false when none types.
export async function typeKey(name, field) {
  let keys = {};
  try { keys = JSON.parse((await readTextFile(`${appHome()}/keys.json`)) ?? "{}")["mod:review"] ?? {}; } catch {}
  const key = Object.keys(keys).find((k) => keys[k] === `review.${name}` && typable(k));
  if (!key) return false;
  field.replace(charOf(key));
  return true;
}
