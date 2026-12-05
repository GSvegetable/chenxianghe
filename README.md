# 宫水 Telegram 机器人

服务于频道 [@gs0z1](https://t.me/gs0z1) 的作品助手 [@gsyxycbot](https://t.me/gsyxycbot)。

本项目采用 Vercel Functions + Supabase Edge Functions + Supabase Postgres。机器人不依赖 AI API。

## 用户功能

- 固定底部回复键盘：我的、设置、主菜单
- 投稿：发送文字介绍、图片、演示视频或链接；支持分多条发送，提交后进入人工审核
- 审核：管理员通过后自动发布到频道，拒绝后通知投稿人
- 双向联系：用户直接给机器人发送消息，管理员在转发消息上点击回复即可回信
- 频道搜索：复用频道文章索引，支持机器人搜索和 Inline Mode
- 我的：收藏作品、投稿记录
- 设置：中文/英文、通知开关
- 打赏：Telegram Stars 账单；USDT（TRC20）展示收款地址
- UI 快速接入：入口引导用户到宫水作品站查看作品提供的两行接入代码

## 管理员

管理员权限由 Telegram 数字用户 ID 确定，不依赖可变的用户名。

1. 在私聊机器人发送 `/whoami`，获取自己的 Telegram 数字 ID。
2. 在 Supabase 项目 Edge Functions → Secrets 中设置 `ADMIN_USER_ID`。
3. 管理员打开机器人即可看到管理中心。
4. 用户私信会转发给管理员；管理员直接回复转发消息即可回信。
5. 投稿审核在管理中心的待审核列表中完成。

不要将 Telegram Bot Token、Webhook Secret、Admin Secret 或 Supabase Service Role Key 提交到 Git。

## 环境变量

Supabase Edge Function Secrets：

- `BOT_TOKEN`：Telegram Bot Token。若曾在聊天或公开位置暴露，先在 BotFather 撤销并重新生成。
- `WEBHOOK_SECRET`：至少 32 字符的随机 Webhook 密钥。
- `ADMIN_SECRET`：至少 32 字符的初始化/历史导入密钥。
- `ADMIN_USER_ID`：管理员的 Telegram 数字用户 ID。
- Supabase 自动提供 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY`。

## 数据库迁移

按顺序执行 `supabase/migrations/` 中的 SQL：

1. `202612050001_gs0z1_channel_search.sql`：频道文章索引与搜索函数。
2. `202612050002_bot_v3.sql`：用户、投稿、收藏、双向消息映射和 Stars 支付记录。

迁移保留原有 `gs0z1_channel_posts` 文章数据，不会清空历史索引。

## 部署与 Webhook

Vercel 连接 GitHub `main` 分支自动部署。Supabase Edge Function 源码位于 `supabase/functions/gs0z1-channel-search/index.ts`。

部署完成并配置 Secrets、执行数据库迁移后：

1. 打开 `https://gs0z1-channel-search.vercel.app/setup.html`。
2. 输入 `ADMIN_SECRET`，初始化 Webhook。
3. 将机器人添加为 `@gs0z1` 频道管理员，授予发布消息权限。
4. 在 BotFather 检查 Inline Mode 是否开启。
5. 访问 `/api/health` 检查服务。

## 打赏说明

- Stars：机器人使用 Telegram 原生 XTR Invoice。成功付款通过 Telegram 的 `successful_payment` 更新记录。
- USDT：当前提供 TRON/TRC20 收款地址并由管理员人工核对交易哈希；尚未接入链上自动确认。请勿发送私钥或助记词。
- 钱包地址：`TPPUNhW6p1YGiumhKeu2p1j1UBS3ok4cgY`

## 搜索与历史数据

- 频道新消息和编辑消息会自动同步到 `gs0z1_channel_posts`。
- Telegram Bot API 不提供读取频道全部历史消息的接口；历史数据需要从 Telegram Desktop 导出后通过受保护的 `POST /api/import` 导入。
- 搜索沿用现有 Postgres RPC，不需要 AI API。

## 安全边界

- 投稿默认 pending，只有管理员点击「通过并发布」后才会发布。
- 用户投稿内容按纯文本发布，不将用户内容当作 HTML 解析。
- 用户数据表启用 RLS，仅 Edge Function 的 service role 访问。
- Stars 支付通过 Telegram 原生支付更新确认；USDT 目前为人工核对。
