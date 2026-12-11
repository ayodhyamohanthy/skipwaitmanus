import { forwardRef, type AnchorHTMLAttributes, type MouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import { copy } from "@/lib/copy";
import { openRequestForm, requestFormUrl, type HandedLink } from "@/lib/skipwait";

/**
 * A link to the live request form for one job link. It is a real link (so it
 * can be read, copied and opened any way a person likes), and on a plain tap
 * it opens the form itself, because only then can the page tell when a browser
 * refuses the new tab. A refused tab is never a silent dead end: the person
 * lands on the front door with the link in place and a way to carry on.
 */
export const RequestFormLink = forwardRef<HTMLAnchorElement, Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "target" | "rel"> & { jobUrl: string }>(
  function RequestFormLink({ jobUrl, onClick, children, ...rest }, ref) {
    const navigate = useNavigate();

    const open = (event: MouseEvent<HTMLAnchorElement>) => {
      onClick?.(event);
      // A modified click (new window, new tab, download) is the browser's to handle.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (openRequestForm(jobUrl)) return;
      const state: HandedLink = { jobLink: jobUrl, refused: true };
      navigate("/", { state });
    };

    return (
      <a ref={ref} href={requestFormUrl(jobUrl)} target="_blank" rel="noopener" onClick={open} {...rest}>
        {children}
        <span className="sr-only">{copy.nav.newTab}</span>
      </a>
    );
  },
);
