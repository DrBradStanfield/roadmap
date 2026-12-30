# Privacy policy addendum: the iPhone app

Published at [drstanfield.com/pages/app-privacy](https://drstanfield.com/pages/app-privacy)
by `node scripts/build-privacy-page.mjs app --publish` (first published 22 October 2026).
Republish after every edit here; the page is generated, never hand-edited. Apple asks for
this page because the app uses Apple Health (App Store Review Guideline 5.1.3). Written
2026-10-22 from the code at commit b3a4789f: `ios/HealthRoadmap/**`, `ios/engine/**`,
`app/lib/app-*.server.ts`, `app/routes/api.app.v1.*`, the app branch of
`app/routes/api.chat.ts` (D9: no row) and the `app_attest_keys` section of
`supabase/rls-policies.sql`. The engine update paragraph describes D3, which was being
built that day: re-audit it when it merges. The section on resting heart rate,
sleep, VO2 max and steps was rewritten on 2026-10-27 from the code of the change that keeps
the cards' readings on the phone (US-56 AC2, not yet committed; commit: to fill in). On
2026-10-30 the text was brought in line with docs/writing-style.md and the line on the
website's chat was corrected (it keeps replies too, on the blog bubble). Republished
30 October 2026. Re-audited 2026-10-30 for US-15 AC44 (the website keeps a copy of health
questions). Republished 31 October 2026, when the archive was switched on. On 2026-11-05 heart rate
came out (US-73: the app no longer shows it, so it no longer reads or keeps it); republish
once that build ships. On 2026-12-24 the Inbox paragraph was added under Lab upload (US-82, version 0.6.3).

This policy covers the Health Roadmap iPhone app, made by DR BRAD, INC. It adds to our
main [privacy policy](https://drstanfield.com/policies/privacy-policy). The website has its
own account in [where your health data lives](https://drstanfield.com/blogs/guides/where-your-data-lives),
and connecting ChatGPT or Claude has its own
[connector notice](https://drstanfield.com/pages/connector-privacy).

## Where your health record lives

Your record is one file, `health-roadmap.json`. It holds your profile, your measurements
and blood tests, your medications, your supplements and your screening answers.

The app keeps the file in its own storage on your iPhone, in a folder it marks to be left
out of iCloud and computer backups. Your chat history and your reminder setting sit in the
same folder. We cannot see any of it. Deleting the app deletes the folder.

You can also connect Dropbox or Google Drive. The app then keeps the file there too, where
the Health Roadmap website can open the same file. Your iPhone talks to Dropbox or Google
directly: the file never passes through our server. With Dropbox the app can reach only its
own app folder. With Google Drive it can see only the files it or the website created. The
sign-in for your cloud is kept in your iPhone's Keychain, on this device only, never in a
backup. Disconnecting keeps a copy of the record on your iPhone and leaves the file in your
cloud until you delete it.

## Apple Health

The app uses Apple Health only if you allow it. It reads weight, height, waist, blood pressure and, with Health Records, lab results and medicines, and adds them to your record. It writes the weight, waist and blood pressure in
your record to Apple Health, except readings that came from Apple Health in the first place.
It never writes height. Where your iPhone supports Health Records, it also asks to read lab results and medicines your healthcare provider sent to Health. It reads lab results and medicines only. It keeps the lab results its plan uses (such as cholesterol, HbA1c and creatinine) and the list of medicines your provider sent, and never writes to Health Records. A medicine changes your plan only after you review it and save. If you use the chat, lab results can be part of the record summary each question carries; the medicine list from Health Records is not sent.

When you connect Apple Health during setup, it also reads your sex and your date of birth.
It saves your sex and the month and year you were born to your record straight away,
without asking you to tap them, and never keeps the day. A last setup screen lists what came
from Apple Health, so you can check and change it. If your newest weight in Apple Health is
more than a year old, setup asks for today's weight instead, filled in with that one; keeping
it saves it as today's Apple Health reading, so it is never written back to Apple Health.

We never use Apple Health data for advertising or marketing. We never sell it or give it to
a data broker. We never store it in iCloud. Apple Health keeps its own data under your
Apple settings, as it does for every app.

A value imported from Apple Health becomes part of your record, so it goes where your record
goes: this iPhone, the Dropbox or Google Drive you connect, and, if you use the chat, the
summary of your record that each question carries (below). The medicine list from Health Records is the exception: it stays in your record and is not part of that summary.
The app sends it nowhere else.

### Resting heart rate, sleep, VO2 max and steps

These four are different. They never go into your record. The app asks to read them in the same
Apple Health permission as everything else, all at once, when you connect Apple Health during
setup, or later from "Connect Apple Health" in Settings (the person button on My health). If
you connected before this was added, My health offers "Continue", which shows the same permission (iOS lists only what it
has not asked you yet) and also brings in any new weight, height, waist and blood pressure
readings, as connecting does. If you said no, or Apple Health has none of these readings, My
health shows an "Open Settings" button. Once you have answered, iOS does not ask again, so the
button opens Settings (on recent iOS versions, at its top page). From there, the path under
the button leads to the app's Apple Health page, where you can turn the readings on. So the
cards and charts show at once, the app keeps a copy of these readings on this iPhone:
each card's latest reading, with its date and the values behind its trend line; each chart's
history, as one value a day (steps as the day's total, the others as the day's average); the last week of hourly values for
the day view; and sleep's recorded stages, with their times, which app recorded them and Apple Health's id for each; each file also notes the phone's time zone.
Each time a card or chart shows, it checks Apple Health for changes and updates the copy. These files sit in the app's private storage, apart from your record, and are not
backed up to iCloud or to a computer. When the phone has a passcode, they are encrypted
until you first enter that passcode after a restart. The readings never go into your record,
the app's settings, the chat's summary of your record or our server. Unless you turn on
saving (below), the app sends them nowhere. If Apple Health gives
nothing back, or iOS asks for permission again, the app deletes these files. Clarity learns
only that one of these pages was opened, never which one or any value. "Delete all my data"
deletes them; while the app can still read Apple Health, it keeps new ones the next time it
shows the cards and charts. The app writes none of these four to Apple Health, so the
readings themselves stay where they are: in Apple Health, under your Apple settings.

**Saving them to your own cloud.** This is off until you turn it on in Settings, under Apple
Health, and say yes to a card that names what is saved. The app then saves one entry a day
for each day Apple Health has: your steps, your average resting heart rate and VO2 max, and
your sleep (when it started and ended, and the minutes in each stage). It does not save
single readings or the name of the device or app that recorded them. They go to a file called
`apple-health.json` in your own Dropbox or Google Drive, not to us. When you connect the same
Dropbox or Google Drive on our website, your browser reads the file and shows the days there.
Our server never receives them. Turning it off empties the file. A new cloud account, or
"Delete all my data", needs a new yes. Dropbox and Google Drive may keep older versions of a
file for a time, under their own settings.

## Chat

The chat is optional and asks your permission before the first question. Each question
sends three things to our server: your question, the earlier messages in that conversation,
and a summary of your record. The summary holds your profile, your latest values and their
history, the medications you have saved to your plan, with how often you take one that is not daily, and any other words saved beside a dose, and your screening answers, including any values that came from
Apple Health. Our server passes them to Anthropic's API, from the company that makes Claude,
to write the answer.

Our server keeps no copy of an app chat. It stores no question, no reply, no conversation
and no session. (The website's chats work differently: our server keeps their question text for up to
30 days after your last message in that chat, and on the blog chat bubble and the chatbot embed the replies too. It also
keeps a copy of each health question with no end date, to improve the chatbot. The guide linked above has the
details.) Your conversations are saved on your
iPhone, beside your record, and left out of backups. They are not copied to your cloud.

You can stop sharing at any time from the chat's menu.

## Lab upload

Lab upload is optional and asks your permission the first time. The app opens the file on
your iPhone. It sends the text of each page, or a picture of a page that has no text, to our
server, which passes it to Anthropic's API to read the test names, values, units and dates.
The file's name is not sent. The values come back to your iPhone for you to check, and only
the ones you confirm are saved in your record. Our server keeps none of it. If your
record syncs with Dropbox or Google Drive, a report you pick from Files or your Inbox is also
saved there when you save its results.

When Dropbox is connected, the app makes an Inbox folder in it and checks that folder each
time you open the app. When it first finds a file, it asks before it reads anything. If you
have already agreed to lab upload on this iPhone, it does not ask again. After that it reads
each new file the same way as an upload, even if the file belongs to someone else. Your
answer is saved in your record, so it holds on your other devices. The results wait on this
iPhone until you review them. You can turn Inbox off at any time in Settings. Turning it off,
disconnecting Dropbox or deleting all your data clears the waiting results from this iPhone.

"Delete all my data" does not delete the report files in your Dropbox or Google Drive,
including those in your Inbox folder. You can delete those there.

## What Anthropic keeps

What Anthropic keeps is theirs to say. Under Anthropic's
[commercial terms](https://www.anthropic.com/legal/commercial-terms), it may not train its
models on what we send. Its privacy centre says it deletes API inputs and outputs within 30
days, and keeps them longer only to enforce its usage policy or to meet the law
([how long Anthropic stores data](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)).
We do not have a zero data retention agreement with Anthropic.

## How the app proves itself

Chat and lab upload need no account. Instead, the app proves each request comes from a real
copy of it, through Apple's App Attest. The first time, your iPhone makes a key and Apple
vouches for it.

Our server stores one row for each key: its id, its public key, a counter, whether it is a
test or a live key, the date it was made, and how many chat questions and uploads it sent
on the day it was last used. That count is how we cap use per day. The row holds no name, no
network address, no device name, no health value and nothing you sent. Nothing deletes these
rows yet. A row says only that one copy of the app used the chat or the upload, and how often
that day.

Our server sees your network (IP) address on each request. It uses it in memory to limit how
often one address can call us, and does not store it. Our hosting provider records ordinary
request lines: the time, the method, the path and the status code. Errors on our server go
to Sentry, after our code removes request bodies and known health fields. A lab upload that
takes over a minute also sends Sentry one report. It says that the upload was slow, how slow,
whether it succeeded, failed or timed out, and whether it was retried. It holds nothing from
your files.

## Reminders

Reminders are off until you turn them on, on each iPhone. The app works out what is due and
schedules the notifications on your iPhone. It sends no email and nothing to our server. A
notification says only that a check-up is due, never which one.

## Engine updates

The part of the app that builds your plan can be updated without a new version of the app.
To find an update, the app checks GitHub (`raw.githubusercontent.com`). GitHub sees your IP
address when the app checks for engine updates; the check carries no health data.

## How we learn what to improve

The app uses Microsoft Clarity, as our website does, to see how people use its screens:
where they tap, where they scroll, and where they get stuck. Every screen is masked before
Clarity starts, and Clarity's own rules mask what you type in a text box, so Clarity
records the shape of each screen and where you tap, not the words or numbers on it. One
limit: where you tap can hint at an answer, such as which of two buttons (Female or Male)
you chose, or roughly how far you turned a wheel.
Clarity does not see your record, your cloud or Apple Health. It sees your network (IP)
address, from which Microsoft works out a rough location such as your country. Clarity is
run by Microsoft under [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement).

If you choose to share analytics with app developers in your iPhone's settings, Apple may
also send us crash reports and usage counts.

## No tracking, no ads

The app shows no advertising and does not follow you across other apps or websites.

The App Store privacy label lists what the app sends. Health data and what you type or
upload are listed as linked to you: a lab report carries your name, and Anthropic may keep
what we send for a time. The App Attest key id, the daily count of chat questions and
uploads, and Clarity's masked usage recordings are listed as not linked. None of it is used
for tracking.

## Deleting your data

"Delete all my data", in the app, deletes your record, your chat history and your
reminders on this iPhone, and deletes the readings this app wrote to Apple Health. Readings
from other apps and devices stay in Apple Health. With a cloud connected, it also erases your
record there: the file stays, with your values erased, so your other devices erase their
copies when they next sync. It also deletes the chat history the website saved there, when
it can reach it. If it cannot reach it, the app says so, and you can try again. If it cannot
read it, the app says so too: delete it on the website, or delete `chat-history.json` in your
Dropbox or Google Drive. It empties `apple-health.json` there too, and tells you if it could not. A value another device has not synced yet is kept, and arrives later.

It cannot reach copies you exported or shared, your cloud provider's version history, or
chat questions already sent. Our server keeps none of the questions sent from this app, but
Anthropic may keep them for a limited time, as described above. The App Attest row stays; it holds nothing about you or your health.

An erase made on the website reaches this iPhone's record and reminders when the app next
syncs, but not the chat history on it. Delete that in the app.

"Export my record" saves a copy of the file wherever you choose, before an erase or at any
time.

## Who else is involved

Anthropic writes chat answers and reads lab reports, as described above. Dropbox or
Google hold your storage, under your own account, only if you connect one. Apple runs
Apple Health and App Attest. GitHub serves the engine update check. Fly.io runs our
server in the United States. Supabase hosts the database holding the App Attest rows.
Sentry receives error reports from our server, scrubbed as described above.

---

## Items still to verify

- [VERIFY] Legal review of the whole page. This is engineering truth, not legal text.
- [VERIFY] Engine updates (D3) are not in the code at b3a4789f. The paragraph states what
  the orchestrator specified. When D3 merges, check the host, that the request carries no
  record data or device id, and what headers it sends.
- [VERIFY] The chat consent screen (`AIConsent.swift`) lists the record summary but does not
  name Apple Health. architecture.md calls this a 5.1.3 disclosure question.
- [VERIFY] `ServerConfig.swift` still points at the placeholder host
  `health-tool-edu.fly.dev`.
- [VERIFY] Whether a device backup counts as iCloud under 5.1.3 (D5, open). The record
  folder is left out of backups; UserDefaults (sync anchors, written-version numbers,
  consent flags, no health values) is not.
- [VERIFY] Keychain items (cloud sign-in, App Attest key id) outlive deleting the app on iOS.
  The page says deleting the app deletes the folder, which is true, and makes no Keychain
  claim.
- [VERIFY] `app_attest_keys` rows are never deleted. Decide a retention rule.
- [VERIFY] Supabase's backup window, for the App Attest rows.
- [VERIFY] Apple Health reading, writing and erase are checked only against a fake Health
  store. Confirm on a real iPhone.
- [VERIFY] The five readings shown from Apple Health (US-56) were checked against the code on
  2026-10-25: `ios/HealthRoadmap/AppleHealthMetrics/**`, whose source-scan test
  (`LiveHealthTests`) finds no file, settings, record, engine, log or telemetry call. Confirm
  the permission sheet on a real iPhone.
- [VERIFY] The seller name DR BRAD, INC. matches the App Store listing once enrolment
  (726UVSY5YZ) is approved.
- [VERIFY] Whether GDPR or CCPA wording is needed. The main policy carries that language.
