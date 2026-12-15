# Family Money Log (iPhone app)

Helping families manage their expenses together.

This is the App Store version of https://family-money-log.pages.dev. It packs the same web app (`www/`) into an iPhone app with Capacitor and adds iPhone features: a daily 9 p.m. expense reminder, shopping reminders, camera access for receipts, and sharing CSV files.

- Build: Codemagic, using `codemagic.yaml` (sends each build to TestFlight)
- Bundle ID: `com.amani.familymoneylog`
- Icon: `resources/icon.png`
- To update the app: replace the files in `www/` with the latest web app, push to GitHub, start a Codemagic build.
