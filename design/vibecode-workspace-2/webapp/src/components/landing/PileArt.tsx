import { FileText, Lock } from "lucide-react";

import { Person } from "@/components/goal/Person";
import { copy } from "@/lib/copy";

const text = copy.art.pile;

// How far each sheet in the pile sits off the stack's edge, bottom to top. One
// slot is empty: its sheet is the request on the right.
const SHEETS: readonly number[] = [0, 5, -3, 4, -5, 2, 6, -2, 0, 4, -4, 3, -1, 5, -3, 2, 0];
const PICKED = 8;
const SHEET_STEP = 12;

/**
 * The pile, and the one request that leaves it. On the left every application
 * looks the same. On the right one of them is in front of a person, as a role,
 * a note and a resume that stays locked until they say yes.
 */
export function PileArt() {
  return (
    <div className="sw-dots-inverse flex items-end justify-center gap-3 rounded-g-popover border border-g-inverse-hairline px-4 py-8 gdesk:gap-8 gdesk:px-8 gdesk:py-12">
      <div className="flex flex-col items-center">
        <div aria-hidden="true" className="relative h-[204px] w-[100px] gdesk:w-[160px]">
          {SHEETS.map((offset, index) =>
            index === PICKED ? (
              <span key={index} style={{ bottom: index * SHEET_STEP, left: 8 + offset }} className="absolute block h-[9px] w-[84px] rounded-[2px] border border-dashed border-g-inverse-muted gdesk:w-[140px]" />
            ) : (
              <span key={index} style={{ bottom: index * SHEET_STEP, left: 8 + offset }} className="absolute block h-[9px] w-[84px] rounded-[2px] border border-g-inverse-hairline bg-g-inverse-hairline/50 gdesk:w-[140px]" />
            ),
          )}
        </div>
        <p className="mt-4 text-g-meta text-g-inverse-muted">{text.pile}</p>
      </div>

      <span aria-hidden="true" className="mb-[132px] h-0 w-3 shrink-0 border-t border-dashed border-g-inverse-muted gdesk:w-12" />

      <div className="flex min-w-0 flex-col items-center">
        <div aria-hidden="true" className="flex items-end gap-2 gdesk:gap-3">
          <div className="w-[112px] rounded-g-tile bg-g-ink-inverse p-3 gdesk:w-[156px] gdesk:p-4">
            <span className="block h-2.5 w-16 rounded-[2px] bg-g-ink gdesk:w-20" />
            <div className="mt-4 space-y-2">
              <span className="sw-line w-full" />
              <span className="sw-line w-4/5" />
              <span className="sw-line w-full" />
              <span className="sw-line w-3/5" />
            </div>
            <div className="mt-4 flex items-center gap-1.5 text-g-ink">
              <FileText className="size-3.5 shrink-0" />
              <span className="sw-line flex-1" />
              <Lock className="size-3.5 shrink-0" />
            </div>
          </div>
          <Person tone="inverse" className="h-10 w-8 gdesk:h-14 gdesk:w-11" />
        </div>
        <p className="mt-4 max-w-[152px] text-center text-g-meta text-g-ink-inverse gdesk:max-w-[190px]">{text.one}</p>
      </div>
    </div>
  );
}
