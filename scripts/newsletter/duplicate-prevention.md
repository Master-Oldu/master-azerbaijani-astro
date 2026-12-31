# Duplicate-prevention strategy

Production delivery is automatic. Duplicate prevention uses the durable ledger on `newsletter-production-state` plus a Brevo lookup by campaign name.

## Identity

- Article identity is the RSS GUID and canonical URL.
- Production campaigns use `blog-newsletter:<guid>`.
- Test campaigns use `blog-newsletter-test:<guid>` and are never sent to list 3.
- Editing an article does not change its GUID, so it cannot trigger another newsletter.

## Historical exclusion

Initialization records every currently published GUID as `historical_skipped`, including the December 30 tested article. Initialization never repeats automatically.

## Send safety

- Persist `send_intent` before `sendNow`.
- If send status is uncertain, record `send_uncertain` and do not retry.
- A later run reconciles Brevo status. If the campaign is queued or sent, record `sent`. If it is still a draft after send intent, fail without sending again.
- More than one unfinished campaign fails the run.
- More than one new eligible article is treated as a backlog and nothing is sent.
