// Fields an older engine may omit must stay optional. The optional door is outside the bridge hash.
import * as z from '../../packages/health-core/src/zod';

// Swift and Kotlin readers ignore extra fields and read absent or null optional fields as none.
export const maybe = <T extends z.ZodMiniType>(type: T) => z.optional(z.nullable(type));
const words = z.string();

// Value and unit are as printed. `replaceLabel` is the spoken name for Replace.
// `replaces` identifies the held row. `replacing` says whether Replace is on.
const valueRow = z.object({
  fileId: words, ref: words, label: words, value: maybe(words), unit: maybe(words), question: maybe(words),
  unitNote: maybe(words), day: maybe(words), dayLine: maybe(words), held: maybe(words), conflict: maybe(words),
  ticked: z.boolean(), error: maybe(words), replace: maybe(words), replaceLabel: maybe(words), replaces: maybe(words),
  replacing: maybe(z.boolean()), copy: maybe(words),
}).check(z.meta({ id: 'UploadViewValueRow' }));

const fileLine = z.object({ fileId: words, name: words, line: words }).check(z.meta({ id: 'UploadViewFileLine' }));

// Generated readers treat unlisted kinds as unknown. The apps draw nothing for them.
const section = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('undated'), fileId: words, title: words, label: words, name: words, choose: maybe(words), chosen: maybe(words) }),
  z.object({ kind: z.literal('unsure'), title: words, footer: words, rows: z.array(valueRow) }),
  z.object({ kind: z.literal('failed'), title: words, rows: z.array(fileLine), retry: maybe(words) }),
  z.object({ kind: z.literal('notSaved'), title: words, lines: z.array(words), footer: words }),
]).check(z.meta({ id: 'UploadViewSection', open: true }));

const document = z.object({ fileId: words, title: words, kind: words, date: words, dateKnown: z.boolean(), kindKey: maybe(words), day: maybe(words) })
  .check(z.meta({ id: 'UploadViewDocument' }));

// A stool test the report prints. `ready` rows go back on saveStarted as `reviewedFits`.
const fit = z.object({
  fileId: words, title: words, printed: maybe(words), line: maybe(words), ready: z.boolean(),
  day: maybe(words), dayLabel: maybe(words), pickerLine: maybe(words),
  screening: maybe(z.object({
    checked: z.boolean(), disabled: z.boolean(),
    result: maybe(z.object({
      label: words, value: words, hint: maybe(words),
      options: z.array(z.object({ value: words, label: words }).check(z.meta({ id: 'UploadViewFitOption' }))),
    }).check(z.meta({ id: 'UploadViewFitResult' }))),
  }).check(z.meta({ id: 'UploadViewFitTick' }))),
}).check(z.meta({ id: 'UploadViewFit' }));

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
  files: z.object({ row: words, rows: z.array(z.object({ fileId: words, name: words, status: words, notFullyRead: maybe(z.boolean()) }).check(z.meta({ id: 'UploadViewFileRow' }))) })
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
  fits: maybe(z.array(fit)),
  /** A letter's screening update. `ready` rows go back as `reviewedLetters`. */
  letters: maybe(z.array(fit)),
}).check(z.meta({ id: 'UploadView' }));
