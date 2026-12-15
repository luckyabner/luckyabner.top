# luckyabner.com

个人主页与照片集。Astro 静态生成首页和照片页，Cloudflare Workers 提供数据接口和首页局部刷新。推送到 `main` 会触发检查和生产部署。

## 开发与检查

使用 `.nvmrc` 指定的 Node 22 最新补丁版本和 pnpm 9.12.2。测试直接加载 TypeScript，建议 Node 22.18 或更高的 22.x。

```sh
pnpm install --frozen-lockfile
pnpm dev           # 本地开发
pnpm test          # 离线回归，测试数据写到临时目录
pnpm check         # ESLint、TypeScript、测试、照片校验、构建、构建产物测试
pnpm bench:photos  # 比较地图聚类与重复导入
pnpm bench:home    # 同一组离线数据下比较首页 HTML 和 gzip 体积
```

两项基准都需要 Git 历史中的 `dfb01f1`。测量方法、接口兼容性、故障处理和验证范围见[工程复盘](docs/engineering-review.md)。

本地凭据放在不提交的 `.env`。生产环境通过 Worker 绑定提供 `STEAM_API_KEY`、Apple Music 凭据和 `AI_USAGE_SYNC_TOKEN`，AI 用量存储使用 `CYBERHOME_KV`。未配置的面板会显示待连接状态。构建默认尝试读取公开的 GitHub 和豆瓣数据，单个来源不可用时保留其他内容。

`pnpm sync:ai-usage --dry-run` 可查看将要同步的聚合数据。首次使用新版同步脚本时可能重新上传一次。开发页 `/music/auth` 用于本地音乐授权。

独立脚本 `node scripts/convert2webp.js` 处理 `src/images`，默认保留原文件并拒绝覆盖已有 WebP。需要在成功转换后删除对应源文件时可以显式传入 `--delete-original`。照片集仍使用下文的导入命令。

## Photos

照片页位于 `/photos`。页面静态生成，图片随网站发布，无需图床或在线图片处理服务。

### 日常发布

1. 将调色软件的导出目录固定为项目内的 `.photos-local/inbox/`，可以按旅行建立子目录。
2. 建议导出 **sRGB JPEG**，保留拍摄时间、相机／镜头及拍摄参数。也支持 PNG、WebP，不支持 RAW、动画或多页图片。
3. 运行 `pnpm photos:prepare`，首次运行会自动创建本地目录。脚本只读取原片，永不移动、覆盖或删除原片。
4. 运行 `pnpm dev`，打开 `/photos` 检查构图和清晰度。
5. 提交 `public/photos/`、`src/data/photos.json` 和需要修改的 `src/data/photos.meta.json`，然后按现有流程部署。

`.photos-local/` 已被 Git 忽略。这里的原片和处理缓存不进入仓库，也不会进入网站部署；原片仍需自行备份和归档。压缩后的图片进入 Git，仓库仍会随照片增长；脚本每次会报告发布目录的总大小。

### 标题、描述、日期与下架

编辑 `src/data/photos.meta.json`，以原片相对导出目录的路径作为键，例如：

```json
{
  "trip/DSC01234.jpg": {
    "title": "海边",
    "description": "傍晚的海浪拍打岸边的岩石。",
    "date": "2026-10-20",
    "published": true
  }
}
```

以下字段均可省略（`location` 见下文“拍摄地点与地图”）：

- `title`：大图浏览时显示的标题，也可作为描述的后备值。
- `description`：图片替代文本，建议描述照片内容。没有描述或标题时暂用日期和编号，脚本会提示补充。
- `date`：拍摄日期，支持 `YYYY-MM-DD` 或带时区的 ISO 时间戳；优先于 EXIF 拍摄时间。两者都缺失时使用首次导入时间，后续运行不会改成当天。
- `published`：默认 `true`；设为 `false` 后从照片墙下架。**这不等于撤回公开文件**，已有图片链接仍可访问。

编辑后运行 `pnpm photos:prepare` 更新清单。原片已归档时，也可以只修改元数据并运行此命令。

### 删除照片

在开发环境的定位编辑器里删：`pnpm dev` → 打开 <http://localhost:4321/photos/locate> → 在左侧勾选照片（可多选）→ **Delete photos** → 确认。删除会：

- 从 `src/data/photos.json` 移除该照片的条目；
- 删掉 `src/data/photos.meta.json` 里对应的元数据；
- 把 `.photos-local/inbox/` 里的原片、`public/photos/` 里的 `…-thumb.webp` 和 `…-large.webp` 移到 `.photos-local/deleted/<时间戳>/`——不会真的抹掉文件，也不会留在 inbox 里让下次 `photos:prepare` 重新发布。

