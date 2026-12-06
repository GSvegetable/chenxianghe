# 宫水 Telegram 双向联系机器人

机器人：[@gsyxycbot](https://t.me/gsyxycbot)

本项目只负责一件事：让用户与宫水通过 Telegram 私聊双向联系。没有投稿、审核、频道搜索、收藏、打赏、作品推荐或菜单系统。

## 使用方式

- 用户打开机器人，点击开始，直接发送消息即可。
- 支持文字、图片、视频、语音、音频、文件及 Telegram 支持的其他消息类型。
- 用户消息会送到管理员的 Telegram 私聊，附带用户姓名、用户名和数字 ID。
- 管理员直接回复对应的用户消息，机器人会把回复原样复制给该用户。
- 双方可以连续多轮交流，不需要每次重新发起会话。
- 用户每次发送后会收到送达确认；管理员回复后也会收到发送确认。
- 不使用固定回复键盘、内联菜单或多余入口。

机器人使用 Telegram 的 copyMessage 转送消息，不会把用户的 Telegram 账号资料卡直接暴露给管理员以外的人。机器人不会公开用户消息。

## 管理员配置

管理员身份由 Telegram 数字用户 ID 确定。

1. 在私聊机器人发送 /whoami，获取自己的 Telegram 数字 ID。
2. 在 Supabase 项目 Edge Functions → Secrets 中设置 ADMIN_USER_ID。
3. 同时配置 BOT_TOKEN、WEBHOOK_SECRET、ADMIN_SECRET。
4. 将本仓库部署到 Vercel，并确认 Supabase Edge Function 已部署。
5. 打开 https://gs0z1-channel-search.vercel.app/setup.html，输入 ADMIN_SECRET 初始化 Webhook。
6. 在机器人私聊发送 /start，确认管理员工作台说明正常显示。

## 环境变量

Supabase Edge Function Secrets：

- BOT_TOKEN：Telegram Bot Token。
- WEBHOOK_SECRET：至少 32 字符的随机 Webhook 密钥。
- ADMIN_SECRET：至少 32 字符的初始化密钥。
- ADMIN_USER_ID：管理员 Telegram 数字用户 ID。
- SUPABASE_URL 和 SUPABASE_SERVICE_ROLE_KEY：Supabase 自动提供。

不要将任何 Token、Secret 或 Service Role Key 提交到 Git。

## 部署结构

- Vercel：Webhook 与初始化请求代理。
- Supabase Edge Function：Telegram 消息收发与用户映射。
- Supabase Postgres：只使用 gs0z1_message_links 保存管理员消息与用户的对应关系。

## 数据与安全

- 机器人只处理私聊消息，不响应群聊。
- 管理员只能通过回复机器人转交的用户消息进行回信，避免误发给其他用户。
- 用户消息通过 Telegram copyMessage 转送，支持 Telegram Bot API 允许复制的消息类型。
- 用户消息和管理员回复不会被发布到频道。
- 历史投稿、收藏、打赏和频道索引表不会被本次代码变更删除；新版本不再调用这些旧功能或读取其数据。
- 如果用户删除了原消息，Telegram 不保证另一端的已复制消息同步删除。
