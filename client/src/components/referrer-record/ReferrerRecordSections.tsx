// RECORD-referrer-home (D-552, packet docs/plans/STICKY-homes.md): the referrer's private record sections
// that grow from /referrer/impact. Reads the one strict endpoint (same session auth as the impact page;
// the referrer session gate adds the work-email step-up). No new schema, no invented numbers, no payout promise.
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { GoalEmptyState, GoalErrorState, GoalNum, GoalSkeletonRows, GoalStatus } from "@/components/goal";
import { readApiJson } from "@/lib/apiResponse";
import { referrerFetch } from "@/lib/referrerNetworkCopy";
import { isWorkEmailCodeRequired, notifyWorkEmailCodeRequired } from "@/lib/referrerStepUpApi";
import { formatDay } from "@/lib/displayPrefs";
import { formatBonus } from "@shared/referralBonus";
import {
  REFERRER_RECORD_BONUS_CHECK_LINE, REFERRER_RECORD_NO_PAY_LINE, REFERRER_RECORD_PATH,
  referrerRecordOutcomeLabel, referrerRecordResponseSchema, referrerRecordStateLabel, referrerRecordWaitingLine,
  type ReferrerRecordBonus, type ReferrerRecordPerson, type ReferrerRecordResponse,
} from "@shared/referrerRecord";

const DAY_PREFS = { dateFormat: "dmy", timeZone: "UTC" } as const;
const day = (value: string) => formatDay(value, { year: true }, DAY_PREFS) ?? "";

function Kicker({ children }: { children: string }) {
  return <p className="flex items-center gap-2 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3"><span className="h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" />{children}</p>;
}

function BonusRow({ person, bonus }: { person: ReferrerRecordPerson; bonus: ReferrerRecordBonus }) {
  return (
    <li className="rounded-[10px] border border-g-hairline p-3">
      <p className="text-g-label text-g-ink">{bonus.companyName}</p>
      <p className="mt-1 text-g-meta leading-[1.6] text-g-ink-2">
        {bonus.companyName}&apos;s own referral programme: <GoalNum>{formatBonus(bonus)}</GoalNum>
        {bonus.scopeNote ? ` (${bonus.scopeNote})` : null}
        {" · source "}<a href={bonus.sourceUrl} className="g-hit break-all underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{bonus.sourceHost}</a>
        {" · checked "}<GoalNum>{day(bonus.checkedAt)}</GoalNum>
      </p>
      <p className="mt-1 text-g-meta text-g-ink-3">Referred <GoalNum>{day(person.referredAt)}</GoalNum></p>
      {bonus.payableBy ? (
        <p className="mt-1 text-g-meta text-g-ink-2">Usually payable by <GoalNum>{day(`${bonus.payableBy}T00:00:00.000Z`)}</GoalNum>.</p>
      ) : (
        <p className="mt-1 text-g-meta text-g-ink-2"><a href={bonus.sourceUrl} className="g-hit underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink" rel="noopener noreferrer">{REFERRER_RECORD_BONUS_CHECK_LINE}</a></p>
      )}
    </li>
  );
}

export function ReferrerRecordSections() {
  const { getToken } = useAuth();
  const [record, setRecord] = useState<ReferrerRecordResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const token = await getToken();
      // REFER-inbox-impact-net: a dropped connection reads in plain words; a server refusal keeps its own message below.
      const response = await referrerFetch(() => fetch(REFERRER_RECORD_PATH, { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} }), "We could not load your referral record");
      const payload = await readApiJson<Record<string, unknown>>(response, "We could not load your referral record");
      if (isWorkEmailCodeRequired(response.status, payload)) notifyWorkEmailCodeRequired();
      if (!response.ok) {
        const message = payload && typeof payload === "object" ? (payload as { error?: unknown }).error : undefined;
        throw new Error(typeof message === "string" && message ? message : "We could not load your referral record");
      }
      const parsed = referrerRecordResponseSchema.safeParse(payload);
      if (!parsed.success) throw new Error("We could not load your referral record");
      setRecord(parsed.data);
    } catch (reason) {
      setRecord(null);
      setError(reason instanceof Error && reason.message ? reason.message : "We could not load your referral record");
    } finally { setLoading(false); }
  }, [getToken]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onOnline = () => { setOnline(true); void load(); };
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, [load]);

  if (!online) {
    return (
      <section aria-label="Your referral record" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>MY REFERRAL RECORD</Kicker>
        <p role="status" className="mt-2 text-g-small text-g-ink-2">You&apos;re offline. Reconnect to see your referral record.</p>
      </section>
    );
  }
  if (loading && !record && !error) {
    return (
      <section aria-label="Your referral record" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>MY REFERRAL RECORD</Kicker>
        <GoalSkeletonRows density="company" count={2} className="mt-3 px-0" />
      </section>
    );
  }
  if (error || !record) {
    return (
      <section aria-label="Your referral record" className="mt-4 rounded-[10px] border border-g-hairline p-4">
        <Kicker>MY REFERRAL RECORD</Kicker>
        <GoalErrorState title="We could not load your referral record." body={error || "Check your connection and try again."} retry={{ label: "Try again", onClick: () => { void load(); } }} className="px-0" />
      </section>
    );
  }

  const withBonus = record.people.filter(person => person.bonus !== null);
  return (
    <div className="mt-4 grid gap-4">
      <section aria-label="Waiting at my company" className="rounded-[10px] border border-g-hairline p-4">
        <Kicker>WAITING AT MY COMPANY</Kicker>
        <p className="mt-2 text-g-small leading-[1.6] text-g-ink">{referrerRecordWaitingLine(record.waiting, record.company.name)}</p>
        <p className="mt-1 text-g-meta text-g-ink-3">{record.company.name ?? record.company.domain}</p>
      </section>

      <section aria-label="People I referred" className="rounded-[10px] border border-g-hairline p-4">
        <Kicker>PEOPLE I REFERRED</Kicker>
        {record.people.length === 0 ? (
          <GoalEmptyState title="No one yet." body="When you accept a request and mark it Referred, that person appears here." className="px-0" />
        ) : (
          <ul className="mt-3 grid gap-3">
            {record.people.map(person => (
              <li key={person.requestId} className="rounded-[10px] border border-g-hairline p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-g-label text-g-ink">{person.roleTitle}</p>
                    <p className="mt-0.5 text-g-meta text-g-ink-3">{person.companyName ?? person.companyDomain} · Referred <GoalNum>{day(person.referredAt)}</GoalNum></p>
                  </div>
                  <GoalStatus status="referred" label={referrerRecordStateLabel(person.state)} />
                </div>
                {person.outcome ? (
                  <p className="mt-2 text-g-meta text-g-ink-2">Outcome shared by the seeker: <span className="text-g-ink">{referrerRecordOutcomeLabel(person.outcome.value)}</span> · <GoalNum>{day(person.outcome.updatedAt)}</GoalNum></p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-label="Employer bonus tracker" className="rounded-[10px] border border-g-hairline p-4">
        <Kicker>EMPLOYER BONUS TRACKER</Kicker>
        <p className="mt-2 text-g-meta leading-[1.6] text-g-ink-2">{REFERRER_RECORD_NO_PAY_LINE}</p>
        {withBonus.length === 0 ? (
          <GoalEmptyState title="No published employer programme yet." body="When your employer publishes a referral programme and you refer someone there, it appears here." className="px-0" />
        ) : (
          <ul className="mt-3 grid gap-3">
            {withBonus.map(person => person.bonus ? <BonusRow key={person.requestId} person={person} bonus={person.bonus} /> : null)}
          </ul>
        )}
      </section>
    </div>
  );
}
