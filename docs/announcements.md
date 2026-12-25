# Announcements

Announcements remain in the Communications navigation and reuse chats, messages, reactions, attachments, and soft-deletion behavior. Announcement metadata and channel audiences are stored separately; comments are messages linked to their parent announcement.

## Permissions and endpoint restrictions

| Permission | Restriction |
| --- | --- |
| `ANNOUNCEMENTS` | Required to visit the announcements page and read channels, announcements, and comments. |
| `ANNOUNCEMENTS_CREATE` | Required with `ANNOUNCEMENTS` to publish announcements; permits editing and deleting the user's own announcements. |
| `ANNOUNCEMENTS_MODERATE` | Required with `ANNOUNCEMENTS` to create channels and edit or delete any announcement. Moderator edits retain the original author and record the editor's identity. Also grants access to the announcement admin view. |
| `announcement_reply` | Required to post, edit, or delete one's own comments. Comments are enabled by default and can be disabled per announcement by its author or a moderator; disabling comments prevents new comments while existing comments remain readable. |
| `announcement_react` | Required to add or remove reactions on announcements and comments. There are no per-announcement reaction restrictions. |
| `attachment_upload` | Required to upload attachments; announcement and comment endpoints verify that attached files belong to the current user and have not already been associated with a message. Uploads are limited to 25 MB per file and 10 files per message. |
| `attachment_view` | Required to download attachments. Announcement files are additionally restricted to users who can view their channel; chat files remain limited to chat participants. |

The page routes enforce read/moderation permissions through route rules and page loaders. Every API handler also checks its own permissions because API routes do not inherit the page-route checks. Unauthorized moderator page/API requests are hidden with a 404; other unauthorized API operations return 403.

## Channels

Only users with `ANNOUNCEMENTS_MODERATE` can create channels. Each channel has a name and optional audience lists of user IDs, subteam names, and numeric role IDs. An empty audience means the channel is global; otherwise a user is included when they match at least one configured audience list. The administrator view includes audience settings so restrictions can be inspected.

## Retention and administration

Deleting an announcement or comment sets the existing message's `deleted` flag; it does not remove content from storage. Deleted channels are also marked deleted rather than removed. The moderator-only announcement admin page displays retained announcement records, deleted state, audience settings, attachments, authors/editors, and message edit history.

## UI and feature scope

Use the existing Button, Input, IconButton, and Toast components and the established Communications/chat styling. Keep announcement tools under Communications; do not add new component styles or a new UI paradigm. AI features are not part of this subsystem.

Announcement-specific server and browser tests belong in `tests/server/announcements.spec.ts`, separate from the existing chat suites, and cover permission and comments-toggle behavior.
