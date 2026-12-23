# Harper app

The phone app shows `https://matchharper.com/career` in a WebView. The web page
does the product; the app does only what a WebView cannot.

| What the page asks (`src/lib/harperApp.ts`) | What the app does (`App.tsx`) |
| --- | --- |
| Google sign-in, Gmail and Google Calendar connection | Opens Google in the phone's sign-in browser. The return page carries `app_handoff=1`, so `_document.tsx` sends it to `harper://open?url=…` and the app loads it in the WebView. |
| Saving a file (resume PDF, Markdown, attachment) | Writes it to the cache and opens the share sheet. |
| Push token | Asks for notification permission and returns the Expo push token. |
| — | Reports open/closed (`app_state`), opens non-Harper links in the in-app browser, maps Android back to page back, opens the page of a tapped notification. |

The page recognizes the app by `HarperApp/<version>` at the end of the user agent.

## Push notifications

`useHarperAppDevice` registers the token and reports whether the app is open
(every minute while open, once on going to the background). The per-minute
`/api/internal/email/dispatch` cron calls `dispatchCareerAppPushes`, which sends
each closed app the latest Harper chat message that came after it was last open
(`claim_career_app_pushes_v1`). Nothing is sent while the app is open.

## Before the first store build

- `npx eas-cli@latest init` to create the EAS project. Without its `projectId` the app gets no push token and runs without notifications.
- Confirm `ios.bundleIdentifier` / `android.package` (`com.matchharper.harper`) and replace the template icons in `assets/`.
- Apply `supabase/migrations/20261221120000_career_app_push.sql` before deploying the web code that calls it.
- Links in Harper's emails open the app only after universal links are set up (`apple-app-site-association`, `assetlinks.json`, needs the Apple Team ID and the Android signing fingerprint).

## Local run

Expo SDK 58 needs Xcode 26 (Swift 6.2) for iOS builds.

```bash
echo 'EXPO_PUBLIC_HARPER_URL=http://localhost:3000' > .env.local   # optional: point at the local web
npx expo run:ios
```
