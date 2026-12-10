import { Link } from "react-router-dom";

import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { Button } from "@/components/ui/button";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { copy } from "@/lib/copy";

const NotFound = () => {
  useDocumentTitle(`${copy.notFound.title} · ${copy.brand.name}`);

  return (
    <div className="flex min-h-dvh flex-col bg-g-canvas">
      <header className="sw-width flex h-16 items-center gdesk:h-[72px]">
        <Link to="/" aria-label={copy.brand.homeLabel} className="flex min-h-11 items-center rounded-g-keycap">
          <GoalBrandMark />
        </Link>
      </header>
      <main className="sw-width flex flex-1 flex-col justify-center pb-24">
        <h1 className="text-sw-hero-sm text-g-ink gdesk:text-sw-hero-md">{copy.notFound.title}</h1>
        <div className="mt-8">
          <Button asChild variant="default" size="lg">
            <Link to="/">{copy.notFound.action}</Link>
          </Button>
        </div>
      </main>
    </div>
  );
};

export default NotFound;
