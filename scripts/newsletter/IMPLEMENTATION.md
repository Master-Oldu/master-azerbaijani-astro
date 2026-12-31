# Master Azerbaijani newsletter automation

The production objective is fully automatic newsletter delivery whenever a new blog article is published. Manual approval will not be required for future production campaigns.

This phase implements HTML generation and **test delivery only**. It does not send production campaigns, does not attach list 3, and does not enable scheduled automation.

## GitHub Actions test workflow

`.github/workflows/newsletter-test.yml` is named **Test Blog Newsletter**. It runs only from manual `workflow_dispatch`.

- Default mode: `dry-run`
- Optional mode: `test`
- Default slug: `planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027`
- Tests run before any delivery step
- `BREVO_API_KEY` and `BREVO_TEST_EMAIL` are provided only to the test-mode step
- Concurrency group `newsletter-test` prevents overlapping runs
- GitHub-hosted runners are ephemeral, so campaign reuse depends on the Brevo campaign name `blog-newsletter-test:<guid>`, not on local lock or ledger files

Do not trigger this workflow until a live test is explicitly approved. Production automation remains disabled.

## Current modes

### dry-run

```bash
node scripts/newsletter/run.mjs --mode dry-run --slug planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027
```

- Fetches the live RSS feed and verifies the article page is published.
- Writes newsletter HTML locally.
- Makes no Brevo API calls.
- Does not mark the article as processed for production.

### test

```bash
node scripts/newsletter/run.mjs --mode test --slug planning-your-next-chapter-where-to-take-your-azerbaijani-in-2027
```

Required environment variables:

- `BREVO_API_KEY`
- `BREVO_TEST_EMAIL`

Behavior:

- Requires exactly one valid test address. Missing, empty, invalid, or multiple addresses are rejected.
- Never defaults to the Brevo test list or production list 3.
- Creates a draft campaign with no production recipients.
- Sends only through `POST /v3/emailCampaigns/{campaignId}/sendTest` with `emailTo` set to the single configured address.
- Never calls `sendNow`.
- Does not write the production ledger, so the December 30 article can be tested without being marked processed.

Campaign identity for tests: `blog-newsletter-test:<guid>`.

## Newsletter content

- Sender: Master Azerbaijani `<hello@masterazerbaijani.com>`
- Subject: `New on the Master Azerbaijani Blog 🇦🇿`
- Preview text: the article title
- Footer description: `Learn Azerbaijani with lessons, stories, and practical tips from a native speaker.`
- Footer location: `San Francisco, CA` by default, overridable with `NEWSLETTER_FOOTER_LOCATION`
- Copyright year: current UTC year
- Unsubscribe link: `{{ unsubscribe }}`
- Article, logo, and cover URLs are absolute `https://masterazerbaijani.com/...` URLs

Previews and test sends may use the city and state only. Future production campaigns must include a complete physical postal address before delivery to subscribers. Configure that address later with `NEWSLETTER_POSTAL_ADDRESS` and render it in the footer. Do not send list 3 campaigns until that address is present.

## Duplicate, overlap, and failure protection

- A local lock file prevents overlapping CLI runs on one machine.
- GitHub Actions uses workflow concurrency because runner-local lock and state files do not persist.
- Test campaigns are looked up by the stable name `blog-newsletter-test:<guid>` before create.
- If create or sendTest returns a network error, timeout, 5xx, or an unreadable success body, the run treats the result as uncertain.
- Uncertain create: look up the campaign by name. If found, reuse it. If not found, fail and do not retry create.
- Uncertain sendTest: record `send_uncertain` and do not retry send.
- Authentication failures, invalid recipients, and rate limits fail immediately without retrying create or send.

## Future fully automated production workflow

When production automation is enabled later:

1. A scheduled job detects newly published RSS articles after the site rebuild.
2. On first enable, every current GUID is recorded as `historical_skipped`. Those articles never generate campaigns.
3. Future, unpublished, invalid, and already processed GUIDs are skipped.
4. Each remaining article creates at most one campaign named `blog-newsletter:<guid>`.
5. The campaign is attached to production list **3**.
6. The campaign is sent automatically. Manual approval is not required.
7. The production ledger is updated only after a confirmed create or send outcome.
8. Duplicate checks use both the persistent ledger and a Brevo lookup by campaign name.
9. Failures notify the operator and leave the GUID unsent unless Brevo confirms the campaign state.
10. Uncertain create or send responses are recovered by lookup. They are never retried blindly.

Production sending remains unimplemented in this phase.

## GitHub configuration for later production automation

Repository secrets:

- `BREVO_API_KEY` — campaign-capable key; never log the value
- `BREVO_TEST_EMAIL` — only for explicit test runs
- `NEWSLETTER_POSTAL_ADDRESS` — required before list 3 delivery

Repository variables or code constants:

- Sender name: `Master Azerbaijani`
- Sender email: `hello@masterazerbaijani.com`
- Production list ID: `3`
- Footer location default: `San Francisco, CA`

The future workflow must use `concurrency` so two runs cannot create or send the same campaign.
