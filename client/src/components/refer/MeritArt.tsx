import { REFER_DOOR } from "@shared/referDoorContent";

const FRAME = "grid h-32 place-items-center rounded-g-control border border-g-hairline bg-g-surface-sunken px-5";
const LINE = "block h-1.5 rounded-full";

/** What this is not: the same message, sent to everyone. */
function SprayArt() {
  return (
    <div aria-hidden="true" className={FRAME} data-testid="refer-merit-spray">
      <div className="grid w-36 gap-1.5 opacity-50">
        {[0, 1, 2, 3, 4].map(index => (
          <span key={index} className="flex h-6 items-center rounded-g-control border border-g-hairline bg-g-surface px-2">
            <span className={`${LINE} w-full bg-g-hairline`} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** What it is: one request for one role, with its reasons, for one person to judge. */
function OneRequestArt() {
  return (
    <div aria-hidden="true" className={FRAME} data-testid="refer-merit-one">
      <div className="grid w-36 gap-2.5 rounded-g-control border border-g-control-edge bg-g-surface p-3">
        <span className={`${LINE} w-2/5 bg-g-ink-2`} />
        {["w-4/5", "w-3/5"].map(width => (
          <span key={width} className="flex items-center gap-2">
            <span className="size-1.5 shrink-0 rounded-full bg-g-ink-3" />
            <span className={`${LINE} ${width} bg-g-hairline`} />
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Merit beside spray, as two pictures (D-511, docs/TRUST.md "Merit beside
 * spray"). The struck-out caption says what the product does not do; the second
 * says what one request is. Both captions are loaded words only where they are
 * true: nothing here counts messages or promises an answer.
 */
export function MeritArt() {
  return (
    <ul className="grid gap-6 gdesk:grid-cols-2">
      <li>
        <SprayArt />
        <p className="mt-3 text-g-label text-g-ink-3 line-through">{REFER_DOOR.band.spray}</p>
      </li>
      <li>
        <OneRequestArt />
        <p className="mt-3 text-g-label text-g-ink">{REFER_DOOR.band.merit}</p>
      </li>
    </ul>
  );
}
