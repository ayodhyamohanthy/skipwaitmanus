import { Plus, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export interface Mark {
  id: string;
  icon: LucideIcon;
  label: string;
  /** The one line behind the mark. */
  line: string;
}

/**
 * A row of marks on the black band. Each is a picture and two or three words;
 * pressing one shows the single line behind it, so the page stays quiet until
 * someone wants the detail. The line's place is kept, so nothing jumps.
 */
export function MarkList({ label, marks, testId }: { label: string; marks: readonly Mark[]; testId: string }) {
  const [openId, setOpenId] = useState<string>("");
  const open = marks.find((mark) => mark.id === openId) ?? null;

  return (
    <div data-testid={testId}>
      <ToggleGroup
        type="single"
        value={openId}
        onValueChange={setOpenId}
        aria-label={label}
        className="grid grid-cols-1 justify-stretch gap-x-6 gap-y-1 min-[420px]:grid-cols-2 gdesk:grid-cols-3 glap:grid-cols-5"
      >
        {marks.map(({ id, icon: Icon, label: name }) => (
          <ToggleGroupItem
            key={id}
            value={id}
            data-testid={`${testId}-${id}`}
            className="group h-auto min-h-11 justify-start gap-2.5 whitespace-normal px-0 py-2 text-left text-g-label font-normal text-g-inverse-muted hover:text-g-ink-inverse data-[state=on]:bg-transparent data-[state=on]:text-g-ink-inverse gdesk:h-auto"
          >
            <Icon aria-hidden="true" className="size-5 shrink-0 text-g-ink-inverse" strokeWidth={1.5} />
            <span className="min-w-0">{name}</span>
            <Plus aria-hidden="true" className="size-3.5 shrink-0 transition-transform duration-g-menu ease-g-out group-data-[state=on]:rotate-45" strokeWidth={1.75} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p aria-live="polite" data-testid={`${testId}-line`} className="mt-4 min-h-20 max-w-sw-read text-g-body text-g-ink-inverse gdesk:min-h-12">
        {open ? (
          <span key={open.id} className="block animate-g-settle">
            {open.line}
          </span>
        ) : null}
      </p>
    </div>
  );
}
