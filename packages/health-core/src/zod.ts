// The door to zod for everything the browser bundles and the iPhone engine run: zod's mini build,
// about a third of the classic build's bytes. Server-only code (MCP, app/) takes zod-classic.ts;
// zod-bundles.test.ts fails if a bundled entry pulls the classic build in.
// `jitless` keeps zod from compiling object parsers with `new Function` (CLAUDE.md: no eval /
// new Function, a dependency's included). Zod reads it when an object schema is built, so every
// module that builds a schema takes `* as z` from a door, never from 'zod' (zod.test.ts holds that).
// The classic build sets English messages and the cycle-safe memoizer on its own; mini sets
// neither, so both are set here: messages and parsed output stay those of the classic build.
import { config, memoizer } from 'zod/mini';
import en from 'zod/v4/locales/en.js';

config({ jitless: true, memoizer: memoizer() });
config(en());

export * from 'zod/mini';
// The error class by itself: reaching it as `z.core.$ZodError` keeps all of `core` (every locale) in the engine bundle.
export { $ZodError } from 'zod/v4/core';
