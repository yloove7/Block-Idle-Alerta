// cloud-bot-server.js
// Hospede este arquivo num servico gratuito na nuvem (Render, Railway, etc.) ou VPS.
// A extensao envia POST para https://SEU-BOT.onrender.com/dm sem precisar de CMD aberto no seu PC.

const http = require("http");

const PORT = process.env.PORT || 3000;
const DEFAULT_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || "";
const DEFAULT_USER_ID = process.env.DISCORD_USER_ID || "";
const BRIDGE_SECRET = process.env.BRIDGE_SECRET || "";

async function sendDiscordDm({ botToken, targetUserId, content }) {
  const cleanToken = String(botToken || DEFAULT_BOT_TOKEN || "").trim().replace(/^Bot\s+/i, "");
  const userId = String(targetUserId || DEFAULT_USER_ID || "").trim();
  if (!cleanToken || !userId) {
    throw new Error("Bot token e targetUserId sao obrigatorios.");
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
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Secret");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "idledeck-cloud-bot" }));
    return;
  }

  if (req.method !== "POST" || req.url !== "/dm") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Not found" }));
    return;
  }

  if (BRIDGE_SECRET) {
    const provided = String(req.headers["x-bridge-secret"] || "").trim();
    if (provided !== BRIDGE_SECRET) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "Nao autorizado" }));
      return;
    }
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
      res.end(JSON.stringify({ ok: true, mode: "cloud-bot-dm" }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: err?.message || "Erro no servidor do bot" }));
    }
  });
});

server.listen(PORT, () => {
  console.log(`[IdleDeck Cloud Bot] Rodando na porta ${PORT}`);
});
