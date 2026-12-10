import { GoalStatus } from "@/components/goal/GoalStatus";
import { copy } from "@/lib/copy";
import { Lines, Tile } from "./parts";

const text = copy.art.policyPages;

/**
 * "My company could fire me": two referral policies. One carries the rule, and
 * the answer to it is to pass. The other does not, and the call is yours.
 * Nobody here knows which one yours is.
 */
export function PolicyPages() {
  return (
    <div className="grid w-full max-w-[420px] grid-cols-2 gap-4 gdesk:gap-8">
      <div className="flex flex-col">
        <Tile className="flex-1 p-3.5">
          <Lines widths={["w-full", "w-3/4"]} />
          <p className="my-3 border-l-2 border-g-ink pl-2 text-g-meta text-g-ink">{text.rule}</p>
          <Lines widths={["w-full", "w-2/3"]} />
        </Tile>
        <GoalStatus tone="ended" label={text.ruleVerdict} className="mt-3 items-start [&>span:first-child]:mt-1.5" />
      </div>
      <div className="flex flex-col">
        <Tile className="flex-1 p-3.5">
          <Lines widths={["w-full", "w-3/4", "w-5/6", "w-full", "w-2/3", "w-4/5"]} />
        </Tile>
        <GoalStatus tone="done" label={text.noRule} className="mt-3 items-start [&>span:first-child]:mt-1.5" />
      </div>
    </div>
  );
}
