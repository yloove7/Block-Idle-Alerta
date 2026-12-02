const script = document.createElement("script");
script.src = chrome.runtime.getURL("inject.js");
(document.head || document.documentElement).appendChild(script);
script.onload = () => script.remove();

const engine = new ActivityEngine(renderHUD);
const inventoryScanner = new InventoryScanner(engine);
const locationTracker = new LocationTracker(engine);

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (event.data?.source !== "BLOCKIDLE_NET_EVENT") return;

  const { payload, sourceType } = event.data;
  if (!payload || typeof payload !== "object") return;

  if (sourceType === "ACCOUNT_ESTADO" && payload.id) {
    engine.ingestAccountState(payload);
    inventoryScanner.ingestAccountState(payload);
    renderHUD(engine);
    return;
  }

  if (sourceType === "COMBAT_ACTION") {
    const prevMagma = engine.getMetrics("Magma").totalItemQty;
    engine.ingestCombatAction(payload);
    const nextMagma = engine.getMetrics("Magma").totalItemQty;
    if (nextMagma > prevMagma) {
      inventoryScanner.recordConfirmedMagmaDelta(nextMagma - prevMagma);
    }
    renderHUD(engine);
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    if (typeof engine.checkMinuteInventoryChanges === "function") {
    engine.checkMinuteInventoryChanges(Date.now());
  }
  inventoryScanner.scanDomWaveAndInventory();
    renderHUD(engine);
  }
});

window.addEventListener("focus", () => {
  inventoryScanner.scanDomWaveAndInventory();
  renderHUD(engine);
});

setInterval(() => {
  if (typeof engine.checkMinuteInventoryChanges === "function") {
    engine.checkMinuteInventoryChanges(Date.now());
  }
  inventoryScanner.scanDomWaveAndInventory();
  engine.syncDomProfileStats(document);
  sendDiscordNotification(engine);
  renderHUD(engine);
}, 500);



const DISCORD_BOT_TOKEN_KEY = "idledeck_discord_bot_token_v1";
const DISCORD_USER_ID_KEY = "idledeck_discord_user_id_v1";
const DISCORD_BRIDGE_URL_KEY = "idledeck_discord_bridge_url_v1";
const DISCORD_WEBHOOK_STORAGE_KEY = "idledeck_discord_webhook_v1";

let discordBotToken = "";
let discordUserId = "";
let discordBridgeUrl = "";
let discordWebhookUrl = "";
let discordAlertStatus = "";
let lastDiscordAlertSignature = "";
let lastDiscordAlertSentMs = 0;

if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
  chrome.storage.local.get([DISCORD_BRIDGE_URL_KEY, DISCORD_BOT_TOKEN_KEY, DISCORD_USER_ID_KEY, DISCORD_WEBHOOK_STORAGE_KEY], (res) => {
    if (res) {
      if (typeof res[DISCORD_BOT_TOKEN_KEY] === "string") discordBotToken = res[DISCORD_BOT_TOKEN_KEY].trim();
      if (typeof res[DISCORD_USER_ID_KEY] === "string") discordUserId = res[DISCORD_USER_ID_KEY].trim();
      if (typeof res[DISCORD_BRIDGE_URL_KEY] === "string") discordBridgeUrl = res[DISCORD_BRIDGE_URL_KEY].trim();
      if (typeof res[DISCORD_WEBHOOK_STORAGE_KEY] === "string") discordWebhookUrl = res[DISCORD_WEBHOOK_STORAGE_KEY].trim();
    }
  });
}

function buildDiscordFullPayload(eng, reasonLabel = "Alerta de Estoque") {
  const info = typeof eng.getMagmaFullStatus === "function" ? eng.getMagmaFullStatus() : null;
  const g = info?.gifts || { vermelho: 0, verde: 0, branco: 0 };
  const charLabel = info?.characterName || "Gummy";
  const sackTxt = info
    ? `${info.sackRawQty.toLocaleString("pt-BR")}/${info.sackCap.toLocaleString("pt-BR")} (${info.sackFull ? "LOTADO" : "em andamento"})`
    : "—";
  const invTxt = info
    ? `${info.invMagmaItems.toLocaleString("pt-BR")}x Creme de Magma Enc. (${info.invFull ? "LOTADO" : "não lotado"})`
    : "—";

  const contentLines = [
    `🔥 **BlockIdle (${charLabel}) — ${reasonLabel}**`,
    `• **Saco do Nether (Creme de Magma):** ${sackTxt}`,
    `• **Inventário:** ${invTxt}`,
    `• **Baús (Magma Enc.):** ${(info?.bausMagmaEnc || 0).toLocaleString("pt-BR")}`,
    `🎁 **Presentes:** Vermelho: **${g.vermelho.toLocaleString("pt-BR")}** · Verde: **${g.verde.toLocaleString("pt-BR")}** · Branco: **${g.branco.toLocaleString("pt-BR")}**`
  ];

  return {
    username: "BlockIdle HUD",
    content: contentLines.join("\n")
  };
}

