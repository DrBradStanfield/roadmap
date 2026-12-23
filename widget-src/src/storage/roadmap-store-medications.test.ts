// US-78 AC18-19. Capture the saved file and the context the page builds from its plan.
import { rawDose } from '@roadmap/health-core/mappings';
import { expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { derivePlanInputs } from '@roadmap/health-core/plan';
import { chatContextOf } from '@roadmap/health-core/chat-context';
import { concurrentRows, expectedRows, privateFields, versionFive } from '../../../packages/health-core/src/medication-record.fixtures';
import { RoadmapStore } from './roadmap-store';

it('web edits keep both private logs through a conflict and exclude them from chat', async () => {
  const adapter = new MemoryAdapter();
  await adapter.write(ROADMAP_FILE_NAME, versionFive(), null);
  const store = await RoadmapStore.create(adapter);
  const write = adapter.write.bind(adapter);
  const spy = vi.spyOn(adapter, 'write').mockImplementationOnce(async (...args) => {
    await write(ROADMAP_FILE_NAME, { ...versionFive(), ...concurrentRows() }, '1');
    return write(...args);
  });
  expect(store.addMeasurement('weight', 80, '2026-08-02', store.shownErase).status).toBe('inserted');
  await store.flush();
  expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
  const { file } = await RoadmapStore.create(adapter);
  expect(file).toMatchObject(expectedRows());
  expect(file.measurements).toHaveLength(1);
  const { inputs, unitSystem } = derivePlanInputs(file, rawDose);
  const context = chatContextOf(inputs, unitSystem, [], [], file.measurements);
  expect(context).toHaveProperty('measurementHistory');
  expect(JSON.stringify(context)).not.toMatch(privateFields);
});
