# native-shell

Capacitor wrapper for the iOS/Android apps. No app logic lives here — it's a thin native shell that loads the deployed `apps/mobile` Next.js app over HTTPS (see `capacitor.config.ts` and the "Native iOS/Android App" plan in `project.md` for why remote-URL loading was chosen over a bundled static export).

## iOS setup

The iOS platform project is checked in under `ios/`. The wrapper defaults to
the stable custom domain below. Set `CAPACITOR_SERVER_URL` only when switching
to another preview or production deployment:

```bash
npm run sync:ios
npm run open:ios
```

The config defaults to `https://app.dodgydeal.co.nz`. Set
`CAPACITOR_SERVER_URL` when switching to a different preview or production
deployment. It rejects placeholder domains and non-HTTPS URLs so a build
cannot be produced that hangs on the launch splash waiting for a site that
does not exist.

In Xcode, select the `App` target and set your Apple Developer Team under
Signing & Capabilities. Update the bundle identifier if `nz.dodgydeals.app`
is not the identifier registered in your Apple Developer account. Then choose
`Product > Archive`, validate the archive, and upload it to App Store Connect
for TestFlight.

Native Apple sign-in is handled by the iOS AuthenticationServices bridge. The
Apple provider in the Accounts Supabase project must list the web Services ID
first (`nz.dodgydeals.web`) and the iOS Bundle ID second (`nz.dodgydeals.app`).
The OAuth secret remains in Supabase for the hosted web flow and is not shipped
in this app. The native flow exchanges Apple's identity token with Supabase
using a one-time nonce, then resumes the web app's existing demographic
onboarding screen.

After changing native dependencies or the iOS capability, run:

```bash
npm run sync:ios
npm run open:ios
```

Do not set the production `NEXT_PUBLIC_AUTH_REDIRECT_URL` to `localhost`.
Native Apple sign-in does not use a browser redirect; browser OAuth continues
to use the Supabase callback and the hosted app's allow-listed URL.

The iOS deployment target is iOS 15.0 or later to meet App Store Connect's
current upload requirements.

## One-off support tips

The Support Dodgy Deal page uses three **Consumable** In-App Purchases. Create
these in App Store Connect under Monetization > In-App Purchases before
releasing the page. Keep their product IDs exactly as listed here and set
their NZ storefront prices to the corresponding amounts:

| Product ID | Suggested display name | NZ price |
| --- | --- | --- |
| `nz.dodgydeals.support.small` | Small tip | NZ$5 |
| `nz.dodgydeals.support.medium` | Medium tip | NZ$10 |
| `nz.dodgydeals.support.large` | Big tip | NZ$20 |

Describe each as an optional, one-off tip that unlocks no app features.
StoreKit supplies the actual storefront price shown in the app. The tip bridge
is native code, so the iOS archive must include the updated
`DodgySubscriptionsPlugin.swift`; a web deployment alone cannot enable it in
an older installed build. Apple requires the first consumable In-App Purchase
submission to accompany a new app version. Test each product, cancellation,
and repeat purchase in StoreKit or TestFlight before release.

## Remaining release polish

- The iOS launch storyboard shows the static Dodgy Deal logo-and-text lockup
  on the paper-colour background while the WebView starts. The one-time
  branded small-to-large, glance-left, wink, and fade-out sequence in
  `apps/mobile/src/components/LaunchSplash.tsx` follows it once the WebView
  loads. The lockup source remains available at
  `branding/dodgy-deal-splash.svg`.
- Native plugins are declared in `package.json` (status bar, splash screen,
  haptics, share, app); the splash configuration is now wired to hand off to
  the web animation automatically.
- Barcode scanning plugin isn't added yet — the Stitch design has a "Scan Barcode" entry point (S4, S8) that will need `@capacitor/barcode-scanning` or similar once that screen is built.

## Commands (once platforms are added)

```
npm run sync:ios     # sync web assets + config into the iOS project
npm run open:ios      # open the Xcode project
npm run open:android  # open the Android Studio project
```
