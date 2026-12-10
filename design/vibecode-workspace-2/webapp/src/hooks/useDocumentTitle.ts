import { useEffect } from "react";

/** Sets the tab's title while a page is shown. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
