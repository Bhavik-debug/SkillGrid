import type { ChosenSkill } from "@/app/ui/skill-picker/SkillChips";
import type { Priority } from "@/lib/priorities";
import { weightsFromJson } from "@/lib/team-formation";

/** A team's stored needs with display names and priorities, for the listing form and the team card. */
export function needsForView(
  team: { lookingFor: readonly string[]; skillWeights: unknown },
  names: ReadonlyMap<string, string>,
): ChosenSkill[] {
  const weights = weightsFromJson(team.skillWeights);
  return team.lookingFor.flatMap((slug) => {
    const name = names.get(slug);
    return name ? [{ slug, name, priority: (weights[slug] ?? 2) as Priority }] : [];
  });
}
