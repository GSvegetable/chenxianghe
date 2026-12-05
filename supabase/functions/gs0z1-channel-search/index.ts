import { createClient } from "npm:@supabase/supabase-js@2";

const CHANNEL = "gs0z1";
const BOT = "gsyxycbot";
const WALLET = "TPPUNhW6p1YGiumhKeu2p1j1UBS3ok4cgY";
const TABLE = "gs0z1_channel_posts";
const PAGE = 6;
const ADMIN_ID = Number(Deno.env.get("ADMIN_USER_ID") || 0);
const TOKEN = Deno.env.get("BOT_TOKEN") || "";
const supabase = createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  if (req.method === "GET") return json({ ok: true, service: "gongshui-bot", channel: CHANNEL, bot: BOT, configured: Boolean(TOKEN), adminConfigured: Boolean(ADMIN_ID) });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (url.pathname.endsWith("/setup")) return setup(req);
  if (url.pathname.endsWith("/import")) return importPosts(req);
  const secret = Deno.env.get("WEBHOOK_SECRET");
  if (!secret || req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) return new Response("Unauthorized", { status: 401 });
  if (!TOKEN) return json({ ok: false, error: "BOT_TOKEN missing" }, 503);
  try {
    const update = await req.json();
    if (update.pre_checkout_query) await answerPreCheckout(update.pre_checkout_query);
    else if (update.message?.successful_payment) await onSuccessfulPayment(update.message);
    else if (update.channel_post || update.edited_channel_post) await onChannelPost(update.channel_post || update.edited_channel_post);
    else if (update.inline_query) await onInline(update.inline_query);
    else if (update.callback_query) await onCallback(update.callback_query);
    else if (update.message) await onMessage(update.message);
    return json({ ok: true });
  } catch (e) {
    console.error("Update failed", e);
    return json({ ok: false }, 500);
  }
});

async function setup(req: Request) {
  const admin = Deno.env.get("ADMIN_SECRET");
  if (!admin || req.headers.get("Authorization") !== `Bearer ${admin}`) return new Response("Unauthorized", { status: 401 });
  if (!TOKEN || !Deno.env.get("WEBHOOK_SECRET")) return json({ ok: false, error: "BOT_TOKEN and WEBHOOK_SECRET are required" }, 503);
  const base = "https://gs0z1-channel-search.vercel.app/api/webhook";
  const hook = await tg("setWebhook", { url: base, secret_token: Deno.env.get("WEBHOOK_SECRET"), allowed_updates: ["message","inline_query","channel_post","edited_channel_post","callback_query","pre_checkout_query"] });
  const commands = await tg("setMyCommands", { commands: [{command:"start",description:"打开主菜单"},{command:"search",description:"搜索频道作品"},{command:"help",description:"使用帮助"}] });
  return json({ ok: hook.ok && commands.ok, webhook: hook, commands });
}
async function importPosts(req: Request) {
  const admin = Deno.env.get("ADMIN_SECRET");
  if (!admin || req.headers.get("Authorization") !== `Bearer ${admin}`) return new Response("Unauthorized", { status: 401 });
  const body = await req.json(); const posts = Array.isArray(body) ? body : body.posts;
  if (!Array.isArray(posts) || posts.length > 500) return json({ error: "Expected up to 500 posts" }, 400);
  let imported = 0;
  for (const p of posts) { const id = Number(p.message_id ?? p.id); if (!Number.isSafeInteger(id) || id < 1) continue; await savePost({ message_id:id, text:String(p.text ?? p.body ?? ""), date:Number(p.date)||Math.floor(Date.now()/1000) }); imported++; }
  return json({ ok:true, imported });
}

