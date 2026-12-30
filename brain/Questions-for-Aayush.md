# Questions for Aayush

## Open
Nothing blocks the build. I took the safer choice each time.

1. **Publish the held-out scenarios?** The score is done, so the file can be public and anyone can rerun it. Claude is blocked from that folder, so please copy it yourself: `heldout-source.ts` from the private folder to `eval/heldout/`. After that it cannot be used to judge later changes.
2. **Pushing.** Your Claude settings ask you before every `git push` and `gh pr create`. That is why nothing was pushed overnight. To allow it, remove those two lines from the `ask` list in `~/.claude/settings.json`. Or approve each push.
3. **A database for the live site.** Without `DATABASE_URL` the live demo keeps sessions in memory and may lose them. Neon's free plan is enough. It needs your account, so I did not create it.
4. **Power cut plus lost contact.** Your rule says no technician for an area power cut. If the station also goes silent for 10 simulated minutes, nobody could see the power return, so I send one. Say so if you disagree.
5. **Demo step 3 takes two questions, not one.** One answer leaves the charger fault just under the 80% limit. I did not lower the limit. Suggestion: say "one or two checks" in the video.

## Answered
1. **Hot charger** (31 Dec 2026). A partner reporting one is a hazard, and the list item now says "Swollen battery, or very hot battery or charger". If only the readings show a warm charger below the hazard limit, it follows the normal C5 path with the vent check.

Back to [[Home]].
