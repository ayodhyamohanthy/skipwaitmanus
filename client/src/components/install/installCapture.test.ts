// @vitest-environment jsdom
// Refs #5167: main.tsx captures beforeinstallprompt at boot so the lazy install UI can use it later. A route change
// remounts the More menu's install item (each page renders its own shell) before that UI has subscribed; the last
// subscriber leaving must not throw the browser's one event away, or no sheet, bar or menu item can install the app.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachInstallCapture, peekDeferredInstallPrompt, resetInstallCapture, subscribeInstallPrompt } from "./installCapture";

function phone() {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({ matches: !query.includes("display-mode"), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}
function browserOffersInstall(): Event {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  Object.defineProperties(event, { prompt: { value: vi.fn(async () => undefined) }, userChoice: { value: Promise.resolve({ outcome: "accepted" }) } });
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => { resetInstallCapture(); phone(); });
afterEach(() => { resetInstallCapture(); vi.unstubAllGlobals(); });

describe("the boot capture (main.tsx)", () => {
  it("keeps the browser's install event when the last subscriber leaves before the install UI mounts", () => {
    attachInstallCapture();
    const event = browserOffersInstall();
    expect(event.defaultPrevented, "held for later").toBe(true);
    const leave = subscribeInstallPrompt(() => undefined); // the More menu on /queue
    leave(); // the route changes to /conversation/:id and that shell unmounts
    expect(peekDeferredInstallPrompt()).toBe(event);
    const back = subscribeInstallPrompt(() => undefined); // the new page's More menu, then the lazy install UI
    expect(peekDeferredInstallPrompt()).toBe(event);
    back();
  });

  it("keeps listening with no subscriber, so an event the browser fires between pages is still held", () => {
    attachInstallCapture();
    subscribeInstallPrompt(() => undefined)();
    const event = browserOffersInstall();
    expect(event.defaultPrevented).toBe(true);
    expect(peekDeferredInstallPrompt()).toBe(event);
  });

  it("still forgets the event once the app is installed", () => {
    attachInstallCapture();
    browserOffersInstall();
    window.dispatchEvent(new Event("appinstalled"));
    expect(peekDeferredInstallPrompt()).toBeNull();
  });
});

describe("a capture opened only by subscribers (no boot capture)", () => {
  it("closes with its last subscriber, as before", () => {
    const leave = subscribeInstallPrompt(() => undefined);
    const event = browserOffersInstall();
    expect(peekDeferredInstallPrompt()).toBe(event);
    leave();
    expect(peekDeferredInstallPrompt()).toBeNull();
    expect(browserOffersInstall().defaultPrevented, "nothing is listening any more").toBe(false);
  });
});
