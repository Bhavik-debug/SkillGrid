// Accounts the demo sign-in page offers. prisma/seed-data/demo.ts creates them.

export const DEMO_DOMAIN = "demo.skillgrid.local";

export const DEMO_PERSONAS = [
  {
    email: `demo-asha-verma@${DEMO_DOMAIN}`,
    name: "Asha Verma",
    about: "Leads a team with open seats: recommendations, a join request to answer, and teammates waiting for feedback.",
  },
  { email: `demo-kabir-anand@${DEMO_DOMAIN}`, name: "Kabir Anand", about: "Has an invitation to accept and a skill request in review." },
  { email: `demo-meera-nair@${DEMO_DOMAIN}`, name: "Meera Nair", about: "Evidence from every source, with verified skills." },
  { email: `demo-newcomer@${DEMO_DOMAIN}`, name: "Nova Newcomer", about: "Starts at onboarding." },
  { email: `demo-admin@${DEMO_DOMAIN}`, name: "Demo Admin", about: "Members, skill requests, hackathons, feedback and the job queue." },
] as const;
