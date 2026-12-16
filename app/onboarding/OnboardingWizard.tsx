"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { getEvidenceSnapshotAction } from "@/app/skills/actions";
import { ClearGithubQueryParam } from "@/app/ui/ClearGithubQueryParam";
import type { SkillEditorState } from "@/app/ui/skill-picker/use-skill-editor";
import { usePolled } from "@/app/ui/use-polled";
import type { GithubStatus } from "@/lib/github";
import type { AvailabilityOption } from "@/lib/onboarding-options";
import type { ResumeView } from "@/lib/resumes";
import type { EvidenceSnapshot } from "@/lib/skill-suggestions";

import { submitOnboardingAction } from "./actions";
import { Stepper, type StepKey } from "./Stepper";
import { BranchStep } from "./steps/BranchStep";
import { ResumeStep } from "./steps/ResumeStep";
import { SkillsStep } from "./steps/SkillsStep";
import { InterestsStep } from "./steps/InterestsStep";
import { AvailabilityStep } from "./steps/AvailabilityStep";
import { ProjectsStep } from "./steps/ProjectsStep";
import { GithubStep } from "./steps/GithubStep";
import { ReviewStep } from "./steps/ReviewStep";

const STEPS_A: StepKey[] = ["resume", "skills", "interests", "availability", "projects", "github", "review"];
const STEPS_B: StepKey[] = ["skills", "interests", "availability", "projects", "github", "review"];

// Skills, resumes and the GitHub connection live in the database. Only these
// form values are a local draft, kept in sessionStorage so the trip to
// GitHub's consent screen (a full page load) doesn't lose them. Keyed per
// user so a shared lab machine can't show one person's answers to the next.
type Draft = {
  path: "A" | "B" | null;
  step: StepKey | null;
  interestTags: string[];
  availability: AvailabilityOption | null;
  projectLinks: string[];
};

const EMPTY_DRAFT: Draft = { path: null, step: null, interestTags: [], availability: null, projectLinks: [] };
const storageKey = (userId: string) => `skillgrid_onboarding_wizard_v3:${userId}`;

function loadDraft(userId: string): Draft {
  try {
    const raw = sessionStorage.getItem(storageKey(userId));
    return raw ? { ...EMPTY_DRAFT, ...(JSON.parse(raw) as Partial<Draft>) } : EMPTY_DRAFT;
  } catch {
    return EMPTY_DRAFT; // storage disabled, or a draft we can't read
  }
}

export type WizardProps = {
  userId: string;
  initialSkills: SkillEditorState;
  resumes: ResumeView[];
  github: GithubStatus | null;
  githubConfigured: boolean;
  /** Whether scanned resumes can be read. */
  ocr: boolean;
  /** Why connecting GitHub failed, when the user has just come back from it. */
  githubError: string | null;
};

const noSubscription = () => () => {};

/**
 * The draft can only be read in the browser. Reading it during the first
 * render would make that render differ from the server's HTML (a hydration
 * error that throws the page away), so the server and the hydrating render
 * both show a placeholder, and the wizard mounts right after with the draft.
 */
export function OnboardingWizard(props: WizardProps) {
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  if (!inBrowser) {
    return (
      <p role="status" className="py-16 text-center text-sm text-ink-muted">
        Loading your setup…
      </p>
    );
  }
  return <Wizard {...props} />;
}

const resumesBusy = (rs: ResumeView[]) => rs.some((r) => r.status === "PENDING" || r.status === "PROCESSING");
const githubBusy = (g: GithubStatus | null) => g?.status === "PENDING" || g?.status === "SYNCING";

