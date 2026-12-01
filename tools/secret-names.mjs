// Credential-name rule, in a module with no side effects, for tools/agent-channel.mjs. Moved verbatim from the
// retired Codex review wrapper (tools/codex-review-names.mjs, 2026-11-30). Credential shapes: tools/secret-rules.mjs.

/**
 * Credential names: a file name is a credential file's when, in any case,
 * it matches one of these globs:
 *   `.env*`          starts with .env: .env, .env.local, .env~, .env-old, .env_backup, .envrc
 *   `*.env`          ends with .env: prod.env, a keys.env/ directory
 *   `*.env.*`        holds ".env.": secrets.env.bak, prod.env.local
 *   `env.<stage>`, `env.<stage>.*`  for the ENV_STAGES words: env.local, env.production.bak
 * Deliberately NOT matched: environment.ts, env.ts, env.d.ts, env.test.ts,
 * vite-env.d.ts, dotenv.js, a src/env/ directory. Code named `<x>.env.<ext>`
 * (config/prod.env.js, app.env.ts) IS a credential file (fail-closed on
 * purpose). `.env.example` is included: a template can gain a real value,
 * and nothing here can tell which.
 */
const ENV_STAGES = ["local", "dev", "development", "prod", "production", "staging", "secret", "secrets", "backup", "bak", "old", "orig"];
const SECRET_GLOBS = [".env*", "*.env", "*.env.*", ...ENV_STAGES.flatMap((s) => [`env.${s}`, `env.${s}.*`])];
const SECRET_NAME = new RegExp(`^(?:${SECRET_GLOBS.map((g) => g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")).join("|")})$`, "i");
export const isSecretName = (c) => SECRET_NAME.test(c);
