import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// chat_messages RLS: child AND parent ownership, for INSERT, SELECT and DELETE.

// US-15 AC6: static policy contract only; not a PostgreSQL RLS execution test.
describe('stored message INSERT policy', () => {
  it('replaces the existing permissive allowance with child AND parent ownership', () => {
    const sql = readFileSync('supabase/rls-policies.sql', 'utf8');
    const policies = [...sql.matchAll(/CREATE POLICY "([^"]+)"\s+ON chat_messages FOR INSERT\s+WITH CHECK\s*\(([\s\S]*?)\);/g)];
    expect(policies).toHaveLength(1);
    const [policy] = policies;
    expect(policy[1]).toBe('Users can create own messages');
    expect(sql.slice(0, policy.index)).toContain('DROP POLICY IF EXISTS "Users can create own messages" ON chat_messages;');
    expect(policy[2]).toMatch(/user_id = auth\.uid\(\)\s+AND EXISTS/);
    expect(policy[2]).toMatch(/FROM chat_conversations\s+WHERE chat_conversations\.id = chat_messages\.conversation_id\s+AND chat_conversations\.user_id = auth\.uid\(\)/);
  });
});

// US-15 AC6a: visibility and deletion require the child and its parent to belong
// to auth.uid(). This checks the checked-in policy text only.
// tools/database-rules-check.mjs runs the same SQL on a throwaway Postgres, where
// two people read and add messages (US-32 AC72a). The live policies are applied
// and recorded by hand after merge.
const SQL_PATH = 'supabase/rls-policies.sql';

function chatSection(sql: string): string {
  const start = sql.indexOf('CREATE TABLE IF NOT EXISTS chat_conversations (');
  const end = sql.indexOf('-- Discord bot: multi-platform chat support.', start);
  if (start < 0 || end < start) throw new Error('chat policy section not found');
  return sql.slice(start, end);
}

function policies(sql: string, command: 'SELECT' | 'DELETE') {
  return [...sql.matchAll(new RegExp(
    `CREATE POLICY "([^"]+)"\\s+ON chat_messages FOR ${command}\\s+USING\\s*\\(([\\s\\S]*?)\\);`,
    'g',
  ))];
}

describe('stored message SELECT and DELETE policies', () => {
  it('replaces each named policy with child AND parent ownership', () => {
    const section = chatSection(readFileSync(SQL_PATH, 'utf8'));
    for (const command of ['SELECT', 'DELETE'] as const) {
      const found = policies(section, command);
      expect(found, command).toHaveLength(1);
      const [policy] = found;
      const name = command === 'SELECT' ? 'Users can view own messages' : 'Users can delete own messages';
      expect(policy[1]).toBe(name);
      expect(section.slice(0, policy.index)).toContain(`DROP POLICY IF EXISTS "${name}" ON chat_messages;`);
      expect(policy[2]).toMatch(/user_id = auth\.uid\(\)\s+AND EXISTS/);
      expect(policy[2]).toMatch(/FROM chat_conversations\s+WHERE chat_conversations\.id = chat_messages\.conversation_id\s+AND chat_conversations\.user_id = auth\.uid\(\)/);
    }
  });
});
