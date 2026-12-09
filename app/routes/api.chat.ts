/**
 * Chat API — CRUD for conversations + LLM chat via Shopify app proxy.
 *
 * GET  /api/chat                         — List conversations
 * GET  /api/chat?conversationId=xxx      — Load conversation messages
 * POST /api/chat { message, conversationId? } — Send message, get response
 * DELETE /api/chat { conversationId }    — Delete conversation
 */
import { type LoaderFunctionArgs, type ActionFunctionArgs } from "react-router";
import { getAuthenticatedUser, getCustomerId } from '../lib/route-helpers.server';
import { getClientIp } from '../lib/local-first-route.server';
import { authenticate } from '../shopify.server';
import { createUserClient } from '../lib/supabase-client.server';
import { getOrCreateGuestSession, GuestRateLimitError } from '../lib/supabase-guest.server';
import {
  resolveChatContext,
  buildSystemBlocks,
  buildConversationMessages,
  surfacePosture,
  getChatCompletion,
  reportChatFallback,
} from '../lib/chat.server';
import { reportRouterFailure } from '../lib/chat-router.server';
import { classifyTurn, routeTurn } from '../lib/chat-router-stage.server';
import { matchEventRow, matchEventText } from '../lib/chat-persist.server';
import { reportChatError, validConversationId, readClientHistory, streamTurn, type Turn } from '../lib/chat-turn-io.server';
import { getCachedOrders } from '../lib/chat-customer-cache.server';
import { claimChatTurn, CHAT_BUSY_REPLY, type DedupHistoryItem } from '../lib/chat-dedup.server';
import { retentionOf, savedChatOf } from '../lib/chat-retention';
import { readChatBody, refuseTurn } from '../lib/chat-web-request.server';
import { type AuthResult, conversationNotFound, checkConversationParent, loadMessages, listConversations, deleteConversation, readStoredHistory } from '../lib/chat-web-conversations.server';
import { openTurnRows, writeTurnRows } from '../lib/chat-web-turn-rows.server';
import { recordServerEvent } from '../lib/product-events.server';
import { subscriptionActionsEnabled, getCachedSubscriptions, formatSubscriptionBlock, subscriptionCard, SUBSCRIPTION_HELP_LINE } from '../lib/subscription-gateway.server';
import { chatDocs } from '../lib/chat-system-prompt.server';
import { recordComposition } from '../../packages/health-core/src/record-plan';
import { recordWording } from '../../packages/health-core/src/chat-record-wording';

// ---------------------------------------------------------------------------
// Unified auth: handles both authenticated users and guests
// ---------------------------------------------------------------------------

async function getAuthOrGuest(
  request: Request,
  sessionToken?: string | null,
  // Local-first clients (Health Plan v2 on drstanfield.com): the user's plan
  // lives in THEIR cloud, never our DB, so even a signed-in Shopify customer has
  // no server-side health record to read. Force the guest path — context comes
  // from the client-supplied `guestInputs`, conversations store under the guest
  // session. Only the app-proxy HMAC is checked: no customer lookup, no user
  // link (US-15 AC7b). Brad pays either way; this only changes WHERE the
  // context comes from.
  forceGuest = false,
): Promise<AuthResult> {
  if (forceGuest) {
    await authenticate.public.appProxy(request);
  } else {
    // Try authenticated user first (also verifies HMAC internally)
    const auth = await getAuthenticatedUser(request);
    if (auth) return { ...auth, isGuest: false };
  }

  // Guest path — the HMAC was verified above
  const ip = getClientIp(request, 'shopify');
  const session = await getOrCreateGuestSession(ip, sessionToken);
  return {
    client: createUserClient(session.sessionId),
    userId: session.sessionId,
    customerId: null,
    admin: null,
    isGuest: true,
    sessionToken: session.sessionToken,
  };
}

