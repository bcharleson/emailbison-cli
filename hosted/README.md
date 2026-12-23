# EmailBison, hosted

The EmailBison MCP server for apps that can't start a program on your computer: Claude on the web and on a phone, scheduled runs, and other cloud agents. It covers every endpoint in EmailBison's API reference ([what the CLI misses](API-COVERAGE.md)).

It has no dependencies and no database. You host your own copy, and your EmailBison key stays in the host's secret settings.

## Settings

| Name | Needed | What it is |
|---|---|---|
| `EMAILBISON_API_KEY` | yes | An `api-user` key, from Settings, Developer API in EmailBison. It works only in the workspace where you make it. |
| `EMAILBISON_BASE_URL` | yes | Your EmailBison address, starting with `https://`. |
| `CONNECTOR_PASSWORD` | yes | The password you type when you connect an app. At least 20 characters, and not used anywhere else. |
| `CONNECTOR_ALLOW` | no | The groups that are on besides reading, such as `change,send`. Only reading is on when this is left out. |
| `CONNECTOR_AGENT_KEY` | no | A fixed key for an agent that can't open a sign-in page. At least 32 random characters. It can only ever read. |
| `CONNECTOR_EXTRA_CALLBACKS` | no | Full sign-in return addresses of other apps, separated by commas. Claude's are built in. |
| `CONNECTOR_URL` | no | The server's own address, on a host that doesn't pass it on. |

Until the needed ones are set, every address answers "Not set up yet".

## What it may do

| Group | Tools | What it covers |
|---|---|---|
| `read` | 64, plus 2 exports | Reads campaigns, leads, replies, accounts and stats |
| `change` | 60 | Edits that send nothing: campaigns, leads, tags, templates, blacklists |
| `send` | 11 | Sends email, or starts or adds to sending |
| `delete` | 16 | Deletes for good |
| `admin` | 34 | Passwords, keys, members, workspaces, webhooks, mailbox sign-ins |

A tool whose group is off isn't listed, and is refused if it is called anyway. Start with reading alone: replies are written by strangers, and an agent that can both read them and send mail can be talked into sending. Every tool also says whether it only reads, so Claude can ask before the others.

`admin` tools can carry passwords and keys through a chat. Leave the group off and do those things in EmailBison.

## Signing in

OAuth 2.1 with PKCE, as Claude asks for: dynamic registration and Claude's published identity both work. You type `CONNECTOR_PASSWORD` once for each app. An app's access lasts an hour and renews itself, up to 30 days after it was last used. The server sends a sign-in only to Claude, to a program on your own computer, or to an address you listed.

To sign every app out, change `CONNECTOR_PASSWORD` or the EmailBison key and deploy again. There is no database, so one app can't be signed out alone.

## Put it on Vercel

1. Make a project from this repository with **Root Directory** set to `hosted`.
2. Add the three needed settings for **Production** only, the key and the password as **Sensitive**, then deploy.
3. Open the project's address with `/health` at the end. It shows `{"ok":true}`.
4. In Claude, open **Customize**, **Connectors**, **Add custom connector**, and enter the address with `/mcp` at the end. Press **Connect** and type the password.

For an app that sends a fixed key instead, use the header `Authorization: Bearer <CONNECTOR_AGENT_KEY>`.

## Exporting who was emailed

- `export_emailed_people` returns email, company, first and last email date in parts. An agent calls it until `done` is true.
- `export_download_page` makes a page, good for 30 minutes, that gathers the list and saves one CSV. Use it for more than about 2,000 people. Anyone who has the link can download that list while it lasts.

EmailBison returns 15 emails at a time, so a big export is thousands of small requests. Each part ends with the place to go on from, so a failure never costs what was already gathered. People removed from a campaign, and deleted campaigns, are not in it, because EmailBison stops listing them.

## Working on it

```bash
npm test          # made-up EmailBison answers, no key needed
npm run dev       # http://localhost:3334/mcp, with the settings above in the environment
```

The code is plain JavaScript with types in comments, so the host has nothing to build or install.
