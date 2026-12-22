import { data } from "react-router";

import { authenticateOwnerAdmin } from "./admin-shop.server";

// Use an action, never a loader. A visit or prefetch can fire a loader.
// These jobs send real email and rewrite real rows.
export async function runAdminTrigger<T extends object>(
  request: Request,
  job: (startedAt: string) => Promise<T>,
) {
  await authenticateOwnerAdmin(request);

  const startedAt = new Date().toISOString();
  try {
    const detail = await job(startedAt);
    return data({ ok: true as const, startedAt, completedAt: new Date().toISOString(), ...detail });
  } catch (error) {
    // Keep stacks, server paths and dependency layout out of the response.
    // With ADMIN_SHOP_DOMAIN unset, any installing shop's admin can read the whole result.
    console.error("Admin trigger failed:", error);
    return data({
      ok: false as const,
      startedAt,
      completedAt: new Date().toISOString(),
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }
}
