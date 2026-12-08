/* 份额维护后台逻辑 */
(function () {
  "use strict";

  var state = {
    holdings: null,
    dashboard: null,
    serverMode: false,
    importRows: null,
    dirty: false,
  };

  function $(id) { return document.getElementById(id); }

  function num(x, d) {
    if (x === null || x === undefined || isNaN(x)) return "—";
    return Number(x).toLocaleString("zh-CN", {
      minimumFractionDigits: d === undefined ? 2 : d,
      maximumFractionDigits: d === undefined ? 2 : d,
    });
  }

  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function toast(msg) {
    var el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  // ---------- 载入 ----------
  function loadAll() {
    return fetch("api/holdings?t=" + Date.now())
      .then(function (r) {
        if (!r.ok) throw new Error("no api");
        return r.json();
      })
      .then(function (h) {
        state.holdings = h;
        ensureCash();
        state.serverMode = true;
      })
      .catch(function () {
        state.serverMode = false;
        // 走 GitHub 接口读最新一份：Pages 的 data/holdings.json 会被 CDN 缓存，
        // 直接读本地文件可能拿到旧版本，保存时会把台账/持仓整份覆盖掉。
        return fetch("https://api.github.com/repos/" + gh.repo + "/contents/data/holdings.json?ref=" + gh.branch + "&t=" + Date.now(), {
          cache: "no-store",
          headers: { Accept: "application/vnd.github.raw" },
        })
          .then(function (r) { if (!r.ok) throw new Error("gh " + r.status); return r.text(); })
          .then(function (txt) { return JSON.parse(txt); })
          .catch(function () {
            state.loadStale = true;   // 接口读不到，回退到可能被 CDN 缓存的本地文件
            return fetch("data/holdings.json?t=" + Date.now()).then(function (r) { return r.json(); });
          })
          .then(function (h) { state.holdings = h; ensureCash(); });
      })
      .then(function () {
        return fetch("data/dashboard.json?t=" + Date.now())
          .then(function (r) { return r.json(); })
          .catch(function () { return null; });
      })
      .then(function (d) { state.dashboard = d; })
      .then(function () {
        if (state.loadStale) {
          ghMsg("⚠ 未能读取最新数据（GitHub 接口限流或不可达），本次可能载入旧缓存；保存前会自动核对远端台账。", "warn");
        }
        $("mode-badge").textContent = state.serverMode
          ? "本地后台模式：可直接保存并重建"
          : "静态模式：用下方 GitHub Token 直连更新";
        var cm = state.dashboard && state.dashboard.crypto_meta;
        var today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
        if (cm && cm.snapshot_date) {
          var stale = cm.snapshot_date !== today;
          $("fresh-badge").textContent = "加密快照 " + cm.snapshot_date +
            (stale ? "（每日约 07:00 汇总，点上方「立即抓取最新数据」可更新）" : "（已是最新）");
        }
        var bm = (state.dashboard && state.dashboard.meta) || {};
        if (bm.generated_at && $("fresh-badge")) {
          $("fresh-badge").textContent += " · 最近构建：" +
            (bm.build_source === "manual" ? "手动" : "自动") + " " +
            String(bm.generated_at).slice(5, 16).replace("T", " ") +
            (bm.crypto_price_mode === "live" ? "（币价实时）" : "（币价快照）");
        }
        $("save-note").innerHTML = state.serverMode
          ? "当前运行在本地后台（<code>scripts/server.py</code>）：保存后自动写入 <code>data/holdings.json</code> 并立即重建 <code>data/dashboard.json</code>。"
          : "当前为 GitHub Pages 静态页面：填入下方 GitHub Token 后点「保存并计算」，直接提交 <code>data/holdings.json</code> 并触发 Actions 重建。";
        renderTable();
        renderCash();
        renderPoolx();
        renderLedger();
        bindLedger();
        syncGhUi();
        restoreDraftIfAny();
      });
  }

  function restoreDraftIfAny() {
    var raw = null;
    try { raw = localStorage.getItem(DRAFT_KEY); } catch (e) { return; }
    if (!raw) return;
    var d = null;
    try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || !d.data || !d.data.traditional) return;
    var same = JSON.stringify(d.data.traditional) === JSON.stringify(state.holdings.traditional);
    if (same) { clearDraft(); return; }
    state.pendingDraft = d.data;
    draftBanner(d.ts);
  }

  // ---------- 草稿（防刷新丢失） ----------
  var DRAFT_KEY = "aad_holdings_draft_v1";
  function persistDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ ts: Date.now(), data: state.holdings }));
    } catch (e) { /* 隐私模式可能不可用，忽略 */ }
  }
  function clearDraft() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) {} }
  function markDirty() { state.dirty = true; persistDraft(); updateSaveHint(); }
  function updateSaveHint() {
    var btn = $("btn-save");
    if (!btn) return;
    if (state.dirty) { btn.classList.add("dirty"); btn.setAttribute("title", "有未保存的修改"); }
    else { btn.classList.remove("dirty"); btn.removeAttribute("title"); }
  }
  function draftBanner(ts) {
    var el = $("draft-banner");
    if (!el) return;
    $("draft-time").textContent = new Date(ts).toLocaleString("zh-CN", { hour12: false });
    el.hidden = false;
  }

  function priceMap() {
    var map = {};
    if (state.dashboard && state.dashboard.items) {
      state.dashboard.items.forEach(function (i) { map[i.id] = i; });
    }
    return map;
  }

  // ---------- 表格 ----------
  function fxRate() {
    var fx = state.dashboard && state.dashboard.meta && state.dashboard.meta.fx;
    return (fx && fx.usdcny) ? Number(fx.usdcny) : 7.1;
  }

  function renderTable() {
    var prices = priceMap();
    var fx = fxRate();
    var rows = state.holdings.traditional || [];
    updatePendingPill();

    $("holdings-body").innerHTML = rows.map(function (r, idx) {
      var p = prices[r.id] || {};
      var shares = Number(r.shares) || 0;
      var costPrice = Number(r.cost_price) || 0;
      var cur = r.currency === "USD" ? fx : 1;
      var costCny = shares && costPrice ? shares * costPrice * cur : null;
      var valueCny = p.value_cny === undefined ? null : p.value_cny;
      var pnl = (costCny !== null && valueCny !== null) ? valueCny - costCny : null;
      var pnlCls = pnl === null ? "muted" : (pnl >= 0 ? "pos" : "neg");
      var pnlTxt = pnl === null ? '<span class="muted">—</span>'
        : '<span class="' + pnlCls + '">' + (pnl >= 0 ? "+" : "") + num(pnl) +
          '<div class="sub ' + pnlCls + '">' + (costCny ? (pnl / costCny * 100).toFixed(2) + "%" : "—") + "</div></span>";
      return "<tr>" +
        '<td class="name-cell"><div class="nm">' + esc(r.name) + "</div>" +
        (r.note ? '<div class="sub">' + esc(r.note) + "</div>" : "") + "</td>" +
        "<td><code>" + esc(r.symbol) + "</code></td>" +
        "<td>" + esc(r.asset_class || "—") + "</td>" +
        "<td>" + esc(r.currency) + "</td>" +
        '<td class="num"><input type="number" step="0.000001" min="0" data-idx="' + idx +
        '" data-field="shares" value="' + shares + '" aria-label="持有份额"></td>' +
        '<td class="num"><input type="number" step="0.0001" min="0" data-idx="' + idx +
        '" data-field="cost_price" value="' + costPrice + '" aria-label="成本价"></td>' +
        '<td class="num">' + (p.price === null || p.price === undefined ? "—" : num(p.price, p.price < 10 ? 4 : 2)) + "</td>" +
        '<td class="num">' + (valueCny === null ? "—" : num(valueCny)) + "</td>" +
        '<td class="num">' + pnlTxt + "</td>" +
        '<td><button class="row-del" data-del="' + idx + '" type="button">删除</button></td>' +
        "</tr>";
    }).join("");

    $("holdings-body").oninput = function (e) {
      var input = e.target;
      if (input.tagName !== "INPUT") return;
      var idx = Number(input.getAttribute("data-idx"));
      var field = input.getAttribute("data-field") || "shares";
      var v = Number(input.value);
      if (isNaN(v) || v < 0) return;
      state.holdings.traditional[idx][field] = v;
      markDirty();
      if (field === "shares") updatePendingPill();
    };

    $("holdings-body").onclick = function (e) {
      var btn = e.target.closest("[data-del]");
      if (!btn) return;
      var idx = Number(btn.getAttribute("data-del"));
      var item = state.holdings.traditional[idx];
      var sh = Number(item.shares) || 0;
      var warn = sh > 0
        ? "「" + (item.name || item.symbol) + "」当前还有 " + num(sh, 6) + " 份持仓，删除会把它的份额、市值和成本一起从总资产里移走（已实现盈亏不受影响）。确定删除？"
        : "确定删除标的「" + (item.name || item.symbol) + "」？该标的已清仓，已实现的卖出记录不受影响。";
      if (!confirm(warn)) return;
      state.holdings.traditional.splice(idx, 1);
      markDirty();
      renderTable();
    };
  }


  var CASH_DEFS = {
    alipay: { name: "支付宝现金", currency: "CNY", field: "amount_cny" },
    us_stock: { name: "美股账户现金", currency: "USD", field: "amount_usd" },
  };

  function ensureCash() {
    if (!Array.isArray(state.holdings.cash_accounts)) state.holdings.cash_accounts = [];
    Object.keys(CASH_DEFS).forEach(function (id) {
      var d = CASH_DEFS[id];
      if (!state.holdings.cash_accounts.some(function (c) { return c && c.id === id; })) {
        var row = { id: id, name: d.name, currency: d.currency };
        row[d.field] = 0;
        state.holdings.cash_accounts.push(row);
      }
    });
  }

  function cashBy(id) {
    ensureCash();
    var d = CASH_DEFS[id] || { name: "现金", currency: "CNY", field: "amount_cny" };
    var list = state.holdings.cash_accounts;
    var hit = list.filter(function (c) { return c.id === id; })[0];
    if (!hit) {
      hit = { id: id, name: d.name, currency: d.currency };
      hit[d.field] = 0;
      list.push(hit);
    }
    return hit;
  }

  function cashVal(id) {
    var c = cashBy(id);
    return Number(c[CASH_DEFS[id] ? CASH_DEFS[id].field : "amount_cny"]) || 0;
  }

  function renderCash() {
    [["alipay", "alipay-amount", "alipay-pill", "¥"],
     ["us_stock", "usd-cash-amount", "usd-cash-pill", "$"]].forEach(function (t) {
      var v = cashVal(t[0]);
      var inp = $(t[1]);
      if (inp && document.activeElement !== inp) inp.value = v ? String(v) : "";
      var pill = $(t[2]);
      if (pill) pill.textContent = v > 0 ? "当前 " + t[3] + num(v, 2) : "未填写则不计入现金";
    });
  }

  function bindCash() {
    [["alipay", "alipay-amount"], ["us_stock", "usd-cash-amount"]].forEach(function (t) {
      var inp = $(t[1]);
      if (!inp) return;
      inp.addEventListener("input", function () {
        var v = Number(inp.value);
        var c = cashBy(t[0]);
        c[CASH_DEFS[t[0]].field] = isNaN(v) ? 0 : Math.max(0, v);
        markDirty();
        renderCash();
      });
    });
  }

  // ---------- 传统交易台账（手工卖出记录） ----------
  function ledgerRows() {
    if (!Array.isArray(state.holdings.trade_ledger)) state.holdings.trade_ledger = [];
    // 旧记录没有 confirmed 标记，默认按已登记处理，避免升级后被漏掉
    state.holdings.trade_ledger.forEach(function (r) {
      if (r && typeof r.confirmed === "undefined") r.confirmed = true;
    });
    return state.holdings.trade_ledger;
  }

  function ledgerCost(r) {
    // 清仓把持仓行删掉后，仍沿用登记时快照的成本价
    return tradCost(r && r.id) || Number(r && r.cost_price) || 0;
  }

  function parseDecimal(v) {
    if (v === null || v === undefined || v === "") return NaN;
    var s = String(v).trim().replace(/,/g, ".");
    if (!s) return NaN;
    s = s.replace(/[^\d.-]/g, "");
    var negative = s.charAt(0) === "-";
    s = s.replace(/-/g, "");
    var parts = s.split(".");
    if (parts.length > 2) s = parts[0] + "." + parts.slice(1).join("");
    if (negative) s = "-" + s;
    return Number(s);
  }

  function ledgerRowPnl(r) {
    var amt = parseDecimal(r.amount);
    if (!isFinite(amt)) amt = (parseDecimal(r.shares) || 0) * (parseDecimal(r.price) || 0);
    return amt - (parseDecimal(r.shares) || 0) * ledgerCost(r);
  }

  function tradCost(id) {
    var rows = state.holdings.traditional || [];
    var hit = rows.filter(function (r) {
      return String(r.id || "").toUpperCase() === String(id || "").toUpperCase();
    })[0];
    return hit ? Number(hit.cost_price) || 0 : 0;
  }

  function tradOptions(sel) {
    var rows = (state.holdings.traditional || []).slice();
    // 已清仓/已删掉的标的也要能保留在台账里，否则下拉会默认跳到第一个标的上
    var selKey = String(sel || "").toUpperCase();
    if (selKey && !rows.some(function (r) { return String(r.id || "").toUpperCase() === selKey; })) {
      rows.unshift({ id: sel, name: sel + "（已清仓）", currency: "USD" });
    }
    return rows.map(function (r) {
      return '<option value="' + esc(r.id) + '"' + (String(r.id).toUpperCase() === String(sel || "").toUpperCase() ? " selected" : "") +
        ">" + esc(r.id) + "</option>";
    }).join("");
  }

  function ledgerCur(r) {
    return String(r.currency || (function () {
      var hit = (state.holdings.traditional || []).filter(function (t) {
        return String(t.id || "").toUpperCase() === String(r.id || "").toUpperCase();
      })[0];
      return (hit && hit.currency) || "USD";
    })()).toUpperCase();
  }

  function ledgerMoney(r, v) {
    return (ledgerCur(r) === "CNY" ? "¥" : "$") + num(Math.abs(v), 2);
  }

  function ledgerFormHtml(r, idx) {
    var calc = (Number(r.shares) || 0) * (Number(r.price) || 0);
    var cp = tradCost(r.id);
    return '<div class="ledger-row">' +
      '<label>时间<input type="date" data-lidx="' + idx + '" data-lfield="date" value="' + esc(r.date || "") + '"></label>' +
      '<label>标的<select data-lidx="' + idx + '" data-lfield="id">' + tradOptions(r.id) + "</select></label>" +
      '<label>卖出份额<input type="text" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" autocomplete="off" data-lidx="' + idx + '" data-lfield="shares" value="' +
      (r.shares === "" || r.shares === undefined ? "" : r.shares) + '"></label>' +
      '<label>成交价<input type="text" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" autocomplete="off" data-lidx="' + idx + '" data-lfield="price" value="' +
      (r.price === "" || r.price === undefined ? "" : r.price) + '"></label>' +
      '<label>卖出金额<input type="text" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" autocomplete="off" data-lidx="' + idx + '" data-lfield="amount" value="' +
      (Number(r.amount) ? Number(r.amount) : "") + '" placeholder="' + (calc ? num(calc, 2) : "按份额×价自动") + '"></label>' +
      '<label>成本价<input type="text" inputmode="decimal" pattern="[0-9]*[.,]?[0-9]*" autocomplete="off" data-lidx="' + idx + '" data-lfield="cost_price" value="' +
      (Number(r.cost_price) || cp ? (Number(r.cost_price) || cp) : "") + '" placeholder="默认取持仓成本">' + "</label>" +
      '<label>备注<input type="text" data-lidx="' + idx + '" data-lfield="note" value="' + esc(r.note || "") + '" placeholder="选填"></label>' +
      '<div class="ldg-foot">' +
      '<span class="ldg-state ' + (Number(r.id) && Number(r.shares) > 0 ? "wait" : "wait") + '">' +
      (Number(r.id) && Number(r.shares) > 0 ? "待确认" : "未填写完整") + "</span>" +
      '<button class="btn tiny primary" data-lcommit="' + idx + '" type="button">' + (r.confirmed ? "保存修改" : "确认登记") + "</button>" +
      '<button class="row-del" data-ldel="' + idx + '" type="button">删除</button></div>' +
      "</div>";
  }

  function renderLedger() {
    var body = $("ledger-body");     // 只放未确认 / 正在编辑的表单
    var list = $("ledger-list");     // 已登记记录列表（只读行）
    if (!body) return;
    var rows = ledgerRows();
    // 老记录缺成本价快照的，用当前持仓成本补一次，避免显示成全是盈利
    rows.forEach(function (r) {
      if (!Number(r.cost_price) && tradCost(r.id)) r.cost_price = tradCost(r.id);
    });
    var done = rows.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) { return x.r.confirmed; });
    var drafts = rows.map(function (r, i) { return { r: r, i: i }; }).filter(function (x) { return !x.r.confirmed; });

    if (list) {
      list.innerHTML = done.length ? done.map(function (x) {
        var r = x.r;
        var pnl = ledgerRowPnl(r);
        var amt = Number(r.amount) || (Number(r.shares) || 0) * (Number(r.price) || 0);
        return '<div class="ledger-item">' +
          '<div class="li-main">' +
          '<div class="li-top"><span class="li-id">' + esc(r.id || "") + "</span>" +
          '<span class="li-date">' + esc(r.date || "—") + "</span></div>" +
          '<div class="li-sub">' + num(Number(r.shares) || 0, 4) + " 份 @ " +
          ledgerMoney(r, Number(r.price) || 0) + " · 金额 " + ledgerMoney(r, amt) + "</div>" +
          (r.note ? '<div class="li-sub">' + esc(r.note) + "</div>" : "") +
          "</div>" +
          '<div class="li-right">' +
          (ledgerCost(r) > 0
            ? '<span class="li-pnl ' + (pnl >= 0 ? "pos" : "neg") + '">' + (pnl >= 0 ? "+" : "−") + ledgerMoney(r, pnl) + "</span>"
            : '<span class="li-pnl muted">成本待填</span>') +
          '<button class="row-del" data-ledit="' + x.i + '" type="button">编辑</button>' +
          "</div></div>";
      }).join("") : "";
    }
    body.innerHTML = drafts.map(function (x) { return ledgerFormHtml(x.r, x.i); }).join("");
    updateLedgerHint();
  }

  function updateLedgerHint() {
    var hint = $("ledger-hint");
    if (!hint) return;
    var rows = ledgerRows();
    var done = rows.filter(function (r) { return r.confirmed; });
    var realized = done.reduce(function (a, r) { return a + ledgerRowPnl(r); }, 0);
    var pending = rows.length - done.length;
    hint.textContent = rows.length
      ? done.length + " 笔已登记 · 已实现合计 " + (realized >= 0 ? "+" : "−") + num(Math.abs(realized), 2) + "（原币）"
        + (pending ? " · " + pending + " 笔待确认（不计入）" : "")
      : "未登记时传统只算未实现盈亏";
  }

  // 原地刷新状态徽标：只改徽标文本，重建 DOM 会打断正在输入的数字
  function refreshLedgerRowState(idx) {
    var body = $("ledger-body");
    if (!body) return;
    var wrap = body.querySelector('.ledger-row [data-lidx="' + idx + '"][data-lfield="date"]');
    var row = wrap ? wrap.closest(".ledger-row") : null;
    if (!row) return;
    var r = ledgerRows()[idx];
    var el = row.querySelector(".ldg-state");
    if (el && r) {
      el.textContent = String(r.id) && Number(r.shares) > 0 ? "待确认" : "未填写完整";
      el.className = "ldg-state wait";
    }
  }

  function todayStr() {
    var d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  }

  function bindLedger() {
    var body = $("ledger-body");
    var add = $("ledger-add");
    if (add) add.addEventListener("click", function () {
      ledgerRows().push({ date: todayStr(), id: "", shares: "", price: "", amount: "", note: "", confirmed: false });
      markDirty();
      renderLedger();
    });
    if (!body) return;
    body.addEventListener("input", function (e) {
      var el = e.target;
      var idx = Number(el.getAttribute("data-lidx"));
      var field = el.getAttribute("data-lfield");
      if (!field || isNaN(idx)) return;
      var row = ledgerRows()[idx];
      if (!row) return;
      var numericFields = { shares: 1, price: 1, amount: 1, cost_price: 1 };
      if (numericFields[field]) {
        var cleaned = String(el.value).replace(/,/g, ".").replace(/[^\d.]/g, "");
        var dotAt = cleaned.indexOf(".");
        if (dotAt >= 0) {
          cleaned = cleaned.slice(0, dotAt + 1) + cleaned.slice(dotAt + 1).replace(/\./g, "");
        }
        if (cleaned !== el.value) el.value = cleaned;
      }
      // 数字字段保留用户输入的原始文本（含小数点、"1." 这种半成品），
      // 否则 Number("1.")=1 再回填会把小数点吃掉，导致小数根本输不进去。
      row[field] = el.value;
      row.confirmed = false;   // 改动后需重新确认，避免看着是已登记其实没提交
      // 手动改成本价时不要被持仓成本覆盖；其它字段改动时才自动带出持仓成本
      if (field !== "cost_price" && row.id && tradCost(row.id) && !Number(row.cost_price)) row.cost_price = tradCost(row.id);
      markDirty();
      refreshLedgerRowState(idx);
      updateLedgerHint();
    });
    body.addEventListener("change", function (e) {
      var el = e.target;
      if (el.tagName === "SELECT") { markDirty(); renderLedger(); return; }
      var field = el.getAttribute("data-lfield");
      if (field === "shares" || field === "price" || field === "amount" || field === "cost_price") {
        var idx = Number(el.getAttribute("data-lidx"));
        var row = ledgerRows()[idx];
        if (row) {
          var raw = String(el.value).trim();
          var v = parseDecimal(raw);
          row[field] = raw === "" ? "" : (isFinite(v) ? Math.max(0, v) : "");
          el.value = row[field] === "" ? "" : String(row[field]);
        }
        markDirty();
        updateLedgerHint();
      }
    });
    body.addEventListener("blur", function (e) {
      var el = e.target;
      if (el.tagName !== "INPUT") return;
      var field = el.getAttribute("data-lfield");
      if (field !== "shares" && field !== "price" && field !== "amount" && field !== "cost_price") return;
      var idx = Number(el.getAttribute("data-lidx"));
      var row = ledgerRows()[idx];
      if (!row) return;
      var raw = String(el.value).trim();
      var v = parseDecimal(raw);
      row[field] = raw === "" ? "" : (isFinite(v) ? Math.max(0, v) : "");
      el.value = row[field] === "" ? "" : String(row[field]);
      updateLedgerHint();
    }, true);
    function onLedgerClick(e) {
      var cbtn = e.target.closest("[data-lcommit]");
      if (cbtn) {
        var cidx = Number(cbtn.getAttribute("data-lcommit"));
        var cw = cbtn.closest(".ledger-row");
        var crow = ledgerRows()[cidx];
        if (!crow) return;
        // 先把输入框里的文本收进模型（点按钮时可能还没触发 blur）
        cw.querySelectorAll("[data-lfield]").forEach(function (f) {
          crow[f.getAttribute("data-lfield")] = f.value;
        });
        var shares = parseDecimal(crow.shares);
        var price = parseDecimal(crow.price);
        var amount = parseDecimal(crow.amount);
        var costPrice = parseDecimal(crow.cost_price);
        var msg = "";
        if (!crow.id) msg = "请先选择卖出标的";
        else if (!(shares > 0)) msg = "卖出份额需大于 0";
        else if (!(price > 0) && !(amount > 0)) msg = "成交价或卖出金额至少要填一个";
        else if (!(costPrice > 0)) msg = "成本价需大于 0（该标的已无持仓成本，请在成本价格里手动填）";
        if (msg) { toast(msg); return; }
        crow.confirmed = true;
        crow.shares = shares || 0;
        crow.price = price || 0;
        crow.amount = (crow.amount === "" || crow.amount === undefined) ? "" : (amount || 0);
        crow.cost_price = costPrice || tradCost(crow.id) || 0;
        // 快照币种和名称：之后即使清仓把该标的从持仓表删掉，已实现盈亏仍能正确计价/显示
        var hitRow = (state.holdings.traditional || []).filter(function (t) {
          return String(t.id || "").toUpperCase() === String(crow.id).toUpperCase();
        })[0];
        crow.currency = (hitRow && hitRow.currency) || crow.currency || "USD";
        crow.name = (hitRow && (hitRow.name || hitRow.symbol)) || crow.name || crow.id;
        if (!crow.date) crow.date = todayStr();
        markDirty();
        renderLedger();
        toast("已登记：" + crow.id + " 卖出 " + num(crow.shares, 6) + " 份，已实现 " +
          (ledgerRowPnl(crow) >= 0 ? "+" : "−") + num(Math.abs(ledgerRowPnl(crow)), 2) + "（原币），记得点右上角保存推送");
        return;
      }
      var ebtn = e.target.closest("[data-ledit]");
      if (ebtn) {
        var erow = ledgerRows()[Number(ebtn.getAttribute("data-ledit"))];
        if (!erow) return;
        if (!Number(erow.cost_price) && tradCost(erow.id)) erow.cost_price = tradCost(erow.id);
        if (!erow.currency) {
          var th = (state.holdings.traditional || []).filter(function (t) {
            return String(t.id || "").toUpperCase() === String(erow.id || "").toUpperCase();
          })[0];
          if (th && th.currency) erow.currency = th.currency;
        }
        erow.confirmed = false;   // 回到表单，重新「保存修改」后才计入
        markDirty();
        renderLedger();
        toast("已打开编辑，改完点「保存修改」才会生效");
        return;
      }
      var btn = e.target.closest("[data-ldel]");
      if (!btn) return;
      var delRow = ledgerRows()[Number(btn.getAttribute("data-ldel"))];
      if (delRow && delRow.confirmed && !confirm("删除这条已登记的卖出记录？已实现盈亏会相应减少。")) return;
      ledgerRows().splice(Number(btn.getAttribute("data-ldel")), 1);
      markDirty();
      renderLedger();
    }
    body.addEventListener("click", onLedgerClick);
    var listEl = $("ledger-list");
    if (listEl) listEl.addEventListener("click", onLedgerClick);
  }

  // ---------- PoolX 持仓（官方 API 读不到，手工登记） ----------
  function poolxRows() {
    if (!Array.isArray(state.holdings.poolx)) state.holdings.poolx = [];
    return state.holdings.poolx;
  }

  function accountShares(coin) {
    var items = (state.dashboard && state.dashboard.items) || [];
    var hit = items.filter(function (i) {
      return String(i.id).toUpperCase() === String(coin).toUpperCase();
    })[0];
    return hit ? Number(hit.shares) : null;
  }

  function renderPoolx() {
    var body = $("poolx-body");
    if (!body) return;
    var rows = poolxRows();
    body.innerHTML = rows.map(function (r, idx) {
      var actual = accountShares(r.coin);
      return "<tr>" +
        '<td><input type="text" data-pidx="' + idx + '" data-pfield="coin" value="' +
        esc(r.coin || "") + '" placeholder="BGB" aria-label="PoolX 币种" style="width:90px;text-transform:uppercase"></td>' +
        '<td class="num"><input type="number" step="0.000001" min="0" data-pidx="' + idx +
        '" data-pfield="amount" value="' + (Number(r.amount) || 0) + '" aria-label="PoolX 数量"></td>' +
        '<td><input type="date" data-pidx="' + idx + '" data-pfield="since" value="' + esc(r.since || "") +
        '" aria-label="开始日期"></td>' +
        '<td><input type="text" data-pidx="' + idx + '" data-pfield="note" value="' + esc(r.note || "") +
        '" placeholder="如 PoolX 第 12 期" aria-label="备注"></td>' +
        '<td class="num">' + (actual === null ? '<span class="muted">—</span>' : num(actual, 6)) + "</td>" +
        '<td><button class="row-del" data-pdel="' + idx + '" type="button">删除</button></td>' +
        "</tr>";
    }).join("");
    var hint = $("poolx-hint");
    if (hint) {
      var sum = rows.reduce(function (a, r) { return a + (Number(r.amount) || 0); }, 0);
      hint.textContent = sum > 0 ? "已登记合计 " + num(sum, 6) + " 枚（按 0 成本并入份额）"
        : "未登记时按账户接口实际持仓计算";
    }
  }

  function bindPoolx() {
    var add = $("poolx-add");
    if (add) add.addEventListener("click", function () {
      poolxRows().push({ coin: "", amount: 0, since: "", note: "" });
      markDirty();
      renderPoolx();
    });
    var body = $("poolx-body");
    if (!body) return;
    body.addEventListener("input", function (e) {
      var el = e.target;
      if (el.tagName !== "INPUT") return;
      var idx = Number(el.getAttribute("data-pidx"));
      var field = el.getAttribute("data-pfield");
      var row = poolxRows()[idx];
      if (!row || !field) return;
      if (field === "amount") {
        var v = Number(el.value);
        row.amount = isNaN(v) ? 0 : Math.max(0, v);
      } else if (field === "coin") {
        row.coin = String(el.value || "").trim().toUpperCase();
      } else {
        row[field] = el.value;
      }
      markDirty();
      if (field === "amount") renderPoolx();
    });
    body.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-pdel]");
      if (!btn) return;
      var idx = Number(btn.getAttribute("data-pdel"));
      poolxRows().splice(idx, 1);
      markDirty();
      renderPoolx();
    });
  }

  function updatePendingPill() {
    var rows = state.holdings.traditional || [];
    var pending = rows.filter(function (r) { return !(Number(r.shares) > 0); }).length;
    var costPending = rows.filter(function (r) {
      return Number(r.shares) > 0 && !(Number(r.cost_price) > 0);
    }).length;
    var parts = [];
    if (pending) parts.push(pending + " 个待填份额");
    if (costPending) parts.push(costPending + " 个待填成本价");
    $("pending-pill").textContent = parts.length ? parts.join(" · ") : "份额与成本价已完整";
    $("pending-pill").className = "pill" + (parts.length ? " warn" : "");
  }

  // ---------- 新增 ----------
  function bindAdd() {
    $("add-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      var name = f.name.value.trim();
      var symbol = f.symbol.value.trim();
      if (!name || !symbol) return;
      var exists = (state.holdings.traditional || []).some(function (r) {
        return String(r.symbol).toUpperCase() === symbol.toUpperCase();
      });
      if (exists) {
        toast("该代码已存在，直接修改其份额即可");
        return;
      }
      state.holdings.traditional.push({
        id: symbol.toUpperCase(),
        name: name,
        symbol: symbol.toUpperCase(),
        currency: f.currency.value,
        asset_class: f.asset_class.value.trim() || "其他",
        shares: Number(f.shares.value) || 0,
        cost_price: Number(f.cost_price.value) || 0,
        added_at: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10),
        note: "",
      });
      markDirty();
      f.reset();
      f.asset_class.value = "美股基金";
      renderTable();
      toast("已添加 " + name + "，记得保存");
    });
  }

  // ---------- 上传解析 ----------
  function findHeaderRow(rows) {
    for (var i = 0; i < Math.min(rows.length, 10); i++) {
      var row = rows[i] || [];
      var text = row.map(function (c) { return String(c || ""); }).join("|");
      if (/持有数量|持有份额|份额|数量|持仓/.test(text) &&
          /项目|名称|代码|标的/.test(text)) {
        return i;
      }
    }
    return -1;
  }

  function pickCol(header, patterns) {
    for (var i = 0; i < header.length; i++) {
      var h = String(header[i] || "");
      for (var j = 0; j < patterns.length; j++) {
        if (h.indexOf(patterns[j]) !== -1) return i;
      }
    }
    return -1;
  }

  function toNum(v) {
    var n = parseFloat(String(v === undefined || v === null ? "" : v)
      .replace(/[,\s￥$%]/g, ""));
    return isNaN(n) ? null : n;
  }

  function parseSheet(rows) {
    var hi = findHeaderRow(rows);
    if (hi < 0) return null;
    var header = rows[hi];
    var nameCol = pickCol(header, ["项目名称", "名称", "标的", "项目"]);
    var codeCol = pickCol(header, ["代码", "symbol", "代码/代码"]);
    var sharesCol = pickCol(header, ["持有数量", "持有份额", "份额", "数量", "持仓"]);
    // 成本：优先「成本价/买入均价」，其次用「累计投入成本 / 成本总价 ÷ 份额」推导
    var costCol = pickCol(header, ["成本价", "买入均价"]);
    var totalCostCol = -1;
    if (costCol < 0) {
      totalCostCol = pickCol(header, ["累计投入成本", "成本总价", "投入成本", "持仓成本"]);
    }
    if (sharesCol < 0) return null;

    var out = [];
    for (var i = hi + 1; i < rows.length; i++) {
      var row = rows[i] || [];
      var name = nameCol >= 0 ? String(row[nameCol] || "").trim() : "";
      var code = codeCol >= 0 ? String(row[codeCol] || "").trim().toUpperCase() : "";
      var shares = toNum(row[sharesCol]);
      if (!name && !code) continue;
      var cost = costCol >= 0 ? toNum(row[costCol]) : null;
      if (cost === null && totalCostCol >= 0 && shares) {
        var total = toNum(row[totalCostCol]);
        if (total !== null && total > 0) cost = total / shares;
      }
      out.push({ name: name, code: code, shares: shares, cost: cost });
    }
    return out;
  }

  function matchRow(r) {
    var list = state.holdings.traditional || [];
    for (var i = 0; i < list.length; i++) {
      if (r.code && String(list[i].symbol).toUpperCase() === r.code) return list[i];
      if (r.code && String(list[i].id).toUpperCase() === r.code) return list[i];
    }
    for (var k = 0; k < list.length; k++) {
      if (r.name && list[k].name && (list[k].name.indexOf(r.name) !== -1 || r.name.indexOf(list[k].name) !== -1)) {
        return list[k];
      }
    }
    return null;
  }

  function handleFile(file) {
    if (!file) return;
    if (!window.XLSX) {
      toast("表格解析库未加载，请用 CSV 或稍后重试");
      return;
    }
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var wb = XLSX.read(e.target.result, { type: "array" });
        var sheet = wb.Sheets[wb.SheetNames[0]];
        var rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: "" });
        var parsed = parseSheet(rows);
        if (!parsed || !parsed.length) {
          toast("没找到「持有数量」相关列，请检查表头");
          return;
        }
        state.importRows = parsed.map(function (r) {
          var hit = matchRow(r);
          return { row: r, hit: hit };
        });
        renderImport();
      } catch (err) {
        toast("解析失败：" + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function renderImport() {
    var box = $("import-result");
    box.hidden = false;
    var matched = state.importRows.filter(function (x) { return x.hit && x.row.shares !== null; });
    var unmatched = state.importRows.filter(function (x) { return !x.hit; });

    box.innerHTML =
      "<h3>解析结果：" + state.importRows.length + " 行，可匹配 " + matched.length + " 个标的</h3>" +
      '<table class="import-table"><thead><tr><th>表格行</th><th>匹配标的</th><th>代码</th><th class="num">新份额</th><th class="num">成本价</th><th>状态</th></tr></thead><tbody>' +
      state.importRows.map(function (x) {
        var st = !x.hit ? '<span class="import-msg warn">未匹配</span>'
          : x.row.shares === null ? '<span class="import-msg warn">无份额值</span>'
            : '<span class="import-msg ok">将更新</span>';
        return "<tr><td>" + esc(x.row.name || "—") + "</td><td>" +
          esc(x.hit ? x.hit.name : "—") + "</td><td>" + esc(x.row.code || "—") + "</td>" +
          '<td class="num">' + (x.row.shares === null ? "—" : num(x.row.shares, 4)) + "</td>" +
          '<td class="num">' + (x.row.cost === null || x.row.cost === undefined ? "—" : num(x.row.cost, 4)) + "</td>" +
          "<td>" + st + "</td></tr>";
      }).join("") + "</tbody></table>" +
      '<div class="import-actions">' +
      '<button class="btn primary" id="btn-apply-import" type="button">应用 ' + matched.length + " 项</button>" +
      '<button class="btn" id="btn-cancel-import" type="button">取消</button>' +
      (unmatched.length ? '<span class="import-msg warn">' + unmatched.length + " 行未匹配，可在下方新增标的或手动填写</span>" : "") +
      "</div>";

    $("btn-cancel-import").onclick = function () { box.hidden = true; state.importRows = null; };
    $("btn-apply-import").onclick = function () {
      matched.forEach(function (x) {
        x.hit.shares = x.row.shares;
        if (x.row.cost !== null && x.row.cost !== undefined && x.row.cost >= 0) {
          x.hit.cost_price = x.row.cost;
        }
      });
      markDirty();
      renderTable();
      box.hidden = true;
      state.importRows = null;
      toast("已应用 " + matched.length + " 个标的的份额，记得保存");
    };
  }

  // ---------- 保存 ----------
  function cstStamp() {
    var d = new Date(Date.now() + 8 * 3600 * 1000);
    return d.toISOString().slice(0, 19) + "+08:00";
  }

  function payload() {
    var h = JSON.parse(JSON.stringify(state.holdings));
    // 台账数值统一转成数字（输入框里可能残留 "1." 这类中间态）
    if (Array.isArray(h.trade_ledger)) {
      h.trade_ledger = h.trade_ledger.filter(function (r) {
        return r && r.id && Number(r.shares) > 0 && r.confirmed !== false;
      }).map(function (r) {
        r.shares = Number(r.shares) || 0;
        r.price = Number(r.price) || 0;
        r.amount = r.amount === "" || r.amount === undefined ? "" : Number(r.amount) || 0;
        return r;
      });
    }
    // 每次网页保存份额都刷新 meta.updated_at，首页「份额 N 天未更新」以它为准
    h.meta = h.meta || {};
    h.meta.updated_at = cstStamp();
    var pv = document.documentElement.getAttribute("data-page-version");
    h.meta.version = pv || h.meta.version || "1.2.1";
    return h;
  }

  // ---------- GitHub 直连更新 ----------
  var GH_KEY = "asset_dash_gh";
  var gh = { token: "", repo: "978912280-jpg/all-asset-dashboard", branch: "main" };

  function ghMsg(text, kind) {
    var el = $("gh-msg");
    if (!el) return;
    el.textContent = text;
    el.className = "import-msg" + (kind ? " " + kind : "");
  }

  function ghLoad() {
    $("gh-repo").value = gh.repo;
    $("gh-branch").value = gh.branch;
    try {
      var saved = JSON.parse(localStorage.getItem(GH_KEY) || "{}");
      if (saved.repo) gh.repo = saved.repo;
      if (saved.branch) gh.branch = saved.branch;
      if (saved.token) {
        gh.token = saved.token;
        $("gh-token").value = saved.token;
        $("gh-remember").checked = true;
      }
      $("gh-repo").value = gh.repo;
      $("gh-branch").value = gh.branch;
    } catch (e) { /* localStorage 不可用时忽略 */ }
    syncGhUi();
  }

  function normalizeGhToken(raw) {
    var t = String(raw || "").trim();
    // 兼容误粘贴成 “Bearer github_pat_...” 或从聊天/文档带入空白的情况
    t = t.replace(/^Bearer\s+/i, "").replace(/\s+/g, "");
    return t;
  }

  function ghApiError(res, fallback) {
    var apiMsg = (res.body && res.body.message) || fallback || "请检查 Token 权限与仓库名";
    if (res.status === 401) {
      return new Error("GitHub 拒绝 Token（401 Bad credentials）：Token 已过期/撤销、复制不完整，或粘贴时带了空格/前缀。请重新生成 Token；不要把 Token 发到聊天里。");
    }
    if (res.status === 403) {
      return new Error("GitHub 拒绝访问（403）：Token 可能有效，但缺少本仓库 Contents/Actions 权限，或触发了 API 限流。Fine-grained Token 需授权本仓库并勾选 Contents、Actions 读写。");
    }
    if (res.status === 404) {
      return new Error("仓库不存在或 Token 无权访问（404）：请检查 owner/repo，并确认 Fine-grained Token 已授权该仓库。");
    }
    return new Error("HTTP " + res.status + " · " + apiMsg);
  }

  function readGhForm() {
    gh.repo = ($("gh-repo").value || "").trim() || gh.repo;
    gh.branch = ($("gh-branch").value || "").trim() || "main";
    gh.token = normalizeGhToken($("gh-token").value);
    if ($("gh-token").value !== gh.token) $("gh-token").value = gh.token;
    try {
      if ($("gh-remember").checked && gh.token) {
        localStorage.setItem(GH_KEY, JSON.stringify({ token: gh.token, repo: gh.repo, branch: gh.branch }));
      } else {
        localStorage.removeItem(GH_KEY);
      }
    } catch (e) { /* 隐私模式下忽略 */ }
    syncGhUi();
  }

  function syncGhUi() {
    var pill = $("gh-pill");
    if (!pill) return;
    var on = !!gh.token;
    pill.textContent = on ? "已配置 · 可直接更新" : "未配置";
    pill.className = "pill" + (on ? "" : " warn");
    if (on) {
      $("mode-badge").textContent = "GitHub 直连模式：保存后自动提交并触发构建";
    }
  }

  function ghFetch(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({
      "Accept": "application/vnd.github+json",
      "Authorization": "Bearer " + gh.token,
      "X-GitHub-Api-Version": "2022-11-28",
    }, opts.headers || {});
    return fetch("https://api.github.com" + path, opts).then(function (r) {
      return r.text().then(function (t) {
        var body = null;
        try { body = t ? JSON.parse(t) : null; } catch (e) { body = { message: t }; }
        return { ok: r.ok, status: r.status, body: body };
      });
    });
  }

  function ghB64(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function ghPutHoldings(data) {
    var apiPath = "/repos/" + gh.repo + "/contents/data/holdings.json";
    var content = ghB64(JSON.stringify(data, null, 2) + "\n");
    return ghFetch(apiPath + "?ref=" + encodeURIComponent(gh.branch)).then(function (res) {
      var sha = (res.ok && res.body && res.body.sha) ? res.body.sha : null;
      var body = {
        message: "chore(holdings): 网页更新份额 " +
          new Date().toLocaleString("zh-CN", { hour12: false }),
        content: content,
        branch: gh.branch,
      };
      if (sha) body.sha = sha;
      return ghFetch(apiPath, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    });
  }

  function ghDispatch() {
    return ghFetch("/repos/" + gh.repo + "/actions/workflows/daily.yml/dispatches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref: gh.branch, inputs: { source: "manual" } }),
    });
  }

  function setSaveBusy(busy, label) {
    $("btn-save").disabled = busy;
    $("btn-save").textContent = busy ? (label || "保存中…") : "保存并计算";
  }

  function refreshDashboard() {
    return fetch("data/dashboard.json?t=" + Date.now())
      .then(function (r) { return r.json(); })
      .then(function (d) { state.dashboard = d; renderTable(); });
  }

  function pollBuild(sinceMs, ui) {
    ui = ui || {};
    var btnId = ui.btn || "btn-save";
    var prefix = ui.prefix || "构建中…";
    var restore = ui.restore || "保存并计算";
    function setBtn(disabled, text) {
      var el = $(btnId);
      if (!el) return;
      el.disabled = disabled;
      el.textContent = text;
    }
    function done(msg, level, toastMsg) {
      ghMsg(msg, level || "");
      setBtn(false, restore);
      if (toastMsg) toast(toastMsg);
    }
    var started = sinceMs || Date.now();
    var timer = setInterval(function () {
      var elapsed = Math.round((Date.now() - started) / 1000);
      setBtn(true, prefix + " " + elapsed + "s");
      ghFetch("/repos/" + gh.repo + "/actions/runs?per_page=3").then(function (res) {
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            clearInterval(timer);
            done("⚠ 无法读取 Actions 状态（HTTP " + res.status +
              "）：Token 缺少 Actions: Read。数据已提交，约 1 分钟后刷新页面即可。", "warn");
          }
          return;
        }
        var runs = (res.body && res.body.workflow_runs) || [];
        var run = null;
        for (var i = 0; i < runs.length; i++) {
          if (new Date(runs[i].created_at).getTime() >= started - 10000) { run = runs[i]; break; }
        }
        if (!run) {
          if (elapsed > 150) {
            clearInterval(timer);
            done("尚未检测到本次构建（可能仍在排队）。约 1 分钟后刷新页面即可看到结果。", "");
          }
          return;
        }
        if (run.status !== "completed") {
          ghMsg("✅ 已提交，构建进行中（" + run.status + "）… " + elapsed + "s", "ok");
          return;
        }
        clearInterval(timer);
        if (run.conclusion === "success") {
          ghMsg("✅ 构建完成，正在刷新页面数据…", "ok");
          refreshDashboard().then(function () {
            setBtn(false, restore);
            toast("已更新：份额已写入，价格与市值已重算");
          });
        } else {
          done("⚠ 构建结束但未成功（" + run.conclusion + "）：数据已提交，请到 Actions 查看日志。", "warn");
        }
      }).catch(function () { /* 单次轮询失败忽略，下轮继续 */ });
    }, 4000);
  }

  function ghSave() {
    readGhForm();
    if (!gh.token) {
      ghMsg("请先填入 GitHub Token（需 Contents 与 Actions 读写权限）", "warn");
      return false;
    }
    if (!/^[\w.-]+\/[\w.-]+$/.test(gh.repo)) {
      ghMsg("仓库格式应为 owner/repo", "warn");
      return false;
    }
    var data = payload();
    // 保存前先核对远端台账：本地若基于旧缓存，可能把别人/自己刚登记的记录整个盖掉
    var localIds = (data.trade_ledger || []).map(function (r) { return String(r.id) + "|" + String(r.date) + "|" + String(r.shares); });
    ghFetch("/repos/" + gh.repo + "/contents/data/holdings.json?ref=" + gh.branch + "&t=" + Date.now())
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (body) {
        var remoteLedger = [];
        try {
          var txt = decodeURIComponent(escape(atob(String(body.content || "").replace(/\n/g, ""))));
          remoteLedger = (JSON.parse(txt).trade_ledger || []);
        } catch (e) {}
        var missing = remoteLedger.filter(function (r) {
          return localIds.indexOf(String(r.id) + "|" + String(r.date) + "|" + String(r.shares)) < 0;
        });
        if (missing.length && !confirm("远端还有 " + missing.length + " 条台账记录本地没有（如 " +
            missing[0].id + " " + missing[0].date + "）。可能是页面读到了旧缓存，继续保存会把它们删掉。仍要保存？")) {
          setSaveBusy(false);
          ghMsg("已取消保存：请先刷新页面重新读取最新数据。", "warn");
          return null;
        }
        return doPut();
      })
      .catch(function () { return doPut(); });

    function doPut() {
      setSaveBusy(true, "提交中…");
    var dispatchAt = Date.now();
    ghMsg("正在提交 data/holdings.json …", "");

    return ghPutHoldings(data)
      .then(function (res) {
        if (res.status === 409) return ghPutHoldings(payload()); // sha 冲突时重取一次
        if (!res.ok) {
          throw new Error("提交失败：" + ghApiError(res, "请检查 Token 权限").message);
        }
        return res;
      })
      .then(function () {
        state.dirty = false;
        clearDraft(); updateSaveHint();
        ghMsg("✅ 已写入 " + gh.repo + "（" + gh.branch + "），正在触发构建…", "ok");
        setSaveBusy(true, "已提交，触发构建…");
        return ghDispatch();
      })
      .then(function (res) {
        if (res.status === 204) {
          ghMsg("✅ 已触发 Actions 构建，正在等待（约 1 分钟）…", "ok");
          setSaveBusy(true, "构建中…");
          pollBuild(dispatchAt, { btn: "btn-save", prefix: "构建中…", restore: "保存并计算" });
        } else if (res.status === 401) {
          throw new Error("触发构建失败：" + ghApiError(res, "Token 无效或已过期").message);
        } else if (res.status === 403 || res.status === 404) {
          ghMsg("⚠ 份额已提交，但触发构建失败（HTTP " + res.status +
            "）：Token 缺少 Actions: Read and write 权限。可等每日定时构建生效。", "warn");
          setSaveBusy(false);
        } else {
          throw new Error("触发构建失败（HTTP " + res.status + "）");
        }
      })
      .catch(function (e) {
        ghMsg("保存失败：" + e.message, "warn");
        toast("保存失败：" + e.message);
        setSaveBusy(false);
      });
    }
    return true;
  }

  function ghTest() {
    readGhForm();
    if (!gh.token) { ghMsg("请先填入 Token", "warn"); return; }
    ghMsg("正在验证连接…", "");
    ghFetch("/repos/" + gh.repo)
      .then(function (res) {
        if (!res.ok) throw ghApiError(res, "请检查仓库名 / Token 权限");
        return ghFetch("/repos/" + gh.repo + "/actions/workflows").then(function (w) {
          ghMsg("已连接 " + (res.body.full_name || gh.repo) +
            "（默认分支 " + (res.body.default_branch || "") + "）· " +
            (w.ok ? "Actions 可读写" : "⚠ Actions 无权限，提交后需等定时构建"), w.ok ? "ok" : "warn");
        });
      })
      .catch(function (e) { ghMsg("连接失败：" + e.message, "warn"); });
  }

  function save() {
    var data = payload();
    if (state.serverMode) {
      $("btn-save").disabled = true;
      $("btn-save").textContent = "保存中…";
      fetch("api/holdings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      })
        .then(function (r) {
          return r.json().then(function (j) { return { ok: r.ok, body: j }; });
        })
        .then(function (res) {
          if (!res.ok || !res.body.ok) throw new Error(res.body.error || "保存失败");
          state.dirty = false;
          clearDraft();
          toast("已保存并重建：" + (res.body.message || "OK"));
          return fetch("data/dashboard.json?t=" + Date.now())
            .then(function (r) { return r.json(); })
            .then(function (d) { state.dashboard = d; renderTable(); });
        })
        .catch(function (e) { toast("保存失败：" + e.message); })
        .then(function () {
          $("btn-save").disabled = false;
          $("btn-save").textContent = "保存并计算";
        });
    } else if (gh.token || (($("gh-token").value || "").trim())) {
      ghSave();
    } else {
      download();
      toast("未填 Token：已下载 holdings.json，请上传覆盖仓库 data/holdings.json");
    }
  }

  function download() {
    var data = payload();
    var text = JSON.stringify(data, null, 2) + "\n";
    var blob = new Blob([text], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "holdings.json";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function bindDraftUi() {
    var banner = $("draft-banner");
    if (banner) {
      $("draft-restore").onclick = function () {
        if (state.pendingDraft && state.pendingDraft.traditional) {
          state.holdings = state.pendingDraft;
          renderTable();
          markDirty();
          banner.hidden = true;
          toast("已恢复未保存的修改，请点「保存并计算」写入");
        }
      };
      $("draft-discard").onclick = function () {
        state.pendingDraft = null;
        clearDraft();
        banner.hidden = true;
        toast("已丢弃未保存的修改");
      };
    }
    window.addEventListener("beforeunload", function (e) {
      if (!state.dirty) return;
      e.preventDefault();
      e.returnValue = "";
    });
  }

  function bindButtons() {
    if ($("btn-back-dash")) {
      $("btn-back-dash").onclick = function () {
        // 仅这一次「后台 → 主页」的跳转免密码，其余进入一律重新验证
        try { sessionStorage.setItem("asset_dash_skip_pin", "1"); } catch (e) { /* 无存储时忽略 */ }
        location.href = "index.html";
      };
    }
    $("btn-save").onclick = save;
    $("btn-gh-test").onclick = ghTest;
    $("btn-gh-clear").onclick = function () {
      $("gh-token").value = "";
      gh.token = "";
      try { localStorage.removeItem(GH_KEY); } catch (e) { /* ignore */ }
      $("gh-remember").checked = false;
      ghMsg("已清除本机保存的 Token", "");
      syncGhUi();
      $("mode-badge").textContent = state.serverMode
        ? "本地后台模式：可直接保存并重建"
        : "静态模式：保存后需下载 holdings.json 上传仓库";
    };
    $("gh-token").addEventListener("change", readGhForm);
    bindDraftUi();
    $("btn-download").onclick = function () { download(); };
    $("btn-copy").onclick = function () {
      var text = JSON.stringify(payload(), null, 2);
      if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(function () { toast("已复制到剪贴板"); },
          function () { toast("复制失败，请用下载"); });
      } else {
        toast("当前浏览器不支持剪贴板");
      }
    };
    $("btn-rebuild").onclick = function () {
      if (state.dirty) {
        toast("有未保存的修改：抓价不会保存它们，请先点「保存并计算」");
        return;
      }
      if (!state.serverMode) {
        readGhForm();
        if (!gh.token) {
          toast("需先填写下方 GitHub Token（Actions 读写权限），或在 GitHub Actions 手动 Run workflow");
          return;
        }
        ghMsg("正在抓取最新数据：传统标的实时价 + 加密货币最新快照…", "");
        $("btn-rebuild").disabled = true;
        var t0 = Date.now();
        ghDispatch().then(function (res) {
          $("btn-rebuild").disabled = false;
          if (!res.ok) {
            ghMsg("触发失败（HTTP " + res.status + "）：请确认 Token 有 Actions 读写权限", "warn");
            return;
          }
          ghMsg("已触发构建，约 1 分钟完成，完成后页面会自动刷新…", "ok");
          pollBuild(t0, { btn: "btn-rebuild", prefix: "抓取中…", restore: "立即抓取最新数据" });
        }).catch(function (e) {
          $("btn-rebuild").disabled = false;
          ghMsg("触发失败：" + e.message, "warn");
        });
        return;
      }
      fetch("api/rebuild", { method: "POST" })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "重建失败");
          toast("已重建：" + (j.message || ""));
          return fetch("data/dashboard.json?t=" + Date.now())
            .then(function (r) { return r.json(); })
            .then(function (d) { state.dashboard = d; renderTable(); });
        })
        .catch(function (e) { toast("重建失败：" + e.message); });
    };
  }

  function bindUpload() {
    var zone = $("drop-zone");
    var input = $("file-input");
    $("pick-file").onclick = function () { input.click(); };
    input.onchange = function () { handleFile(input.files[0]); input.value = ""; };
    ["dragenter", "dragover"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        zone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        zone.classList.remove("dragover");
      });
    });
    zone.addEventListener("drop", function (e) {
      var f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
  }

  function init() {
    bindUpload();
    bindAdd();
    bindCash();
    bindPoolx();
    bindButtons();
    ghLoad();
    loadAll().catch(function (e) { toast("加载失败：" + e.message); });
    // 从仪表台侧栏点「立即抓取最新数据」跳转过来时（admin.html?rebuild=1）自动触发一次
    var wantRebuild = /rebuild=1/.test(location.search);
    if (wantRebuild) {
      setTimeout(function () {
        readGhForm();
        if (!gh.token) { ghMsg("请先填写 GitHub Token（Actions 读写权限），再点「立即抓取最新数据」", "warn"); return; }
        if (state.dirty) { toast("有未保存的修改，已跳过自动抓取"); return; }
        var btn = $("btn-rebuild");
        if (btn) btn.click();
      }, 900);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
