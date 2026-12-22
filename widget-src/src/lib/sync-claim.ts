// Share one ref across commits. React state changes may be invisible in the same render.
// Calls made while the claim is held do nothing.
export async function withClaim(claim: { current: boolean }, run: () => Promise<unknown>): Promise<void> {
  if (claim.current) return;
  claim.current = true;
  try {
    await run();
  } finally {
    claim.current = false;
  }
}
