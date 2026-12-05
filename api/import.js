const TARGET = "https://izvdwjqixnhsxskjsolq.supabase.co/functions/v1/gs0z1-channel-search/import";

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("Method not allowed");
  try {
    const upstream = await fetch(TARGET, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: req.headers.authorization || "",
      },
      body: JSON.stringify(req.body ?? {}),
    });
    const body = await upstream.text();
    res.status(upstream.status).setHeader("content-type", upstream.headers.get("content-type") || "text/plain").send(body);
  } catch (error) {
    console.error("Import proxy failed", error);
    res.status(502).json({ ok: false, error: "Upstream unavailable" });
  }
};
