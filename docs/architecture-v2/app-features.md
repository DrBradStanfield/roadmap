---
title: Roadmap App Features
artifact: https://claude.ai/artifact/RTTHavFFKy3Fr4WdrJvYPs
---

# Features

Part of [Health by Dr Brad — Architecture (v2, local-first)](../architecture-v2.md).

<a id="chatbot"></a>
## Chatbot — server-proxied vs BYOK

How the chatbot works (transports, display name, tool-use edits, server pipeline) is documented privately, in the claude_business repo: `docs/chat-app-features.md` and `docs/chat-architecture.md`.

<a id="lab-upload"></a>
## Lab upload

PDF text/image extraction is client-side (the upload window's lazy chunk with JSZip, loaded on an upload control's intent or press, US-12 AC34, and its pdf.js chunk, fetched only for a pick with a PDF or a ZIP: US-12 AC33). Only the extracted *text* goes to an LLM. The extraction prompt lives in [health-core/lab-extraction.ts](../../packages/health-core/src/lab-extraction.ts) and is imported by *both* the server route and the BYOK path so the two transports can't drift.

- **Storefront** — [/api/lab-import-v2](../../app/routes/api.lab-import-v2.ts), behind the app-proxy HMAC, per-IP + hard per-machine daily caps, nothing stored. The path: `UploadModal.tsx` runs pdf.js in the browser → the text goes to lab-import-v2 → `ReviewTable.tsx` shows every value against the record (conflicts held, not overwritten) → one bulk save into the file.
- **Pages** — [byok-upload.ts](../../widget-src/src/lib/byok-upload.ts), browser → Anthropic with the user's key, a client-side queue (concurrency 2) in place of the Batch API.
- **The files themselves** are kept and organised in the user's own cloud (v1 discarded them): AI classifies each into Lab results / Scans / Clinic letters / Other documents, named `YYYY-MM-DD Title 3f9a1c2b.ext` (8 characters of the file's hash, US-14 AC6c) so alphabetical sort is chronological. Content-hash dedup; nothing overwritten. A file the connector already imported metadata-only (hash, no `fileRef`) is recognised on re-upload, and Save archives the original behind that existing row (`archive-payloads.ts`, US-13 AC1).

<a id="reminders"></a>
## Reminders v2

Email-only, free, and website/server-only (no calendar/.ics, and it doesn't run on raw self-host, which has no provider-verified identity). The client computes forward due dates and pushes them; the server is a dumb scheduler holding no health data.

```mermaid
sequenceDiagram
  participant B as Your browser
  participant C as Your cloud provider
  participant S as Brad's server
  B->>S: "Remind me" + proof of who I am (provider token / ID token)
  S->>C: server asks the cloud: who owns this account?
  C->>S: verified email ✓ (cloud token then discarded)
  Note over S: store: email + item label + due date + capability token
  S->>B: capability token (256-bit, opaque) returned
  B->>C: saved in your own cloud file (follows you across devices)
  B->>S: push schedule: [Colonoscopy · 2031] + capability token
```

The email is *provider-verified*, never client-typed — the only address anyone can target is their own. Two tokens, never interchanged: the powerful cloud token stays on the device; a per-subscription capability token (stored raw, because the unsubscribe link must carry it) controls only the reminder schedule. A daily cron emails what's due; one-click unsubscribe (RFC 8058) deletes the row.

In the record, `reminderOptIn` keeps one row per token (US-17 AC19, [reminder-rows.ts](../../packages/health-core/src/reminder-rows.ts)): the object is the newest row, and `tokens` holds the newest row of every other token. The merge keeps the newest row per token, in any order. The control names every active address, and one Turn off cancels them all. An erase leaves a cancelled marker with no token (US-11 AC15).

Route [api.reminders-v2.ts](../../app/routes/api.reminders-v2.ts); cron [reminder-v2-cron.server.ts](../../app/lib/reminder-v2-cron.server.ts) (lock `reminder_v2_cron`); table `reminder_optin_v2`. Group cooldowns: screening 90 d / blood test 180 d / medication review 365 d. The vocabulary is "opt-in", never "subscription" (which means paid products in this business).

<a id="lead-capture"></a>
## Lead capture — Klaviyo + client-side PDF

The "Get Your Personalized Plan" button does **exactly two things**: (1) the email address goes to Klaviyo, (2) a PDF is built client-side. No health data reaches any server; there is no Resend report email.

- **Client** — the shim's `sendGuestReport(email,…)` POSTs only `{klaviyoCapture:{email}}`; the PDF (`getReportHtml` → print window) is built first, inside the click's user activation. Gated to `SHOPIFY_SURFACE` — never fires on Pages.
- **Server** — [api.measurements.ts](../../app/routes/api.measurements.ts) is gutted to a single survivor, `handleKlaviyoCapture`: validates `{email}` only, rate-limited 5/day/email, calls `subscribeUnlessRefused` (email-only, no profile properties), stores nothing.
- **Signing in (Brad, 2026-12-24, US-18 AC10).** On the store sites a first Google Drive or Dropbox sign-in joins the account address to the same list, and so to the same flow. `subscribeUnlessRefused` reads the address's consent first and never undoes an unsubscribe.
- **One Klaviyo account (Brad, 2026-09-28).** Both Fly apps hold the same `KLAVIYO_API_KEY` / `KLAVIYO_LIST_ID` pair: every roadmap-guest email, from either store, joins the **microvitamin** Klaviyo list `TpwCKK` "Health Roadmap Guests" and gets its "EP - Roadmap Guests" flow. The drstanfield Klaviyo account (list `R5nrgP`, set up 2026-06-25) is shut down; its `KLAVIYO_DR_BRAD_*` pair in `.env` is unused. **[by decision; the per-app split of 2026-06-25 was reversed]**
- **One-time flag** — on capture, `markReportEmailCaptured()` sets `profile.reportEmailCaptured` in the user's own file. On return, the email box never reappears; instead an inline **"Save as PDF"** button renders in the "Your plan to discuss with your doctor" header (the same slot the signed-in print button used). The flag rides whole-profile LWW — a concurrent cross-device edit at the exact capture moment could drop it, but it's monotonic and low-stakes (the box reappears once; Klaviyo dedups).

<a id="ab-blog-bots"></a>
## A/B testing · blog/trending · bots

#### A/B testing

[app.ab-testing.tsx](../../app/routes/app.ab-testing.tsx) dashboard and `ab-stats.ts` remain; the event calls and `/api/ab` were retired on 2026-11-26 (US-09 AC62). Admin permits one active test per target and writes a shop metafield, but the current `app-block.liquid` renders fixed copy without reading it. [Current wiring and historical rationale](../reference.md#ab-testing).

#### Blog / trending

The chat knowledge base is `docs/blog/` + `docs/guideline/` (third-party pathways removed 2026-10-22, US-15 AC39), indexed by `scripts/rebuild-blog-index.ts` into `index.json`. [trending-cron](../../app/lib/trending-cron.server.ts) writes trending articles to a metafield. The "supplement wiki" is `type:"reference"` articles with a +5 ranking boost in `chat.server.ts` — content, not infrastructure.

#### Discord / YouTube

[discord-bot.server.ts](../../app/lib/discord-bot.server.ts) runs a gateway WebSocket; [youtube-bot.server.ts](../../app/lib/youtube-bot.server.ts) auto-replies to comments. Both reuse the chat pipeline via `platform-chat.server.ts` (shared prompt cache).
