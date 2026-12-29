# Announcements

Announcements remain in the Communications navigation and reuse chats, messages, reactions, attachments, and soft-deletion behavior. Announcement metadata and channel audiences are stored separately; comments are messages linked to their parent announcement. Announcement channels are strictly isolated from direct chat APIs (`/api/messages/[chatId]`) and the Chat Admin panel (`/api/messages/admin*`).

## Permissions and endpoint matrix

| Endpoint | Method | Required Permissions | Notes |
| --- | --- | --- | --- |
| `/messages/announcements` | `GET` (page) | `exist`, `ANNOUNCEMENTS` | Redirects unauthorized users via `sitemap.ts`. |
| `/messages/announcements/admin` | `GET` (page) | `exist`, `ANNOUNCEMENTS`, `ANNOUNCEMENTS_MODERATE` | Returns `404` when unauthorized (omitted from `sitemap.ts`). |
| `/api/announcements` | `GET` | `exist`, `ANNOUNCEMENTS` | Returns visible channels and active announcements (attachments filtered by `attachment_view`). |
| `/api/announcements` | `POST` | `exist`, `ANNOUNCEMENTS`, `ANNOUNCEMENTS_CREATE` | Publishes an announcement (`commentsEnabled` defaults to `true`). Attachments require `attachment_upload`. |
| `/api/announcements/channels` | `GET` | `exist`, `ANNOUNCEMENTS` | Lists visible non-deleted channels (moderators see all non-deleted channels). |
| `/api/announcements/channels` | `POST` | `exist`, `ANNOUNCEMENTS`, `ANNOUNCEMENTS_MODERATE` | Creates a channel with optional audience filters. |
| `/api/announcements/channels?channelId=...` | `DELETE` | `exist`, `ANNOUNCEMENTS`, `ANNOUNCEMENTS_MODERATE` | Soft-deletes channel (`deleted = true`). |
| `/api/announcements/[announcementId]` | `PATCH` | `exist`, `ANNOUNCEMENTS` + (`ANNOUNCEMENTS_MODERATE` or owner with `ANNOUNCEMENTS_CREATE`) | Updates content and/or `commentsEnabled` inside a transaction; records `editedBy` in `editHistory` and `lastEditedBy`. |
| `/api/announcements/[announcementId]` | `DELETE` | `exist`, `ANNOUNCEMENTS` + (`ANNOUNCEMENTS_MODERATE` or owner with `ANNOUNCEMENTS_CREATE`) | Soft-deletes announcement (`messages.deleted = true`). |
| `/api/announcements/[announcementId]` | `PUT` | `exist`, `ANNOUNCEMENTS`, `announcement_react` | Adds/removes reaction (no per-announcement reaction limits). |
| `/api/announcements/[announcementId]/comments` | `GET` | `exist`, `ANNOUNCEMENTS` | Lists non-deleted comments sorted numerically by Snowflake ID. |
| `/api/announcements/[announcementId]/comments` | `POST` | `exist`, `ANNOUNCEMENTS`, `announcement_reply` | Blocked with `403` when `commentsEnabled` is `false`. |
| `/api/announcements/[announcementId]/comments` | `PATCH` | `exist`, `ANNOUNCEMENTS`, `announcement_reply` (author) | Edits own comment and appends `editHistory` with `editedBy`. |
| `/api/announcements/[announcementId]/comments` | `DELETE` | `exist`, `ANNOUNCEMENTS` + (`ANNOUNCEMENTS_MODERATE` or author with `announcement_reply`) | Soft-deletes comment (`messages.deleted = true`). |
| `/api/announcements/[announcementId]/comments` | `PUT` | `exist`, `ANNOUNCEMENTS`, `announcement_react` | Adds/removes reaction on a comment. |
| `/api/announcements/admin` | `GET` | `exist`, `ANNOUNCEMENTS`, `ANNOUNCEMENTS_MODERATE` | Returns `404` when unauthorized. Exposes active & soft-deleted channels, announcements, comments, resolved names, and edit history. |
| `/upload/attachments` | `POST` | `exist`, `attachment_upload` + (`message` or (`ANNOUNCEMENTS` + (`ANNOUNCEMENTS_CREATE` or `announcement_reply`))) | Max 25 MB per file, max 10 attachments per message. |
| `/files/attachments/[file]` | `GET` | `exist`, `attachment_view` + channel/chat access | Moderators (`ANNOUNCEMENTS_MODERATE`) and Chat Admins can inspect deleted item attachments. |

## Granular channel audience rules

- Empty `userIds`, `subteams`, and `roles` → **global** (all users with `ANNOUNCEMENTS`).
- Explicit `userIds` → always grants access to those specific users.
- Both `subteams` and `roles` non-empty → requires matching **both** (AND), e.g., `subteams: ["Mechanical"], roles: [Role.lead]` matches only Mechanical leads.
- Only `subteams` OR only `roles` non-empty → matches users in that list.
- Moderators (`ANNOUNCEMENTS_MODERATE` or `Role.administrator`) can view and moderate all non-deleted channels.

## Retention and administration

Deleting an announcement, comment, or channel only sets `deleted = true`; content remains retained and visible to moderators in `/messages/announcements/admin`. Chat Admin (`DELETE /api/messages/admin`) explicitly excludes announcement channels so announcements can never be hard-deleted or leaked into chat logs.

## UI and tests

Use existing `Button`, `Input`, `IconButton`, `Spinner`, `Dialog`, `Toast`, and `SidebarContent` components under Communications. AI features are not part of this subsystem.

Isolated tests live in:
- `tests/server/announcements.spec.ts`
- `tests/page/announcements.spec.ts`
