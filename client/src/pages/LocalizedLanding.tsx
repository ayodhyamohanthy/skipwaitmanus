// Refs #2879: the locale landing copy (es/pt-BR) stays out of the main entry bundle.
// Only the two locale routes load this chunk; English / keeps its own lazy Home chunk.
import Home from "./Home";
import { LandingContentProvider } from "@/lib/landingLocale";
import { LandingLocaleProvider } from "@/lib/landingLocaleCode";
import { landingContentFor } from "@shared/landingLocales";

export default function LocalizedLanding({ locale }: { locale: "es" | "pt-BR" }) {
  return (
    <LandingLocaleProvider value={locale}>
      <LandingContentProvider value={landingContentFor(locale)}>
        <Home />
      </LandingContentProvider>
    </LandingLocaleProvider>
  );
}
