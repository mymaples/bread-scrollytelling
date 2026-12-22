# 把静态网站部署到 Cloudflare Workers

以《四点》为例，2026-12-22 实际部署到 <https://bread.mymaples.com> 的步骤。

整个过程就是：把网页构建成静态文件，写一个配置告诉 Cloudflare 传哪个文件夹、绑哪个网址，再运行一条发布命令。

命令都在项目根目录里用 PowerShell 运行。

## 1. 确认域名在 Cloudflare 上

```powershell
nslookup -type=NS mymaples.com
```

结果是 `braden.ns.cloudflare.com` 和 `tani.ns.cloudflare.com`，说明 DNS 由 Cloudflare 管理，子域名可以自动建好。如果不是，要先把域名接入 Cloudflare。

## 2. 登录

```powershell
npx -y wrangler login
npx -y wrangler whoami
```

Wrangler 是 Cloudflare 的命令行工具，`npx` 会临时下载并运行它，不用安装。`login` 会打开浏览器让你授权，`whoami` 用来确认登录的是管理这个域名的账号。

## 3. 确认名字没被占用

```powershell
npx wrangler deployments list --name four-am-bread
nslookup bread.mymaples.com
```

第一条报「This Worker does not exist」，第二条查不到记录，就可以放心用。这一步是为了避免覆盖已有的东西。

## 4. 测试和构建

```powershell
npm test
npm run build
```

测试通过后，Vite 把代码打包进 `dist` 文件夹。真正上线的只有这个文件夹，源代码不会上传。

## 5. 写配置文件

在项目根目录新建 `wrangler.jsonc`：

```jsonc
{
  "$schema": "https://unpkg.com/wrangler@4/config-schema.json",
  "name": "four-am-bread",
  "compatibility_date": "2026-12-21",
  // 纯静态站点：只上传 dist/，没有服务器代码
  "assets": { "directory": "./dist" },
  // Cloudflare 会自动建 DNS 记录和 HTTPS 证书
  "routes": [{ "pattern": "bread.mymaples.com", "custom_domain": true }],
  // 只用上面这一个网址
  "workers_dev": false,
  "preview_urls": false
}
```

| 配置 | 作用 |
|---|---|
| `name` | Worker 在 Cloudflare 上的名字 |
| `compatibility_date` | 固定运行环境的版本，一般填当天日期 |
| `assets.directory` | 要上传的文件夹 |
| `routes` 加 `custom_domain` | 绑定子域名，自动建 DNS 记录和 HTTPS 证书 |
| `workers_dev`、`preview_urls` | 关掉 Cloudflare 附送的网址，只留自己的 |

再在 `.gitignore` 里加一行 `.wrangler`。这是工具的缓存文件夹，不该进代码仓库。

## 6. 发布

```powershell
npx wrangler deploy
```

看到 `bread.mymaples.com (custom domain)` 就是发布成功了。

## 7. 验证

```powershell
curl.exe -I https://bread.mymaples.com
```

看到 `200 OK` 就是正常。然后用无痕窗口和手机各打开一次，从头滑到尾。

## 遇到过的问题

**刚发布就返回 500「Script not found」。** 这是 Cloudflare 还在同步，这次约 40 秒后自己恢复了。先等一两分钟，仍然报错再查原因。

## 常用命令

```powershell
npm run build && npx wrangler deploy   # 更新网站
npx wrangler deployments status        # 查看当前线上版本
npx wrangler rollback                  # 退回上一个版本（这次没用到）
npx wrangler delete                    # 删除这个 Worker，网站会下线（这次没用到）
```

## 用到别的项目

静态网站只要改 `wrangler.jsonc` 里的三处：

1. `name`：新的 Worker 名字
2. `assets.directory`：构建输出的文件夹，有些工具叫 `build` 或 `out`
3. `pattern`：新的子域名

带后端或数据库的项目还需要额外配置。

## 注意

- 发布后任何人都能访问。子域名还会出现在公开的证书记录里，不要把它当成隐藏链接。只想给指定的人看，可以用 Cloudflare Access 加登录验证。
- 静态文件的访问免费且不限次数。

## 参考

- [Workers 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- [静态资源的费用和限制](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
