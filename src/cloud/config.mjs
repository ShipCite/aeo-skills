/**
 * Where the ShipCite sign-in is kept: one JSON file in the user's config folder, never in a
 * repository. The folder is private to the user (0700) and so is the file (0600).
 *
 *   { "version": 1, "apiUrl": "https://shipcite.com", "key": "sc_live_…" }
 *   { "version": 1, "apiUrl": "https://shipcite.com", "oauth": { "clientId", "accessToken", "refreshToken", "expiresAt" } }
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** `$XDG_CONFIG_HOME/shipcite`, else `~/.config/shipcite`; on Windows `%APPDATA%\shipcite`. */
export function configDir(env = process.env, platform = process.platform) {
  if (platform === "win32") return join(env.APPDATA || join(homedir(), "AppData", "Roaming"), "shipcite");
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "shipcite");
}

export const configPath = (env = process.env) => join(configDir(env), "config.json");

/** The stored sign-in, or null when there is none or the file cannot be read as one. */
export function readConfig(env = process.env) {
  try {
    const data = JSON.parse(readFileSync(configPath(env), "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

/** Writes the sign-in whole (a private temporary file, then a rename), and keeps the folder and file private. */
export function writeConfig(data, env = process.env) {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = configPath(env);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ version: 1, ...data }, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  // mkdir and writeFile leave the mode of a folder or file that was already there; Windows has no such modes.
  if (process.platform !== "win32") {
    chmodSync(dir, 0o700);
    chmodSync(file, 0o600);
  }
  return file;
}

/** Deletes the stored sign-in. True when there was one. */
export function clearConfig(env = process.env) {
  const file = configPath(env);
  const had = existsSync(file);
  rmSync(file, { force: true });
  return had;
}

/** A credential as it may be shown: its kind and last four characters, never more. */
export const masked = (secret) => (typeof secret === "string" && secret.length >= 12 ? `…${secret.slice(-4)}` : "…");
