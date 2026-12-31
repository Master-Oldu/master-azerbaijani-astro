# Duplicate-prevention strategy

Production delivery is automatic. Duplicate prevention uses the durable ledger on `newsletter-production-state` plus a Brevo lookup by campaign name.

## Identity

- Article identity is the RSS GUID and canonical URL.
- A matching GUID or canonical URL blocks another newsletter.
- Production campaigns use `blog-newsletter:<guid>`.
- Test campaigns use `blog-newsletter-test:<guid>` and are never sent to list 3.
- Editing an article does not change its GUID, so it cannot trigger another newsletter.

## Historical exclusion

Initialization records every currently published GUID as `historical_skipped`, including the December 30 tested article. Initialization never repeats automatically.

The persisted `initializedAt` timestamp is an additional cutoff. An article published on or before initialization is never sent, even if its GUID was absent from the initial RSS snapshot.

## Send safety

- Persist `send_intent` before `sendNow`.
- Immediately before `sendNow`, require the live campaign to be the exact expected draft targeting only list 3.
- If send status is uncertain, record `send_uncertain` and do not retry.
- Queued and `in_process` campaigns stay `send_pending` until Brevo reports `sent`.
- A later run reconciles pending campaigns without calling `sendNow` again.
- Failed, cancelled, or suspended campaigns are recorded as `send_failed` and reported.
- If a campaign is still a draft after send intent, fail without sending again.
- More than one unfinished campaign fails the run.
- More than one new eligible article is treated as a backlog and nothing is sent.
