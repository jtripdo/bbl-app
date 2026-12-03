# Setting this app up for a new business

Everything that makes the app *this* business's lives in **`brand.json`**: name, tagline, Instagram handle, website, email, phone, address, map link, time zone, brand colors, Firebase project and Square locations.

`email` is the address shown everywhere and, once its domain is verified in Brevo (Website page → Email address), the address emails are sent from. `emailSend` is the already-verified address emails go out from until then. `teamEmail` is an owner's own mailbox for internal emails (daily report, copies of vendor orders), since the business address feeds the app's Inbox.

Pages and server files hold placeholders like `{{brand.name}}`. They're filled in when the site or functions are published:
- **Website:** `.github/scripts/stamp.js`, run by the "Deploy website" workflow.
- **Functions:** `.github/scripts/brand.js functions`, run by the "Deploy kitchen display functions" workflow.

## Steps for a new client

1. **Copy the code.** Make a new GitHub repo from this one, one repo per client.
2. **Firebase.** Create a Firebase project (Blaze plan) and turn on Firestore, Authentication (email link) and Cloud Messaging. Under Project settings → Your apps, add a web app, then copy its `projectId`, `apiKey`, `messagingSenderId` and `appId` into `brand.json` → `firebase`.
3. **Square.** In the client's Square account, copy their location IDs into `brand.json` → `square`:
   - `counterLocation`: their main counter.
   - `popupsLocation`: their pop-up / events location.
4. **Business details.** Fill in the rest of `brand.json`, including the phone number in all four formats, `mapsUrl` (their Google Maps share link) and `timezone` (for example `America/Chicago`).
5. **Logos and images.** Replace `logo.png`, `logo-ink.png`, `logo-dark.png`, `og.png` and the icons, keeping the same file names. Also remake `qr-order.png` and `qr-rewards.png` (menu board QR codes) so they point to the new domain's `order.html` and `rewards.html`.
6. **GitHub secrets** (repo Settings → Secrets → Actions):
   - Firebase: `FIREBASE_SERVICE_ACCOUNT`, `FIREBASE_PROJECT_ID`
   - Square: `SQUARE_ACCESS_TOKEN`, `SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_WEBHOOK_URL`
   - Email and address: `BREVO_API_KEY`, `BUSINESS_ADDRESS`
   - Optional:
     - Instagram via Facebook: `FB_APP_ID`, `FB_APP_SECRET`
     - Instagram login: `IG_APP_ID`, `IG_APP_SECRET`
     - Google Business Profile: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
7. **Domain.** In the GitHub repo, go to Settings → Pages and set the custom domain to the one in `brand.json` → `domain`. Add the DNS records the domain's host asks for.
8. **Publish.** Run all three deploy workflows: website, functions and rules.
9. **Wording.** Run `node .github/scripts/brand-check.js` to list lines that still mention the old business (menu, city, story, catering copy), and rewrite them for the client.
10. **First login.** The owner signs in to `app.html` and fills in the menu, catering packages, specials and team in the app.

## Previewing locally

Files in the repo hold placeholders, so build first and serve the built folder:

```
mkdir -p /tmp/site && find . -maxdepth 1 -type f ! -name '.*' ! -name '*.md' ! -name 'brand.json' -exec cp {} /tmp/site/ \;
node .github/scripts/stamp.js /tmp/site dev
cd /tmp/site && python3 -m http.server 8767
```
