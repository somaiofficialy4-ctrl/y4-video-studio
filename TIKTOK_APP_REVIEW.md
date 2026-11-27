# TikTok Desktop Login and App Review

Y4 uses Desktop Login Kit for explicit consent and Display API for read-only owner analytics. The three requested scopes are:

| Scope | What to show in the demo |
| --- | --- |
| `user.info.basic` | The profile display name of the authorized account |
| `user.info.stats` | Followers, following, likes received, and public video count |
| `video.list` | Recent public videos and available views, likes, comments, and shares |

TikTok can omit values or return fewer than 20 videos. The dashboard marks missing metrics and labels these numbers as provider observations. Display API video counts are cumulative. No posting scopes are requested.

## Configure the Sandbox

1. In TikTok for Developers, open **Manage apps**, select the Y4 app, switch to **Sandbox**, and create or select an environment. In the Sandbox configuration, enable the desktop platform, **Login Kit**, and **Display API**. Verify all three scopes in the Sandbox even if they are configured in the Production draft.
2. In the desktop Login Kit configuration, register this exact URI, including the trailing slash. Y4 binds an ephemeral port on IPv4 loopback. The GitHub Pages site is the official product and policy website.

   ```text
   http://127.0.0.1:*/tiktok/callback/
   ```

3. Apply the changes. Under Sandbox settings and **Target users**, add an authorized account you control. Use an account with at least one genuine public video you can show in a review recording. Let the account appear in the target-user list before testing.
4. Copy the **Sandbox client key** and run this from the Y4 checkout. Paste the **Sandbox client secret** into the native hidden prompt. The operator runs the broker separately in a private Linux desktop session where the operator controls the secret. Keep the terminal open.

   ```sh
   npm run tiktok:broker -- sandbox YOUR_SANDBOX_CLIENT_KEY
   ```

5. Launch Y4 normally (`npm start` from the checkout) and open **Growth & Analytics → Platform → TikTok**. Select **Check broker** if needed and confirm it says **Sandbox is ready**. Click **Connect with TikTok** and approve the three scopes in the system browser while signed into the Sandbox target account. Return to Y4, select that account, and click **Fetch TikTok analytics**.
6. Compare the displayed profile and returned metrics with the authorized TikTok account. Test **Revoke and disconnect** while the broker is available. **Disconnect locally** is also available offline. For that option revoke the remaining access in TikTok's connected-app settings when desired.

The word Sandbox in Y4 shows the operator-selected broker mode. Use the credentials from the actual TikTok Sandbox, not credentials from the Production draft. Native OAuth grants are isolated from the existing approved access-token fallback and other providers. Grants in this flow are bound to the actual client key, environment and TikTok Open ID. Token refresh takes place on an authorized fetch when needed. Rotated grants are saved in the OS-backed credential store. Live provider results stay in the view.

The broker uses a user-only Unix socket and holds the secret in memory. It is intended for an operator-controlled development or review session. For distribution to machines whose users are outside the trusted operator group, use a separately hosted confidential service under your control before enabling that authorization route. Never bundle a shared client secret or send it by chat.

[Sandbox setup](https://developers.tiktok.com/docs/en/add-a-sandbox) · [Desktop Login Kit](https://developers.tiktok.com/docs/en/login-kit-desktop) · [Display API](https://developers.tiktok.com/docs/en/display-api-overview)

## Record a genuine review video

Use OBS Studio. The capture should show the real Sandbox consent and the real values returned by the integration. TikTok asks first-time applicants to demonstrate the complete flow in Sandbox and limits each uploaded clip to 50 MB.

1. Prepare a separate desktop or recordable workspace and a browser already signed into the authorized target account. Close account settings, developer credentials, messaging and notifications. Start the broker before recording so the client secret prompt and clipboard are out of frame.
2. In OBS, add a Display Capture for the app and browser handoff. Set 1280 × 720 or 1440 × 900 output and 25 or 30 FPS, and record to MKV. Keep UI text large enough to read. Test that OBS sees both windows before starting the review take.
3. Start on the Y4 desktop window. Show **Growth & Analytics → TikTok**, the Sandbox broker indicator, and the **Connect with TikTok** action. Show the browser consent screen and approval, then return to the connected account. Keep credentials, sign-in codes, other users' data, and callback query strings off-screen.
4. Click **Fetch TikTok analytics**. Show the authorized profile and all four account totals, then the recent public video table and its engagement metrics. If a scope or data is missing, correct the Sandbox setup and record again. Preserve genuine returned values, including real zeros.
5. Show **Revoke and disconnect** and the cleared selection. Stop OBS. Replay the recording and confirm that the authorization, data display and disconnection are legible.
6. Encode the actual recording using the included local helper, then play the final file before upload. It uses FFmpeg and FFprobe to produce and check a H.264 MP4 strictly below 50,000,000 bytes. It refuses an existing output file.

   ```sh
   python3 scripts/tiktok-review-video.py "$HOME/Videos/Y4-Sandbox-Review.mkv" "$HOME/Downloads/Y4-TikTok-App-Review.mp4"
   ```

7. Submit the clip and the scope explanations in TikTok Developer Portal when ready. Keep the verified GitHub Pages legal URLs. Before review, update the public privacy and data deletion descriptions to cover the newly added desktop authorization, refresh and revocation flow.

[App Review Guidelines](https://developers.tiktok.com/docs/en/app-review-guidelines)

## Diagnose an authorization failure

If the browser says authorization was received but Y4 reports a rejection, check the broker terminal for the `TikTok rejected a broker request` line. Restart the broker after updating Y4 and complete fresh browser consent to capture a new attempt. The diagnostic includes the operation, upstream HTTP status, a recognized TikTok error code, and a parameter hint when one can be recognized. Share only this diagnostic line. OAuth codes, PKCE verifiers, tokens, client credentials, callback URLs, and provider response text must stay private.

Y4 uses the same actual loopback URI, including port and trailing slash, for browser authorization and token exchange. The verifier used in the exchange is the one that produced the hex SHA-256 challenge. A successful token response is separately checked for the granted scopes before Y4 reads the profile. The broker's exchange diagnostic is distinct from a profile or video API error displayed in Y4.
