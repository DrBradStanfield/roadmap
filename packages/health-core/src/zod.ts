// Import Zod through this module in browser and iPhone code. Set jitless before building schemas.
// Otherwise Zod can compile parsers with new Function.
import { config, memoizer } from 'zod/mini';
import en from 'zod/v4/locales/en.js';

// Mini needs explicit English messages and cycle-safe memoization to match classic.
config({ jitless: true, memoizer: memoizer() });
config(en());

export * from 'zod/mini';
// Exported directly because `z.core.$ZodError` pulls all of `zod/v4/core` (every locale) into the bundle.
export { $ZodError } from 'zod/v4/core';
