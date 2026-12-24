// US-32 AC72a: applies supabase/rls-policies.sql twice to a throwaway Postgres, then runs the refresh rotation
// checks, the two-session ones included. Needs Docker: node tools/database-rules-check.mjs
// It cannot reach Supabase: the database has no network, psql runs inside its container, and this script reads no
// address, password or environment variable.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

// postgres:17-bookworm (17.12). The repo does not say which major Supabase runs; 17 is Supabase's current default.
const IMAGE = 'postgres@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7';
const read = (file) => readFileSync(new URL(`../supabase/${file}`, import.meta.url), 'utf8');
export const FILES = {
  standIn: 'ci/bare-postgres-stand-in.sql',
  rules: 'rls-policies.sql',
  checks: 'migrations-manual/2026-12-17-refresh-rotation-checks.sql',
};

// The checks file writes each expected result as a comment after its statement. This is what each one means.
const FIRST_USE = Symbol('the timestamp session A read first');
export const EXPECTED = {
  'false, false, true': 'f\nf\nt', 'zero': '0', 'c and e only': 'c\ne', 'original timestamp': FIRST_USE,
  'allow': 'allow', 'waits until A commits, then allow': 'allow',
  'allow within 30 seconds': 'allow', 'allow without resetting grace': 'allow',
  'ended': 'ended', 'waits, then ended': 'ended', 'mcp-refresh-ended': 'mcp-refresh-ended',
  'replay': 'replay', 'waits, then expired': 'expired',
};

/** The commented two-session block as steps: who runs it, the statement, its expected-result comment, any pause first. */
export function twoSessionSteps(text) {
  const [, block] = text.split('-- Use fresh keys on reruns. Repeat the setup in both sessions.\n');
  if (!block) throw new Error('the checks file has no two-session block');
  const steps = [];
  let who = 'both', pause = 0, sql = '';
  for (const line of block.trimEnd().split('\n').map((l) => l.replace(/^-- ?/, ''))) {
    const label = sql ? null : /^([AB])(?:, (.*))?$/.exec(line);
    if (label) { who = label[1]; pause = /six seconds later/.test(label[2] ?? '') ? 6000 : 0; continue; }
    const [, code, note] = /^(.*?)(?:\s*-- (.*))?$/.exec(line);
    sql = `${sql} ${code}`.trim();
    if (!sql.endsWith(';')) continue;
    if (note && !(note in EXPECTED)) throw new Error(`unknown expected result "${note}" after: ${sql}`);
    steps.push({ who, sql, note, pause });
    pause = 0; sql = '';
  }
  if (sql) throw new Error(`unfinished statement: ${sql}`);
  const unused = Object.keys(EXPECTED).filter((note) => !steps.some((s) => s.note === note));
  if (unused.length) throw new Error(`the checks file no longer has: ${unused.join(' | ')}`);
  // A waiting step's answer is compared at the COMMIT that releases it, so one must come before the next wait or the end.
  const stuck = steps.filter((s) => s.sql === 'COMMIT;' || s.note?.startsWith('waits')).find((s, i, turns) => s.sql !== 'COMMIT;' && turns[i + 1]?.sql !== 'COMMIT;');
  if (stuck) throw new Error(`a waiting step was never released: ${stuck.sql}`);
  return steps;
}

const psql = (name, ...flags) => ['exec', '-i', name, 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', ...flags];
const runFile = (name, file, ...flags) => {
  execFileSync('docker', psql(name, '-f', '-', ...flags), { input: read(file), stdio: ['pipe', 'inherit', 'inherit'] });
  console.log(`ok   ${file}`);
};

/** One psql session that stays open. run() resolves to what the statement printed; an SQL error ends the session. */
function session(name) {
  const DONE = '--done--';
  const child = spawn('docker', psql(name));
  let out = '', err = '', closed = false, wake = () => {};
  child.stdout.on('data', (d) => { out += d; wake(); });
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.on('error', () => {});
  child.on('close', () => { closed = true; wake(); });
  return async (sql) => {
    out = '';
    child.stdin.write(`${sql}\n\\echo ${DONE}\n`);
    while (!out.includes(DONE)) {
      if (closed) throw new Error(`${sql}\n${err}`);
      await new Promise((resolve) => { wake = resolve; });
    }
    return out.slice(0, out.indexOf(DONE)).trim();
  };
}

async function twoSessions(name) {
  const sessions = { A: session(name), B: session(name) }, watcher = session(name);
  for (const run of Object.values(sessions)) await run("SET statement_timeout = '60s';");
  let firstUse, waiting;
  const check = ({ who, sql, note }, got) => {
    const want = EXPECTED[note] === FIRST_USE ? firstUse : EXPECTED[note];
    if (!want || got !== want) throw new Error(`session ${who}: ${sql}\nexpected ${want} (${note}), got ${got}`);
    console.log(`ok   ${who}: ${note}`);
  };
  for (const step of twoSessionSteps(read(FILES.checks))) {
    await sleep(step.pause);
    for (const who of step.who === 'both' ? ['A', 'B'] : [step.who]) {
      const answer = sessions[who](step.sql);
      if (step.note?.startsWith('waits')) {
        let answered = false;
        answer.then(() => { answered = true; }, () => { answered = true; });
        while (await watcher('SELECT count(*) FROM pg_locks WHERE NOT granted;') === '0') {
          if (answered) throw new Error(`session ${who} did not wait: ${step.sql}`);
        }
        waiting = { step, answer };
        continue;
      }
      const got = await answer;
      if (step.note) check({ ...step, who }, got);
      else if (step.sql.startsWith('SELECT created_at')) firstUse = got;
      if (waiting && step.sql === 'COMMIT;') { check(waiting.step, await waiting.answer); waiting = undefined; }
    }
  }
}

async function main() {
  const name = `database-rules-check-${process.pid}`;
  process.on('exit', () => spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1));
  execFileSync('docker', ['run', '-d', '--name', name, '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
    IMAGE, '-c', 'client_min_messages=warning'], { stdio: ['ignore', 'ignore', 'inherit'] });
  // Over TCP inside the container: the image's setup server answers on the socket first, then restarts.
  for (let tries = 0; spawnSync('docker', ['exec', name, 'pg_isready', '-q', '-h', '127.0.0.1']).status !== 0; tries++) {
    if (tries === 120) throw new Error('Postgres did not start');
    await sleep(500);
  }
  runFile(name, FILES.standIn);
  // One transaction, as the Supabase SQL Editor runs a pasted file.
  for (let i = 0; i < 2; i++) runFile(name, FILES.rules, '--single-transaction');
  runFile(name, FILES.checks);
  await twoSessions(name);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(import.meta.filename)) {
  main().then(() => process.exit(0), (e) => { console.error(`FAILED ${e.message}`); process.exit(1); });
}
