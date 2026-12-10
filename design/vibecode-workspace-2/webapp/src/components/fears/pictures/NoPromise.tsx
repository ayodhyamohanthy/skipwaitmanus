import { copy } from "@/lib/copy";

const text = copy.art.promise;

/** "Another site promising me a job": what a referral is, over what it is not. */
export function NoPromise() {
  return (
    <div className="text-center">
      <p className="text-sw-story text-g-ink">{text.yes}</p>
      <p className="mt-1 text-sw-story text-g-ink-3 line-through decoration-g-ink decoration-2">{text.no}</p>
    </div>
  );
}
