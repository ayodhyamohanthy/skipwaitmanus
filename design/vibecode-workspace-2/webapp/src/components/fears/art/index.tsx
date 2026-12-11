import type { FearId } from "@/lib/copy";
import { NoMoneyArt } from "./NoMoneyArt";
import { EmailArt, FloodArt, GainArt, PileArt, PolicyArt, ReadArt } from "./ReferrerArt";
import { CatchArt, ChargeArt, PromiseArt, PublicArt, ResumeArt, VerifyArt } from "./SeekerArt";

/**
 * The drawing that answers a fear. Every fear has one, so the answer is seen
 * before it is read. Decoration for the words under it: hidden from screen
 * readers by the frame that holds it.
 */
export function FearArt({ id }: { id: FearId }) {
  switch (id) {
    case "s-ignored":
      return <ChargeArt />;
    case "s-real":
      return <VerifyArt />;
    case "s-resume":
      return <ResumeArt />;
    case "s-public":
      return <PublicArt />;
    case "s-promise":
      return <PromiseArt />;
    case "s-money":
      return <NoMoneyArt you="seeker" />;
    case "s-catch":
      return <CatchArt />;
    case "r-fired":
      return <PolicyArt />;
    case "r-know":
      return <PileArt />;
    case "r-paid":
      return <NoMoneyArt you="employee" />;
    case "r-gain":
      return <GainArt />;
    case "r-flood":
      return <FloodArt />;
    case "r-seen":
      return <EmailArt />;
    case "r-name":
      return <ReadArt />;
  }
}
