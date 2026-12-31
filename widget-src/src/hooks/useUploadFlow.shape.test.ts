// US-12 AC26: the web's upload adapter holds no mode of its own. The upload's one named state is
// health-core's upload-flow.ts; the hook keeps, beside it, only view state (the connect-first skip),
// the state read synchronously, data held by file id or run, and synchronous claims. A boolean,
// a timer or a second phase here would be a mode beside the state (.claude/skills/untangle).
import { readCode } from '../../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readCode(join(__dirname, 'useUploadFlow.ts'));
const read = readCode(join(__dirname, '../lib/upload-read.ts'));
/** The field names of one interface in upload-read.ts. */
const fieldsOf = (name: string) => {
  const line = read.match(new RegExp(`export interface ${name} \\{ (.*) \\}\\n`));
  if (line) return [...line[1].matchAll(/(?:^|; )(\w+)\??:/g)].map((m) => m[1]);
  const body = read.match(new RegExp(`export interface ${name} \\{\\n([\\s\\S]*?)\\n\\}`))![1];
  return [...body.matchAll(/^  (\w+)\??:/gm)].map((m) => m[1]);
};
const all = (re: RegExp) => [...source.matchAll(re)].map((m) => m[1]);

describe('US-12 AC26: the upload adapter holds no mode beside the shared state', () => {
  it('its React state is the shared state, and the connect-first skip, nothing else', () => {
    // The engine is in the flow's own chunk (lib/upload-bundle.ts, US-12 AC34): data the list and the Save read, never state.
    expect(all(/const \[(\w+)(?:, \w+)?\] = useState/g)).toEqual(['upload', 'skipArchive']);
  });

  it('its refs are the state read synchronously, held data and claims: none starts as a boolean', () => {
    expect(all(/const (\w+) = useRef/g)).toEqual(['live', 'held', 'prepared', 'reviewCounts', 'reviewEnded', 'outcomeSent', 'endReview', 'props', 'port']);
    expect(source).not.toMatch(/useRef(<boolean>)?\((true|false)\)/);
  });

  it('it moves the state only through the shared transition, and keeps no timer', () => {
    expect(source).not.toMatch(/useReducer|setTimeout|setInterval/);
    expect(all(/setUpload\(([^)]*)\)/g)).toEqual(['step.state']);
  });

  // Adversary R2: a mode hidden in a field of a ref object is still a mode beside the state.
  it('the data the refs hold has only bytes, pages, per-file words, the pick\'s counts and the call that answers the Inbox: no run outcome, no failure, no flag', () => {
    expect(fieldsOf('Held')).toEqual(['run', 'leftOut', 'docx', 'known', 'files', 'finish']);
    // Whether an Inbox review is open is the state's `inbox` alone. The window keeps only its two calls.
    expect(readCode(join(__dirname, '../lib/inbox-review.ts')).match(/^  \w+(?=\??:)/gm)).toEqual(['  open', '  discard']);
    expect(fieldsOf('HeldFile')).toEqual(['file', 'entry', 'pages', 'note']);
    // One run's preparation: promises of the bundle, its one PDF reader load, and the call that ends its
    // listing wait, which the state decides (`listingEnded`); no flag (US-12 AC36).
    expect(source).toMatch(/type Prepared = \{ run: number; open: Promise<HealthUploadAPI \| null>; ready: Promise<HealthUploadAPI \| null>; pdf: \(\) => Promise<void>; listed: \(\) => void \};/);
    expect(source).toMatch(/useRef<Prepared \| null>\(null\)/);
    // The pending Save's counts only: no outcome of a Save is held beside the state (mount 3b).
    expect(source).toMatch(/useRef<ProductEventMetadata \| undefined>\(undefined\)/);
    expect(source).not.toMatch(/SaveOutcome/);
    expect(read).not.toMatch(/\b(stopped|failure|refused|status|phase|mode)\??:/);
  });
});
