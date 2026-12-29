// GoalSheet (spec §4.10): the phone medium sheet (e.g. pass reasons at
// ≤640px). Desktop callers use the popover variant instead.
// MOBILE-sheet-back (D-23500): the shared sheet owns one marked history entry while open, so the
// phone's back button and back gesture close the sheet instead of leaving the screen.
import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";
import { useSheetBackClose } from "./useSheetBackClose";

export function GoalSheet({ open, onOpenChange, title, description, trigger, children }: { open: boolean; onOpenChange(open: boolean): void; title: string; description?: string; trigger?: ReactNode; children: ReactNode }) {
  useSheetBackClose(open, () => onOpenChange(false));
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange} modal>
      {trigger ? <Dialog.Trigger asChild>{trigger}</Dialog.Trigger> : null}
      <Dialog.Portal>
        <Dialog.Overlay className="animate-g-fade-in fixed inset-0 z-40 bg-g-scrim data-[state=closed]:animate-g-fade-out motion-reduce:animate-none" />
        {/* D-517 (REFER-pass-sheet-scroll): the sheet stays inside the viewport and its body scrolls, so a
            tall rules pass request keeps its title and the Cancel/Pass actions reachable; the handle and
            title stay put, and a sheet that fits looks unchanged. */}
        <Dialog.Content
          data-testid="goal-sheet"
          className="g-scope animate-g-sheet-in fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-0.5rem)] flex-col rounded-t-[12px] bg-g-surface px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] data-[state=closed]:animate-g-sheet-out motion-reduce:animate-none"
        >
          <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-8 shrink-0 rounded-[2px] bg-g-control-edge" />
          <Dialog.Title className="shrink-0 text-g-heading text-g-ink">{title}</Dialog.Title>
          {description ? <Dialog.Description className="shrink-0 text-g-meta text-g-ink-2">{description}</Dialog.Description> : null}
          <div data-testid="goal-sheet-body" className="min-h-0 overflow-y-auto">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
