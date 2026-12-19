// The demo campus: 40 synthetic developers with mixed evidence. Wherever a
// real service exists it is used (resumes go through the real parser, teams
// and feedback through the real rules), so the demo can't show a state the
// product couldn't reach. GitHub is the exception: there is no account to
// read, so its evidence is written directly and flagged `demo: true`.

import type { Prisma } from "@prisma/client";

import { DEMO_DOMAIN } from "../../lib/demo";
import { GITHUB_EXTRACTOR_VERSION, githubSkillsFromRepos, type RepoLanguageBytes } from "../../lib/github-skills";
import { drain } from "../../lib/jobs/worker";
import { submitFeedback } from "../../lib/peer-feedback";
import { prisma } from "../../lib/prisma";
import { removeStoredFiles, uploadResume } from "../../lib/resumes";
import { reportSkill } from "../../lib/skill-requests";
import { recomputeUserScores } from "../../lib/skill-score";
import { acceptInvite, createTeam, inviteToTeam, requestToJoin, setLookingForTeam } from "../../lib/teams";
import { makePdf } from "./pdf";

const DAY = 86_400_000;
type Level = "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
type Evidence = "self" | "resume" | "github" | "resume+github";

const TRACKS = {
  frontend: {
    interests: ["Frontend", "Web Dev"],
    skills: ["react", "typescript", "nextjs", "tailwind-css"],
    languages: { TypeScript: 62_000, CSS: 9_000 },
    topics: ["react", "nextjs"],
    project: "Timetable planner: a Next.js and React app in TypeScript, styled with Tailwind CSS",
  },
  backend: {
    interests: ["Backend", "Web Dev"],
    skills: ["nodejs", "postgresql", "docker", "express"],
    languages: { JavaScript: 48_000, Dockerfile: 1_200 },
    topics: ["nodejs", "postgresql"],
    project: "Mess feedback service: an Express API on Node.js with PostgreSQL, shipped with Docker",
  },
  ml: {
    interests: ["Machine Learning", "Data Science"],
    skills: ["python", "pytorch", "pandas", "scikit-learn"],
    languages: { Python: 71_000 },
    topics: ["pytorch", "pandas"],
    project: "Attendance forecaster: Python, pandas and scikit-learn, later rebuilt in PyTorch",
  },
  design: {
    interests: ["Design (UI/UX)", "Frontend"],
    skills: ["figma", "css", "html"],
    languages: { HTML: 15_000, CSS: 12_000 },
    topics: ["figma"],
    project: "Society website redesign: Figma prototypes, then HTML and CSS",
  },
  cloud: {
    interests: ["DevOps", "Cloud"],
    skills: ["docker", "kubernetes", "aws", "go"],
    languages: { Go: 39_000, Dockerfile: 2_500 },
    topics: ["kubernetes", "docker"],
    project: "Lab cluster: Docker and Kubernetes on AWS, with a small scheduler in Go",
  },
  mobile: {
    interests: ["Mobile"],
    skills: ["flutter", "dart", "firebase", "kotlin"],
    languages: { Dart: 44_000, Kotlin: 6_000 },
    topics: ["flutter", "firebase"],
    project: "Campus cab share: a Flutter app in Dart with Firebase",
  },
} as const;
const TRACK_LIST = Object.values(TRACKS);
const EVIDENCE: Evidence[] = ["github", "self", "resume+github", "resume", "self", "github", "resume"];
const LEVELS: Level[] = ["ADVANCED", "INTERMEDIATE", "BEGINNER", "INTERMEDIATE"];
const AVAILABILITY = ["WEEKENDS", "BOTH", "WEEKDAYS", "FLEXIBLE"] as const;
const ZONES = ["Asia/Kolkata", "Asia/Kolkata", "Europe/Berlin", "Asia/Singapore"];
const HOURS = [["EVENING"], ["EVENING", "NIGHT"], ["MORNING"], ["AFTERNOON", "EVENING"]] as const;

