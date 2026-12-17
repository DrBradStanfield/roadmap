/**
 * US-07 AC17 (Brad 2026-11-20), as amended by US-15 AC110 (owner, 2026-12-18): the chat words medicines as
 * general education, the same for every reader, never as an instruction or a step for this user, and never
 * grades a user's number or tells them they have a condition.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

const lines = readFileSync('app/lib/chat-system-prompt.md', 'utf-8').split('\n');

describe('US-07 AC17: the chat prompt frames medicines and ranges', () => {
  // US-15 AC110 (owner, 2026-12-18): medicines are general education, the same for every reader.
  it('medicines, dose changes and supplements are general education, never personal and never instructions', () => {
    const rule = lines.find((l) => l.includes('When a reply mentions a medicine, a dose change or a supplement')) ?? '';
    expect(rule).toContain('describe it as general education');
    expect(rule).toContain('With his patients, Dr Brad generally discusses a low-dose statin first, then ezetimibe');
    expect(rule).toContain('never say it applies to this user or follows from their numbers');
    expect(rule).toContain('never tell the user to start, stop, take, raise or switch one');
    expect(rule).not.toContain('Consider discussing a statin with your doctor');
  });

  it('the sticky refusal stance encourages general phrasings, never one tied to these values', () => {
    const rule = lines.find((l) => l.startsWith('- **Refusal stance is sticky across turns.**')) ?? '';
    expect(rule).toContain('*"With his patients, Dr Brad generally discusses X, then Y, then Z"*, *"Guidelines describe X as an option doctors consider"*, *"Doctors may test for X in this situation"*, *"Bring these values to your next appointment"*.');
    expect(rule).not.toContain('given these values');
  });

  it('never grades a user number and states a doctor confirms a diagnosis', () => {
    const rule = lines.find((l) => l.startsWith("- Never grade a user's number as normal, abnormal")) ?? '';
    expect(rule).toContain('Never grade a user\'s number');
    expect(rule).toContain('never tell the user they have or do not have a condition');
    expect(rule).toContain('a doctor confirms a diagnosis');
  });
});
