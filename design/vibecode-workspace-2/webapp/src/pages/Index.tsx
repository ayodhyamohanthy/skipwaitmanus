import { useEffect, useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { FearSection } from "@/components/fears/FearSection";
import { HowItGoes } from "@/components/landing/HowItGoes";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingHeader } from "@/components/landing/LandingHeader";
import { LandingHero } from "@/components/landing/LandingHero";
import { useGlobalPaste } from "@/hooks/useGlobalPaste";
import { useJobLinkDetails } from "@/hooks/useJobLinkDetails";
import { useLandingMotion } from "@/hooks/useLandingMotion";
import { useSmartBar } from "@/hooks/useSmartBar";
import { pickForLink } from "@/lib/jobLink/pickForLink";
import { readJobLink } from "@/lib/jobLink/readJobLink";
import { isHandedLink, REQUEST_FORM_LINK_FIELD } from "@/lib/skipwait";

/**
 * The front door: a globe of companies, a heading that ends in one, and one
 * bar. Paste a job link and its company comes to the middle of the globe;
 * press once and the request continues on skipwait.me. The page owns the one
 * piece of state (what is in the bar) and everything else is drawn from it.
 */
const Index = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();

  const bar = useSmartBar({ onSearch: (query) => navigate(`/search?${new URLSearchParams({ q: query }).toString()}`) });
  const lookup = useJobLinkDetails(bar.link);
  const pick = useMemo(() => (bar.link ? pickForLink(bar.link, lookup.details) : null), [bar.link, lookup.details]);
  const motion = useLandingMotion();
  const { accept, resume, inputRef } = bar;

  // A link handed in by another page: the search's bar, or a result whose new
  // tab the browser refused. Take it once, then leave a clean history entry.
  const handed = isHandedLink(location.state) ? location.state : null;
  useEffect(() => {
    if (!handed) return;
    if (handed.jobLink === null) inputRef.current?.focus({ preventScroll: true });
    else if (handed.refused) resume(handed.jobLink, false);
    else accept(handed.jobLink);
    navigate(".", { replace: true, state: null });
  }, [handed, accept, resume, inputRef, navigate]);

  // A link handed in through the address (a share, a bookmark).
  const addressed = params.get(REQUEST_FORM_LINK_FIELD);
  useEffect(() => {
    if (!addressed) return;
    accept(addressed);
    setParams({}, { replace: true });
  }, [addressed, accept, setParams]);

  // Arriving at /#how-it-goes from another page: the section exists only after
  // this page has rendered, so the scroll is done here.
  useEffect(() => {
    if (!location.hash) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [location.hash]);

  // With a keyboard and a pointer, the bar is ready for a paste on arrival.
  // On a phone that would open the keyboard over the globe, so it waits for a tap.
  useEffect(() => {
    if (window.location.hash) return;
    if (window.matchMedia("(pointer: fine) and (min-width: 901px)").matches) inputRef.current?.focus({ preventScroll: true });
  }, [inputRef]);

  // Paste anywhere on the page: a job link lands in the bar.
  useGlobalPaste((pasted) => {
    if (readJobLink(pasted).state !== "ready") return false;
    accept(pasted);
    inputRef.current?.focus({ preventScroll: true });
    return true;
  });

  return (
    <div className="min-h-dvh bg-g-canvas">
      <LandingHeader />
      <main>
        <LandingHero bar={bar} pick={pick} motion={motion} />
        <HowItGoes />
        <FearSection side="seeker" />
      </main>
      <LandingFooter />
    </div>
  );
};

export default Index;
