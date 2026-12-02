chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "DISCORD_DM_NOTIFY") return false;

  const botToken = String(msg.botToken || "").trim();
  const targetUserId = String(msg.targetUserId || "").trim();
  const webhookUrl = String(msg.webhookUrl || "").trim();
  const payload = msg.payload || {};

  if (botToken && targetUserId) {
    // 1. Tenta enviar pelo Bot Bridge local (http://127.0.0.1:3847/dm) para evitar bloqueio 40333 do navegador
    const targetBridgeUrl = String(msg.bridgeUrl || "").trim() || "http://127.0.0.1:3847/dm";
    fetch(targetBridgeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ botToken, targetUserId, payload })
    })
      .then(async (bridgeRes) => {
        if (bridgeRes.ok) {
          const bridgeJson = await bridgeRes.json().catch(() => ({}));
          if (bridgeJson && bridgeJson.ok) {
            sendResponse({ ok: true, mode: "dm" });
            return;
          }
        }
        throw new Error("Bridge indisponivel");
      })
      .catch(() => {
        // 2. Fallback direto na API REST do Discord caso o bridge local nao esteja rodando
        const cleanToken = botToken.replace(/^Bot\s+/i, "");
        fetch("https://discord.com/api/v10/users/@me/channels", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bot ${cleanToken}`
          },
          body: JSON.stringify({ recipient_id: targetUserId })
        })
          .then(async (dmRes) => {
            if (!dmRes.ok) {
              const errTxt = await dmRes.text().catch(() => "");
              sendResponse({ ok: false, error: `Falha ao abrir DM (${dmRes.status}): ${errTxt.slice(0, 120)}` });
              return null;
            }
            return dmRes.json();
          })
          .then((dmChannel) => {
            if (!dmChannel || !dmChannel.id) return;
            return fetch(`https://discord.com/api/v10/channels/${dmChannel.id}/messages`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bot ${cleanToken}`
              },
              body: JSON.stringify({ content: payload.content || "" })
            });
          })
          .then(async (msgRes) => {
            if (!msgRes) return;
            if (!msgRes.ok) {
              const errTxt = await msgRes.text().catch(() => "");
              sendResponse({ ok: false, error: `Falha ao enviar DM (${msgRes.status}): ${errTxt.slice(0, 120)}` });
              return;
            }
            sendResponse({ ok: true, mode: "dm" });
          })
          .catch((err) => {
            sendResponse({ ok: false, error: err?.message || "Erro de rede ao enviar DM no Discord." });
          });
      });

    return true;
  }

  if (webhookUrl && /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl)) {
    fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then(async (res) => {
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          sendResponse({ ok: false, error: `Discord retornou ${res.status}: ${txt.slice(0, 120)}` });
          return;
        }
        sendResponse({ ok: true, mode: "webhook" });
      })
      .catch((err) => {
        sendResponse({ ok: false, error: err?.message || "Falha de rede ao enviar ao Discord." });
      });
    return true;
  }

  sendResponse({ ok: false, error: "Configure Bot Token + Seu ID de Usuário para DM (ou Webhook)." });
  return false;
});
