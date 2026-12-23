import type { ActionFunctionArgs } from "react-router";
import { authenticate, sessionStorage } from "../shopify.server";
import { cappedRequest, WEBHOOK_BODY_CAP } from "../lib/capped-body.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // The library reads the whole body before its HMAC check.
  const capped = await cappedRequest(request, WEBHOOK_BODY_CAP);
  if (!capped) return new Response(null, { status: 413 });
  const { shop, session, topic } = await authenticate.webhook(capped);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Shopify can repeat the webhook after uninstall. The session may already be deleted.
  if (session) {
    await sessionStorage.deleteSession(session.id);
  }

  return new Response();
};
