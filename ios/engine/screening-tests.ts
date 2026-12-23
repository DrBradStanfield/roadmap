import type { ScreeningTestEdit } from '../../packages/health-core/src/screening-test-edits';
import type { FormEdit } from './contract';

// Optional fields added to one side alone still pass `tsc`.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Pinned<T extends true> = T;
export type ScreeningTestEditPin = Pinned<Same<Extract<FormEdit, { kind: ScreeningTestEdit['kind'] }>, ScreeningTestEdit>>;