// ---------------------------------------------------------------------------
// GET — list conversations or load conversation messages
// ---------------------------------------------------------------------------

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get('conversationId');
    if (conversationId !== null && !validConversationId(conversationId)) {
      return Response.json({ success: false, error: 'Invalid conversationId' }, { status: 400 });
    }

    // Guest without a session token — return empty default (don't create a session just to list conversations)
    const sessionToken = url.searchParams.get('sessionToken');
    if (!getCustomerId(request) && !sessionToken) {
      // A GET naming a customer meets the framework check first, so an
      // unsigned one gets its 400; a duplicated id that passes it is still a
      // guest (US-09 AC24). A bare GET skips it (US-15 AC9).
      if (url.searchParams.getAll('logged_in_customer_id').some((v) => v !== '')) await authenticate.public.appProxy(request);
      // No token, no customer: no principal owns any thread (US-15 AC6a).
      if (conversationId) return conversationNotFound();
      return Response.json({
        success: true,
        conversations: [],
        isGuest: true,
      });
    }

    const auth = await getAuthOrGuest(request, sessionToken, url.searchParams.get('localFirst') === '1');

    // Awaited, so a throw meets this catch.
    if (conversationId) return await loadMessages(auth, conversationId);
    return await listConversations(auth);
  } catch (error) {
    // One ladder for both handlers (the action's catch mirrors it): the
    // app-proxy check rejects an unsigned request by THROWING a 400 Response,
    // which the framework returns as-is (US-15 AC9); a guest over the daily
    // cap is a 429; only our own failures are reported.
    if (error instanceof Response) throw error;
    if (error instanceof GuestRateLimitError) {
      return Response.json({ success: false, error: 'rate_limited' }, { status: 429 });
    }
    reportChatError('Chat: Loader failed');
    return Response.json({ success: false, error: 'Internal error' }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// POST/DELETE — send message or delete conversation
// ---------------------------------------------------------------------------

export async function action({ request, context }: ActionFunctionArgs) {
  return chatAction(request, (context as Record<symbol, unknown> | undefined)?.[APP_ATTESTED] === true);
}

/**
 * Set only by the iPhone app's route, in the server-built `context` it passes
 * after App Attest checked the request (app-routes.server.ts, US-52 AC5). A
 * registered symbol, so no request can carry it, and no export is needed: a
 * route module's other exports would pull its server code into the client build.
 */
const APP_ATTESTED = Symbol.for('roadmap.us52.app-attested');

/** The iPhone app's caller (US-52 AC5): App Attest already checked the request
 *  (api.app.v1.chat.ts). It has no Shopify session and no guest session. */
const APP_AUTH: AuthResult = { client: null, userId: 'app', customerId: null, admin: null, isGuest: true };

/**
 * The send-a-message action. `app`: the iPhone app's turn (US-52 AC5), which
 * runs the widget's path (history and context in the body, no transcript stored)
 * with no guest session, no match-event, audit or usage row (D9), so the app's
 * turn stores nothing; the widget's own turn keeps a masked question row. The
 * app gets the form tools only when it says it applies them (US-67 AC1).
 */
async function chatAction(request: Request, app: boolean) {
  const t0 = Date.now();
  try {
    if (process.env.CHAT_ENABLED === 'false') {
      return Response.json({ success: false, error: 'Chat is temporarily disabled' }, { status: 503 });
    }
    if (request.method !== 'DELETE' && chatDocs().kind === 'missing') return Response.json({ success: false, error: 'Chat is temporarily disabled' }, { status: 503 }); // US-15 AC65: before auth, guest session, claim and model; DELETE still runs

    const parsed = await readChatBody(request, app);
    if (parsed instanceof Response) return parsed;
    const { body } = parsed;

    const auth = app ? APP_AUTH : await getAuthOrGuest(request, body.sessionToken, body.localFirst === true);

    // ----- DELETE -----
    if (request.method === 'DELETE') return await deleteConversation(auth, body.conversationId);

    // ----- POST — send message -----
    const { message, conversationId } = body;
    const refused = refuseTurn(message, request, app);
    if (refused) return refused;

    // What this turn leaves on our server (chat-retention.ts); every storage branch reads it. The app and
    // the widget send their history in the body (US-15 AC7); the transcript surfaces load theirs here.
    const retention = retentionOf({ app, widget: body.localFirst === true });
    // The app or the tool page: a surface capability (form edits, no subscription tool), not storage.
    const appOrToolPage = app || body.localFirst === true;
    if (conversationId && retention === 'transcript') {
      const parentFailure = await checkConversationParent(auth, conversationId);
      if (parentFailure) return parentFailure;
    }
    let history: Turn[] = retention !== 'transcript' ? readClientHistory(body.history) : [];
    let storedHistory: DedupHistoryItem[] = [];
    if (conversationId && retention === 'transcript') {
      storedHistory = await readStoredHistory(auth, conversationId);
      history = storedHistory;
    }

    // Dedup and turn claim (app/lib/chat-dedup.server.ts, shared with Discord): re-serve a reply the
    // user just double-sent, and answer busy while an identical turn still runs (US-15 AC63). Only
    // 'transcript' claims: the widget dedups from its own file (chat-api.ts), the app stores nothing (D9).
    // No re-serve while subscription changes are on for a signed-in customer (US-59): a replayed reply would
    // say "press Confirm below" with no card (cards are never stored), so the turn runs again instead.
    const subscriptionTurn = subscriptionActionsEnabled() && !auth.isGuest;
    const turn = retention === 'transcript' ? await claimChatTurn(conversationId?.toLowerCase() ?? auth.userId, message, subscriptionTurn ? [] : storedHistory, 'shopify') : null;
    if (turn?.kind === 'busy') return Response.json({ success: false, error: CHAT_BUSY_REPLY }, { status: 409 });
    if (turn?.kind === 'duplicate') {
      return Response.json({ success: true, conversationId, messageId: null, content: turn.content,
        ...(auth.isGuest ? { sessionToken: auth.sessionToken, isGuest: true } : {}) });
    }
    const release = turn?.kind === 'run' ? turn.release : () => undefined;

    // Only the widget's own chat and an iPhone app that says `edits: 1` apply form edits, so
    // only they get the tools (US-15 AC19, US-67 AC1): the server holds the other surfaces
    // to that, whatever their body says. An older app sends no `edits` and gets none.
    const appEdits = app && body.edits === 1;
    const canApplyEdits = appEdits || (!app && appOrToolPage && body.canApplyEdits === true);
    // US-16 AC2: only a widget that applies a profile edit says so; an older one would write it as a medication.
    // The app's `edits: 1` covers all three form tools.
    const canApplyProfileEdits = appEdits || (canApplyEdits && body.canApplyProfileEdits === true);
    // The streamed turn opens its stream here, before stage 1, so the user
    // sees progress while the classifier, router and content load (US-15
    // AC20). From here on a failure is a `done` line there and an HTTP 500
    // on the JSON path. CHAT_STREAMING=false is the off switch: the client
    // reads a JSON reply unchanged (AC16).
    const streaming = body.stream === true && process.env.CHAT_STREAMING !== 'false';

    /** Stages 1–3 and the answer. `write` is the stream's; a no-op on the JSON path. */
    const runTurn = async (write: (line: object) => void): Promise<{ status?: number; reply: object }> => {
      write({ type: 'status', text: 'Reading your question' });

      // Stage 1: classifier + (signed-in) orders fetch dispatch first so their
      // network round-trips overlap the synchronous context assembly below.
      // Health context is client-supplied on every v2 surface — the v1
      // server-side health tables were purged June 2026 — so it's built from
      // body.guestInputs for guests and signed-in customers alike
      // (missing/invalid inputs degrade to the empty context).
      const ordersPromise = !auth.isGuest && auth.admin
        ? getCachedOrders(auth.admin, auth.customerId!)
        : Promise.resolve('');
      // US-59: subscription changes, commerce surface only and only while
      // enabled. The summary comes from the gateway, which checks Shopify's
      // signature on this very request; it never throws.
      const subscriptionsOn = subscriptionActionsEnabled();
      const subscriptionsPromise = subscriptionsOn && !auth.isGuest && auth.customerId
        ? getCachedSubscriptions(request, auth.customerId)
        : Promise.resolve(null);
      const classifierPromise = classifyTurn(message, history, 'CHAT');
      // US-77: the app's turn reads the record plan the phone shows; `app` is the attestation marker's, never the body's.
      const context = resolveChatContext(body.guestInputs, app ? recordComposition : undefined);
      const [orderSummary, classified, subscriptions] = await Promise.all([ordersPromise, classifierPromise, subscriptionsPromise]);
      const { turn: routerInput, classifier: classifierResult } = classified;

      // Stage 2: router fires ONLY when the classifier didn't bypass it.
      // Trade-off: +150-300ms on ROUTE turns vs the previous parallel design,
      // since the router now waits for the classifier to return. See
      // claude_business docs/chat-architecture.md § Pre-router classifier for the timing analysis.
      // The shared router stage (US-15 AC83) then runs US-50 AC14 and loads the
      // content. The chat's open post (`articleHandle`, untrusted, a lookup only)
      // stays when picked; the whole message is read (Codex C2), never logged.
      const routed = await routeTurn(routerInput, classifierResult, message, 'CHAT', (r) => reportRouterFailure(r, 'shopify'), {
        open: body.articleHandle,
        onRouterStart: () => write({ type: 'status', text: 'Finding relevant articles' }),
      });
      const { routerResult } = routed;
      const tAfterContext = routed.routerDoneAt;

      const routerSkipped = classifierResult.routerSkipped;
      const effectiveHandles = routerResult?.handles ?? [];

      const opened = await openTurnRows(auth, retention, conversationId, message);
      if ('failure' in opened) return opened.failure;
      const activeConversationId = opened.conversationId;

      // The content the stage loaded (none when the classifier said SKIP).
      // The stream names the articles loaded, by their index titles (US-15 AC20).
      const articles = routed.matched;
      if (articles?.titles.length) write({ type: 'sources', titles: articles.titles });

      // Build system blocks + messages, call LLM
      // Surface posture: the brand store (microvitamin.com) sets CHAT_SURFACE=brand;
      // everything else (drstanfield.com education) defaults to the strict doctor
      // posture — a config slip can never silently produce a selling bot.
      const surfaceContext = surfacePosture(process.env.CHAT_SURFACE === 'brand' ? 'brand' : 'doctor');
      const systemBlocks = buildSystemBlocks(context.userContextJson, {
        surfaceContext, savedChat: savedChatOf(retention), orderSummary, blogArticles: articles?.content ?? null, ...(app ? { wording: recordWording } : {}),
        subscriptionBlock: subscriptions ? formatSubscriptionBlock(subscriptions) : null,
      });
      const conversationMessages = buildConversationMessages(history, message);
      const tBeforeLlm = Date.now();

      write({ type: 'status', text: 'Writing the answer' });
      let firstTokenMs: number | null = null;
      const onEvent = streaming
        ? (event: Parameters<NonNullable<Parameters<typeof getChatCompletion>[3]>>[0]) => {
          if (event.type === 'text' && firstTokenMs === null) firstTokenMs = Date.now() - tBeforeLlm;
          write(event);
        }
        : undefined;
      // The subscription tool rides only while enabled (US-59), and never on a widget turn:
      // that is always a guest, so it could only end in "I can't make that change here",
      // replacing a health answer. run_roadmap reads the widget's own record (US-15 AC33).
      const subscriptionTool = subscriptionsOn && !appOrToolPage;
      const completion = await getChatCompletion(systemBlocks, conversationMessages, canApplyEdits, onEvent,
        { purpose: 'CHAT', ...(subscriptionTool || canApplyEdits ? { subscriptionTool, guestInputs: body.guestInputs, ...(canApplyProfileEdits ? { profileEdits: true } : {}), ...(appEdits ? { app: true, compose: recordComposition } : {}) } : {}) });
      const tAfterLlm = Date.now();
      // US-15 AC33 usage signal: one counter per run_roadmap round, the numbers of
      // stated values used and rejected and nothing else. Fire-and-forget. It is a
      // product_events row, so never on the app's turn, which stores nothing (D9, US-67 AC1).
      if (completion.roadmapRun && retention !== 'none') {
        void recordServerEvent('chat_run_roadmap', { count: completion.roadmapRun.applied, rejected: completion.roadmapRun.rejected });
      }

      // US-59: a proposal becomes a confirm card only when the gateway's summary
      // lists that subscription and action with a token. Otherwise the reply
      // must not leave the customer waiting for a card that never comes.
      const card = subscriptionCard(subscriptions, completion.subscriptionProposal ?? null);
      if (completion.subscriptionProposal && !card) {
        // Replaced, not appended: the model's text (already streamed) may say "press Confirm below", and
        // the client shows this final content in place of what streamed.
        completion.content = `I can't make that change here. ${SUBSCRIPTION_HELP_LINE}`;
      }

      // The assistant message id doubles as the telemetry row's message_id on
      // the stored surfaces; the widget has no message row, so null there.
      const assistantMessageId = retention === 'transcript' ? crypto.randomUUID() : null;

      reportChatFallback({
        completion,
        platform: 'shopify',
        latencyMs: tAfterLlm - tBeforeLlm,
        conversationId: activeConversationId,
      });

      // Router telemetry, one row per answered turn. On the widget it is the ONLY
      // row, trimmed to its whitelist in one place (redactForWidget).
      // The row holds question text, which may carry health details: at most its
      // first 500 chars (matchEventText), blanked by the 30-day purge (US-15 AC7/AC26).
      // US-50 AC14 usage signal (replaced, reduced): index handles only, never user text.
      const matchEvent = matchEventRow({
        messageId: assistantMessageId,
        conversationId: activeConversationId,
        userId: auth.userId,
        question: routerInput.current,
        platform: 'shopify',
        context: { first: routerInput.first ? matchEventText(routerInput.first) : null, recent: routerInput.recent.map(matchEventText) },
        replaced: routed.replaced,
        reduced: articles?.reduced,
        routerResult,
        classification: classifierResult.classification,
        routerSkipped,
        isFallback: completion.isFallback,
        failureMode: completion.failureMode,
      });
      writeTurnRows({ auth, retention, matchEvent, assistantMessageId, activeConversationId, completion });

      console.log(JSON.stringify({
        evt: 'chat_timing',
        totalMs: Date.now() - t0,
        contextMs: tAfterContext - t0,
        preLlmMs: tBeforeLlm - t0,
        llmMs: tAfterLlm - tBeforeLlm,
        // Bounded: the API's stop_reason and, on a refusal, the closed category.
        stopReason: completion.stopReason ?? null,
        refusalCategory: completion.refusalCategory ?? null,
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        cacheReadTokens: completion.usage.cacheReadTokens,
        cacheCreationTokens: completion.usage.cacheCreationTokens,
        // Share of the prompt served from cache, 0–1. The three counters are
        // DISJOINT — Anthropic's `input_tokens` excludes cache reads and cache
        // writes — so the denominator is their sum, not inputTokens alone.
        // (Dividing by inputTokens alone reported 8.63 on 2026-08-06.)
        cacheHitRatio: Math.round(100 * completion.usage.cacheReadTokens / Math.max(1,
          completion.usage.inputTokens + completion.usage.cacheReadTokens + completion.usage.cacheCreationTokens)) / 100,
        routerMs: routerResult?.latencyMs ?? null,
        routerCacheHit: routerResult?.cacheHit ?? null,
        routerInputTokens: routerResult?.usage.inputTokens ?? null,
        routerCacheReadTokens: routerResult?.usage.cacheReadTokens ?? null,
        routerOutputTokens: routerResult?.usage.outputTokens ?? null,
        handleCount: routerResult?.handles.length ?? 0,
        effectiveHandleCount: effectiveHandles.length,
        routerError: !!routerResult?.error,
        classifierMs: classifierResult.latencyMs,
        classification: classifierResult.classification,
        routerSkipped,
        classifierError: !!classifierResult.error,
        isGuest: auth.isGuest,
        app,
        streamed: streaming,
        // The question's length, a number only: how often a message passes 500 or 2,000 (US-15 AC26).
        messageChars: message.length,
        // Ms from the LLM call to the first answer text; null when not streamed or no text came.
        firstTokenMs,
        // US-15 AC33, US-67 AC2: the turn made a second call (run_roadmap, or a value asked about
        // for its unit), so llmMs and the tokens cover two calls. A flag only.
        roadmapRun: !!completion.roadmapRun || completion.toolRound === true,
      }));

      // The streamed path sends this as its `done` line.
      return {
        reply: {
          success: true,
          conversationId: activeConversationId,
          messageId: null,
          content: completion.content,
          // The widget's own dedup never re-serves a fallback (US-15 AC3) or a
          // refusal line (AC14): on the wire a refusal is a fallback too, and
          // the client drops what streamed for either (AC16).
          isFallback: completion.isFallback || completion.isRefusal === true,
          ...(completion.isRefusal ? { isRefusal: true } : {}),
          // Form edits the model proposed via tool_use (already validated server-side).
          // Omitted on normal turns — additive, no impact on existing clients.
          ...(completion.proposedEdits && completion.proposedEdits.length > 0
            ? { proposedEdits: completion.proposedEdits }
            : {}),
          // US-59: the confirm card (the gateway's one-time token and plain facts). Omitted otherwise.
          ...(card ? { subscriptionCard: card } : {}),
          ...(auth.isGuest ? { sessionToken: auth.sessionToken, isGuest: true } : {}),
        },
      };
    };

    if (streaming) {
      return streamTurn(async (write) => write({ type: 'done', ...(await runTurn(write).finally(release)).reply }));
    }
    const { status, reply } = await runTurn(() => {}).finally(release);
    return Response.json(reply, status ? { status } : undefined);
  } catch (error) {
    if (error instanceof Response) throw error; // see the loader's catch (US-15 AC9)
    if (error instanceof GuestRateLimitError) {
      return Response.json({ success: false, error: 'rate_limited' }, { status: 429 });
    }
    reportChatError('Chat: Action failed');
    return Response.json({ success: false, error: 'Failed to process message' }, { status: 500 });
  }
}
