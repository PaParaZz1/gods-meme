# Vercel 部署操作指南

这份指南对应当前 Next.js + DeepSeek 后端。目标是把网页、API 和图片合成部署到一个 Vercel 项目；模板图片、上传图和生成结果放在 **public Vercel Blob**，会话和生成任务状态放在 **Upstash Redis**。

当前 demo 的 `data/templates.json` 已限定为 **100 个模板**，每个模板的 `origin`、`drawn`、`inpainting` 均已发布到 public Blob，共 **300 张图片、15,564,243 字节（约 15.56 MB）**，并已全部下载校验内容哈希与尺寸。`data/demo-subset.json` 记录这 100 个模板的 ID：保留此前测试的 20 个模板，再从其余图库中均匀补选 80 个。已有云端索引可以直接部署，无需重新导入或上传。

原始完整图库为 3,916 个有效模板 / 11,748 张图片，原索引已备份至本机 `.data/deploy/demo-100/full-catalog-before-demo-100.json`（不进入 Git）。运行 `pnpm data:import` 会恢复完整图库并覆盖当前子集，不应在普通部署时执行。推荐、模板读取与历史任务读取均以当前索引为准；自定义上传仍是独立功能。所有命令从项目根目录运行。

## 1. 准备运行环境和云服务

使用最新版 Node.js **22.x** 和 pnpm **10.x**。脚本使用 Node 22 的 `--env-file-if-exists`；过早的 Node 22 小版本请先升级。

```bash
node --version
pnpm --version
pnpm install --frozen-lockfile
```

在 Vercel 创建/导入 Git 项目，选择 Next.js 框架。添加以下服务，并关联到需要部署的 Preview、Production 环境：

1. **Vercel Blob：选择 public 存储**，获取 `BLOB_READ_WRITE_TOKEN`。
2. **Upstash Redis：通过 Marketplace 连接或使用已有实例**，获取 REST URL 和 REST token。这里使用 REST 凭证，不使用 `redis://` TCP 连接串。
3. 准备 DeepSeek API Key，确认账号可用、模型 `deepseek-flash` 可用。

首次部署可以让 Preview 和 Production 使用同一 Blob/Redis。Preview 测试也会写入生成图片、任务和会话。图片使用公开 URL；会话元数据有过期时间，Blob 图片需另行管理生命周期。

## 2. 配置环境变量

已有 `.env.local` 时直接编辑，保留现有 DeepSeek Key。只有全新 checkout、尚无该文件时才从 `.env.example` 复制。

| 变量 | 本地发布/检查 | Vercel 运行时 | 值或用途 |
| --- | --- | --- | --- |
| `DEEPSEEK_API_KEY` | 在线检查时需要 | 必需 | DeepSeek Key |
| `OPENAI_BASE_URL` | 建议显式配置 | 建议显式配置 | `https://api.deepseek.com` |
| `OPENAI_MODEL` | 建议显式配置 | 建议显式配置 | `deepseek-flash` |
| `BLOB_READ_WRITE_TOKEN` | 正式发布/在线检查需要 | 必需 | public Blob 的读写 token |
| `UPSTASH_REDIS_REST_URL` | 在线检查时需要 | 二选一组 | `https://...upstash.io`，与 `UPSTASH_REDIS_REST_TOKEN` 配套 |
| `UPSTASH_REDIS_REST_TOKEN` | 在线检查时需要 | 二选一组 | Redis REST 读写 token |
| `KV_REST_API_URL` | 可替代上面的 URL | 二选一组 | Vercel 集成生成的 REST URL，与 `KV_REST_API_TOKEN` 配套 |
| `KV_REST_API_TOKEN` | 可替代上面的 token | 二选一组 | Vercel 集成生成的 REST 读写 token |
| `DAILY_MODEL_CALL_LIMIT` | 可选 | 建议配置 | 默认 `100`，是**每个匿名会话**每天的逻辑模型操作数，重试可能产生额外提供商请求 |
| `MEME_DATA_DIR` | 索引仍有本地图片时需要 | 无需配置 | `/mnt/ws-jfs/mnt/posttrain/i-niuyazhe/model/Eimages` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | 受 Deployment Protection 保护时供冒烟脚本使用 | 应用无需此变量 | 可选；从 Vercel 的保护设置获取 |

