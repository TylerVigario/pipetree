import { notFound } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { parseId } from "@/lib/validation";
import { computeProjectPace } from "@/lib/infrastructure/project-pace";
import { getProjectCompletion } from "@/lib/infrastructure/pipe-tree";
import { respond } from "@/lib/api/respond";
import { projectCompletionResponseSchema } from "@/lib/schemas/project";

export const GET = withApiContext<{ id: string }>(policies.session, async ({ params }) => {
  const projectId = parseId(params.id);
  if (!projectId) return notFound("Project");

  const [pace, completion] = await Promise.all([
    computeProjectPace(projectId),
    getProjectCompletion(projectId),
  ]);

  return respond(
    projectCompletionResponseSchema,
    {
      completionPct: completion.completionPct,
      daysRemaining: pace.daysRemaining,
    },
    {
      headers: { "Cache-Control": "private, max-age=60" },
    },
  );
});
