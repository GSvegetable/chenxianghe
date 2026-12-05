import { createClient } from "npm:@supabase/supabase-js@2";

const CHANNEL = "gs0z1";
const BOT_USERNAME = "gsyxycbot";
const TABLE = "gs0z1_channel_posts";
const PAGE_SIZE = 10;

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);

  if (request.method === "GET") {
    return json({
      ok: true,
      service: "gs0z1-channel-search",
      channel: CHANNEL,
      bot: BOT_USERNAME,
      configured: Boolean(Deno.env.get("BOT_TOKEN")),
    });
  }

  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

  if (url.pathname.endsWith("/setup")) {
    const adminSecret = Deno.env.get("ADMIN_SECRET");
    if (!adminSecret || request.headers.get("Authorization") !== `Bearer ${adminSecret}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    const token = Deno.env.get("BOT_TOKEN");
    const webhookSecret = Deno.env.get("WEBHOOK_SECRET");
    if (!token || !webhookSecret) return json({ error: "BOT_TOKEN and WEBHOOK_SECRET must be configured" }, 503);
    const webhookResponse = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: "https://gs0z1-channel-search.vercel.app/api/webhook",
        secret_token: webhookSecret,
        allowed_updates: ["message", "inline_query", "channel_post", "edited_channel_post", "callback_query"],
      }),
    });
    const webhookResult = await webhookResponse.json();
    if (!webhookResponse.ok || !webhookResult.ok) return json({ ok: false, step: "setWebhook", result: webhookResult }, 502);
    const commandsResponse = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commands: [
          { command: "hp", description: "帮助" },
          { command: "so", description: "搜索文章" },
        ],
      }),
    });
    const commandsResult = await commandsResponse.json();
    return json({ ok: Boolean(commandsResult.ok), webhook: webhookResult, commands: commandsResult });
  }

  if (url.pathname.endsWith("/import")) {
    const adminSecret = Deno.env.get("ADMIN_SECRET");
    if (!adminSecret || request.headers.get("Authorization") !== `Bearer ${adminSecret}`) {
      return new Response("Unauthorized", { status: 401 });
    }
    try {
      const payload = await request.json();
      const posts = Array.isArray(payload) ? payload : payload.posts;
      if (!Array.isArray(posts) || posts.length > 500) {
        return json({ error: "Expected {posts:[]} with at most 500 posts" }, 400);
      }
      let imported = 0;
      for (const post of posts) {
        const id = Number(post.message_id ?? post.id);
        if (!Number.isSafeInteger(id) || id <= 0) continue;
        await savePost({
          message_id: id,
          text: String(post.text ?? post.body ?? ""),
          date: Number(post.date) || Math.floor(Date.now() / 1000),
        });
        imported++;
      }
      return json({ ok: true, imported });
    } catch (error) {
      console.error("Import failed", error);
      return json({ error: "Import failed" }, 500);
    }
  }

  const webhookSecret = Deno.env.get("WEBHOOK_SECRET");
  if (!webhookSecret || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== webhookSecret) {
    return new Response("Unauthorized", { status: 401 });
  }

  const token = Deno.env.get("BOT_TOKEN");
  if (!token) return json({ error: "BOT_TOKEN is not configured" }, 503);

  try {
    const update = await request.json();
    await handleUpdate(update, token);
    return json({ ok: true });
  } catch (error) {
    console.error("Update handling failed", error);
    return json({ ok: false }, 500);
  }
});

async function handleUpdate(update: Record<string, any>, token: string) {
  const post = update.channel_post ?? update.edited_channel_post;
  if (post) {
    if (post.chat?.username?.toLowerCase() === CHANNEL) {
      await savePost({ message_id: post.message_id, text: extractText(post), date: post.date });
    }
    return;
  }
  if (update.inline_query) {
    await handleInline(update.inline_query, token);
    return;
  }
  if (update.callback_query) { await handlePostCallback(update.callback_query, token); return; }
  if (update.message) await handleMessage(update.message, token);
}

function extractText(post: Record<string, any>) {
  return String(post.text ?? post.caption ?? "");
}

async function savePost(post: { message_id: number; text: string; date: number }) {
  const body = post.text.trim().slice(0, 30000);
  if (!body) return;
  const tags = [...new Set((body.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((tag) => tag.slice(1)))];
  const { error } = await supabase.from(TABLE).upsert({
    message_id: post.message_id,
    body,
    posted_at: new Date(post.date * 1000).toISOString(),
    link: `https://t.me/${CHANNEL}/${post.message_id}`,
    tags,
    updated_at: new Date().toISOString(),
  }, { onConflict: "message_id" });
  if (error) throw error;
}