const NAMES = [
  "Asha Verma", "Kabir Anand", "Meera Nair", "Rohan Gill", "Diya Kapoor", "Arjun Rao", "Sara Thomas", "Vihaan Sethi",
  "Ananya Das", "Dev Malhotra", "Tara Singh", "Nikhil Joshi", "Riya Menon", "Kunal Bedi", "Zoya Khan", "Ishaan Puri",
  "Neha Bhatia", "Yash Grover", "Pooja Iyer", "Aditya Sood", "Simran Kaur", "Harsh Vohra", "Leela Pillai", "Manav Arora",
  "Esha Gupta", "Om Prakash", "Naina Roy", "Farhan Ali", "Kavya Reddy", "Jatin Sharma", "Mira Bose", "Samar Dhillon",
  "Anika Jain", "Veer Chawla", "Sana Mirza", "Parth Desai", "Trisha Sen", "Reyansh Goel", "Ira Mathur", "Dhruv Saini",
];

async function createDeveloper(i: number): Promise<string> {
  const name = NAMES[i];
  const track = TRACK_LIST[i % TRACK_LIST.length];
  const evidence = EVIDENCE[i % EVIDENCE.length];
  const skills: string[] = track.skills.slice(0, 2 + (i % 3));
  const login = `demo-${name.toLowerCase().replace(/\s+/g, "-")}`;
  const catalog = await prisma.skill.findMany({ where: { slug: { in: skills } }, select: { id: true, slug: true } });
  const { id } = await prisma.user.create({
    data: {
      name,
      email: `${login}@${DEMO_DOMAIN}`,
      isDemo: true,
      lastActiveAt: new Date(Date.now() - ((i * 7) % 30) * DAY),
      profile: {
        create: {
          onboardingCompletedAt: new Date(Date.now() - (60 - i) * DAY),
          bio: `Synthetic demo profile. ${track.project}.`,
          interestTags: [...track.interests],
          availability: AVAILABILITY[i % AVAILABILITY.length],
          timeZone: ZONES[i % ZONES.length],
          preferredHours: [...HOURS[i % HOURS.length]],
          projectLinks: i % 3 === 0 ? [`https://example.com/demo/${login}`] : [],
          guideEndedAt: new Date(),
        },
      },
      skills: { create: catalog.map((s, k) => ({ skillId: s.id, level: LEVELS[(i + k) % LEVELS.length] })) },
    },
    select: { id: true },
  });

  if (evidence.includes("github")) await addDemoGithub(id, login, i, track);
  if (evidence.includes("resume")) {
    const pdf = makePdf([
      [
        name,
        `${login}@${DEMO_DOMAIN}`,
        "Synthetic demo resume",
        "Education",
        "B.E. Computer Engineering, graduating 2028",
        "Projects",
        track.project,
        "Interests: hackathons, open source, campus clubs",
      ],
    ]);
    await uploadResume(id, new File([new Uint8Array(pdf)], "demo-resume.pdf", { type: "application/pdf" }));
  }
  await recomputeUserScores(id);
  return id;
}

async function addDemoGithub(userId: string, login: string, i: number, track: (typeof TRACK_LIST)[number]) {
  const repos = Array.from({ length: 1 + (i % 4) }, (_, k) => ({
    name: `demo-project-${k + 1}`,
    pushedAt: new Date(Date.now() - (10 + k * 120 + i * 9) * DAY).toISOString(),
    topics: k === 0 ? [...track.topics] : [],
    languages: Object.fromEntries(Object.entries(track.languages).map(([l, bytes]) => [l, Math.round(bytes / (k + 1))])) as RepoLanguageBytes,
  }));
  const catalog = await prisma.skill.findMany({ select: { slug: true, name: true } });
  const find = (text: string) => {
    const t = text.toLowerCase();
    return catalog.find((s) => s.slug === t || s.name.toLowerCase() === t)?.slug ?? (t === "dockerfile" ? "docker" : null);
  };
  const payload = {
    version: 3,
    demo: true,
    username: login,
    verified: true,
    extractorVersion: GITHUB_EXTRACTOR_VERSION,
    syncedAt: new Date().toISOString(),
    reposScanned: repos.length,
    skills: githubSkillsFromRepos(repos, { language: find, topic: find }),
  };
  await prisma.evidenceRecord.create({ data: { userId, source: "GITHUB", payload: payload as unknown as Prisma.InputJsonValue } });
  await prisma.githubConnection.create({ data: { userId, username: login, status: "OK", lastSyncedAt: new Date(), repoCount: repos.length } });
  await prisma.profile.update({ where: { userId }, data: { githubUsername: login } });
}

