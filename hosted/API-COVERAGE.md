# API coverage

Compared on 2026-12-23, by method and path and then field by field:

- EmailBison's own reference, <https://dedi.emailbison.com/api/reference> (OpenAPI 3.0.3, version 1.0.0), read whole: **185 endpoints**.
- `emailbison-cli` at commit `6db851c`: **163 commands**, all of them still in the reference.
- This server: **185 tools**, plus two for exports.

This comparison was not run against a live EmailBison, so "does not match" means it does not match the reference, and EmailBison may accept some of it anyway. The author of [#3](https://github.com/bcharleson/emailbison-cli/pull/3) reports trying five of these commands on a live one, with answers that agree with the reference.

## Missing from the CLI (22)

| Endpoint | What it does | Tool here |
|---|---|---|
| `PATCH /api/campaigns/{campaign_id}/unarchive` | Unarchive campaign | `campaigns_unarchive` |
| `GET /api/campaigns/{campaign_id}/sending-schedule` | Show sending schedule for campaign | `campaigns_sending-schedule` |
| `PATCH /api/replies/{reply_id}/restore` | Restore reply | `replies_restore` |
| `PATCH /api/replies/{reply_id}/move-to-trash` | Move reply to trash | `replies_move-to-trash` |
| `POST /api/sender-emails/{senderEmailId}/move-to-another-workspace` | Move sender email to another workspace | `accounts_move-workspace` |
| `POST /api/sender-emails/move-to-another-workspace-bulk` | Move sender emails to another workspace (bulk) | `accounts_bulk-move-workspace` |
| `DELETE /api/custom-variables/{custom_variable_id}` | Remove custom variable | `custom-variables_delete` |
| `GET /api/events` | Get all events (up to 10 days) | `events_list` |
| `GET /api/events/{id}` | Get event | `events_get` |
| `GET /api/lead-lists` | Get all lead lists for workspace | `lead-lists_list` |
| `POST /api/lead-lists` | Create lead list | `lead-lists_create` |
| `GET /api/lead-lists/{id}` | View lead list | `lead-lists_get` |
| `PUT /api/lead-lists/{id}` | Rename lead list | `lead-lists_rename` |
| `GET /api/oauth-sessions/{id}` | View oAuth Session | `oauth-sessions_get` |
| `POST /api/oauth-sessions/microsoft` | Create Microsoft oAuth Session | `oauth-sessions_create-microsoft` |
| `POST /api/oauth-sessions/google` | Create Google oAuth Session | `oauth-sessions_create-google` |
| `GET /api/webhook-attempts/{id}` | Get webhook attempt | `webhook-attempts_get` |
| `POST /api/webhook-attempts/{webhook_attempt_id}/retry` | Retry webhook attempt | `webhook-attempts_retry` |
| `GET /api/webhook-deliveries/{id}` | Get webhook delivery | `webhook-deliveries_get` |
| `POST /api/webhook-url/{webhook_url_id}/enable` | Enable a webhook | `webhooks_enable` |
| `GET /api/workspaces/v1.1/members` | List Workspace Members | `workspaces-v1_1_list-members` |
| `PUT /api/workspaces/v1.1/members/{user_id}` | Update Workspace Member Role | `workspaces-v1_1_update-member` |

## In the CLI, but not as the reference describes (58)

8 of these have a fix waiting in an open pull request.

| Command | What differs | Open fix |
|---|---|---|
| `users_update-profile-picture` | needs a file upload, but sends JSON |  |
| `campaigns_update` | sends `unsubscribe_text`, which the reference does not have |  |
| `campaigns_sending-schedules` | never sends the required `day` |  |
| `campaigns_sequence-steps-create` | sends `sequence_steps` as text, not a list |  |
| `campaigns_sequence-steps-update` | never sends the required `title`; never sends the required `sequence_steps`; sends `email_subject`, `email_body`, `wait_in_days`, `variant`, `variant_from_step`, `thread_reply`, which the reference does not have |  |
| `campaigns_sequence-steps-test-email` | never sends the required `sender_email_id` | #3 |
| `campaigns_remove-leads` | sends `lead_ids` as text, not a list |  |
| `campaigns_attach-leads` | sends `lead_ids` as text, not a list |  |
| `campaigns_stop-future-emails` | sends `lead_ids` as text, not a list |  |
| `campaigns_attach-sender-emails` | sends `sender_email_ids` as text, not a list |  |
| `campaigns_remove-sender-emails` | sends `sender_email_ids` as text, not a list |  |
| `campaigns_move-leads` | never sends the required `target_campaign_id`; sends `lead_ids` as text, not a list; sends `to_campaign_id`, which the reference does not have |  |
| `campaigns_bulk-delete` | sends `campaign_ids` as text, not a list |  |
| `replies_list` | sends `is_read`, which the reference does not have |  |
| `replies_new` | never sends the required `sender_email_id`; sends `to_email`, `from_sender_email_id`, `body_text`, `body_html`, which the reference does not have | #4 |
| `replies_reply` | never sends the required `to_emails`; sends `body_text`, `body_html`, which the reference does not have | #4 |
| `replies_forward` | sends `to_email`, `body_text`, which the reference does not have | #4 |
| `replies_mark-read-unread` | never sends the required `read`; sends `is_read`, which the reference does not have | #3 |
| `replies_mark-automated` | never sends the required `automated`; sends `is_automated`, which the reference does not have | #3 |
| `accounts_update` | sends `from_name`, `signature`, which the reference does not have |  |
| `accounts_bulk-signatures` | sends `sender_email_ids` as text, not a list; never sends the required `email_signature`; sends `signature`, which the reference does not have |  |
| `accounts_bulk-daily-limits` | sends `sender_email_ids` as text, not a list |  |
| `accounts_create-imap-smtp` | never sends the required `name`; never sends the required `password`; never sends the required `imap_server`; never sends the required `smtp_server`; sends `from_name`, `imap_host`, `imap_username`, `imap_password`, `smtp_host`, `smtp_username`, `smtp_password`, which the reference does not have |  |
| `accounts_bulk-create` | never sends the required `csv`; sends `sender_emails`, which the reference does not have; needs a file upload, but sends JSON |  |
| `email-blacklist_bulk-create` | never sends the required `csv`; sends `emails`, which the reference does not have; needs a file upload, but sends JSON |  |
| `domain-blacklist_bulk-create` | never sends the required `csv`; sends `domains`, which the reference does not have; needs a file upload, but sends JSON |  |
| `tags_attach-to-campaigns` | sends `tag_ids` as text, not a list; sends `campaign_ids` as text, not a list |  |
| `tags_remove-from-campaigns` | sends `tag_ids` as text, not a list; sends `campaign_ids` as text, not a list |  |
| `tags_attach-to-leads` | sends `tag_ids` as text, not a list; sends `lead_ids` as text, not a list |  |
| `tags_remove-from-leads` | sends `tag_ids` as text, not a list; sends `lead_ids` as text, not a list |  |
| `tags_attach-to-sender-emails` | sends `tag_ids` as text, not a list; sends `sender_email_ids` as text, not a list |  |
| `tags_remove-from-sender-emails` | sends `tag_ids` as text, not a list; sends `sender_email_ids` as text, not a list |  |
| `campaign-events_stats` | sends `campaign_id`, `sender_email_id`, which the reference does not have |  |
| `campaigns-v1.1_sequence-steps-create` | sends `sequence_steps` as text, not a list |  |
| `campaigns-v1.1_sequence-steps-update` | never sends the required `title`; never sends the required `sequence_steps`; sends `email_subject`, `email_body`, `wait_in_days`, `variant`, `variant_from_step`, `thread_reply`, which the reference does not have |  |
| `leads_create` | sends `custom_variables` as text, not a list; sends `company_name`, `phone`, `website`, which the reference does not have |  |
| `leads_replace` | sends `company_name`, `phone`, `website`, which the reference does not have |  |
| `leads_update` | sends `company_name`, `phone`, `website`, which the reference does not have |  |
| `leads_create-multiple` | sends `leads` as text, not a list |  |
| `leads_bulk-update-status` | sends `lead_ids` as text, not a list |  |
| `leads_create-or-update-multiple` | sends `leads` as text, not a list |  |
| `leads_create-or-update` | sends `custom_variables` as text, not a list; sends `company_name`, `phone`, `website`, which the reference does not have |  |
| `leads_bulk-csv` | never sends the required `name`; never sends the required `columnsToMap`; sends `campaign_id`, which the reference does not have; needs a file upload, but sends JSON |  |
| `leads_bulk-delete` | sends `lead_ids` as text, not a list |  |
| `reply-templates_create` | never sends the required `body`; sends `body_text`, `body_html`, which the reference does not have |  |
| `reply-templates_update` | never sends the required `body`; sends `body_text`, `body_html`, which the reference does not have |  |
| `warmup_list` | never sends the required `start_date`; never sends the required `end_date` |  |
| `warmup_enable` | sends `sender_email_ids` as text, not a list |  |
| `warmup_disable` | sends `sender_email_ids` as text, not a list |  |
| `warmup_update-limits` | sends `sender_email_ids` as text, not a list; never sends the required `daily_limit`; sends `daily_warmup_limit`, which the reference does not have |  |
| `warmup_get` | never sends the required `start_date`; never sends the required `end_date` |  |
| `webhook-events_test` | never sends the required `url`; sends `webhook_url_id`, which the reference does not have |  |
| `webhooks_create` | never sends the required `name`; never sends the required `events`; sends `event_types`, which the reference does not have |  |
| `webhooks_update` | never sends the required `name`; never sends the required `events`; sends `event_types`, which the reference does not have |  |
| `workspaces_invite-members` | never sends the required `email`; never sends the required `role`; sends `emails`, which the reference does not have | #3 |
| `workspaces-v1.1_create-user` | never sends the required `role` |  |
| `workspaces-v1.1_invite-members` | never sends the required `email`; never sends the required `role`; sends `emails`, which the reference does not have | #3 |
| `workspaces-v1.1_update-master-inbox-settings` | sends `settings`, which the reference does not have |  |

## Right, but without some optional fields (25)

| Command | Not offered |
|---|---|
| `campaigns_list` | `search`, `status`, `tag_ids`, `pagination_type` |
| `campaigns_create` | `type` |
| `campaigns_sequence-steps-toggle` | `active` |
| `campaigns_replies` | `search`, `status`, `folder`, `read`, `sender_email_id`, `lead_id`, `tag_ids`, `pagination_type`, `campaign_id` |
| `campaigns_leads` | `search`, `filters`, `pagination_type` |
| `campaigns_attach-lead-list` | `allow_parallel_sending` |
| `campaigns_scheduled-emails` | `status`, `scheduled_date`, `scheduled_date_local`, `pagination_type` |
| `campaigns_sender-emails` | `pagination_type` |
| `replies_mark-interested` | `skip_webhooks` |
| `replies_mark-not-interested` | `skip_webhooks` |
| `replies_push-to-followup` | `force_add_reply` |
| `accounts_list` | `search`, `tag_ids`, `excluded_tag_ids`, `without_tags`, `status`, `warmup_score_filter`, `pagination_type` |
| `accounts_replies` | `search`, `status`, `folder`, `read`, `campaign_id`, `lead_id`, `tag_ids`, `pagination_type`, `sender_email_id` |
| `email-blacklist_list` | `search`, `filters`, `pagination_type` |
| `email-blacklist_create` | `skip_webhooks` |
| `email-blacklist_delete` | `skip_webhooks` |
| `domain-blacklist_list` | `search`, `filters`, `pagination_type` |
| `domain-blacklist_create` | `skip_webhooks` |
| `domain-blacklist_delete` | `skip_webhooks` |
| `leads_list` | `search`, `filters`, `pagination_type` |
| `leads_replies` | `search`, `status`, `folder`, `read`, `campaign_id`, `sender_email_id`, `tag_ids`, `pagination_type` |
| `leads_blacklist` | `skip_webhooks` |
| `reply-templates_list` | `search` |
| `scheduled-emails_list` | `status`, `campaign_ids`, `lead_ids`, `sender_email_ids`, `scheduled_date_local`, `pagination_type` |
| `workspaces-v1.1_create-api-token` | `expires_in_days`, `abilities` |

The 18 commands with `v1.1` in their name have a dot in the tool name, which some MCP apps refuse. Here they use `v1_1`.

## Checking again later

Download the reference as YAML from the page above, then run:

```bash
node scripts/check-coverage.mjs openapi.yaml
```