删完运行 `pnpm photos:check`（或 `pnpm build`）确认没有悬空引用，再提交。误删时把原片从 `.photos-local/deleted/…` 移回 `.photos-local/inbox/` 再跑 `pnpm photos:prepare` 就能重新发布（会分配新的 id 和序号，标题、地点需要重新填）。

不用编辑器时，也可以手动完成同样的事：

1. 从 `.photos-local/inbox/` 删掉原片，否则下次 `photos:prepare` 会把它重新加回来。
2. 在 `src/data/photos.json` 里删掉这条照片的整个对象（按 `source` 字段定位）。
3. 删掉 `public/photos/` 下它的一对文件：条目的 `thumbnails[0].src` 和 `large.src` 指向的 `…-thumb.webp`、`…-large.webp`。
4. 如果 `src/data/photos.meta.json` 里有它的条目，一并删掉（否则 `photos:prepare` 会提示元数据没有对应的照片）。
5. 运行 `pnpm photos:check`（或 `pnpm build`）确认没有悬空引用；有漏删的文件时检查会直接列出文件名和对应的原片。

只想从照片墙撤下但保留已公开的图片链接时，改用元数据里的 `"published": false` 即可，不必删文件。

### 拍摄地点与地图

照片页右上角的 **Map** 可切换到地图视图（链接 `/photos#map`）。地图上每个点是照片的圆形缩略图，相近的照片按屏幕距离合并并显示数量；点击合并点会放大到能分开为止，同一地点的照片直接在灯箱中浏览，灯箱底部显示地点名称。没有坐标的照片只出现在网格中；一张都没有时不显示 Map 按钮。地图和瓦片只在第一次切换到地图时加载。

地点只能手动标记（EXIF 中的 GPS 仍然不会发布）：

1. 运行 `pnpm dev`，打开 <http://localhost:4321/photos/locate>。此页面和它的写入接口只在开发服务器中存在，不会进入生产构建。
2. 在左侧勾选一张或多张照片（可筛选“Only unlocated”），在地图上方搜索地点并选择结果，或者点击地图、粘贴 `纬度, 经度`。可拖动标记微调，再填写可选的地点名称（选择搜索结果时会自动填入）。点击缩略图可查看大图：`←` `→` 按列表顺序翻图，点击图片在“适应窗口”和“原始尺寸”之间切换。
3. 点击 **Save to selected**，坐标写入 `src/data/photos.meta.json` 并同步到 `src/data/photos.json`，不重新处理图片。**Use last saved** 可沿用上一次的位置，点击地图上已有的点可选中该地点的照片，**Remove location** 删除坐标。
4. 提交这两个 JSON 文件。

也可以直接编辑 `photos.meta.json` 后运行 `pnpm photos:prepare`：

```json
{
  "trip/DSC01234.jpg": {
    "location": { "lat": 30.2431, "lng": 120.15, "name": "杭州 · 西湖" }
  }
}
```

- 坐标使用 **WGS-84**，最多 4 位小数（约 10 米），编辑器保存时自动取整。从高德、百度等国内地图复制的坐标带有 GCJ-02 / BD-09 偏移，建议直接在编辑器的地图上点选。
- 编辑器会识别顺序填反的 `经度, 纬度`（高德、百度复制出来就是这个顺序）并自动交换，状态栏会提示。有一个数值超过 90 时可以确定顺序；两个数值都在 ±90 以内时（如新疆、西藏、欧洲），地图放大后按离当前视野更近的解读，否则保持原样，粘贴后请核对标记位置。
- 地点搜索使用 OpenStreetMap 的 Nominatim，无需 key，通过开发服务器转发，按回车才搜索，每秒最多一次。结果优先显示英文名称（选择后也以英文填入地点名称），没有英文名时显示中文；中英文都可以搜索。知名景点和城市基本都能找到；国内小店、新地点的数据较少，搜不到时可改用“地点, 城市”的写法（如 `West Lake, Hangzhou` 或 `西湖 杭州`），或直接在地图上点选。
- `name` 可选，最多 80 个字符。
- 保存时不会整页刷新：编辑器在写入这两个文件的瞬间把它们临时移出开发服务器的文件监听（否则每次保存都会触发全页重载、丢掉列表滚动位置），写入完成后立刻恢复监听。所以 `pnpm photos:prepare` 或手动修改这两个文件时，打开的页面依然会自动刷新。
- 坐标会公开发布。住处等私人地点建议只标到城市级别，或不标记。

