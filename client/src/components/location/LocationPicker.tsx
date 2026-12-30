import { useId, useRef, useState, type KeyboardEvent } from "react";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalTextInput } from "@/components/goal/GoalField";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { PREFERRED_LOCATION_MAX } from "@shared/jobLocation";
import type { LocationSuggestion } from "@shared/locationSearch";
import { useLocationSuggestions } from "./useLocationSuggestions";

interface LocationPickerProps {
  id?: string;
  value: string;
  onChange(value: string): void;
  label?: string;
  placeholder?: string;
  describedBy?: string;
  counts?: Readonly<Record<string, number>>;
  /** SEARCH-dual-bar-chips (D-477): sits inside the bar's one pill, so it draws no box of its own. */
  embedded?: boolean;
}

/** Editable APG combobox: focus stays in the input and selection is always explicit. */
export function LocationPicker({ id, value, onChange, label = "Location", placeholder = "City, country or Remote", describedBy, counts, embedded = false }: LocationPickerProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const listId = `${inputId}-places`;
  const input = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [composing, setComposing] = useState(false);
  const [lookup, setLookup] = useState(false);
  const [active, setActive] = useState(-1);
  const [activeQuery, setActiveQuery] = useState("");
  const online = useOnlineStatus();
  const result = useLocationSuggestions(value, open && lookup && !composing && online);
  const options = result.suggestions;
  const selected = activeQuery === value && active >= 0 ? options[active] : undefined;
  const optionId = (index: number) => `${listId}-${index}`;
  const choose = (option: LocationSuggestion) => { setLookup(false); onChange(option.label); setOpen(false); setActive(-1); input.current?.querySelector("input")?.focus(); };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || composing || event.keyCode === 229) return;
    if (event.key === "Escape") { if (open) event.preventDefault(); setOpen(false); setActive(-1); return; }
    if (event.key === "Tab") { setOpen(false); setActive(-1); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault(); setLookup(true); setOpen(true); setActiveQuery(value);
      setActive(current => {
        const previous = activeQuery === value ? current : -1;
        return options.length ? event.key === "ArrowDown" ? (previous + 1) % options.length : previous <= 0 ? options.length - 1 : previous - 1 : -1;
      });
    } else if (event.key === "Enter" && open && selected) { event.preventDefault(); choose(selected); }
  };
  return <div className="relative min-w-0" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setActive(-1); } }}>
    <div ref={input} className="flex min-w-0 items-center gap-2">
      <GoalTextInput id={inputId} role="combobox" aria-label={label} aria-autocomplete="list" aria-haspopup="listbox"
        aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open && selected ? optionId(active) : undefined}
        describedBy={describedBy} autoComplete="off" maxLength={PREFERRED_LOCATION_MAX} placeholder={placeholder} value={value}
        className={embedded ? "g-focus-inner h-12 min-w-0 rounded-none border-0 bg-transparent px-0" : "h-11 min-w-0 max-gdesk:h-12"} onFocus={() => { setLookup(true); setOpen(true); }} onKeyDown={keyDown}
        onCompositionStart={() => { setComposing(true); setActive(-1); }} onCompositionEnd={() => { setComposing(false); setOpen(true); }}
        onChange={event => { setLookup(true); onChange(event.target.value); setActive(-1); setOpen(true); }} />
      {value ? <GoalButton type="button" variant="ghost" touch="large" className="max-gdesk:min-w-11" aria-label={`Clear ${label.toLowerCase()}`} onClick={() => { onChange(""); setActive(-1); input.current?.querySelector("input")?.focus(); }}>Clear</GoalButton> : null}
    </div>
    {open ? <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto overscroll-contain rounded-g-popover border border-g-control-edge bg-g-surface p-1 text-g-meta text-g-ink">
      <ul id={listId} role="listbox" aria-label={`${label} suggestions`}>
        {options.map((option, index) => <li key={option.id} id={optionId(index)} role="option" aria-selected={selected?.id === option.id}
          className={`flex min-h-11 cursor-pointer items-center break-words rounded-g-control px-3 py-2 [overflow-wrap:anywhere] hover:bg-g-surface-hover ${selected?.id === option.id ? "bg-g-surface-selected" : ""}`}
          onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
          {option.label}{counts?.[option.label] !== undefined ? <span className="ml-1">(<GoalNum>{counts[option.label]}</GoalNum>)</span> : null}
        </li>)}
      </ul>
      <p role="status" aria-live="polite" className="px-3 py-2 text-g-ink-2">
        {!value.trim() ? "Type a city, region, country or Remote." : !online ? "You are offline. You can still type a location." : composing ? "Finish typing to see locations." : result.loading ? "Finding locations…" : result.error ? "Location suggestions are unavailable. You can still type a location." : result.empty ? "No suggestions. You can still use the location you typed." : "Choose a location or keep your own text."}
      </p>
      {result.error ? <GoalButton type="button" touch="large" onClick={result.retry}>Try location suggestions again</GoalButton> : null}
    </div> : null}
  </div>;
}