function Wizard({ userId, initialSkills, resumes: initialResumes, github: initialGithub, githubConfigured, ocr, githubError }: WizardProps) {
  const [state, setState] = useState<Draft>(() => loadDraft(userId));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  // Mirrors the picker's list for Continue and the Review preview.
  const [skillState, setSkillState] = useState<SkillEditorState>(initialSkills);
  const [evidence, setEvidence] = useState<EvidenceSnapshot | null>(null);
  const resumes = usePolled("/api/v1/me/resumes", initialResumes, resumesBusy);
  const github = usePolled("/api/v1/me/github", initialGithub, githubBusy);
  const latestResume = resumes[0] ?? null;

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey(userId), JSON.stringify(state));
    } catch {
      // best-effort only (private browsing, storage disabled, etc.)
    }
  }, [state, userId]);

  const steps = state.path === "A" ? STEPS_A : STEPS_B;
  const currentKey = state.step && steps.includes(state.step) ? state.step : steps[0];

  // Suggestions and the Review preview read the user's evidence. Refetched
  // when one of those screens opens and when a resume or GitHub sync finishes.
  const evidenceVersion = `${latestResume?.id}:${latestResume?.status}:${github?.username}:${github?.lastSyncedAt}`;
  useEffect(() => {
    if (currentKey !== "skills" && currentKey !== "review") return;
    let cancelled = false;
    getEvidenceSnapshotAction()
      .then((snapshot) => {
        if (!cancelled && snapshot) setEvidence(snapshot);
      })
      .catch(() => {}); // suggestions are a bonus; the step works without them
    return () => {
      cancelled = true;
    };
  }, [currentKey, evidenceVersion]);

  function patch(next: Partial<Draft>) {
    setState((prev) => ({ ...prev, ...next }));
  }
  const goTo = (step: StepKey) => patch({ step });
  const next = () => patch({ step: steps[Math.min(steps.indexOf(currentKey) + 1, steps.length - 1)] });
  const back = () => patch({ step: steps[Math.max(steps.indexOf(currentKey) - 1, 0)] });

  async function handleSubmit() {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // On success the action redirects and this never resolves with a value.
      const result = await submitOnboardingAction({
        interestTags: state.interestTags,
        availability: state.availability,
        projectLinks: state.projectLinks,
      });
      if (result && !result.ok) {
        setSubmitError(result.error);
        setIsSubmitting(false);
      }
    } catch (err) {
      // redirect() surfaces as a thrown NEXT_REDIRECT, which Next must see.
      if (String((err as { digest?: string })?.digest).startsWith("NEXT_REDIRECT")) {
        try {
          sessionStorage.removeItem(storageKey(userId));
        } catch {
          // nothing to clean up
        }
        throw err;
      }
      setSubmitError("Your profile couldn't be sent. Check your connection and try again.");
      setIsSubmitting(false);
    }
  }

  // Each screen fades/slides in on its own key; the branch screen counts as
  // one too, so choosing a path transitions like any other step.
  const viewKey = state.path ? `${state.path}:${currentKey}` : "branch";
  const offset = reduceMotion ? 0 : 10;

  return (
    <div>
      <ClearGithubQueryParam />
      {state.path && <Stepper steps={steps} current={currentKey} />}

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={viewKey}
          initial={{ opacity: 0, y: offset }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -offset }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {!state.path ? (
            <BranchStep onChoose={(path) => patch({ path, step: null })} />
          ) : (
            <>
              {currentKey === "resume" && (
                <ResumeStep
                  resume={latestResume}
                  ocr={ocr}
                  onContinue={next}
                  onSwitchToManual={() => patch({ path: "B", step: "skills" })}
                />
              )}

              {currentKey === "skills" && (
                <SkillsStep
                  value={skillState}
                  evidence={evidence}
                  onChange={setSkillState}
                  onContinue={next}
                  onBack={state.path === "A" ? back : undefined}
                />
              )}

              {currentKey === "interests" && (
                <InterestsStep
                  value={state.interestTags}
                  onChange={(interestTags) => patch({ interestTags })}
                  onContinue={next}
                  onBack={back}
                />
              )}

              {currentKey === "availability" && (
                <AvailabilityStep
                  value={state.availability}
                  onChange={(availability) => patch({ availability })}
                  onContinue={next}
                  onBack={back}
                />
              )}

              {currentKey === "projects" && (
                <ProjectsStep
                  value={state.projectLinks}
                  onChange={(projectLinks) => patch({ projectLinks })}
                  onContinue={next}
                  onSkip={next}
                  onBack={back}
                />
              )}

              {currentKey === "github" && (
                <GithubStep
                  configured={githubConfigured}
                  status={github}
                  connectionError={githubError}
                  onContinue={next}
                  onSkip={next}
                  onBack={back}
                />
              )}

              {currentKey === "review" && (
                <ReviewStep
                  resume={latestResume}
                  skills={skillState.skills}
                  reports={skillState.reports}
                  evidence={evidence}
                  interestTags={state.interestTags}
                  availability={state.availability}
                  projectLinks={state.projectLinks}
                  github={github}
                  onEditStep={goTo}
                  onBack={back}
                  onSubmit={handleSubmit}
                  isSubmitting={isSubmitting}
                  error={submitError}
                />
              )}
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
