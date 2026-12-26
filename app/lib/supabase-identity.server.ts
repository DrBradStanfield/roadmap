import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';

const USER_CACHE_TTL = 15 * 60 * 1000; // 15 minutes
const USER_CACHE_MAX = 10_000;
const userIdCache = new Map<string, { userId: string; expiresAt: number }>();

function getCachedUserId(shopifyCustomerId: string): string | null {
  const entry = userIdCache.get(shopifyCustomerId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    userIdCache.delete(shopifyCustomerId);
    return null;
  }
  return entry.userId;
}

function cacheUserId(shopifyCustomerId: string, userId: string): void {
  if (userIdCache.size >= USER_CACHE_MAX) {
    const firstKey = userIdCache.keys().next().value;
    if (firstKey) userIdCache.delete(firstKey);
  }
  userIdCache.set(shopifyCustomerId, {
    userId,
    expiresAt: Date.now() + USER_CACHE_TTL,
  });
}

export function logAudit(
  userId: string | null,
  action: string,
  resourceType: string,
  resourceId?: string,
  metadata?: Record<string, unknown>,
): void {
  if (!supabaseAdmin) return;
  supabaseAdmin
    .from('audit_logs')
    .insert({
      user_id: userId,
      action,
      resource_type: resourceType,
      resource_id: resourceId ?? null,
      metadata: metadata ?? null,
    })
    .then(({ error }) => {
      if (error) console.error('Audit log failed:', safeErrorFields(error));
    });
}

// Only admin-written app_metadata proves the link. Session holders can edit user_metadata.
// Never trust email or a profile column alone. Never cache an unproven link.

export async function getOrCreateSupabaseUser(
  shopifyCustomerId: string,
  email: string,
  firstName?: string | null,
  lastName?: string | null,
): Promise<string | null> {
  if (!shopifyCustomerId || !email) {
    throw new Error('shopifyCustomerId and email are both required');
  }
  if (!supabaseAdmin) {
    throw new Error('Supabase admin client not configured');
  }

  const cached = getCachedUserId(shopifyCustomerId);
  if (cached) return cached;

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, first_name, last_name')
    .eq('shopify_customer_id', shopifyCustomerId)
    .maybeSingle();
  if (profileError) throw new Error('Profile lookup failed');

  if (profile) {
    // Never create a second account beside an unproven link.
    if (!(await hasLinkProof(profile.id, shopifyCustomerId))) return refuseUnprovenLink(profile.id);
    const nameUpdates: Record<string, string> = {};
    if (firstName != null && firstName !== profile.first_name) nameUpdates.first_name = firstName;
    if (lastName != null && lastName !== profile.last_name) nameUpdates.last_name = lastName;
    if (Object.keys(nameUpdates).length > 0) {
      await supabaseAdmin
        .from('profiles')
        .update(nameUpdates)
        .eq('id', profile.id);
    }
    cacheUserId(shopifyCustomerId, profile.id);
    return profile.id;
  }

  const { data: authUser, error } = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { shopify_customer_id: shopifyCustomerId },
    // The proof: only the service role can write app_metadata.
    app_metadata: { shopify_customer_id: shopifyCustomerId },
  });

  if (error) {
    // A parallel request may have just linked this customer.
    const { data: retryProfile, error: retryError } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('shopify_customer_id', shopifyCustomerId)
      .maybeSingle();
    if (retryError) throw new Error('Profile retry lookup failed');
    if (retryProfile) {
      if (!(await hasLinkProof(retryProfile.id, shopifyCustomerId))) return refuseUnprovenLink(retryProfile.id);
      cacheUserId(shopifyCustomerId, retryProfile.id);
      return retryProfile.id;
    }

    // An earlier visit may have made the account and lost the link.
    const provenId = await findProvenAccount(shopifyCustomerId, email);
    if (!provenId) return refuseUnprovenLink(null);
    try {
      return await linkAccount(provenId, 'IDENTITY_LINK_REPAIRED', shopifyCustomerId, email, firstName, lastName);
    } catch {
      return refuseUnprovenLink(provenId);
    }
  }
  if (!authUser?.user) throw new Error('Failed to create Supabase user');
  return linkAccount(authUser.user.id, 'USER_CREATED', shopifyCustomerId, email, firstName, lastName);
}

