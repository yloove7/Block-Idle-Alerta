class ActivityEngine {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.accountId = null;
    this.periodFilter = "session";
    this.modeFilter = "auto";
    this.sessionStartedAt = Date.now();
    this.resetSession();
  }

  resetSession() {
    this.sessionStartedAt = Date.now();
    this.mode = "Tumba Ardente";
    this.unitLabel = "Onda";
    this.targetItem = "Magma";
    this.lastAccountSnapshot = null;
    this.lastTickMs = null;
    this.lastProgOnda = null;
    this.characterName = "Gummy";
    this.onlineTimeMs = 0;
    this.offlineTimeMs = 0;
    this.lastPlaytimeSyncMs = null;
    this._loadPersistedProfileStats();
    this._craftEtaSmooth = {};
    this.chestWithdrawnMagmaEnc = 0;
    this.chestWithdrawnBlazeEnc = 0;
    this._prevChestsMagmaEnc = null;
    this._prevChestsBlazeEnc = null;
    this._minuteCheckSnapshot = null;
    this._lastMinuteCheckMs = 0;
    this.visibleInventory = {
      magmaEnc: 0,
      blazeEnc: 0,
      magmaBase: 0,
      blazeBase: 0,
      hasVisibleSlots: false,
      updatedAt: null
    };
    this.domWaveNumber = null;

    this.location = {
      area: "—",
      subLocation: "—",
      timeByLocationMs: {}
    };

    this.currentWave = {
      number: 0,
      active: false,
      startTime: null,
      elapsedMs: 0,
      xp: 0,
      drops: {},
      unconfirmedFlag: false,
      waveNumberConfirmed: false
    };

    this.history = [];
    this.allHistory = [];
    this.totals = {
      wavesCompleted: 0,
      totalTimeMs: 0,
      totalXp: 0,
      totalDrops: {},
      totalCrafted: {},
      goldSpent: 0,
      goldEarned: 0,
      rareDropsCount: 0,
      lastRareDropLabel: "—",
      runsSinceRareDrop: 0
    };
    this.craftedTotals = {
      magma_enc: 0,
      blaze_enc: 0,
      kuudra_1: 0,
      kuudra_5: 0
    };
    this.sessionCraftedTotals = {
      magma_enc: 0,
      blaze_enc: 0,
      kuudra_1: 0,
      kuudra_5: 0
    };
  }

  setPeriodFilter(period) {
    this.periodFilter = period === "all" ? "all" : "session";
    this.emit();
  }

  setModeFilter(mode) {
    this.modeFilter = mode || "auto";
    if (this.modeFilter !== "auto") {
      this.mode = this.modeFilter;
      this.unitLabel = this.modeFilter === "Catacumbas" ? "Corrida" : "Onda";
    } else if (this.lastAccountSnapshot) {
      this.detectModeFromAccount(this.lastAccountSnapshot);
    }
    this.emit();
  }

  ensureAccount(st) {
    if (!st || !st.id) return false;
    if (this.accountId && this.accountId !== st.id) {
      this.resetSession();
    }
    this.accountId = st.id;
    return true;
  }

  detectModeFromAccount(st) {
    if (this.modeFilter && this.modeFilter !== "auto") {
      this.mode = this.modeFilter;
      this.unitLabel = this.modeFilter === "Catacumbas" ? "Corrida" : "Onda";
      return;
    }
    const area = String(st?.area || "").toLowerCase();
    if (st?.catacumba || area.includes("catacumb") || area.includes("cata") || area.includes("masmorra")) {
      this.mode = "Catacumbas";
      this.unitLabel = "Corrida";
      this.targetItem = "Fragmentos/Loot";
      return;
    }
    if (area.includes("kuudra")) {
      this.mode = "Kuudra";
      this.unitLabel = "Onda";
      this.targetItem = "Essência/Loot";
      return;
    }
    if (area.includes("drag") || area.includes("end")) {
      this.mode = "Dragões";
      this.unitLabel = "Onda";
      this.targetItem = "Fragmentos/Loot";
      return;
    }
    this.mode = "Tumba Ardente";
    this.unitLabel = "Onda";
    this.targetItem = "Magma";
  }

  extractCombatXp(st) {
    const xp = st?.habilidades?.combate;
    return typeof xp === "number" ? xp : null;
  }

  extractRealActiveWave(st) {
    const candidates = [
      st?.tumba?.onda,
      st?.tumbaOnda,
      st?.ondaAtual,
      st?.ondaTumba,
      st?.combate?.onda,
      st?.batalha?.onda,
      st?.catacumba?.onda,
      st?.kuudra?.onda,
      st?.dragao?.onda
    ];
    for (const val of candidates) {
      if (typeof val === "number" && val > 0) {
        return { wave: val, confirmed: true };
      }
    }
    if (typeof this.domWaveNumber === "number" && this.domWaveNumber > 0) {
      return { wave: this.domWaveNumber, confirmed: false };
    }
    return { wave: null, confirmed: false };
  }

  setDomWaveHint(waveNum) {
    if (typeof waveNum !== "number" || waveNum <= 0) return;
    const nowMs = Date.now();
    const prevDom = this.domWaveNumber;
    this.domWaveNumber = waveNum;

    if (!this.currentWave.active) {
      this.startWave(waveNum, nowMs, false);
    } else if (!this.currentWave.waveNumberConfirmed && this.currentWave.number !== waveNum && prevDom !== waveNum) {
      this.endWave(nowMs, waveNum);
      this.startWave(waveNum, nowMs, false);
    } else if (!this.currentWave.waveNumberConfirmed && this.currentWave.number !== waveNum) {
      this.currentWave.number = waveNum;
      this.currentWave.tierLabel = this._buildTierLabel(this.lastAccountSnapshot, waveNum);
      this.emit();
    }
  }

  isAllowedDropForCurrentMode(rawKey) {
    const k = String(rawKey || "").toLowerCase();
    const passiveExclude = new Set([
      "egg", "wheat", "carrot", "potato", "pumpkin", "sugar_cane", "nether_wart", "cactus",
      "cod", "salmon", "pufferfish", "tropical_fish", "sponge", "lily_pad", "ink_sac",
      "oak_log", "birch_log", "acacia_log", "jungle_log", "dark_oak_log",
      "cobblestone", "hard_stone", "mithril", "titanium",
      "ruby_rough", "jade_rough", "amber_rough", "amethyst_rough", "sapphire_rough"
    ]);
    if (passiveExclude.has(k)) return false;

    if (this.mode === "Tumba Ardente") {
      const tumbaWhitelist = [
        "magma", "blaze", "ghast", "wither", "coal", "bone", "gold", "quartz",
        "netherrack", "glowstone", "sulphur", "sulfur", "mycelium", "red_sand",
        "kuudra", "crimson", "aurora", "terror", "fervor", "hollow", "heavy_pearl", "presente", "gift",
        "lumino", "tentacle", "leather", "flint", "string", "gunpowder", "slime"
      ];
      return tumbaWhitelist.some((token) => k.includes(token));
    }
    return true;
  }

  isRareDrop(itemName) {
    const k = String(itemName || "").toLowerCase();
    return [
      "crimson", "aurora", "terror", "fervor", "hollow", "heavy_pearl",
      "kuudra", "fragment", "core", "eye", "rune", "talisman", "shard", "crest"
    ].some((t) => k.includes(t));
  }

  normalizeGiftName(rawKey) {
    const k = String(rawKey || "").toLowerCase();
    if (/presente[_\s-]*branco|white[_\s-]*gift/i.test(k)) return "Presente Branco";
    if (/presente[_\s-]*verde|green[_\s-]*gift/i.test(k)) return "Presente Verde";
    if (/presente[_\s-]*vermelho|red[_\s-]*gift/i.test(k)) return "Presente Vermelho";
    return null;
  }

  _extractGiftCountsFromSnapshot(st) {
    const counts = { "Presente Branco": 0, "Presente Verde": 0, "Presente Vermelho": 0 };
    if (!st || typeof st !== "object") return counts;

    if (st.presentesDia && typeof st.presentesDia === "object") {
      if (typeof st.presentesDia.white_gift === "number") {
        counts["Presente Branco"] = Math.max(0, st.presentesDia.white_gift);
      }
      if (typeof st.presentesDia.green_gift === "number") {
        counts["Presente Verde"] = Math.max(0, st.presentesDia.green_gift);
      }
      if (typeof st.presentesDia.red_gift === "number") {
        counts["Presente Vermelho"] = Math.max(0, st.presentesDia.red_gift);
      }
      return counts;
    }

    const scanContainer = (container) => {
      if (!container) return;
      if (Array.isArray(container)) {
        for (const entry of container) {
          if (!entry || typeof entry !== "object") continue;
          const rawId = entry.id || entry.item || entry.nome || entry.tipo || entry.key || "";
          const giftName = this.normalizeGiftName(rawId);
          const q = typeof entry.qtd === "number" ? entry.qtd
            : (typeof entry.quantidade === "number" ? entry.quantidade
            : (typeof entry.count === "number" ? entry.count
            : (typeof entry.amount === "number" ? entry.amount : 1)));
          if (giftName && q > 0) counts[giftName] += q;
        }
      } else if (typeof container === "object") {
        for (const [k, v] of Object.entries(container)) {
          const giftName = this.normalizeGiftName(k);
          if (giftName && typeof v === "number" && v > 0) {
            counts[giftName] += v;
          } else if (v && typeof v === "object") {
            const innerName = this.normalizeGiftName(v.id || v.nome || k);
            const q = typeof v.qtd === "number" ? v.qtd : (typeof v.quantidade === "number" ? v.quantidade : 0);
            if (innerName && q > 0) counts[innerName] += q;
          }
        }
      }
    };

    scanContainer(st.inventario);
    scanContainer(st.itens);
    scanContainer(st.usaveis);
    scanContainer(st.mochila);
    scanContainer(st.bau);
    scanContainer(st.drops);
    scanContainer(st.colecoes);
    return counts;
  }

  extractIncrementalAccountDrops(st, prevSnap) {
    if (!prevSnap) return [];
    const changes = [];
    const cols = st?.colecoes;
    const prevCols = prevSnap.colecoes || {};

    if (cols && typeof cols === "object") {
      for (const [key, qty] of Object.entries(cols)) {
        if (typeof qty !== "number") continue;
        if (!this.isAllowedDropForCurrentMode(key)) continue;

        const prevQty = typeof prevCols[key] === "number" ? prevCols[key] : 0;
        const delta = qty - prevQty;
        if (delta > 0 && delta <= 5000) {
          const giftNormalized = this.normalizeGiftName(key);
          const itemName = giftNormalized || (key === "magma_cream" ? "Magma" : key);
          changes.push({ itemName, amount: delta, confirmed: true });
        }
      }
    }

    const currGifts = this._extractGiftCountsFromSnapshot(st);
    const prevGifts = this._extractGiftCountsFromSnapshot(prevSnap);
    const sameGiftDay = (
      st?.presentesDia?.dia &&
      prevSnap?.presentesDia?.dia &&
      st.presentesDia.dia === prevSnap.presentesDia.dia
    );

    for (const giftName of ["Presente Branco", "Presente Verde", "Presente Vermelho"]) {
      const alreadyFromCol = changes.some((c) => c.itemName === giftName);
      if (alreadyFromCol) continue;
      const delta = sameGiftDay
        ? (currGifts[giftName] - prevGifts[giftName])
        : (currGifts[giftName] > prevGifts[giftName] ? currGifts[giftName] - prevGifts[giftName] : 0);
      if (delta > 0 && delta <= 500) {
        changes.push({ itemName: giftName, amount: delta, confirmed: true });
      }
    }

    return changes;
  }

  recordCraft(craftType, qty = 1) {
    const n = Math.max(0, Math.floor(Number(qty) || 0));
    if (n <= 0) return;
    if (!this.craftedTotals) this.craftedTotals = { magma_enc: 0, blaze_enc: 0, kuudra_1: 0, kuudra_5: 0 };
    if (!this.sessionCraftedTotals) this.sessionCraftedTotals = { magma_enc: 0, blaze_enc: 0, kuudra_1: 0, kuudra_5: 0 };
    this.craftedTotals[craftType] = (this.craftedTotals[craftType] || 0) + n;
    this.sessionCraftedTotals[craftType] = (this.sessionCraftedTotals[craftType] || 0) + n;
    this.totals.totalCrafted[craftType] = (this.totals.totalCrafted[craftType] || 0) + n;
    this.emit();
  }

  _extractEnchantedItemCounts(st) {
    const out = { magma_enc: 0, blaze_enc: 0 };
    if (!st || typeof st !== "object") return out;

    const classifyKey = (raw) => {
      const s = String(raw || "").toLowerCase();
      if (!s) return null;
      if ((s.includes("magma") && (s.includes("ench") || s.includes("encant"))) || s === "ench_magma_cream" || s === "enchanted_magma_cream") {
        return "magma_enc";
      }
      if ((s.includes("blaze") && (s.includes("ench") || s.includes("encant"))) || s === "ench_blaze_rod" || s === "enchanted_blaze_rod") {
        return "blaze_enc";
      }
      return null;
    };

    const scanBox = (box) => {
      if (!box) return;
      if (Array.isArray(box)) {
        for (const item of box) {
          if (!item || typeof item !== "object") continue;
          const cat = classifyKey(item.id || item.item || item.nome || item.key || item.tipo);
          const q = typeof item.qtd === "number" ? item.qtd
            : (typeof item.quantidade === "number" ? item.quantidade
            : (typeof item.count === "number" ? item.count
            : (typeof item.amount === "number" ? item.amount : 0)));
          if (cat && q > 0) out[cat] += q;
        }
      } else if (typeof box === "object") {
        for (const [k, v] of Object.entries(box)) {
          const cat = classifyKey(k);
          if (cat && typeof v === "number" && v > 0) {
            out[cat] += v;
          } else if (v && typeof v === "object") {
            const innerCat = cat || classifyKey(v.id || v.nome || v.item);
            const q = typeof v.qtd === "number" ? v.qtd : (typeof v.quantidade === "number" ? v.quantidade : 0);
            if (innerCat && q > 0) out[innerCat] += q;
          }
        }
      }
    };

    scanBox(st.inventario);
    scanBox(st.itens);
    scanBox(st.usaveis);
    scanBox(st.mochila);
    scanBox(st.bau);
    scanBox(st.saco);
    scanBox(st.colecoes);
    return out;
  }

  formatDhmsUpper(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}D`);
    if (hours > 0 || days > 0) parts.push(`${hours}H`);
    if (minutes > 0) parts.push(`${minutes}M`);
    parts.push(`${seconds}S`);
    return parts.join(" ");
  }

  formatHms(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    const hh = String(hours).padStart(2, "0");
    const mm = String(minutes).padStart(2, "0");
    const ss = String(seconds).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  _parseDaysHoursToMs(rawText) {
    if (typeof rawText === "number" && Number.isFinite(rawText) && rawText > 0) {
      // If numeric seconds or ms
      return rawText > 1e10 ? rawText : rawText * 1000;
    }
    if (!rawText || typeof rawText !== "string") return null;
    let totalMs = 0;
    let matched = false;
    const dMatch = rawText.match(/(\d+)\s*d\b/i);
    const hMatch = rawText.match(/(\d+)\s*h\b/i);
    const mMatch = rawText.match(/(\d+)\s*m\b/i);
    const sMatch = rawText.match(/(\d+)\s*s\b/i);
    const hmsMatch = rawText.match(/(\d+):(\d{1,2}):(\d{1,2})/);
    if (hmsMatch) {
      const h = Number(hmsMatch[1]) || 0;
      const m = Number(hmsMatch[2]) || 0;
      const s = Number(hmsMatch[3]) || 0;
      return ((h * 3600) + (m * 60) + s) * 1000;
    }
    if (dMatch) { totalMs += Number(dMatch[1]) * 86400000; matched = true; }
    if (hMatch) { totalMs += Number(hMatch[1]) * 3600000; matched = true; }
    if (mMatch) { totalMs += Number(mMatch[1]) * 60000; matched = true; }
    if (sMatch) { totalMs += Number(sMatch[1]) * 1000; matched = true; }
    return matched ? totalMs : null;
  }

  _loadPersistedProfileStats() {
    try {
      if (typeof localStorage === "undefined") return;
      const raw = localStorage.getItem("idledeck_profile_stats_v1");
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.characterName === "string" && parsed.characterName.trim()) {
          this.characterName = parsed.characterName.trim();
        }
        if (typeof parsed.onlineTimeMs === "number" && parsed.onlineTimeMs >= 0) {
          this.onlineTimeMs = parsed.onlineTimeMs;
        }
        if (typeof parsed.offlineTimeMs === "number" && parsed.offlineTimeMs >= 0) {
          this.offlineTimeMs = parsed.offlineTimeMs;
        }
        if (typeof parsed.lastPlaytimeSyncMs === "number" && parsed.lastPlaytimeSyncMs > 0) {
          this.lastPlaytimeSyncMs = parsed.lastPlaytimeSyncMs;
        }
      }
    } catch (_) {}
  }

  _savePersistedProfileStats() {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem("idledeck_profile_stats_v1", JSON.stringify({
        characterName: this.characterName || "Gummy",
        onlineTimeMs: this.onlineTimeMs || 0,
        offlineTimeMs: this.offlineTimeMs || 0,
        lastPlaytimeSyncMs: this.lastPlaytimeSyncMs || Date.now()
      }));
    } catch (_) {}
  }

  syncDomProfileStats(doc = typeof document !== "undefined" ? document : null) {
    if (!doc || !doc.body) return;
    try {
      const bodyText = doc.body.innerText || "";
      const hasProfileModal = /Tempo\s+online/i.test(bodyText) && /Tempo\s+de\s+jogo\s*\(com\s+offline\)/i.test(bodyText);
      if (!hasProfileModal) return;

      this.characterName = "Gummy";

      const durPattern = "(\\d+\\s*d(?:\\s*\\d+\\s*h)?(?:\\s*\\d+\\s*m)?(?:\\s*\\d+\\s*s)?|\\d+\\s*h(?:\\s*\\d+\\s*m)?(?:\\s*\\d+\\s*s)?|\\d+:\\d{1,2}:\\d{1,2})";
      const onlineLineMatch = bodyText.match(new RegExp("Tempo\\s+online[\\s:]+" + durPattern, "i"));
      const totalPlayLineMatch = bodyText.match(new RegExp("Tempo\\s+de\\s+jogo\\s*\\(com\\s+offline\\)[\\s:]+" + durPattern, "i"));

      let nextOnlineMs = null;
      let nextTotalMs = null;

      if (onlineLineMatch && onlineLineMatch[1]) {
        nextOnlineMs = this._parseDaysHoursToMs(onlineLineMatch[1].trim());
      }
      if (totalPlayLineMatch && totalPlayLineMatch[1]) {
        nextTotalMs = this._parseDaysHoursToMs(totalPlayLineMatch[1].trim());
      }

      if (nextOnlineMs !== null) {
        const onlineChanged = nextOnlineMs !== this.onlineTimeMs;
        this.onlineTimeMs = nextOnlineMs;
        if (onlineChanged || this.lastPlaytimeSyncMs === null) {
          this.lastPlaytimeSyncMs = Date.now();
        }
      }
      if (nextTotalMs !== null) {
        this.offlineTimeMs = Math.max(0, nextTotalMs);
        if (this.lastPlaytimeSyncMs === null) {
          this.lastPlaytimeSyncMs = Date.now();
        }
      }

      if (nextOnlineMs !== null || nextTotalMs !== null || hasProfileModal) {
        this._savePersistedProfileStats();
      }
    } catch (_) {}
  }

  getLivePlaytimeSummary(nowMs = Date.now()) {
    const elapsedSinceSync = this.lastPlaytimeSyncMs ? Math.max(0, nowMs - this.lastPlaytimeSyncMs) : 0;
    const liveOnlineMs = Math.max(0, this.onlineTimeMs || 0) + elapsedSinceSync;
    const liveOfflineMs = Math.max(0, this.offlineTimeMs || 0);
    return {
      onlineMs: liveOnlineMs,
      offlineMs: liveOfflineMs,
      onlineHms: this.formatDhmsUpper(liveOnlineMs),
      offlineHms: this.formatDhmsUpper(liveOfflineMs)
    };
  }

  setVisibleInventorySnapshot(snap = {}) {
    if (!snap || typeof snap !== "object") return;
    this.visibleInventory = {
      magmaEnc: Math.max(0, Math.floor(Number(snap.magmaEnc) || 0)),
      blazeEnc: Math.max(0, Math.floor(Number(snap.blazeEnc) || 0)),
      magmaBase: Math.max(0, Math.floor(Number(snap.magmaBase) || 0)),
      blazeBase: Math.max(0, Math.floor(Number(snap.blazeBase) || 0)),
      hasVisibleSlots: Boolean(snap.hasVisibleSlots),
      updatedAt: Date.now()
    };
  }

  _extractStoredInventoryCounts(st = {}) {
    let chestsMagmaEnc = 0;
    let chestsBlazeEnc = 0;
    let chestsMagmaBase = 0;
    let chestsBlazeBase = 0;

    let sackMagmaRaw = 0;
    let sackBlazeRaw = 0;

    let stateInvMagmaEnc = 0;
    let stateInvBlazeEnc = 0;
    let stateInvMagmaBase = 0;
    let stateInvBlazeBase = 0;

    const classifyToTarget = (bucketKind, rawKey, rawQty) => {
      if (typeof rawQty !== "number" || !Number.isFinite(rawQty) || rawQty <= 0) return;
      const low = String(rawKey || "").toLowerCase();
      if (!low) return;

      const isMagmaEnc = low === "ench_magma_cream" || low.includes("magma_enc") || low.includes("creme_magma_enc");
      const isBlazeEnc = low === "ench_blaze_rod" || low.includes("blaze_enc") || low.includes("vara_blaze_enc");
      const isMagmaBase = !isMagmaEnc && low === "magma_cream";
      const isBlazeBase = !isBlazeEnc && low === "blaze_rod";

      if (bucketKind === "saco") {
        // No Saco: conta apenas creme de magma comum (e blaze comum), nunca encantado
        if (isMagmaBase) sackMagmaRaw += rawQty;
        else if (isBlazeBase) sackBlazeRaw += rawQty;
      } else if (bucketKind === "inv") {
        if (isMagmaEnc) stateInvMagmaEnc += rawQty;
        else if (isBlazeEnc) stateInvBlazeEnc += rawQty;
        else if (isMagmaBase) stateInvMagmaBase += rawQty;
        else if (isBlazeBase) stateInvBlazeBase += rawQty;
      } else {
        // Baús / Ender / Bolsas em `guardado`
        if (isMagmaEnc) chestsMagmaEnc += rawQty;
        else if (isBlazeEnc) chestsBlazeEnc += rawQty;
        else if (isMagmaBase) chestsMagmaBase += rawQty;
        else if (isBlazeBase) chestsBlazeBase += rawQty;
      }
    };

    const scanBucket = (bucketKind, bucket) => {
      if (!bucket || typeof bucket !== "object") return;
      if (Array.isArray(bucket)) {
        for (const entry of bucket) {
          if (!entry || typeof entry !== "object") continue;
          const itemKey = entry.id || entry.item || entry.itemId || entry.nome || entry.tipo;
          const qtyVal = Number(entry.qtd ?? entry.quantidade ?? entry.count ?? entry.amount ?? entry.stack ?? 0);
          classifyToTarget(bucketKind, itemKey, qtyVal);
        }
        return;
      }
      for (const [itemId, qty] of Object.entries(bucket)) {
        if (typeof qty === "number") {
          classifyToTarget(bucketKind, itemId, qty);
        } else if (qty && typeof qty === "object") {
          const itemKey = qty.id || qty.item || qty.nome || itemId;
          const qtyVal = Number(qty.qtd ?? qty.quantidade ?? qty.count ?? qty.amount ?? qty.stack ?? 0);
          classifyToTarget(bucketKind, itemKey, qtyVal);
        }
      }
    };

    const guardado = st && typeof st.guardado === "object" && st.guardado !== null ? st.guardado : {};
    for (const [containerKey, bucket] of Object.entries(guardado)) {
      const cKey = String(containerKey || "").toLowerCase();
      if (cKey === "saco" || cKey.startsWith("saco")) {
        scanBucket("saco", bucket);
      } else {
        scanBucket("bau", bucket);
      }
    }

    for (const topKey of ["inventario", "hotbar", "barra", "mochila", "itens", "slots"]) {
      if (st && st[topKey]) {
        scanBucket("inv", st[topKey]);
      }
    }

    const sackMagmaEncTotal = Math.floor(sackMagmaRaw / 160);
    const sackBlazeEncTotal = Math.floor(sackBlazeRaw / 160);

    return {
      chestsMagmaEnc,
      chestsBlazeEnc,
      chestsMagmaBase,
      chestsBlazeBase,
      sackMagmaEncTotal,
      sackBlazeEncTotal,
      sackMagmaRaw,
      sackBlazeRaw,
      stateInvMagmaEnc,
      stateInvBlazeEnc,
      stateInvMagmaBase,
      stateInvBlazeBase
    };
  }

  checkMinuteInventoryChanges(nowMs = Date.now()) {
    if (!this._lastMinuteCheckMs) {
      this._lastMinuteCheckMs = nowMs;
    }
    if (nowMs - this._lastMinuteCheckMs < 60000) {
      return false;
    }
    this._lastMinuteCheckMs = nowMs;

    const st = this.lastAccountSnapshot || {};
    const loc = this._extractStoredInventoryCounts(st);
    const vis = this.visibleInventory || { magmaEnc: 0, blazeEnc: 0 };

    const currentSnapshot = {
      bauMagma: loc.chestsMagmaEnc || 0,
      bauBlaze: loc.chestsBlazeEnc || 0,
      sacoMagma: loc.sackMagmaRaw || 0,
      sacoBlaze: loc.sackBlazeRaw || 0,
      invMagma: Math.max(vis.magmaEnc || 0, loc.stateInvMagmaEnc || 0, this.chestWithdrawnMagmaEnc || 0),
      invBlaze: Math.max(vis.blazeEnc || 0, loc.stateInvBlazeEnc || 0, this.chestWithdrawnBlazeEnc || 0)
    };

    const prev = this._minuteCheckSnapshot;
    this._minuteCheckSnapshot = currentSnapshot;

    if (!prev) return false;
    const changed =
      prev.bauMagma !== currentSnapshot.bauMagma ||
      prev.bauBlaze !== currentSnapshot.bauBlaze ||
      prev.sacoMagma !== currentSnapshot.sacoMagma ||
      prev.sacoBlaze !== currentSnapshot.sacoBlaze ||
      prev.invMagma !== currentSnapshot.invMagma ||
      prev.invBlaze !== currentSnapshot.invBlaze;

    if (changed) {
      this.emit();
    }
    return changed;
  }

  getGiftsSummary() {
    const st = this.lastAccountSnapshot || {};
    const presentesDia = st && typeof st.presentesDia === "object" && st.presentesDia !== null ? st.presentesDia : {};

    let vermelho = Number(presentesDia.red_gift ?? presentesDia.presente_vermelho ?? presentesDia.vermelho ?? 0) || 0;
    let verde = Number(presentesDia.green_gift ?? presentesDia.presente_verde ?? presentesDia.verde ?? 0) || 0;
    let branco = Number(presentesDia.white_gift ?? presentesDia.presente_branco ?? presentesDia.branco ?? 0) || 0;

    const guardado = st && typeof st.guardado === "object" && st.guardado !== null ? st.guardado : {};
    for (const bucket of Object.values(guardado)) {
      if (!bucket || typeof bucket !== "object") continue;
      if (typeof bucket.red_gift === "number") vermelho = Math.max(vermelho, bucket.red_gift);
      if (typeof bucket.green_gift === "number") verde = Math.max(verde, bucket.green_gift);
      if (typeof bucket.white_gift === "number") branco = Math.max(branco, bucket.white_gift);
    }

    return {
      vermelho: Math.max(0, Math.floor(vermelho)),
      verde: Math.max(0, Math.floor(verde)),
      branco: Math.max(0, Math.floor(branco))
    };
  }

  getMagmaFullStatus() {
    const kp = this.getKuudraCraftProgress(1);
    const st = this.lastAccountSnapshot || {};
    const loc = this._extractStoredInventoryCounts(st);
    const vis = this.visibleInventory || { magmaEnc: 0, hasVisibleSlots: false };

    const sackCap = (typeof window !== "undefined" && window.__IDLEDECK_SACK_CAP__)
      ? Number(window.__IDLEDECK_SACK_CAP__)
      : 20160;
    const domSackQty = (typeof window !== "undefined" && typeof window.__IDLEDECK_SACK_MAGMA_QTY__ === "number")
      ? window.__IDLEDECK_SACK_MAGMA_QTY__
      : null;
    const sackRawQty = Math.max(Number(loc.sackMagmaRaw) || 0, typeof domSackQty === "number" ? domSackQty : 0);
    const sackFull = sackRawQty >= sackCap;

    const invMagmaItems = Math.max(
      Number(vis.magmaEnc) || 0,
      Number(loc.stateInvMagmaEnc) || 0,
      Number(this.chestWithdrawnMagmaEnc) || 0
    );
    const invFull = invMagmaItems >= 256 || (Array.isArray(st.bolsas) && st.mochilaCheia === true);

    const gifts = this.getGiftsSummary();

    return {
      sackFull,
      sackRawQty,
      sackCap,
      invFull,
      invMagmaItems,
      bausMagmaEnc: loc.chestsMagmaEnc || 0,
      sacosMagmaEnc: Math.floor(sackRawQty / 160),
      totalMagmaEnc: kp?.kuudra1?.materials?.[0]?.haveTotal || 0,
      gifts,
      characterName: this.characterName || "Gummy",
      accountId: this.accountId || st.id || "—"
    };
  }

  getKuudraCraftProgress(targetKeys = 1) {
    const qtyTarget = Math.max(1, Math.min(1000, Math.floor(Number(targetKeys) || 1)));
    const st = this.lastAccountSnapshot || {};
    const nowMs = Date.now();
    this.checkMinuteInventoryChanges(nowMs);

    const activeTimeMs = this.currentWave.active ? Math.max(0, nowMs - this.currentWave.startTime) : 0;
    const totalHours = (this.totals.totalTimeMs + activeTimeMs) / 3600000;

    const getSessionDropQty = (tokens) => {
      let sum = 0;
      for (const [k, q] of Object.entries(this.totals.totalDrops || {})) {
        const low = k.toLowerCase();
        if (tokens.some((t) => low.includes(t))) sum += q || 0;
      }
      for (const [k, data] of Object.entries(this.currentWave.drops || {})) {
        const low = k.toLowerCase();
        if (tokens.some((t) => low.includes(t))) sum += data?.qty || 0;
      }
      return sum;
    };

    const sessionMagmaBase = getSessionDropQty(["magma"]);
    const sessionBlazeBase = getSessionDropQty(["blaze"]);
    const sessionCrimson = getSessionDropQty(["crimson_essence", "essencia_carmesim", "carmesim", "crimson"]);
    const sessionTooth = getSessionDropQty(["kuudra_tooth", "dente", "tooth"]);

    const vis = this.visibleInventory || {
      magmaEnc: 0,
      blazeEnc: 0,
      magmaBase: 0,
      blazeBase: 0,
      hasVisibleSlots: false
    };
    const loc = this._extractStoredInventoryCounts(st);

    // 1. Baús: itens encantados guardados nos baús
    const bausMagmaEnc = loc.chestsMagmaEnc || 0;
    const bausBlazeEnc = loc.chestsBlazeEnc || 0;

    // Detecta retirada do baú para o inventário (1 clique = 64, shift = todos os 347)
    if (this._prevChestsMagmaEnc !== null && bausMagmaEnc !== this._prevChestsMagmaEnc) {
      const diffMagma = this._prevChestsMagmaEnc - bausMagmaEnc;
      if (diffMagma > 0) {
        this.chestWithdrawnMagmaEnc = Math.max(0, (this.chestWithdrawnMagmaEnc || 0) + diffMagma);
      } else {
        this.chestWithdrawnMagmaEnc = Math.max(0, (this.chestWithdrawnMagmaEnc || 0) + diffMagma);
      }
    }
    this._prevChestsMagmaEnc = bausMagmaEnc;

    if (this._prevChestsBlazeEnc !== null && bausBlazeEnc !== this._prevChestsBlazeEnc) {
      const diffBlaze = this._prevChestsBlazeEnc - bausBlazeEnc;
      this.chestWithdrawnBlazeEnc = Math.max(0, (this.chestWithdrawnBlazeEnc || 0) + diffBlaze);
    }
    this._prevChestsBlazeEnc = bausBlazeEnc;

    // 2. Inventário: itens encantados retirados do baú para o inv ou lidos nos slots visíveis/estado
    const domOrStateInvMagmaEnc = (vis.magmaEnc || 0) + (loc.stateInvMagmaEnc || 0);
    const invMagmaEnc = Math.max(domOrStateInvMagmaEnc, this.chestWithdrawnMagmaEnc || 0);

    const domOrStateInvBlazeEnc = (vis.blazeEnc || 0) + (loc.stateInvBlazeEnc || 0);
    const invBlazeEnc = Math.max(domOrStateInvBlazeEnc, this.chestWithdrawnBlazeEnc || 0);

    // 3. Sacos: apenas Creme de Magma comum (não encantado) convertido a cada 160
    const sackRawMagma = loc.sackMagmaRaw || 0;
    const sacosMagmaEnc = Math.floor(sackRawMagma / 160);
    const sacosBlazeEnc = Math.floor((loc.sackBlazeRaw || 0) / 160);

    // Soma total disponível nos 3 lugares (Inventário + Baús + Sacos)
    const realMagmaEnc = invMagmaEnc + bausMagmaEnc + sacosMagmaEnc;
    const realBlazeEnc = invBlazeEnc + bausBlazeEnc + sacosBlazeEnc;

    const realMagmaBaseTotal =
      (vis.magmaBase || 0) + (loc.stateInvMagmaBase || 0) +
      (loc.chestsMagmaBase || 0) + sackRawMagma + (realMagmaEnc * 160);
    const realBlazeBaseTotal =
      (vis.blazeBase || 0) + (loc.stateInvBlazeBase || 0) +
      (loc.chestsBlazeBase || 0) + (loc.sackBlazeRaw || 0) + (realBlazeEnc * 160);

    const combinedCrimson = (typeof st.essenciaCarmesim === "number" ? st.essenciaCarmesim : 0) +
      (st.guardado && typeof st.guardado === "object"
        ? Object.values(st.guardado).reduce((acc, b) => acc + (Number(b?.essencia_carmesim) || 0), 0)
        : 0);

    const combinedTooth = st.guardado && typeof st.guardado === "object"
      ? Object.values(st.guardado).reduce((acc, b) => acc + (Number(b?.dente_kuudra) || 0), 0)
      : 0;

    const calcCraft = (perKeyMaterials) => {
      const scaledMaterials = perKeyMaterials.map((m) => {
        const neededTotal = m.perKey * qtyTarget;
        const haveTotal = Math.max(0, Math.floor(Number(m.have) || 0));
        const missingTotal = Math.max(0, neededTotal - haveTotal);
        const pct = neededTotal > 0 ? Math.min(100, (haveTotal / neededTotal) * 100) : 100;
        const baseHave = m.baseHave;
        const baseNeeded = neededTotal * (m.baseMultiplier || 1);
        const baseMissing = Math.max(0, baseNeeded - baseHave);
        return {
          ...m,
          neededTotal,
          haveTotal,
          missingTotal,
          pct,
          baseHave,
          baseNeeded,
          baseMissing
        };
      });

      const craftableNow = Math.min(
        ...scaledMaterials.map((m) => Math.floor(m.haveTotal / Math.max(1, m.perKey)))
      );
      const overallPct = scaledMaterials.length
        ? Math.min(100, scaledMaterials.reduce((acc, m) => acc + m.pct, 0) / scaledMaterials.length)
        : 0;

      const activeSeconds = Math.max(0, (this.totals.totalTimeMs + activeTimeMs) / 1000);
      const sessionWeight = Math.min(1, activeSeconds / 180);
      let rawEtaHours = null;

      if (activeSeconds >= 15) {
        for (const m of scaledMaterials) {
          if (m.baseMissing <= 0) continue;
          const sessionRatePerHour = totalHours > 0 ? m.sessionBaseRateSource / totalHours : 0;
          const accountAvgRatePerHour = totalHours > 0 ? (m.baseHave / Math.max(totalHours, 0.25)) : 0;
          const effectiveRatePerHour = sessionRatePerHour > 0
            ? (sessionRatePerHour * (0.35 + 0.65 * sessionWeight)) + (accountAvgRatePerHour * (0.65 * (1 - sessionWeight)) * 0.25)
            : 0;

          if (effectiveRatePerHour > 0) {
            const h = m.baseMissing / effectiveRatePerHour;
            if (rawEtaHours === null || h > rawEtaHours) {
              rawEtaHours = h;
            }
          }
        }
      }

      if (!this._craftEtaSmooth) {
        this._craftEtaSmooth = {};
      }
      const craftKey = `${qtyTarget}:${scaledMaterials.map((x) => `${x.name}:${x.perKey}`).join("|")}`;
      let etaHours = rawEtaHours;
      if (rawEtaHours !== null && Number.isFinite(rawEtaHours)) {
        const prevSmooth = this._craftEtaSmooth[craftKey];
        if (typeof prevSmooth === "number" && Number.isFinite(prevSmooth) && prevSmooth > 0) {
          const alpha = 0.22;
          etaHours = prevSmooth * (1 - alpha) + rawEtaHours * alpha;
        }
        this._craftEtaSmooth[craftKey] = etaHours;
      } else {
        etaHours = null;
      }

      return {
        targetKeys: qtyTarget,
        craftableNow,
        overallPct,
        etaHours,
        etaStabilizing: activeSeconds < 15 && scaledMaterials.some((m) => m.baseMissing > 0),
        materials: scaledMaterials
      };
    };

    const kuudra1 = calcCraft([
      {
        name: "Creme de Magma Enc.",
        perKey: 8,
        have: realMagmaEnc,
        sessionHave: Math.floor(sessionMagmaBase / 160),
        baseHave: realMagmaBaseTotal,
        baseMultiplier: 160,
        sessionBaseRateSource: sessionMagmaBase > 0 ? sessionMagmaBase : realMagmaBaseTotal,
        unitNote: `Inv: ${invMagmaEnc.toLocaleString("pt-BR")} · Baús: ${bausMagmaEnc.toLocaleString("pt-BR")} · Sacos: ${sacosMagmaEnc.toLocaleString("pt-BR")}`
      },
      {
        name: "Vara de Blaze Enc.",
        perKey: 8,
        have: realBlazeEnc,
        sessionHave: Math.floor(sessionBlazeBase / 160),
        baseHave: realBlazeBaseTotal,
        baseMultiplier: 160,
        sessionBaseRateSource: sessionBlazeBase > 0 ? sessionBlazeBase : realBlazeBaseTotal,
        unitNote: `Inv: ${invBlazeEnc.toLocaleString("pt-BR")} · Baús: ${bausBlazeEnc.toLocaleString("pt-BR")} · Sacos: ${sacosBlazeEnc.toLocaleString("pt-BR")}`
      }
    ]);

    const kuudra5 = calcCraft([
      {
        name: "Essência Carmesim",
        perKey: 640,
        have: combinedCrimson,
        sessionHave: sessionCrimson,
        baseHave: combinedCrimson,
        baseMultiplier: 1,
        sessionBaseRateSource: sessionCrimson > 0 ? sessionCrimson : combinedCrimson,
        unitNote: `Guardado/Conta · Sessão: ${sessionCrimson.toLocaleString("pt-BR")}`
      },
      {
        name: "Dente de Kuudra",
        perKey: 40,
        have: combinedTooth,
        sessionHave: sessionTooth,
        baseHave: combinedTooth,
        baseMultiplier: 1,
        sessionBaseRateSource: sessionTooth > 0 ? sessionTooth : combinedTooth,
        unitNote: `Guardado · Sessão: ${sessionTooth.toLocaleString("pt-BR")}`
      },
      {
        name: "Creme de Magma Enc.",
        perKey: 128,
        have: realMagmaEnc,
        sessionHave: Math.floor(sessionMagmaBase / 160),
        baseHave: realMagmaBaseTotal,
        baseMultiplier: 160,
        sessionBaseRateSource: sessionMagmaBase > 0 ? sessionMagmaBase : realMagmaBaseTotal,
        unitNote: `Inv: ${invMagmaEnc.toLocaleString("pt-BR")} · Baús: ${bausMagmaEnc.toLocaleString("pt-BR")} · Sacos: ${sacosMagmaEnc.toLocaleString("pt-BR")}`
      }
    ]);

    return { targetKeys: qtyTarget, kuudra1, kuudra5 };
  }

  getGiftRngStats() {
    const activeTimeMs = this.currentWave.active ? Math.max(0, Date.now() - this.currentWave.startTime) : 0;
    const totalTimeMs = this.totals.totalTimeMs + activeTimeMs;
    const totalHours = totalTimeMs / 3600000;

    const brancoSession = Math.max(0, (this.totals.totalDrops["Presente Branco"] || 0) + (this.currentWave.drops["Presente Branco"]?.qty || 0));
    const verdeSession = Math.max(0, (this.totals.totalDrops["Presente Verde"] || 0) + (this.currentWave.drops["Presente Verde"]?.qty || 0));
    const vermelhoSession = Math.max(0, (this.totals.totalDrops["Presente Vermelho"] || 0) + (this.currentWave.drops["Presente Vermelho"]?.qty || 0));
    const totalSessionGifts = brancoSession + verdeSession + vermelhoSession;

    const clampPct = (val) => Math.min(100, Math.max(0, val));

    const brancoRngPct = totalSessionGifts > 0 ? clampPct((brancoSession / totalSessionGifts) * 100) : 0;
    const verdeRngPct = totalSessionGifts > 0 ? clampPct((verdeSession / totalSessionGifts) * 100) : 0;
    const vermelhoRngPct = totalSessionGifts > 0 ? clampPct(100 - brancoRngPct - verdeRngPct) : 0;

    const calcEntry = (name, sessionCount, rngDropPct) => {
      const oneInGifts = sessionCount > 0 ? Math.max(1, Math.round(totalSessionGifts / sessionCount)) : null;
      const perHour = (totalHours > 0 && sessionCount > 0) ? sessionCount / totalHours : 0;
      return {
        name,
        sessionCount,
        rngDropPct,
        oneInGifts,
        perHour
      };
    };

    return {
      totalSessionGifts,
      branco: calcEntry("Presente Branco", brancoSession, brancoRngPct),
      verde: calcEntry("Presente Verde", verdeSession, verdeRngPct),
      vermelho: calcEntry("Presente Vermelho", vermelhoSession, vermelhoRngPct)
    };
  }

  startWave(waveNumber, nowMs = Date.now(), confirmedWave = true) {
    if (this.currentWave.active) {
      this.endWave(nowMs, waveNumber);
    }
    const resolvedNum = waveNumber || (this.currentWave.number > 0 ? this.currentWave.number + 1 : 1);
    this.currentWave = {
      number: resolvedNum,
      mode: this.mode,
      tierLabel: this._buildTierLabel(this.lastAccountSnapshot, resolvedNum),
      active: true,
      startTime: nowMs,
      elapsedMs: 0,
      xp: 0,
      drops: {},
      unconfirmedFlag: !confirmedWave,
      waveNumberConfirmed: confirmedWave
    };
    this.emit();
  }

  _buildTierLabel(st, waveNum) {
    if (this.mode === "Catacumbas") {
      const floor = st?.catacumba?.andar || st?.cataAndar;
      return floor ? `Andar ${floor}` : `Corrida #${waveNum}`;
    }
    if (this.mode === "Kuudra") {
      const tier = st?.kuudraFeito;
      return tier ? `Kuudra T${tier}` : `Onda #${waveNum}`;
    }
    if (this.mode === "Dragões") {
      return `Onda #${waveNum}`;
    }
    return `Onda #${waveNum}`;
  }

  registerEvent({ type, amount, itemName, confirmed = true, nowMs = Date.now() }) {
    if (!amount || amount <= 0) return;

    if (!this.currentWave.active && this.mode === "Tumba Ardente") {
      const hint = this.extractRealActiveWave(this.lastAccountSnapshot || {});
      const startNum = hint.wave || (this.currentWave.number > 0 ? this.currentWave.number : 1);
      this.startWave(startNum, nowMs, hint.confirmed);
    }
    if (!this.currentWave.active) return;

    if (!confirmed) {
      this.currentWave.unconfirmedFlag = true;
    }

    if (type === "XP") {
      this.currentWave.xp += amount;
    } else if (type === "DROP") {
      if (amount > 20160) return;
      if (!this.currentWave.drops[itemName]) {
        this.currentWave.drops[itemName] = { qty: 0, confirmed: true };
      }
      this.currentWave.drops[itemName].qty += amount;
      if (!confirmed) {
        this.currentWave.drops[itemName].confirmed = false;
      }

      if (this.isRareDrop(itemName)) {
        this.totals.rareDropsCount += amount;
        this.totals.lastRareDropLabel = itemName;
        this.totals.runsSinceRareDrop = 0;
      }
    }
    this.emit();
  }

  endWave(nowMs = Date.now(), nextWaveHint = null) {
    if (!this.currentWave.active) return;

    const totalDurationMs = Math.max(0, nowMs - this.currentWave.startTime);
    const startWaveNum = this.currentWave.number || 1;
    const gap = (typeof nextWaveHint === "number" && nextWaveHint > startWaveNum)
      ? (nextWaveHint - startWaveNum)
      : 1;

    const perWaveDurationMs = Math.round(totalDurationMs / gap);
    const perWaveXp = Math.round((this.currentWave.xp || 0) / gap);

    for (let offset = 0; offset < gap; offset++) {
      const waveNum = startWaveNum + offset;
      const isFirst = offset === 0;
      const waveDrops = isFirst ? this.currentWave.drops : {};
      const hadRare = Object.keys(waveDrops).some((k) => this.isRareDrop(k));

      const completed = {
        ...this.currentWave,
        number: waveNum,
        active: false,
        elapsedMs: perWaveDurationMs,
        xp: perWaveXp,
        drops: waveDrops,
        tierLabel: this._buildTierLabel(this.lastAccountSnapshot, waveNum)
      };

      this.history.unshift(completed);
      if (this.history.length > 40) this.history.pop();

      this.allHistory.unshift(completed);
      if (this.allHistory.length > 80) this.allHistory.pop();

      this.totals.wavesCompleted += 1;
      this.totals.totalTimeMs += perWaveDurationMs;
      this.totals.totalXp += perWaveXp;

      if (!hadRare) {
        this.totals.runsSinceRareDrop += 1;
      }

      if (isFirst) {
        for (const [item, data] of Object.entries(waveDrops)) {
          this.totals.totalDrops[item] = (this.totals.totalDrops[item] || 0) + data.qty;
        }
      }
    }

    this.currentWave.active = false;
    this.emit();
  }

  ingestCombatAction(payload) {
    if (!payload || typeof payload !== "object") return;
    const nowMs = Date.now();
    const waveHint = this.extractWaveFromAction(payload);
    if (waveHint !== null) {
      if (this.currentWave.active && this.currentWave.number !== waveHint) {
        this.endWave(nowMs, waveHint);
        this.startWave(waveHint, nowMs, true);
      } else if (!this.currentWave.active) {
        this.startWave(waveHint, nowMs, true);
      } else {
        this.currentWave.number = waveHint;
        this.currentWave.waveNumberConfirmed = true;
      }
    }
  }

  extractWaveFromAction(p) {
    for (const k of ["onda", "ondaAtual", "wave", "currentWave"]) {
      if (typeof p[k] === "number" && p[k] > 0) return p[k];
    }
    if (p.tumba && typeof p.tumba.onda === "number") return p.tumba.onda;
    return null;
  }

  ingestAccountState(st) {
    if (!this.ensureAccount(st)) return;
    if (!this.accountId || st.id === this.accountId) {
      const rawCharName = st.nome || st.nick || st.personagem || st.jogador || st.username || st.usuario || st.perfil?.nome || st.perfil?.nick || null;
      if (typeof rawCharName === "string" && rawCharName.trim()) {
        this.characterName = rawCharName.trim();
      }
    }
    const rawOnline = st.tempoOnline ?? st.onlineTime ?? st.tempo_online ?? null;
    const parsedOnline = this._parseDaysHoursToMs(rawOnline);
    if (parsedOnline !== null) {
      this.onlineTimeMs = parsedOnline;
      this.lastPlaytimeSyncMs = Date.now();
    }
    const rawOffline = st.tempoOffline ?? st.offlineTime ?? st.tempo_offline ?? null;
    const parsedOffline = this._parseDaysHoursToMs(rawOffline);
    if (parsedOffline !== null) {
      this.offlineTimeMs = parsedOffline;
      this.lastPlaytimeSyncMs = Date.now();
    }

    const nowMs = typeof st.agora === "number" ? st.agora : Date.now();
    this.detectModeFromAccount(st);

    const areaName = st.area || "Desconhecida";
    const subName = st.camada || st.voltaCombate || "";
    const locKey = subName ? `${areaName} (${subName})` : areaName;
    this.location.area = areaName;
    this.location.subLocation = subName || "—";

    if (this.lastTickMs !== null) {
      const dt = Math.min(10000, Math.max(0, nowMs - this.lastTickMs));
      this.location.timeByLocationMs[locKey] = (this.location.timeByLocationMs[locKey] || 0) + dt;
    }
    this.lastTickMs = nowMs;

    const prev = this.lastAccountSnapshot;
    const currentXp = this.extractCombatXp(st);
    const activeWaveInfo = this.extractRealActiveWave(st);
    const progOnda = typeof st?.prog?.onda === "number" ? st.prog.onda : null;
    const inCombat = Boolean(st?.mana?.luta) || areaName === "tumba";

    if (!prev) {
      this.lastProgOnda = progOnda;
      const initialWave = activeWaveInfo.wave || (inCombat ? 1 : 0);
      if (initialWave > 0 && !this.currentWave.active) {
        this.startWave(initialWave, nowMs, activeWaveInfo.confirmed);
      }
      this.lastAccountSnapshot = {
        ...st,
        combateXp: currentXp,
        colecoes: st.colecoes ? { ...st.colecoes } : {}
      };
      this.emit();
      return;
    }

    if (activeWaveInfo.wave !== null) {
      if (!this.currentWave.active) {
        this.startWave(activeWaveInfo.wave, nowMs, activeWaveInfo.confirmed);
      } else if (this.currentWave.number !== activeWaveInfo.wave) {
        this.endWave(nowMs, activeWaveInfo.wave);
        this.startWave(activeWaveInfo.wave, nowMs, activeWaveInfo.confirmed);
      } else if (activeWaveInfo.confirmed) {
        this.currentWave.number = activeWaveInfo.wave;
        this.currentWave.waveNumberConfirmed = true;
      }
    } else if (progOnda !== null && this.lastProgOnda !== null && progOnda > this.lastProgOnda) {
      const wavesFinishedDelta = progOnda - this.lastProgOnda;
      const nextNum = Math.max(1, (this.currentWave.number || 0) + wavesFinishedDelta);
      if (this.currentWave.active) {
        this.endWave(nowMs, nextNum);
      }
      this.startWave(nextNum, nowMs, false);
    } else if (!this.currentWave.active && inCombat) {
      const fallbackNum = this.currentWave.number > 0 ? this.currentWave.number : 1;
      this.startWave(fallbackNum, nowMs, false);
    } else if (this.currentWave.active && !inCombat && areaName !== "tumba") {
      this.endWave(nowMs);
    }

    this.lastProgOnda = progOnda;

    if (typeof currentXp === "number" && typeof prev.combateXp === "number" && currentXp > prev.combateXp) {
      this.registerEvent({
        type: "XP",
        amount: currentXp - prev.combateXp,
        confirmed: true,
        nowMs
      });
    }

    const prevEnch = this._extractEnchantedItemCounts(prev);
    const currEnch = this._extractEnchantedItemCounts(st);
    for (const key of ["magma_enc", "blaze_enc"]) {
      const diffEnch = (currEnch[key] || 0) - (prevEnch[key] || 0);
      if (diffEnch > 0 && diffEnch <= 5000) {
        if (!this.craftedTotals) this.craftedTotals = { magma_enc: 0, blaze_enc: 0, kuudra_1: 0, kuudra_5: 0 };
        if (!this.sessionCraftedTotals) this.sessionCraftedTotals = { magma_enc: 0, blaze_enc: 0, kuudra_1: 0, kuudra_5: 0 };
        this.craftedTotals[key] = (this.craftedTotals[key] || 0) + diffEnch;
        this.sessionCraftedTotals[key] = (this.sessionCraftedTotals[key] || 0) + diffEnch;
        this.totals.totalCrafted[key] = (this.totals.totalCrafted[key] || 0) + diffEnch;
      }
    }

    const deltaDrops = this.extractIncrementalAccountDrops(st, prev);
    for (const drop of deltaDrops) {
      this.registerEvent({
        type: "DROP",
        itemName: drop.itemName,
        amount: drop.amount,
        confirmed: drop.confirmed,
        nowMs
      });
    }

    this.lastAccountSnapshot = {
      ...st,
      combateXp: currentXp,
      colecoes: st.colecoes ? { ...st.colecoes } : {}
    };

    this.emit();
  }

  getFilteredHistory() {
    const source = this.periodFilter === "all" ? this.allHistory : this.history;
    if (this.modeFilter === "auto") return source;
    return source.filter((item) => (item.mode || this.mode) === this.modeFilter);
  }

  getSummaryByTier() {
    const rows = this.getFilteredHistory();
    const groups = new Map();

    for (const run of rows) {
      const key = run.tierLabel || `Onda #${run.number}`;
      if (!groups.has(key)) {
        groups.set(key, {
          tier: key,
          runs: 0,
          totalTimeMs: 0,
          totalXp: 0,
          totalMagma: 0
        });
      }
      const g = groups.get(key);
      g.runs += 1;
      g.totalTimeMs += run.elapsedMs || 0;
      g.totalXp += run.xp || 0;
      g.totalMagma += this.getItemQuantity("Magma", run.drops);
    }

    return [...groups.values()].slice(0, 6).map((g) => ({
      tier: g.tier,
      runs: g.runs,
      successRate: "100%",
      avgTimeMs: g.runs > 0 ? g.totalTimeMs / g.runs : 0,
      avgMagma: g.runs > 0 ? g.totalMagma / g.runs : 0,
      avgXp: g.runs > 0 ? g.totalXp / g.runs : 0
    }));
  }

  getAccumulatedDropsTable() {
    const totalRuns = Math.max(1, this.totals.wavesCompleted + (this.currentWave.active ? 1 : 0));
    const combined = {};

    for (const [item, qty] of Object.entries(this.totals.totalDrops || {})) {
      combined[item] = (combined[item] || 0) + qty;
    }
    for (const [item, data] of Object.entries(this.currentWave.drops || {})) {
      combined[item] = (combined[item] || 0) + (data.qty || 0);
    }

    const entries = Object.entries(combined)
      .filter(([, qty]) => qty > 0)
      .sort((a, b) => b[1] - a[1]);

    if (!entries.length) {
      return [
        { item: "Magma", total: 0, avgPerRun: 0 },
        { item: "Blaze Rod", total: 0, avgPerRun: 0 },
        { item: "Carvão", total: 0, avgPerRun: 0 },
        { item: "Osso", total: 0, avgPerRun: 0 }
      ];
    }

    return entries.map(([item, total]) => ({
      item,
      total,
      avgPerRun: total / totalRuns
    }));
  }

  getItemQuantity(itemName, dropsObj) {
    if (!dropsObj) return 0;
    if (dropsObj[itemName]) return dropsObj[itemName].qty || 0;
    if (itemName === "Magma") {
      return (dropsObj["Magma"]?.qty || 0) + (dropsObj["magma"]?.qty || 0);
    }
    return 0;
  }

  getMetrics(targetItem = "Magma") {
    const activeTimeMs = this.currentWave.active ? Math.max(0, Date.now() - this.currentWave.startTime) : 0;
    const totalTimeMs = this.totals.totalTimeMs + activeTimeMs;
    const totalSeconds = totalTimeMs / 1000;
    const totalMinutes = totalTimeMs / 60000;
    const totalHours = totalTimeMs / 3600000;

    const waveItemQty = this.getItemQuantity(targetItem, this.currentWave.drops);
    const completedItemQty = Object.entries(this.totals.totalDrops).reduce((acc, [k, q]) => {
      if (targetItem === "Magma" && (k === "Magma" || k === "magma")) return acc + q;
      return k === targetItem ? acc + q : acc;
    }, 0);

    const totalItemQty = completedItemQty + waveItemQty;
    const wavesCount = this.totals.wavesCompleted;

    return {
      waveItemQty,
      totalItemQty,
      avgItemPerWave: wavesCount > 0 ? completedItemQty / wavesCount : waveItemQty,
      itemsPerSec: totalSeconds > 0 ? totalItemQty / totalSeconds : 0,
      itemsPerMin: totalMinutes > 0 ? totalItemQty / totalMinutes : 0,
      itemsPerHour: totalHours > 0 ? totalItemQty / totalHours : 0,
      runsPerHour: totalHours > 0 ? (wavesCount + (this.currentWave.active ? 1 : 0)) / totalHours : 0,
      xpPerHour: totalHours > 0 ? (this.totals.totalXp + this.currentWave.xp) / totalHours : 0,
      avgXpPerWave: wavesCount > 0 ? this.totals.totalXp / wavesCount : this.currentWave.xp,
      avgTimePerWaveMs: wavesCount > 0 ? this.totals.totalTimeMs / wavesCount : activeTimeMs
    };
  }

  emit() {
    if (this.onUpdate) this.onUpdate(this);
  }
}