async function searchPosts(query: string, offset = 0, limit = PAGE_SIZE) {
  const { data, error } = await supabase.rpc("gs0z1_search_posts", {
    p_query: query,
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw error;
  return { posts: data?.posts ?? [], total: Number(data?.total ?? 0) };
}

async function handleInline(query: Record<string, any>, token: string) {
  const q = String(query.query ?? "").trim();
  if (!q) {
    await tg(token, "answerInlineQuery", { inline_query_id: query.id, results: [], cache_time: 2, is_personal: true });
    return;
  }
  const offset = Math.max(0, Number.parseInt(query.offset || "0", 10) || 0);
  const { posts, total } = await searchPosts(q, offset);
  const results = posts.map((post: any) => ({
    type: "article",
    id: String(post.message_id),
    title: titleOf(post.body),
    description: excerpt(post.body, q),
    input_message_content: {
      message_text: `🔎 ${escapeHtml(titleOf(post.body))}\n\n${escapeHtml(excerpt(post.body, q, 500))}\n\n来源：@${CHANNEL}`,
      parse_mode: "HTML",
    },
    reply_markup: { inline_keyboard: [[{ text: "查看频道原文", url: post.link }]] },
  }));
  await tg(token, "answerInlineQuery", {
    inline_query_id: query.id,
    results,
    cache_time: 3,
    is_personal: true,
    next_offset: offset + posts.length < total ? String(offset + posts.length) : "",
  });
}

async function handleMessage(message: Record<string, any>, token: string) {
  if (message.chat?.type !== "private") return;
  const userId = Number(message.from?.id);
  const chatId = Number(message.chat.id);
  await registerBotUser(userId, chatId);
  await deliverPendingRelease(token, userId, chatId);
  await ensureInteractiveWebhook(token);
  if (!await isChannelAdmin(token, userId)) {
    await send(token, chatId, "这个发布入口仅对 @gs0z1 频道管理员开放。请确认你是频道管理员，并且机器人也是频道管理员。");
    return;
  }
  const value = String(message.text ?? message.caption ?? "").trim();
  const command = value.split(/\s+/)[0]?.split("@")[0].toLowerCase();
  if (command === "/start" || command === "/hp" || command === "/help") {
    await send(token, chatId, "我是频道作品发布助手。\n\n发送 /new 开始新作品，然后随意把视频、图片和文字发给我。文字字段建议写成：\n英文名：作品英文名\n中文名：作品中文名\nGitHub：https://github.com/...\n标签：#标签1 #标签2\n\n素材收齐后点「生成预览」。只有你点击「确认发布」，我才会发布到频道。\n\n/new 新建草稿 · /preview 预览 · /cancel 取消\n\n不接入 AI，只按固定模板整理素材。");
    return;
  }
  if (command === "/new") {
    await putDraft(userId, chatId, { fields: {}, media: [], code: null });
    await send(token, chatId, "新草稿已建立。现在把视频、图片、标题、GitHub 链接和标签随手发来即可，不用按顺序。", draftKeys());
    return;
  }
  if (command === "/cancel") {
    await supabase.from("gs0z1_post_drafts").delete().eq("user_id", userId);
    await send(token, chatId, "草稿已取消。发送 /new 可以重新开始。");
    return;
  }
  let draft = await getDraft(userId) ?? { fields: {}, media: [], code: null };
  if (command === "/preview") { await showDraftPreview(token, chatId, userId, draft); return; }

  const media = getIncomingMedia(message);
  draft.media = [...(draft.media ?? []), ...media].slice(0, 10);
  if (value && !value.startsWith("/")) parseDraftText(draft, value);
  await putDraft(userId, chatId, draft);
  await send(token, chatId, "素材已收下。\n\n" + draftInfo(draft) + "\n\n继续发送素材，或点击「生成预览」。", draftKeys());
}

async function registerBotUser(userId: number, chatId: number) {
  const { error } = await supabase.from("gs0z1_bot_users").upsert({
    user_id: userId, chat_id: chatId, last_seen_at: new Date().toISOString(),
  }, { onConflict: "user_id", ignoreDuplicates: false });
  if (error) throw error;
}

async function deliverPendingRelease(token: string, userId: number, chatId: number) {
  const { data: user, error: userError } = await supabase
    .from("gs0z1_bot_users").select("last_notified_version").eq("user_id", userId).maybeSingle();
  if (userError) throw userError;
  const { data: release, error: releaseError } = await supabase
    .from("gs0z1_bot_releases").select("version,title,notes").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (releaseError) throw releaseError;
  if (!release || user?.last_notified_version === release.version) return;
  const lines = (release.notes ?? []).map((note: string) => "• " + note).join("\n");
  const text = "📢 机器人更新通知\n\n版本：" + release.version + "\n" + release.title + "\n\n本次更新：\n" + lines + "\n\n感谢使用宫水频道助手。";
  await tgResult(token, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
  const { error: updateError } = await supabase.from("gs0z1_bot_users")
    .update({ last_notified_version: release.version }).eq("user_id", userId);
  if (updateError) throw updateError;
}

async function ensureInteractiveWebhook(token: string) {
  const secret = Deno.env.get("WEBHOOK_SECRET");
  if (!secret) throw new Error("WEBHOOK_SECRET missing");
  await tg(token, "setWebhook", { url: "https://gs0z1-channel-search.vercel.app/api/webhook", secret_token: secret, allowed_updates: ["message", "inline_query", "channel_post", "edited_channel_post", "callback_query"] });
  await tg(token, "setMyCommands", { commands: [{ command: "new", description: "新建频道作品草稿" }, { command: "preview", description: "预览待发布作品" }, { command: "cancel", description: "取消草稿" }, { command: "hp", description: "帮助" }] });
}

async function isChannelAdmin(token: string, userId: number) {
  try {
    const result = await tgResult(token, "getChatMember", { chat_id: "@gs0z1", user_id: userId });
    return ["creator", "administrator"].includes(result?.status);
  } catch { return false; }
}
async function tgResult(token: string, method: string, payload: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(`Telegram ${method}: ${JSON.stringify(data)}`);
  return data.result;
}
async function getDraft(userId: number) {
  const { data, error } = await supabase.from("gs0z1_post_drafts").select("draft").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data?.draft ?? null;
}
async function putDraft(userId: number, chatId: number, draft: any) {
  const { error } = await supabase.from("gs0z1_post_drafts").upsert({ user_id: userId, chat_id: chatId, draft, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
}
function getIncomingMedia(m: any) {
  if (m.video) return [{ type: "video", file_id: m.video.file_id }];
  if (m.animation) return [{ type: "animation", file_id: m.animation.file_id }];
  if (m.photo?.length) return [{ type: "photo", file_id: m.photo[m.photo.length - 1].file_id }];
  if (m.document) return [{ type: "document", file_id: m.document.file_id }];
  return [];
}
function parseDraftText(draft: any, value: string) {
  const loose: string[] = [];
  for (const line of value.split(/\r?\n/).map((x: string) => x.trim()).filter(Boolean)) {
    const m = line.match(/^(英文名|英文标题|English|中文名|中文标题|Chinese|GitHub|项目链接|标签|Tags?)\s*[:：]\s*(.*)$/i);
    if (!m) { loose.push(line); continue; }
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (/^(英文名|英文标题|english)$/i.test(k)) draft.fields.en = v;
    else if (/^(中文名|中文标题|chinese)$/i.test(k)) draft.fields.zh = v;
    else if (/^(github|项目链接)$/i.test(k)) draft.fields.github = v;
    else if (/^(标签|tags?)$/i.test(k)) draft.fields.tags = v.split(/[\s,，、]+/).filter(Boolean).map((x: string) => x.startsWith("#") ? x : "#" + x).slice(0, 2);
  }
  if (loose.length) draft.notes = [...(draft.notes ?? []), loose.join("\n")].slice(-10);
}
function draftInfo(d: any) {
  return [`视频/图片：${d.media?.length ?? 0} 个`, `英文名：${d.fields.en || "待补充"}`, `中文名：${d.fields.zh || "待补充"}`, `GitHub：${d.fields.github || "待补充"}`, `标签：${d.fields.tags?.join(" ") || "待补充"}`].join("\n");
}
function missingDraft(d: any) {
  const f = d.fields ?? {}, missing = [];
  if (!f.en) missing.push("英文名");
  if (!f.zh) missing.push("中文名");
  if (!/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+/i.test(f.github ?? "")) missing.push("GitHub 项目链接");
  if (!(f.tags?.length === 2)) missing.push("两个标签");
  if (!(d.media?.length)) missing.push("视频或图片");
  return missing;
}
function mediaRank(m: any) { return m.type === "video" ? 0 : m.type === "animation" ? 1 : m.type === "photo" ? 2 : 3; }
function draftKeys() {
  return { inline_keyboard: [[{ text: "生成预览", callback_data: "post:preview" }, { text: "取消草稿", callback_data: "post:cancel" }]] };
}
function postHtml(d: any) {
  const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const code = d.code ?? "A???";
  return `<b>${esc(d.fields.en)}</b>\n<b>${esc(d.fields.zh)}</b>\n\n<a href="${esc(d.fields.github)}">GitHub</a> · <a href="https://t.me/gs0z1/236">Back</a> · <a href="https://t.me/gsyxycbot">Bot</a>\n\n${d.fields.tags.map(esc).join(" ")} #${code}`;
}
async function showDraftPreview(token: string, chatId: number, userId: number, d: any) {
  const missing = missingDraft(d);
  if (missing.length) { await send(token, chatId, "还缺少：\n• " + missing.join("\n• ") + "\n\n补齐后再生成预览。"); return; }
  if (!d.code) {
    const { data, error } = await supabase.rpc("gs0z1_next_work_code");
    if (error) throw error;
    d.code = data;
    await putDraft(userId, chatId, d);
  }
  const media = [...d.media].sort((a: any, b: any) => mediaRank(a) - mediaRank(b))[0], caption = postHtml(d);
  const keyboard = { inline_keyboard: [[{ text: "确认发布到频道", callback_data: "post:publish" }], [{ text: "继续补充", callback_data: "post:continue" }, { text: "取消草稿", callback_data: "post:cancel" }]] };
  if (media.type === "video") await tg(token, "sendVideo", { chat_id: chatId, video: media.file_id, caption, parse_mode: "HTML", reply_markup: keyboard });
  else if (media.type === "photo") await tg(token, "sendPhoto", { chat_id: chatId, photo: media.file_id, caption, parse_mode: "HTML", reply_markup: keyboard });
  else await tg(token, "sendDocument", { chat_id: chatId, document: media.file_id, caption, parse_mode: "HTML", reply_markup: keyboard });
  if (d.media.length > 1) await send(token, chatId, `另外还收到了 ${d.media.length - 1} 个素材，发布时会一并发送。`);
}
async function handlePostCallback(q: any, token: string) {
  const userId = Number(q.from?.id), chatId = Number(q.message?.chat?.id), action = String(q.data ?? "");
  await tg(token, "answerCallbackQuery", { callback_query_id: q.id });
  if (!userId || !chatId || !await isChannelAdmin(token, userId)) { if (chatId) await send(token, chatId, "只有频道管理员可以操作发布。"); return; }
  const d = await getDraft(userId);
  if (!d) { await send(token, chatId, "草稿已不存在，请发送 /new。"); return; }
  if (action === "post:cancel") { await supabase.from("gs0z1_post_drafts").delete().eq("user_id", userId); await send(token, chatId, "草稿已取消。"); return; }
  if (action === "post:preview") { await showDraftPreview(token, chatId, userId, d); return; }
  if (action === "post:continue") { await send(token, chatId, "继续发送素材即可，之后再次生成预览。", draftKeys()); return; }
  if (action !== "post:publish") return;
  const missing = missingDraft(d);
  if (missing.length) { await send(token, chatId, "还缺少：" + missing.join("、")); return; }
  const caption = postHtml(d);
  let firstId: number | null = null;
  const orderedMedia = [...d.media].sort((a: any, b: any) => mediaRank(a) - mediaRank(b));
  for (let i = 0; i < orderedMedia.length; i++) {
    const m = orderedMedia[i];
    const method = m.type === "video" ? "sendVideo" : m.type === "photo" ? "sendPhoto" : m.type === "animation" ? "sendAnimation" : "sendDocument";
    const key = m.type === "video" ? "video" : m.type === "photo" ? "photo" : m.type === "animation" ? "animation" : "document";
    const payload: any = { chat_id: "@gs0z1", [key]: m.file_id };
    if (i === 0) { payload.caption = caption; payload.parse_mode = "HTML"; }
    const result = await tgResult(token, method, payload);
    if (i === 0) firstId = result.message_id;
  }
  await supabase.from("gs0z1_post_publish_log").insert({ work_code: d.code, message_id: firstId, published_by: userId });
  await supabase.from("gs0z1_post_drafts").delete().eq("user_id", userId);
  await send(token, chatId, `已发布到 @gs0z1！作品编号：${d.code}\nhttps://t.me/gs0z1/${firstId}`);
}

async function tg(token: string, method: string, payload: Record<string, unknown>) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  if (!response.ok) console.error("Telegram API error", method, response.status, body.slice(0, 300));
  return response;
}

function send(token: string, chatId: number | string, text: string, replyMarkup?: Record<string, unknown>) {
  return tg(token, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) });
}

function formatResults(posts: any[], total: number, query: string) {
  const lines = posts.map((post, index) => `${index + 1}. ${titleOf(post.body)}\n${excerpt(post.body, query, 180)}\n${post.link}`);
  return `🔎 ${query}：找到 ${total} 篇\n\n${lines.join("\n\n")}`;
}

function titleOf(body: string) {
  return body.split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, 100) || "无标题文章";
}

function excerpt(body: string, query: string, max = 180) {
  const clean = body.replace(/\s+/g, " ").trim();
  const term = query.split(/[\s，,。.!！?？、;；]+/).find((part) => part.length > 1);
  const at = term ? clean.toLowerCase().indexOf(term.toLowerCase()) : -1;
  const start = at > 55 ? at - 55 : 0;
  return (start ? "…" : "") + clean.slice(start, start + max) + (clean.length > start + max ? "…" : "");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
