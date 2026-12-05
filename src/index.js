const CHANNEL = "gs0z1";
const PAGE_SIZE = 10;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") {
      return json({ ok: true, service: "gs0z1-channel-search", channel: CHANNEL });
    }
    if (request.method === "POST" && url.pathname === "/webhook") {
      if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }
      const update = await request.json();
      await handleUpdate(update, env);
      return json({ ok: true });
    }
    if (request.method === "POST" && url.pathname === "/import") {
      if (!env.ADMIN_SECRET || request.headers.get("Authorization") !== `Bearer ${env.ADMIN_SECRET}`) {
        return new Response("Unauthorized", { status: 401 });
      }
      const payload = await request.json();
      const posts = Array.isArray(payload) ? payload : payload.posts;
      if (!Array.isArray(posts) || posts.length > 500) return json({ error: "Expected {posts:[]} with at most 500 posts" }, 400);
      let imported = 0;
      for (const post of posts) {
        const id = Number(post.message_id ?? post.id);
        if (!Number.isInteger(id) || id <= 0) continue;
        await savePost(env.DB, {
          message_id: id,
          text: String(post.text ?? post.body ?? ""),
          date: Number(post.date) || Math.floor(Date.now() / 1000),
          link: `https://t.me/${CHANNEL}/${id}`,
        });
        imported++;
      }
      return json({ ok: true, imported });
    }
    return new Response("Not found", { status: 404 });
  },
};

async function handleUpdate(update, env) {
  if (update.channel_post || update.edited_channel_post) {
    const post = update.channel_post || update.edited_channel_post;
    const username = post.chat?.username?.toLowerCase();
    if (username === CHANNEL) {
      const text = extractText(post);
      await savePost(env.DB, {
        message_id: post.message_id,
        text,
        date: post.date,
        link: `https://t.me/${CHANNEL}/${post.message_id}`,
      });
    }
    return;
  }
  if (update.inline_query) {
    await handleInline(update.inline_query, env);
    return;
  }
  if (update.message?.text) await handleMessage(update.message, env);
}

function extractText(post) {
  const raw = post.text ?? post.caption ?? "";
  if (typeof raw === "string") return raw;
  return raw.map(part => typeof part === "string" ? part : part.text || "").join("");
}

