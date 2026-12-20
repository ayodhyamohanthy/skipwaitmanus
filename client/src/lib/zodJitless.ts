// BUG-3042: on its first object parse, Zod 4 probes `new Function("")` to decide whether it may
// compile fast parsers. skipwait.me's policy has no 'unsafe-eval', so the browser refuses the probe
// and posts a CSP report on every page view (`script-src` blocked `eval`, D-100.csp-report): one
// extra request per page that tells us nothing, and that any deploy blip turns into a failed live
// check. Jitless parsing never calls the Function constructor. main.tsx imports this module first,
// before any other module can parse.
// PERF-phone-budget-2500 (issue 2239): import only the core `config` function, not the `z` namespace,
// so the entry bundle does not carry every Zod schema; route chunks that parse import Zod themselves.
import { config } from "zod/v4/core";

config({ jitless: true });
