import type { ReactNode } from "react";

/**
 * A plain-words state: what happened, in one line, then the one thing to do
 * about it. Used for nothing-found, a failure on our side and offline.
 */
export function SearchMessage({ title, children, testId, role }: { title: string; children?: ReactNode; testId: string; role: "status" | "alert" }) {
  return (
    <div role={role} data-testid={testId} className="animate-g-settle py-2">
      <h2 className="wrap-anywhere text-g-heading text-g-ink">{title}</h2>
      {children ? <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}
