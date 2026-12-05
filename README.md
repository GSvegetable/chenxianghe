# gs0z1 频道检索机器人

Telegram 频道文章搜索机器人：Cloudflare Workers + D1，无 AI API、无模型调用费用。

- 频道：[@gs0z1](https://t.me/gs0z1)
- 机器人：[@gsyxycbot](https://t.me/gsyxycbot)
- 搜索命令：`/sou 关键词`
- Inline Mode：在任意聊天输入 `@gsyxycbot 关键词`
- 其他命令：`/latest`、`/tags`、`/random`

## 功能

- 收录机器人加入频道后收到的新文章。
- 文章编辑时同步更新索引。
- 多关键词搜索、相关度排序、结果分页。
- Inline 搜索结果可直接跳转频道原文。
- 标签统计、最新文章和随机发现。
- 受保护的批量导入接口，供历史文章回填。

## 部署

### 1. 创建 D1 数据库

安装 Node.js 后，在仓库目录执行：

```bash
npm install
npx wrangler login
npx wrangler d1 create gs0z1-channel-search
```

把命令输出的 database_id 填入 `wrangler.toml` 的 `database_id`，然后执行：

```bash
npx wrangler d1 migrations apply gs0z1-channel-search --remote
```

### 2. 配置密钥

先在 BotFather 撤销曾经公开过的旧 Token 并生成新 Token。不要把 Token 提交到仓库。

```bash
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
npx wrangler secret put ADMIN_SECRET
```

每次命令提示输入时，分别粘贴新 Bot Token、随机生成的 webhook 密钥、随机生成的历史导入密钥。三个值应不同。

### 3. 部署 Worker

```bash
npm run deploy
```

记下部署后得到的 `https://你的Worker域名`。

### 4. 设置 Telegram Webhook

将下面命令中的域名和 WEBHOOK_SECRET 替换为实际值：

```bash
curl -X POST "https://api.telegram.org/bot<NEW_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://YOUR-WORKER.workers.dev/webhook","secret_token":"YOUR_WEBHOOK_SECRET","allowed_updates":["message","inline_query","channel_post","edited_channel_post"]}'
```

这里的 NEW_BOT_TOKEN 只在本机终端临时使用，不要粘贴到聊天或提交到 Git。

### 5. 让机器人接收频道文章

把 `@gsyxycbot` 添加到 `@gs0z1` 频道，并授予管理员身份（至少确保它是频道成员并能接收频道帖子更新）。之后新发布和编辑的文章会自动进入 D1 索引。

### 6. 开启 Inline Mode

在 Telegram 打开 `@BotFather`，执行：

1. `/setinline`
2. 选择 `@gsyxycbot`
3. 设置占位提示，例如：`搜索 @gs0z1 频道文章…`

然后可在任意聊天输入 `@gsyxycbot 安卓`。

### 7. 设置命令菜单（可选）

在 BotFather 的 `/setcommands` 中为该机器人设置：

```
start - 使用说明
help - 帮助
sou - 搜索频道文章
latest - 最新文章
tags - 浏览文章标签
random - 随机发现
```

## 历史文章回填：重要说明

Telegram Bot API **不会提供读取频道全部历史消息的接口**。机器人只能从加入频道并配置好 webhook 后开始接收新文章与编辑事件，因此仅部署机器人并不能自动建立完整历史索引。

本项目提供 `POST /import` 接口，可将历史文章批量写入 D1。请求头使用：

```
Authorization: Bearer YOUR_ADMIN_SECRET
Content-Type: application/json
```

请求体格式：

```json
{
  "posts": [
    { "message_id": 123, "date": 1760000000, "text": "文章正文" },
    { "message_id": 124, "date": 1760000300, "text": "另一篇文章" }
  ]
}
```

每批最多 500 篇。文章链接会按 `https://t.me/gs0z1/<message_id>` 自动生成。历史数据需要从频道管理员可取得的 Telegram 数据导出中整理，再分批提交到该接口；不要把导出文件或管理密钥提交到公开仓库。

## 本地开发

复制 `.dev.vars.example` 为 `.dev.vars`，填入本地测试用的密钥，然后：

```bash
npm run dev
```

`.dev.vars` 已加入 gitignore。

## 安全提示

- 绝不提交 Bot Token、WEBHOOK_SECRET、ADMIN_SECRET 或个人导出数据。
- 如果 Token 曾公开，必须先在 BotFather 撤销并轮换。
- `/import` 只允许持有 ADMIN_SECRET 的请求调用。
