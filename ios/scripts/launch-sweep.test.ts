// Limits: a regex, not a parser. A save spread over several lines, or with its options in a variable, is not seen.
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../tests/source-code.mjs';

const APP = join(__dirname, '..', 'HealthRoadmap');
const code = (file: string) => readCode(join(APP, file)) as string;
const swift = (readdirSync(APP, { recursive: true }) as string[]).filter(file => file.endsWith('.swift'));

/** An atomic save by any of Foundation's names (`createFile` is one on iOS), or a call of the app's own `write(_, to:)`. */
const STAGES = /\.atomic(?:Write)?\b|\batomically:(?!\s*false\b)|\breplaceItem(?:At)?\(|\bcreateFile\(|\bwrite\(.*, to: /;

it.each([
  ['try data.write(to: file, options: .atomic)', true],
  ['try text.write(toFile: path, atomically: true, encoding: .utf8)', true],
  ['try text.write(to: file, atomically: true, encoding: .utf8)', true],
  ['try text.write(to: file, atomically:true, encoding: .utf8)', true],
  ['try data.write(to: file, options: .atomicWrite)', true],
  ['_ = try FileManager.default.replaceItemAt(file, withItemAt: other)', true],
  ['try FileManager.default.replaceItem(at: file, withItemAt: other, backupItemName: nil, resultingItemURL: nil)', true],
  ['FileManager.default.createFile(atPath: path, contents: data)', true],
  ['try RecordStore.write(text, to: file)', true],
  ['try data.write(to: file, options: .completeFileProtection)', false],
  ['try text.write(to: file, atomically: false, encoding: .utf8)', false],
  ['try text.write(toFile: path, atomically:false, encoding: .utf8)', false],
])('US-25 AC69b %s: staged by iOS, %s', (line, staged) => {
  expect(STAGES.test(line)).toBe(staged);
});

it('US-25 AC69b every save that iOS stages is known here', () => {
  const saves: Record<string, string[]> = {};
  for (const file of swift.filter(name => !name.startsWith('App/Demo')).sort()) {
    for (const line of code(file).split('\n')) {
      if (!STAGES.test(line) || line.includes('func write')) continue;
      (saves[file] ??= []).push(/\bto: ((?:[^,()]|\([^)]*\))+)/.exec(line)?.[1] ?? line.trim());
    }
  }
  expect(saves, 'A new save: give its file name to LaunchSweep.names, then add it here.').toEqual({
    // Debug only, not in LaunchSweep.names.
    'App/MainThreadWatchdog.swift': ['FileManager.default.createFile(atPath: file.path, contents: nil)'],
    'AppleHealthMetrics/LiveHealth.swift': ['kept'],
    'AppleHealthMetrics/LiveHistory.swift': ['Self.daysFile(metric)', 'Self.daysFile(metric)', 'Self.hoursFile(metric)', 'Self.sleepFile', 'Self.savedFile', 'folder.appending(path: name)'],
    'Chat/ChatHistoryStore.swift': ['file', 'file', 'file', 'countFile', 'file'],
    'Engine/PhoneFiles.swift': ['record', 'pending', 'pending'],
    // Not in LaunchSweep.names.
    'EngineUpdates/EngineFolder.swift': ['stateFile', 'file(staged.version, "manifest.json")', 'file(staged.version, "manifest.sig")', 'file(staged.version, "js")'],
    'Inbox/InboxFile.swift': ['url'],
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

it('US-73 AC12 the copy for Quick Look keeps its file protection', () => {
  expect(code('MyData/DocumentPage.swift').match(/\bdata\.write\([^\n]*/g)).toEqual(['data.write(to: url, options: .completeFileProtection)']);
});

it('US-73 AC12 each launch clears the copies for Quick Look', () => {
  expect(/\n {4}convenience init\(\) \{\n([\s\S]*?)\n {4}\}/.exec(code('App/HealthRoadmapApp.swift'))?.[1]).toMatch(/^ {8}DocumentPage\.sweep\(\)$/m);
});