function sendDiscordNotification(eng, { force = false, reasonLabel = "Saco / Inventário Lotado" } = {}) {
  const token = (discordBotToken || "").trim();
  const userId = (discordUserId || "").trim();
  const webhook = (discordWebhookUrl || "").trim();

  if ((!token || !userId) && !webhook) {
    if (force) {
      discordAlertStatus = "Preencha Bot Token + Seu ID de Usuário (para DM).";
    }
    return;
  }

  const info = typeof eng.getMagmaFullStatus === "function" ? eng.getMagmaFullStatus() : null;
  const isFullTriggered = Boolean(info && (info.sackFull || info.invFull));
  if (!force && !isFullTriggered) return;

  const sig = `${info?.sackFull ? 1 : 0}:${info?.invFull ? 1 : 0}:${info?.gifts?.vermelho || 0}:${info?.gifts?.verde || 0}:${info?.gifts?.branco || 0}`;
  const now = Date.now();
  if (!force && sig === lastDiscordAlertSignature && (now - lastDiscordAlertSentMs) < 120000) {
    return;
  }

  lastDiscordAlertSignature = sig;
  lastDiscordAlertSentMs = now;

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
    const payload = buildDiscordFullPayload(eng, reasonLabel);
    chrome.runtime.sendMessage({
      type: "DISCORD_DM_NOTIFY",
      bridgeUrl: (discordBridgeUrl || "").trim(),
      botToken: token,
      targetUserId: userId,
      webhookUrl: webhook,
      payload
    }, (resp) => {
      if (resp && resp.ok) {
        discordAlertStatus = resp.mode === "dm" ? "✓ DM enviada no Discord!" : "✓ Enviado via Webhook!";
      } else {
        discordAlertStatus = `⚠ ${resp?.error || "Falha ao enviar ao Discord"}`;
      }
      renderHUD(eng);
    });
  }
}

const HUD_STORAGE_KEY = "idledeck_hud_ui_prefs_v1";

let draftKeyInputText = null;
let craftActionStatus = null;
let craftRequestSeq = 0;

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  if (event.data?.source === "BLOCKIDLE_CRAFT_RESULT") {
    const { ok, message, payload, craftedQty } = event.data;
    if (ok) {
      engine.recordCraft("magma_enc", craftedQty || 1);
      craftActionStatus = `✓ ${message} (+${Number(craftedQty || 1).toLocaleString("pt-BR")})`;
    } else {
      craftActionStatus = `⚠ ${message}`;
    }
    if (payload && typeof payload === "object" && payload.id) {
      engine.ingestAccountState(payload);
      inventoryScanner.ingestAccountState(payload);
    }
    hudPrefs.collapsed = false;
    renderHUD(engine);
    return;
  }

  if (event.data?.source === "BLOCKIDLE_MANUAL_CRAFT_DETECTED") {
    const { itemHint, amountHint } = event.data;
    const craftKey = itemHint === "ench_blaze_rod" ? "blaze_enc" : "magma_enc";
    const addedQty = amountHint && amountHint > 0 ? amountHint : 1;
    engine.recordCraft(craftKey, addedQty);
    craftActionStatus = `✓ Craft manual detectado (+${addedQty.toLocaleString("pt-BR")})`;
    renderHUD(engine);
  }
});

function clampKeyTarget(val) {
  const cleaned = String(val ?? "").replace(/[^0-9]/g, "");
  if (!cleaned) return 1;
  const n = Math.floor(Number(cleaned));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(1000, n);
}

function loadHudPrefs() {
  try {
    const raw = localStorage.getItem(HUD_STORAGE_KEY);
    if (!raw) return { collapsed: false, topPx: 54, activeTab: "farm", craftTargetKeys: 1 };
    const parsed = JSON.parse(raw);
    return {
      collapsed: Boolean(parsed.collapsed),
      topPx: typeof parsed.topPx === "number" ? Math.max(8, Math.min(window.innerHeight - 120, parsed.topPx)) : 54,
      activeTab: parsed.activeTab === "crafts" ? "crafts" : "farm",
      craftTargetKeys: clampKeyTarget(parsed.craftTargetKeys)
    };
  } catch (_) {
    return { collapsed: false, topPx: 54, activeTab: "farm", craftTargetKeys: 1 };
  }
}

