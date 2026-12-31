// CIRCLE-ui (D-476, D-477): /circles and /circles/join/:code. Trusted Referral Circles: create a circle, share one
// revocable invite link by WhatsApp, Slack or LinkedIn copy, join by link, and see only aggregate company coverage.
// Never shows who works where or who is job-hunting, never includes the viewer's own employer (D-414), and hides
// exact counts below 3 people (contracts in shared/referralCircles.ts). The person copies and sends every invite
// themselves; SkipWait never messages anyone (D-087). Mounted only while REFERRAL_CIRCLES_ENABLED.
// REST routes served by CIRCLE-backend: GET/POST /api/circles, POST /api/circles/join,
// POST /api/circles/:circleId/invite/revoke.
import { lazy, Suspense, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import type { ZodType } from "zod";
import { useAuth } from "@/_core/auth";
import {
  GoalButton, GoalEmptyState, GoalErrorState, GoalField, GoalFieldError, GoalFilterChip, GoalNextStep, GoalNum,
  GoalTextInput, useOnlineStatus,
} from "@/components/goal";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { referDoorHref } from "@/lib/referrerSignIn";
import { useGoalTitle } from "@/pages/goal/pageTitle";
import {
  REFERRAL_CIRCLE_KIND_LABELS, REFERRAL_CIRCLE_KINDS, extractReferralCircleInviteCode,
  referralCircleCreateInputSchema, referralCircleCreateResponseSchema, referralCircleInviteCodeSchema,
  referralCircleJoinInputSchema, referralCircleJoinResponseSchema, referralCircleNameSchema,
  referralCircleRevokeInviteInputSchema, referralCircleRevokeInviteResponseSchema,
  referralCircleSummariesResponseSchema,
  type ReferralCircleAggregateCount, type ReferralCircleCompanyAggregate, type ReferralCircleKind,
  type ReferralCircleMembership, type ReferralCircleSummary,
} from "@shared/referralCircles";

export const GOAL_PAGE = { goalLine: "Get referred by people you already know in your circle." } as const;
export const CIRCLES_PAGE_TITLE = "Circles";
export const CIRCLE_PRIVACY_LINE = "Aggregate only · Members never see who works where or who is job-hunting. Your own employer is never shown to you.";

const CIRCLES_PATH = "/api/circles";
const JOIN_PATH = "/api/circles/join";
const revokePath = (circleId: number) => `/api/circles/${circleId}/invite/revoke`;
const LOAD_ERROR = "We could not load your circles";
const CREATE_ERROR = "We could not create your circle";
const JOIN_ERROR = "We could not join that circle";
const LINK_ERROR = "We could not create an invite link";
const NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again.";
const NAME_ERROR = "Use a plain circle name of 80 characters or fewer.";
const CODE_ERROR = "Enter a circle invite link from skipwait.me or its 43-character code.";
const COPY_FALLBACK = "Copy is unavailable in this browser. Select the link or message text and copy it.";
const INLINE_LINK = "inline-flex min-h-11 items-center font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";
// PERF-phone-budget-2500-next: the passkey sign-in UI only renders on the signed-out gates; loading it on demand
// keeps its chunk out of the signed-in circles' first-paint graph.
const ReferrerPasskeySignInLink = lazy(() => import("../sign-in/ReferrerPasskeySignIn").then(module => ({ default: module.ReferrerPasskeySignInLink })));

type TokenSource = () => Promise<string | null | undefined>;

async function send(url: string, getToken: TokenSource, init: { method?: "POST"; body?: unknown } = {}): Promise<Response> {
  const token = await getToken();
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(url, {
      ...(init.method ? { method: init.method } : {}),
      credentials: "include",
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch { throw new Error(NETWORK_ERROR); }
}

async function readParsed<T>(response: Response, schema: ZodType<T>, fallback: string): Promise<T> {
  const payload = await readApiJson<Record<string, unknown>>(response, fallback);
  if (!response.ok) throw new Error(typeof payload.error === "string" && payload.error ? payload.error : fallback);
  const parsed = schema.safeParse(payload);
  if (!parsed.success) throw new Error(fallback);
  return parsed.data;
}

async function fetchCircles(getToken: TokenSource): Promise<ReferralCircleSummary[]> {
  const response = await send(CIRCLES_PATH, getToken);
  return (await readParsed(response, referralCircleSummariesResponseSchema, LOAD_ERROR)).circles;
}

async function createCircle(input: ReturnType<typeof referralCircleCreateInputSchema.parse>, getToken: TokenSource) {
  const response = await send(CIRCLES_PATH, getToken, { method: "POST", body: input });
  return readParsed(response, referralCircleCreateResponseSchema, CREATE_ERROR);
}

async function joinCircle(input: ReturnType<typeof referralCircleJoinInputSchema.parse>, getToken: TokenSource) {
  const response = await send(JOIN_PATH, getToken, { method: "POST", body: input });
  return readParsed(response, referralCircleJoinResponseSchema, JOIN_ERROR);
}

async function createInviteLink(input: ReturnType<typeof referralCircleRevokeInviteInputSchema.parse>, getToken: TokenSource) {
  const response = await send(revokePath(input.circleId), getToken, { method: "POST", body: input });
  return readParsed(response, referralCircleRevokeInviteResponseSchema, LINK_ERROR);
}

function httpOrigin(): string {
  return typeof window === "undefined" ? "https://skipwait.me" : window.location.origin;
}

function absoluteInviteLink(invitePath: string): string {
  return `${httpOrigin().replace(/\/$/, "")}${invitePath}`;
}

function inviteMessage(circleName: string, link: string): string {
  return `Join my SkipWait circle "${circleName}". Members see aggregate company coverage for our group and can ask each other for referrals privately. SkipWait never messages anyone: ${link}`;
}

function countNode(count: ReferralCircleAggregateCount) {
  if (count.state === "none") return "none yet";
  if (count.state === "few") return "1–2";
  return <GoalNum>{count.people}</GoalNum>;
}

function askingNode(count: ReferralCircleAggregateCount) {
  if (count.state === "none") return "none yet";
  if (count.state === "few") return "1–2 people";
  return <><GoalNum>{count.people}</GoalNum> people</>;
}

function SharePanel({ circleName, invitePath, fresh }: { circleName: string; invitePath: string; fresh: boolean }) {
  // The server returns a path; what people paste into WhatsApp, Slack or LinkedIn must be a full address.
  const inviteLink = absoluteInviteLink(invitePath);
  const message = inviteMessage(circleName, inviteLink);
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(message)}`;
  const copy = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch { toast(COPY_FALLBACK); }
  };
  return (
    <div className="mt-3 min-w-0 border-t border-g-hairline pt-3">
      {fresh ? <p className="text-g-meta text-g-ink-2">This is a new link. Any link you shared before it stops working.</p> : null}
      <p data-testid="circle-invite-link" className="mt-1 break-all text-g-meta text-g-ink">{inviteLink}</p>
      <p className="mt-2 break-words text-g-meta text-g-ink-2">{message}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <GoalButton size="sm" variant="outline" asChild>
          <a href={whatsapp} target="_blank" rel="noopener noreferrer">Share on WhatsApp</a>
        </GoalButton>
        <GoalButton size="sm" variant="outline" onClick={() => { void copy(message, "Message copied for Slack. Paste it and send it yourself."); }}>Copy for Slack</GoalButton>
        <GoalButton size="sm" variant="outline" onClick={() => { void copy(message, "Message copied for LinkedIn. Paste it and send it yourself."); }}>Copy for LinkedIn</GoalButton>
        <GoalButton size="sm" variant="ghost" onClick={() => { void copy(inviteLink, "Invite link copied."); }}>Copy link</GoalButton>
      </div>
      <p className="mt-2 text-g-meta text-g-ink-3">Only people with this link can join. It works until you get a new one.</p>
    </div>
  );
}

function CompanyCoverage({ circleName, companies }: { circleName: string; companies: readonly ReferralCircleCompanyAggregate[] }) {
  if (companies.length === 0) {
    return <p className="mt-2 text-g-meta text-g-ink-2">No company coverage yet. It shows once 3 or more other people are in the circle and a member has verified a work email or asked for a referral.</p>;
  }
  return (
    <ul aria-label={`Company coverage in ${circleName}`} className="mt-2">
      {companies.map(company => (
        <li key={company.companySlug} className="min-w-0 border-b border-g-hairline py-3 last:border-b-0">
          <h4 className="break-words text-g-label text-g-ink">
            <Link href={`/explore/${company.companySlug}`} className="inline-flex min-h-6 items-center underline-offset-[3px] hover:underline">{company.companyName}</Link>
          </h4>
          <p className="mt-1 text-g-meta text-g-ink-2">Verified insiders in this circle: {countNode(company.verifiedInsiders)}</p>
          <p className="mt-0.5 text-g-meta text-g-ink-2">Other members asking here: {askingNode(company.requestingPeople)}</p>
        </li>
      ))}
    </ul>
  );
}

function CircleCard({ summary, link, fresh, open, rotating, error, onShare }: {
  summary: ReferralCircleSummary;
  link: string | undefined;
  fresh: boolean;
  open: boolean;
  rotating: boolean;
  error: string;
  onShare(): void;
}) {
  const { circle, companies } = summary;
  const owner = circle.role === "owner";
  return (
    <li className="min-w-0 border-b border-g-hairline py-4 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="min-w-0 break-words text-g-heading text-g-ink">{circle.name}</h3>
        <p className="text-g-meta text-g-ink-3">{REFERRAL_CIRCLE_KIND_LABELS[circle.kind]} · {owner ? "You created it" : "Member"}</p>
      </div>
      {owner ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <GoalButton size="sm" variant="outline" busy={rotating} busyLabel="Creating link…" onClick={onShare}>{open ? "Hide group link" : "Share group link"}</GoalButton>
        </div>
      ) : null}
      {owner && open && link ? <SharePanel circleName={circle.name} invitePath={link} fresh={fresh} /> : null}
      {owner && error ? <p role="alert" className="mt-2 text-g-meta text-g-crimson">{error}</p> : null}
      <CompanyCoverage circleName={circle.name} companies={companies} />
    </li>
  );
}

function CirclesHub() {
  const { isLoaded, isSignedIn, userId, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const queryKey = ["circles", userId ?? "session"] as const;
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ReferralCircleKind>("friends");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [joinNotice, setJoinNotice] = useState("");
  const [links, setLinks] = useState<Partial<Record<number, string>>>({});
  const [freshIds, setFreshIds] = useState<ReadonlySet<number>>(new Set());
  const [openId, setOpenId] = useState<number | null>(null);
  const [rotatingId, setRotatingId] = useState<number | null>(null);
  const [linkError, setLinkError] = useState<{ circleId: number; message: string } | null>(null);
  const keys = useRef(new Map<string, string>());
  const signedIn = isLoaded && isSignedIn === true;

  const circles = useQuery({
    queryKey,
    enabled: signedIn,
    retry: false,
    queryFn: () => fetchCircles(fetchToken),
  });
  const summaries = circles.data ?? [];

  const keyFor = (fingerprint: string): string => {
    const existing = keys.current.get(fingerprint);
    if (existing) return existing;
    const created = crypto.randomUUID();
    keys.current.set(fingerprint, created);
    return created;
  };

  const addCircle = (circle: ReferralCircleMembership, invitePath?: string) => {
    queryClient.setQueryData<ReferralCircleSummary[]>(queryKey, current => {
      const list = current ?? [];
      return list.some(entry => entry.circle.circleId === circle.circleId)
        ? list.map(entry => (entry.circle.circleId === circle.circleId ? { ...entry, circle } : entry))
        : [{ circle, companies: [] }, ...list];
    });
    if (invitePath) {
      setLinks(current => ({ ...current, [circle.circleId]: invitePath }));
      setFreshIds(current => new Set(current).add(circle.circleId));
      setOpenId(circle.circleId);
    }
  };

  const onCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (creating) return;
    const parsedName = referralCircleNameSchema.safeParse(name);
    if (!parsedName.success) { setCreateError(NAME_ERROR); return; }
    const fingerprint = `create:${parsedName.data}:${kind}`;
    const input = referralCircleCreateInputSchema.safeParse({ name: parsedName.data, kind, idempotencyKey: keyFor(fingerprint) });
    if (!input.success) { setCreateError(NAME_ERROR); return; }
    setCreating(true); setCreateError("");
    try {
      const result = await createCircle(input.data, fetchToken);
      keys.current.delete(fingerprint);
      addCircle(result.circle, result.invitePath);
      setName("");
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : CREATE_ERROR);
    } finally { setCreating(false); }
  };

  const onJoin = async (event: FormEvent) => {
    event.preventDefault();
    if (joining) return;
    const code = extractReferralCircleInviteCode(joinInput);
    if (!code) { setJoinError(CODE_ERROR); return; }
    const fingerprint = `join:${code}`;
    const input = referralCircleJoinInputSchema.safeParse({ inviteCode: code, idempotencyKey: keyFor(fingerprint) });
    if (!input.success) { setJoinError(CODE_ERROR); return; }
    setJoining(true); setJoinError(""); setJoinNotice("");
    try {
      const result = await joinCircle(input.data, fetchToken);
      keys.current.delete(fingerprint);
      addCircle(result.circle);
      setJoinInput("");
      setJoinNotice(`You joined ${result.circle.name}.`);
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : JOIN_ERROR);
    } finally { setJoining(false); }
  };

  const onShare = async (circle: ReferralCircleMembership) => {
    if (rotatingId !== null) return;
    if (links[circle.circleId]) {
      setOpenId(current => (current === circle.circleId ? null : circle.circleId));
      return;
    }
    const fingerprint = `invite:${circle.circleId}`;
    const input = referralCircleRevokeInviteInputSchema.safeParse({ circleId: circle.circleId, idempotencyKey: keyFor(fingerprint) });
    if (!input.success) return;
    setRotatingId(circle.circleId); setLinkError(null);
    try {
      const result = await createInviteLink(input.data, fetchToken);
      keys.current.delete(fingerprint);
      const invitePath = result.invitePath;
      if (invitePath) {
        setLinks(current => ({ ...current, [circle.circleId]: invitePath }));
        setFreshIds(current => new Set(current).add(circle.circleId));
        setOpenId(circle.circleId);
      } else {
        setLinkError({ circleId: circle.circleId, message: "The invite link is off right now. Press Share group link again to create a new one." });
      }
    } catch (error) {
      setLinkError({ circleId: circle.circleId, message: error instanceof Error ? error.message : LINK_ERROR });
    } finally { setRotatingId(null); }
  };

  const ownsCircle = summaries.some(entry => entry.circle.role === "owner");
  const nextStep = signedIn ? (
    <GoalNextStep reason={summaries.length === 0
      ? "Start a circle for your alumni, cohort, friends or laid-off team, then share its invite link. Or join one with a link below."
      : ownsCircle ? "Start another circle, or share a circle's invite link below." : "Start another circle, or see your circles' aggregate coverage below."}>
      <form className="mt-4 grid gap-4" onSubmit={event => { void onCreate(event); }}>
        <GoalField label="Circle name" htmlFor="circle-name">
          <GoalTextInput id="circle-name" value={name} maxLength={80} autoComplete="off" onChange={event => { setName(event.target.value); if (createError) setCreateError(""); }} />
        </GoalField>
        <fieldset className="min-w-0">
          <legend className="text-g-label text-g-ink">Kind of circle</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {REFERRAL_CIRCLE_KINDS.map(item => (
              <GoalFilterChip key={item} label={REFERRAL_CIRCLE_KIND_LABELS[item]} pressed={kind === item} onPressedChange={() => setKind(item)} />
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <GoalButton type="submit" variant="primary" busy={creating} busyLabel="Creating circle…" disabledReason={!online ? "Connect to the internet to create a circle." : undefined}>Create circle</GoalButton>
        </div>
        {createError ? <GoalFieldError role="alert">{createError}</GoalFieldError> : null}
      </form>
    </GoalNextStep>
  ) : (
    <>
      <GoalNextStep reason="Sign in to create a circle for your alumni, cohort, friends or laid-off team, or to join one with an invite link.">
        <div className="mt-4">
          <GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton>
        </div>
      </GoalNextStep>
      {/* D-716 / D-160000000: a referrer reading /circles gets the work-email-only sign-in, never only the seeker default. */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <p className="text-g-meta leading-relaxed text-g-ink-3">
          Give referrals? You can <a href={referDoorHref("/circles")} className={INLINE_LINK}>sign in with your work email</a>.
        </p>
        {/* D-838: the passkey stays outline; the seeker Sign in above keeps this shared gate's one primary. */}
        <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo="/circles" primary={false} /></Suspense>
      </div>
    </>
  );

  return (
    <main data-skipwait-screen="circles" data-testid="goal-circles" className="g-scope mx-auto w-full max-w-2xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="break-words text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 flex items-start gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="mt-1.5 size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>{CIRCLE_PRIVACY_LINE}</span>
        </p>
      </header>

      {!isLoaded ? (
        <div className="mx-4 my-5 gdesk:mx-5"><p role="status" className="text-g-meta text-g-ink-2">Checking your sign-in…</p></div>
      ) : (
        <>
          <div className="mx-4 my-5 gdesk:mx-5">{nextStep}</div>

          {signedIn ? (
            <>
              <section aria-labelledby="circles-join" className="mx-4 mt-6 gdesk:mx-5">
                <h2 id="circles-join" className="text-g-heading text-g-ink">Join with an invite link or code</h2>
                <p className="mt-1 text-g-meta text-g-ink-2">Paste the link someone shared with you, or its 43-character code.</p>
                <form className="mt-3 grid gap-3 gdesk:grid-cols-[minmax(0,1fr)_auto] gdesk:items-end" onSubmit={event => { void onJoin(event); }}>
                  <GoalField label="Invite link or code" htmlFor="circle-join-code">
                    <GoalTextInput id="circle-join-code" value={joinInput} autoComplete="off" spellCheck={false} onChange={event => { setJoinInput(event.target.value); if (joinError) setJoinError(""); }} />
                  </GoalField>
                  <GoalButton type="submit" variant="outline" busy={joining} busyLabel="Joining…" disabledReason={!online ? "Connect to the internet to join a circle." : undefined}>Join circle</GoalButton>
                </form>
                {joinError ? <div className="mt-2"><GoalFieldError role="alert">{joinError}</GoalFieldError></div> : null}
                {joinNotice ? <p role="status" className="mt-2 text-g-meta text-g-ink">{joinNotice}</p> : null}
              </section>

              <section aria-labelledby="circles-mine" className="mx-4 mt-6 gdesk:mx-5">
                <h2 id="circles-mine" className="text-g-heading text-g-ink">Your circles</h2>
                <p className="mt-1 text-g-meta text-g-ink-2">Counts below 3 people show as 1–2. Company names link to their SkipWait page.</p>
                {circles.isFetching && !circles.data ? (
                  <p role="status" className="mt-3 text-g-meta text-g-ink-2">Loading your circles…</p>
                ) : circles.isError && !circles.data ? (
                  <GoalErrorState
                    className="mt-3"
                    title="Your circles did not load."
                    body={online ? (circles.error instanceof Error ? circles.error.message : LOAD_ERROR) : "Connect to the internet and try again."}
                    retry={{ label: "Try again", onClick: () => { void circles.refetch(); } }}
                  />
                ) : summaries.length === 0 ? (
                  <GoalEmptyState className="mt-3" title="No circles yet." body="Create one above, or join one with an invite link." />
                ) : (
                  <ul aria-label="Your circles" className="mt-2">
                    {summaries.map(summary => (
                      <CircleCard
                        key={summary.circle.circleId}
                        summary={summary}
                        link={links[summary.circle.circleId]}
                        fresh={freshIds.has(summary.circle.circleId)}
                        open={openId === summary.circle.circleId}
                        rotating={rotatingId === summary.circle.circleId}
                        error={linkError?.circleId === summary.circle.circleId ? linkError.message : ""}
                        onShare={() => { void onShare(summary.circle); }}
                      />
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : null}

          <section aria-labelledby="circles-how" className="mx-4 mt-6 gdesk:mx-5">
            <h2 id="circles-how" className="text-g-label text-g-ink">How circles work</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-g-meta text-g-ink-2">
              <li>Anyone signed in can create a circle for alumni, a cohort, friends or a laid-off team, or join one with its invite link. Up to 500 members.</li>
              <li>Members see only aggregate company coverage and how many people are asking — never who works where or who is job-hunting.</li>
              <li>Your own employer is left out of what you see. SkipWait never messages anyone; you copy the invite and send it yourself.</li>
            </ul>
          </section>
        </>
      )}
    </main>
  );
}

function JoinCircleView({ code }: { code: string }) {
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [joined, setJoined] = useState<ReferralCircleMembership | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState("");
  const keys = useRef(new Map<string, string>());
  const codeIsValid = referralCircleInviteCodeSchema.safeParse(code).success;
  const signedIn = isLoaded && isSignedIn === true;

  const onJoin = async () => {
    if (joining || !codeIsValid) return;
    const fingerprint = `join:${code}`;
    let key = keys.current.get(fingerprint);
    if (!key) { key = crypto.randomUUID(); keys.current.set(fingerprint, key); }
    const input = referralCircleJoinInputSchema.safeParse({ inviteCode: code, idempotencyKey: key });
    if (!input.success) { setError(CODE_ERROR); return; }
    setJoining(true); setError("");
    try {
      const result = await joinCircle(input.data, fetchToken);
      keys.current.delete(fingerprint);
      setJoined(result.circle);
    } catch (err) {
      setError(err instanceof Error ? err.message : JOIN_ERROR);
    } finally { setJoining(false); }
  };

  return (
    <main data-skipwait-screen="circles-join" data-testid="goal-circles-join" className="g-scope mx-auto w-full max-w-xl pb-10">
      <header className="px-4 pt-6 gdesk:px-5 gdesk:pt-7">
        <h1 className="break-words text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 flex items-start gap-2 text-g-meta text-g-ink-2">
          <span aria-hidden="true" className="mt-1.5 size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
          <span>{CIRCLE_PRIVACY_LINE}</span>
        </p>
      </header>
      <div className="mx-4 my-5 gdesk:mx-5">
        {!codeIsValid ? (
          <GoalNextStep reason="This invite link is not valid. Ask the circle owner for a new link.">
            <div className="mt-4"><GoalButton variant="primary" asChild><Link href="/circles">Go to Circles</Link></GoalButton></div>
          </GoalNextStep>
        ) : joined ? (
          <GoalNextStep reason={`You joined ${joined.name}. Its aggregate company coverage is on your Circles page.`}>
            <div className="mt-4"><GoalButton variant="primary" asChild><Link href="/circles">Go to your circles</Link></GoalButton></div>
          </GoalNextStep>
        ) : !isLoaded ? (
          <p role="status" className="text-g-meta text-g-ink-2">Checking your sign-in…</p>
        ) : !signedIn ? (
          <>
            <GoalNextStep reason="Sign in to join the circle you were invited to. This invite link stays in the address bar until you are signed in.">
              <div className="mt-4"><GoalButton variant="primary" onClick={() => openSignIn()}>Sign in</GoalButton></div>
            </GoalNextStep>
            {/* D-716 / D-160000000: a referrer opening a circle invite gets the work-email-only sign-in, keeping the invite code in the return target. */}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-g-meta leading-relaxed text-g-ink-3">
                Give referrals? You can <a href={referDoorHref(`/circles/join/${code}`)} className={INLINE_LINK}>sign in with your work email</a>.
              </p>
              {/* D-838: the passkey stays outline; the seeker Sign in above keeps this shared gate's one primary. */}
              <Suspense fallback={null}><ReferrerPasskeySignInLink returnTo={`/circles/join/${code}`} primary={false} /></Suspense>
            </div>
          </>
        ) : (
          <GoalNextStep reason="You were invited to join a private circle on SkipWait. Members see only aggregate company coverage — never who works where or who is job-hunting.">
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <GoalButton variant="primary" busy={joining} busyLabel="Joining circle…" disabledReason={!online ? "Connect to the internet to join a circle." : undefined} onClick={() => { void onJoin(); }}>Join circle</GoalButton>
            </div>
            {error ? <div className="mt-3"><GoalFieldError role="alert">{error}</GoalFieldError></div> : null}
            <p className="mt-3 text-g-meta text-g-ink-2"><Link href="/circles" className="underline underline-offset-[3px]">Back to Circles</Link></p>
          </GoalNextStep>
        )}
      </div>
    </main>
  );
}

export default function GoalCircles() {
  useGoalTitle(CIRCLES_PAGE_TITLE);
  const [location] = useLocation();
  const match = /^\/circles\/join\/([^/]+)$/.exec(location);
  if (match) return <JoinCircleView code={match[1] ?? ""} />;
  return <CirclesHub />;
}
