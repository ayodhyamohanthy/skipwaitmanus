// PERF-jobs-filters-sheet (29 Dec 2026): the catalogue's mobile filter sheet is the only reason the
// /jobs first-load graph carried @radix-ui/react-dialog and its runtime (assets/Combination-*.js).
// The sheet now loads when the Filters button is tapped, so Radix leaves the catalogue's static graph
// and stays where it is needed on first paint: the job detail, which imports it through JobsResultsDetail.
// The close control stays inside this module because Dialog.Close has to come from Radix.
import * as Dialog from "@radix-ui/react-dialog";
import { useSheetBackClose } from "@/components/goal/useSheetBackClose";
import type { ReactNode, RefObject } from "react";
import { GoalButton } from "@/components/goal";

type Props = {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
  /** Focus returns here on close: the page's Filters button, since Radix has no Trigger to restore to. */
  returnFocusTo?: RefObject<HTMLElement | null>;
};

export function JobsFiltersSheet({ open, onOpenChange, title, description, children, footer, returnFocusTo }: Props) {
  useSheetBackClose(open, () => onOpenChange(false));
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-g-scrim" />
        <Dialog.Content aria-modal="true" onCloseAutoFocus={event => { if (returnFocusTo?.current) { event.preventDefault(); returnFocusTo.current.focus(); } }} className="g-scope fixed inset-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-g-surface font-g-sans text-g-ink motion-reduce:animate-none">
          <header className="shrink-0 border-b border-g-hairline px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))]">
            <Dialog.Title className="text-g-heading">{title}</Dialog.Title>
            <Dialog.Description className="mt-1 text-g-meta text-g-ink-2">{description}</Dialog.Description>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">{children}</div>
          <footer className="flex shrink-0 flex-wrap justify-between gap-2 border-t border-g-hairline px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
            <Dialog.Close asChild><GoalButton variant="outline" touch="large">Close filters</GoalButton></Dialog.Close>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
