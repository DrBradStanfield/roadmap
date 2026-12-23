// Treat <x>.env.<ext> as a credential file even when it looks like code.
// Include .env.example because a template can gain a real value.
const ENV_STAGES = ["local", "dev", "development", "prod", "production", "staging", "secret", "secrets", "backup", "bak", "old", "orig"];
const SECRET_GLOBS = [".env*", "*.env", "*.env.*", ...ENV_STAGES.flatMap((s) => [`env.${s}`, `env.${s}.*`])];
const SECRET_NAME = new RegExp(`^(?:${SECRET_GLOBS.map((g) => g.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")).join("|")})$`, "i");
export const isSecretName = (c) => SECRET_NAME.test(c);
