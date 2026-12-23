#!/usr/bin/env node
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'

const MUST_BE_REAL_FILE = ['docs/products.md', 'docs/writing-style.md', 'docs/chatbot/answer-bank.md']

// CI cannot see the private repo. Check these copies against the last synced hashes.
const SYNCED = {
  'docs/writing-style.md': {
    state: 'docs/writing-style.sync.json',
    fix: 'Two-way synced with claude_business: edit either copy, then run `node tools/sync-shared-docs.mjs` in claude_business.',
  },
  'docs/chatbot/answer-bank.md': {
    state: 'docs/chatbot/answer-bank.sync.json',
    fix: 'Generated: never edit it here. Edit claude_business docs/customer-service/answer-bank.md, then run `node tools/sync-shared-docs.mjs` there.',
  },
}

function staged(path) {
  try {
    return execSync(`git show ":${path}"`, { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
  } catch {
    return null
  }
}

const GIT_MODE_SYMLINK = '120000'
let failed = false

for (const path of MUST_BE_REAL_FILE) {
  let entry
  try {
    entry = execSync(`git ls-files -s -- "${path}"`, { encoding: 'utf-8' }).trim()
  } catch {
    continue
  }
  if (!entry && !SYNCED[path]) {
    failed = true
    console.error(`\n✖ ${path} is not in the index (commit it): chat is disabled without it (US-15 AC72).\n`)
  }
  if (!entry) continue

  const mode = entry.split(/\s+/)[0]
  if (mode === GIT_MODE_SYMLINK) {
    failed = true
    console.error(`\n✖ ${path} is staged as a SYMLINK (mode ${mode}), not a real file.`)
    if (path !== 'docs/products.md') {
      console.error(`  A symlink is dangling in every Fly image and CI deploy, so the chatbot`)
      console.error(`  silently loses this file. Commit the real file; ${SYNCED[path].fix}\n`)
      continue
    }
    console.error(`  This repo holds the MASTER copy (since 2026-08-10); committing a symlink`)
    console.error(`  strips the content out of every Fly image and CI deploy — the chatbot`)
    console.error(`  silently loses its product knowledge.`)
    console.error(`\n  If you meant to edit product content, edit the real file here directly.`)
    console.error(`  (claude_business/docs/products.md is now the symlink, pointing HERE.)\n`)
  }
}

for (const [path, { state: statePath, fix }] of Object.entries(SYNCED)) {
  const blob = staged(path)
  const stateBlob = staged(statePath)
  let recorded = null
  try {
    recorded = stateBlob && JSON.parse(stateBlob.toString('utf-8')).sha256
  } catch {
  }
  const actual = blob && createHash('sha256').update(blob).digest('hex')
  if (!blob || !recorded || actual !== recorded) {
    failed = true
    console.error(`\n✖ ${path} ${!blob ? 'is not in the index (commit it)' : !recorded ? `has no readable hash in ${statePath}` : `does not match the hash in ${statePath}`}.`)
    console.error(`  ${fix}`)
    console.error(`  Then commit ${path} and ${statePath} together.\n`)
  }
}

if (failed) {
  console.error('Commit blocked by scripts/check-symlinks.mjs\n')
  process.exit(1)
}
