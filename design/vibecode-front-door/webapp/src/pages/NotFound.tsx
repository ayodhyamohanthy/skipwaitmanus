import { Link } from "react-router-dom";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { copy } from "@/lib/copy";

/** A missing page says so in a line and offers the one useful next step. */
const NotFound = () => {
  useDocumentTitle(`${copy.notFound.title} · ${copy.brand.name}`);
  return (
    <div className="flex min-h-dvh flex-col bg-g-canvas">
      <LandingHeader onLanding={false} />
      <main className="sw-width flex-1 py-16 gdesk:py-24">
        <h1 className="text-g-display text-g-ink">{copy.notFound.title}</h1>
        <Button asChild variant="default" size="lg" data-g-primary="true" className="mt-8">
          <Link to="/">{copy.notFound.action}</Link>
        </Button>
      </main>
    </div>
  );
};

export default NotFound;