async function onMessage(m: any) {
  if (m.chat?.type !== "private" || !m.from?.id) return;
  const uid = Number(m.from.id), chat = Number(m.chat.id), admin = isAdmin(uid);
  await supabase.from("gs0z1_bot_users").upsert({ user_id:uid, chat_id:chat, username:m.from.username ?? null, first_name:m.from.first_name ?? null, last_seen_at:new Date().toISOString() }, {onConflict:"user_id"});
  const raw = String(m.text ?? m.caption ?? "").trim();
  const cmd = raw.split(/\s+/)[0]?.split("@")[0].toLowerCase();
  if (cmd === "/whoami") { await send(chat, `你的 Telegram 用户 ID：${uid}\n用户名：@${m.from.username ?? "未设置"}`); return; }
  if (cmd === "/start" || cmd === "/help") { await home(chat, admin); return; }
  if (cmd === "/search") { await search(chat, raw.replace(/^\/search\s*/i,""), uid); return; }
  if (cmd === "/admin" && admin) { await adminHome(chat); return; }
  if (cmd === "/cancel") { await clearState(uid); await send(chat,"已退出当前操作。",mainKeyboard()); return; }
  if (admin) {
    if (m.reply_to_message) { await adminReply(m); return; }
    if (raw === "主菜单" || raw === "我的" || raw === "设置") { await routeMenu(m, admin); return; }
    await adminHome(chat); return;
  }
  if (raw === "主菜单" || raw === "我的" || raw === "设置") { await routeMenu(m, false); return; }
  const state = await getState(uid);
  if (state?.mode === "submitting") { await collectSubmission(m, state); return; }
  if (state?.mode === "search") { await clearState(uid); await search(chat, raw, uid); return; }
  await relayToAdmin(m);
}

