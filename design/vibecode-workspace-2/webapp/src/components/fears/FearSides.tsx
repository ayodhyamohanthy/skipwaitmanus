import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { copy } from "@/lib/copy";
import { isSide, SIDES, type Side } from "@/lib/sides";

/**
 * Whose fears are shown: someone who needs a referral, or an employee who
 * could give one. Plain words, like the bar's own two modes, so everyone's
 * fears are one press away on either page.
 */
export function FearSides({ side, onChange }: { side: Side; onChange: (side: Side) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={side}
      // Pressing the chosen one again must not leave the section with nobody's fears.
      onValueChange={(next) => {
        if (isSide(next)) onChange(next);
      }}
      aria-label={copy.fears.sidesLabel}
      // On the narrowest phones the two do not fit on one line, so the second goes under the first.
      className="flex-wrap justify-start"
      data-testid="fear-sides"
    >
      {SIDES.map((option) => (
        <ToggleGroupItem key={option} value={option} data-testid={`fear-side-${option}`}>
          {copy.fears.sides[option]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