async function savePost(db, post) {
  const text = post.text.trim();
  if (!text) return;
  const tags = [...new Set((text.match(/#[\p{L}\p{N}_]+/gu) || []).map(x => x.slice(1)))];
  await db.prepare(`INSERT INTO posts (message_id, body, posted_at, link, tags, updated_at)
    VALUES (?, ?, ?, ?, ?, unixepoch())
    ON CONFLICT(message_id) DO UPDATE SET body=excluded.body, posted_at=excluded.posted_at,
    link=excluded.link, tags=excluded.tags, updated_at=unixepoch()`)
    .bind(post.message_id, text.slice(0, 30000), post.date, post.link, JSON.stringify(tags)).run();
}

async function handleInline(query, env) {
  const q = query.query.trim();
  if (!q) {
    await tg(env, "answerInlineQuery", { inline_query_id: query.id, results: [], cache_time: 2, is_personal: true });
    return;
  }
  const offset = Math.max(0, Number(query.offset) || 0);
  const { posts, total } = await searchPosts(env.DB, q, offset, PAGE_SIZE);
  const results = posts.map(post => ({
    type: "article",
    id: String(post.message_id),
    title: titleOf(post.body),
    description: excerpt(post.body, q),
    input_message_content: { message_text: `🔎 ${escapeHtml(titleOf(post.body))}\n\n${escapeHtml(excerpt(post.body, q, 500))}\n\n来源：@${CHANNEL}`, parse_mode: "HTML" },
    reply_markup: { inline_keyboard: [[{ text: "查看频道原文", url: post.link }]] },
  }));
  await tg(env, "answerInlineQuery", {
    inline_query_id: query.id, results, cache_time: 3, is_personal: true,
    next_offset: offset + posts.length < total ? String(offset + posts.length) : "",
  });
}

async function handleMessage(message, env) {
  const text = message.text.trim();
  const [rawCommand, ...rest] = text.split(/\s+/);
  const command = rawCommand.split("@")[0].toLowerCase();
  const query = rest.join(" ").trim();
  const chatId = message.chat.id;
  if (command === "/start" || command === "/help") {
    return send(env, chatId, `你好！我是 @gsyxycbot，专门检索 @${CHANNEL} 的历史文章。\n\n直接输入：/sou 关键词\n也可以在任意聊天输入：@gsyxycbot 关键词\n\n/latest 查看最新文章\n/tags 浏览文章标签\n/random 随机发现`);
  }
  if (command === "/sou" || command === "/search") {
    if (!query) return send(env, chatId, "请在命令后输入关键词，例如：/sou 安卓");
    const { posts, total } = await searchPosts(env.DB, query, 0, PAGE_SIZE);
    if (!posts.length) return send(env, chatId, "没有找到匹配文章。试试更短或更通用的关键词。");
    return send(env, chatId, formatResults(posts, total, query));
  }
  if (command === "/latest") {
    const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY posted_at DESC LIMIT 10").all();
    return send(env, chatId, results.length ? formatResults(results, results.length, "最新文章") : "暂时还没有收录文章。");
  }
  if (command === "/tags") {
    const { results } = await env.DB.prepare("SELECT tags FROM posts ORDER BY posted_at DESC LIMIT 500").all();
    const counts = new Map();
    for (const row of results) for (const tag of safeTags(row.tags)) counts.set(tag, (counts.get(tag) || 0) + 1);
    const lines = [...counts].sort((a,b) => b[1]-a[1]).slice(0, 40).map(([tag,n]) => `#${tag}（${n}）`);
    return send(env, chatId, lines.length ? "频道文章标签：\n" + lines.join("\n") : "目前还没有可浏览的标签。");
  }
  if (command === "/random") {
    const { results } = await env.DB.prepare("SELECT * FROM posts ORDER BY random() LIMIT 1").all();
    return send(env, chatId, results.length ? formatResults(results, 1, "随机发现") : "暂时还没有收录文章。");
  }
}

async function searchPosts(db, query, offset, limit) {
  const terms = [...new Set(query.toLowerCase().split(/[\s，,。.!！?？、;；]+/).filter(Boolean))].slice(0, 8);
  if (!terms.length) return { posts: [], total: 0 };
  const conditions = terms.map(() => "lower(body) LIKE ? ESCAPE '!'").join(" AND ");
  const params = terms.map(term => `%${escapeLike(term)}%`);
  let count = await db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE ${conditions}`).bind(...params).first();
  let where = conditions;
  if (!count?.n) {
    where = terms.map(() => "lower(body) LIKE ? ESCAPE '!'").join(" OR ");
    count = await db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE ${where}`).bind(...params).first();
  }
  const { results } = await db.prepare(`SELECT * FROM posts WHERE ${where} ORDER BY posted_at DESC LIMIT ? OFFSET ?`)
    .bind(...params, limit, offset).all();
  const ranked = results.map(p => ({ ...p, _score: terms.reduce((n,t) => n + (p.body.toLowerCase().includes(t) ? 1 : 0), 0) }))
    .sort((a,b) => b._score - a._score || b.posted_at - a.posted_at);
  return { posts: ranked, total: count?.n || 0 };
}

function formatResults(posts, total, query) {
  const lines = posts.map((p,i) => `${i+1}. ${titleOf(p.body)}\n${excerpt(p.body, query, 180)}\n${p.link}`);
  return `🔎 ${query}：找到 ${total} 篇\n\n${lines.join("\n\n")}`;
}
function titleOf(body) { return body.split(/\r?\n/).map(x=>x.trim()).find(Boolean)?.slice(0,100) || "无标题文章"; }
function excerpt(body, query, max=180) {
  const clean = body.replace(/\s+/g, " ").trim();
  const term = query.split(/\s+/).find(t => t.length > 1);
  const at = term ? clean.toLowerCase().indexOf(term.toLowerCase()) : -1;
  const start = at > 55 ? at - 55 : 0;
  return (start ? "…" : "") + clean.slice(start, start + max) + (clean.length > start + max ? "…" : "");
}
function safeTags(value) { try { return JSON.parse(value || "[]"); } catch { return []; } }
function escapeLike(s) { return s.replace(/[!%_]/g, "!return s.replace(/[\\%_]/g, "\\$&");"); }
function escapeHtml(s) { return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
async function send(env, chat_id, text) { return tg(env, "sendMessage", { chat_id, text, disable_web_page_preview: true }); }
async function tg(env, method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  if (!response.ok) console.error("Telegram API error", method, response.status);
  return response;
}
function json(data, status=200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8" } }); }
