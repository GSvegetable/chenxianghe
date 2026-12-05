# @gs0z1 Telegram 频道检索机器人

面向 Telegram 频道 [@gs0z1](https://t.me/gs0z1) 的全文检索机器人 [@gsyxycbot](https://t.me/gsyxycbot)。

当前架构：**Vercel Functions + Supabase Postgres + Supabase Edge Function**。不接 AI，不调用任何模型 API。

## 功能

- `/sou 关键词`：搜索频道文章，返回原文链接
- Inline Mode：在任意聊天输入 `@gsyxycbot 关键词`
- `/latest`：最新文章
- `/tags`：标签统计
- `/random`：随机发现
- 新文章自动入库，编辑文章同步更新
- 多词搜索、相关度排序和分页
- 受保护的历史文章批量导入接口（每批最多 500 篇）

## 架构

- Vercel：公开入口、Webhook 代理和状态页
- Supabase Edge Function：Telegram 更新处理与机器人逻辑
- Supabase Postgres：独立的 `gs0z1_channel_posts` 表和搜索 RPC
- 数据表启用 RLS，匿名用户和普通登录用户没有访问权限；只有 Edge Function 使用服务端密钥访问

## 部署状态与配置

项目已连接的 Supabase 项目：
`izvdwjqixnhsxskjsolq`

Edge Function：
`gs0z1-channel-search`

Vercel API 路由：
- `/api/webhook`
- `/api/import`
- `/api/health`

在 Supabase Dashboard 的 Edge Functions → Secrets 中设置以下三个变量（不要提交到 Git）：

- `BOT_TOKEN`：Telegram Bot Token
- `WEBHOOK_SECRET`：随机生成的 Webhook secret，至少 32 个字符
- `ADMIN_SECRET`：随机生成的历史导入密钥，至少 32 个字符

Supabase Edge Function 会自动读取平台提供的 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY`，无需将数据库服务密钥放进 Vercel 或 GitHub。

## Telegram 设置

1. 在 BotFather 中执行 `/setinline`，选择 `@gsyxycbot` 并设置提示文字。
2. 将 `@gsyxycbot` 添加到 `@gs0z1` 频道并授予管理员权限，以接收频道新文章和编辑事件。
3. 在 Telegram Bot API 中设置 Webhook，地址为部署后的 `https://你的Vercel域名/api/webhook`，并设置相同的 `WEBHOOK_SECRET`。允许的更新类型为 `message`、`inline_query`、`channel_post`、`edited_channel_post`。

在 Supabase Secrets 配置好三个变量后，打开部署站点的 `/setup.html`，输入 `ADMIN_SECRET`，页面会自动注册 Telegram Webhook 并设置命令菜单。之后访问 `/api/health` 可检查服务状态。最后仍需在 BotFather 执行 `/setinline`，并将机器人添加为频道管理员。

## 历史文章导入

Telegram Bot API 不提供读取频道全部历史消息的接口。机器人加入频道后可以自动收录新文章和编辑事件；已有历史内容需要从 Telegram Desktop 导出的频道数据整理后导入。

请求地址：`POST /api/import`

请求头：
```
Authorization: Bearer YOUR_ADMIN_SECRET
Content-Type: application/json
```

请求体：
```json
{
  "posts": [
    { "message_id": 123, "date": 1760000000, "text": "文章正文" }
  ]
}
```

每批最多 500 篇。导出文件、Bot Token、Webhook secret 和 Admin secret 均不得提交到仓库。

## 本地与变更

Vercel 通过 GitHub 的 `main` 分支自动部署。Supabase Edge Function 源码位于 `supabase/functions/gs0z1-channel-search/index.ts`，数据库迁移位于 `supabase/migrations/`。
