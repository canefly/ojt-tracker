# AI apps (MCP)

The app is also an [MCP](https://modelcontextprotocol.io) server at `https://<your-domain>/mcp`, so an AI app can
read and update attendance in chat. It works with apps that support a **remote MCP server over Streamable HTTP**.

## Connecting

**With sign-in (preferred).** Add the address in the AI app. Its browser window opens the normal OJT login, then
asks **Allow** or **Cancel**, with a "Let it make changes" box. Untick it for view only. The app never sees the
password.

In Claude Code:

```
claude mcp add --transport http ojt https://<your-domain>/mcp
```

then run `/mcp` inside Claude Code to sign in.

**With a token.** For apps that only take a pasted key: **Settings → AI apps → My app asks for a token instead**, and
send it as `Authorization: Bearer <token>`. It lasts a year.

## Tools

| Tool | Who | What |
|---|---|---|
| `whoami` | everyone | Today's date, you, your groups and role in each |
| `my_progress`, `calendar`, `my_day_note` | everyone | Hours, estimated last day, month view, your own note |
| `group_overview` | group members | What the group page shows |
| `clock_in`, `clock_out`, `set_day`, `delete_day`, `set_my_day_note` | everyone | Your own record |
| `missing_logs`, `estimated_finish` | group admins | Who hasn't logged or clocked out; when members will finish |
| `group_clock`, `add_past_days`, `add_group_holiday`, `send_reminder` | group admins | Same as the group admin tools |

`calendar`, `set_day` and `delete_day` also take a member's id for their group admins. View-only connections don't
get the tools that change things.

## Security

- Every tool calls the app's own API as the signed-in user, so roles, the reason rule, notifications and the edit
  history work exactly as on the website. The AI cannot choose who it is.
- Changes made this way are marked "through *app name*" in the edit history and activity log.
- Changes to other people, group-wide changes and deletes return a **preview** first. This guards against mistakes,
  but it is the AI that sends the confirmation, so keep tool approval on in your AI app.
- Sign-in is OAuth 2.1 with PKCE and dynamic client registration. Access tokens last 1 hour, refresh tokens 90 days
  and change on every use. Only hashes are stored.
- **Settings → AI apps** lists what's connected, with **Disconnect**. Changing or resetting the password disconnects
  everything.
- Other people's notes and photos are never available. Photos can't be read through MCP at all.
- What an AI reads is sent to the company that runs it. For group admins that includes members' names and times, so
  tell your group.

## Reminders and automatic checks

An MCP server can't start a conversation. For a daily check, use a scheduled task in your AI app, for example:
"Who in my OJT group hasn't logged today?" `send_reminder` puts a message in the member's notification bell (one per
person per hour).

## Configuration

`PUBLIC_URL` (for example `https://ojt.example.com`) fixes the address used in the sign-in metadata. Without it the
address is worked out from each request, including `X-Forwarded-Proto` from your proxy.