function isAdmin(uid:number) { return ADMIN_ID > 0 && uid === ADMIN_ID; }
function mainKeyboard() { return { keyboard:[[{text:"我的"},{text:"设置"},{text:"主菜单"}]], resize_keyboard:true, is_persistent:true }; }
function homeMarkup(admin:boolean) {
  const rows:any[] = [[{text:"✉️ 投稿作品",callback_data:"menu:submit"},{text:"🔎 发现作品",callback_data:"menu:search"}],[{text:"🧩 UI 快速接入",callback_data:"menu:integrate"},{text:"⭐ 支持宫水",callback_data:"menu:donate"}],[{text:"❔ 使用帮助",callback_data:"menu:help"}]];
  if(admin) rows.push([{text:"🛠 管理中心",callback_data:"admin:home"}]);
  return {inline_keyboard:rows};
}
async function home(chat:number, admin:boolean) {
  const title = admin ? "宫水 · 管理员工作台" : "宫水 · 作品助手";
  const body = admin ? "欢迎回来。这里可以管理投稿、回复用户，也可以像普通用户一样使用作品功能。" : "这里可以发现宫水的 UI 作品、提交投稿、获取接入代码，也可以直接联系宫水。";
  await send(chat, `${title}\n\n${body}\n\n选择你要进行的操作：`, mainKeyboard(), homeMarkup(admin));
}
async function routeMenu(m:any, admin:boolean) {
  const text=String(m.text||"");
  if(text==="主菜单") await home(m.chat.id,admin);
  else if(text==="我的") await myPage(m.chat.id,Number(m.from.id));
  else await settings(m.chat.id,Number(m.from.id));
}
async function myPage(chat:number,uid:number) {
  const {count:stars}=await supabase.from("gs0z1_favorites").select("*",{count:"exact",head:true}).eq("user_id",uid);
  const {count:subs}=await supabase.from("gs0z1_submissions").select("*",{count:"exact",head:true}).eq("user_id",uid);
  const {data:u}=await supabase.from("gs0z1_bot_users").select("language").eq("user_id",uid).maybeSingle();
  await send(chat,`👤 我的\n\n收藏作品：${stars??0}\n投稿记录：${subs??0}\n当前语言：${u?.language==="en"?"English":"简体中文"}`,mainKeyboard(),{inline_keyboard:[[{text:"我的收藏",callback_data:"my:favorites"},{text:"最近浏览",callback_data:"my:recent"}],[{text:"投稿记录",callback_data:"my:submissions"}]]});
}
async function settings(chat:number,uid:number) {
  const {data:u}=await supabase.from("gs0z1_bot_users").select("language,notifications_enabled").eq("user_id",uid).maybeSingle();
  await send(chat,`⚙️ 设置\n\n语言：${u?.language==="en"?"English":"简体中文"}\n投稿及私信通知：${u?.notifications_enabled===false?"关闭":"开启"}`,mainKeyboard(),{inline_keyboard:[[{text:"简体中文",callback_data:"settings:lang:zh"},{text:"English",callback_data:"settings:lang:en"}],[{text:u?.notifications_enabled===false?"开启通知":"关闭通知",callback_data:"settings:notifications"}]]});
}
async function adminHome(chat:number) {
  const {count}=await supabase.from("gs0z1_submissions").select("*",{count:"exact",head:true}).eq("status","pending");
  await send(chat,`🛠 管理中心\n\n待审核投稿：${count??0}\n\n用户私信会直接转发到这里。直接回复转发的消息即可回复用户。`,mainKeyboard(),{inline_keyboard:[[{text:"待审核投稿",callback_data:"admin:queue"}],[{text:"打开主菜单",callback_data:"menu:home"}]]});
}
async function onCallback(q:any) {
  const uid=Number(q.from?.id),chat=Number(q.message?.chat?.id),data=String(q.data||"");
  await tg("answerCallbackQuery",{callback_query_id:q.id});
  if(data==="menu:home"){await home(chat,isAdmin(uid));return;}
  if(data==="menu:submit"){await startSubmission(chat,uid);return;}
  if(data==="menu:search"){await setState(uid,{mode:"search"});await send(chat,"发送你想找的作品关键词。也可以使用 /search 关键词。",mainKeyboard());return;}
  if(data==="menu:integrate"){await send(chat,"宫水的部分 UI 作品支持快速接入。打开作品后，找到「快速接入」区域，复制提供的两行代码即可。\n\n作品与接入说明：https://xn--3bts89a.com",mainKeyboard());return;}
  if(data==="menu:donate"){await donateMenu(chat);return;}
  if(data==="menu:help"){await send(chat,"使用说明\n\n• 投稿：提交作品素材，确认后进入人工审核。\n• 搜索：输入关键词查找频道作品。\n• 我的：查看收藏和投稿记录。\n• 联系：直接给机器人发送消息，宫水会收到。\n\n请勿发送广告、违法内容或无关文件。",mainKeyboard());return;}
  if(data==="admin:home" && isAdmin(uid)){await adminHome(chat);return;}
  if(data==="admin:queue" && isAdmin(uid)){await adminQueue(chat);return;}
  if(data.startsWith("review:") && isAdmin(uid)){const [,action,id]=data.split(":");await reviewSubmission(chat,uid,action,id);return;}
  if(data.startsWith("settings:lang:")){const lang=data.split(":")[2];await supabase.from("gs0z1_bot_users").update({language:lang}).eq("user_id",uid);await settings(chat,uid);return;}
  if(data==="settings:notifications"){const {data:u}=await supabase.from("gs0z1_bot_users").select("notifications_enabled").eq("user_id",uid).maybeSingle();await supabase.from("gs0z1_bot_users").update({notifications_enabled:u?.notifications_enabled===false}).eq("user_id",uid);await settings(chat,uid);return;}
  if(data==="my:favorites"){const {data}=await supabase.from("gs0z1_favorites").select("message_id,gs0z1_channel_posts(body,link)").eq("user_id",uid).order("created_at",{ascending:false}).limit(20);const lines=(data||[]).map((x:any)=>`• ${titleOf(x.gs0z1_channel_posts?.body||"作品")}\n${x.gs0z1_channel_posts?.link||""}`);await send(chat,lines.join("\n\n")||"还没有收藏作品。",mainKeyboard());return;}
  if(data==="my:recent"){const {data}=await supabase.from("gs0z1_recent_views").select("message_id,gs0z1_channel_posts(body,link)").eq("user_id",uid).order("last_viewed_at",{ascending:false}).limit(20);const lines=(data||[]).map((x:any)=>`• ${titleOf(x.gs0z1_channel_posts?.body||"作品")}\n${x.gs0z1_channel_posts?.link||""}`);await send(chat,lines.join("\n\n")||"还没有浏览记录。",mainKeyboard());return;}
  if(data==="my:submissions"){const {data}=await supabase.from("gs0z1_submissions").select("id,status,created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(10);await send(chat,(data||[]).map((x:any)=>`投稿 ${x.id.slice(0,8)} · ${statusLabel(x.status)}`).join("\n")||"还没有投稿记录。",mainKeyboard());return;}
  if(data.startsWith("fav:")){const id=Number(data.slice(4));const {data:existing}=await supabase.from("gs0z1_favorites").select("id").eq("user_id",uid).eq("message_id",id).maybeSingle();if(existing)await supabase.from("gs0z1_favorites").delete().eq("id",existing.id);else await supabase.from("gs0z1_favorites").insert({user_id:uid,message_id:id});await tg("answerCallbackQuery",{callback_query_id:q.id,text:existing?"已取消收藏":"已收藏"});return;}
  if(data.startsWith("donate:")){const amount=Number(data.split(":")[1]);if(![10,50,100,500].includes(amount))return;const payload=`gongshui:${uid}:${amount}:${crypto.randomUUID()}`;await tg("sendInvoice",{chat_id:chat,title:"支持宫水",description:`感谢支持宫水！${amount} Telegram Stars`,payload,currency:"XTR",prices:[{label:"支持宫水",amount}],provider_token:""});return;}
  if(data==="submit:finish"){await finishSubmission(chat,uid);return;}
  if(data==="submit:cancel"){await clearState(uid);await send(chat,"已取消投稿。",mainKeyboard());return;}
  if(data==="submit:more"){await send(chat,"继续发送图片、视频、文字介绍或链接。素材收齐后点击「提交审核」。",mainKeyboard(),submissionKeyboard());return;}
}
async function startSubmission(chat:number,uid:number){if(!ADMIN_ID){await send(chat,"投稿入口正在完成管理员配置，暂时无法接收投稿，请稍后再试。",mainKeyboard());return;}await setState(uid,{mode:"submitting",media:[],text:[]});await send(chat,"✉️ 投稿中心\n\n请把作品介绍、图片、演示视频、GitHub 或网页链接发送给我，可以分多条发送。\n\n至少需要一项有效内容。请勿发送广告、侵权或无关内容。素材收齐后点击「提交审核」。审核通过后才会发布到频道。\n\n发送 /cancel 可随时退出。",mainKeyboard(),submissionKeyboard());}
function submissionKeyboard(){return {inline_keyboard:[[{text:"提交审核",callback_data:"submit:finish"},{text:"继续补充",callback_data:"submit:more"}],[{text:"取消投稿",callback_data:"submit:cancel"}]]};}
async function collectSubmission(m:any,state:any){const media=incomingMedia(m);state.media=[...(state.media||[]),...media].slice(0,10);const text=String(m.text??m.caption??"").trim();if(text&&!text.startsWith("/"))state.text=[...(state.text||[]),text].slice(-12);await setState(Number(m.from.id),state);await send(m.chat.id,`已收到这部分素材。\n图片/视频/文件：${state.media.length} 个\n文字内容：${state.text.length} 段\n\n还可以继续发送，完成后提交审核。`,mainKeyboard(),submissionKeyboard());}
function incomingMedia(m:any){if(m.photo?.length)return [{type:"photo",file_id:m.photo.at(-1).file_id}];if(m.video)return [{type:"video",file_id:m.video.file_id}];if(m.animation)return [{type:"animation",file_id:m.animation.file_id}];if(m.document)return [{type:"document",file_id:m.document.file_id}];return [];}
async function finishSubmission(chat:number,uid:number){const state=await getState(uid);if(state?.mode!=="submitting"){await send(chat,"当前没有进行中的投稿。",mainKeyboard());return;}const text=(state.text||[]).join("\n\n");if(!text&&!state.media?.length){await send(chat,"投稿内容不能为空。请至少发送一段介绍、一个链接、图片或视频。",mainKeyboard(),submissionKeyboard());return;}const {data,error}=await supabase.from("gs0z1_submissions").insert({user_id:uid,chat_id:chat,payload:{text,media:state.media||[]},status:"pending"}).select("id").single();if(error)throw error;await clearState(uid);await send(chat,"投稿已提交，正在等待宫水审核。审核通过后会自动发布到频道，你会收到结果通知。",mainKeyboard());await notifyAdminSubmission(data.id,uid,state,text);}
async function notifyAdminSubmission(id:string,uid:number,state:any,text:string){if(!ADMIN_ID)return;const {data:user}=await supabase.from("gs0z1_bot_users").select("username,first_name").eq("user_id",uid).maybeSingle();const caption=`📥 新投稿待审核\n投稿编号：${id}\n投稿人：${user?.first_name||"用户"} ${user?.username?"@"+user.username:""}\n用户 ID：${uid}\n素材：${state.media?.length||0} 个\n\n${text.slice(0,2500)||"（无文字介绍）"}`;const first=await tg("sendMessage",{chat_id:ADMIN_ID,text:caption,reply_markup:{inline_keyboard:[[{text:"通过并发布",callback_data:`review:approve:${id}`},{text:"拒绝",callback_data:`review:reject:${id}`}]]}});if(state.media?.length){for(const item of state.media){const method=item.type==="photo"?"sendPhoto":item.type==="video"?"sendVideo":item.type==="animation"?"sendAnimation":"sendDocument";const key=item.type;await tg(method,{chat_id:ADMIN_ID,[key]:item.file_id});}}await supabase.from("gs0z1_submissions").update({admin_message_id:first.result?.message_id??null}).eq("id",id);}
async function adminQueue(chat:number){const {data}=await supabase.from("gs0z1_submissions").select("id,user_id,created_at,payload").eq("status","pending").order("created_at",{ascending:true}).limit(10);if(!data?.length){await send(chat,"目前没有待审核投稿。",mainKeyboard());return;}for(const x of data){const t=x.payload?.text||"（无文字介绍）";await send(chat,`投稿 ${x.id}\n用户：${x.user_id}\n${t.slice(0,1200)}`,mainKeyboard(),{inline_keyboard:[[{text:"通过并发布",callback_data:`review:approve:${x.id}`},{text:"拒绝",callback_data:`review:reject:${x.id}`}]]});}}
async function reviewSubmission(chat:number,admin:number,action:string,id:string){const {data:s}=await supabase.from("gs0z1_submissions").select("*").eq("id",id).maybeSingle();if(!s||s.status!=="pending"){await send(chat,"这条投稿不存在或已经处理。",mainKeyboard());return;}if(action==="reject"){await supabase.from("gs0z1_submissions").update({status:"rejected",reviewed_at:new Date().toISOString(),reviewed_by:admin}).eq("id",id);await send(s.chat_id,"你的投稿未通过审核。感谢参与，欢迎修改后重新投稿。",mainKeyboard());await send(chat,"已拒绝该投稿。",mainKeyboard());return;}if(action!=="approve")return;const p=s.payload||{},media=(p.media||[]).slice(0,10);let messageId:number|null=null;if(media.length){for(let i=0;i<media.length;i++){const item=media[i];const method=item.type==="photo"?"sendPhoto":item.type==="video"?"sendVideo":item.type==="animation"?"sendAnimation":"sendDocument";const key=item.type==="animation"?"animation":item.type;const payload:any={chat_id:"@"+CHANNEL,[key]:item.file_id};if(i===0&&p.text)payload.caption=p.text.slice(0,900);const result=await tg(method,payload);if(i===0)messageId=result.result?.message_id??null;}}else{const result=await tg("sendMessage",{chat_id:"@"+CHANNEL,text:p.text,disable_web_page_preview:false});messageId=result.result?.message_id??null;}const {error}=await supabase.from("gs0z1_submissions").update({status:"published",reviewed_at:new Date().toISOString(),reviewed_by:admin,published_message_id:messageId}).eq("id",id);if(error)throw error;await send(s.chat_id,messageId?`投稿审核通过，已发布到频道：\nhttps://t.me/${CHANNEL}/${messageId}`:"投稿审核通过，已发布到频道。",mainKeyboard());await send(chat,"审核通过，已发布到频道。",mainKeyboard());}
async function relayToAdmin(m:any){if(!ADMIN_ID){await send(m.chat.id,"当前私信通道尚未完成管理员配置，请稍后再试。",mainKeyboard());return;}const result=await tg("forwardMessage",{chat_id:ADMIN_ID,from_chat_id:m.chat.id,message_id:m.message_id});if(result.ok&&result.result?.message_id){await supabase.from("gs0z1_message_links").insert({admin_message_id:result.result.message_id,user_id:m.from.id,user_chat_id:m.chat.id,source_message_id:m.message_id});}await send(m.chat.id,"消息已转交宫水。你可以继续发送文字、图片或视频。",mainKeyboard());}
async function adminReply(m:any){const {data:link}=await supabase.from("gs0z1_message_links").select("user_chat_id,user_id").eq("admin_message_id",m.reply_to_message.message_id).maybeSingle();if(!link){await send(m.chat.id,"没有找到这条消息对应的用户。请直接回复机器人转发给你的用户消息。",mainKeyboard());return;}const result=await tg("copyMessage",{chat_id:link.user_chat_id,from_chat_id:m.chat.id,message_id:m.message_id});if(result.ok)await send(m.chat.id,"已回复用户。",mainKeyboard());}
async function search(chat:number,q:string,uid?:number){if(!q){await send(chat,"发送你想找的作品关键词，例如：玻璃、昼夜切换、卡片动画。",mainKeyboard());return;}const {posts,total}=await searchPosts(q,0);if(!posts.length){await send(chat,"没有找到相关作品。试试更短的关键词或作品标签。",mainKeyboard());return;}if(uid)await trackViews(uid,posts);for(const p of posts){await send(chat,`🔎 ${titleOf(p.body)}\n\n${excerpt(p.body,q,220)}\n\n${p.link}`,mainKeyboard(),{inline_keyboard:[[{text:"收藏作品",callback_data:`fav:${p.message_id}`},{text:"查看频道原文",url:p.link}]]});}await send(chat,`共找到 ${total} 条相关作品。`,mainKeyboard());}
async function onInline(q:any){const term=String(q.query||"").trim();if(!term){await tg("answerInlineQuery",{inline_query_id:q.id,results:[],cache_time:2});return;}const {posts}=await searchPosts(term,0,10);if(q.from?.id)await trackViews(Number(q.from.id),posts);const results=posts.map((p:any)=>({type:"article",id:String(p.message_id),title:titleOf(p.body),description:excerpt(p.body,term),input_message_content:{message_text:`🔎 ${escapeHtml(titleOf(p.body))}\n\n${escapeHtml(excerpt(p.body,term,450))}\n\n${p.link}`},reply_markup:{inline_keyboard:[[{text:"查看频道原文",url:p.link}]]}}));await tg("answerInlineQuery",{inline_query_id:q.id,results,cache_time:3,is_personal:true});}
async function donateMenu(chat:number){await send(chat,`⭐ 支持宫水\n\nTelegram Stars：选择金额即可安全完成打赏。\n\nUSDT（TRC20）：${WALLET}\n网络：TRON / TRC20\n请务必选择 TRC20 网络，转账后可将交易哈希发送给宫水核对。不要向任何人提供私钥或助记词。\n\n感谢你的支持！`,mainKeyboard(),{inline_keyboard:[[{text:"⭐ 10 Stars",callback_data:"donate:10"},{text:"⭐ 50 Stars",callback_data:"donate:50"}],[{text:"⭐ 100 Stars",callback_data:"donate:100"},{text:"⭐ 500 Stars",callback_data:"donate:500"}]]});}
async function answerPreCheckout(q:any){const valid=String(q.invoice_payload||"").startsWith("gongshui:")&&q.currency==="XTR"&&Number(q.total_amount)>0;await tg("answerPreCheckoutQuery",{pre_checkout_query_id:q.id,ok:valid,error_message:valid?undefined:"This payment is invalid. Please try again."});}
async function onSuccessfulPayment(m:any){const p=m.successful_payment;const {error}=await supabase.from("gs0z1_donations").insert({user_id:m.from.id,chat_id:m.chat.id,currency:p.currency,total_amount:p.total_amount,telegram_charge_id:p.telegram_payment_charge_id,provider_charge_id:p.provider_payment_charge_id,payload:p.invoice_payload});if(error)throw error;await send(m.chat.id,"感谢你支持宫水！Stars 已收到。",mainKeyboard());}
async function onChannelPost(p:any){if(p.chat?.username?.toLowerCase()===CHANNEL)await savePost({message_id:p.message_id,text:String(p.text??p.caption??""),date:p.date});}
async function savePost(p:any){const body=p.text.trim().slice(0,30000);if(!body)return;const tags=[...new Set((body.match(/#[\p{L}\p{N}_]+/gu)||[]).map((x:string)=>x.slice(1)))];const {error}=await supabase.from(TABLE).upsert({message_id:p.message_id,body,posted_at:new Date(p.date*1000).toISOString(),link:`https://t.me/${CHANNEL}/${p.message_id}`,tags,updated_at:new Date().toISOString()},{onConflict:"message_id"});if(error)throw error;}
async function searchPosts(query:string,offset=0,limit=PAGE){
  const q=query.trim();
  const dictionary=["液态玻璃","毛玻璃","玻璃","昼夜切换","昼夜","白天","夜晚","卡片","轨道","陀螺仪","倾斜","动画","像素","粒子","按钮","菜单","天气","音乐","3D","UI"];
  const matched=dictionary.filter(term=>q.toLowerCase().includes(term.toLowerCase()));
  const queries=[...new Set([q,...matched])].slice(0,5);
  const responses=await Promise.all(queries.map(async term=>{const {data,error}=await supabase.rpc("gs0z1_search_posts",{p_query:term,p_limit:Math.max(limit,10),p_offset:0});if(error)throw error;return {term,posts:data?.posts??[],total:Number(data?.total??0)};}));
  const ranked=new Map<number,{post:any;score:number}>();
  for(const response of responses)for(const post of response.posts){const id=Number(post.message_id);const old=ranked.get(id);ranked.set(id,{post,score:(old?.score??0)+1});}
  const all=[...ranked.values()].sort((a,b)=>b.score-a.score||String(b.post.posted_at).localeCompare(String(a.post.posted_at)));
  return {posts:all.slice(offset,offset+limit).map(x=>x.post),total:Math.max(all.length,...responses.map(x=>x.total))};
}
async function trackViews(uid:number,posts:any[]){for(const post of posts){await supabase.from("gs0z1_recent_views").upsert({user_id:uid,message_id:post.message_id,last_viewed_at:new Date().toISOString()},{onConflict:"user_id,message_id"});}}
async function setState(uid:number,state:any){const {error}=await supabase.from("gs0z1_bot_states").upsert({user_id:uid,state,updated_at:new Date().toISOString()},{onConflict:"user_id"});if(error)throw error;}
async function getState(uid:number){const {data,error}=await supabase.from("gs0z1_bot_states").select("state").eq("user_id",uid).maybeSingle();if(error)throw error;return data?.state??null;}
async function clearState(uid:number){await supabase.from("gs0z1_bot_states").delete().eq("user_id",uid);}
async function tg(method:string,payload:any){const r=await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});const data=await r.json();if(!r.ok||!data.ok)throw new Error(`Telegram ${method}: ${JSON.stringify(data)}`);return data;}
async function send(chat:number|string,text:string,reply:any=mainKeyboard(),inline?:any){return tg("sendMessage",{chat_id:chat,text,disable_web_page_preview:true,reply_markup:inline?inline:reply});}
function statusLabel(s:string){return s==="pending"?"审核中":s==="published"?"已发布":"未通过";}
function titleOf(s:string){return s.split(/\r?\n/).map((x:string)=>x.trim()).find(Boolean)?.slice(0,90)||"无标题作品";}
function excerpt(s:string,q:string,max=160){const clean=s.replace(/\s+/g," ").trim();const term=q.split(/[\s，,。.!！?？、;；]+/).find((x:string)=>x.length>1);const at=term?clean.toLowerCase().indexOf(term.toLowerCase()):-1;const start=at>45?at-45:0;return (start?"…":"")+clean.slice(start,start+max)+(clean.length>start+max?"…":"");}
function escapeHtml(s:string){return s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");}
function json(v:any,status=200){return new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json; charset=utf-8"}});}
