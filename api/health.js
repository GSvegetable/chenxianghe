const TARGET = "https://izvdwjqixnhsxskjsolq.supabase.co/functions/v1/gs0z1-channel-search";

module.exports = async (_req, res) => {
  try {
    const upstream = await fetch(TARGET);
    const body = await upstream.text();
    res.status(upstream.status).setHeader("content-type", upstream.headers.get("content-type") || "application/json").send(body);
  } catch (error) {
    console.error("Health proxy failed", error);
    res.status(502).json({ ok: false, error: "Upstream unavailable" });
  }
};