async function createHackathon(h: { slug: string; name: string; startDays: number; length: number; max?: number; location: string; by: string }) {
  const startsAt = new Date(Math.floor((Date.now() + h.startDays * DAY) / 3_600_000) * 3_600_000);
  return prisma.hackathon.create({
    data: {
      slug: `demo-${h.slug}`,
      // In the name, so every list, invite and notification that mentions it says so.
      name: `${h.name} (demo)`,
      isDemo: true,
      startsAt,
      endsAt: new Date(startsAt.getTime() + h.length * DAY),
      teamSizeMin: 2,
      teamSizeMax: h.max ?? 4,
      createdById: h.by,
      location: h.location,
      visibility: "PUBLISHED",
    },
  });
}

function must<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`Demo seed, ${what}: ${JSON.stringify(result)}`);
  return result as Extract<T, { ok: true }>;
}

async function drainAll() {
  while ((await drain({ max: 200 })).claimed > 0);
}

/** Deletes every demo row, and the resume files behind them. Returns how many accounts went. */
export async function removeDemo(): Promise<number> {
  const demoTeam = { hackathon: { isDemo: true } };
  const [users, files, teams, invites] = await Promise.all([
    prisma.user.findMany({ where: { isDemo: true }, select: { id: true } }),
    prisma.resume.findMany({ where: { user: { isDemo: true } }, select: { id: true, storageKey: true } }),
    prisma.team.findMany({ where: demoTeam, select: { id: true } }),
    prisma.teamInvite.findMany({ where: { team: demoTeam }, select: { id: true } }),
  ]);
  const ids = users.map((u) => u.id);
  // Jobs and audit entries name rows by id without a foreign key, so nothing cascades to them.
  const resumeIds = files.map((f) => f.id);
  await prisma.$executeRaw`DELETE FROM jobs WHERE payload->>'userId' = ANY(${ids}) OR payload->>'resumeId' = ANY(${resumeIds})`;
  const entities = [...ids, ...resumeIds, ...teams.map((t) => t.id), ...invites.map((i) => i.id)];
  await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: entities } }] } });
  await prisma.hackathon.deleteMany({ where: { isDemo: true } });
  await prisma.user.deleteMany({ where: { isDemo: true } });
  await removeStoredFiles(files.map((f) => f.storageKey));
  return ids.length;
}

