import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { waistHeight } from '../../packages/health-core/src/library/figures/waist-height';

it('US-77 AC36 waist-height timing matches the native drawing', () => {
  const swift = readFileSync(new URL('../HealthRoadmap/Library/WaistHeightFigure.swift', import.meta.url), 'utf8');
  expect(waistHeight.duration).toBe(Number(swift.match(/static let duration = ([\d.]+)/)?.[1]));
  expect(waistHeight.segmentEnds).toEqual(JSON.parse(swift.match(/static let segmentEnds = (\[.*?\])/)![1]));
});
