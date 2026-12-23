import { readCode } from '../tests/source-code.mjs';
import { expect, it } from 'vitest';

it('US-81 AC9 only the iPhone door, web reader, display view and erase code import apple-health-file', () => {
  const files = import.meta.glob('/{app,widget-src,packages,ios/engine,tools}/**/*.{ts,tsx,js,jsx,mjs,mts}');
  const imports = Object.keys(files).filter(path => !/\.test[.-]|node_modules/.test(path)
    && /['"][^'"]*apple-health-file(?:\.ts|\.js)?['"]/.test(readCode(path.slice(1))));
  expect(imports.sort()).toEqual([
    '/ios/engine/apple-health-days.ts',
    '/ios/engine/engine-inputs.mjs',
    '/packages/health-core/src/apple-health-erase.ts',
    '/packages/health-core/src/apple-health-view.ts',
    '/widget-src/src/storage/apple-health-reader.ts',
  ]);
});
