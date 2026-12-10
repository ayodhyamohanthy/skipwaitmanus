import type { FearId } from "@/lib/copy";
import { ChargeTimeline } from "./ChargeTimeline";
import { EmailPaths } from "./EmailPaths";
import { HonestForm } from "./HonestForm";
import { LockedResume } from "./LockedResume";
import { MoneyLedger } from "./MoneyLedger";
import { NoPromise } from "./NoPromise";
import { PolicyPages } from "./PolicyPages";
import { ReadFirst } from "./ReadFirst";
import { SameEitherWay } from "./SameEitherWay";
import { SprayVsOne } from "./SprayVsOne";
import { VerifySteps } from "./VerifySteps";
import { VisibilityRings } from "./VisibilityRings";

/** The picture that answers a fear. Every fear has one: the answer is shown before it is said. */
export function FearPicture({ id }: { id: FearId }) {
  switch (id) {
    case "s-real":
      return <VerifySteps />;
    case "s-resume":
      return <LockedResume />;
    case "s-ignored":
      return <ChargeTimeline />;
    case "s-promise":
      return <NoPromise />;
    case "s-boss":
      return <VisibilityRings />;
    case "s-catch":
      return <MoneyLedger side="seeker" />;
    case "r-fired":
      return <PolicyPages />;
    case "r-know":
      return <HonestForm />;
    case "r-paid":
      return <SameEitherWay />;
    case "r-gain":
      return <MoneyLedger side="referrer" />;
    case "r-flood":
      return <SprayVsOne />;
    case "r-seen":
      return <EmailPaths />;
    case "r-name":
      return <ReadFirst />;
  }
}
