// The door to zod's classic build, for server-only code (MCP tools, app/): never import it from a
// module a browser bundle or the iPhone engine reaches (zod-bundles.test.ts). The shared door is
// zod.ts (mini). `jitless`: zod.ts says why.
import { config } from 'zod';

config({ jitless: true });

export * from 'zod';
