# God's Meme

An English meme demo deployed as one Next.js application on Vercel. The server uses the OpenAI SDK with **DeepSeek's official API**, `https://api.deepseek.com`, and **`deepseek-flash`**. No GPU or separate Python service is required.

The demo's active catalog contains **100 templates / 300 public Blob images**, with `origin`, `drawn`, and `inpainting` for every template. [The subset manifest](data/demo-subset.json) records the allowed IDs: the previous 20 upload-test templates plus 80 evenly sampled from the remaining full catalog. Recommendations and built-in template reads use only `data/templates.json`; old cached recommendations are checked against it, and stored jobs cannot read removed templates. Custom user uploads remain available as a separate feature.

## Image pipeline

Each catalog entry links the three variants by template ID and filename:

| Variant | Purpose |
| --- | --- |
| `origin` | The template picker and the model's secondary cultural/context reference. |
| `drawn` | The model's first image, with red caption-region outlines. Region IDs are supplied separately in JSON, in the original metadata order. |
| `inpainting` | The only image used for final composition. Sharp draws the new captions here, so neither red annotations nor old captions enter the output. |

The importer converts legacy `[y1,x1,y2,x2]` boxes to `[x1,y1,x2,y2]`. It verifies all three images exist, their dimensions agree, and text regions are usable. It clips coordinates at image edges and records rejected entries in `data/import-report.json`. Original source data is never modified.

Template retrieval first ranks the catalog by keyword/category matches, then asks the model to choose five of the top 30 candidates. Text tasks and vision tasks use the same configurable model. Responses use JSON mode and server-side schema validation, including exact caption counts and valid region IDs.

The picker keeps the first three recommended templates and attempts two original code-drawn candidates in parallel for slots four and five. Both attempts share a **10-second deadline**, including the model request, image rendering, and storage. Each unfinished or invalid candidate independently falls back to its original recommended template. A returned list is cached for the session; late results never change it. Drawing instructions are validated geometry, not executable model code. Each successful candidate has an `origin` preview, a `drawn` annotation, and a clean `inpainting` base with two reserved caption regions, so selection, generation, regeneration, and download use the same existing pipeline. Each attempted candidate consumes one additional logical model operation from the session budget, with no SDK or invalid-output retry for these optional requests.

Each new candidate list randomly samples two distinct art directions from eight common meme structures: expectation vs. reality, Two Buttons, distracted choice, This Is Fine, Expanding Brain, domino effect, Stonks, and loading/error windows. Their prompts live in `lib/server/code-template-directions.ts`; each adapts the structure to the user's topic with original characters and props. Refreshing reuses the cached list rather than resampling.

Question and caption generation reuse the self-hosted backend's original prompt files verbatim. The server appends separate requirements for the API response, image variants/regions, regeneration, and mobile choices (four distinct options, at most three words and 16 characters each). The original 20-word question limit is also validated. See [prompt sources and adaptations](prompts/README.md) to review or edit the original framework and the added requirements.

Custom uploads use a new caption band below the image. Existing picture content, including any existing text, is preserved. This mode does not remove text or alter visual objects. “Add elements” / “Remove elements” changes what captions mention; “Change style” changes caption tone.

## Local setup

Use **Node.js 22** and pnpm 10:

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env.local
```

Set `DEEPSEEK_API_KEY` in `.env.local`. `MEME_DATA_DIR` points to the directory containing `Eimages_origin`, `Eimages_drawn`, and `Eimages_inpainting`.

The repository's active catalog is already published and does not need a local image mount at runtime. The original dataset has 3,916 valid templates. The following import command rebuilds the **full catalog**, replacing the active 100-template subset; do not run it for ordinary demo deployment:

```bash
pnpm data:import \
  --source /mnt/ws-jfs/mnt/posttrain/i-niuyazhe/model/Eimages \
  --metadata /home/i-niuyazhe/code/meme/MemeGenerator/assets/base_image_data.json \
  --labels /home/i-niuyazhe/code/meme/MemeGenerator/assets/base_image_data_update.json
