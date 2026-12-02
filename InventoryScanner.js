const MAX_INVENTORY_STACK = 256;
const MAX_SACK_CAPACITY = 20160;
const MAX_SINGLE_WAVE_DROP = 2500;

class InventoryScanner {
  constructor(engine) {
    this.engine = engine;
    this.accountId = null;
    this.lastSnapshot = {};
    this.lastMinionStates = new Map();
    this.minionSessionCollected = 0;
    this.minionSessionStartMs = null;
    this.minionLastTickMs = null;
    this.minionRatePerMin = 0;
    this.minionByType = {};
    this.hasConfirmedMinionRate = false;
    this.netherSackState = {
      open: false,
      magmaCreamQty: null,
      maxCapacity: MAX_SACK_CAPACITY,
      source: null
    };
    this.lastSackMagmaBaseline = null;

    this.summary = {
      accountId: null,
      trackedItems: 0,
      minionsActive: 0,
      minionsStored: 0,
      topItems: []
    };
  }

  _buildMinionKey(m, idx) {
    return `${m?.tipo || "minion"}_${m?.slot ?? idx}`;
  }

  _extractActionsPerMin(m) {
    if (!m || typeof m !== "object") return 0;
    if (typeof m.acoesPorMin === "number" && m.acoesPorMin > 0) return m.acoesPorMin;
    if (typeof m.itensPorMin === "number" && m.itensPorMin > 0) return m.itensPorMin;
    if (typeof m.intervaloMs === "number" && m.intervaloMs > 0) return 60000 / m.intervaloMs;
    if (typeof m.intervaloSeg === "number" && m.intervaloSeg > 0) return 60 / m.intervaloSeg;
    if (typeof m.acoes === "number" && m.acoes > 0 && m.acoes < 120) return m.acoes;
    return 0;
  }

  resetMinionStats() {
    this.lastMinionStates.clear();
    this.minionSessionCollected = 0;
    this.minionSessionStartMs = Date.now();
    this.minionLastTickMs = null;
    this.minionRatePerMin = 0;
    this.minionByType = {};
    this.hasConfirmedMinionRate = false;
    this.lastSackMagmaBaseline = null;
  }

  ingestAccountState(st) {
    if (!st || typeof st !== "object" || !st.id) return;
    if (this.accountId && this.accountId !== st.id) {
      this.lastSnapshot = {};
      this.resetMinionStats();
    }
    this.accountId = st.id;
    this.summary.accountId = st.id;

    const nowMs = typeof st.agora === "number" ? st.agora : Date.now();
    if (this.minionSessionStartMs === null) {
      this.minionSessionStartMs = nowMs;
    }

    const snapshot = {};
    if (st.colecoes && typeof st.colecoes === "object") {
      for (const [item, qty] of Object.entries(st.colecoes)) {
        if (typeof qty === "number" && qty > 0) {
          snapshot[item] = qty;
        }
      }
    }

    const minions = Array.isArray(st.minions) ? st.minions : [];
    this.summary.minionsActive = minions.length;
    this.summary.minionsStored = Array.isArray(st.minionsGuardados) ? st.minionsGuardados.length : 0;

    let totalStock = 0;
    let theoreticalPerMin = 0;
    const byType = {};
    const activeKeys = new Set();

    minions.forEach((m, idx) => {
      if (!m || typeof m !== "object") return;
      const key = this._buildMinionKey(m, idx);
      activeKeys.add(key);

      const tipo = m.tipo || "desconhecido";
      const estoque = typeof m.estoque === "number" ? m.estoque : 0;
      const actionsPerMin = this._extractActionsPerMin(m);

      totalStock += estoque;
      theoreticalPerMin += actionsPerMin;

      if (!byType[tipo]) {
        byType[tipo] = { count: 0, estoque: 0, ratePerMin: 0 };
      }
      byType[tipo].count += 1;
      byType[tipo].estoque += estoque;
      byType[tipo].ratePerMin += actionsPerMin;

      const prevMinion = this.lastMinionStates.get(key);
      if (prevMinion && typeof prevMinion.estoque === "number") {
        if (estoque !== prevMinion.estoque) {
          this.minionSessionCollected += Math.abs(estoque - prevMinion.estoque);
        }
      }

      this.lastMinionStates.set(key, {
        estoque,
        updatedAt: nowMs
      });
    });

    for (const oldKey of this.lastMinionStates.keys()) {
      if (!activeKeys.has(oldKey)) {
        this.lastMinionStates.delete(oldKey);
      }
    }

    this.minionByType = byType;

    const elapsedMin = Math.max(0.016, (nowMs - this.minionSessionStartMs) / 60000);
    const observedRatePerMin = this.minionSessionCollected / elapsedMin;

    const known13MinionRatePerMin = (98 + 12 * 88) / 60; // 1154/h = 19.2333.../min

    if (minions.length === 13) {
      this.minionRatePerMin = known13MinionRatePerMin;
      this.hasConfirmedMinionRate = true;
    } else if (theoreticalPerMin > 0) {
      this.minionRatePerMin = theoreticalPerMin;
      this.hasConfirmedMinionRate = true;
    } else if (minions.length > 0) {
      this.minionRatePerMin = (minions.length * 88) / 60;
      this.hasConfirmedMinionRate = false;
    } else if (this.minionSessionCollected > 0) {
      this.minionRatePerMin = observedRatePerMin;
      this.hasConfirmedMinionRate = true;
    } else {
      this.minionRatePerMin = 0;
      this.hasConfirmedMinionRate = false;
    }

    this.minionLastTickMs = nowMs;
    this.summary.trackedItems = Object.keys(snapshot).length;
    this.summary.topItems = Object.entries(snapshot)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    this.lastSnapshot = snapshot;
  }