export async function seedDemo(): Promise<string> {
  await removeDemo();

  const admin = await prisma.user.create({
    data: {
      name: "Demo Admin",
      email: `demo-admin@${DEMO_DOMAIN}`,
      isDemo: true,
      role: "ADMIN",
      profile: { create: { onboardingCompletedAt: new Date(), availability: "BOTH", interestTags: ["Product/Business"], guideEndedAt: new Date() } },
    },
  });
  await prisma.user.create({ data: { name: "Nova Newcomer", email: `demo-newcomer@${DEMO_DOMAIN}`, isDemo: true } });

  const devs: string[] = [];
  for (let i = 0; i < NAMES.length; i++) devs.push(await createDeveloper(i));
  await drainAll();
  const [asha, kabir, meera, rohan, diya] = devs;

  const by = admin.id;
  const past = await createHackathon({ slug: "autumn-build", name: "Autumn Build", startDays: -12, length: 2, location: "Patiala", by });
  const older = await createHackathon({ slug: "data-sprint", name: "Data Sprint", startDays: -70, length: 1, location: "Online", by });
  const running = await createHackathon({ slug: "campus-weekend", name: "Campus Build Weekend", startDays: -1, length: 3, location: "Patiala", by });
  const soon = await createHackathon({ slug: "winter-hack", name: "Winter Hack", startDays: 9, length: 2, location: "Online", by });
  const later = await createHackathon({ slug: "climate-jam", name: "Climate Jam", startDays: 33, length: 3, max: 5, location: "Bengaluru", by });

  // Finished hackathons can't be joined through the app, so their teams are written directly.
  const finishedTeam = async (h: typeof past, name: string, members: string[]) => {
    const { id: teamId } = await prisma.team.create({ data: { hackathonId: h.id, name, createdById: members[0] } });
    await prisma.teamMember.createMany({
      data: members.map((userId, k) => ({
        teamId,
        userId,
        hackathonId: h.id,
        role: k === 0 ? ("LEAD" as const) : ("MEMBER" as const),
        joinedAt: new Date(h.startsAt.getTime() - (10 - k) * DAY),
      })),
    });
  };
  const rateTeam = async (members: string[]) => {
    for (const from of members) {
      if (from === asha) continue; // still to do, so the demo can show it
      for (const to of members) {
        if (from === to) continue;
        const skills = await prisma.userSkill.findMany({
          where: { userId: to },
          take: 2,
          orderBy: { createdAt: "asc" },
          select: { skill: { select: { slug: true } } },
        });
        const n = devs.indexOf(from) + devs.indexOf(to);
        await submitFeedback(
          { id: from, role: "USER", onboarded: true },
          { id: past.id },
          {
            toUserId: to,
            ratings: skills.map((s, k) => ({ slug: s.skill.slug, rating: 3 + ((n + k) % 3) })),
            comment: n % 2 ? "Demo comment: took the hardest part and explained it to the rest of us." : undefined,
          },
        );
      }
    }
  };
  const groups: [string, string[]][] = [
    ["Night Owls", [asha, kabir, meera, rohan]],
    ["Null Pointers", [diya, devs[5], devs[6], devs[7]]],
    ["Off By One", [devs[8], devs[9], devs[10]]],
  ];
  for (const [name, members] of groups) {
    await finishedTeam(past, name, members);
    await rateTeam(members);
  }
  await finishedTeam(older, "Query Quest", [devs[11], devs[12], devs[13]]);

  // Open hackathons, through the same rules the app uses.
  const newTeam = async (lead: string, h: { id: string }, name: string, description: string, needs: [string, number][]) => {
    const made = await createTeam(lead, h.id, { name, description, listed: true, lookingFor: needs.map(([slug, priority]) => ({ slug, priority })) });
    return must(made, `creating ${name}`).teamId;
  };
  const join = async (lead: string, teamId: string, userId: string) => {
    must(await inviteToTeam(lead, teamId, userId), "invite");
    const invite = await prisma.teamInvite.findFirstOrThrow({ where: { teamId, userId, status: "PENDING" } });
    must(await acceptInvite(userId, invite.id), "accept");
  };

  const compass = await newTeam(asha, soon, "Campus Compass", "A map that knows which rooms are free right now.", [["postgresql", 3], ["python", 3], ["figma", 2], ["docker", 1]]);
  must(await inviteToTeam(asha, compass, kabir), "pending invite");
  must(await requestToJoin(diya, compass), "pending request");
  const loop = await newTeam(rohan, soon, "Green Loop", "Track and cut hostel energy use.", [["python", 3], ["react", 2], ["aws", 1]]);
  must(await inviteToTeam(rohan, loop, meera), "pending invite");

  const full = await newTeam(devs[14], running, "Stack Overflowing", "Already full, building a lost-and-found bot.", [["react", 2]]);
  for (const id of [devs[15], devs[16], devs[17]]) await join(devs[14], full, id);
  const partners = await newTeam(devs[18], running, "Lab Partners", "Shared equipment booking for the labs.", [["nodejs", 3], ["react", 2]]);
  await join(devs[18], partners, devs[19]);
  const carbon = await newTeam(devs[20], later, "Carbon Copy", "Estimates the footprint of campus events.", [["pandas", 3], ["figma", 2], ["typescript", 2]]);
  await join(devs[20], carbon, devs[21]);
  must(await requestToJoin(devs[22], carbon), "pending request");

  for (const [i, id] of devs.entries()) {
    // Refused, harmlessly, for anyone already in a team there.
    if (i % 2 === 0) await setLookingForTeam(id, [soon, later, running][i % 3].id, true);
  }

  await reportSkill(kabir, { rawName: "Quillboard", level: "INTERMEDIATE", note: "Invented for the demo" });
  await reportSkill(devs[9], { rawName: "Quillboard", level: "BEGINNER" });
  await reportSkill(devs[23], { rawName: "Termloom", level: "ADVANCED", note: "Also invented" });

  await drainAll();
  const [users, teams, verified] = await Promise.all([
    prisma.user.count({ where: { isDemo: true } }),
    prisma.team.count({ where: { hackathon: { isDemo: true } } }),
    prisma.skillScore.count({ where: { verified: true, user: { isDemo: true } } }),
  ]);
  return `${users} accounts, 5 hackathons, ${teams} teams, ${verified} verified skills.`;
}