// The email only finds a candidate. Another account may hold it, so only the proof for this customer counts.
// Any doubt or failed read is null.
async function findProvenAccount(shopifyCustomerId: string, email: string): Promise<string | null> {
  try {
    // Supabase Auth stores emails in lower case, and the trigger copies that.
    const { data, error } = await supabaseAdmin!
      .from('profiles').select('id').eq('email', email.toLowerCase()).limit(2);
    if (error || data?.length !== 1) return null;
    return (await hasLinkProof(data[0].id, shopifyCustomerId)) ? data[0].id : null;
  } catch {
    return null;
  }
}

async function linkAccount(
  userId: string,
  auditAction: 'USER_CREATED' | 'IDENTITY_LINK_REPAIRED',
  shopifyCustomerId: string,
  email: string,
  firstName?: string | null,
  lastName?: string | null,
): Promise<string | null> {
  if (!supabaseAdmin) throw new Error('Supabase admin client not configured');

  // Never overwrite a competing link, including one created concurrently.
  const { data: candidateProfile, error: candidateError } = await supabaseAdmin
    .from('profiles').select('id, shopify_customer_id').eq('id', userId).maybeSingle();
  if (candidateError) throw new Error('Profile identity lookup failed');
  if (candidateProfile && candidateProfile.shopify_customer_id !== shopifyCustomerId) {
    // Supabase Auth inserts the user before writing app_metadata, leaving the profile's customer id empty.
    // Claim only that empty slot, and only on the admin-written proof.
    if (candidateProfile.shopify_customer_id !== null || !(await hasLinkProof(userId, shopifyCustomerId))) {
      return refuseUnprovenLink(userId);
    }
    const { error: claimError } = await supabaseAdmin.from('profiles')
      .update({ shopify_customer_id: shopifyCustomerId })
      .eq('id', userId).is('shopify_customer_id', null);
    if (claimError) return refuseUnprovenLink(userId);
  }

  // A repair only claims a row that exists. The read-back below refuses one that is gone.
  if (auditAction === 'USER_CREATED') {
    const { error: upsertError } = await supabaseAdmin
      .from('profiles')
      .upsert(
        { id: userId, shopify_customer_id: shopifyCustomerId, email, first_name: firstName ?? null, last_name: lastName ?? null },
        { onConflict: 'id', ignoreDuplicates: true },
      );

    if (upsertError) {
      console.error('Failed to create profile:', safeErrorFields(upsertError));
      throw new Error('Failed to create profile');
    }
  }

  // A competing insert or silent failure can leave the row without this link.
  const { data: verifiedProfile, error: verifyError } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('id', userId)
    .eq('shopify_customer_id', shopifyCustomerId)
    .maybeSingle();

  if (verifyError) throw new Error('Profile identity link verification failed');
  if (!verifiedProfile) return refuseUnprovenLink(userId);

  // The auth trigger may have won the insert. Never change its identity columns when syncing names.
  const names: Record<string, string> = {};
  if (firstName != null) names.first_name = firstName;
  if (lastName != null) names.last_name = lastName;
  if (Object.keys(names).length) {
    const { error: nameError } = await supabaseAdmin.from('profiles').update(names)
      .eq('id', userId).eq('shopify_customer_id', shopifyCustomerId);
    // The link is read back by now. A later visit writes the names.
    if (nameError) console.error('Profile name update failed:', safeErrorFields(nameError));
  }

  logAudit(userId, auditAction, 'user', userId);
  cacheUserId(shopifyCustomerId, userId);
  return userId;
}

async function hasLinkProof(userId: string, shopifyCustomerId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin!.auth.admin.getUserById(userId);
  if (error || !data?.user) throw new Error('Auth user lookup failed');
  return data.user.app_metadata?.shopify_customer_id === shopifyCustomerId;
}

// Warn without the customer id.
function refuseUnprovenLink(userId: string | null): null {
  console.warn('Shopify link without admin-written proof; treated as guest');
  Sentry.captureMessage('Shopify link without admin-written proof', { level: 'warning', tags: { feature: 'identity_link' } });
  logAudit(userId, 'IDENTITY_LINK_UNPROVEN', 'user', userId ?? undefined);
  return null;
}
