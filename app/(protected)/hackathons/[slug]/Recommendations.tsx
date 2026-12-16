import { Empty, Pill, SectionCard } from "@/app/ui/primitives";
import { recommendForTeam } from "@/lib/team-formation";

import { InviteButton } from "../../dashboard/InviteButton";

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

/**
 * Explainable teammate recommendations for the viewer's team (server component).
 * Every card says which required skills the person covers, which of those are
 * verified, what is missing, and how the score was built.
 */
export async function Recommendations({
  viewerId,
  team,
}: {
  viewerId: string;
  team: { id: string; name: string; role: "LEAD" | "MEMBER"; hackathonName: string };
}) {
  const r = await recommendForTeam(viewerId, team.id, { limit: 8 });

  if (r.requirements.length === 0) {
    return (
      <SectionCard title="Recommended teammates">
        <Empty message="Add the skills your team is looking for (Edit listing) to get recommendations." />
      </SectionCard>
    );
  }

  const picked = new Set(r.plan.picks.map((p) => p.userId));
  const leadTeams = [{ id: team.id, name: team.name, hackathonName: team.hackathonName }];

  return (
    <SectionCard
      title="Recommended teammates"
      action={<span className="font-mono text-xs text-ink-muted">{r.poolSize} considered</span>}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="text-sm text-ink">
            Skill coverage: <strong>{r.plan.coverageBefore}%</strong> now
            {r.plan.picks.length > 0 && (
              <>
                {" "}
                → <strong>{r.plan.coverageAfter}%</strong> with the {r.plan.picks.length} suggested pick
                {r.plan.picks.length === 1 ? "" : "s"}
              </>
            )}
            .
          </p>
          <ul className="flex flex-wrap gap-2" aria-label="Requirements">
            {r.plan.requirements.map((q) => (
              <li key={q.slug}>
                <Pill tone={q.after >= 1 ? "trust" : q.after > 0 ? "warm" : "neutral"}>
                  {q.name} · {pct(q.before)}
                  {q.after !== q.before ? ` → ${pct(q.after)}` : ""}
                </Pill>
              </li>
            ))}
          </ul>
          {r.plan.gaps.length > 0 && (
            <p className="text-xs text-ink-muted">
              Still uncovered after the best picks: {r.plan.gaps.map((g) => g.name).join(", ")}.
            </p>
          )}
        </div>

        {r.ranked.length === 0 ? (
          <Empty message="Nobody available holds these skills yet." />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {r.ranked.map((c) => (
              <li key={c.userId} className="flex flex-col gap-2 py-4 first:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink">{c.name}</span>
                  <span className="font-mono text-xs text-ink-muted">match {c.score}/100</span>
                  {picked.has(c.userId) && <Pill tone="trust">Suggested pick</Pill>}
                  {c.pending && <Pill>Invite pending</Pill>}
                </div>
                <ul className="flex flex-wrap gap-1.5" aria-label="Matched skills">
                  {c.matched.map((m) => (
                    <li key={m.slug}>
                      <Pill tone={m.verified ? "trust" : "neutral"}>
                        {m.name} {m.score}
                        {m.verified ? " ✓" : ""}
                      </Pill>
                    </li>
                  ))}
                </ul>
                <ul className="list-disc pl-5 text-xs text-ink-muted">
                  {c.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                  {c.missing.length > 0 && <li>Doesn&apos;t cover: {c.missing.map((m) => m.name).join(", ")}.</li>}
                </ul>
                <details className="text-xs text-ink-muted">
                  <summary className="cursor-pointer">How this score was calculated</summary>
                  <p className="mt-1 font-mono">
                    60% × coverage gain {c.breakdown.gain} + 15% × evidence {c.breakdown.evidence} + 15% × availability{" "}
                    {c.breakdown.availability} + 10% × looking-for-team {c.breakdown.intent} = {c.score}
                  </p>
                </details>
                {team.role === "LEAD" && !c.pending && (
                  <div className="max-w-xs">
                    <InviteButton userId={c.userId} teams={leadTeams} pendingTeamIds={[]} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
