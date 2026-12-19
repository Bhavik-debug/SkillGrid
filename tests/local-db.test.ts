import { describe, expect, it } from "vitest";

import { assertLocalDatabase } from "@/scripts/local-db";

describe("assertLocalDatabase", () => {
  it("returns the name of a local database", () => {
    expect(assertLocalDatabase("postgresql://u:p@localhost:5432/skillgrid_demo?schema=public", "development")).toBe("skillgrid_demo");
    expect(assertLocalDatabase("postgresql://u:p@127.0.0.1/x", undefined)).toBe("x");
    expect(assertLocalDatabase("postgresql://u:p@[::1]:5432/x", undefined)).toBe("x");
  });

  it("refuses hosted databases, lookalike hosts, production and missing URLs", () => {
    expect(() => assertLocalDatabase("postgresql://u:p@ep-x.neon.tech/skillgrid", "development")).toThrow(/ep-x\.neon\.tech/);
    expect(() => assertLocalDatabase("postgresql://u:p@localhost.example.com/skillgrid", "development")).toThrow(/Refusing/);
    expect(() => assertLocalDatabase("postgresql://localhost@db.example.com/skillgrid", "development")).toThrow(/db\.example\.com/);
    expect(() => assertLocalDatabase("postgresql://u:p@localhost/skillgrid", "production")).toThrow(/production/);
    expect(() => assertLocalDatabase("", "development")).toThrow(/DATABASE_URL/);
  });

  it("does not put the password in the error", () => {
    let message = "";
    try {
      assertLocalDatabase("postgresql://u:hunter2@db.example.com/x", "development");
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("db.example.com");
    expect(message).not.toContain("hunter2");
  });
});
