// Stands in for github.com and api.github.com in the browser tests. It checks
// what we send (state, PKCE, client id) but proves nothing about live GitHub.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

const CLIENT_ID = "e2e-client";
const LOGIN = "e2e-octocat";

export function startGithubStub(port: number) {
  const challenges = new Map<string, string>();
  const pushed = new Date().toISOString();
  const repos = [
    { name: "campus-map", fork: false, pushed_at: pushed, topics: ["react"] },
    { name: "timetable-api", fork: false, pushed_at: pushed, topics: [] },
    { name: "someone-elses-kernel", fork: true, pushed_at: pushed, topics: [] },
  ];
  const languages: Record<string, Record<string, number>> = {
    "campus-map": { TypeScript: 90_000, CSS: 6_000 },
    "timetable-api": { Python: 40_000 },
    "someone-elses-kernel": { C: 9_000_000 },
  };

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://localhost:${port}`);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const q = url.searchParams;

    if (url.pathname === "/login/oauth/authorize") {
      const back = q.get("redirect_uri");
      if (q.get("client_id") !== CLIENT_ID || !back || !q.get("state") || q.get("code_challenge_method") !== "S256") return json(400, { error: "bad authorize request" });
      const code = `code-${challenges.size + 1}`;
      challenges.set(code, q.get("code_challenge")!);
      const to = new URL(back);
      to.searchParams.set("code", code);
      to.searchParams.set("state", q.get("state")!);
      res.writeHead(302, { Location: to.toString() });
      return res.end();
    }
    if (url.pathname === "/login/oauth/access_token" && req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw) as { code: string; code_verifier: string };
      const proof = createHash("sha256").update(body.code_verifier ?? "").digest("base64url");
      if (challenges.get(body.code) !== proof) return json(200, { error: "bad_verification_code" });
      challenges.delete(body.code);
      return json(200, { access_token: "e2e-token" });
    }
    if (url.pathname === "/user") return req.headers.authorization === "Bearer e2e-token" ? json(200, { id: 4242, login: LOGIN }) : json(401, {});
    if (url.pathname === `/users/${LOGIN}/repos`) return json(200, repos);
    const repo = /^\/repos\/e2e-octocat\/([^/]+)\/languages$/.exec(url.pathname)?.[1];
    if (repo && languages[repo]) return json(200, languages[repo]);
    json(404, { message: "Not Found" });
  }).listen(port);
}

export const GITHUB_STUB_ENV = (port: number) => ({
  GITHUB_WEB_URL: `http://localhost:${port}`,
  GITHUB_API_URL: `http://localhost:${port}`,
  GITHUB_CLIENT_ID: CLIENT_ID,
  GITHUB_CLIENT_SECRET: "e2e-client-secret",
});
