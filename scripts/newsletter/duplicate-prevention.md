# Duplicate-prevention strategy

The production objective is fully automatic delivery when a new article is published. Manual approval will not be required for future production campaigns.

See `IMPLEMENTATION.md` for modes, footer rules, and the later production workflow.

## Identity

- Use the RSS GUID, which is the canonical article URL.
- Production campaigns use `blog-newsletter:<guid>`.
- Test campaigns use `blog-newsletter-test:<guid>` and never write the production ledger.
- Store production GUIDs in a durable ledger, for example `data/newsletter-ledger.json`.

## Historical exclusion

On first production enable:

1. Fetch the live RSS feed.
2. Record every current GUID as `historical_skipped`.
3. Create no campaigns for those articles.

This prevents already published posts from generating newsletters.

## Duplicate detection

Skip a production article when any of these is true:

- The GUID is already in the ledger with status `historical_skipped`, `draft_created`, `send_pending`, or `sent`.
- Brevo already has a campaign whose name equals `blog-newsletter:<guid>`.

The ledger is the fast local check. The Brevo lookup is the recovery check.

Test runs ignore the production ledger so an article such as the December 30 post can be previewed and test-sent without being marked processed.

## Ambiguous API failures

If campaign creation times out or returns an unclear error:

1. Do not immediately create another campaign.
2. List Brevo campaigns for the stable lookup name.
3. If a matching campaign exists, reuse its ID.
4. If no matching campaign exists, fail the run and do not retry create.

If sendTest or a later production send is uncertain, do not retry send. Record the uncertain state and recover by inspecting the existing campaign.

## Concurrent runs

- Use a local lock for CLI runs.
- Later, set the GitHub Actions workflow to `concurrency: newsletter-automation` with `cancel-in-progress: false`.
- Re-read the ledger at the start of the job.
- Write the production ledger only after a confirmed create or a confirmed historical skip.
- If two runs still overlap, the Brevo lookup name is the final duplicate guard.

## Future and unpublished articles

Do not record a GUID as processed when:

- `pubDate` is still in the future
- the live article URL still returns a Coming Soon page
- required fields or URLs are invalid

Those articles should be retried on a later run after the production rebuild publishes them.
