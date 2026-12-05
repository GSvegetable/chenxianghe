const TARGET = "https://izvdwjqixnhsxskjsolq.supabase.co/functions/v1/gs0z1-channel-search";

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("Method not allowed");
  try {
    const upstream = await fetch(TARGET, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": req.headers["x-telegram-bot-api-secret-token"] || "",
      },
      body: JSON.stringify(req.body ?? {}),
    });
    const body = await upstream.text();
    res.status(upstream.status).setHeader("content-type", upstream.headers.get("content-type") || "text/plain").send(body);
  } catch (error) {
    console.error("Webhook proxy failed", error);
    res.status(502).json({ ok: false, error: "Upstream unavailable" });
  }
};
