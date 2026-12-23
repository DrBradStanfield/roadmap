// The library's page parts, read by the library doors and by the screen answer's question cards (US-77 AC32).
import * as z from '../../packages/health-core/src/zod';
import { text } from './contract-wire';

const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paragraph'), text }),
  z.object({ kind: z.literal('bullets'), items: z.array(text) }),
  z.object({ kind: z.literal('steps'), items: z.array(text) }),
  z.object({ kind: z.literal('view'), label: text, paragraphs: z.array(text) }),
  z.object({ kind: z.literal('note'), text }),
]).check(z.meta({ id: 'LibraryBlock', open: true }));
export const section = z.object({ heading: text, blocks: z.array(block) }).check(z.meta({ id: 'LibrarySection' }));
export const source = z.object({ label: text, url: text }).check(z.meta({ id: 'LibrarySource' }));
/** A link to a library page: aboutPageFor's and guideLinkFor's answer. */
export const libraryLink = z.object({ id: text, title: text, label: z.optional(z.nullable(text)) }).check(z.meta({ id: 'LibraryLink' }));
