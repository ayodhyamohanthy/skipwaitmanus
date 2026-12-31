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

  const ForecastDate = new Proxy(RealDate, {
    // Date() called without new returns the shifted time's string.
    apply(target) {
      return new target(target.now() + shift).toString();
    },
    // new Date() with no arguments reads the shifted clock; every explicit
    // argument, including one value or year/month/day components, is unchanged.
    construct(target, args, newTarget) {
      const shiftedArgs = args.length === 0 ? [target.now() + shift] : args;
      return Reflect.construct(target, shiftedArgs, newTarget);
    },
    get(target, prop, receiver) {
      if (prop === "now") return () => target.now() + shift;
      return Reflect.get(target, prop, receiver);
    },
  });

  globalThis.Date = ForecastDate;
}