`.env.local` 不会随 Git 部署。需要在 Vercel 环境变量设置中配置相应变量，并选中 Preview 和 Production。环境变量修改后重新部署才会用于新函数实例。凭证使用服务端变量名，不加 `NEXT_PUBLIC_`。

Redis 只需配置上面两组中的完整一组；两组都完整时优先使用 `UPSTASH_REDIS_REST_*`。代码不会跨组拼接 URL 和 token，也不使用 `REDIS_URL` / `KV_URL` 的 TCP 连接串或 `KV_REST_API_READ_ONLY_TOKEN`（注册、任务和限流都需要写入）。如果集成使用了自定义变量前缀，请将其值配置到上面任一标准组。

检查配置；这一步默认离线，不上传、不生成图片、不打印凭证：

```bash
pnpm deploy:check --before-publish
```

补上 `--online`，额外执行 Blob 列表读取、Redis PING、DeepSeek `/models` 查询，确认凭证和所选模型可用。它不会调用模型生成，不会写 Redis 数据或上传图片；服务商可能按请求计量。

```bash
pnpm deploy:check --before-publish --online
```

任何 `[FAIL]` 都会使命令返回非零退出码。先修复提示的问题。

## 3. 预演并发布模板图片

当前 100 个模板已发布完成，可以直接跳到第 4 节验证。以下流程用于后续新增或重新发布素材；发布脚本只处理当前索引中的模板，不会自行扩大到完整图库。

在能访问原始数据的机器上操作，数据目录应包含：

```text
Eimages/
  Eimages_origin/
  Eimages_drawn/
  Eimages_inpainting/
```

先预演：检查每张本地文件存在且非空，统计图片数量和本地文件总字节数。这一步没有网络请求，不需要 Blob token，不修改文件。挂载文件系统上逐文件检查可能较慢。

```bash
pnpm data:publish --dry-run
```

确认预演通过后执行正式发布。此命令会向 Blob 上传对象，产生存储/请求用量：

```bash
pnpm data:publish
```

默认 6 路并发，可调至 1–16；网络不稳定时降低并发：

```bash
pnpm data:publish --concurrency 3
```

发布行为：

- 上传前检查所有本地源文件，避免上传到一半才发现缺图。
- 对象路径固定为 `templates/v1/<template-id>/<origin|drawn|inpainting>.jpg`，不覆盖或删除已有对象。
- 列出当前存储中已有对象，跳过已上传的图片。中断后重新运行相同命令即可续传。
- 已经是云端 URL 的索引会与当前 token 对应的存储核对；存储不匹配时停止，避免误以为迁移成功。
- 所有图片就绪后，才备份并原子替换 `data/templates.json`，将本地路径改为 Blob URL。上传失败时保持原索引，已成功上传的对象保留供下次复用。
- 备份位于 `.data/deploy/templates-before-publish-<timestamp>.json`，汇总位于 `.data/deploy/publish-report.json`。

不要并行运行多个导入/发布进程。`templates/v1/` 中的对象按不可变文件使用；修改源图后不会自动覆盖同一路径。需要更新素材版本或切换 Blob 存储时，应规划新路径/重新发布索引，而不是直接复用旧存储的索引。

## 4. 验证云端图片并提交索引

默认从整个目录中均匀选 5 个模板，下载它们的三个版本，共 15 张图，验证 HTTP 状态、图片类型、图片元数据和宽高。全目录仍会检查是否遗留本地路径。

```bash
pnpm data:verify
```

扩大抽样，或执行全量下载校验：

```bash
pnpm data:verify --sample 30
pnpm data:verify --all --concurrency 6
```

