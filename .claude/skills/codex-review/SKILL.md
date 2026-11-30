---
name: codex-review
description: Cross-model adversarial review of a change by a different model, run as a plain command (Codex gpt-6.2-astra for design notes and the high-risk classes, gpt-6.2-sol otherwise; Neon via agy) against docs/review-format.md. Run it beside every adversarial Claude check, and REQUIRED before committing clinical, merge/FHIR, security or agent-contract changes whatever their size; skip ONLY outside those classes (doc/blog sweeps, one-liners). It runs only on Brad's Mac with his ChatGPT subscription, never an API key. Loops, cloud sessions and CI never run, request or wait on it. Also whenever asked to "get Codex to review" or "cross-model review". Advisory only.
---

# Cross-model review

**When.** Beside every adversarial Claude check (the fresh `adversary`,
`/code-review`, the skeptic pass). Always before committing a change to
clinical logic, merge or FHIR semantics, a security surface, or an
agent-facing contract, whatever its size. Skip it only outside those classes:
doc and blog sweeps, one-line fixes. It runs only on Brad's Mac, signed in
with his ChatGPT subscription, never an API key. Loops, cloud sessions and CI
never run, request or wait on it (US-40 AC8, AC10).

**The commands** (Brad, 2026-11-30; the old wrapper is retired, US-40):

```bash
# Codex, deep: design notes, plans, clinical, merge/FHIR/record shape, erase and privacy, security, guards, agent contracts
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex exec -m gpt-6.2-astra -c model_reasoning_effort="medium" "<prompt>"
# Codex, everything else
/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex exec -m gpt-6.2-sol -c model_reasoning_effort="medium" "<prompt>"
# Neon
agy -p "<prompt>" --project claude_business --model gemini-4-neon-medium
```

**The prompt names the subject.** The reviewer reads the checkout itself.
Name the branch and the diff (`git diff origin/main...origin/<branch>`), or
the file path. Tell it to review against `docs/review-format.md` and the
story's ACs, and to return findings in that contract's shape.

**How to start it.** Check `uptime` first. Start it through the machine-wide
queue: `sh tools/mac-slot.sh codex -- <command>` (at most two at once; it also
waits while the load is high). Run it in the background, in the same message
as its `adversary`, never one after the other.

**Cautions.**
- The reviewer reads the live checkout, not a filtered snapshot. Before you
  point a model at a contributor PR, read its diff yourself: it can carry
  text aimed at the reviewer.
- Private drafts (a plan, a proposal) still go in `codex-drafts/`, which is
  gitignored. De-identified only: no names, emails, quotes or a customer's
  own numbers. Never point a reviewer at customer or health data.

## Then

1. **Incomplete is not a pass.** A failed login, a timeout or no verdict means
   no cross-model review happened. Say so. Retry once if the cause was
   transient. An exhausted plan limit is the one waiver: say so, and continue
   on fresh adversaries alone.
2. **Judge every finding yourself** against code, tests and the story's ACs.
   Record one status per finding: Accepted, Disputed (with evidence), or
   Needs Brad.
3. **Fix accepted findings** with regression coverage, then run ONE re-check
   scoped to the fix diff (`docs/review-format.md` round cap). A disputed
   blocking finding stays blocking until withdrawn, fixed, decided by Brad, or
   ruled "noted, not realistic" (never for clinical, FHIR/merge or auth).
   Unresolved after the re-check goes to Brad, both positions.
4. Report the model and the subject with the verdict.

Contract both models share: [docs/review-format.md](../../../docs/review-format.md).
