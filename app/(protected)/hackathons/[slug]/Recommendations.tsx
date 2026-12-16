import Link from "next/link";

import { PRIORITY_LABELS, type Priority } from "@/lib/priorities";
import { Empty, Pill, SectionCard } from "@/app/ui/primitives";
import { recommendForTeam, type TeamRecommendations } from "@/lib/team-formation";
import { MAX_EXACT_SLOTS } from "@/lib/team-formation-core";

import { InviteButton } from "../../dashboard/InviteButton";

const pct = (n: number) => `${Math.round(n * 100)}%`;
const linkClass = "font-medium text-trust-strong underline underline-offset-4 hover:text-trust";

/** Who on the team has each required skill, and what is still open. */
function SkillMatrix({ r, slug }: { r: TeamRecommendations; slug: string }) {
  const find = (skill: string) => `/dashboard/teammates?skill=${encodeURIComponent(skill)}&hackathon=${encodeURIComponent(slug)}`;
  return (
    <div className="relative overflow-x-auto" role="region" aria-label="Skill coverage table" tabIndex={0}>
      <table className="w-full min-w-[420px] text-sm">
        <caption className="pb-2 text-left text-xs text-ink-muted">
          Your team against what it needs. A skill is covered at a score of {r.target}. ✓ is verified,
          &ldquo;claim&rdquo; is a self-rating only.
        </caption>
        <thead>
          <tr className="text-left text-xs text-ink-muted">
            <th scope="col" className="py-2 pr-3 font-medium">Skill</th>
            {r.matrix.map((m) => (
              <th key={m.userId} scope="col" className="px-2 py-2 text-center font-medium">
                {m.name.split(" ")[0]}
              </th>
            ))}
            <th scope="col" className="py-2 pl-2 text-right font-medium">Covered</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {r.plan.requirements.map((q) => (
            <tr key={q.slug}>
              <th scope="row" className="py-2 pr-3 text-left font-medium text-ink">
                {q.name}
                <span className="block text-xs font-normal text-ink-muted">{PRIORITY_LABELS[q.weight as Priority]}</span>
              </th>
              {r.matrix.map((m) => {
                const s = m.skills[q.slug];
                return (
                  <td key={m.userId} className="px-2 py-2 text-center font-mono text-xs tabular-nums text-ink">
                    {!s || s.score === 0 ? <span className="text-ink-muted">none</span> : `${s.score}${s.verified ? " ✓" : s.selfOnly ? " claim" : ""}`}
                  </td>
                );
              })}
              <td className="py-2 pl-2 text-right font-mono text-xs tabular-nums">
                {q.before >= 1 ? (
                  <span className="text-trust-strong">{pct(q.before)}</span>
                ) : r.team.openSlots > 0 ? (
                  <Link href={find(q.slug)} className={linkClass}>
                    {pct(q.before)}, find people
                    <span className="sr-only"> with {q.name}</span>
                  </Link>
                ) : (
                  pct(q.before)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How the step-by-step picks compare with the best possible team. */
function PlanSummary({ r }: { r: TeamRecommendations }) {
  const { plan, optimal, team } = r;
  if (plan.picks.length === 0) return null;
  const same = optimal && optimal.coverage <= plan.coverageAfter;
  return (
    <div className="flex flex-col gap-2 rounded-theme-md border border-border bg-surface-alt p-4">
      <p className="text-sm text-ink">
        Suggested picks take skill coverage from <strong>{plan.coverageBefore}%</strong> to{" "}
        <strong>{plan.coverageAfter}%</strong>:
      </p>
      <ol className="list-decimal pl-5 text-sm text-ink">
        {plan.picks.map((p) => (
          <li key={p.userId}>
            <Link href={`/developers/${p.userId}`} className={linkClass}>
              {p.name}
            </Link>{" "}
            <span className="text-ink-muted">
              adds {p.coverageGain} points:{" "}
              {p.matched
                .filter((m) => m.adds > 0)
                .map((m) => `${m.name} +${pct(m.adds)}`)
                .join(", ")}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-ink-muted">
        {optimal === null
          ? `With ${team.openSlots} open seats we pick one person at a time, each adding the most. Exact search runs for up to ${MAX_EXACT_SLOTS} seats.`
          : same
            ? "We also checked every combination of people for these seats: no team covers more."
            : `Checking every combination finds a team that covers ${optimal.coverage}%: ${optimal.picks.map((p) => p.name).join(", ")}. The picks above weigh evidence, availability and interest too, so they can cover slightly less.`}
      </p>
      {plan.gaps.length > 0 && (
        <p className="text-xs text-ink-muted">Still uncovered after the picks: {plan.gaps.map((g) => g.name).join(", ")}.</p>
      )}
    </div>
  );
}

/**
 * The viewer's team against what it needs, and explained suggestions for its
 * open seats. Rendered on the server; every number comes from recommendForTeam.
 */
export async function Recommendations({
  viewerId,
  slug,
  fullSelfCredit,
  team,
}: {
  viewerId: string;
  slug: string;
  fullSelfCredit: boolean;
  team: { id: string; name: string; role: "LEAD" | "MEMBER"; hackathonName: string };
}) {
  const r = await recommendForTeam(viewerId, team.id, { limit: 8, fullSelfCredit });

  if (r.requirements.length === 0) {
    return (
      <SectionCard title="Skill coverage">
        <Empty
          message={
            team.role === "LEAD"
              ? "Add the skills your team needs under Listing to see gaps and suggested teammates."
              : "Once your lead adds the skills the team needs, gaps and suggested teammates show up here."
          }
        />
      </SectionCard>
    );
  }

  const picked = new Set(r.plan.picks.map((p) => p.userId));
  const leadTeams = [{ id: team.id, name: team.name, hackathonName: team.hackathonName }];

  return (
    <>
      <SectionCard title="Skill coverage" action={<span className="font-mono text-xs text-ink-muted">{r.plan.coverageBefore}% covered</span>}>
        <SkillMatrix r={r} slug={slug} />
      </SectionCard>

      {r.team.openSlots > 0 && (
        <SectionCard title="Recommended teammates" action={<span className="font-mono text-xs text-ink-muted">{r.poolSize} considered</span>}>
          <div className="flex flex-col gap-5">
            <PlanSummary r={r} />
            <p className="text-xs text-ink-muted">
              {fullSelfCredit
                ? "Self-ratings count in full right now. "
                : "Skills someone has only claimed count for half until a resume, GitHub or a teammate backs them. "}
              <Link href={`/hackathons/${slug}${fullSelfCredit ? "" : "?self=full"}`} scroll={false} className={linkClass}>
                {fullSelfCredit ? "Count them for half" : "Count them in full"}
              </Link>
            </p>

            {r.ranked.length === 0 ? (
              <Empty message="Nobody available holds these skills yet." />
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {r.ranked.map((c) => (
                  <li key={c.userId} className="flex flex-col gap-2 py-4 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/developers/${c.userId}`} className="font-medium text-ink hover:text-trust hover:underline">
                        {c.name}
                      </Link>
                      <span className="font-mono text-xs text-ink-muted">match {c.score}/100</span>
                      {picked.has(c.userId) && <Pill tone="trust">Suggested pick</Pill>}
                      {c.pending && <Pill>Invite pending</Pill>}
                    </div>
                    <ul className="flex flex-wrap gap-1.5" aria-label="Matched skills">
                      {c.matched.map((m) => (
                        <li key={m.slug}>
                          <Pill tone={m.verified ? "trust" : "neutral"}>
                            {m.name} {m.score}
                            {m.verified ? " ✓" : m.selfOnly ? " claim" : ""}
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
                    {c.whyNot && (
                      <p className="text-xs text-ink-muted">
                        <span className="font-medium text-ink">Why not a suggested pick:</span> {c.whyNot}
                      </p>
                    )}
                    <details className="text-xs text-ink-muted">
                      <summary className="cursor-pointer">How this score was calculated</summary>
                      <p className="mt-1 font-mono">
                        60% × coverage gain {c.breakdown.gain} + 15% × evidence {c.breakdown.evidence} + 15% × availability{" "}
                        {c.breakdown.availability} + 10% × looking for a team {c.breakdown.intent} = {c.score}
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
      )}
    </>
  );
}
