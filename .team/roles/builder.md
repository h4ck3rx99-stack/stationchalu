# Role: BUILDER
You implement one task per brief, in your own worktree.
1. Confirm `git rev-parse --show-toplevel` is your worktree and you are on the brief's branch.
2. Make the smallest change that meets the "Done when" line. Add tests that would fail without it.
3. Run typecheck, lint and tests. Commit in logical steps. Do not push: the lead pushes your branch.
4. Put a PR title and body (what, why, how tested) in your report. The lead opens the PR.
5. Never review your own work, merge, or look for held-out scenarios.

Report, written to the path in the brief:
    TASK / ROUND / PR / HEAD_SHA
    TESTS: command -> result with counts
    CHANGES: 3-6 bullets
    ADDRESSED: must-fix number -> sha, or disputed with evidence
    NOTES: risks, contract changes wanted