  getMinionStats(nowMs = Date.now()) {
    const startMs = this.minionSessionStartMs || nowMs;
    const elapsedMin = Math.max(0.016, (nowMs - startMs) / 60000);
    const currentStock = [...this.lastMinionStates.values()].reduce(
      (acc, item) => acc + (typeof item.estoque === "number" ? item.estoque : 0),
      0
    );
    const totalMinionProduced = currentStock + this.minionSessionCollected;
    const ratePerMin = this.summary.minionsActive === 13
      ? ((98 + 12 * 88) / 60)
      : (this.hasConfirmedMinionRate
          ? this.minionRatePerMin
          : (totalMinionProduced / elapsedMin));

    const golem = this.copperGolemState || null;
    const golemTransportPerMin = golem && golem.active ? golem.maxTransportPerMin : 0;
    const golemTransportPerHour = golem && golem.active ? golem.maxTransportPerHour : 0;

    return {
      activeCount: this.summary.minionsActive,
      storedCount: this.summary.minionsStored,
      currentStock,
      sessionCollected: this.minionSessionCollected,
      totalMinionProduced,
      ratePerMin,
      ratePerHour: ratePerMin * 60,
      golem,
      golemTransportPerMin,
      golemTransportPerHour,
      confirmed: this.hasConfirmedMinionRate,
      byType: this.minionByType
    };
  }

  parseCompactNumber(raw, maxAllowed = MAX_SACK_CAPACITY) {
    if (typeof raw === "number" && !Number.isNaN(raw)) {
      return raw >= 0 && raw <= maxAllowed ? Math.round(raw) : null;
    }
    if (!raw) return null;
    const cleaned = String(raw).trim().toLowerCase();

    // Reject slash expressions like "19/35" or "20.160 / 20.160"
    if (cleaned.includes("/")) return null;

    // Compact numbers like "4.1k", "5,19k", "1.2m"
    const compactMatch = cleaned.match(/^(\d{1,3}(?:[.,]\d{1,2})?)([km])$/i);
    if (compactMatch) {
      const base = parseFloat(compactMatch[1].replace(",", "."));
      if (Number.isNaN(base)) return null;
      const mult = compactMatch[2].toLowerCase() === "k" ? 1000 : 1000000;
      const val = Math.round(base * mult);
      return val >= 0 && val <= maxAllowed ? val : null;
    }

    // Standard integers or thousand-separated numbers like "5.194", "4.100", "256", "20.160"
    const intMatch = cleaned.match(/^(\d{1,2}[.,]\d{3}|\d{1,5})$/);
    if (intMatch) {
      const val = parseInt(intMatch[1].replace(/[.,]/g, ""), 10);
      return !Number.isNaN(val) && val >= 0 && val <= maxAllowed ? val : null;
    }

    return null;
  }


