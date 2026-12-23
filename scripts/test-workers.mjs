// No shebang. Vite bundles this file into the configs, and #! mid-bundle is a syntax error.
import os from 'node:os';

export const workerCap = (env = process.env, cpus = os.cpus().length) =>
  Number(env.TEST_ALL_MAX_WORKERS) > 0 ? String(Number(env.TEST_ALL_MAX_WORKERS)) : String(Math.max(2, Math.floor(cpus / 4)));

export const inCI = (env = process.env) => !!env.CI && env.CI !== 'false' && env.CI !== '0';
