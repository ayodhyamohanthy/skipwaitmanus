// Kit v4 Settings section nav (app/src/routes/settings.tsx): a 200px column of
// min-h-11 rounded-xl buttons on desktop, a horizontal pill row on mobile.
import { SETTINGS_SECTIONS, type SettingsSection, parseSettingsSection } from "./settingsSections";

export { SETTINGS_SECTIONS, type SettingsSection, parseSettingsSection };

const LABELS: Record<SettingsSection, string> = {
  region: "Region",
  notifications: "Notifications",
  app: "App",
  privacy: "Privacy",
  account: "Account",
};

export function SettingsNav({ active, onSelect }: { active: SettingsSection; onSelect: (section: SettingsSection) => void }) {
  return <nav className="flex gap-1 overflow-x-auto md:flex-col" aria-label="Settings sections">
    {SETTINGS_SECTIONS.map(section => <button
      key={section}
      type="button"
      aria-current={active === section ? "page" : undefined}
      onClick={() => onSelect(section)}
      className={`min-h-11 shrink-0 rounded-xl px-4 text-left text-sm ${active === section ? "bg-g-surface-hover font-semibold" : "text-g-ink-2 hover:bg-g-surface-hover"}`}
    >{LABELS[section]}</button>)}
  </nav>;
}
