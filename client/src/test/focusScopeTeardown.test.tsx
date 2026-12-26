// @vitest-environment jsdom
// FIX-unit-focusscope-teardown-timer (issue #5615, D-1287).
//
// @radix-ui/react-focus-scope@1.1.7 (`dist/index.mjs:89-99`) schedules a zero-delay
// unmount timer from the FocusScope cleanup effect:
//
//   setTimeout(() => {
//     const unmountEvent = new CustomEvent("focusScope.autoFocusOnUnmount", { bubbles: false, cancelable: true });
//     container.addEventListener("focusScope.autoFocusOnUnmount", onUnmountAutoFocus);
//     container.dispatchEvent(unmountEvent);
//     ...
//   }, 0);
//
// It reads `CustomEvent` from the global scope when the timer fires. If Vitest has already
// torn down the file's jsdom environment by then, `CustomEvent` is Node's class and jsdom's
// `dispatchEvent` refuses it:
//
//   TypeError: Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.
//
// The first test pins that ordering deterministically; the second leaves a Radix Dialog mounted
// so the file's afterEach cleanup unmounts it and arms the same zero-delay slot. The aroundAll
// hook runs after every afterAll hook (vitest.setup.ts's DOM-only drain is the last one) and
// before Vitest tears the jsdom environment down, so it proves the zero-delay timer fired while
// jsdom was alive. Without that drain no macrotask runs between afterEach and the end of the
// suite and the assertion fails deterministically.
import * as Dialog from "@radix-ui/react-dialog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, aroundAll, describe, expect, it, vi } from "vitest";

let probeArmed = false;
let pendingZeroDelayTimerFired = false;

aroundAll(async (runSuite) => {
  await runSuite();
  expect(pendingZeroDelayTimerFired).toBe(true);
});

afterEach(() => {
  cleanup();
  if (probeArmed) {
    probeArmed = false;
    // Armed in the same tick as FocusScope's unmount timer, at the same zero delay.
    setTimeout(() => {
      pendingZeroDelayTimerFired = true;
    }, 0);
  }
});

function openDialog(): void {
  render(
    <Dialog.Root open>
      <Dialog.Content aria-describedby={undefined}>
        <Dialog.Title>FocusScope teardown probe</Dialog.Title>
        <button type="button">Inside focus scope</button>
      </Dialog.Content>
    </Dialog.Root>,
  );
}

// After jsdom teardown the global `CustomEvent` is Node's, whose instances are not jsdom
// Events. Any constructor that produces a non-jsdom event object reproduces the same
// webidl brand check in jsdom's `dispatchEvent`.
class NonJsdomCustomEvent {
  readonly type: string;
  readonly bubbles = false;
  readonly cancelable = true;
  constructor(type: string, _init?: { bubbles?: boolean; cancelable?: boolean }) {
    this.type = type;
  }
}

describe("FocusScope unmount timer across jsdom teardown (issue #5615)", () => {
  it("dispatches the unmount event after jsdom's CustomEvent is gone and hits the #5615 TypeError", () => {
    openDialog();
    expect(screen.getByRole("dialog")).toBeTruthy();

    // FocusScope's unmount cleanup schedules its zero-delay timer when the dialog unmounts.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const jsdomCustomEvent = globalThis.CustomEvent;
    try {
      cleanup();
      // What Vitest's jsdom teardown leaves behind before the zero-delay timer fires.
      globalThis.CustomEvent = NonJsdomCustomEvent as unknown as typeof CustomEvent;
      expect(() => vi.runAllTimers()).toThrow(
        "Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.",
      );
    } finally {
      globalThis.CustomEvent = jsdomCustomEvent;
      vi.useRealTimers();
    }
  });

  it("drains the Radix FocusScope zero-delay unmount timer before jsdom teardown", () => {
    probeArmed = true;
    openDialog();
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Left mounted on purpose: afterEach cleanup unmounts it, which schedules FocusScope's
    // zero-delay unmount timer.
  });
});
