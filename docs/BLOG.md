# Blog publishing

The Gutters service keeps blog drafts and published snapshots in `blog.sqlite3` beside the configured lead database. The file is created on first blog access when `GUTTERS_BLOG_ENABLED=true`. The default is off. Published posts can be read anonymously. Editing and publication require the existing owner bearer and canonical API origin.

## Owner workflow

Use Node 24 or later on a trusted operator machine. Supply the existing `GUTTERS_OWNER_TOKEN` privately in the process environment and set `GUTTERS_PUBLIC_ORIGIN` to the reviewed API origin from `server/deploy/public-service.json`, or to the exact loopback staging origin. Run the CLI from the repository root. Keep draft JSON outside `site/` and out of Git.

1. Write a JSON file with `title`, `body`, and `media`. The title is one line of up to 120 characters. Body text can span lines and is limited to 8,000 characters. Start with an empty media array for a text-only post.
2. Run `node server/blog-owner.mjs save SLUG 0 FILE.json` for a new draft. Use lower-case ASCII words or digits separated by single hyphens, up to 80 characters. The slug is the permanent address.
3. Read the saved draft privately with `node server/blog-owner.mjs get SLUG`. Review the text, media, and returned revision. Only the owner can read a draft.
4. Run `node server/blog-owner.mjs publish SLUG REVISION` with the revision you just reviewed. Read back `GET /blog/posts/SLUG` to check the published snapshot.
5. To edit, save the revised JSON using the current owner revision. Readers continue to see the previous published snapshot until you publish again. To withdraw it, run `node server/blog-owner.mjs unpublish SLUG REVISION`. Withdrawal keeps the editable draft.

If a write loses its response, retry the identical command with the same revision and file. A conflicting revision returns HTTP 409. Read the current draft and reconcile it before another write.

### Media

A post can contain up to eight entries. An image takes `{"type":"image","url":"…","alt":"…","caption":"…"}`. Select the full HTTPS URL of a reviewed public photograph from `BLOG_IMAGES` in `server/src/blog-content.mjs`. The catalogue test pins its type, byte limit and SHA-256 digest to the corresponding checked-in public asset. Add other approved site photos through code review. Keep customer intake photos private.

A video takes `{"type":"video","url":"https://www.youtube.com/watch?v=VIDEO_ID","caption":"…"}`, replacing `VIDEO_ID` with the eleven-character ID. Choose a video authorized for public use. For spoken content, verify its caption track on the provider. The entry caption describes the video on the page. Image alt text is limited to 240 characters and media captions to 320. Submit plain text and exact URLs. The maximum request is 24,000 bytes. File bodies, arbitrary embeds and HTML are rejected.

## HTTP routes

| Method and path | Body | Result |
| --- | --- | --- |
| `GET /blog/posts` | — | Published titles/slugs/dates, newest first, up to 50. Pass the URL-encoded `nextCursor` as `?cursor=` for the next page. |
| `GET /blog/posts/:slug` | — | Published snapshot, or 404 for absent, draft-only and withdrawn posts. |
| `GET /owner/api/blog/posts/:slug` | — | Private draft, current revision, published revision/date. |
| `PUT /owner/api/blog/posts/:slug` | `{"revision":0,"post":{…}}` | Save a new draft. Supply the current revision to edit. |
| `POST /owner/api/blog/posts/:slug/publish` | `{"revision":N}` | Publish the reviewed snapshot. |
| `POST /owner/api/blog/posts/:slug/unpublish` | `{"revision":N}` | Withdraw its public snapshot. |

## Staging, backup and rollback

For isolated staging, run `npm run dev` with a free `GUTTERS_PREVIEW_PORT`, `GUTTERS_BLOG_ENABLED=true` and `GUTTERS_EMAIL_ENABLED=false`. The preview binds to loopback and keeps its owner key, lead fixture database, and blog database under ignored `.preview-data/`. Use the preview key only with that listener.

Run `python server/deploy/backup_blog.py SOURCE NEW_DESTINATION` to take an online blog snapshot. Use an existing private directory with file hard-link support and a new filename for each copy. The helper verifies the blog identity, schema, row counts, SQLite integrity and foreign keys. Exercise restore by running it again from the backup to a fresh offline destination, then opening that copy in isolated staging. Backups contain private drafts.

For a content correction, withdraw the post or publish a corrected draft. For a software rollback, disable the blog setting on the next authorized service restart and retain the blog file. If a data restore is needed, during a controlled service stop preserve the current blog file and any SQLite sidecars together, place the verified restored file at the blog path with the service user's private ownership and permissions, and start only the Gutters unit. Never restore a blog copy over the lead database.

Deploying a backend revision requires the reviewed archive, backup and service restart documented in [the Ubuntu upgrade instructions](../server/deploy/UPGRADE.md). Enable the blog in the protected service environment during that maintenance window, then verify the public feed and owner access independently. The marketing site follows its separate manual Pages deployment.
