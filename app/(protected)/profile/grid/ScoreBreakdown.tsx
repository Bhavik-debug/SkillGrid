import { Empty, Pill, SectionCard } from "@/app/ui/primitives";
import { SOURCE_WEIGHTS } from "@/lib/skill-score-core";
import { explainUserScores } from "@/lib/skill-score";

const SOURCE_LABEL = { github: "GitHub", peers: "Peers", resume: "Resume", self: "Self" } as const;
const STATUS = {
  verified: { label: "Verified", tone: "trust" },
  supported: { label: "On resume", tone: "warm" },
  claimed: { label: "Self-reported", tone: "neutral" },
} as const;

/** Server component: how each skill score is built, plus the profile score over time. */
export async function ScoreBreakdown({ userId }: { userId: string }) {
  const { evidenceScore, skills, history } = await explainUserScores(userId);
  const max = Math.max(1, ...history.map((h) => h.evidenceScore));

  return (
    <SectionCard title="How your scores are calculated" action={<span className="font-mono text-xs text-ink-muted">profile score {evidenceScore}/100</span>}>
      <div className="flex flex-col gap-5">
        <p className="text-sm text-ink-muted">
          Each skill scores out of 100: GitHub {SOURCE_WEIGHTS.github}, peer ratings {SOURCE_WEIGHTS.peers}, resume {SOURCE_WEIGHTS.resume},
          self-rating {SOURCE_WEIGHTS.self}. Your profile score is the average of your top five skills. Only GitHub and teammate
          ratings make a skill <em>verified</em>.
        </p>

        {history.length > 1 && (
          <figure>
            <figcaption className="mb-2 text-xs text-ink-muted">Profile score history (last {history.length} changes)</figcaption>
            <div className="flex h-16 items-end gap-1" role="img" aria-label={`Profile score went from ${history[0].evidenceScore} to ${history[history.length - 1].evidenceScore}`}>
              {history.map((h, i) => (
                <span
                  key={i}
                  title={`${h.evidenceScore} on ${h.createdAt.toISOString().slice(0, 10)}`}
                  className="w-3 rounded-t-[2px] bg-trust"
                  style={{ height: `${Math.max(4, (h.evidenceScore / max) * 100)}%` }}
                />
              ))}
            </div>
          </figure>
        )}

        {skills.length === 0 ? (
          <Empty message="No scored skills yet." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <caption className="sr-only">Points each evidence source contributes per skill</caption>
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="py-2 font-medium">Skill</th>
                  <th className="py-2 font-medium">Status</th>
                  {(Object.keys(SOURCE_LABEL) as (keyof typeof SOURCE_LABEL)[]).map((s) => (
                    <th key={s} className="py-2 text-right font-medium">
                      {SOURCE_LABEL[s]} /{SOURCE_WEIGHTS[s]}
                    </th>
                  ))}
                  <th className="py-2 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {skills.map((s) => (
                  <tr key={s.slug}>
                    <td className="py-2 text-ink">{s.name}</td>
                    <td className="py-2">
                      <Pill tone={STATUS[s.status].tone}>{STATUS[s.status].label}</Pill>
                    </td>
                    {s.contributions.map((c) => (
                      <td key={c.source} className="py-2 text-right font-mono tabular-nums text-ink-muted" title={c.detail}>
                        {c.points}
                      </td>
                    ))}
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-ink">{s.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
