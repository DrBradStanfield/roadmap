import type { ScreeningTestEdit } from '../../packages/health-core/src/screening-test-edits';
import type { FormEdit } from './contract';

// The pin, types only: the contract's three test edits and health-core's ScreeningTestEdit are assignable both ways,
// so a field one side requires and the other lacks fails `tsc` here. (An optional field added to one side alone
// still passes: assignability allows it.)
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Pinned<T extends true> = T;
export type ScreeningTestEditPin = Pinned<Same<Extract<FormEdit, { kind: ScreeningTestEdit['kind'] }>, ScreeningTestEdit>>;
