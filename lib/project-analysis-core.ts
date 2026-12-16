// Pure helpers for project requirement extraction: role inference and the
// deterministic (no-LLM) fallback. No DB or network imports.

import { matchSkillsInText, type MatchableSkill } from "@/lib/resume-matcher";
import type { SkillCategoryName } from "@/lib/skill-catalog-core";

export type Role = "Frontend" | "Backend" | "Mobile" | "Data / ML" | "Database" | "DevOps / Cloud" | "Design" | "Security" | "Blockchain";

// Explicit membership for well-known skills. Anything not listed falls back
// to its catalog category (DATABASE -> Database, DESIGN -> Design, PLATFORM -> DevOps / Cloud).
const ROLE_OF: Record<string, Role> = {};
const assign = (role: Role, slugs: string[]) => slugs.forEach((s) => (ROLE_OF[s] = role));
assign("Frontend", [
  "react", "nextjs", "vue", "nuxt", "angular", "svelte", "sveltekit", "solidjs", "remix", "astro", "gatsby",
  "html", "css", "sass", "tailwind-css", "bootstrap", "redux", "zustand", "react-query", "threejs", "d3",
  "material-ui", "chakra-ui", "shadcn-ui", "framer-motion", "javascript", "typescript", "htmx", "web-development",
]);
assign("Backend", [
  "nodejs", "express", "nestjs", "fastify", "koa", "hono", "django", "flask", "fastapi", "spring", "spring-boot",
  "rails", "laravel", "aspnet", "dotnet", "go", "java", "rust", "php", "ruby", "graphql", "grpc", "rest-apis",
  "microservices", "socketio", "websockets", "prisma", "sqlalchemy", "trpc", "kafka", "rabbitmq", "celery", "bun", "deno",
]);
assign("Mobile", ["flutter", "react-native", "kotlin", "swift", "swiftui", "jetpack-compose", "android", "ios", "ionic", "dart", "mobile-development"]);
assign("Data / ML", [
  "python", "pytorch", "tensorflow", "keras", "scikit-learn", "pandas", "numpy", "hugging-face", "langchain",
  "llamaindex", "openai-api", "opencv", "nltk", "spacy", "xgboost", "jupyter", "apache-spark", "airflow",
  "data-analysis", "data-engineering", "statistics", "mlflow", "streamlit", "gradio",
]);
assign("DevOps / Cloud", ["docker", "kubernetes", "terraform", "ansible", "github-actions", "jenkins", "helm", "nginx", "aws", "google-cloud", "azure", "ci-cd", "devops", "cloud-computing", "linux"]);
assign("Security", ["cybersecurity", "penetration-testing", "cryptography", "burp-suite", "metasploit", "wireshark", "nmap", "kali-linux"]);
assign("Blockchain", ["solidity", "ethereum", "solana", "web3", "web3js", "ethersjs", "hardhat", "smart-contracts", "blockchain"]);

const CATEGORY_ROLE: Partial<Record<SkillCategoryName, Role>> = {
  DATABASE: "Database",
  DESIGN: "Design",
  PLATFORM: "DevOps / Cloud",
};

export function roleOf(skill: { slug: string; category: SkillCategoryName }): Role | null {
  return ROLE_OF[skill.slug] ?? CATEGORY_ROLE[skill.category] ?? null;
}

/** Roles the skills call for, each with the skills behind it, in first-seen order. */
export function inferRoles(skills: readonly { slug: string; name: string; category: SkillCategoryName }[]): { role: Role; skills: string[] }[] {
  const out = new Map<Role, string[]>();
  for (const s of skills) {
    const role = roleOf(s);
    if (!role) continue;
    const list = out.get(role) ?? [];
    if (!list.includes(s.name)) list.push(s.name);
    out.set(role, list);
  }
  return [...out.entries()].map(([role, names]) => ({ role, skills: names }));
}

export type AnalysedSkill = {
  slug: string | null;
  name: string;
  why: string;
  category: SkillCategoryName | null;
  /** 0..1: how sure we are the project needs it. */
  confidence: number;
  source: "llm" | "keyword";
};

/**
 * Deterministic extraction: catalog skills named in the text, using the same
 * boundary-aware matcher as resume parsing. Never invents a skill the text
 * does not mention, so it is a safe fallback when the LLM is unavailable.
 */
export function keywordSkills(
  text: string,
  catalog: readonly (MatchableSkill & { category: SkillCategoryName })[],
  max = 8,
): AnalysedSkill[] {
  const slugs = matchSkillsInText(text, catalog);
  const bySlug = new Map(catalog.map((s) => [s.slug, s]));
  return slugs.slice(0, max).map((slug) => {
    const s = bySlug.get(slug)!;
    return { slug, name: s.name, why: "Mentioned in the description.", category: s.category, confidence: 0.9, source: "keyword" as const };
  });
}
