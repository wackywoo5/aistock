export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const { stock, key } = req.body;
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: "You are an AI stock analyst." },
          { role: "user", content: `Analyze ${stock} for investment potential.` },
        ],
      }),
    });
    const data = await response.json();
    res.status(200).json({ analysis: data.choices?.[0]?.message?.content || "No response." });
  } catch (e) {
    res.status(500).json({ error: "Proxy failed" });
  }
}
