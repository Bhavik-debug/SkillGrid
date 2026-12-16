import { kickWorker } from "@/lib/jobs/kick";
import { submitFeedback } from "@/lib/peer-feedback";
import { feedbackRequest } from "@/lib/schemas/domain";
import { created, parseBody, route } from "@/lib/server/api";

// POST /api/v1/feedback -- rate a teammate from an ended hackathon. Sending it again replaces the earlier ratings.
export const POST = route({ access: "onboarded" }, async ({ req, user }) => {
  const { hackathon, ...input } = await parseBody(req, feedbackRequest);
  await submitFeedback(user!, { slug: hackathon }, input);
  kickWorker();
  return created({ saved: input.ratings.length });
});
