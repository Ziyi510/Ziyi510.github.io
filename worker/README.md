# 访客地图部署

使用 Cloudflare Workers + D1，与参考站的技术方案一致。地图和计数属于本站，数据库从零开始；不连接参考站接口，不导入其历史记录。GitHub Pages 继续托管主页，Worker 通过自己的 `workers.dev` 地址提供统计接口，无须购买域名。

## 当前配置

- Worker：`ziyi510-visitors`
- 接口地址：`https://stats.yang-ziyi.com`（Worker 自定义域名，由 `wrangler.toml` 的 `routes` 配置；`workers.dev` 地址在中国大陆被屏蔽，仅作备用）
- D1：`ziyi510-visitors`，绑定名称 `DB`
- 允许计数的站点：`https://yang-ziyi.com`，以及迁移期间的 `https://ziyi510.github.io`（`SITE_ORIGIN` 可用逗号分隔多个来源）

数据库和接口地址已配置在仓库中。已有数据库无须重复创建。

## 重新部署

```sh
cd /Users/ziyi/Documents/Ziyi510.github.io/worker
npx wrangler@4 login --device --scopes account:read user:read workers:write workers_scripts:write d1:write
npx wrangler@4 d1 execute ziyi510-visitors --remote --file schema.sql
npx wrangler@4 deploy
```

## 为其他账号首次部署

在自己的 Cloudflare 账号完成登录后，在此目录运行：

```sh
cd /Users/ziyi/Documents/Ziyi510.github.io/worker
npx wrangler@4 login
npx wrangler@4 d1 create ziyi510-visitors
```

将返回的数据库 UUID 填到 `wrangler.toml` 的 `database_id`，然后运行：

```sh
npx wrangler@4 d1 execute ziyi510-visitors --remote --file schema.sql
openssl rand -hex 32 | npx wrangler@4 secret put IP_HASH_SECRET
npx wrangler@4 deploy
```

将输出的 `https://ziyi510-visitors.<account-subdomain>.workers.dev` 填入站点 `_config.yml` 的 `visitor_map_api_url`。重新构建并发布主页后，打开正式网址，检查 `/api/visit` 返回 204、`/api/visitors` 返回统计 JSON。

## 计数方式

- 总浏览数和地点访问均由服务器按 IP 去重：从上次成功计数起满 24 小时，再次访问才加 1。期间刷新不计数，也不延长等待时间。换浏览器、清理存储不会绕过去重。
- 多人共用一个公网 IP 时，24 小时内合计一次；同一个人换 IP 可能再次计数，因此不是严格的独立人数。已有历史总数保留，新规则不会回溯修正旧数据。
- `wrangler.toml` 的 `VISIT_WINDOW_SECONDS = "86400"` 控制间隔。`IP_HASH_SECRET` 只在首次部署时创建，常规部署保留它；更换密钥会使现有去重记录失效。
- 本地预览只读取，不增加浏览量。接口未配置时显示现有底图；请求失败会明确提示统计暂不可用。
- 使用 Cloudflare 提供的城市级地理位置；不存原始 IP。D1 临时保存由服务端密钥计算的 HMAC-SHA256 摘要，过期记录在后续访问时清理，不在公开接口返回。此版本未包含参考站额外的中国 IP 地理库，城市定位可能有偏差。
- 浏览量接口校验网站 Origin，过滤常见机器人；Origin 和浏览器标记可被伪造，计数不用于审计或计费。
- 来自云服务和机房网络（Google Cloud、AWS、Azure 等，按 Cloudflare 提供的 ASN 判断，名单见 `src/index.mjs` 的 `DATACENTER_ASNS`）的访问不计数。这类请求多为以普通 Chrome 身份运行脚本的爬虫，User-Agent 过滤拦不住。被跳过的请求只按网络和浏览器语言（Accept-Language 的第一项）累计次数，存于 `skipped_networks` 表，可用 `npx wrangler@4 d1 execute ziyi510-visitors --remote --command "SELECT * FROM skipped_networks ORDER BY n DESC"` 查看。若某云网络下 `zh-CN` 等非 `en-US` 语言很多，多半是用代理的真人，可考虑把该 ASN 移出名单。部署此版本前先执行一次 `schema.sql` 建表。
- 公开接口只提供汇总数据，访问记录不会包含姓名或浏览器标识。

## 访客来源

- 每次被计数的访问（与上面同一套 24 小时去重）另外按"月份（UTC）× 来源 × 链接标记 × 设备 × 国家和城市"累计一次，存于 `sources` 表。逻辑在 `src/sources.mjs`。
- 国家和城市与访客地图用同一份 Cloudflare 城市级定位，不存 IP。2026-12-28 之前的两条来源记录没有地点，显示为 "Unknown (before places were kept)"。
- 来源：取页面的 `document.referrer`，只保留网站名或主机名（如 `Google Scholar`、`GitHub`、`lab.example.edu`），从不保存路径和查询参数，因此不会记下搜索词。没有来源时，按浏览器标识识别微信、QQ、飞书等应用内打开，否则记为 `direct`（手输、书签、邮件、PDF 等）。
- 链接标记：网址里的 `?from=xxx`（或 `utm_source`），只接受 1–32 位小写字母、数字和 `._-`。例如简历里写 `https://yang-ziyi.com/?from=cv`，邮件签名写 `?from=email`。页面读到后会把它从地址栏去掉，别人复制链接时不会带上。
- 设备：按浏览器标识分手机、平板、电脑。
- 查看：打开 `https://stats.yang-ziyi.com/sources?key=<SOURCES_KEY>`。密钥只存在 Cloudflare 的 Worker secret 和本机 `worker/.dev.vars`（不进 git）。没有密钥或密钥错误时返回 404；公开接口 `/api/visitors` 不包含来源数据。
- 也可以直接查表：`npx wrangler@4 d1 execute ziyi510-visitors --remote --command "SELECT source, SUM(n) AS n FROM sources GROUP BY source ORDER BY n DESC"`
- 换密钥：`openssl rand -hex 24 | npx wrangler@4 secret put SOURCES_KEY`，再把新值写进 `.dev.vars`。
- 只有新版页面（请求体带 `v: 1`）会上报来源；旧缓存页面的访问照常计数，但不计入来源表。只统计上线之后的访问。

## 检查

```sh
node --test worker.test.mjs # Node.js 22.13+，使用真实 SQLite 验证事务和 24 小时边界
node --check ../assets/js/visitor-map.js
```

更换账号时，先更新数据库 ID 和接口地址，再部署后端并发布主页。
