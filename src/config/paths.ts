import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_REDIRECT_URI = "http://127.0.0.1:53682/callback";

export function defaultConfigDir(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  if (env.XREAD_CONFIG_DIR) return env.XREAD_CONFIG_DIR;
  if (process.platform === "win32") {
    return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "xread");
  }
  return join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "xread");
}
