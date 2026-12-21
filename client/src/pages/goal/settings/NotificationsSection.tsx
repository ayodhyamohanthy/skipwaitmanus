// Goal /settings > Notifications. Shows the channels skipwait.me really uses:
// email (always on), Alerts in the app, the optional device push row (PUSH-web,
// D-427/D-435/D-489) and the opt-in referrer email and Slack channels for
// verified referrers. Push consent is device-bound and separate from email.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GoalButton, GoalErrorState, GoalNextStep } from "@/components/goal";
import { GoalWorkEmailStepUp } from "@/components/goal/GoalWorkEmailStepUp";
import { WebPushSettings } from "@/components/push/WebPushControls";
import { fetchReferrerPreferences, saveReferrerPreferences } from "@/components/referrer-home/referrerData";
import type { TokenSource } from "@/components/settings/settingsApi";
import { useReferrerAccess } from "@/hooks/useReferrerAccess";
import { Link } from "wouter";
import AlertChannelsSettings from "./alertChannels";
import { InlineError, Row, Section, Switch } from "./settingsParts";
import SlackAlerts from "./slackAlerts";

const PREFERENCES_KEY = ["settings", "referrer-preferences"] as const;
const messageOf = (reason: unknown, fallback: string) => (reason instanceof Error && reason.message ? reason.message : fallback);

function NewAskEmailRow({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const queryClient = useQueryClient();
  const prefs = useQuery({ queryKey: PREFERENCES_KEY, retry: false, queryFn: () => fetchReferrerPreferences(getToken) });
  const save = useMutation({
    mutationFn: (notifyNewAsk: boolean) => saveReferrerPreferences(getToken, { notifyNewAsk }),
    onSuccess: next => queryClient.setQueryData(PREFERENCES_KEY, next),
  });
  if (prefs.isPending) return <p role="status" className="mt-3 text-g-meta text-g-ink-3">Loading your email setting…</p>;
  if (prefs.isError) return <GoalErrorState className="mt-3 px-0" title="We could not load your email setting." body={messageOf(prefs.error, "Check your connection and try again.")} retry={{ label: "Try again", onClick: () => { void prefs.refetch(); } }} />;
  return (
    <>
      <Row label="Email when a new referral request arrives" hint="Off means no review emails while you stay verified.">
        <Switch on={prefs.data.notifyNewAsk} label="Email when a new referral request arrives" disabledReason={!online ? "Reconnect to change your email setting." : undefined} onChange={value => save.mutate(value)} />
      </Row>
      {save.isError ? <InlineError>We could not save that. Try again.</InlineError> : null}
    </>
  );
}

export default function NotificationsSection({ getToken, online }: { getToken: TokenSource; online: boolean }) {
  const access = useReferrerAccess();
  return (
    <>
      <GoalNextStep reason="Email sends your referral updates — accepts, declines and Referred. Alerts collect everything that needs you inside skipwait.me.">
        <GoalButton className="mt-4" variant="primary" touch="large" asChild>
          <Link href="/alerts">Open Alerts</Link>
        </GoalButton>
      </GoalNextStep>

      <Section title="How we reach you">
        <div className="mt-2">
          <Row label="Email" hint="Accepts, declines and Referred"><span className="text-g-meta text-g-ink-3">Always on</span></Row>
          <Row label="Alerts" hint="Your notifications inside skipwait.me"><span className="text-g-meta text-g-ink-3">In the app</span></Row>
        </div>
      </Section>

      <WebPushSettings getToken={getToken} online={online} />

      <AlertChannelsSettings getToken={getToken} online={online} />

      {access.status === "checking" ? (
        <Section title="Referrer alerts">
          <p role="status" className="mt-3 text-g-meta text-g-ink-3">Checking your work email…</p>
        </Section>
      ) : access.status === "error" ? (
        <Section title="Referrer alerts">
          <GoalErrorState className="mt-3 px-0" title="We could not check your work email." body="Your referrer alert settings stay hidden until the check works. Nothing was changed." retry={{ label: access.retrying ? "Trying again…" : "Try again", onClick: access.retry }} />
        </Section>
      ) : access.status === "code_required" ? (
        <Section title="Referrer alerts">
          <GoalWorkEmailStepUp access={access.access} />
        </Section>
      ) : access.status === "verified" ? (
        <Section title="Referrer alerts">
          <p className="mt-2 text-g-meta text-g-ink-2">These reach you because your work email is verified. They never replace the email record above.</p>
          <div className="mt-1"><NewAskEmailRow getToken={getToken} online={online} /></div>
          <SlackAlerts getToken={getToken} online={online} />
        </Section>
      ) : null}
    </>
  );
}
