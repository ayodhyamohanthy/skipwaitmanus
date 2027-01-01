// CI-clock-forecast: optional Date shift for the scheduled forecast workflow.
//
// Loaded with NODE_OPTIONS="--require ./scripts/clockForecast.cjs" and
// CLOCK_FORECAST_SHIFT_MS set (for example 86400000 for +1 day), this moves the
// clock forward so a test that compares a fixed date with the real clock fails
// tomorrow instead of on main. Absent, zero, non-integer or non-finite values
// leave Date exactly as it is. Nothing else on globalThis changes.
"use strict";

const raw = process.env.CLOCK_FORECAST_SHIFT_MS;
const shift = raw === undefined || raw === "" ? 0 : Number(raw);

if (Number.isFinite(shift) && Number.isInteger(shift) && shift !== 0) {
  const RealDate = Date;
  const realNow = RealDate.now;
  // One stable shifted reader. Reading Date.now returns this same function, so a test that saves it
  // and assigns it back (`const before = Date.now; ...; Date.now = before`) restores the shifted clock.
  const shiftedNow = () => realNow.call(RealDate) + shift;

  const ForecastDate = new Proxy(RealDate, {
    // Date() called without new returns the shifted time's string.
    apply(target) {
      return new target(shiftedNow()).toString();
    },
    // new Date() with no arguments reads the shifted clock; every explicit
    // argument, including one value or year/month/day components, is unchanged.
    // Like a real Date, new Date() ignores a replaced Date.now (#7988).
    construct(target, args, newTarget) {
      const shiftedArgs = args.length === 0 ? [shiftedNow()] : args;
      return Reflect.construct(target, shiftedArgs, newTarget);
    },
    // vi.spyOn reads `now` through its descriptor and keeps that value as the spy's call-through, so
    // the descriptor reports the shifted clock too. Date.now is configurable, so a different value is a
    // compatible report; restoring the spy then writes shiftedNow back, which `get` also passes through.
    getOwnPropertyDescriptor(target, prop) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, prop);
      if (prop === "now" && descriptor && descriptor.value === realNow) return { ...descriptor, value: shiftedNow };
      return descriptor;
    },
    get(target, prop, receiver) {
      if (prop === "now") {
        // #7988: vi.spyOn(Date, "now").mockReturnValue(T) replaces `now` on the real Date. A pinned
        // clock is the test's own clock: return it unchanged instead of adding the shift on top.
        const current = Reflect.get(target, prop, receiver);
        return current === realNow || current === shiftedNow ? shiftedNow : current;
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  globalThis.Date = ForecastDate;
}
