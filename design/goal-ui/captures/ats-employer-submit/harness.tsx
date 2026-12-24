// Capture-only harness (ATS-EMPLOYER-ui): renders one real component state with
// a stubbed fetch and the capture-only switch override; never shipped.
import "../../../../client/src/index.css";
import { createRoot } from "react-dom/client";
import { AtsSubmitCard } from "@/components/referrer-review/AtsSubmitCard";
import { AtsSubmitStatus } from "@/components/requests/AtsSubmitStatus";
import { atsEmployerTruthLabels, type AtsEmployerTruthLabel } from "@shared/atsEmployerSubmit";

const params = new URLSearchParams(window.location.search);
const view = params.get("view") ?? "referrer";
const state = params.get("state") ?? "not_connected";
const COMPANY = "Acme";
const SENT_AT = "2026-12-18T10:12:00.000Z";
const PREVIEW = { fullName: "Asha Rao", email: "asha@example.test", phone: "+91 90000 00000", resumeFileName: "asha-rao.pdf", note: "I led billing systems and would bring that to Acme’s payments team." };
const FIELDS = [
  { key: "full_name", available: true }, { key: "email", available: true }, { key: "phone", available: false },
  { key: "resume", available: true }, { key: "note", available: true },
];

function referrerLabel(): AtsEmployerTruthLabel {
  switch (state) {
    case "unsupported_provider": return { state, companyName: COMPANY, provider: "lever" };
    case "referrer_not_matched": return { state, companyName: COMPANY, provider: "ashby" };
    case "awaiting_seeker_consent": return { state, companyName: COMPANY, provider: "greenhouse" };
    case "ready_to_send": return { state, companyName: COMPANY, provider: "greenhouse", seekerFirstName: "Asha" };
    case "sending": return { state, companyName: COMPANY, provider: "greenhouse" };
    case "sent_to_ats": return { state, companyName: COMPANY, provider: "greenhouse", sentAt: SENT_AT, providerReference: "APP-77" };
    case "failed": return { state, companyName: COMPANY, provider: "greenhouse", errorCode: "job_closed" };
    case "reconcile_pending": return { state, companyName: COMPANY, provider: "greenhouse" };
    default: return { state: "not_connected", companyName: COMPANY };
  }
}

function consent() {
  const base = { companyName: COMPANY, provider: "greenhouse", fields: FIELDS, approvedFields: [] as string[], seekerApprovedAt: null, seekerWithdrawnAt: null, sentAt: null, errorCode: null };
  switch (state) {
    case "consented": return { ...base, state, approvedFields: ["full_name", "email", "resume", "note"], seekerApprovedAt: SENT_AT };
    case "withdrawn": return { ...base, state, approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT, seekerWithdrawnAt: SENT_AT };
    case "sending": return { ...base, state, approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT };
    case "sent_to_ats": return { ...base, state, approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT, sentAt: SENT_AT };
    case "failed": return { ...base, state, approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT, errorCode: "job_closed" };
    case "reconcile_pending": return { ...base, state, approvedFields: ["full_name", "email"], seekerApprovedAt: SENT_AT };
    default: return { ...base, state: "awaiting_seeker_consent" };
  }
}

const body = view === "referrer"
  ? (() => {
    const label = referrerLabel();
    return { submit: { label, copy: atsEmployerTruthLabels(label), provider: "provider" in label ? label.provider : null, preview: label.state === "ready_to_send" ? PREVIEW : null, receipt: null } };
  })()
  : { consent: consent() };

window.fetch = async (input) => {
  const url = typeof input === "string" ? input : input.url;
  return { ok: true, status: 200, url: `${window.location.origin}${url}`, json: async () => body } as Response;
};

const heading = view === "referrer" ? "Submit through your company." : "Get referred at Acme.";
const sub = view === "referrer" ? "Platform Engineer" : "Platform Engineer · SENT 18 DEC";
createRoot(document.getElementById("root")!).render(
  <div className="min-h-screen bg-g-canvas text-g-ink">
    <main className="mx-auto max-w-[696px] px-8 pt-10 pb-10 max-gdesk:px-4 max-gdesk:pt-6 max-gdesk:pb-8">
      <p className="text-g-meta text-g-ink-2">{view === "referrer" ? "Referrer conversation" : "Seeker conversation"}</p>
      <h1 className="mt-1 text-g-display text-g-ink">{heading}</h1>
      <p className="mt-1 text-g-meta text-g-ink-2">{sub}</p>
      <div className="mt-6">
        {view === "referrer"
          ? <AtsSubmitCard requestId={42} />
          : <AtsSubmitStatus requestId={42} jobUrl="https://careers.acme.com/jobs/1" />}
      </div>
    </main>
  </div>,
);
