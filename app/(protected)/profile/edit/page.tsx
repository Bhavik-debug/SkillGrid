import type { Metadata } from "next";
import Link from "next/link";

import { SectionCard } from "@/app/ui/primitives";
import { getOwnProfile } from "@/lib/profiles";
import { pageUser } from "@/lib/server/page";
import { timeZoneOptions } from "@/lib/time-zones";

import { PageHeader } from "../../dashboard/PageHeader";
import { DeleteAccount } from "./DeleteAccount";
import { ProfileEditor } from "./ProfileEditor";

export const metadata: Metadata = { title: "Edit profile" };

export default async function EditProfilePage() {
  // The (protected) layout already guarantees a signed-in, onboarded user.
  const { id: userId } = await pageUser();
  const profile = await getOwnProfile(userId);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <PageHeader eyebrow="Profile" title="Edit profile" description="What teammates see about you, next to your skills." />
      <SectionCard title="About you">
        <ProfileEditor profile={profile} timeZones={timeZoneOptions()} />
      </SectionCard>
      <SectionCard title="Your data">
        <div className="flex flex-col gap-6">
          <p className="text-sm text-ink-muted">
            <a href="/api/v1/me/export" className="font-medium text-trust-strong underline underline-offset-4 hover:text-trust">
              Download all your data
            </a>{" "}
            as a JSON file: profile, skills, evidence, teams, feedback and notifications.
          </p>
          <DeleteAccount />
        </div>
      </SectionCard>
      <Link href="/profile" className="w-fit text-sm font-medium text-ink-muted hover:text-trust">
        ← Back to profile
      </Link>
    </main>
  );
}
