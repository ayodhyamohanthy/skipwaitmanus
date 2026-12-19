import { BetaTag } from "@/components/goal";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { BarMode } from "@/hooks/useSmartBar";
import { copy } from "@/lib/copy";

/**
 * The two things the bar can do. "Job link" comes first and is where the bar
 * starts; "Search" carries its BETA tag wherever it is shown. The bar also
 * moves this by itself when what is typed is plainly one or the other.
 */
export function ModeTabs({ mode, onSelect }: { mode: BarMode; onSelect: (mode: BarMode) => void }) {
  return (
    <ToggleGroup
      type="single"
      value={mode}
      // Pressing the chosen one again must not leave the bar with no mode.
      onValueChange={(next) => {
        if (next === "link" || next === "search") onSelect(next);
        else onSelect(mode);
      }}
      aria-label={copy.bar.modeLabel}
      className="justify-start"
      data-testid="mode-tabs"
    >
      <ToggleGroupItem value="link" data-testid="mode-link">
        {copy.bar.linkTab}
      </ToggleGroupItem>
      <ToggleGroupItem value="search" data-testid="mode-search">
        {copy.bar.searchTab}
        <BetaTag />
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
