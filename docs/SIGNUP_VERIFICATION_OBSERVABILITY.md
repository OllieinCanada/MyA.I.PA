# Signup human-verification diagnostics

Google reCAPTCHA and Cloudflare Turnstile now have separate browser event histories in the authenticated signup tracker. Existing signup stall warnings include one plain-language line per enabled check and the most recent retained failure, even after recovery.

Examples:

- **Google:** The widget loaded; completion has not been observed.
- **Cloudflare:** The widget reported that its verification proof expired.
- **Cloudflare, code 110200:** The website domain is not authorized for its verification key.
- **Google:** The widget reported an error; the underlying cause may be unknown.

The distinction matters: absence of a completion event does not prove that the visitor ignored the checkbox, and a generic provider error does not establish its underlying cause. A browser completion means that a proof arrived in the browser, not that the backend accepted it. The backend continues independently verifying every required proof; these diagnostic events do not change admission or bypass either check.

## What is retained

Each enabled provider records loading, widget readiness, challenge interaction, proof completion, expiry, widget/script/configuration errors, load or challenge timeouts, and widget closure. Event IDs deduplicate repeated snapshots. The server merges retained events across refreshes of the same draft capability. Browser event times and the server's last-received time are identified separately.

The existing protected, revision-fenced draft store retains at most 8 events per provider for 24 hours. Older omitted events are marked as partial history. Records from older clients remain explicitly unobserved, with no invented provider diagnosis. Neither tokens, provider secrets, arbitrary callback/exception text, nor browser fingerprints enter the diagnostic payload. Only six-digit Cloudflare widget error codes are retained. Documented code explanations come from:

https://developers.cloudflare.com/turnstile/troubleshooting/client-side-errors/error-codes/

This cannot reconstruct events missing from historical drafts, and events lost before the browser sends them remain unobserved. Browser observations remain client-reported metadata, not trusted identity, backend admission results, or proof of customer intent.

## Repeatable tests

```
npm run test:signup-form-observation
CI=true npm test -- --watchAll=false --runInBand Signup.verificationTracking Signup.intuitiveFlow LiveSignupTracker
npm run test:signup-form-observation:browser
```

The component tests exercise real Google/Cloudflare callback handlers with inert widgets: one unfinished check, both completed, each provider expiring, independent provider errors, script loading failure, widget load timeout, late recovery and render exceptions. Persistence tests cover restart, refresh, duplicate and stale snapshots, invalid metadata, bounded full-journey storage, and the Telegram stall message.

The browser rehearsal runs the actual signup component through local HTTP observation routes, checks the saved admin report on desktop and mobile, and writes `diagnostics/signup-form-observation-phase-b/verification-provider-browser-report.json` plus report screenshots. It blocks external provider traffic and signup submissions. These are controlled failure simulations, not live CAPTCHA or Telegram-delivery tests.

Deploy the backend and frontend together (or backend first) so the optional metadata field is accepted before new browsers send it. No database schema migration or production provider setting change is required.
