#!/usr/bin/env tsx
// Live runs spend Anthropic credits. Give the owner the --estimate figures first.
// Never run live without approval of the “up to” price if the cache never hits.

// Usage: npx tsx tools/test-chatbot-matching.ts [--runs 3 --verbose] [--category a,b] [--answer-check | --fixed-handles-only]
//   --model <router id> [--thinking-off | --effort-low] --answer-model <answer id>   (add --estimate to price it, no API call)

// Validate fixtures before any paid API call.
import { summaryLine } from '../packages/health-core/src/models';
import { printBeforePaying } from './anthropic-messages';
import { apiErrorCount, routeQuery, runAll } from './test-chatbot-matching-calls';
import {
  ANSWER_MODEL, BLOG_INDEX, FULL_HANDLES, ROUTER_MODEL, VALID_HANDLES, answerCheckMode, answerStats, callStats, concurrency,
  filtered, fixedHandle, fixedHandlesOnly, runs, thinkingOff, varianceThreshold, verbose,
} from './test-chatbot-matching-setup';

const BOLD = '\x1b[1m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const GREY = '\x1b[90m';
const RESET = '\x1b[0m';

console.log(`\n${BOLD}=== LLM Router Test Harness ===${RESET}\n`);
console.log(`Index:       ${BLOG_INDEX.length} entries`);
console.log(`Queries:     ${filtered.length}${fixedHandle.length ? ` + ${fixedHandle.length} fixed-handle answer checks` : ''}`);
console.log(`Runs each:   ${runs}`);
console.log(`Concurrency: ${concurrency}`);
if (answerCheckMode) console.log(`Answer model: ${ANSWER_MODEL}`);
await printBeforePaying(`Threshold:   ≤${(varianceThreshold * 100).toFixed(0)}% variance\n\n`);
const hiddenIn = (key: 'expected' | 'must_not_route') =>
  [...new Set(filtered.flatMap(q => q[key] ?? []).filter(h => FULL_HANDLES.has(h) && !VALID_HANDLES.has(h)))].join(', ') || 'none';
if (hiddenIn('expected') !== 'none' || hiddenIn('must_not_route') !== 'none') {
  console.log(`${YELLOW}Hidden by the router view (US-50 AC3): expected ${hiddenIn('expected')}; must_not_route ${hiddenIn('must_not_route')}${RESET}\n`);
}

// Concurrent cold requests can each recreate the cache and exceed Anthropic's input rate limit.
if (filtered.length > 0) {
  console.log('Warming prompt cache...');
  const warmResult = await routeQuery('health', [], true, false);
  if (warmResult.rateLimited) {
    console.error('\nWarmup rate-limited. If on Anthropic Tier 1 (50K ITPM), wait 60s and retry.');
    process.exit(1);
  }
  console.log('Cache warmed. Running test suite.\n');
}

const t0 = Date.now();
const allResults = await runAll();
const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
const results = allResults.filter(r => Array.isArray(r.query.expected));
const fixedResults = allResults.filter(r => !Array.isArray(r.query.expected));
const fixedOk = fixedResults.every(r => r.passed);
const fixedGateOk = !fixedHandlesOnly || fixedOk;

const passed = results.filter(r => r.passed);
const failed = results.filter(r => !r.passed);
const passRate = passed.length / results.length;
const varRate = failed.length / results.length;

const byCategory: Record<string, { pass: number; fail: number }> = {};
for (const r of results) {
  if (!byCategory[r.query.category]) byCategory[r.query.category] = { pass: 0, fail: 0 };
  byCategory[r.query.category][r.passed ? 'pass' : 'fail']++;
}

console.log(`\n${BOLD}=== Results (${elapsed}s) ===${RESET}\n`);
if (apiErrorCount > 0) console.log(`${RED}⚠ ${apiErrorCount} API calls errored or did not parse, scored as ∅ — this run's numbers are NOT trustworthy${RESET}\n`);
console.log(`Total:       ${results.length}`);
console.log(`${GREEN}Passing:     ${passed.length}${RESET}`);
console.log(`${RED}Failing:     ${failed.length}${RESET}`);

const passOk = results.length === 0 || passRate >= 0.9;
const varOk = results.length === 0 || varRate <= varianceThreshold;
if (results.length > 0) {
  console.log(`Pass rate:   ${BOLD}${(passRate * 100).toFixed(1)}%${RESET} ${passOk ? `${GREEN}✓${RESET}` : `${RED}✗ need ≥90%${RESET}`}`);
  console.log(`Variance:    ${BOLD}${(varRate * 100).toFixed(1)}%${RESET} ${varOk ? `${GREEN}✓${RESET}` : `${RED}✗ max ${(varianceThreshold * 100).toFixed(0)}%${RESET}`}`);
  console.log(summaryLine('router', ROUTER_MODEL, thinkingOff, passed.length, results.length, callStats, apiErrorCount));
}
const checked = allResults.filter(r => r.answerCheck);
if (answerStats.length > 0) console.log(summaryLine('answer', ANSWER_MODEL, false, checked.filter(r => r.answerCheck!.passed).length, checked.length, answerStats, apiErrorCount));
if (fixedResults.length > 0) {
  const n = fixedResults.filter(r => r.passed).length;
  console.log(`Fixed-handle answer checks: ${BOLD}${n}/${fixedResults.length}${RESET} ${fixedOk ? `${GREEN}✓${RESET}` : fixedHandlesOnly ? `${RED}✗ all must pass${RESET}` : `${YELLOW}✗ reported, not gating (gates under --fixed-handles-only)${RESET}`}`);
}

console.log(`\n${BOLD}--- By category ---${RESET}`);
for (const [cat, stats] of Object.entries(byCategory).sort((a, b) => b[1].fail - a[1].fail)) {
  const total = stats.pass + stats.fail;
  const rate = (stats.pass / total * 100).toFixed(0);
  const colour = stats.fail === 0 ? GREEN : (stats.pass === 0 ? RED : YELLOW);
  console.log(`  ${colour}${cat.padEnd(20)} ${stats.pass}/${total} (${rate}%)${RESET}`);
}

const failedAll = [...failed, ...fixedResults.filter(r => !r.passed)];
if (failedAll.length > 0) {
  console.log(`\n${BOLD}${RED}--- Failing queries ---${RESET}`);
  for (const r of failedAll) {
    console.log(`\n${RED}✗${RESET} ${BOLD}[${r.query.category}]${RESET} "${r.query.query}"${r.query.surface ? ` (${r.query.surface})` : ''}`);
    for (const h of r.forbidden) console.log(`    ${RED}✗ routed forbidden handle ${h}${RESET}`);
    if (!r.routingPassed) {
      if (r.query.expected.length > 0) {
        console.log(`    Expected:     ${r.query.expected.join(' | ')}`);
      } else {
        console.log(`    Expected:     (empty — out-of-scope)`);
      }
      if (r.intersection.length === 0) {
        console.log(`    Intersection: ${GREY}∅ (nothing consistent across ${runs} runs)${RESET}`);
      } else {
        console.log(`    Intersection: ${r.intersection.join(', ')}`);
      }
      if (runs > 1) {
        const runSummary = r.allRuns.map((run, i) => `[${i + 1}]${run.join(',') || '∅'}`).join(' ');
        console.log(`    Runs:         ${GREY}${runSummary}${RESET}`);
      }
    }
    if (r.answerCheck && !r.answerCheck.passed) {
      console.log(`    Answer check: ${RED}FAIL${RESET}`);
      for (const f of r.answerCheck.failures) {
        console.log(`      ${RED}→ ${f}${RESET}`);
      }
      console.log(`    Response (last run):\n${GREY}${r.answerCheck.response.replace(/^/gm, '      ')}${RESET}`);
    }
    if (r.query.notes) console.log(`    Notes:        ${GREY}${r.query.notes}${RESET}`);
  }
}

if (verbose) {
  console.log(`\n${BOLD}${GREEN}--- Passing queries ---${RESET}`);
  for (const r of [...passed, ...fixedResults.filter(r => r.passed)]) {
    const top = r.intersection[0] ?? r.allRuns[0]?.[0] ?? '(router-empty)';
    console.log(`${GREEN}✓${RESET} [${r.query.category}] "${r.query.query}"${r.query.surface ? ` (${r.query.surface})` : ''} → ${top}`);
  }
}

console.log();
// Any API error makes the scores unreliable. Never exit green after one.
const exitCode = passOk && varOk && fixedGateOk && apiErrorCount === 0 ? 0 : 1;
// Wait for stdout to drain. process.exit() can drop buffered output.
process.stdout.write('', () => process.exit(exitCode));
