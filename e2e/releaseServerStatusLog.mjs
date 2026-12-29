// GATE-e2e-journeys: the journey's own server answers 5xx that the browser never reports. Playwright emits no
// response event for a request whose page closes before the response lands (measured: a page closed with a request
// in flight produced no response and no requestfailed event), and the release server writes no access line of its
// own, so neither the browser nor server.output() could name such a 5xx. This preload runs only in the child the
// journey spawns (node --import), records every response the server finishes at 5xx as one stdout line carrying the
// status, method and path, and changes nothing else: the response itself is untouched.
import { ServerResponse } from "node:http";

const PREFIX = "[e2e-status] ";
const originalEnd = ServerResponse.prototype.end;

ServerResponse.prototype.end = function patchedEnd(...args) {
  try {
    if (!this.__e2eStatusLogged && this.statusCode >= 500) {
      this.__e2eStatusLogged = true;
      const request = this.req;
      process.stdout.write(`${PREFIX}${this.statusCode} ${request?.method ?? "?"} ${request?.url ?? "?"}\n`);
    }
  } catch { /* a log line never breaks the response */ }
  return originalEnd.apply(this, args);
};
