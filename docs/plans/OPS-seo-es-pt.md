# OPS-seo-es-pt-1: Spanish and Portuguese (Brazil) guides

Dec 7 2026, from the language-rollout brief (order: Hindi done, then Spanish and Portuguese). Same pattern as the Hindi guides (`OPS-seo-hi-1`): translated pages under a locale prefix, reciprocal hreflang with `x-default`, `<html lang>`, sitemap and llms.txt entries, English twin linked both ways.

## Scope
Two guides per locale, twins of the same English pages the Hindi guides mirror:
- `/es/como-pedir-un-referido` -> twin `/how-to-ask-for-a-referral`
- `/es/elegir-plataforma-de-referidos` -> twin `/choosing-a-job-referral-platform`
- `/pt-br/como-pedir-uma-indicacao` -> twin `/how-to-ask-for-a-referral`
- `/pt-br/como-escolher-plataforma-de-indicacoes` -> twin `/choosing-a-job-referral-platform`

## Rules
- Same verified facts as the English twins; no new claims, no numbers the repo does not produce, no competitor names, no outcome promises.
- Fixed glossary per locale (brand `skipwait.me` never translated; one consistent word for "referral": es `referido`, pt-BR `indicacao`).
- Copy rules carry over: D-063 (full credit rule stays in FAQ copy), D-365 (no owner name), meta descriptions 160 chars max.
- Translations are model-drafted; the independent reviewer does a native-level pass on the copy before merge. The language `reviewed` flags in `shared/languages.ts` stay false (this row adds no registry entries; catalogue visibility is untouched).
- hreflang codes: `es`, `pt-BR`; URLs use the lowercase prefix `/pt-br`. No IP redirect; every visitor gets the URL they asked for.
- Guides live in `guidesEs.ts` / `guidesPtBr.ts`, kept out of GUIDES like the Hindi ones (GUIDES drives English-only rules and tests).
- Prerender writes nested `es/*.html` and `pt-br/*.html`; each new page gets 3+ inbound links (orphan test); route-count tests that hard-code counts are bumped in the same PR.
