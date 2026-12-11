import { Coin, Dash, Who } from "./parts";

/**
 * No money between a job seeker and an employee, drawn from either side.
 * `you` says which of the two is reading: the job seeker ("the insider will
 * ask me for money") or the employee ("this is selling referrals").
 */
export function NoMoneyArt({ you }: { you: "seeker" | "employee" }) {
  return (
    <span className="flex items-center gap-1.5">
      <Who you={you === "seeker"} />
      <Dash className="w-4" />
      <Coin struck />
      <Dash className="w-4" />
      <Who you={you === "employee"} verified />
    </span>
  );
}
