# Your domain, open sign-up and the iPhone app

Three pieces, in this order: point your domain at Render, get Supabase ready for anyone to sign up, then build the iPhone app in Xcode and send it to the App Store. Nothing secret goes in the repo at any step.

The app's domain is `maia.am`.

## 1. Point your GoDaddy domain at Render

**In Render** (your `life-in-design` service → **Settings** → **Custom Domains**):

1. **Add Custom Domain** → enter `maia.am`. Render adds `www.maia.am` for you and redirects one to the other.
2. Leave the page open: it shows the records it expects and a **Verify** button.

**In GoDaddy** (**My Products** → your domain → **DNS** → **DNS Records**):

| Type | Name | Value | What to do |
|---|---|---|---|
| A | `@` | `216.24.57.1` | Edit the existing `@` A record (GoDaddy's "Parked" one) to this value. Keep only one `@` A record. |
| CNAME | `www` | `life-in-design.onrender.com` | Edit the existing `www` CNAME (it usually points to `@`). |
| AAAA | `@` | | Delete any AAAA records: Render uses IPv4 only, and these block the certificate. |

Also check **Forwarding** on the same page is off for the domain. GoDaddy has no ALIAS records, which is why the root domain uses Render's IP address.

**Back in Render**, press **Verify**. It can take from a few minutes to an hour for DNS to spread; Render then issues the HTTPS certificate by itself. Your `onrender.com` address keeps working too.

**Then, in Supabase** (**Authentication** → **URL Configuration**):

- **Site URL:** `https://maia.am`
- **Redirect URLs:** add `https://maia.am/**` and `https://www.maia.am/**` (keep the `onrender.com` one for now).

**And in Render** (**Environment**): add `SUPPORT_EMAIL` with the address people can write to. The privacy policy, terms and support pages (`/privacy`, `/terms`, `/support`) show it, and the App Store needs those pages.

## 2. Ready for anyone to sign up

Merging this change opens sign-up: the invite list no longer gates new accounts. To close it again at any time, run this in Supabase's **SQL Editor**:

```sql
update public.signup_settings set invite_only = true;   -- only emails in public.invites can join
update public.signup_settings set invite_only = false;  -- open again
```

People who already have an account can always sign in.

**Sign-in codes.** The app now signs people in with a one-time code from their email, because an emailed link would open Safari rather than the iPhone app. On the web the link still works too. Supabase sends the code only if the email templates include it:

1. **Authentication** → **Emails** → **Templates**.
2. In both **Magic Link** and **Confirm signup**, make the body something like:

   ```html
   <h2>Your Life in Design sign-in code</h2>
   <p>Enter this code in the app:</p>
   <p style="font-size:28px;letter-spacing:6px"><strong>{{ .Token }}</strong></p>
   <p>Or, on the web, <a href="{{ .ConfirmationURL }}">open this link</a> on the device you're signing in on.</p>
   <p>If you didn't ask for this, you can ignore this email.</p>
   ```

   Subject: "Your Life in Design sign-in code".

**An email sender on your domain.** Supabase's built-in sender only reaches members of your Supabase team, so open sign-up needs a real one. With a domain, the most reliable choice is a sender like **Resend** or **Postmark**: verify `maia.am` there (it gives you a few DNS records to add in GoDaddy), then enter its SMTP details under **Authentication** → **Emails** → **SMTP Settings**, with a sender like `hello@maia.am`. Then check **Authentication** → **Rate Limits** and raise the emails-per-hour limit to suit the traffic you expect.

**Keeping costs in hand.** Each person can have 60 coaching replies an hour and 200 a day (`COACH_CALLS_PER_HOUR`, `COACH_CALLS_PER_DAY` in Render). Maia's opening lines, when a conversation starts or resumes, don't count against these; they have a roomier cap of their own. The code screen shows the sign-in code's length and lifetime from `OTP_LENGTH` (default 8) and `OTP_MINUTES` (default 60): keep them matching Supabase → Authentication → Email. Set a monthly spend limit on the Anthropic workspace that holds the app's key. Move Render to a paid instance, so the app never sleeps: a reviewer who waits a minute for a cold start will reject it.

**What every account now has:**

- A permission screen before the first conversation with Maia, saying what goes to Anthropic and asking to allow it (Apple's rule 5.1.2(i)). Existing testers see it once on their next visit. It can be withdrawn under **You**.
- **Delete my account** under **You** (Apple's rule 5.1.1(v)). It removes the sign-in and the whole design.
- Links to the privacy policy, terms and support.

## 3. Build the iPhone app in Xcode

The app is the same interface as the website, bundled inside a native iPhone app with [Capacitor](https://capacitorjs.com). It talks to your server for Maia and your data. In the app it adds a daily reminder on the device, light haptics, an app icon and a launch screen.

**Once, on your Mac:**

1. Install **Xcode** from the Mac App Store (the latest version), open it once and let it install its components.
2. Install **Node.js 24** (the LTS from nodejs.org). Capacitor's tools need it.
3. Get the code: `git clone https://github.com/nwgardner/life_in_design.git`, then `cd life_in_design` and `npm install`.

**Each time you build:**

```sh
npm run ios
```

This builds the interface into `dist/app` (reading the public Supabase settings from `https://maia.am/config.js`), copies it into the Xcode project, and opens Xcode. If maia.am redirects (for example to `www.maia.am`), the build follows it and the app calls the final address directly, because the app's requests can't follow redirects. To point a build at another server, put `LID_API_BASE=https://…` before the command.

**In Xcode:**

1. Select **App** in the left sidebar, then the **App** target → **Signing & Capabilities**.
2. Tick **Automatically manage signing** and choose your **Team** (your personal developer account).
3. **Bundle Identifier** is `am.maia.app`, matching the domain. It can't change after the first upload to App Store Connect.
4. Pick an iPhone simulator at the top and press **Run** (▶). To run on your own iPhone, plug it in, choose it, and turn on **Developer Mode** on the phone when asked.

**Send it to App Store Connect:**

1. At [App Store Connect](https://appstoreconnect.apple.com) → **Apps** → **+** → **New App**: iOS, name "Life in Design" (or a variation if it's taken, such as "Life in Design: Maia"), primary language, the bundle ID above, and a SKU such as `lifeindesign1`.
2. In Xcode, set the destination to **Any iOS Device (arm64)**, then **Product** → **Archive**. When the Organizer opens: **Distribute App** → **App Store Connect** → **Upload**.
3. After processing (10–30 minutes) the build appears under **TestFlight**. Add yourself as an internal tester and install it with the TestFlight app. External testers (your alpha group) need a short beta review first.
4. For each new build, raise **Build** (and **Version** for a release) on the App target's **General** tab.

**The App Store listing:**

| Field | What to enter |
|---|---|
| Privacy Policy URL | `https://maia.am/privacy` |
| Support URL | `https://maia.am/support` |
| Category | Lifestyle (Health & Fitness invites medical scrutiny) |
| Age rating | Answer the questionnaire honestly; the app is for adults, so aim for 18+ |
| App Privacy | Data collected, all **linked to the user**, used for **App Functionality**, **not** used for tracking: *Contact Info → Email Address*; *User Content → Other User Content* (the design and conversations). No tracking, no ads, no analytics. |
| Screenshots | 6.9" iPhone (from the iPhone 17 Pro Max simulator: ⌘S saves one). The project also runs on iPad, so 13" iPad screenshots are needed too; to skip them, set **Supported Destinations** to iPhone only before uploading. |
| Description | Lead with what it is: a coaching practice built on the Life in Design Framework, with Maia as your AI coach. Say it is coaching, not therapy. |

**App Review notes and a demo account.** Reviewers can't receive your sign-in emails, so give them a password account:

1. Supabase → **Authentication** → **Users** → **Add user** → **Create new user**: an email such as `review@maia.am`, a strong password, and **Auto Confirm User** ticked.
2. In App Store Connect, under **App Review Information**, tick **Sign-in required** and enter that email and password. On the sign-in screen, the reviewer taps **Have a password?**.
3. Notes for the reviewer, for example: "Life in Design is a personal coaching app. Maia, the coach, writes replies with Anthropic's Claude; the app asks permission before sending anything to it (5.1.2(i)). Accounts can be deleted under You → Delete my account. Daily reminders are under You. Maia is a coach, not a therapist, and points people in crisis to 988."

Then **Add for Review** → **Submit**. Apple usually answers within a few days. A first rejection with notes is common; most are fixed with a change to the listing or a small update.

## Android, later

The same code can become an Android app with `npx cap add android` and Android Studio. That needs a Google Play developer account, which for a new personal account means 12 testers in a closed test for 14 days before launch.
