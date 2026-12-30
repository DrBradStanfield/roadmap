#!/usr/bin/env tsx
// Dry run by default, --execute writes: npx tsx --env-file=.env tools/repair-trigger-first-links.ts
//
// To separate an account by hand, or before erasing one, clear the proof first: set the auth user's
// app_metadata.shopify_customer_id to null (an update that leaves the key out keeps it) and read it back.
// Then empty profiles.shopify_customer_id. With the proof in place, this script or the customer's next visit can
// link the account again (US-09 AC27c). A running server can keep a link in memory for up to 15 minutes.
// These steps only end the link. The email, names, user_metadata and chats stay; erase them after that wait.
import { pathToFileURL } from 'url';
import { createClient } from '@supabase/supabase-js';
import { requireMergedCode } from './write-gate.mjs';

export interface Candidate {
  /** undefined when no profile row exists, null when unlinked. */
  profileCustomerId: string | null | undefined;
  /** Only the auth user's admin-written app_metadata.shopify_customer_id counts as proof. */
  proof: string | null;
  /** Another profile already holds the proven customer id. */
  proofTaken: boolean;
}

export type Verdict = 'link' | 'already_linked' | 'no_profile' | 'no_proof' | 'customer_taken';

export function verdict(c: Candidate): Verdict {
  if (c.profileCustomerId === undefined) return 'no_profile';
  if (c.profileCustomerId !== null) return 'already_linked';
  if (!c.proof) return 'no_proof';
  return c.proofTaken ? 'customer_taken' : 'link';
}

export async function allPages(page: (from: number, to: number) => Promise<string[]>, size = 500): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; ; from += size) {
    const batch = await page(from, from + size - 1);
    ids.push(...batch);
    if (batch.length < size) return ids;
  }
}

async function main(execute: boolean): Promise<void> {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  // Supabase Auth can insert the user before writing app_metadata, leaving the profile unlinked.
  // Scan profiles because a refusal can fail before its audit row is written.
  const ids = await allPages(async (from, to) => {
    const { data, error } = await db.from('profiles').select('id')
      .is('shopify_customer_id', null).gte('created_at', '2026-10-21').order('id').range(from, to);
    if (error) throw new Error('Profile scan failed');
    return (data ?? []).map((r) => r.id as string);
  });

  const counts: Record<Verdict | 'linked' | 'write_failed', number> =
    { link: 0, already_linked: 0, no_profile: 0, no_proof: 0, customer_taken: 0, linked: 0, write_failed: 0 };
  for (const id of ids) {
    const { data: profile, error: pErr } = await db.from('profiles').select('shopify_customer_id').eq('id', id).maybeSingle();
    if (pErr) throw new Error('Profile read failed');
    const { data: auth, error: aErr } = await db.auth.admin.getUserById(id);
    if (aErr) throw new Error('Auth user read failed');
    const proof = typeof auth.user?.app_metadata?.shopify_customer_id === 'string' ? auth.user.app_metadata.shopify_customer_id as string : null;
    let proofTaken = false;
    if (proof) {
      const { data: holder, error: hErr } = await db.from('profiles').select('id').eq('shopify_customer_id', proof).maybeSingle();
      if (hErr) throw new Error('Customer lookup failed');
      proofTaken = holder !== null;
    }
    const v = verdict({ profileCustomerId: profile ? profile.shopify_customer_id : undefined, proof, proofTaken });
    counts[v]++;
    if (v !== 'link' || !execute) continue;
    // Never overwrite a link made since the read. Keep the null check on the write.
    // Verify separately because PostgREST can return [] when the update changes the filtered column.
    const { error: wErr } = await db.from('profiles').update({ shopify_customer_id: proof }).eq('id', id).is('shopify_customer_id', null);
    const { data: after } = await db.from('profiles').select('id').eq('id', id).eq('shopify_customer_id', proof!).maybeSingle();
    if (wErr || !after) { counts.write_failed++; continue; }
    counts.linked++;
    await db.from('audit_logs').insert({ user_id: id, action: 'IDENTITY_LINK_REPAIRED', resource_type: 'user', resource_id: id });
  }
  // Print counts only. Keep user and customer ids out of the output.
  console.log(JSON.stringify({ mode: execute ? 'execute' : 'dry-run', candidates: ids.length, ...counts }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--execute')) requireMergedCode('repair-trigger-first-links --execute');
  main(process.argv.includes('--execute')).catch((e) => { console.error(e instanceof Error ? e.message : 'failed'); process.exit(1); });
}
