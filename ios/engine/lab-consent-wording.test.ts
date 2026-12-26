// Dropbox or Google Drive sync saves the original of a report picked from Files.
// A photo or scan carries no original.
import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const swift = readCode(join(__dirname, '../HealthRoadmap/Chat/AIConsent.swift'));
const labBranch = swift.slice(swift.indexOf('} else {'), swift.indexOf('Button(action: agree)'));
const labLine = /Text\("(The values you confirm[^"]*)"\)/.exec(labBranch)?.[1] ?? '';

describe('US-52 AC13e: the lab-upload consent says where the report is kept', () => {
  it('finds the lab-upload line', () => {
    expect(labLine).not.toBe('');
  });

  it('no longer says the report is not kept', () => {
    expect(labLine).not.toMatch(/not kept/i);
  });

  it('says a report picked from Files is also saved when the record syncs with Dropbox or Google Drive', () => {
    expect(labLine).toContain('If your record syncs with Dropbox or Google Drive, a report you pick from Files is also saved there.');
  });

  it("leaves the server's no-copy promise to the paragraph that already makes it", () => {
    expect(swift).toContain("Dr Brad's server keeps none of it.");
    expect(labLine).not.toMatch(/server/i);
  });
});

it('US-25 AC83: the lab-upload consent says Anthropic reads the values, not that it writes an answer', () => {
  expect(labBranch).toContain('the company that makes the Claude AI, which reads the values.');
  expect(labBranch).not.toContain('writes the answer');
  expect(swift).toContain('Anthropic (Claude AI), which writes the replies.');
});
