import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN_ID = Number(Deno.env.get("ADMIN_USER_ID") || 0);
const TOKEN = Deno.env.get("BOT_TOKEN") || "";
const WEBHOOK_SECRET = Deno.env.get("WEBHOOK_SECRET") || "";
const supabase = createClient(
  Deno.env.get("SUPABASE_URL") || "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === "GET") {
    return json({
      ok: true,
      service: "gongshui-private-messenger",
      configured: Boolean(TOKEN && WEBHOOK_SECRET),
      adminConfigured: ADMIN_ID > 0,
    });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (url.pathname.endsWith("/setup")) return setup(req);
  if (!WEBHOOK_SECRET || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== WEBHOOK_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!TOKEN || !ADMIN_ID) return json({ ok: false, error: "Bot is not fully configured" }, 503);

  try {
    const update = await req.json();
    if (update.message) await onMessage(update.message);
    else if (update.edited_message) await onEditedMessage(update.edited_message);
    return json({ ok: true });
  } catch (error) {
    console.error("Message handling failed", error);
    return json({ ok: false }, 500);
  }
});

async function setup(req: Request) {
  const adminSecret = Deno.env.get("ADMIN_SECRET");
  if (!adminSecret || req.headers.get("Authorization") !== `Bearer ${adminSecret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!TOKEN || !WEBHOOK_SECRET || !ADMIN_ID) {
    return json({ ok: false, error: "BOT_TOKEN, WEBHOOK_SECRET and ADMIN_USER_ID are required" }, 503);
  }

  const webhook = await tg("setWebhook", {
    url: "https://gs0z1-channel-search.vercel.app/api/webhook",
    secret_token: WEBHOOK_SECRET,
    allowed_updates: ["message", "edited_message"],
    drop_pending_updates: false,
  });
  const commands = await tg("setMyCommands", {
    commands: [
      { command: "start", description: "开始双向联系" },
      { command: "help", description: "使用说明" },
      { command: "whoami", description: "查看自己的 Telegram ID" },
    ],
  });
  return json({ ok: webhook.ok && commands.ok, webhook, commands });
}

async function onMessage(message: any) {
  const chatId = Number(message.chat?.id);
  const userId = Number(message.from?.id);
  if (!chatId || !userId || message.chat?.type !== "private") return;

  if (message.from.is_bot) return;
  const text = String(message.text || "").trim();
  const command = text.split(/\s+/)[0]?.split("@")[0]?.toLowerCase();

  if (command === "/whoami") {
    await send(chatId, `你的 Telegram 用户 ID：${userId}`);
    return;
  }
  if (command === "/start" || command === "/help") {
    await send(chatId, isAdmin(userId) ? adminWelcome() : userWelcome());
    return;
  }

  if (isAdmin(userId)) {
    if (!message.reply_to_message) {
      await send(chatId, "请直接回复一条用户消息（文字、图片、视频、语音、文件等），机器人会把你的回复原样送回对应用户。");
      return;
    }
    await replyToUser(message);
    return;
  }

  await relayUserMessage(message);
}

function isAdmin(userId: number) {
  return ADMIN_ID > 0 && userId === ADMIN_ID;
}

function userWelcome() {
  return "你好！这里是宫水的双向联系机器人。\n\n你可以直接发送文字、图片、视频、语音、文件或其他 Telegram 支持的消息，内容会私下转交给宫水。\n\n宫水回复后，你会在这里收到消息。你也可以连续发送多条，不需要任何菜单或额外操作。";
}

function adminWelcome() {
  return "宫水双向消息工作台已就绪。\n\n用户发来的消息会出现在这里。直接点击某条消息的「回复」，再发送文字、图片、视频、语音或文件即可回信。\n\n双方可以连续多轮交流。请始终通过回复对应消息来发送，避免消息发错人。";
}

async function relayUserMessage(message: any) {
  const userId = Number(message.from.id);
  const userChatId = Number(message.chat.id);
  const name = [message.from.first_name, message.from.last_name].filter(Boolean).join(" ") || "Telegram 用户";
  const username = message.from.username ? `@ ${message.from.username}`.replace("@ ", "@") : "未设置用户名";

  const header = await tg("sendMessage", {
    chat_id: ADMIN_ID,
    text: `📩 用户新消息\n姓名：${name}\n用户名：${username}\n用户 ID：${userId}\n\n直接回复这条消息或下面的原始内容即可。`,
    disable_web_page_preview: true,
  });
  await saveLink(header.result.message_id, userId, userChatId, null);

  const copied = await tg("copyMessage", {
    chat_id: ADMIN_ID,
    from_chat_id: userChatId,
    message_id: message.message_id,
  });
  await saveLink(copied.result.message_id, userId, userChatId, message.message_id);

  await send(userChatId, "✓ 已送达宫水。你可以继续发送消息，宫水回复后会直接出现在这里。");
}

async function replyToUser(message: any) {
  const repliedId = Number(message.reply_to_message.message_id);
  const { data: link, error } = await supabase
    .from("gs0z1_message_links")
    .select("user_id,user_chat_id")
    .eq("admin_message_id", repliedId)
    .maybeSingle();
  if (error) throw error;
  if (!link) {
    await send(message.chat.id, "没有找到这条消息对应的用户。请回复机器人转发给你的用户消息。");
    return;
  }

  const copied = await tg("copyMessage", {
    chat_id: link.user_chat_id,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
  });
  // Save the delivered message mapping too, so a user's reply to it remains associated with this conversation.
  await saveLink(copied.result.message_id, link.user_id, link.user_chat_id, message.message_id);
  await send(message.chat.id, "✓ 已送达用户。");
}

async function onEditedMessage(message: any) {
  // Telegram does not allow editing a copied message in the other chat safely.
  // Notify the admin that a previously delivered message was edited, without silently losing the update.
  if (message.chat?.type !== "private" || isAdmin(Number(message.from?.id))) return;
  const { data: link } = await supabase
    .from("gs0z1_message_links")
    .select("admin_message_id")
    .eq("user_chat_id", Number(message.chat.id))
    .eq("source_message_id", Number(message.message_id))
    .maybeSingle();
  if (!link) return;
  await send(ADMIN_ID, `✏️ 用户编辑了刚才发送的消息（用户 ID：${message.from.id}）。请留意原消息；编辑后的内容：\n${String(message.text || message.caption || "（非文字消息）").slice(0, 2500)}`);
}

async function saveLink(adminMessageId: number, userId: number, userChatId: number, sourceMessageId: number | null) {
  const { error } = await supabase.from("gs0z1_message_links").upsert({
    admin_message_id: adminMessageId,
    user_id: userId,
    user_chat_id: userChatId,
    source_message_id: sourceMessageId,
  }, { onConflict: "admin_message_id" });
  if (error) throw error;
}

async function tg(method: string, payload: any) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method}: ${JSON.stringify(result)}`);
  return result;
}

async function send(chatId: number | string, text: string) {
  return tg("sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
  });
}

function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