```

Then run:

```bash
pnpm dev
```

Without Blob/Redis credentials, local development stores images and session/job state in ignored `.data/`. In Vercel, both remote storage services are required; the app never falls back to an instance's local filesystem there.

## Vercel deployment

完整中文操作步骤见 **[Vercel 部署操作指南](docs/vercel-deployment.md)**，包括云服务配置、图片发布/恢复、Preview 和 Production 部署、手机验收及故障排查。

```bash
pnpm deploy:check --before-publish
pnpm data:publish --dry-run
pnpm data:publish
pnpm data:verify
pnpm deploy:check --online
# After deploying to Vercel (real, billable model calls):
pnpm deploy:smoke --url https://YOUR-DEPLOYMENT.vercel.app
```

1. Create a Vercel project for this repository, using the Next.js preset, Node.js 22, and Fluid compute.
2. Connect a **public Vercel Blob store** and **Upstash Redis**, and configure these server-only environment variables:

   ```text
   DEEPSEEK_API_KEY
   OPENAI_BASE_URL=https://api.deepseek.com
   OPENAI_MODEL=deepseek-flash
   BLOB_READ_WRITE_TOKEN
   UPSTASH_REDIS_REST_URL
   UPSTASH_REDIS_REST_TOKEN
   DAILY_MODEL_CALL_LIMIT=100
   ```

3. Put `BLOB_READ_WRITE_TOKEN` and `MEME_DATA_DIR` in your local `.env.local`, then publish the catalog assets:

   ```bash
   pnpm data:publish
   ```

   This uploads all three variants of every valid template, then updates `data/templates.json` to contain public Blob URLs. It resumes interrupted uploads by listing existing objects. Re-running `data:import` resets the catalog to local paths; publish again before deploying. The publisher never deletes or overwrites existing template objects.

4. Commit the updated catalog and deploy. Runtime tracing includes the catalog and the bundled DejaVu font; the mounted dataset and Python model directories are not needed on Vercel. `BACKEND_URL` and `DEFAULT_UID` are no longer used.
5. Exercise the real model in a Preview deployment: create a meme, regenerate each modification type, upload an image, and download the result.

Browser uploads go directly to Blob with short-lived, server-authorized tokens, preserving the 10 MB upload limit without routing the file through Vercel's default 4.5 MB request-body limit. The finalize endpoint validates the Blob path and ownership, normalizes the image, creates the caption-band variants, and deletes the original staging upload.

All stored images use public Blob URLs. Use this demo with content suitable for public hosting. Session/job metadata expires after 24 hours; Blob images remain until removed through the Blob dashboard. Set a storage cleanup policy appropriate to the demo's lifetime.

## Experimental search and code drawing

The independent [B-plan experiment](docs/experiment-b.md) compares two memes composed over web images with two illustrations drawn entirely from model-generated geometry. Run `pnpm experiment:b` with the local DeepSeek key to create `.data/b-plan/report.html`, PNGs, SVGs, drawing JSON, and search provenance. This offline CLI makes real, billable model calls. The application now also offers two optional code-drawn candidates as described above; those requests draw directly from user intent and do not wait for web image searches. Completed offline outputs can be reused with `--reuse-search --reuse-scenes`.

## Sessions, jobs, and limits

- The server creates an anonymous session in an HttpOnly, SameSite=Lax cookie. A browser-supplied UID alone cannot access another session. Local storage retains only UI state and request IDs.
- Each generation has a browser-persisted UUID. Redis locking and stored jobs deduplicate concurrent submissions of the same request. One session can run one generation at a time.
- The request returns a job ID immediately. Next.js `after()` runs the bounded generation within the function's 300-second duration; the browser polls short status requests. This is a small-demo job mechanism, not a durable external queue. A terminated function is reported as timed out after 270 seconds. A new user action creates a new request ID; polling never triggers another paid model call.
- Per-session rate limits and a default budget of 100 logical model operations per UTC day cover recommendations, questions, and generation. Model SDK transport retries and invalid-JSON retries can produce more than one provider request per operation.
- Local filesystem locks also work across development workers. Vercel uses shared Redis locks and state.
- File uploads are capped at 10 MB and image decoding at 20 megapixels. JPEG, PNG, WebP, and GIF uploads are normalized to a single static image.

## Validation

```bash
pnpm typecheck
pnpm test:deploy
pnpm test:catalog
pnpm test:render
pnpm test:code-templates
pnpm test:experiment-b
pnpm test
pnpm build
```

`pnpm test` starts an isolated local OpenAI-compatible stub and the Next.js server. It exercises registration, recommendations, questions, template variant delivery, actual Sharp composition, file upload, duplicate requests, all three regeneration actions, session isolation, malformed/upstream errors, and 20 concurrent user sessions. It does **not** use a real DeepSeek key, evaluate humor quality, or validate production Blob/Redis connectivity.

The rendering test verifies at pixel level that only caption-region pixels change on the clean inpainting image. Real API and Vercel validation require your account credentials.

With the local application running and a real key configured, `node scripts/smoke-local.mjs` exercises the entire HTTP workflow against DeepSeek and writes a preview to ignored `.data/live-smoke.png`. This makes real, billable model requests.

References: [DeepSeek API setup](https://api-docs.deepseek.com/), [Vision](https://api-docs.deepseek.com/guides/vision), [JSON output](https://api-docs.deepseek.com/guides/json_mode), [Vercel function limits](https://vercel.com/docs/functions/limitations).
