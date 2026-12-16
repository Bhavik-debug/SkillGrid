import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { PrismaAdapter } from "@auth/prisma-adapter";

import { isEmailAllowed } from "@/lib/config";
import { prisma } from "@/lib/prisma";

// Only accounts on the community's email domains may sign in (lib/config.ts).
// GitHub is intentionally NOT an auth provider here — it's connected
// later, per-user, as an evidence source, with its own hand-rolled OAuth
// flow outside Auth.js (see lib/github.ts and app/api/github).

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  ],
  session: {
    // database sessions (not JWT) so PrismaAdapter's Session table is
    // the source of truth, matching the schema in prisma/schema.prisma
    strategy: "database",
  },
  callbacks: {
    async signIn({ user }) {
      if (!isEmailAllowed(user.email)) return false;
      const account = user.email
        ? await prisma.user.findUnique({ where: { email: user.email }, select: { suspendedAt: true } })
        : null;
      return account?.suspendedAt ? "/?error=Suspended" : true;
    },
  },
  // Send auth errors (e.g. AccessDenied for a non-college account) back to
  // the landing page, which renders a friendly message for ?error=AccessDenied.
  pages: { error: "/" },
  // Vercel preview deployments get a new URL per deploy; without this,
  // Auth.js rejects the request host as untrusted.
  trustHost: true,
});
