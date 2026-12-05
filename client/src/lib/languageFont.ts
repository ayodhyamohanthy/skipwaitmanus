import type { LanguageCode } from "../../../shared/languages";
import { captureClientError } from "./sentry";

let hindiFont: Promise<void> | undefined;

/** Optional typography must never delay or fail the active language's text. */
export function loadLanguageFont(code: LanguageCode): Promise<void> {
  if (code !== "hi") return Promise.resolve();
  if (!hindiFont) {
    hindiFont = Promise.all([
      import("@fontsource/noto-sans-devanagari/400.css"),
      import("@fontsource/noto-sans-devanagari/500.css"),
      import("@fontsource/noto-sans-devanagari/600.css"),
      import("./languageFontHindi.css"),
    ]).then(() => {}).catch(() => {
      hindiFont = undefined;
      // Import errors can include page URLs. Report only a closed error code.
      try {
        captureClientError(new Error("language_font_load_failed"), {
          source: "language-font",
          language: "hi",
        });
      } catch {
        // A telemetry failure must not turn an optional font into a rejection.
      }
    });
  }
  return hindiFont;
}
