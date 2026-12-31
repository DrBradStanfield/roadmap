// Limits: a regex, not a parser. A save spread over several lines is not seen.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../tests/source-code.mjs';

const APP = join(__dirname, '..', 'HealthRoadmap');
const code = (file: string) => readCode(join(APP, file)) as string;
const swift = (readdirSync(APP, { recursive: true }) as string[]).filter(file => file.endsWith('.swift'));

it('US-25 AC69b every save that iOS stages is known here', () => {
  const saves: Record<string, string[]> = {};
  for (const file of swift.filter(name => !name.startsWith('App/Demo')).sort()) {
    for (const line of code(file).split('\n')) {
      if (!/\.atomic\b|\bwrite\(.*\bto: /.test(line) || line.includes('func write')) continue;
      (saves[file] ??= []).push(/\bto: ((?:[^,()]|\([^)]*\))+)/.exec(line)?.[1] ?? line.trim());
    }
  }
  expect(saves, 'A new save: give its file name to LaunchSweep.names, then add it here.').toEqual({
    'AppleHealthMetrics/LiveHealth.swift': ['kept'],
    'AppleHealthMetrics/LiveHistory.swift': ['Self.daysFile(metric)', 'Self.daysFile(metric)', 'Self.hoursFile(metric)', 'Self.sleepFile', 'Self.savedFile', 'folder.appending(path: name)'],
    'Chat/ChatHistoryStore.swift': ['file', 'file', 'file', 'countFile', 'file'],
    'Engine/PhoneFiles.swift': ['record', 'pending', 'pending'],
    // Not in LaunchSweep.names.
    'EngineUpdates/EngineFolder.swift': ['stateFile', 'file(staged.version, "manifest.json")', 'file(staged.version, "manifest.sig")', 'file(staged.version, "js")'],
    'Inbox/InboxFile.swift': ['url'],
    // Not in LaunchSweep.names.
    'MyData/DocumentPage.swift': ['url'],
    'MyData/RecordFile.swift': ['file', 'file', 'staged', 'file', 'file'],
    'Reminders/ReminderScheduler.swift': ['optInFile', 'pauseFile', 'firstSeenFile'],
    'Sync/CloudSync.swift': ['files.history', 'files.account', 'files.email', 'files.firstConnect', 'files.provider'],
    'Sync/SyncFiles.swift': ['file'],
  });
});

it('US-25 AC69b the sweep knows every file the Apple Health history saves', () => {
  const history = code('AppleHealthMetrics/LiveHistory.swift');
  const saved = [...history.matchAll(/\bwrite\([^\n]*to: Self\.(\w+)/g)].map(match => match[1]);
  const known = /static var fileNames[^\n]*/.exec(history)?.[0] ?? '';
  expect(new Set(saved).size).toBeGreaterThan(3);
  expect(saved.filter(name => !new RegExp(`\\b${name}\\b`).test(known))).toEqual([]);
});

it('US-25 AC69b the sweep is the first step of a launch', () => {
  const app = code('App/HealthRoadmapApp.swift');
  expect(app).toMatch(/static func read\(\) async throws -> LaunchFiles \{\s*LaunchSweep\.run\(\)/);
  expect(/static func build\(reminderTaps[^\n]*\{\n([\s\S]*?)\n {4}\}/.exec(app)?.[1].match(/\bawait [\w.]+/)?.[0]).toBe('await LaunchFiles.read');
});
