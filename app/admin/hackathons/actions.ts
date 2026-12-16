"use server";

import { revalidatePath } from "next/cache";

import { requireAdminActor } from "@/lib/admin-users";
import { createHackathon, publishPendingHackathons, setHackathonVisibility, updateHackathon } from "@/lib/hackathon-admin";
import { syncAndRevalidate } from "@/lib/hackathon-feeds";
import { SOURCE_LABEL } from "@/lib/hackathon-feeds-core";
import { parseHackathonInput, type ParsedHackathon } from "@/lib/hackathon-input";
import { invalidate } from "@/lib/server/cache";
import type { SessionUser } from "@/lib/server/authz";
import { userAction } from "@/lib/server/user-action";

import type { AdminActionState } from "../AdminForm";

export type HackathonFormState = { error?: string; ok?: boolean };

const FIELDS = ["name", "slug", "startsAt", "endsAt", "teamSizeMin", "teamSizeMax", "location", "url"] as const;

function refresh() {
  for (const path of ["/admin/hackathons", "/hackathons", "/dashboard/teams", "/dashboard/teammates", "/teams"]) revalidatePath(path);
}

type Outcome = { ok: true; message: string } | { ok: false; error: string };

async function act(name: string, work: (admin: SessionUser) => Promise<Outcome>): Promise<{ ok: boolean; message: string }> {
  const result = await userAction<Outcome>(name, work);
  refresh();
  return result.ok ? { ok: true, message: result.message } : { ok: false, message: result.error };
}

async function save(name: string, form: FormData, work: (admin: SessionUser, value: ParsedHackathon) => Promise<unknown>): Promise<HackathonFormState> {
  const raw = Object.fromEntries(FIELDS.filter((k) => form.has(k)).map((k) => [k, String(form.get(k))]));
  const res = await act(name, async (admin) => {
    // Non-admins learn nothing about which fields exist.
    requireAdminActor(admin);
    const parsed = parseHackathonInput(raw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    await work(admin, parsed.value);
    return { ok: true, message: "Saved." };
  });
  return res.ok ? { ok: true } : { error: res.message };
}

export async function createHackathonAction(_prev: HackathonFormState, form: FormData): Promise<HackathonFormState> {
  return save("admin.hackathon_create", form, createHackathon);
}

export async function updateHackathonAction(_prev: HackathonFormState, form: FormData): Promise<HackathonFormState> {
  return save("admin.hackathon_update", form, (admin, value) =>
    updateHackathon(admin, String(form.get("id") ?? ""), value, { keepSlug: !String(form.get("slug") ?? "").trim() }),
  );
}

export type SyncState = { message?: string; error?: string };

export async function syncHackathonsAction(): Promise<SyncState> {
  const res = await act("admin.hackathon_sync", async (admin) => {
    requireAdminActor(admin);
    const { sources } = await syncAndRevalidate();
    await invalidate("hackathons");
    const message = sources
      .map((s) => (s.error ? `${SOURCE_LABEL[s.source]}: failed (${s.error})` : `${SOURCE_LABEL[s.source]}: ${s.created} new, ${s.updated} updated`))
      .join(" · ");
    return sources.every((s) => s.error) ? { ok: false, error: message } : { ok: true, message };
  });
  return res.ok ? { message: res.message } : { error: res.message };
}

/** Publishes, hides or restores one hackathon. */
export async function setVisibilityAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  const visibility = form.get("visibility") === "PUBLISHED" ? "PUBLISHED" : form.get("visibility") === "HIDDEN" ? "HIDDEN" : null;
  return act("admin.hackathon_visibility", async (admin) => {
    if (!visibility) return { ok: false, error: "Choose publish or hide." };
    await setHackathonVisibility(admin, String(form.get("id") ?? ""), visibility);
    return { ok: true, message: visibility === "PUBLISHED" ? "Published." : "Hidden." };
  });
}

/** Publishes every pending hackathon from one source (or all sources) at once. */
export async function publishAllPendingAction(_prev: AdminActionState, form: FormData): Promise<AdminActionState> {
  return act("admin.hackathon_publish_pending", async (admin) => {
    const count = await publishPendingHackathons(admin, String(form.get("source") ?? "") || undefined);
    return { ok: true, message: `Published ${count} ${count === 1 ? "hackathon" : "hackathons"}.` };
  });
}
