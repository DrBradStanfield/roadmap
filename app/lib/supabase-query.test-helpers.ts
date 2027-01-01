import type { PostgrestError } from '@supabase/supabase-js';
import type { SupabaseClient } from './supabase-client.server';

type Table = ReturnType<SupabaseClient['from']>;
type Builder = Table & ReturnType<Table['select']>;

/** A real error has all four fields. A test gives the ones it reads. */
export type FakeDbError = (Pick<PostgrestError, 'code'> | Pick<PostgrestError, 'message'>)
  & Partial<Pick<PostgrestError, 'details' | 'hint'>>;

export interface FakeAnswer { data: unknown; error: FakeDbError | null }

/** A stand-in for a Supabase query. It can have only methods that the real query has. */
export type FakeQuery = {
  [M in keyof Builder as M extends 'then' ? never : Builder[M] extends (...args: never[]) => unknown ? M : never]?:
    Builder[M] extends (...args: infer Args) => unknown ? (...args: Args) => FakeQuery : never
} & { then?: PromiseLike<FakeAnswer>['then'] };
