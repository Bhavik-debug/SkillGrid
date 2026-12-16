import { prisma } from "@/lib/prisma";
import { findSkillNames } from "@/lib/skill-catalog";
import {
  buildSkillGrid,
  githubSkillsFromPayload,
  peerSkillsFromPayload,
  resumeEvidenceFromPayload,
  type SkillGrid,
} from "@/lib/skill-grid";
import type { EvidenceSnapshot } from "@/lib/skill-suggestions";
import type { UserSkillEntry } from "@/lib/skills";
import { getUserSkills } from "@/lib/user-skills";

export type EvidenceStatus = {
  resumeUploaded: boolean;
  githubConnected: boolean;
};

// Shared by dashboard and profile pages, which both only need two booleans:
// whether a resume was read successfully, and whether a GitHub account is
// connected. Queried as two
// targeted lookups rather than fetching every EvidenceRecord's full payload,
// since a user can accumulate several resume records over time and their
// extracted-skills payloads aren't needed here.
export async function getEvidenceStatus(userId: string): Promise<EvidenceStatus> {
  const [resume, github] = await Promise.all([
    prisma.evidenceRecord.findFirst({
      where: { userId, source: "RESUME" },
      select: { id: true },
    }),
    prisma.githubConnection.findUnique({ where: { userId }, select: { userId: true } }),
  ]);

  return { resumeUploaded: resume !== null, githubConnected: github !== null };
}

// The resume a user's evidence reads from: the active one, falling back to
// the latest upload (e.g. records from before activeResumeId existed).
// Scoped to userId, so a client-supplied id can't read someone else's.
export async function findActiveResume(userId: string, activeResumeId: string | null): Promise<{ id: string; payload: unknown } | null> {
  if (activeResumeId) {
    const active = await prisma.evidenceRecord.findFirst({
      where: { id: activeResumeId, userId, source: "RESUME" },
      select: { id: true, payload: true },
    });
    if (active) return active;
  }
  return prisma.evidenceRecord.findFirst({
    where: { userId, source: "RESUME" },
    orderBy: { createdAt: "desc" },
    select: { id: true, payload: true },
  });
}

export async function findActiveResumePayload(userId: string, activeResumeId: string | null): Promise<unknown> {
  return (await findActiveResume(userId, activeResumeId))?.payload ?? null;
}

export async function findGithubPayload(userId: string): Promise<unknown> {
  const record = await prisma.evidenceRecord.findFirst({
    where: { userId, source: "GITHUB" },
    select: { payload: true },
  });
  return record?.payload ?? null;
}

export async function findPeerPayload(userId: string): Promise<unknown> {
  const record = await prisma.evidenceRecord.findFirst({
    where: { userId, source: "PEER_FEEDBACK" },
    select: { payload: true },
  });
  return record?.payload ?? null;
}

// Everything the dashboard and profile grids need, in one place.
export async function loadSkillGrid(
  userId: string,
  activeResumeId: string | null,
): Promise<{ userSkills: UserSkillEntry[]; resumePayload: unknown; githubPayload: unknown; peerPayload: unknown; grid: SkillGrid }> {
  const [userSkills, resumePayload, githubPayload, peerPayload] = await Promise.all([
    getUserSkills(userId),
    findActiveResumePayload(userId, activeResumeId),
    findGithubPayload(userId),
    findPeerPayload(userId),
  ]);
  const resumeSkills = resumeEvidenceFromPayload(resumePayload);
  const githubSkills = githubSkillsFromPayload(githubPayload);
  const peerSkills = peerSkillsFromPayload(peerPayload);
  const skillNames = await findSkillNames([
    ...new Set([...resumeSkills.flatMap((s) => [s.slug, s.impliedBy ?? s.slug]), ...githubSkills.map((s) => s.slug), ...peerSkills.map((s) => s.slug)]),
  ]);
  return {
    userSkills,
    resumePayload,
    githubPayload,
    peerPayload,
    grid: buildSkillGrid({ userSkills, resumeSkills, githubSkills, peerSkills, skillNames }),
  };
}

// The picker's view of a user's evidence (spec 4.3). Slugs the catalog
// doesn't know are dropped here so the client never sees a nameless skill.
export async function getEvidenceSnapshot(userId: string, resumeEvidenceId: string | null): Promise<EvidenceSnapshot> {
  const [resumePayload, githubPayload] = await Promise.all([
    findActiveResumePayload(userId, resumeEvidenceId),
    findGithubPayload(userId),
  ]);
  const resume = resumeEvidenceFromPayload(resumePayload);
  const github = githubSkillsFromPayload(githubPayload);
  const names = await findSkillNames([...new Set([...resume.flatMap((s) => [s.slug, s.impliedBy ?? s.slug]), ...github.map((g) => g.slug)])]);
  return {
    github: github.filter((g) => names.has(g.slug)),
    resume: resume.filter((s) => names.has(s.slug)),
    names: Object.fromEntries(names),
  };
}
