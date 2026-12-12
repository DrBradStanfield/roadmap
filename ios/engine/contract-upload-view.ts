// uploadViewJson's answer as the apps read it (US-25 AC59): health-core UploadView (upload-view.ts) plus
// the door's engineError, typed for the generated Swift and Kotlin readers. It names only what an app
// reads, so it is a reading contract, not the whole view: a field the engine sends beyond it is ignored,
// and every field an older engine may leave out is optional here (absent or null reads as none). Its
// door is optional, so none of this is hashed: the bridge id stays.
import * as z from '../../packages/health-core/src/zod';

/** A field an app reads as none when it is absent or null. */
export const maybe = <T extends z.ZodMiniType>(type: T) => z.optional(z.nullable(type));
const words = z.string();

/** One read value: its test, the number and unit as printed, the read's question and unit note, its
 *  day and that day's words, the tick, and Replace (its word, spoken name, held row and whether it is on). */
const valueRow = z.object({
  fileId: words, ref: words, label: words, value: maybe(words), unit: maybe(words), question: maybe(words),
  unitNote: maybe(words), day: maybe(words), dayLine: maybe(words), held: maybe(words), conflict: maybe(words),
  ticked: z.boolean(), error: maybe(words), replace: maybe(words), replaceLabel: maybe(words), replaces: maybe(words),
  replacing: maybe(z.boolean()), copy: maybe(words),
}).check(z.meta({ id: 'UploadViewValueRow' }));

const fileLine = z.object({ fileId: words, name: words, line: words }).check(z.meta({ id: 'UploadViewFileLine' }));

/** One section, by its kind. Open: a kind this build does not list reads as unknown and draws nothing
 *  (the web-only undatedPrevious among them). */
const section = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('undated'), fileId: words, title: words, label: words, name: words, choose: maybe(words), chosen: maybe(words) }),
  z.object({ kind: z.literal('unsure'), title: words, footer: words, rows: z.array(valueRow) }),
  z.object({ kind: z.literal('failed'), title: words, rows: z.array(fileLine), retry: maybe(words) }),
  z.object({ kind: z.literal('notSaved'), title: words, lines: z.array(words), footer: words }),
]).check(z.meta({ id: 'UploadViewSection', open: true }));

const document = z.object({ fileId: words, title: words, kind: words, date: words, dateKnown: z.boolean(), kindKey: maybe(words), day: maybe(words) })
  .check(z.meta({ id: 'UploadViewDocument' }));

export const UPLOAD_VIEW = z.object({
  progress: maybe(z.object({ done: z.int(), total: z.int(), line: words, zip: maybe(words) }).check(z.meta({ id: 'UploadViewProgress' }))),
  summary: words,
  sections: z.array(section),
  sure: maybe(z.object({ line: words, showAll: words, rows: z.array(valueRow), hide: maybe(words) }).check(z.meta({ id: 'UploadViewSure' }))),
  documents: maybe(z.object({
    line: words, rows: z.array(document),
    kinds: maybe(z.array(z.object({ key: words, word: words }).check(z.meta({ id: 'UploadViewKind' })))),
    setDate: maybe(words), removeDate: maybe(words),
  }).check(z.meta({ id: 'UploadViewDocuments' }))),
  files: z.object({ row: words, rows: z.array(z.object({ fileId: words, name: words, status: words }).check(z.meta({ id: 'UploadViewFileRow' }))) })
    .check(z.meta({ id: 'UploadViewFiles' })),
  notices: z.array(fileLine),
  save: z.object({ label: words, enabled: z.boolean(), why: maybe(words), error: maybe(words) }).check(z.meta({ id: 'UploadViewSave' })),
  stop: maybe(z.object({ label: words }).check(z.meta({ id: 'UploadViewStop' }))),
  done: maybe(z.object({ line: words, archived: maybe(words), unstored: maybe(words), skipped: maybe(z.array(words)), notSaved: maybe(z.array(words)) })
    .check(z.meta({ id: 'UploadViewDone' }))),
  alreadySaved: maybe(words),
  phase: maybe(words),
  refused: maybe(words),
  closeEnabled: maybe(z.boolean()),
  doneLabel: maybe(words),
  engineError: maybe(words),
  editable: maybe(z.boolean()),
  /** What this page would write, sent back untouched on saveStarted. */
  reviewed: maybe(z.array(z.object({ file: words, ref: words, lab: z.boolean() }).check(z.meta({ id: 'UploadViewReviewed' })))),
}).check(z.meta({ id: 'UploadView' }));
