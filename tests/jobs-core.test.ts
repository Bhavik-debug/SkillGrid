import { describe, expect, it } from "vitest";

import { BASE_DELAY_MS, MAX_DELAY_MS, PermanentJobError, formatJobError, retryDelayMs, shouldRetry } from "@/lib/jobs/core";
import { bucketKey } from "@/lib/jobs/scheduler";

describe("retryDelayMs", () => {
  it("doubles per attempt with equal jitter in [d/2, d]", () => {
    expect(retryDelayMs(1, () => 0)).toBe(BASE_DELAY_MS / 2);
    expect(retryDelayMs(1, () => 1)).toBe(BASE_DELAY_MS);
    expect(retryDelayMs(3, () => 1)).toBe(BASE_DELAY_MS * 4);
    expect(retryDelayMs(3, () => 0.5)).toBe(BASE_DELAY_MS * 3);
  });

  it("caps at the max delay however many attempts failed", () => {
    expect(retryDelayMs(50, () => 1)).toBe(MAX_DELAY_MS);
  });
});

describe("queue helpers", () => {
  it("retries until attempts reach maxAttempts", () => {
    expect(shouldRetry(1, 5)).toBe(true);
    expect(shouldRetry(5, 5)).toBe(false);
  });

  it("bounds stored error text", () => {
    expect(formatJobError(new PermanentJobError("bad"))).toBe("PermanentJobError: bad");
    expect(formatJobError("x".repeat(5000))).toHaveLength(1000);
  });

  it("buckets periodic jobs by time so reruns in one window share a key", () => {
    const hour = 3_600_000;
    expect(bucketKey("t", hour, new Date(hour * 10 + 5))).toBe(bucketKey("t", hour, new Date(hour * 10 + hour - 1)));
    expect(bucketKey("t", hour, new Date(hour * 10))).not.toBe(bucketKey("t", hour, new Date(hour * 11)));
  });
});
