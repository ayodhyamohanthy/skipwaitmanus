// @vitest-environment jsdom
// ASK-link-typed-words (D-1230): the install bar's page watcher must never run inside the event it watches.
// Its document-capture `input` listener runs before React handles the same keystroke. In a real browser a state
// update scheduled there is flushed in the microtask between the two listeners, together with any start-up render
// still pending, which re-renders a controlled field with its old value: the typed text is lost and React's
// onChange never fires. e2e/typed-field-pending-work.e2e.ts proves that in Chromium; this pins the contract.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePageRefresh } from "./installSupport";

function Watcher({ refresh, enabled = true }: { refresh: () => void; enabled?: boolean }) {
  usePageRefresh(refresh, enabled);
  return null;
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0));

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("usePageRefresh", () => {
  it("has not refreshed when an input event reaches the field's own handlers, and refreshes once afterwards", async () => {
    const refresh = vi.fn();
    render(<Watcher refresh={refresh} />);
    await nextTask();
    refresh.mockClear();
    const field = document.createElement("input");
    document.body.append(field);
    // Stands in for React's own listener, which runs after every capture-phase listener on the way down.
    const seenByField: number[] = [];
    field.addEventListener("input", () => seenByField.push(refresh.mock.calls.length));
    field.addEventListener("change", () => seenByField.push(refresh.mock.calls.length));

    field.value = "https://careers.acme.example/jobs/42";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));

    expect(seenByField, "refresh ran inside the event, before the field's handlers").toEqual([0, 0]);
    expect(refresh).not.toHaveBeenCalled();
    await nextTask();
    expect(refresh, "one refresh for the burst, on the next task").toHaveBeenCalledTimes(1);
  });

  it("coalesces a burst of page events into one refresh and still refreshes on each later burst", async () => {
    const refresh = vi.fn();
    render(<Watcher refresh={refresh} />);
    await nextTask();
    refresh.mockClear();

    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("resize"));
    document.dispatchEvent(new Event("submit", { bubbles: true }));
    expect(refresh).not.toHaveBeenCalled();
    await nextTask();
    expect(refresh).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("popstate"));
    await nextTask();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("calls the latest refresh, and none after unmount or while disabled", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = render(<Watcher refresh={first} />);
    view.rerender(<Watcher refresh={second} />);
    window.dispatchEvent(new Event("scroll"));
    await nextTask();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("scroll"));
    view.unmount();
    await nextTask();
    expect(second, "a refresh queued before unmount is cancelled").toHaveBeenCalledTimes(1);

    const off = vi.fn();
    render(<Watcher refresh={off} enabled={false} />);
    window.dispatchEvent(new Event("scroll"));
    document.dispatchEvent(new Event("input", { bubbles: true }));
    await nextTask();
    expect(off).not.toHaveBeenCalled();
  });
});
