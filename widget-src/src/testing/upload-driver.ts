// The caller stubs the transport (fetch or labImport).
import { initialUpload, transition, type PickedFile, type UploadEvent, type UploadState } from '@roadmap/health-core/upload-flow';
import { runEffect, type UploadPort } from '../lib/upload-effects';
import { emptyHeld, readOutcome, type Held } from '../lib/upload-read';
import { isZip } from '../lib/file-kinds';
import type { HealthUploadAPI } from '../upload-entry';

export interface Driven {
  state: () => UploadState;
  held: Held;
  /** States in order, excluding the initial state. */
  states: UploadState[];
  send: (event: UploadEvent) => void;
  /** The review's results and notices. */
  outcome: (cloud?: boolean) => ReturnType<typeof readOutcome>;
}

/** The effects run on after drive returns. */
export function drive(upload: HealthUploadAPI, files: File[]): Driven {
  let s: UploadState = initialUpload('web');
  const held = emptyHeld(1);
  const states: UploadState[] = [];
  const port: UploadPort = {
    live: () => s,
    held: () => held,
    send: (event) => {
      const step = transition(s, event);
      if (step.state === s) return;
      s = step.state;
      states.push(s);
      for (const effect of step.effects) runEffect(port, effect);
    },
    open: async () => upload,
    prepare: async () => upload,
    pdfReader: () => {},
    reads: new Map(),
    unitSystem: 'si',
    save: () => {},
  };
  const picked: PickedFile[] = files.map((f, i) => {
    held.files.set(`f${i}`, { file: f });
    return { id: `f${i}`, name: f.name, bytes: f.size, kind: isZip(f) ? 'zip' : 'file' };
  });
  port.send({ type: 'picked', files: picked, needsConsent: false, now: new Date().toISOString() });
  return { state: () => s, held, states, send: port.send, outcome: () => readOutcome(s, held) };
}
