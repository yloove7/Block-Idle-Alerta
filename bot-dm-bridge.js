// bot-dm-bridge.js
// Rode localmente no seu PC com Node.js (ex: `node bot-dm-bridge.js`)
// Ele recebe os alertas da extensao IdleDeck e envia a DM direta para voce via API do Discord sem bloqueio 40333.

const http = require("http");

const PORT = 3847;

async function sendDiscordDm({ botToken, targetUserId, content }) {
  const cleanToken = String(botToken || "").trim().replace(/^Bot\s+/i, "");
  const userId = String(targetUserId || "").trim();
  if (!cleanToken || !userId) {
    throw new Error("botToken e targetUserId sao obrigatorios.");
  }

  const dmChannelRes = await fetch("https://discord.com/api/v10/users/@me/channels", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bot ${cleanToken}`
    },
    body: JSON.stringify({ recipient_id: userId })
  });

  if (!dmChannelRes.ok) {
    const errTxt = await dmChannelRes.text().catch(() => "");
    throw new Error(`Falha ao abrir DM (${dmChannelRes.status}): ${errTxt}`);
  }

  const dmChannel = await dmChannelRes.json();
  const sendRes = await fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bot ${cleanToken}`
    },
    body: JSON.stringify({ content: String(content || "") })
  });

  if (!sendRes.ok) {
    const errTxt = await sendRes.text().catch(() => "");
    throw new Error(`Falha ao enviar mensagem na DM (${sendRes.status}): ${errTxt}`);
  }
}

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== "POST" || req.url !== "/dm") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
    return;
  }

  let body = "";
  req.on("data", (chunk) => { body += chunk; });
  req.on("end", async () => {
    try {
      const data = JSON.parse(body || "{}");
      await sendDiscordDm({
        botToken: data.botToken,
        targetUserId: data.targetUserId,
        content: data.payload?.content || data.content || ""
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, mode: "bot-bridge-dm" }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: err?.message || "Erro interno no bridge" }));
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[IdleDeck Bot Bridge] Ouvindo em http://127.0.0.1:${PORT}/dm`);
});
