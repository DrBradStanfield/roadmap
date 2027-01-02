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
import { readChatBody, refuseTurn, turnLimitReached } from '../lib/chat-web-request.server';
import { takeWebChatTurn } from '../lib/rate-limiter';
import { clientKey } from '../lib/ip-key.server';
import { type AuthResult, conversationNotFound, checkConversationParent, loadMessages, listConversations, deleteConversation, readStoredHistory } from '../lib/chat-web-conversations.server';
import { openTurnRows, writeTurnRows } from '../lib/chat-web-turn-rows.server';
import { subscriptionActionsEnabled, getCachedSubscriptions, formatSubscriptionBlock, subscriptionCard, SUBSCRIPTION_HELP_LINE } from '../lib/subscription-gateway.server';
import { chatDocs } from '../lib/chat-system-prompt.server';

// Checks Shopify’s HMAC. Null means a guest: even signed-in local-first requests use guest sessions, without linking a customer.
async function getSignedIn(request: Request, forceGuest: boolean): Promise<AuthResult | null> {
  if (forceGuest) {
    await authenticate.public.appProxy(request);
    return null;
  }
  const auth = await getAuthenticatedUser(request);
  return auth && { ...auth, isGuest: false };
}

async function getGuest(request: Request, sessionToken?: string | null): Promise<AuthResult> {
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

async function readHistory(request: Request, conversationId: string | null, sessionToken: string | null, localFirst: boolean): Promise<Response> {
  if ((localFirst || !getCustomerId(request)) && !sessionToken) {
    // Any nonempty customer ID needs Shopify’s HMAC check, even a duplicate treated as a guest.
    if (new URL(request.url).searchParams.getAll('logged_in_customer_id').some((v) => v !== '')) await authenticate.public.appProxy(request);
    if (conversationId) return conversationNotFound();
    return Response.json({
      success: true,
      conversations: [],
      isGuest: true,
    });
  }

  const auth = await getSignedIn(request, localFirst) ?? await getGuest(request, sessionToken);

  if (conversationId) return await loadMessages(auth, conversationId);
  return await listConversations(auth);
}

export async function loader({ request }: LoaderFunctionArgs) {
  try {
    const url = new URL(request.url);
    const conversationId = url.searchParams.get('conversationId');
    if (conversationId !== null && !validConversationId(conversationId)) {
      return Response.json({ success: false, error: 'Invalid conversationId' }, { status: 400 });
    }

    return await readHistory(request, conversationId, url.searchParams.get('sessionToken'), url.searchParams.get('localFirst') === '1');
  } catch (error) {
    // Shopify appProxy rejects unsigned requests by throwing a 400 Response; rethrow it.
    if (error instanceof Response) throw error;
    if (error instanceof GuestRateLimitError) {
      return Response.json({ success: false, error: 'rate_limited' }, { status: 429 });
    }
    reportChatError('Chat: Loader failed');
    return Response.json({ success: false, error: 'Internal error' }, { status: 500 });
  }
}

export async function action({ request, context }: ActionFunctionArgs) {
  return chatAction(request, (context as Record<symbol, unknown> | undefined)?.[APP_ATTESTED] === true);
}

/** Set only by the App Attest route in server context. Kept unexported via Symbol.for
 *  so requests cannot forge it and extra exports do not pull server code into the client build. */
const APP_ATTESTED = Symbol.for('roadmap.us52.app-attested');

const APP_AUTH: AuthResult = { client: null, userId: 'app', customerId: null, admin: null, isGuest: true };

async function chatAction(request: Request, app: boolean) {
  const t0 = Date.now();
  let read = false;
  try {
    const parsed = await readChatBody(request, app);
    if (parsed instanceof Response) return parsed;
    const { body } = parsed;
    read = !app && request.method === 'POST' && body.read === true;
    if (read) {
      return await readHistory(request, body.conversationId ?? null, body.sessionToken, body.localFirst === true);
    }

    if (process.env.CHAT_ENABLED === 'false') {
      return Response.json({ success: false, error: 'Chat is temporarily disabled' }, { status: 503 });
    }
    if (request.method !== 'DELETE' && chatDocs().kind === 'missing') return Response.json({ success: false, error: 'Chat is temporarily disabled' }, { status: 503 });

    const signedIn = app ? APP_AUTH : await getSignedIn(request, body.localFirst === true);
    const { message, conversationId } = body;
    const refused = request.method === 'DELETE' ? null : refuseTurn(message, request, app);
    if (refused) return refused;

    const auth = signedIn ?? await getGuest(request, body.sessionToken);
    if (request.method === 'DELETE') return await deleteConversation(auth, conversationId);
    // Count the turn only once it has its session: a refused turn costs nothing.
    if (!app && !takeWebChatTurn(clientKey(request, 'shopify'))) return turnLimitReached();

    // Keep app turns out of transcripts, match events, audits and usage rows.
    // The widget keeps only a masked question row. Both supply their own history.
    const retention = retentionOf({ app, widget: body.localFirst === true });
    const appOrToolPage = app || body.localFirst === true;
    if (conversationId && retention === 'transcript') {
      const parentFailure = await checkConversationParent(auth, conversationId);
      if (parentFailure) return parentFailure;
    }
    let history: Turn[] = retention !== 'transcript' ? readClientHistory(body.history) : [];
    let storedHistory: DedupHistoryItem[] = [];
    if (conversationId && retention === 'transcript') {
      const stored = await readStoredHistory(auth, conversationId);
      if (!stored) return Response.json({ success: false, error: 'Failed to process message' }, { status: 500 });
      history = storedHistory = stored;
    }

    // Skip dedup replay on subscription turns: confirm cards are never stored, so a replay would lack its card.
    const subscriptionTurn = subscriptionActionsEnabled() && !auth.isGuest;
    const turn = retention === 'transcript' ? await claimChatTurn(conversationId?.toLowerCase() ?? auth.userId, message, subscriptionTurn ? [] : storedHistory, 'shopify') : null;
    if (turn?.kind === 'busy') return Response.json({ success: false, error: CHAT_BUSY_REPLY }, { status: 409 });
    if (turn?.kind === 'duplicate') {
      return Response.json({ success: true, conversationId, messageId: null, content: turn.content,
        ...(auth.isGuest ? { sessionToken: auth.sessionToken, isGuest: true } : {}) });
    }
    const release = turn?.kind === 'run' ? turn.release : () => undefined;

    // Ignore edit claims outside the widget and attested app. The app’s edits: 1 covers all three tools.
    const appEdits = app && body.edits === 1;
    const canApplyEdits = appEdits || (!app && appOrToolPage && body.canApplyEdits === true);
    // Gate profile edits: older widgets apply unknown edit kinds as medications.
    const canApplyProfileEdits = appEdits || (canApplyEdits && body.canApplyProfileEdits === true);
    const streaming = body.stream === true && process.env.CHAT_STREAMING !== 'false';

    const runTurn = async (write: (line: object) => void): Promise<{ status?: number; reply: object }> => {
      write({ type: 'status', text: 'Reading your question' });

      const ordersPromise = !auth.isGuest && auth.admin
        ? getCachedOrders(auth.admin, auth.customerId!)
        : Promise.resolve('');
      const subscriptionsOn = subscriptionActionsEnabled();
      // The gateway must check Shopify’s signature on this request before returning subscriptions.
      const subscriptionsPromise = subscriptionsOn && !auth.isGuest && auth.customerId
        ? getCachedSubscriptions(request, auth.customerId)
        : Promise.resolve(null);
      const classifierPromise = classifyTurn(message, history, 'CHAT');
      const context = resolveChatContext(body.guestInputs);

      const routedPromise = classifierPromise.then(async (classified) => ({
        classified,
        routed: await routeTurn(classified.turn, classified.classifier, message, 'CHAT', (r) => reportRouterFailure(r, 'shopify'), {
          // The article handle is untrusted and for lookup only. Never log the message.
          open: body.articleHandle,
          onRouterStart: () => write({ type: 'status', text: 'Finding relevant articles' }),
        }),
      }));
      const [orderSummary, { classified, routed }, subscriptions] = await Promise.all([ordersPromise, routedPromise, subscriptionsPromise]);
      const { turn: routerInput, classifier: classifierResult } = classified;
      const { routerResult } = routed;
      const tAfterContext = routed.routerDoneAt;

      const effectiveHandles = routerResult?.handles ?? [];

      const opened = await openTurnRows(auth, retention, conversationId, message);
      if ('failure' in opened) return opened.failure;
      const activeConversationId = opened.conversationId;

      const articles = routed.matched;
      if (articles?.titles.length) write({ type: 'sources', titles: articles.titles });

      // Default to strict doctor posture so a missing CHAT_SURFACE env var never produces a selling bot.
      const surfaceContext = surfacePosture(process.env.CHAT_SURFACE === 'brand' ? 'brand' : 'doctor');
      const systemBlocks = buildSystemBlocks(context.userContextJson, {
        surfaceContext, savedChat: savedChatOf(retention), orderSummary, blogArticles: articles?.content ?? null,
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
      // Keep the tool off guest-only widget turns. A failed proposal would replace the health answer.
      const subscriptionTool = subscriptionsOn && !appOrToolPage;
      const completion = await getChatCompletion(systemBlocks, conversationMessages, canApplyEdits, onEvent,
        { purpose: 'CHAT', ...(subscriptionTool || canApplyEdits ? { subscriptionTool, ...(canApplyProfileEdits ? { profileEdits: true } : {}), ...(appEdits ? { app: true } : {}) } : {}) });
      const tAfterLlm = Date.now();
      // Show a card only for a subscription and action with a token in the gateway summary.
      const card = subscriptionCard(subscriptions, completion.subscriptionProposal ?? null);
      if (completion.subscriptionProposal && !card) {
        // Replace streamed text that may promise a Confirm card the user will never see.
        completion.content = `I can't make that change here. ${SUBSCRIPTION_HELP_LINE}`;
      }

      const assistantMessageId = retention === 'transcript' ? crypto.randomUUID() : null;

      reportChatFallback({
        completion,
        platform: 'shopify',
        latencyMs: tAfterLlm - tBeforeLlm,
        conversationId: activeConversationId,
      });

      // Question text may carry health details: capped at 500 chars and blanked by the 30-day purge.
      const matchEvent = matchEventRow({
        messageId: assistantMessageId,
        conversationId: activeConversationId,
        userId: auth.userId,
        question: routerInput.current,
        platform: 'shopify',
        context: { first: routerInput.first ? matchEventText(routerInput.first) : null, recent: routerInput.recent.map(matchEventText) },
        // Use index handles only for replaced and reduced, never user text.
        replaced: routed.replaced,
        reduced: articles?.reduced,
        routerResult,
        classification: classifierResult.classification,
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
        // Keep stopReason and refusalCategory bounded to the API’s codes.
        stopReason: completion.stopReason ?? null,
        refusalCategory: completion.refusalCategory ?? null,
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        cacheReadTokens: completion.usage.cacheReadTokens,
        cacheCreationTokens: completion.usage.cacheCreationTokens,
        // Anthropic input_tokens excludes cache reads and writes, so sum all three for the denominator.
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
        routerSkipped: !routerResult,
        classifierError: !!classifierResult.error,
        isGuest: auth.isGuest,
        app,
        streamed: streaming,
        messageChars: message.length,
        // Milliseconds to first answer text. Null without streaming or text.
        firstTokenMs,
        // True if a second call was attempted. Timing and tokens cover both calls when successful.
        roadmapRun: completion.toolRound === true,
      }));

      return {
        reply: {
          success: true,
          conversationId: activeConversationId,
          messageId: null,
          content: completion.content,
          // Refusals also set isFallback so the client drops streamed text and skips dedup replay.
          isFallback: completion.isFallback || completion.isRefusal === true,
          ...(completion.isRefusal ? { isRefusal: true } : {}),
          ...(completion.proposedEdits && completion.proposedEdits.length > 0
            ? { proposedEdits: completion.proposedEdits }
            : {}),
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
    if (error instanceof Response) throw error; // Rethrow Shopify appProxy 400 Response.
    if (error instanceof GuestRateLimitError) {
      return Response.json({ success: false, error: 'rate_limited' }, { status: 429 });
    }
    reportChatError(read ? 'Chat: Loader failed' : 'Chat: Action failed');
    return Response.json({ success: false, error: read ? 'Internal error' : 'Failed to process message' }, { status: 500 });
  }
}