function saveHudPrefs(prefs) {
  try {
    localStorage.setItem(HUD_STORAGE_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

let hudPrefs = loadHudPrefs();

function applyHudPositionAndCollapse(hud, sideTab) {
  if (!hud) return;
  const clampedTop = Math.max(8, Math.min(Math.max(8, window.innerHeight - 120), hudPrefs.topPx));
  hudPrefs.topPx = clampedTop;
  hud.style.top = `${clampedTop}px`;
  if (sideTab) {
    sideTab.style.top = `${clampedTop}px`;
  }

  if (hudPrefs.collapsed) {
    hud.classList.add("id-hud-collapsed");
    if (sideTab) sideTab.classList.add("visible");
  } else {
    hud.classList.remove("id-hud-collapsed");
    if (sideTab) sideTab.classList.remove("visible");
  }
}

function formatTime(ms) {
  if (!ms || ms <= 0) return "0s";
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s.toString().padStart(2, "0")}s` : `${s}s`;
}

function formatCompact(num) {
  if (typeof num !== "number" || Number.isNaN(num)) return "0";
  if (Math.abs(num) >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
  if (Math.abs(num) >= 1000) return `${(num / 1000).toFixed(1)}K`;
  return Math.round(num).toLocaleString("pt-BR");
}

function formatDecimalPt(num, digits = 2) {
  if (typeof num !== "number" || Number.isNaN(num)) return "0,00";
  return num.toFixed(digits).replace(".", ",");
}

function formatMinionBreakdown(byType) {
  const entries = Object.entries(byType || {});
  if (!entries.length) return "Nenhum minion ativo";
  return entries
    .map(([tipo, info]) => `${info.count}x ${tipo} (${info.estoque})`)
    .join(" · ");
}

function bindHudControls(hud, sideTab) {
  const periodSel = hud.querySelector("#id-period-select");
  const modeSel = hud.querySelector("#id-mode-select");
  const resetBtn = hud.querySelector("#id-reset-btn");
  const collapseBtn = hud.querySelector("#id-collapse-btn");
  const nudgeDownBtn = hud.querySelector("#id-nudge-down-btn");
  const nudgeUpBtn = hud.querySelector("#id-nudge-up-btn");
  const topbar = hud.querySelector("#id-hud-topbar");

  if (periodSel) {
    periodSel.onchange = (e) => {
      engine.setPeriodFilter(e.target.value);
    };
  }
  if (modeSel) {
    modeSel.onchange = (e) => {
      engine.setModeFilter(e.target.value);
    };
  }
  if (resetBtn) {
    resetBtn.onclick = () => {
      engine.resetSession();
      inventoryScanner.resetMinionStats();
      renderHUD(engine);
    };
  }
  if (collapseBtn) {
    collapseBtn.onclick = (e) => {
      e.stopPropagation();
      hudPrefs.collapsed = true;
      saveHudPrefs(hudPrefs);
      applyHudPositionAndCollapse(hud, sideTab);
    };
  }
  if (sideTab) {
    sideTab.onclick = () => {
      hudPrefs.collapsed = false;
      saveHudPrefs(hudPrefs);
      applyHudPositionAndCollapse(hud, sideTab);
    };
  }
  if (nudgeDownBtn) {
    nudgeDownBtn.onclick = (e) => {
      e.stopPropagation();
      hudPrefs.topPx = Math.min(Math.max(8, window.innerHeight - 140), hudPrefs.topPx + 45);
      saveHudPrefs(hudPrefs);
      applyHudPositionAndCollapse(hud, sideTab);
    };
  }
  if (nudgeUpBtn) {
    nudgeUpBtn.onclick = (e) => {
      e.stopPropagation();
      hudPrefs.topPx = Math.max(8, hudPrefs.topPx - 45);
      saveHudPrefs(hudPrefs);
      applyHudPositionAndCollapse(hud, sideTab);
    };
  }

  hud.querySelectorAll("[data-id-tab]").forEach((btn) => {
    const switchTab = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextTab = btn.getAttribute("data-id-tab");
      if (hudPrefs.activeTab === nextTab) return;
      hudPrefs.activeTab = nextTab;
      saveHudPrefs(hudPrefs);
      renderHUD(engine, { resetScroll: true });
    };
    btn.onmousedown = switchTab;
    btn.onclick = switchTab;
  });

  hud.querySelectorAll("[data-id-key-preset]").forEach((btn) => {
    const applyPreset = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextTarget = clampKeyTarget(btn.getAttribute("data-id-key-preset"));
      draftKeyInputText = null;
      hudPrefs.craftTargetKeys = nextTarget;
      saveHudPrefs(hudPrefs);
      renderHUD(engine);
    };
    btn.onmousedown = applyPreset;
    btn.onclick = applyPreset;
  });

  const craftMagmaBtn = hud.querySelector("#id-craft-magma-enc-btn");
  if (craftMagmaBtn) {
    craftMagmaBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      hudPrefs.collapsed = false;
      saveHudPrefs(hudPrefs);
      const targetKeys = clampKeyTarget(hudPrefs.craftTargetKeys);
      const craftInfo = engine.getKuudraCraftProgress(targetKeys);
      const missingMagma = craftInfo.kuudra1?.materials?.[0]?.missingTotal || 1;
      const baseAvailableEnc = Math.floor((craftInfo.combinedMagmaBase || 0) / 160);
      const qtyToCraft = Math.max(1, Math.min(baseAvailableEnc > 0 ? baseAvailableEnc : missingMagma, missingMagma));
      craftRequestSeq += 1;
      craftActionStatus = `Enviando ${qtyToCraft.toLocaleString("pt-BR")}x Creme de Magma Enc....`;
      const statusEl = hud.querySelector("#id-craft-action-status");
      if (statusEl) statusEl.textContent = craftActionStatus;
      window.postMessage({
        source: "BLOCKIDLE_EXECUTE_CRAFT",
        requestId: craftRequestSeq,
        itemId: "ench_magma_cream",
        amount: qtyToCraft
      }, "*");
    };
  }

  const saveDiscordInputs = () => {
    const bVal = hud.querySelector("#id-discord-bridge-input")?.value;
    const tVal = hud.querySelector("#id-discord-token-input")?.value;
    const uVal = hud.querySelector("#id-discord-userid-input")?.value;
    const wVal = hud.querySelector("#id-discord-webhook-input")?.value;
    if (typeof bVal === "string") discordBridgeUrl = bVal.trim();
    if (typeof tVal === "string") discordBotToken = tVal.trim();
    if (typeof uVal === "string") discordUserId = uVal.trim();
    if (typeof wVal === "string") discordWebhookUrl = wVal.trim();
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        [DISCORD_BRIDGE_URL_KEY]: discordBridgeUrl,
        [DISCORD_BOT_TOKEN_KEY]: discordBotToken,
        [DISCORD_USER_ID_KEY]: discordUserId,
        [DISCORD_WEBHOOK_STORAGE_KEY]: discordWebhookUrl
      });
    }
  };

  ["#id-discord-bridge-input", "#id-discord-token-input", "#id-discord-userid-input", "#id-discord-webhook-input"].forEach((sel) => {
    const inp = hud.querySelector(sel);
    if (inp) {
      inp.onchange = () => {
        saveDiscordInputs();
        discordAlertStatus = "Configuração salva.";
        const stEl = hud.querySelector("#id-discord-status");
        if (stEl) stEl.textContent = discordAlertStatus;
      };
    }
  });

  const webhookTestBtn = hud.querySelector("#id-discord-test-btn");
  if (webhookTestBtn) {
    webhookTestBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      saveDiscordInputs();
      sendDiscordNotification(engine, { force: true, reasonLabel: "Teste de DM" });
      renderHUD(engine);
    };
  }

  const customKeyInput = hud.querySelector("#id-custom-keys-input");
  if (customKeyInput) {
    customKeyInput.onfocus = (e) => {
      draftKeyInputText = e.target.value;
    };
    customKeyInput.oninput = (e) => {
      const selStart = e.target.selectionStart;
      const selEnd = e.target.selectionEnd;
      const rawStr = String(e.target.value || "");
      const onlyDigits = rawStr.replace(/[^0-9]/g, "");

      if (onlyDigits === "") {
        draftKeyInputText = "";
        if (e.target.value !== "") {
          e.target.value = "";
        }
        return;
      }

      const num = Math.floor(Number(onlyDigits));
      if (num > 1000) {
        draftKeyInputText = "1000";
        hudPrefs.craftTargetKeys = 1000;
        saveHudPrefs(hudPrefs);
        if (e.target.value !== "1000") {
          e.target.value = "1000";
        }
        syncCraftsCardsInPlace(engine);
        return;
      }

      // Preserve exact typed digits (such as "5", "50", "500") without forcing leading/trailing cursor jumps
      draftKeyInputText = onlyDigits;
      hudPrefs.craftTargetKeys = Math.max(1, num);
      saveHudPrefs(hudPrefs);

      if (e.target.value !== onlyDigits) {
        const diff = rawStr.length - onlyDigits.length;
        e.target.value = onlyDigits;
        if (typeof selStart === "number" && typeof selEnd === "number") {
          const nextStart = Math.max(0, Math.min(onlyDigits.length, selStart - diff));
          const nextEnd = Math.max(0, Math.min(onlyDigits.length, selEnd - diff));
          try { e.target.setSelectionRange(nextStart, nextEnd); } catch (_) {}
        }
      }

      syncCraftsCardsInPlace(engine);
    };
    customKeyInput.onblur = (e) => {
      const finalVal = clampKeyTarget(e.target.value);
      draftKeyInputText = null;
      hudPrefs.craftTargetKeys = finalVal;
      saveHudPrefs(hudPrefs);
      renderHUD(engine);
    };
    customKeyInput.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        customKeyInput.blur();
      }
    };
  }

  if (topbar && !topbar.dataset.dragBound) {
    topbar.dataset.dragBound = "1";
    let dragging = false;
    let startY = 0;
    let startTop = 0;

    topbar.addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true;
      startY = e.clientY;
      startTop = hudPrefs.topPx;
      e.preventDefault();
    });

    window.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const deltaY = e.clientY - startY;
      hudPrefs.topPx = Math.max(8, Math.min(Math.max(8, window.innerHeight - 140), startTop + deltaY));
      applyHudPositionAndCollapse(hud, sideTab);
    });

    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      saveHudPrefs(hudPrefs);
    });
  }
}

function formatEtaHours(hours, stabilizing = false) {
  if (stabilizing) return "estabilizando...";
  if (hours === null || !Number.isFinite(hours)) return "calculando...";
  const totalMin = Math.max(1, Math.round(hours * 60));
  const h = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return h > 0 ? `~${h}h ${min}m` : `~${min}m`;
}

function renderSingleCraftCard(title, badgeColor, craftData) {
  return `
    <div class="id-card-box">
      <div class="id-craft-header">
        <span class="id-section-heading" style="margin:0;">${title}</span>
        <span class="id-pill ${badgeColor}">Prontas p/ craft: ${craftData.craftableNow.toLocaleString("pt-BR")}x</span>
      </div>
      <div class="id-progress-track">
        <div class="id-progress-fill" style="width:${craftData.overallPct.toFixed(1)}%;"></div>
      </div>
      <div class="id-foot-note" style="margin-top:4px;margin-bottom:8px;border-top:none;padding-top:0;">
        <span>Meta: <strong>${craftData.targetKeys.toLocaleString("pt-BR")}</strong> chave(s) · <strong>${formatDecimalPt(craftData.overallPct, 1)}%</strong> · Est.: <strong>${formatEtaHours(craftData.etaHours, craftData.etaStabilizing)}</strong></span>
      </div>
      <table class="id-clean-table">
        <thead>
          <tr>
            <th>Material</th>
            <th>Necessário</th>
            <th>Tenho</th>
            <th>Falta</th>
          </tr>
        </thead>
        <tbody>
          ${craftData.materials.map((mat) => {
            const done = mat.missingTotal === 0;
            return `
              <tr>
                <td>
                  <div class="id-bold">${mat.name}</div>
                  <div class="id-hint-text">${mat.unitNote}</div>
                </td>
                <td class="id-bold">${mat.neededTotal.toLocaleString("pt-BR")}</td>
                <td class="id-blue">${mat.haveTotal.toLocaleString("pt-BR")}</td>
                <td class="${done ? "id-green" : "id-yellow"}">${done ? "Pronto ✓" : mat.missingTotal.toLocaleString("pt-BR")}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
      ${title.includes("Kuudra 1") ? `
        <div class="id-craft-action-bar">
          <button type="button" id="id-craft-magma-enc-btn" class="id-craft-action-btn">
            🔥 Craftar Magma Enc.
          </button>
          <span id="id-craft-action-status" class="id-hint-text">${craftActionStatus || "Pronto para enviar ao servidor"}</span>
        </div>
      ` : ""}
    </div>
  `;
}

function buildCraftsCardsHtml(eng, targetKeys) {
  const crafts = eng.getKuudraCraftProgress(targetKeys);
  return `
    ${renderSingleCraftCard("Chave Kuudra 1 (Tier 1)", "id-blue", crafts.kuudra1)}
    ${renderSingleCraftCard("Chave Kuudra 5 (Infernal / T5)", "id-red", crafts.kuudra5)}
  `;
}

function syncCraftsCardsInPlace(eng) {
  const hud = document.getElementById("idledeck-hud");
  if (!hud) return;
  const targetKeys = clampKeyTarget(hudPrefs.craftTargetKeys);
  const cardsBox = hud.querySelector("#id-crafts-cards-container");
  if (cardsBox) {
    cardsBox.innerHTML = buildCraftsCardsHtml(eng, targetKeys);
  }
  hud.querySelectorAll("[data-id-key-preset]").forEach((btn) => {
    const pVal = Number(btn.getAttribute("data-id-key-preset"));
    if (pVal === targetKeys) {
      btn.classList.add("active");
    } else {
      btn.classList.remove("active");
    }
  });
}

function renderHUD(eng, opts = {}) {
  try {
  let hud = document.getElementById("idledeck-hud");
  if (
    hud &&
    hudPrefs.activeTab === "crafts" &&
    document.activeElement &&
    ["id-custom-keys-input", "id-discord-bridge-input", "id-discord-token-input", "id-discord-userid-input", "id-discord-webhook-input"].includes(document.activeElement.id) &&
    hud.querySelector("#id-crafts-cards-container")
  ) {
    syncCraftsCardsInPlace(eng);
    return;
  }
  if (!hud) {
    hud = document.createElement("div");
    hud.id = "idledeck-hud";
    document.body.appendChild(hud);
  }

  let sideTab = document.getElementById("idledeck-side-tab");
  if (!sideTab) {
    sideTab = document.createElement("button");
    sideTab.id = "idledeck-side-tab";
    sideTab.type = "button";
    sideTab.title = "Expandir painel IdleDeck";
    document.body.appendChild(sideTab);
  }

  const prevScrollEl = hud.querySelector("#idledeck-hud-scroll");
  const prevScrollTop = opts.resetScroll ? 0 : (prevScrollEl ? prevScrollEl.scrollTop : 0);
  const activeSelectId = document.activeElement?.id || null;
  const m = eng.getMetrics("Magma");
  const giftRng = eng.getGiftRngStats();
  const minionStats = inventoryScanner.getMinionStats(Date.now());
  const w = eng.currentWave;
  const elapsed = w.active ? Math.max(0, Date.now() - w.startTime) : 0;
  const totalRuns = eng.totals.wavesCompleted + (w.active ? 1 : 0);
  const avgTimeMs = eng.totals.wavesCompleted > 0
    ? eng.totals.totalTimeMs / eng.totals.wavesCompleted
    : elapsed;
  const tierRows = eng.getSummaryByTier();
  const dropRows = eng.getAccumulatedDropsTable();
  const topLocs = locationTracker.getTopLocations(2);

  const periodLabel = eng.periodFilter === "all"
    ? "Exibindo todo o histórico salvo"
    : "Exibindo sessão atual da conta";

  const sack = inventoryScanner.netherSackState || { open: false, magmaCreamQty: null, maxCapacity: 20160 };
  const sackCap = sack.maxCapacity || 20160;
  const sackStatusLine = typeof sack.magmaCreamQty === "number"
    ? `${sack.open ? "Saco ABERTO" : "Saco FECHADO (contando)"} · Creme de Magma: <strong>${sack.magmaCreamQty.toLocaleString("pt-BR")}</strong> / ${sackCap.toLocaleString("pt-BR")} (faltam ${Math.max(0, sackCap - sack.magmaCreamQty).toLocaleString("pt-BR")})`
    : (sack.open
        ? `Saco do Nether ABERTO · passe o mouse na Creme de Magma para ler / ${sackCap.toLocaleString("pt-BR")}`
        : `Saco do Nether fechado · Total do saco: ${sackCap.toLocaleString("pt-BR")} (inv. 256/slot)`);

  sideTab.innerHTML = `◀ IdleDeck (${w.active ? `#${w.number}` : totalRuns})`;


  const targetKeys = clampKeyTarget(hudPrefs.craftTargetKeys);
  const presets = [1, 2, 3, 5, 10, 100, 1000];

  hud.innerHTML = `
    <div id="id-hud-topbar" class="id-hud-topbar" title="Arraste para mover para cima ou para baixo">
      <span class="id-hud-title-badge"><span class="id-hud-drag-dots">⋮⋮</span> IdleDeck HUD</span>
      <div class="id-hud-actions">
        <button type="button" id="id-nudge-up-btn" class="id-mini-btn" title="Mover painel para cima">↑</button>
        <button type="button" id="id-nudge-down-btn" class="id-mini-btn" title="Mover painel para baixo">↓</button>
        <button type="button" id="id-collapse-btn" class="id-mini-btn" title="Minimizar lateralmente">▶</button>
      </div>
    </div>
    <div id="idledeck-hud-scroll">
    <div class="id-tab-bar">
      <button type="button" data-id-tab="farm" class="id-tab-btn ${hudPrefs.activeTab === "farm" ? "active" : ""}">📊 Farm &amp; Ondas</button>
      <button type="button" data-id-tab="crafts" class="id-tab-btn ${hudPrefs.activeTab === "crafts" ? "active" : ""}">🔑 Crafts Kuudra</button>
    </div>
    ${hudPrefs.activeTab === "crafts" ? `
      <div class="id-card-box id-controls-card">
        <div class="id-craft-meta-row">
          <span class="id-field-label">Quantidade de Chaves (máx. 1.000):</span>
          <input
            type="text"
            inputmode="numeric"
            id="id-custom-keys-input"
            class="id-keys-input"
            placeholder="1-1000"
            value="${draftKeyInputText !== null ? draftKeyInputText : targetKeys}"
          />
        </div>
        <div class="id-preset-row">
          ${presets.map((p) => `
            <button
              type="button"
              data-id-key-preset="${p}"
              class="id-preset-btn ${targetKeys === p ? "active" : ""}"
            >${p}</button>
          `).join("")}
        </div>
      </div>
            <div class="id-card-box id-controls-card">
        <div class="id-craft-meta-row" style="flex-direction:column;align-items:stretch;gap:6px;">
          <span class="id-field-label">✉️ Notificação por DM Direta no Discord (Bot Token + Seu ID):</span>
          <input
            type="password"
            id="id-discord-token-input"
            class="id-keys-input"
            style="width:100%;text-align:left;"
            placeholder="Bot Token do Discord Developer Portal"
            value="${discordBotToken.replace(/"/g, "&quot;")}"
          />
          <input
            type="text"
            inputmode="numeric"
            id="id-discord-userid-input"
            class="id-keys-input"
            style="width:100%;text-align:left;"
            placeholder="Seu ID de Usuário do Discord (ex: 123456789012345678)"
            value="${discordUserId.replace(/"/g, "&quot;")}"
          />
          <input
            type="text"
            id="id-discord-bridge-input"
            class="id-keys-input"
            style="width:100%;text-align:left;"
            placeholder="URL do Bot na nuvem (ex: https://seu-bot.onrender.com/dm)"
            value="${discordBridgeUrl.replace(/"/g, "&quot;")}"
          />
          <input
            type="password"
            id="id-discord-webhook-input"
            class="id-keys-input"
            style="width:100%;text-align:left;"
            placeholder="Opcional: Webhook de canal (se não usar Bot)"
            value="${discordWebhookUrl.replace(/"/g, "&quot;")}"
          />
        </div>
        <div class="id-craft-action-bar" style="margin-top:8px;">
          <button type="button" id="id-discord-test-btn" class="id-preset-btn active">✉️ Testar DM / Salvar</button>
          <span id="id-discord-status" class="id-hint-text">${discordAlertStatus || "Avisa na DM ao lotar Saco ou Inv"}</span>
        </div>
      </div>
      <div id="id-crafts-cards-container">${buildCraftsCardsHtml(eng, targetKeys)}</div>
    ` : `ll">
    <div class="id-card-box id-controls-card">
      <div class="id-control-row">
        <label class="id-field-label" for="id-period-select">Período de Análise:</label>
        <select id="id-period-select" class="id-select">
          <option value="session" ${eng.periodFilter === "session" ? "selected" : ""}>Sessão Atual</option>
          <option value="all" ${eng.periodFilter === "all" ? "selected" : ""}>Todo Histórico</option>
        </select>
      </div>

      <div class="id-control-row id-mode-line">
        <select id="id-mode-select" class="id-select id-select-compact">
          <option value="auto" ${eng.modeFilter === "auto" ? "selected" : ""}>Auto (${eng.mode})</option>
          <option value="Tumba Ardente" ${eng.modeFilter === "Tumba Ardente" ? "selected" : ""}>Só Tumba Ardente</option>
          <option value="Catacumbas" ${eng.modeFilter === "Catacumbas" ? "selected" : ""}>Só Catacumbas</option>
          <option value="Kuudra" ${eng.modeFilter === "Kuudra" ? "selected" : ""}>Só Kuudra</option>
          <option value="Dragões" ${eng.modeFilter === "Dragões" ? "selected" : ""}>Só Dragões</option>
        </select>
        <span class="id-hint-text">${periodLabel}</span>
      </div>

      <button type="button" id="id-reset-btn" class="id-reset-btn">
        <span class="id-reset-icon">↻</span> Resetar Sessão
      </button>
    </div>

    <div class="id-kpi-grid">
      <div class="id-kpi-card">
        <div class="id-kpi-title">Tempo Online / Offline</div>
        <div class="id-kpi-value id-blue">${eng.getLivePlaytimeSummary(Date.now()).onlineHms}</div>
        <div class="id-kpi-meta">Offline: ${eng.getLivePlaytimeSummary(Date.now()).offlineHms}</div>
      </div>
      <div class="id-kpi-card">
        <div class="id-kpi-title">${eng.unitLabel}s Totais (100% ativas)</div>
        <div class="id-kpi-value id-blue">${totalRuns} <span class="id-kpi-sub">(Onda ${w.active ? `#${w.number}` : "—"})</span></div>
        <div class="id-kpi-meta">Conta: ${eng.characterName || eng.accountId || "—"} · ${eng.location.area}</div>
      </div>



      <div class="id-kpi-card">
        <div class="id-kpi-title">Magma / Produtividade</div>
        <div class="id-kpi-value id-red">${formatCompact(m.totalItemQty)} <span class="id-kpi-unit">magma</span></div>
        <div class="id-kpi-meta">Onda: ${m.waveItemQty} · Média: ${formatDecimalPt(m.avgItemPerWave, 1)}/onda</div>
        <div class="id-kpi-sub-meta">Magma Enc.: <strong>${Math.floor(m.totalItemQty / 160).toLocaleString("pt-BR")}</strong> (faltam ${m.totalItemQty % 160 === 0 ? 160 : 160 - (m.totalItemQty % 160)} p/ +1) · Pack: ${Math.max(0, 10240 - (m.totalItemQty % 10240)).toLocaleString("pt-BR")} faltam (${formatDecimalPt(m.totalItemQty / 10240, 2)}/64)</div>
        <div class="id-kpi-sub-meta">${sackStatusLine}</div>
      </div>

      <div class="id-kpi-card">
        <div class="id-kpi-title">Minions · Produtividade</div>
        <div class="id-kpi-value id-yellow">${formatDecimalPt(minionStats.ratePerMin, 2)}<span class="id-kpi-unit">/min</span></div>
        <div class="id-kpi-meta">${Math.round(minionStats.ratePerHour).toLocaleString("pt-BR")}/h · ${minionStats.activeCount} ativos</div>
        <div class="id-kpi-sub-meta">Estoque: ${formatCompact(minionStats.currentStock)} · Drops: ${formatCompact(minionStats.totalMinionProduced)}</div>
        <div class="id-kpi-sub-meta">Golem → Saco: até 1.280/15m (enquanto houver espaço)</div>
      </div>
    </div>

    <div class="id-card-box">
      <div class="id-section-heading">Resumo por Andar / Onda</div>
      <table class="id-clean-table">
        <thead>
          <tr>
            <th>Etapa</th>
            <th>Ciclos</th>
            <th>Taxa</th>
            <th>Tempo Médio</th>
            <th>Magma Méd.</th>
            <th>XP Médio</th>
          </tr>
        </thead>
        <tbody>
          ${(tierRows.length ? tierRows : [{
            tier: w.active ? `${eng.unitLabel} #${w.number}` : "Aguardando",
            runs: totalRuns,
            successRate: "100%",
            avgTimeMs: elapsed,
            avgMagma: m.waveItemQty,
            avgXp: w.xp
          }]).map((r) => `
            <tr>
              <td><span class="id-pill">${r.tier}</span></td>
              <td class="id-bold">${r.runs}</td>
              <td class="id-green">${r.successRate}</td>
              <td>${formatTime(r.avgTimeMs)}</td>
              <td class="id-yellow">${formatDecimalPt(r.avgMagma, 1)}</td>
              <td>${formatCompact(r.avgXp)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>


    <div class="id-card-box">
      <div class="id-section-heading">Evento · Presentes (RNG Equilibrado)</div>
      <table class="id-clean-table">
        <thead>
          <tr>
            <th>Presente</th>
            <th>Sessão</th>
            <th>% RNG Drop</th>
            <th>Proporção</th>
            <th>Ritmo</th>
          </tr>
        </thead>
        <tbody>
          ${[giftRng.branco, giftRng.verde, giftRng.vermelho].map((g) => `
            <tr>
              <td class="id-bold ${g.name === "Presente Verde" ? "id-green" : (g.name === "Presente Vermelho" ? "id-red" : "")}">${g.name.replace("Presente ", "")}</td>
              <td class="id-bold">${g.sessionCount.toLocaleString("pt-BR")}</td>
              <td class="id-yellow">${formatDecimalPt(g.rngDropPct, 2)}%</td>
              <td class="id-muted">${g.oneInGifts ? `1 em ${g.oneInGifts}` : "—"}</td>
              <td class="id-blue">${formatDecimalPt(g.perHour, 2)}/h</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
      <div class="id-foot-note">
        <span>Sessão atual: ${giftRng.totalSessionGifts} presentes · Soma RNG: ${giftRng.totalSessionGifts > 0 ? "100,00%" : "0,00%"} (0%–100% equilibrado)</span>
      </div>
    </div>

    <div class="id-card-box">
      <div class="id-section-heading">Drops Acumulados &amp; Minions (Separado)</div>
      <table class="id-clean-table">
        <thead>
          <tr>
            <th>Item / Fonte</th>
            <th>Total</th>
            <th>Média / Taxa</th>
          </tr>
        </thead>
        <tbody>
          ${dropRows.slice(0, 5).map((d) => `
            <tr>
              <td class="id-bold">${d.item}</td>
              <td class="id-bold">${d.total.toLocaleString("pt-BR")}</td>
              <td class="id-muted">${formatDecimalPt(d.avgPerRun, 2)} / ${eng.unitLabel.toLowerCase()}</td>
            </tr>
          `).join("")}
          <tr class="id-minion-row">
            <td class="id-bold id-blue">Minions (${minionStats.activeCount} ativos)</td>
            <td class="id-bold id-blue">${minionStats.totalMinionProduced.toLocaleString("pt-BR")}</td>
            <td class="id-blue">${formatDecimalPt(minionStats.ratePerMin, 2)} / min${minionStats.confirmed ? "" : " *"}</td>
          </tr>
        </tbody>
      </table>
      <div class="id-foot-note">
        <span>Minions: ${formatMinionBreakdown(minionStats.byType)}</span>
        <span>${topLocs.length ? topLocs.map(([l, ms]) => `${l}: ${formatTime(ms)}`).join(" · ") : ""}</span>
      </div>

    `}    </div>
    </div>
  `;

  const nextScrollEl = hud.querySelector("#idledeck-hud-scroll");
  if (nextScrollEl && prevScrollTop > 0) {
    nextScrollEl.scrollTop = prevScrollTop;
  }

  applyHudPositionAndCollapse(hud, sideTab);
  bindHudControls(hud, sideTab);

  const focusTargetId = opts.preserveInputId || activeSelectId;
  if (focusTargetId) {
    const elToFocus = hud.querySelector(`#${focusTargetId}`);
    if (elToFocus) {
      if (document.activeElement !== elToFocus) {
        elToFocus.focus();
      }
      if (opts.cursorToEnd && typeof elToFocus.setSelectionRange === "function") {
        const len = elToFocus.value.length;
        elToFocus.setSelectionRange(len, len);
      }
    }
  }
  } catch (err) {
    console.warn('[IdleDeck HUD] Render aviso:', err);
  }
}

renderHUD(engine);
