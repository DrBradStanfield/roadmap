import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";

// Prefixes with _ or - cannot sit inside standard base64.
export const NW = "(?<![A-Za-z0-9])";
// Alphanumeric prefixes can occur inside base64. Allow a preceding / only in // or :/.
export const NB = "(?<![A-Za-z0-9+])(?<!(?<![:/])/)";
// Report only file and shape, never matched text.
// Assemble test fixtures at run time.
export const PATTERNS = {
  shopify: `${NW}shp(?:ss|at|ca|pa)_[a-fA-F0-9]{16}`,
  // Only plain sk- needs a digit within 100 characters so words like sk-learn pass.
  openai_anthropic: `${NW}sk-(?:(?:proj|svcacct|admin|ant)-[A-Za-z0-9_-]{20}|(?=[A-Za-z0-9_-]{0,99}\\d)[A-Za-z0-9_-]{20})`,
  stripe: `${NW}[sr]k_live_[A-Za-z0-9]{10}`,
  aws_access_key: `${NB}AKIA[0-9A-Z]{16}`,
  google_api_key: `${NB}AIza[0-9A-Za-z_-]{35}`,
  slack_token: `${NW}xox[abposr]-[A-Za-z0-9-]{10}`,
  github_token: `${NW}gh[pousr]_[A-Za-z0-9]{36}`,
  github_pat: `${NW}github_pat_[A-Za-z0-9_]{10}`,
  google_oauth_secret: `${NW}GOCSPX-[A-Za-z0-9_-]{10}`,
  google_oauth_token: `${NB}ya29\\.[A-Za-z0-9_-]{10}`,
  private_key: "-----BEGIN [A-Z ]{0,20}PRIVATE KEY-----(?:\\\\[rn]|\\s){1,8}[A-Za-z0-9+/]{40}",
  discord_webhook: "discord(?:app)?\\.com/api/webhooks/\\d{17,20}/",
  slack_webhook: "hooks\\.slack\\.com/services/[A-Za-z0-9]{8}",
  gitlab_token: `${NW}glpat-[A-Za-z0-9_-]{10}`,
  meta_token: `${NB}EAA[A-Za-z0-9]{50}`,
};

export const GIT_CHECKOUT_VARS = Object.freeze(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']);
export const checkoutEnv = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => !GIT_CHECKOUT_VARS.includes(key)));

const realFolder =(d) => { try { const st = lstatSync(d); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; } };

// Use the real path of the main checkout. Never fall back to cwd or a linked worktree.
export const mainOf = (dir) => {
  try {
    // GIT_DIR and friends could redirect the answer to another repo.
    const env = checkoutEnv(process.env);
    const common = execFileSync("git", ["-C", dir, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (basename(common) === ".git" && realFolder(common)) return realpathSync(dirname(common));
  } catch {}
  return null;
};
