// Manual check that caching and rate limiting work against a real Redis:
//   REDIS_URL=redis://localhost:6379 npx tsx scripts/smoke-redis.ts
import { cached, invalidate } from "../lib/server/cache";
import { kv } from "../lib/server/kv";
import { checkRateLimit } from "../lib/server/rate-limit";

async function main() {
  if (!process.env.REDIS_URL) throw new Error("Set REDIS_URL");
  console.log("ping", await kv().ping());
  await invalidate("smoke");
  let loads = 0;
  const a = await cached("smoke", "k", 5000, async () => ++loads);
  const b = await cached("smoke", "k", 5000, async () => ++loads);
  await invalidate("smoke");
  const c = await cached("smoke", "k", 5000, async () => ++loads);
  const subject = `s${Date.now()}`;
  const rule = { name: "smoke", limit: 2, windowMs: 5000 };
  const hits = [];
  for (let i = 0; i < 3; i++) hits.push((await checkRateLimit(rule, subject)).allowed);
  console.log(JSON.stringify({ a, b, c, loads, rateLimit: hits }));
  process.exit(0);
}
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
