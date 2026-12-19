// Skills that using another one necessarily involves. Kept to pairs that hold
// by construction: you can't write a FastAPI service without Python. "Often
// used together" (React and Redux, Node and MongoDB) doesn't belong here.
//
// Resume extraction uses it: a resume naming only FastAPI also counts, at half
// strength, as evidence of Python (IMPLIED_RESUME_STRENGTH).

export const IMPLICATIONS: Readonly<Record<string, readonly string[]>> = {
  // Python
  django: ["python"], flask: ["python"], fastapi: ["python"], pydantic: ["python"], sqlalchemy: ["python"],
  pytorch: ["python"], keras: ["python"], pandas: ["python"], numpy: ["python"], scipy: ["python"],
  "scikit-learn": ["python"], matplotlib: ["python"], seaborn: ["python"], pytest: ["python"], scrapy: ["python"],
  "beautiful-soup": ["python"], celery: ["python"], streamlit: ["python"], gradio: ["python"], pygame: ["python"],
  nltk: ["python"], spacy: ["python"], airflow: ["python"],
  // JavaScript and TypeScript
  react: ["javascript"], vue: ["javascript"], svelte: ["javascript"], nodejs: ["javascript"], jquery: ["javascript"],
  angular: ["typescript"], nestjs: ["typescript", "nodejs", "javascript"], typeorm: ["typescript"], trpc: ["typescript"],
  nextjs: ["react", "javascript"], gatsby: ["react", "javascript"], remix: ["react", "javascript"],
  "react-native": ["react", "javascript"], redux: ["javascript"], "react-query": ["react", "javascript"],
  zustand: ["react", "javascript"], "shadcn-ui": ["react", "javascript"], "material-ui": ["react", "javascript"], "chakra-ui": ["react", "javascript"],
  nuxt: ["vue", "javascript"], sveltekit: ["svelte", "javascript"], express: ["nodejs", "javascript"],
  fastify: ["nodejs", "javascript"], koa: ["nodejs", "javascript"], mongoose: ["mongodb", "nodejs", "javascript"],
  threejs: ["javascript"], d3: ["javascript"], socketio: ["javascript"], electron: ["javascript"], jest: ["javascript"],
  // JVM
  "spring-boot": ["spring", "java"], spring: ["java"], hibernate: ["java"], junit: ["java"], "jetpack-compose": ["kotlin", "android"],
  // Others
  rails: ["ruby"], laravel: ["php"], symfony: ["php"], codeigniter: ["php"], aspnet: ["csharp", "dotnet"], blazor: ["csharp", "dotnet"],
  flutter: ["dart"], swiftui: ["swift", "ios"], hardhat: ["solidity"], unity: ["csharp"],
  postgresql: ["sql"], mysql: ["sql"], sqlite: ["sql"], mariadb: ["sql"], "sql-server": ["sql"], "tailwind-css": ["css"], sass: ["css"],
  bootstrap: ["css"], helm: ["kubernetes"],
};

/** Skills implied by `slugs` and not already among them, each with the skill that implies it. */
export function impliedSkills(slugs: readonly string[]): { slug: string; impliedBy: string }[] {
  const have = new Set(slugs);
  const out = new Map<string, string>();
  for (const slug of slugs) {
    for (const implied of IMPLICATIONS[slug] ?? []) {
      if (!have.has(implied) && !out.has(implied)) out.set(implied, slug);
    }
  }
  return [...out].map(([slug, impliedBy]) => ({ slug, impliedBy }));
}
