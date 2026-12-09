# B 方案：DeepSeek 搜索 + 代码绘图实验

离线脚本提供一组可复现实验，使用真实 `deepseek-flash` API，不读取 Eimages 数据。网页现在也集成了其中的受控代码绘图方式，具体行为如下。

## 网页候选图集成

用户选完问题选项并点击 `BLEND IT` 后，先提交答案，再在问题页保持按钮加载并准备五张候选；候选列表准备完成才进入模板页。页面跳转使用同一份已准备的列表，不重复触发绘图。准备失败留在问题页提示重试；直接访问或刷新模板页时仍可从后端读取候选。

`get_base_images` 仍返回五张候选图。原有五张模板推荐与两张代码绘图并行执行，前三张保留为模板，第四、第五张分别尝试替换成代码绘制图。绘图的模型请求、PNG 渲染、图片保存和模板元数据保存共用一个 10 秒预算；超时、非法输出、模型错误、渲染或保存失败时，对应位置保留原模板。一个成功、一个失败时，只替换成功的一个。原有模板推荐本身继续使用现有行为，10 秒上限针对新增的绘图分支。

代码绘图直接使用用户关键词、主题、偏好及问题答案，不在这个时间预算中额外搜索、下载外部图片。每次生成新候选列表时，从以下八种方向中等概率、不放回抽取两种；两个候选不会使用同一种方向。方向和提示词统一维护在 `lib/server/code-template-directions.ts`，`variant` 仍为候选位置 0/1，模型输入中的 `artDirection` 记录本次所选方向。

| 方向 ID | 参考结构 | 画面要求 |
| --- | --- | --- |
| `expectation-reality` | 预期与现实 | 同一角色的理想计划与翻车结果，左右双格 |
| `two-buttons` | Two Buttons | 焦虑角色面对两个诱人或矛盾的按钮 |
| `distracted-choice` | Distracted Boyfriend | 角色被新诱惑吸引，冷落身旁的责任 |
| `this-is-fine` | This Is Fine | 角色淡定喝饮料，周围陷入夸张混乱 |
| `expanding-brain` | Expanding Brain | 三阶段方案从普通到过度设计，再到荒诞升级 |
| `domino-effect` | 多米诺效应 | 微小行动推倒越来越大的骨牌，造成离谱后果 |
| `stonks-chart` | Stonks | 角色自信庆祝，图表和细节暴露糟糕结果 |
| `loading-error` | 99% 加载／报错窗口 | 接近完成的进度或成功提示，被荒谬障碍打断 |

这些方向借鉴常见 meme 的构图和笑点结构，再根据用户主题设计原创角色、道具和情境。所有方向仍复用原版创意 prompt，追加 `prompts/code-template-requirements.txt` 输出要求，生成结构化几何指令；统一保留上下两个文案区，限制画内标签的长度，不绘制格式名称。共享绘图校验与 SVG 编码在 `lib/drawing.mjs`。

每张成功图片注册为当前 session 所有的 `code_` 模板，保存三种格式：`origin` 是带预览文案的候选图；`drawn` 在干净底图上标红文字区域；`inpainting` 是无预览文案、无红框的合成底图。绘图限制在中央区域，顶部和底部留作两段文案区。后续选择、生成、修改和下载都走现有模板流程。其他 session 无法读取或使用这些模板。

候选列表返回后会缓存，刷新重用同一组，不再次付费绘图。超时任务会收到取消信号，迟到结果不能替换列表。两张绘图各计一次 session 模型预算，超时和失败不重试；原有其他模型请求的重试行为不变。图片仍使用现有本地/Blob 存储，元数据使用现有本地/Redis 存储，不需要新增服务或凭证。

## API 能力与两阶段流程

截至本次核对的官方文档，Chat Completions 支持 `tools: [{ type: "deepseek_web_search" }, { type: "deepseek_read_url" }]`。搜索在 DeepSeek 服务端执行；响应里的 `message.server_tool_calls` 保存实际查询与来源，`message.annotations` 保存引用。声明工具并不保证模型一定搜索，脚本会核对至少一次实际完成的搜索。

**联网搜索请求不支持 `response_format: { type: "json_object" }`**，因此不能直接在现有 `jsonCompletion()` 中加搜索工具。本实验分两阶段：

1. 搜索经典梗图格式及素材网页，保留结构化来源与 token 用量。
2. 把研究结果、英文需求、可选的图片送给模型，关闭搜索，使用 JSON 模式返回绘图指令。沿用 `prompts/legacy/generate_meme.txt` 的视觉分析、情感贴合、setup/punchline 框架，追加实验自己的输出契约。

绘图指令通过 Zod 校验，只允许矩形、圆、椭圆、线、路径和文字。受控代码将其转换成 SVG，再用 Sharp 渲染为 PNG。模型生成的是结构化绘图指令；这里没有执行任意模型生成的 JavaScript/Python，也没有调用扩散模型或照片生成模型。校验失败会带字段错误重试一次。