底图使用 CARTO Positron（浅色主题）和 Dark Matter（深色主题）。从 [CARTO](https://carto.com/basemaps/apikey) 获取公开地图密钥。本地构建从 `.env` 读取，GitHub Actions 构建从同名仓库变量读取。

```sh
PUBLIC_CARTO_BASEMAPS_KEY=你的 key
```

这个 key 会出现在公开的瓦片地址中，这是浏览器直接请求瓦片的必然结果。未设置时地图仍可使用，但瓦片带有 “API key required” 水印。地图须保留 “© OpenStreetMap contributors, © CARTO” 署名。

### 更新、归档和图片处理

- **重新调色：** 导出到相同的相对路径再运行脚本，照片 ID 和首次导入时间保留，图片 URL 随内容变化。更改文件名或子目录会被视为新照片；旧照片可通过元数据下架。
- **归档原片：** 处理完成后可以把本地原片移走。脚本不会因为找不到原片而移除已发布照片。
- **增量处理：** 未变化的源文件与生成参数不会重新编码，重复运行不改写清单或图片；缺失的生成图片会在原片仍在时重建。
- **处理规格：** 每张照片只生成两份：宽 960px 的缩略图（WebP 质量 80），以及最长边 2560px 的大图（质量 88）。保留原比例、不放大小图，极窄竖图缩略图也限制最长边 2560px。自动处理 EXIF 旋转和 sRGB 转换，不保留原始 ICC 配置。
- **拍摄参数：** 缩略图不含 EXIF；大图仅写入相机／镜头品牌型号、拍摄时间、光圈、快门、ISO、焦距及 35mm 等效焦距（源图有时才保留）。清单记录同样的参数，大图底部直接显示，无需浏览器再读取图片元数据。GPS、设备序列号、MakerNotes、XMP、IPTC 等不会发布。已归档原片的照片保留现有输出；若要补充参数，需要把原片放回导出目录后再运行处理。
- **文件命名：** 例如 `2025-06-01_16-43-15_0007-1234abcd-thumb.webp` 和同前缀的 `-large.webp`。前缀保留 EXIF 拍摄时刻的相机本地时间，优先读取 DateTimeOriginal，其次 CreateDate；都没有时使用首次导入时间。编号区分同一秒拍摄的照片，8 位内容校验码用于更新缓存。手动覆盖展示日期不会重命名已生成的文件。
- **时间：** EXIF 没有时区时按运行脚本的电脑本地时区解释；对日期有严格要求时在元数据中明确指定。
- **安全发布：** 单张图片全部转换成功才更新清单，失败时保留之前的发布版本并返回失败状态。清单更新成功后，已被替代的旧生成文件移到 `.photos-local/previous-exports/` 下的独立备份目录，不再占用公开发布目录；不会处理不属于原清单的其他文件，也不会改动原片。原片已归档的旧四份输出可直接选取现有 960px 缩略图和大图进行迁移，无需重新导入原片。
- **缓存：** 生成文件名包含内容及处理参数的哈希，Cloudflare 为 `/photos/*.webp` 配置一年缓存。更新图片会使用新 URL，照片页 HTML 会重新校验。

普通构建不运行导入脚本，只检查照片清单与图片，远程部署无需本地原片。若 `public/photos/` 混入清单之外的文件，构建会停止并报告文件名，文件会原样保留。

导入和定位编辑器通过 `.photos-local/write.lock` 目录互斥写入。进程异常退出后，先确认没有导入、保存或删除操作仍在运行，再移除遗留的空锁目录。要强制重新计算所有原片的内容哈希，可移走 `.photos-local/cache/sources.json` 后重新导入。

照片页的 Full frame 使用无框取景框按钮：开启时文字加深、图标变为横幅构图。点击照片按需加载 PhotoSwipe；加载失败会直接打开大图文件。灯箱参数随切图更新，缺失的项目自动略过。按 Esc 关闭后恢复原位置和焦点。

```sh
pnpm photos:prepare  # 导入／更新照片及元数据
pnpm photos:check    # 验证清单、图片尺寸、体积及隐私元数据
pnpm test:photos     # 在系统临时目录测试导入和归档流程
pnpm build          # 先检查照片，再构建整个网站
```

实现与性能验证的范围、数据及限制见 [Photos 验证记录](docs/photos-verification.md)。
