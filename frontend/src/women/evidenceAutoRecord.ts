/**
 * evidenceAutoRecord.ts — Phase 0.5 B1
 *
 * Module-level flag for the in-app "start capturing after unlock" intent.
 *
 * Replaces the ?record=1 URL-param approach so that an external deep-link or
 * a crafted URL can NEVER start the microphone or camera:
 *
 *   - Only code that runs inside this JavaScript bundle can call
 *     setEvidenceAutoRecord(). An outside link cannot import this module.
 *   - The locker screen reads consumeEvidenceAutoRecord() (not URL params)
 *     to decide what to start. It still requires the locker to be unlocked.
 */

export type EvidenceAutoAction = 'record' | 'photo';

let _pending: EvidenceAutoAction | null = null;

/** Call this BEFORE navigating to the evidence locker when you want it to
 *  start recording (default) or open the camera right after unlock. */
export function setEvidenceAutoRecord(action: EvidenceAutoAction = 'record'): void {
  _pending = action;
}

/** Returns the pending action (and clears it), or null if none was set. */
export function consumeEvidenceAutoRecord(): EvidenceAutoAction | null {
  const action = _pending;
  _pending = null;
  return action;
}