官方没有列出内置代码执行工具。需要执行任意生成程序时，必须另行提供执行环境；当前受控绘图方式可沿用 Vercel 上的 Node.js 和 Sharp。

## 四个例子

| 例子 | 方式 | 内容 |
| --- | --- | --- |
| One tiny purchase | 搜索参考 + 外部底图 + 模型排版 | 分心男友：小额网购诱惑与存钱计划 |
| Friday deployment | 搜索参考 + 外部底图 + 模型排版 | 两个按钮：周五发版与安静周末 |
| One more video | 模型设计 + 纯代码绘制 | 两格简笔漫画：早睡计划与凌晨刷视频 |
| A quick bug fix | 模型设计 + 纯代码绘制 | 假进度条/程序窗口：修一个 bug，出现三个 |

本次搜索约 8.7 秒、4 次查询。绘图单次请求最初约 3–6 秒；视觉检查后的定向修改会增加请求数与累计耗时。示例 JSON 和页面记录最终实际耗时与用量，不应把这几次测量视作延迟保证。前两个例子还要加上素材下载时间。

直接访问 Imgflip 超时，脚本为这两个指定例子配置了已核对的 `jacebrowning/memegen` GitHub 镜像，固定到提交 `b2c36bbbcbcdfcebe922f9c6c1705b7b23292eaf`。分心男友 ID 为 `db`，Daily Struggle / Two Buttons 为 `ds`。这些镜像是代码配置的回退源，**不是 DeepSeek 自动搜索到的直链**。页面分别保留搜索命中的网页、实际下载图片地址和回退说明。下载器限制来源域名、文件大小与解码像素，并拒绝重定向。

后两个原创例子没有外部图片，所用研究来自同一批经典格式搜索。这里没有宣称它们使用了实时新闻或额外的独立搜索。示例仍需人工视觉检查：结构校验能确保指令可渲染，不能确保布局、美感、素材匹配和笑点。

## 本地运行与查看

使用 Node.js 22，沿用 `.env.local` 中的 `DEEPSEEK_API_KEY` 和 `OPENAI_MODEL=deepseek-flash`。脚本固定访问 DeepSeek 官方接口，不读取应用的自定义 `OPENAI_BASE_URL`。

```bash
# 真实 API 调用，会产生模型 token 费用。
pnpm experiment:b

# 复用已完成的搜索，重新生成图片。
pnpm experiment:b --reuse-search

# 已完成的图片也复用；只补缺失结果并重建示例页。
pnpm experiment:b --reuse-search --reuse-scenes

# 只查看/生成两个纯绘图例子，不下载外部素材。
pnpm experiment:b --reuse-search --only-code

# 对一个已生成结果进行有针对性的模型修改。
pnpm experiment:b --reuse-search --reuse-scenes \
  --revise=03-sleep \
  --feedback='Keep all text clear of the phone and move the footer below the drawing.'

pnpm test:experiment-b
```

产物都在 Git 忽略的 `.data/b-plan/`：`report.html`、每例 PNG、SVG、完整绘图 JSON、原始搜索结果、各次生成响应。网络素材的 SVG 只含叠加层，其完整合成结果看 PNG；纯代码例子的 SVG 是完整图片。可以直接打开 HTML，也可以把整个目录作为静态文件提供访问。

`--reuse-scenes` 假设已有 PNG/SVG/JSON 文件属于同一次完整生成；若要从零复现，请使用新的工作副本或先自行备份旧结果。实验脚本可重写自己的输出文件，不上传 Blob、不写 Redis、不部署或改动线上服务。

## 对 Vercel 和产品方案的意义

纯绘图模式不需要托管原来的约 699 MB 模板库，只需存储生成结果。适合简笔画、对话梗、对比图、程序界面和图表梗；人物照片、影视画面和复杂画风仍需真实图片或专用图像生成模型。

在线搜图模式减少预先上传全部模板的需求，但增加素材筛选、来源授权、下载失败回退、缓存和视觉布局检查。它不是一个可以可靠取消素材管理的开关。本次仅配置两个镜像案例，尚未实现面向任意输入的通用图片搜索系统。

网页已经把纯代码绘图融合到五张候选中，复用现有 session、配额、任务轮询和 Blob 存储。离线脚本中的网络素材搜索仍是独立实验；正式接入任意 URL 下载需要完整的网络访问策略。当前脚本只有固定来源白名单，不提供任意地址下载。

官方当前说明：内置服务端搜索不单独计搜索费，只计模型 token；独立 Search/Fetch API 成功请求各为 $0.75 / 千次。独立 Search API 暂不支持图片搜索；内置图片搜索主要在用户消息含图片时触发，其结果 `image_url` 也不保证可访问。上线前以官方最新文档与账单为准。

参考：[Web Tools](https://api-docs.deepseek.com/guides/web_tools)、[Search & Fetch](https://api-docs.deepseek.com/guides/search/)、[Tool Calls](https://api-docs.deepseek.com/guides/tool_calls)。
