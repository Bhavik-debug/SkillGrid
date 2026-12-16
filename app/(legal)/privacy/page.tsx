import type { Metadata } from "next";
import { connection } from "next/server";

import { orgName } from "@/lib/config";

import { CONTACT_URL, LegalPage } from "../LegalPage";

export const metadata: Metadata = { title: "Privacy Policy" };

export default async function PrivacyPage() {
  // Rendered per request, so the community name is current and scripts carry the CSP nonce.
  await connection();
  return (
    <LegalPage title="Privacy Policy" updated="16 December 2026">
      <p>
        SkillGrid is a student project built at {orgName()}
        to help students find hackathon teammates based on evidence of their skills. This policy
        explains what we collect, why, and what you can do about it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Google account basics.</strong> When you sign in with Google we receive your
          name, email address and profile picture. We use these to create your account and show
          you to other students. We do not request access to your Gmail, Drive, Calendar or
          contacts.
        </li>
        <li>
          <strong>Your resume</strong>, if you upload one. It is stored privately and read to
          suggest skills for your profile.
        </li>
        <li>
          <strong>Your GitHub username and public repositories</strong>, if you choose to connect
          GitHub. We read your public repositories&apos; languages, topics and last push dates when you
          connect and about once a week after that, to find skill evidence. We do not store your
          GitHub access token. Disconnecting removes this evidence.
        </li>
        <li>
          <strong>What you enter in the app</strong>: profile details, skill ratings, interests,
          availability, project links, teams, invitations, and the skill feedback you give
          teammates after a hackathon.
        </li>
        <li>
          <strong>Session cookies</strong> that keep you signed in. We do not use advertising or
          analytics trackers.
        </li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to run SkillGrid: building your skill grid, showing your profile to other signed-in
        students looking for teammates, managing teams and invites, and calculating evidence
        scores. We do not sell your data or use it for advertising.
      </p>

      <h2>Who can see it</h2>
      <p>
        Other signed-in students can see your name, picture, skills, evidence levels and team
        activity. Your resume file is never shown to others, and your email is not shown in
        teammate listings or on your public profile. Ratings from teammates are averaged and
        never show who gave them. Comments you write are shown to the teammate they are about
        without your name, though they may recognise you from what you say.
        Administrators can see account names and emails, review requested skills, and see who
        wrote a comment so they can deal with abuse.
      </p>

      <h2>Services that process data for us</h2>
      <ul>
        <li><strong>Google</strong> for sign-in.</li>
        <li>Our <strong>hosting provider</strong> for running the app and storing resume files privately.</li>
        <li><strong>Resend</strong>, only if email notifications are switched on, to send them.</li>
        <li>Our <strong>PostgreSQL database provider</strong> for account and profile data.</li>
        <li><strong>GitHub</strong>, only if you connect it.</li>
        <li>
          <strong>OCR.space</strong>, only when an uploaded resume has no readable text layer
          (for example a scanned PDF) and needs text recognition.
        </li>
        <li>
          <strong>OpenRouter</strong>, only for the text you type into &ldquo;Describe your
          idea&rdquo;, which is sent to an AI model to suggest relevant skills.
        </li>
      </ul>

      <h2>Google user data</h2>
      <p>
        SkillGrid&apos;s use of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements.
      </p>

      <h2>Keeping and deleting your data</h2>
      <p>
        We keep your data while your account exists. You can download it or delete your account at
        any time from <strong>Profile, Edit profile</strong>. Deleting removes your profile, resumes,
        skills, evidence, notifications and team memberships straight away. Ratings you gave your
        teammates still count towards their scores, and comments stay with the person they were
        written for, but neither is linked to you any more.
      </p>

      <h2>Changes</h2>
      <p>
        If we change this policy we will update the date above. Significant changes will be shown
        in the app.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about privacy: <a href={CONTACT_URL}>open an issue on the SkillGrid project</a>.
      </p>
    </LegalPage>
  );
}