`--all` 会下载当前索引的全部图片（当前为 100 个模板 / 300 张图片），产生相应流量。检查结果在 `.data/deploy/verify-report.json`；任何图片失败都返回非零退出码。抽样通过不代表所有图片均已下载验证。本次首次发布的 300 张全量哈希校验记录在 `.data/deploy/demo-100/verification-report.json`。

随后执行最终准备检查。此时不再使用 `--before-publish`，所有图片必须已是 HTTPS URL：

```bash
pnpm deploy:check --online
pnpm test:deploy
pnpm typecheck
pnpm build
```

确认索引差异后提交并推送：

```bash
git diff --stat -- data/templates.json
git add data/templates.json
git commit -m "chore: publish meme template assets to Vercel Blob"
git push
```

重新执行 `pnpm data:import` 会把索引恢复为完整图库的本地路径，同时解除当前 100 模板子集限制。若必须重新导入，应先依据 `data/demo-subset.json` 过滤回这 100 个 ID，再发布、验证、提交，才能维持当前 demo 的范围。

## 5. 部署 Preview

项目设置使用：

| 设置 | 值 |
| --- | --- |
| Framework Preset | Next.js |
| Node.js | 22.x |
| Install Command | `pnpm install --frozen-lockfile` |
| Build Command | `pnpm build` |
| Output Directory | Next.js 默认值 |
| Fluid compute | 启用，并确认当前计划支持生成接口需要的运行时限 |

生成、修改接口已声明 `maxDuration = 300`，运行于 Node.js。字体、模板索引和 prompt 文件已配置为部署时包含。无需 Python、GPU、本地挂载盘，也无需 `BACKEND_URL`、`DEFAULT_UID`。

可以通过 Git 分支/PR 产生 Preview，也可用 Vercel CLI：

```bash
pnpm dlx vercel login
pnpm dlx vercel link
pnpm dlx vercel
```

CLI 登录并关联正确的项目后，最后一条命令会创建 Preview 部署。使用实际部署输出的 URL 进行验证。

如果要核对 Vercel 中的环境变量，可以拉取到**单独文件**，避免覆盖含本地数据路径的 `.env.local`：

```bash
pnpm dlx vercel env pull .env.vercel.preview.local --environment=preview
node --env-file=.env.vercel.preview.local scripts/check-deploy.mjs --online
```

这些 `.env.*` 文件同样被 Git 忽略。

## 6. 线上冒烟测试与手机验收

下面的脚本会注册测试会话、生成 18 个主题、生成并校验问题选项、推荐 5 个模板、读取选定模板的三个版本、生成并下载一张梗图：

```bash
pnpm deploy:smoke --url https://YOUR-PREVIEW.vercel.app
```

这是**真实模型调用**，通常包含 4 个逻辑模型操作，并写入测试会话、任务和 Blob 生成图片；重试可能增加调用数。成功后图片保存在 `.data/deploy/smoke.png`，汇总在 `.data/deploy/smoke.png.json`。脚本不会打印凭证或会话 Cookie，也不会向外部图片存储转发它们。

加入三种修改测试：

```bash
pnpm deploy:smoke --url https://YOUR-PREVIEW.vercel.app --regenerate
```

这会额外生成 style、add、minus 三张图，通常再增加 3 个逻辑模型操作。结果分别保存在 `smoke.png.style.png`、`smoke.png.add.png`、`smoke.png.minus.png`。脚本不删除云端测试数据。

如果 Preview 启用了 Deployment Protection，浏览器登录和命令行认证是分开的。脚本遇到 401/403 时，可在本地 `.env.local` 配置 `VERCEL_AUTOMATION_BYPASS_SECRET` 后重试；此变量仅通过请求头发送到应用域名。使用具体部署域名，避免带重定向的 URL。

最后用手机浏览器手动确认：

- 英文输入、主题选择、问题和四个单行选项能完整操作。
- 模板缩略图正常，生成结果没有红框，文案位置合适。
- 三种修改和图片下载正常。
- **自定义图片上传**正常，包括超过 4.5 MB、但小于 10 MB 的合法图片。线上走浏览器到 Blob 的直传链路；冒烟脚本不覆盖这条浏览器链路。
- 上传图片保留原内容，底部出现新增文案区域。
- 两个浏览器/无痕会话各自操作，任务不会串在一起。