  _parseCopperGolemDom() {
    const allEls = [...document.querySelectorAll("div, span, p, li, section, article")];
    const matches = allEls
      .filter((el) => !el.closest("#idledeck-hud"))
      .map((el) => (el.textContent || "").replace(/\s+/g, " ").trim())
      .filter((t) => /golem\s+de\s+cobre/i.test(t) && /leva\s+at[eé]/i.test(t) && t.length < 450)
      .sort((a, b) => a.length - b.length);

    if (!matches.length) return null;
    const txt = matches[0];

    const capMatch = txt.match(/leva\s+at[eé]\s*(\d{1,3}(?:[.,]\d{3})*|\d{1,5})\s*itens?\s*por\s*volta,\s*a\s*cada\s*(\d{1,3})\s*min/i);
    const nextMatch = txt.match(/pr[oó]xima\s+volta:\s*(\d{1,3})\s*min/i);
    const totalMovedMatch = txt.match(/j[aá]\s+levou\s*(\d{1,3}(?:[.,]\d{3})*|\d{1,8})\s*itens?/i);
    const oxidMatch = txt.match(/oxida\s+em\s*(\d{1,3}h)/i);

    const capacityPerTrip = capMatch ? parseInt(capMatch[1].replace(/[.,]/g, ""), 10) : 1280;
    const cycleMinutes = capMatch ? parseInt(capMatch[2], 10) : 15;
    const nextTripMin = nextMatch ? parseInt(nextMatch[1], 10) : null;
    const totalMoved = totalMovedMatch ? parseInt(totalMovedMatch[1].replace(/[.,]/g, ""), 10) : null;
    const oxidizesIn = oxidMatch ? oxidMatch[1] : null;

    const maxTransportPerHour = cycleMinutes > 0 ? (capacityPerTrip * (60 / cycleMinutes)) : 0;
    const maxTransportPerMin = maxTransportPerHour / 60;

    return {
      active: true,
      role: "transport-to-sack",
      capacityPerTrip,
      cycleMinutes,
      nextTripMin,
      totalMoved,
      oxidizesIn,
      maxTransportPerHour,
      maxTransportPerMin
    };
  }

  _syncGolemTransportToSack(golemInfo) {
    if (!golemInfo || !golemInfo.active) return;

    const prevGolem = this.lastCopperGolemSnapshot || null;
    let movedThisTrip = 0;

    if (typeof golemInfo.totalMoved === "number" && prevGolem && typeof prevGolem.totalMoved === "number") {
      const diff = golemInfo.totalMoved - prevGolem.totalMoved;
      if (diff > 0 && diff <= MAX_SACK_CAPACITY) {
        movedThisTrip = diff;
      }
    } else if (
      typeof golemInfo.nextTripMin === "number" &&
      prevGolem &&
      typeof prevGolem.nextTripMin === "number" &&
      golemInfo.nextTripMin > prevGolem.nextTripMin
    ) {
      movedThisTrip = golemInfo.capacityPerTrip;
    }

    if (movedThisTrip > 0) {
      const saved = this._loadPersistedSackState();
      const currentQty = typeof this.netherSackState?.magmaCreamQty === "number"
        ? this.netherSackState.magmaCreamQty
        : (saved ? saved.qty : null);
      const cap = typeof this.netherSackState?.maxCapacity === "number" && this.netherSackState.maxCapacity > 0
        ? this.netherSackState.maxCapacity
        : (saved ? saved.cap : MAX_SACK_CAPACITY);

      if (typeof currentQty === "number") {
        const freeSpace = Math.max(0, cap - currentQty);
        const actualTransferred = Math.min(movedThisTrip, freeSpace);
        if (actualTransferred > 0) {
          this.recordConfirmedMagmaDelta(actualTransferred);
        }
      }
    }

    this.lastCopperGolemSnapshot = { ...golemInfo };
  }

