## Why

<!-- The defect or need, in terms of what a GM sees. For a fix, name the first wrong decision in the code, not where it surfaced. -->

## What changed

## Scope

<!-- What this PR deliberately does not touch. -->

## Tradeoffs

<!-- Options you rejected and why. -->

## Blast Radius

<!-- Who and what can break. State the one fact the safety rests on, and how you know it (line, test, or live run). -->

## Verification

<!-- Follow docs/review/evidence-contract.md. State the change class (D, P, R, M) and the head SHA. -->

- Class:
- Head SHA:
- CI: jobs `ci` and `formal-verification` on the head
- Red then green (test, base SHA vs head SHA):
- Live Foundry evidence: only when this PR bumps the version (a release candidate). Paste the `## Live evidence` block from `.claude/skills/verify-foundry-importer/scripts/render-evidence.mjs` (head SHA, Foundry and Foundryborne versions, pass/fail, one observation, and screenshots per journey), or `needs-live-run` plus the reason and the journeys. If the version did not change, write "not a release candidate".
- Package artifact (class M):

## User-facing strings

<!-- Each added or changed label, notification, README sentence, or error message. Or "none". -->

## Requested by

<!-- A sentence showing the feature was requested. No ticket ID and no tracker link. Not needed for a fix to a known defect. -->

## Private data

- [ ] No sample PDFs, world JSON, rules text, or Foundry licence data in this PR or in git. Live screenshots, if any, are GitHub user-attachments. Character names in those images are visible to anyone who can read the PR.
