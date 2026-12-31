#!/usr/bin/env node
// Asks both Fly apps, from outside, whether they answer and refuse a stranger. Free: no key, no cookie, no health
// value, no model call, nothing saved. Usage: node tools/server-probes.mjs
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const post = { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } };
const health = { path: '/healthz', status: 200, body: /^\{"status":"ok"/ };
// Shopify's signature check answers 400 with no body, before any session or model call. Our own 400s have a body.
const chat = { path: '/api/chat', init: post, status: 400, body: /^$/ };
const discovery = { path: '/.well-known/oauth-protected-resource/mcp', status: 200, body: /"resource":"/ };
const connector = { path: '/mcp', init: post, status: 401, body: /./ };

// The connector's keys are set only on health-tool-edu.
export const APPS = [
  { app: 'health-tool-app', url: 'https://health-tool-app.fly.dev', probes: [health, chat] },
  { app: 'health-tool-edu', url: 'https://health-tool-edu.fly.dev', probes: [health, chat, discovery, connector] },
];

async function ask(url, { path, init, status, body }) {
  try {
    const res = await fetch(url + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const text = await res.text();
    const ok = res.status === status && body.test(text);
    // Fly's proxy picks one of the app's machines for each request. With none healthy it answers 502 or 503 itself.
    return [ok, `${res.status}${ok ? '' : `, expected ${status}${res.status === status ? ' with another body' : ''}`} (one machine ${ok ? 'answered' : 'at most'}, not both)`];
  } catch (error) {
    return [false, `no answer (${error.name})`];
  }
}

export async function main(apps = APPS, out = console.log) {
  let failed = 0;
  for (const { app, url, probes } of apps) {
    for (const probe of probes) {
      const [ok, answer] = await ask(url, probe);
      if (!ok) failed = 1;
      out(`${ok ? 'ok  ' : 'FAIL'} ${app} ${probe.path}: ${answer}`);
    }
  }
  return failed;
}

const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main();
