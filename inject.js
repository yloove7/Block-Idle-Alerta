(function () {
  if (window.__IDLEDECK_INJECTED__) return;
  window.__IDLEDECK_INJECTED__ = true;

  let lastApiBase = "";
  let lastEstadoUrl = "";
  let lastManualEmitMs = 0;

  function rememberEndpoint(url) {
    if (!url || typeof url !== "string") return;
    try {
      const parsedUrl = new URL(url, window.location.origin);
      if (parsedUrl.origin === window.location.origin) {
        if (parsedUrl.pathname.includes("/api/estado")) {
          lastEstadoUrl = parsedUrl.href;
          const idx = parsedUrl.pathname.indexOf("/api/");
          if (idx >= 0) {
            lastApiBase = parsedUrl.origin + parsedUrl.pathname.slice(0, idx + 4);
          }
        } else if (parsedUrl.pathname.includes("/api/")) {
          const idx = parsedUrl.pathname.indexOf("/api/");
          lastApiBase = parsedUrl.origin + parsedUrl.pathname.slice(0, idx + 4);
        }
      }
    } catch (_) {}
  }

  function emitPayload(payload, sourceType, confirmed = true, endpoint = "", meta = null) {
    window.postMessage({
      source: "BLOCKIDLE_NET_EVENT",
      sourceType,
      confirmed,
      endpoint,
      meta,
      timestamp: performance.now(),
      receivedAt: Date.now(),
      payload
    }, "*");
  }

  function emitCraftResult(requestId, ok, status, message, payload = null, craftedQty = 0) {
    window.postMessage({
      source: "BLOCKIDLE_CRAFT_RESULT",
      requestId,
      ok,
      status,
      message,
      craftedQty,
      payload,
      receivedAt: Date.now()
    }, "*");
  }

  function emitManualCraftNotice(itemHint, amountHint = 0, sourceLabel = "manual") {
    const now = Date.now();
    if (now - lastManualEmitMs < 600) return;
    lastManualEmitMs = now;
    window.postMessage({
      source: "BLOCKIDLE_MANUAL_CRAFT_DETECTED",
      itemHint,
      amountHint,
      sourceLabel,
      receivedAt: now
    }, "*");
  }

  function processResponseText(url, txt, reqBodyStr = "") {
    rememberEndpoint(url);
    if (!txt || typeof txt !== "string") return;
    const isAccountState = url.includes("/api/estado") && !url.includes("/api/estado/");
    const isCraftOrAction = /\/api\/(tumba|combate|luta|onda|catacumba|kuudra|drag|acao|atacar|craft|craftar|forja|compactar)/i.test(url)
      || /receita|craft|compact|forja/i.test(reqBodyStr || "");
    if (!isAccountState && !isCraftOrAction) return;

    let craftMeta = null;
    if (/craft|compact|forja/i.test(url) || /receita|craft|compact|forja/i.test(reqBodyStr || "")) {
      let parsedBody = null;
      try { parsedBody = JSON.parse(reqBodyStr); } catch (_) {}
      const rawItem = parsedBody?.receita || parsedBody?.item || parsedBody?.id || url;
      const rawQty = Number(parsedBody?.vezes || parsedBody?.quantidade || parsedBody?.qtd || parsedBody?.amount || 0) || 0;
      craftMeta = { isCraft: true, rawItem: String(rawItem || ""), rawQty };
    }

    try {
      const parsed = JSON.parse(txt);
      if (parsed && parsed.erro) return;

      // Se houver evento de craft nativo no retorno (ex: manual no jogo), avisa o HUD
      if (Array.isArray(parsed?.eventos)) {
        for (const ev of parsed.eventos) {
          if (ev && ev.t === "craftou" && ev.ok !== false && ev.receita) {
            emitManualCraftNotice(ev.receita, Number(ev.vezes) || 1, "api-evento");
          }
        }
      }

      const stateObj = parsed?.estado || parsed;
      if (stateObj && typeof stateObj === "object") {
        emitPayload(
          stateObj,
          isAccountState ? "ACCOUNT_ESTADO" : "COMBAT_ACTION",
          true,
          url,
          craftMeta
        );
      }
    } catch (_) {}
  }

  document.addEventListener("click", (ev) => {
    try {
      const target = ev.target && ev.target.closest ? ev.target.closest("button, [role='button'], .btn, .craft-btn") : null;
      if (!target) return;
      if (target.closest("#idledeck-hud") || target.id === "idledeck-side-tab") return;
      const txt = (target.innerText || target.textContent || "").trim().toLowerCase();
      const aria = (target.getAttribute("aria-label") || "").toLowerCase();
      const combined = `${txt} ${aria}`;
      if (/\b(craft|craftar|compact|compactar|forja|forjar|encantar)\b/i.test(combined)) {
        const hasMagma = combined.includes("magma");
        const hasBlaze = combined.includes("blaze");
        const itemHint = hasMagma ? "ench_magma_cream" : (hasBlaze ? "ench_blaze_rod" : "craft_item");
        emitManualCraftNotice(itemHint, 0, "clique-jogo");
      }
    } catch (_) {}
  }, true);

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
    const initObj = args[1] || (typeof args[0] === "object" ? args[0] : null);
    const bodyStr = typeof initObj?.body === "string" ? initObj.body : "";
    rememberEndpoint(url);
    const res = await origFetch.apply(this, args);
    try {
      const clone = res.clone();
      clone.text().then((txt) => processResponseText(url, txt, bodyStr)).catch(() => {});
    } catch (_) {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__idledeckUrl = typeof url === "string" ? url : "";
    rememberEndpoint(this.__idledeckUrl);
    return origOpen.apply(this, [method, url, ...rest]);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    const reqBody = typeof args[0] === "string" ? args[0] : "";
    this.addEventListener("load", function () {
      try {
        if (this.responseType === "" || this.responseType === "text") {
          processResponseText(this.__idledeckUrl || "", this.responseText, reqBody);
        }
      } catch (_) {}
    });
    return origSend.apply(this, args);
  };

  async function tryServerCraft(itemId, amount) {
    const apiBase = lastApiBase || `${window.location.origin}/api`;
    const qty = Math.max(1, Math.floor(Number(amount) || 1));
    const endpoint = `${apiBase}/craftar`;
    const bodyObj = { receita: itemId, vezes: qty };

    try {
      const resp = await origFetch.call(window, endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(bodyObj)
      });

      const txt = await resp.text();
      let parsed = null;
      try { parsed = JSON.parse(txt); } catch (_) {}

      if (!resp.ok || parsed?.erro) {
        return {
          ok: false,
          status: resp.status,
          message: parsed?.erro || `Falha no craft (${resp.status})`,
          payload: parsed || null,
          craftedQty: 0
        };
      }

      if (parsed?.estado && typeof parsed.estado === "object") {
        emitPayload(parsed.estado, "ACCOUNT_ESTADO", true, endpoint, {
          isCraft: true,
          rawItem: itemId,
          rawQty: qty
        });
      }

      const evCraft = Array.isArray(parsed?.eventos)
        ? parsed.eventos.find((e) => e?.t === "craftou" && e?.ok !== false)
        : null;
      const finalQty = Number(evCraft?.vezes) || qty;

      return {
        ok: true,
        status: resp.status,
        message: `Craftado com sucesso (${finalQty}x ${evCraft?.receita || itemId})`,
        payload: parsed?.estado || parsed || null,
        craftedQty: finalQty
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        message: err?.message || "Erro de conexão ao enviar craft",
        payload: null,
        craftedQty: 0
      };
    }
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== "BLOCKIDLE_EXECUTE_CRAFT") return;
    const { requestId, itemId, amount } = event.data;
    const result = await tryServerCraft(itemId, amount);
    emitCraftResult(requestId, result.ok, result.status, result.message, result.payload, result.craftedQty);
  });
})();