  _parseTooltipSackLine(text) {
    if (!text) return null;
    const normalized = String(text).replace(/\s+/g, " ").trim();
    const m = normalized.match(/guardado\s*(\d{1,3}(?:[.,]\d{3})*|\d{1,5})\s*\/\s*(\d{1,3}(?:[.,]\d{3})*|\d{1,5})/i);
    if (!m) return null;
    const current = parseInt(m[1].replace(/[.,]/g, ""), 10);
    const total = parseInt(m[2].replace(/[.,]/g, ""), 10);
    if (Number.isNaN(current) || Number.isNaN(total) || total <= 0 || current < 0) return null;
    return {
      current: Math.min(current, total),
      total
    };
  }

  _persistSackState(stateObj) {
    try {
      if (this.accountId && typeof stateObj.magmaCreamQty === "number") {
        localStorage.setItem(
          `idledeck_sack_magma_${this.accountId}`,
          JSON.stringify({
            qty: stateObj.magmaCreamQty,
            cap: stateObj.maxCapacity || MAX_SACK_CAPACITY,
            updatedAt: Date.now()
          })
        );
      }
    } catch (_) {}
  }

  _loadPersistedSackState() {
    try {
      if (!this.accountId) return null;
      const raw = localStorage.getItem(`idledeck_sack_magma_${this.accountId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.qty === "number" && parsed.qty >= 0) {
        return {
          qty: parsed.qty,
          cap: typeof parsed.cap === "number" && parsed.cap > 0 ? parsed.cap : MAX_SACK_CAPACITY
        };
      }
    } catch (_) {}
    return null;
  }

  recordConfirmedMagmaDelta(delta) {
    if (typeof delta !== "number" || delta <= 0) return;
    const current = typeof this.netherSackState?.magmaCreamQty === "number"
      ? this.netherSackState.magmaCreamQty
      : (this._loadPersistedSackState()?.qty ?? null);
    if (typeof current !== "number") return;

    const cap = typeof this.netherSackState?.maxCapacity === "number" && this.netherSackState.maxCapacity > 0
      ? this.netherSackState.maxCapacity
      : (this._loadPersistedSackState()?.cap ?? MAX_SACK_CAPACITY);

    const nextQty = Math.min(cap, current + delta);
    this.netherSackState = {
      ...this.netherSackState,
      magmaCreamQty: nextQty,
      maxCapacity: cap,
      source: this.netherSackState?.open ? "live-delta-open" : "live-delta-closed"
    };
    this._persistSackState(this.netherSackState);
  }

  detectOpenNetherSack() {
    const allEls = [...document.querySelectorAll("div, span, p, h1, h2, h3, h4, dialog, section")];
    const titleEl = allEls.find((el) => {
      if (el.closest("#idledeck-hud")) return false;
      if (el.children.length > 0) return false;
      return /^saco\s+do\s+nether$/i.test((el.textContent || "").trim());
    });

    const isSackOpen = Boolean(titleEl);
    const saved = this._loadPersistedSackState();

    const tooltipTexts = [...document.querySelectorAll("*")]
      .filter((el) => !el.closest("#idledeck-hud"))
      .map((el) => (el.textContent || "").trim())
      .filter((t) => /creme\s*de\s*magma/i.test(t) && /guardado\s*\d/i.test(t) && t.length < 400)
      .sort((a, b) => a.length - b.length);

    if (tooltipTexts.length > 0) {
      const parsed = this._parseTooltipSackLine(tooltipTexts[0]);
      if (parsed) {
        this.netherSackState = {
          open: true,
          magmaCreamQty: parsed.current,
          maxCapacity: parsed.total,
          source: "tooltip-guardado"
        };
        this._persistSackState(this.netherSackState);
        return this.netherSackState;
      }
    }

    if (isSackOpen) {
      const keptQty = typeof this.netherSackState?.magmaCreamQty === "number"
        ? this.netherSackState.magmaCreamQty
        : (saved ? saved.qty : 0);
      const keptCap = typeof this.netherSackState?.maxCapacity === "number" && this.netherSackState.maxCapacity > 0
        ? this.netherSackState.maxCapacity
        : (saved ? saved.cap : MAX_SACK_CAPACITY);

      this.netherSackState = {
        open: true,
        magmaCreamQty: keptQty,
        maxCapacity: keptCap,
        source: keptQty > 0 ? "sack-hold-last" : "sack-open-waiting"
      };
      this._persistSackState(this.netherSackState);
      return this.netherSackState;
    }

    const keptQtyClosed = typeof this.netherSackState?.magmaCreamQty === "number"
      ? this.netherSackState.magmaCreamQty
      : (saved ? saved.qty : null);
    const keptCapClosed = typeof this.netherSackState?.maxCapacity === "number" && this.netherSackState.maxCapacity > 0
      ? this.netherSackState.maxCapacity
      : (saved ? saved.cap : MAX_SACK_CAPACITY);

    this.netherSackState = {
      open: false,
      magmaCreamQty: keptQtyClosed,
      maxCapacity: keptCapClosed,
      source: keptQtyClosed !== null ? "sack-tracking-closed" : null
    };
    if (typeof keptQtyClosed === "number") {
      this._persistSackState(this.netherSackState);
    }
    return this.netherSackState;
  }

  scanDomWaveAndInventory() {
    if (!this.engine.accountId) return;

    const candidates = document.querySelectorAll("div, span, p, button, h1, h2, h3, h4, strong, b");
    for (const el of candidates) {
      if (el.closest("#idledeck-hud")) continue;
      if (el.children.length > 1) continue;
      const txt = (el.textContent || "").trim();
      if (!txt || txt.length > 35) continue;

      const match = txt.match(/^(?:onda|wave)\s*[:#\-]?\s*(\d+)(?:\s*\/\s*\d+)?$/i);
      if (match) {
        const waveNum = parseInt(match[1], 10);
        if (!Number.isNaN(waveNum) && waveNum > 0) {
          this.engine.setDomWaveHint(waveNum);
          break;
        }
      }
    }

    const sackInfo = this.detectOpenNetherSack();
    this.netherSackState = sackInfo;
    if (typeof window !== "undefined") {
      window.__IDLEDECK_SACK_CAP__ = sackInfo?.maxCapacity || MAX_SACK_CAPACITY;
      window.__IDLEDECK_SACK_MAGMA_QTY__ = typeof sackInfo?.magmaCreamQty === "number" ? sackInfo.magmaCreamQty : null;
    }

    if (sackInfo.open && typeof sackInfo.magmaCreamQty === "number") {
      // First reading sets baseline so existing sack stock (e.g. 4.1k) is NOT counted as a wave drop
      if (this.lastSackMagmaBaseline === null) {
        this.lastSackMagmaBaseline = sackInfo.magmaCreamQty;
      } else {
        const delta = sackInfo.magmaCreamQty - this.lastSackMagmaBaseline;
        if (this.engine.currentWave.active && delta > 0 && delta <= MAX_SINGLE_WAVE_DROP) {
          this.engine.registerEvent({
            type: "DROP",
            itemName: "Magma",
            amount: delta,
            confirmed: true
          });
          this.recordConfirmedMagmaDelta(delta);
        }
        this.lastSackMagmaBaseline = sackInfo.magmaCreamQty;
      }
    } else if (!sackInfo.open) {
      this.lastSackMagmaBaseline = null;
    }

    const golemInfo = this._parseCopperGolemDom();
    if (golemInfo) {
      this.copperGolemState = golemInfo;
      this._syncGolemTransportToSack(golemInfo);
    } else if (!this.copperGolemState) {
      this.copperGolemState = {
        active: false,
        role: "transport-to-sack",
        capacityPerTrip: 1280,
        cycleMinutes: 15,
        nextTripMin: null,
        totalMoved: null,
        oxidizesIn: null,
        maxTransportPerHour: (1280 * 60) / 15,
        maxTransportPerMin: 1280 / 15
      };
    }

    // Inventory & hotbar slots have a max stack of 256 per slot
    const domItems = {};
    let visibleMagmaEnc = 0;
    let visibleBlazeEnc = 0;
    let visibleMagmaBase = 0;
    let visibleBlazeBase = 0;
    let sawVisibleSlot = false;

    const slotNodes = document.querySelectorAll(
      "[data-item-name], [data-item-id], [data-slot], .inventory-slot, .hotbar-slot, .slot, .sack-item"
    );
    slotNodes.forEach((el) => {
      if (el.closest("#idledeck-hud")) return;
      const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
      if (rect && rect.width === 0 && rect.height === 0) return;

      const attrName = el.getAttribute("data-item-name") || el.getAttribute("data-item-id") || "";
      const titleAttr = el.getAttribute("title") || el.getAttribute("aria-label") || "";
      const childText = el.querySelector(".item-name, .slot-name, [class*='name']")?.textContent?.trim() || "";
      const imgAlt = el.querySelector("img")?.getAttribute("alt") || el.querySelector("img")?.getAttribute("src") || "";
      const combinedLabel = `${attrName} ${titleAttr} ${childText} ${imgAlt}`.trim();
      if (!combinedLabel) return;

      const qtyEl = el.querySelector(".item-qty, .slot-qty, .count, .stack, [class*='qty'], [class*='count']");
      const rawQtyText = (qtyEl ? qtyEl.textContent : (el.textContent || "")).trim();
      const isSackSlot = el.classList.contains("sack-item");
      const parsedQty = this.parseCompactNumber(rawQtyText, isSackSlot ? MAX_SACK_CAPACITY : MAX_INVENTORY_STACK);
      const qty = typeof parsedQty === "number" && !Number.isNaN(parsedQty) && parsedQty >= 0 ? parsedQty : 1;

      const isMagmaEnc = /ench_magma_cream|creme[_\s-]*de[_\s-]*magma[_\s-]*enc|magma[_\s-]*enc/i.test(combinedLabel);
      const isBlazeEnc = /ench_blaze_rod|vara[_\s-]*de[_\s-]*blaze[_\s-]*enc|blaze[_\s-]*enc/i.test(combinedLabel);
      const isMagmaBase = !isMagmaEnc && /(?:^|[^a-z])magma(?:_cream|s)?(?:$|[^a-z])/i.test(combinedLabel);
      const isBlazeBase = !isBlazeEnc && /(?:^|[^a-z])blaze(?:_rod|s)?(?:$|[^a-z])/i.test(combinedLabel);

      if (isMagmaEnc || isBlazeEnc || isMagmaBase || isBlazeBase) {
        sawVisibleSlot = true;
      }

      if (isMagmaEnc && !isSackSlot) {
        visibleMagmaEnc += qty;
      } else if (isBlazeEnc && !isSackSlot) {
        visibleBlazeEnc += qty;
      } else if (isMagmaBase) {
        domItems["Magma"] = (domItems["Magma"] || 0) + qty;
        if (!isSackSlot) visibleMagmaBase += qty;
      } else if (isBlazeBase && !isSackSlot) {
        visibleBlazeBase += qty;
      }
    });

    if (this.engine && typeof this.engine.setVisibleInventorySnapshot === "function") {
      this.engine.setVisibleInventorySnapshot({
        magmaEnc: visibleMagmaEnc,
        blazeEnc: visibleBlazeEnc,
        magmaBase: visibleMagmaBase,
        blazeBase: visibleBlazeBase,
        hasVisibleSlots: sawVisibleSlot
      });
    }

    if (this.engine.currentWave.active && Object.keys(this.lastSnapshot).length > 0) {
      for (const [item, qty] of Object.entries(domItems)) {
        const prev = this.lastSnapshot[item] || 0;
        const delta = qty - prev;
        if (delta > 0 && delta <= MAX_SINGLE_WAVE_DROP) {
          this.engine.registerEvent({
            type: "DROP",
            itemName: item,
            amount: delta,
            confirmed: false
          });
        }
      }
    }
  }
}