`/api/health` 只表示应用可响应，不代表 Blob、Redis、模型和生成链路都已经验证。

## 7. 发布 Production

确认 Production 环境变量和存储关联均已配置。将已验证的代码及云端图片索引部署到 Production，使用 Git 生产分支自动部署或 CLI：

```bash
pnpm dlx vercel --prod
pnpm deploy:smoke --url https://YOUR-PRODUCTION-DOMAIN
```

这一步会发布正式站点。保留成功的 smoke 报告作为本次部署的验证记录。

## 故障与恢复

| 现象 | 检查与处理 |
| --- | --- |
| 图片发布中断 | 重新运行 `pnpm data:publish`，复用已上传对象；索引成功前不替换 |
| 预演提示缺图 | 检查 `MEME_DATA_DIR` 和三个子目录；源文件恢复后再发布 |
| 提示索引与 Blob 存储不匹配 | 检查 token 是否来自目标存储；旧存储索引不能当作新存储发布成功的依据 |
| 页面能开，但显示素材未发布 | 检查部署的 commit 是否包含发布后的 `data/templates.json` |
| Redis/Blob 未配置 | 核对 Vercel 的变量名称、Preview/Production 范围、存储关联，然后重新部署 |
| `Registration error: Redis storage is not configured` | 当前函数未读到完整 Redis REST 凭证。配置完整的 `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` 或 `KV_REST_API_URL` + `KV_REST_API_TOKEN`；确认变量包含当前 Production/Preview 环境并重新部署。旧版只识别 `UPSTASH_REDIS_REST_*`，可补上该组或部署新版代码 |
| 冒烟测试 401/403 或返回 HTML | 检查 Deployment Protection、bypass secret、部署域名；脚本不会自动跟随重定向 |
| 模型调用 502 | 检查 Vercel 函数日志、DeepSeek 账号余额/限额和模型可用性；运行在线准备检查 |
| 生成超时 | 确认 Fluid compute/计划的函数时限和模型连通性；当前任务机制依赖函数存活，不是持久队列 |
| 大图上传失败 | 确认 Blob token 和浏览器直传链路；文件须小于 10 MB，解码后不超过 20 MP |
| 需要回到本地图片索引 | 从 `.data/deploy/templates-before-publish-<timestamp>.json` 复制回 `data/templates.json`，检查差异；这份本地索引不能用于 Vercel |
| 需要回滚线上代码 | 在 Vercel 恢复上一份已验证部署；不要恢复含本地路径的索引部署 |

会话和任务状态约 24 小时过期，图片不会随之自动删除。后续清理应保留 `templates/v1/` 模板对象，只处理明确不再需要的生成图/上传图；本仓库没有自动删除云端文件的脚本。

## 命令速查

| 命令 | 网络/写入行为 |
| --- | --- |
| `pnpm deploy:check --before-publish` | 离线检查环境与索引，允许本地图片路径 |
| `pnpm data:publish --dry-run` | 离线逐文件检查与字节数统计，不写文件 |
| `pnpm data:publish` | 上传到 Blob，成功后备份并更新索引 |
| `pnpm data:verify` | 下载抽样图片，写本地报告 |
| `pnpm deploy:check --online` | 只读查询 Blob、Redis、模型列表 |
| `pnpm deploy:smoke --url ...` | 真实生成、云端写入测试数据、下载结果 |
| `pnpm test:deploy` | 临时文件和模拟服务测试，不访问真实云服务 |

服务参考：[Vercel Blob](https://vercel.com/docs/vercel-blob)、[Upstash Redis](https://upstash.com/docs/redis/overall/getstarted)、[函数时限](https://vercel.com/docs/functions/limitations)、[Deployment Protection](https://vercel.com/docs/deployment-protection)、[DeepSeek API](https://api-docs.deepseek.com/)。
