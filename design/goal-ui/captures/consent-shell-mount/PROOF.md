# CONSENT-shell-mount captures

Fictional local fixtures over the built bundle (`pnpm build`); every API response is mocked in the
script, every external request is blocked and no account, provider or production write happens.

Reproduce:

```sh
pnpm build
env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 node design/goal-ui/captures/consent-shell-mount/capture.mjs
```

What it proves:

- 27 full-page captures at 1280x900, 390x844 and 320x568 of `/`, `/explore`, `/ask`, `/plans`,
  `/requests`, `/billing`, `/sign-in`, `/r/:token` and a job page (`/jobs/9401-senior-backend-engineer`),
  each with `skipwait:cookie-consent` unset (a first visit).
- Every route renders exactly one visible `[data-cookie-consent]` notice, the landing and `/explore`
  included, with zero horizontal overflow.
- At 390 on `/ask`, the notice's available choice stores `skipwait:cookie-consent=essential`,
  dismisses the notice, and a reload does not bring it back.

`capture-manifest.json` records each capture's notice count, label, place, box, hash and any
unmocked API or page/console errors (all empty). The local bundle has no analytics project id built
in, so it shows the single-choice "Cookie notice" copy; the two-choice "Cookie choices" copy and
both choices are covered by the component tests and the live readback after deploy.
