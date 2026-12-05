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
        allowed_updates: ["message", "inline_query", "channel_post", "edited_channel_post"],
      }),
    });
    const webhookResult = await webhookResponse.json();
    if (!webhookResponse.ok || !webhookResult.ok) return json({ ok: false, step: "setWebhook", result: webhookResult }, 502);
    const commandsResponse = await fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commands: [
          { command: "start", description: "使用说明" },
          { command: "help", description: "帮助" },
          { command: "sou", description: "搜索频道文章" },
          { command: "latest", description: "最新文章" },
          { command: "tags", description: "浏览文章标签" },
          { command: "random", description: "随机发现" },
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
  if (update.message?.text) await handleMessage(update.message, token);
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
  const text = String(message.text ?? "").trim();
  const [rawCommand, ...rest] = text.split(/\s+/);
  const command = rawCommand.split("@")[0].toLowerCase();
  const query = rest.join(" ").trim();
  const chatId = message.chat.id;

  if (command === "/start" || command === "/help") {
    await send(token, chatId, `你好！我是 @${BOT_USERNAME}，专门检索 @${CHANNEL} 的历史文章。\n\n/sou 关键词 — 搜索文章\n也可以在任意聊天输入：@${BOT_USERNAME} 关键词\n\n/latest — 最新文章\n/tags — 浏览文章标签\n/random — 随机发现`);
    return;
  }
  if (command === "/sou" || command === "/search") {
    if (!query) return send(token, chatId, "请在命令后输入关键词，例如：/sou 安卓");
    const { posts, total } = await searchPosts(query);
    if (!posts.length) return send(token, chatId, "没有找到匹配文章。试试更短或更通用的关键词。");
    return send(token, chatId, formatResults(posts, total, query));
  }
  if (command === "/latest") {
    const { data, error } = await supabase.from(TABLE).select("*").order("posted_at", { ascending: false }).limit(10);
    if (error) throw error;
    return send(token, chatId, data?.length ? formatResults(data, data.length, "最新文章") : "暂时还没有收录文章。");
  }
  if (command === "/tags") {
    const { data, error } = await supabase.from(TABLE).select("tags").order("posted_at", { ascending: false }).limit(5000);
    if (error) throw error;
    const counts = new Map<string, number>();
    for (const row of data ?? []) {
      for (const tag of Array.isArray(row.tags) ? row.tags : []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    const lines = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([tag, count]) => `#${tag}（${count}）`);
    return send(token, chatId, lines.length ? "频道文章标签：\n" + lines.join("\n") : "目前还没有可浏览的标签。");
  }
  if (command === "/random") {
    const { data, error } = await supabase.from(TABLE).select("*").limit(1000);
    if (error) throw error;
    const picked = data?.length ? data[Math.floor(Math.random() * data.length)] : null;
    return send(token, chatId, picked ? formatResults([picked], 1, "随机发现") : "暂时还没有收录文章。");
  }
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

function send(token: string, chatId: number | string, text: string) {
  return tg(token, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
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
