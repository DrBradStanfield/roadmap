import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { engineDoorsSwift } from './contract-swift';

// Run the generated method against JavaScriptCore, with a tiny stand-in for the rest of the engine.
it.runIf(process.platform === 'darwin')('US-83 AC7 preserves missing middle arguments and omits trailing ones', () => {
  const engine = readFileSync(join(__dirname, '../HealthRoadmap/Engine/HealthEngine.swift'), 'utf8');
  const method = engineDoorsSwift().match(/    func doorScreenJson\([\s\S]*?\n    }/)![0];
  const fixed = 'recordJson: "", nowIso: "", deviceId: "", unitsJson: ""';
  const output = execFileSync('swift', ['-'], { encoding: 'utf8', input: `
import Foundation
import JavaScriptCore
struct ScreenAnswer: Decodable {}
let context = JSContext()!
${engine.match(/var undefinedArgument: JSValue .+/)![0]}
func call(_ name: String, _ arguments: [Any]) -> String {
    let inspect = context.evaluateScript("(function(...args) { return args.slice(4).map(String).join(',') + ':' + args.length })")!
    print(inspect.call(withArguments: arguments)!.toString()!)
    return "{}"
}
${method}
_ = try doorScreenJson(${fixed}, isUS: false, includeLayout: true)
_ = try doorScreenJson(${fixed}, includeLayout: true)
_ = try doorScreenJson(${fixed})
` });
  expect(output.trim().split('\n')).toEqual(['false,undefined,true:7', 'undefined,undefined,true:7', ':4']);
}, 30000);
