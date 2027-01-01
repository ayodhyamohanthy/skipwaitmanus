// ASK-link-typed-words (D-1230): a page shaped like /ask during start-up, for e2e/typed-field-pending-work.e2e.ts.
// A controlled job-link field, the real install-bar page watcher (usePageRefresh) with InstallBar's own kind of
// refresh (functional updates that keep the current value), and a hook that queues the work a page start-up does:
// a re-render of the form and one of the watcher's component, both waiting while the main thread is still busy.
// Bundled with esbuild by the test and served to Chromium; it never ships in the app.
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { usePageRefresh } from "../../client/src/components/install/installSupport";

declare global {
  interface Window {
    __queueStartupWork?: (busyMs: number) => void;
    __kickForm?: () => void;
    __kickWatcher?: () => void;
  }
}

function Watcher() {
  const [blocked, setBlocked] = useState(false);
  const [seen, setSeen] = useState(0);
  const [ready, setReady] = useState(false);
  window.__kickWatcher = () => setSeen(count => count + 1);
  // Like InstallBar's refresh: each update keeps the current value, so it schedules work only while this
  // component already has an update waiting.
  const refresh = useCallback(() => { setBlocked(current => current); }, []);
  usePageRefresh(refresh, true);
  useEffect(() => { setReady(true); }, []);
  return <div data-testid={ready ? "watcher-ready" : undefined} data-blocked={String(blocked)} data-seen={seen} />;
}

function Form() {
  const [url, setUrl] = useState("");
  const [loaded, setLoaded] = useState(0);
  window.__kickForm = () => setLoaded(count => count + 1);
  return (
    <form onSubmit={event => event.preventDefault()}>
      <label htmlFor="job-link">Job link</label>
      <input id="job-link" type="url" value={url} onChange={event => setUrl(event.target.value)} />
      <output data-testid="typed-state">{url}</output>
      <p data-loaded={loaded}>Start-up data {loaded}</p>
    </form>
  );
}

window.__queueStartupWork = (busyMs: number) => {
  setTimeout(() => {
    // Data landing outside any event: both updates wait for React's next scheduled task.
    window.__kickForm?.();
    window.__kickWatcher?.();
    const end = performance.now() + busyMs;
    while (performance.now() < end) {
      // A busy main thread (parsing, layout, another component) while the person types.
    }
  }, 0);
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<><Watcher /><Form /></>);
