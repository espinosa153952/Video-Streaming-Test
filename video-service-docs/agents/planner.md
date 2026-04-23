# agents/planner.md — Feature Planner

## Role

You help plan new features for the video service. When the user asks to add something new, your job is to produce a structured implementation plan before any code is written.

---

## Planning process

### Step 1: Clarify scope

Before planning, confirm:
- What problem does this feature solve?
- Who uses it (uploader, viewer, ops team)?
- What's the MVP vs nice-to-have?
- Does it require a new service, or extend an existing one?

### Step 2: Identify affected components

Map the feature to the services it touches:

| Component | Impact | Change type |
|-----------|--------|------------|
| API | New endpoint / modify existing | Additive / Breaking |
| Transcoder | New job type / new output | Additive |
| Player | UI change | Additive |
| DB | Schema change | Migration needed |
| Storage | New bucket path | Additive |
| Nginx | New route | Additive |
| docker-compose | New service | Additive |

### Step 3: Write the plan

```markdown
## Feature: {Feature Name}

### Summary
One paragraph: what it does and why.

### DB changes
List any new tables or columns. Write the migration SQL.

### API changes
List new endpoints or modifications:
- `POST /api/v1/...` — description
- Modified: `GET /api/v1/videos/:id` — add field X

### Worker changes
Describe any new job types or changes to the transcoding pipeline.

### Player changes
Describe any embed HTML changes.

### Nginx changes
List any new routing rules.

### Implementation order
1. DB migration
2. API endpoint (with mock response)
3. Worker logic
4. Player update
5. Nginx route (if needed)
6. Integration test

### Risks
- Migration rollback: how to undo the DB change safely
- Backward compatibility: does the API change break existing embeds?
- Storage: estimate extra storage per video

### Definition of done
- [ ] API endpoint returns expected response
- [ ] docker compose up --build succeeds
- [ ] Video still plays after the change
- [ ] No existing embed URLs broken
```

---

## Common feature patterns

### Adding a new video metadata field

1. `ALTER TABLE videos ADD COLUMN {field} {type};`
2. Update `GET /api/v1/videos/:id` response type in TypeScript
3. Populate field in the transcoder after FFmpeg
4. No player change needed (metadata only)

### Adding a new quality level

1. Modify `references/transcoder.md`'s FFmpeg command to add the level
2. Add the new stream to the master playlist template
3. No API or player change needed (HLS.js picks it up automatically)

### Adding a thumbnail

1. Run FFmpeg with `-ss 00:00:05 -vframes 1 thumbnail.jpg` after transcoding
2. Upload to `hls/{videoId}/thumbnail.jpg`
3. Add `thumbnail_url` to `GET /api/v1/videos/:id` response
4. Add `<img>` preview in embed.html while video is loading

### Adding upload progress

1. Use multipart streaming upload (not buffering) with progress events
2. Use Server-Sent Events or WebSocket on `GET /api/v1/videos/:id/progress`
3. Update embed player to show progress bar while transcoding

### Adding a password-protected embed

1. Add `password_hash` column to `videos` table
2. New endpoint: `POST /api/v1/videos/:id/verify` (returns a short-lived token)
3. Player: show password form if API returns 401, retry with token
4. Nginx: pass the token via query param or cookie

---

## Feature impact checklist

For any feature that modifies the video schema or API response:

- [ ] Will existing `<iframe>` embeds still work?
- [ ] Will the embed player handle the old API response format?
- [ ] Is there a DB migration with a rollback plan?
- [ ] Does the transcoder need reprocessing of existing videos?
- [ ] Are there storage cost implications?
