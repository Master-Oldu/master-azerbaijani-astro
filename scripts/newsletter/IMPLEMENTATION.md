# Master Azerbaijani newsletter automation

The production objective is fully automatic newsletter delivery whenever a new blog article is published. Manual approval is not required for production campaigns.

## Workflows

### Test Blog Newsletter

`.github/workflows/newsletter-test.yml` remains the manual test workflow. It can dry-run or send one Brevo test email. It never targets list 3.

### Automatic Blog Newsletter

`.github/workflows/newsletter-production.yml` runs every 6 hours at minute 17 and can be started manually for `dry-run` or `initialize`.

Scheduled production delivery stays off until the repository variable `NEWSLETTER_AUTOMATION_ENABLED` is set to `true`.

## Durable state

Production state is stored on the git branch `newsletter-production-state` in `ledger.json`. This persists across GitHub-hosted runners without a new paid service. Local files and Actions cache are not the source of truth.

Each article record stores the GUID, canonical URL, campaign ID, status, and timestamps.

## One-time initialization

Manual mode `initialize`:

1. Fetches the live RSS feed.
2. Records every currently published article as `historical_skipped`.
3. Marks the December 30 tested article as excluded from automatic delivery.
4. Creates and sends no campaigns.
5. Refuses to run again after initialization succeeds.

After activation, missing or corrupted state fails the run and sends nothing.

## Automatic delivery

For one eligible new article the workflow:

1. Verifies the article page and cover image.
2. Generates the branded newsletter with the postal address and `{{ unsubscribe }}`.
3. Reconciles any existing Brevo campaign named `blog-newsletter:<guid>`.
4. Creates a campaign targeting list 3 if needed.
5. Persists send intent on the state branch.
6. Calls `POST /v3/emailCampaigns/{campaignId}/sendNow`.
7. Verifies Brevo campaign status before recording the article as sent.

If more than one new article is eligible, the run fails and sends nothing.

Uncertain create or send responses are reconciled by lookup. sendNow is never retried blindly.

## Required GitHub configuration

Secrets:

- `BREVO_API_KEY`
- `NEWSLETTER_POSTAL_ADDRESS`

Variables:

- `NEWSLETTER_AUTOMATION_ENABLED` — leave unset or `false` until activation
- `NEWSLETTER_FOOTER_LOCATION` — optional, defaults to `San Francisco, CA`

`BREVO_TEST_EMAIL` remains required only for the manual test workflow.

## Activation sequence

1. Merge the production workflow only after review.
2. Add `NEWSLETTER_POSTAL_ADDRESS`.
3. Manually run **Automatic Blog Newsletter** with mode `initialize`.
4. Manually run mode `dry-run` and confirm that either no new article is ready or the next published article would be selected.
5. Set `NEWSLETTER_AUTOMATION_ENABLED` to `true`.

Do not enable automation before initialization succeeds.
