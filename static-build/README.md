# Customer Onboarding portal: static build

A static HTML copy of the Experience Cloud portal (`../onboarding/s/`), built from the **same LWC source**
in `force-app/main/default/lwc`. Nothing is copied or rewritten: `src/modules/c` is a symlink to that
folder, and LWC OSS compiles it. The test data, scenarios and behaviour are the same as in the org.

### The two-stage journey

- **Stage 1 · Application & payment** - set up, company information (with the proposed names), activities,
  officers, ownership and UBO, review, and payment (NER fee). The Authority approves one proposed name and reserves it
  when it approves Stage 1. There is no separate name-reservation request.
- **Stage 2 · Documents** - opens after Stage 1 is approved (status `Documents required`): document generation (sign,
  notarise, upload, optional notarisation request), supporting documents, then submit Stage 2. The Authority approves
  Stage 2 and issues the licence.
- **Corrections** - in either stage the officer console (`?view=officer`) can return a whole section, single fields,
  single documents, or one record of a multi-record section. The applicant sees only those items open.

## Build

```bash
cd static-build
npm install          # first time only
npm run build        # → dist/  (index.html, app.js, assets/)
npm run serve        # optional → http://localhost:8080
```

You can also open `dist/index.html` directly from disk, or upload `dist/` to any static host
(GitHub Pages, Netlify, S3, an intranet share).

Rebuild after every portal change. `npm run watch` rebuilds on save.

## URL options

| Parameter | Example | Effect |
|---|---|---|
| `scenario` | `?scenario=correction` | Start in a predefined state (same keys as the Scenario switcher, listed below) |
| `view` | `?view=application` | Open a view directly (`home`, `application`, `officer`, …) |
| `default` | `?default=review` | The starting scenario for a new visitor (the `defaultScenario` property in Experience Builder) |
| `hideSwitcher` | `?hideSwitcher=1` | Hide the header's Scenario selector |

Scenarios: `draft`, `ready`, `review`, `correction`, `resubmitted`, `payment`, `verification` (Stage 1, the last two
for an additional fee during the review); `stage2`, `stage2Review`, `stage2Correction` (Stage 2); `approved` (licence issued).

State is kept in `sessionStorage` for each browser tab, as in the org. Use the Scenario switcher or a new tab to start over.

## How it maps to Salesforce

| On the platform | Static build |
|---|---|
| `@salesforce/resourceUrl/onboardingAssets` | `./assets` (copied from `staticresources/onboardingAssets` at build time) |
| `lightning/platformResourceLoader` `loadStyle` | `src/platform.js` (adds a `<link>`; reuses the one in `index.html`) |
| Aura site, synthetic shadow DOM | `@lwc/synthetic-shadow`, so the global `portal.css` styles components the same way |
| Experience Builder properties | `src/main.js` (URL options above) |
| Journey from custom metadata (`OnbJourneyService`) | `lwc/onbServiceConfig/journeySeed.js`, a copy generated from the same metadata |

If a component later imports another `lightning/*` or `@salesforce/*` module, the build stops with a
message naming it. Add a stand-in in `rollup.config.js` / `src/platform.js`.

### The journey copy

Signed-in applicants and the Authority's review screen load the journey (steps, sections, fields, options,
documents, fees, activity catalogue) from custom metadata through `OnbJourneyService`. The static build has no
Salesforce data, so it uses `journeySeed.js`. After changing the metadata and deploying it, refresh the copy:

```sh
node scripts/onb/pull-journey.mjs --check   # differences only, writes nothing
node scripts/onb/pull-journey.mjs           # rewrites journeySeed.js from the org
```

