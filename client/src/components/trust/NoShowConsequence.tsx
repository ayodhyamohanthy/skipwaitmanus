// NO-SHOW-ban (D-1141): the consequence, said before either side commits, in the same words the
// server enforces. The copy lives in shared/noShowPolicy.ts so the sentence a person reads and the
// rule that suspends them cannot drift apart. It is a warning first, which is the point: nobody is
// surprised by a suspension they were never told about.
//
// Whether it renders at all is the server's answer, carried on the session query the app already
// makes (server/routers.ts `me`), from the same read of NO_SHOW_BAN_ENABLED that decides whether the
// no-show endpoints exist. There is no build-time mirror and no extra request, so a person can never
// be banned for something they were never warned about.
import { NO_SHOW_CONSEQUENCE_REFERRER, NO_SHOW_CONSEQUENCE_SEEKER } from "@shared/noShowPolicy";
import { trpc } from "@/lib/trpc";

export function NoShowConsequence({ role, className }: { role: "seeker" | "referrer"; className?: string }) {
  const me = trpc.auth.me.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  if (me.data?.noShowBan !== true) return null;
  const line = role === "seeker" ? NO_SHOW_CONSEQUENCE_SEEKER : NO_SHOW_CONSEQUENCE_REFERRER;
  return (
    <p data-testid={`no-show-consequence-${role}`} className={className ?? "mt-0.5"}>
      {line}
    </p>
  );
}
