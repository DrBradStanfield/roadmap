import { PassThrough } from "stream";
import { renderToPipeableStream } from "react-dom/server";
import { ServerRouter, type EntryContext } from "react-router";
import { createReadableStreamFromReadable } from "@react-router/node";
import { isBotUA } from "./lib/bot-detect";
import { addDocumentResponseHeaders } from "./shopify.server";
import * as Sentry from "@sentry/react-router";
import { stopReminderV2Cron } from './lib/reminder-v2-cron.server';
import { stopTrendingCron } from './lib/trending-cron.server';
import { stopDiscordBot } from './lib/discord-bot.server';
import { stopYouTubeBot } from './lib/youtube-bot.server';
import { stopChatPurgeCron } from './lib/chat-purge-cron.server';
import { isUnservedProbe } from './lib/route-miss.server';
import { chatDocs } from './lib/chat-system-prompt.server';

// instrument.server.mjs initializes Sentry before this bundle to scrub PII/PHI before sending.

let stopping = false;
// Fly sends SIGINT, then SIGTERM about 5 s later. Exiting 5 s after the SIGTERM leaves a request in progress all the time Fly gives.
function shutDown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down gracefully...`);
  stopReminderV2Cron();
  stopTrendingCron();
  stopDiscordBot();
  stopYouTubeBot();
  stopChatPurgeCron();
  setTimeout(() => {
    console.log('Graceful shutdown complete');
    process.exit(0);
  }, signal === 'SIGINT' ? 10_000 : 5_000);
}
process.on('SIGINT', shutDown);
process.on('SIGTERM', shutDown);

// Load chat docs at startup so a missing file raises an error on deploy.
chatDocs();

export const streamTimeout = 5000;

// React Router 7 requires this export to capture server loader and action errors.
export function handleError(error: unknown, { request }: { request: Request }) {
  if (isUnservedProbe(error, request)) return;
  if (!request.signal.aborted) {
    Sentry.captureException(error);
  }
}

export default async function handleRequest(
  request: Request,
  responseStatusCode: number,
  responseHeaders: Headers,
  reactRouterContext: EntryContext
) {
  addDocumentResponseHeaders(request, responseHeaders);
  const userAgent = request.headers.get("user-agent");
  const callbackName = isBotUA(userAgent)
    ? "onAllReady"
    : "onShellReady";

  return new Promise((resolve, reject) => {
    const { pipe, abort } = renderToPipeableStream(
      <ServerRouter
        context={reactRouterContext}
        url={request.url}
      />,
      {
        [callbackName]: () => {
          const body = new PassThrough();
          const stream = createReadableStreamFromReadable(body);

          responseHeaders.set("Content-Type", "text/html");
          resolve(
            new Response(stream, {
              headers: responseHeaders,
              status: responseStatusCode,
            })
          );
          pipe(body);
        },
        onShellError(error) {
          Sentry.captureException(error);
          reject(error);
        },
        onError(error) {
          responseStatusCode = 500;
          console.error(error);
          Sentry.captureException(error);
        },
      }
    );

    // Wait 1 s past streamTimeout so React can flush rejected boundary contents before aborting.
    setTimeout(abort, streamTimeout + 1000);
  });
}
