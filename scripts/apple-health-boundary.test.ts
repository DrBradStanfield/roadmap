import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

it('US-81 AC9 only the iPhone door, web reader, display view and erase code import apple-health-file', () => {
  const files = import.meta.glob('/{app,widget-src,packages,ios/engine,tools}/**/*.{ts,tsx,js,jsx,mjs,mts}');
  const imports = Object.keys(files).filter(path => !/\.test[.-]|node_modules/.test(path)
    && /['"][^'"]*apple-health-file(?:\.ts|\.js)?['"]/.test(readFileSync(path.slice(1), 'utf8')));
  expect(imports.sort()).toEqual([
    '/ios/engine/apple-health-days.ts',
    '/ios/engine/engine-inputs.mjs',
    '/packages/health-core/src/apple-health-erase.ts',
    '/packages/health-core/src/apple-health-view.ts',
    '/widget-src/src/storage/apple-health-reader.ts',
  ]);
});
