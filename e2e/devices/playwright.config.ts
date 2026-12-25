// QA-device-cloud: the config the provider's Node SDK finds on its own.
//
// browserstack-node-sdk 1.81.12 resolves the Playwright config itself: given `-c e2e/devices/playwright.android.config.ts`
// it parses no config (`parsedConfig=[]`) and then throws in isTypescriptProject with "The path argument must be of type
// string. Received undefined" (run 51241873623), leaving the process alive until it is killed. Run from this directory
// with no `-c`, the SDK finds this file, and the Android config is still the one source of truth.
import android from "./playwright.android.config";

// The SDK runs second. Playwright clears outputDir on startup, so keep the iOS viewport
// captures in .results and give Android its own subdirectory in the same upload.
export default { ...android, outputDir: `${android.outputDir}/android` };
