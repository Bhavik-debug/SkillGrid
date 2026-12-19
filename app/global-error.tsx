"use client";

// Only when the root layout itself fails, so it can't rely on any of our styles.
export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: "4rem 1.5rem", maxWidth: "36rem", margin: "0 auto" }}>
        <title>Something went wrong · SkillGrid</title>
        <h1>Something went wrong on our side</h1>
        <p>SkillGrid couldn&apos;t load. Please try again in a moment.</p>
        {error.digest && <p>Reference: {error.digest}</p>}
        <button type="button" onClick={retry}>
          Try again
        </button>
      </body>
    </html>
  );
}
