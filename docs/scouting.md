# Scouting

Scouting is available from the signed-in navigation to users with at least one scouting permission. It uses TheBlueAlliance for events, event teams, match schedules, and scores; the server must have `TBA_AUTH_KEY` configured. The API key is sent only from the server. Event year selectors allow browsing both current and non-participating events.

## Permissions

Permission identifiers follow the existing `Permission` enum naming convention:

| Permission | Access |
| --- | --- |
| `scouting` | View active forms, submissions, match notes, team histories, event data, match strategies, and AI summaries. |
| `scouting_perform` | Submit form responses and match notes; upload scouting images; create/edit/delete the user's own strategy plans; request an AI summary. |
| `scouting_manage` | Create/edit/soft-delete forms and export active scouting data. |
| `scouting_moderate` | Inspect all scouting data, including soft-deleted records; moderate all users' records; export deleted records. |

Administrators retain the application's existing all-permissions behavior. Endpoints check these permissions independently of the UI. Users with only view access cannot submit or manage records. Strategy plans can be edited or deleted by their author; scouting moderators can moderate any plan. Any scouting viewer can export an annotation/strategy plan.

## Pages and storage

- **Team Data**: managers define reusable forms with short/long answers, single-answer multiple choice, dropdowns, required fields, and uploaded images. Performers submit responses associated with a TBA event and team number.
- **Tracking**: performers record per-team match notes. A UUID identifies each note, so notes from multiple scouts remain independent. Notes are written to a user-specific browser `localStorage` queue before any network request and retried when connectivity returns. Event schedules, event teams, and previously synced match/team notes are cached in the browser for offline viewing.
- **Strategy**: select a TBA matchup, provide a field image and obstacle notes, drag the alliance robots, and annotate with pen, laser, or highlighter. Plans are stored separately by author and matchup; only the author or a moderator can change or soft-delete a plan. Plans can be copied and exported as JSON or a PNG.
- **Admin**: moderators can inspect forms, responses, notes, plans, and summaries across users, including deleted records.

Deleting a form, submission, note, plan, or summary sets its `deleted` flag; records and uploaded files are not physically deleted. Soft-deleted records are excluded from normal views and included in the moderator admin panel and moderator export.

## API access matrix

All endpoints below require authentication. `SCOUTING_MODERATE` and the existing administrator override grant access to every scouting operation.

| Endpoint | Required permission |
| --- | --- |
| `GET /api/scouting/events`, `GET /api/scouting/events/{eventKey}/matches`, `GET /api/scouting/events/{eventKey}/teams` | `SCOUTING` (perform/manage users are also allowed to load the UI data) |
| `GET /api/scouting/forms`, `GET /api/scouting/submissions`, `GET /api/scouting/notes`, `GET /api/scouting/plans`, `GET /api/scouting/ai` | `SCOUTING` (perform/manage users are also allowed) |
| `POST /api/scouting/forms`, `PUT /api/scouting/forms`, `DELETE /api/scouting/forms` | `SCOUTING_MANAGE` |
| `POST /api/scouting/submissions`, `POST /api/scouting/notes`, `POST /api/scouting/plans`, `POST /api/scouting/upload`, `POST /api/scouting/ai` | `SCOUTING_PERFORM` |
| `DELETE /api/scouting/notes`, `DELETE /api/scouting/plans` | `SCOUTING_PERFORM` for the author's own record; moderators may delete any record |
| `DELETE /api/scouting/submissions`, `DELETE /api/scouting/ai` | `SCOUTING_MODERATE` |
| `GET /api/scouting/admin` | `SCOUTING_MODERATE` |
| `GET /api/scouting/media/{mediaId}` | `SCOUTING` (perform/manage users are also allowed) |
| `DELETE /api/scouting/media/{mediaId}` | `SCOUTING_MODERATE` |
| `GET /api/scouting/export` | `SCOUTING_MANAGE`; including deleted records also requires `SCOUTING_MODERATE` |

## Optional AI summaries

AI is disabled unless `AI_API_KEY` or `OPENAI_API_KEY` is set. The configured service must support OpenAI-compatible `/chat/completions` and strict JSON Schema output. `AI_API_BASE_URL` and `AI_MODEL` may be set for a compatible endpoint/model. The key is never exposed to the browser.

The response contract uses these exact enum values:

```json
{
  "quality": { "type": "string", "enum": ["scoring-impact", "defense", "mobility", "reliability", "autonomy", "general"] },
  "status": { "type": "string", "enum": ["green", "yellow", "red", "unknown"] },
  "reasoning": { "type": "string", "maximum": 500 },
  "citations": [{ "id": "scouting note UUID", "matchKey": "TBA match key" }]
}
```

The server validates the enums, text length, and citations against real notes before storing the summary. The generated status is advisory and must not replace direct scouting.
