// PERF-phone-budget-2500 (issue 2239): the install switch lives in its own tiny module so main.tsx
// can read it without pulling InstallPrompt, installSupport and the install sheet into the entry.
export const MOBILE_INSTALL_PROMPT = true;
