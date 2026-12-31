import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { currentCloudProof } from '../src/lib/roadmap-data';
import { logOffId, ownLogOffHasBegun } from '../src/lib/storage';
import { hasUnfinished } from '../src/lib/unfinished';
import type { Unconfirmed } from '../src/storage/cloud-proof';

type Check = { kind: 'idle' } | { kind: 'checking' } | ({ kind: 'asking'; unfinished: boolean } & Unconfirmed);
const IDLE: Check = { kind: 'idle' };
const UNKNOWN: Unconfirmed = { erase: false, changes: true };

/** US-09 AC89: a press logs off only once the cloud has shown it holds everything, or asks. Leaving the step
 *  ends the attempt, so a late answer logs nobody off. `crashed`: the page that held the typing is gone. */
export function useLogOffCheck(crashed: boolean, logOff: () => void) {
  const [check, setCheck] = useState(IDLE);
  const attempt = useRef(0);
  useEffect(() => {
    const end = () => { attempt.current++; setCheck(IDLE); };
    window.addEventListener('pagehide', end); // Back can show this page again
    return () => { attempt.current++; window.removeEventListener('pagehide', end); };
  }, []);

  const go = () => { setCheck(IDLE); logOff(); };
  const press = async () => {
    if (check.kind !== 'idle') return;
    if (ownLogOffHasBegun()) return go(); // finishes a wipe that was refused (AC86)
    const [mine, id] = [++attempt.current, logOffId()];
    setCheck({ kind: 'checking' });
    const proof = currentCloudProof();
    const lacks = !proof ? UNKNOWN : crashed ? proof.unread() : await proof.take();
    if (mine !== attempt.current) return;
    if (logOffId() !== id) return setCheck(IDLE); // another tab logged off, and may have signed in again
    const unfinished = hasUnfinished();
    if (lacks || unfinished) return setCheck({ kind: 'asking', erase: false, changes: false, ...lacks, unfinished });
    go();
  };
  // The second click of a double click on "Log off" never answers the question it opened.
  const confirm = (event: MouseEvent) => { if (event.detail < 2) go(); };
  return { check, press: () => void press(), confirm };
}
