// Server only. Never import this from code reachable by browsers or the iPhone engine.
// Use zod.ts for shared code.
import { config } from 'zod';

config({ jitless: true });

export * from 'zod';
