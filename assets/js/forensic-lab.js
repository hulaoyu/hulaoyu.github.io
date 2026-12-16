/* ==========================================================================
   墨证 · 鉴伪台交互层
   主题重绘 / 训练评估 / 工作台 / 盲测 / 对抗改写 / 证据链
   不依赖框架，也不发网络请求。
   ========================================================================== */
(function () {
  'use strict';

  var Ink = window.Inkprint;
  if (!Ink) return;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var ledgerKey = 'inkprint.ledger.v1';

  var state = {
    fit: null,
    model: null,
    modelHash: '',
    ready: null,
    current: null,
    sort: 'contrib',
    ledger: [],
    blind: { order: [], answers: {}, done: false },
    adv: { base: '', text: '', before: null, after: null },
    gaugeFrame: 0
  };

  /* ---------------------------------------------------------------- utils */

  function esc(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pct(x) { return Math.round(x * 100) + '%'; }

  function palette() {
    var s = getComputedStyle(document.documentElement);
    var get = function (n, fallback) {
      var v = s.getPropertyValue(n).trim();
      return v || fallback;
    };
    return {
      ink: get('--ink', '#1d1c19'),
      text: get('--text', '#302e28'),
      muted: get('--muted', '#756d5c'),
      faint: get('--faint', '#8b8271'),
      rule: get('--rule', '#e3dbca'),
      ruleStrong: get('--rule-strong', 'rgba(29,28,25,.28)'),
      surface: get('--surface', '#fffdf8'),
      surface2: get('--surface-2', '#f7f2e7'),
      accent: get('--accent', '#b23a24'),
      teal: get('--teal', '#245a51'),
      bg: get('--bg', '#fbf9f4')
    };
  }

  function alpha(color, a) {
    // 只处理 hex；站点变量都是 hex。
    var m = /^#([0-9a-f]{6})$/i.exec(color);
    if (!m) return color;
    var n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function prep(canvas, W, H) {
    if (!canvas) return null;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    return ctx;
  }

  function flash(btn, text) {
    if (!btn) return;
    var old = btn.textContent;
    btn.textContent = text;
    btn.disabled = true;
    setTimeout(function () { btn.textContent = old; btn.disabled = false; }, 1600);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
  }

  function shortHash(h) {
    return String(h || '').slice(0, 16).replace(/(.{4})/g, '$1 ').trim();
  }

  function b64urlEncode(text) {
    var bytes = new TextEncoder().encode(text);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlDecode(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function formatValue(key, v) {
    if (key === 'formal_punct') return Math.round(v * 100) + '%';
    if (key === 'repeat_bigram') return (v * 100).toFixed(1) + '%';
    if (key === 'ttr') return v.toFixed(2);
    if (key === 'sentence_cv') return v.toFixed(2);
    if (key === 'q_exclaim') return v.toFixed(2);
    return v.toFixed(1);
  }

  function accPct(x) { return (x * 100).toFixed(1) + '%'; }

  function formatSigned(x, digits) {
    var n = Number(x);
    var s = Math.abs(n).toFixed(digits == null ? 2 : digits);
    return (n >= 0 ? '+' : '−') + s;
  }

  /* --------------------------------------------------------------- canvas */

  function drawGauge(score) {
    var canvas = $('#inkGauge');
    if (!canvas) return;
    var W = 168, H = 112;
    var ctx = prep(canvas, W, H);
    if (!ctx) return;
    var p = palette();
    var cx = W / 2, cy = 96, r = 60;
    var a0 = Math.PI, a1 = Math.PI * 2;
    var pctv = Math.max(0, Math.min(1, score / 100));

    ctx.lineCap = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = p.surface2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, a0, a1);
    ctx.stroke();

    var verdict = state.current ? state.current.verdict : 'uncertain';
    var color = verdict === 'human' ? p.teal : verdict === 'model' ? p.accent : p.faint;
    if (pctv > 0.005) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a0 + (a1 - a0) * pctv);
      ctx.stroke();
    }

    for (var i = 0; i <= 10; i++) {
      var a = a0 + (a1 - a0) * (i / 10);
      var inner = i % 5 === 0 ? r - 13 : r - 8;
      ctx.strokeStyle = i % 5 === 0 ? p.ruleStrong : p.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3));
      ctx.stroke();
    }

    var na = a0 + (a1 - a0) * pctv;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(na) * 10, cy + Math.sin(na) * 10);
    ctx.lineTo(cx + Math.cos(na) * (r - 14), cy + Math.sin(na) * (r - 14));
    ctx.stroke();
    ctx.fillStyle = p.ink;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.faint;
    ctx.font = '8px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('人写', 5, H - 4);
    ctx.textAlign = 'right';
    ctx.fillText('模型', W - 5, H - 4);
  }

  function animateGauge(from, to) {
    if (state.gaugeFrame) cancelAnimationFrame(state.gaugeFrame);
    var start = performance.now();
    var dur = 520;
    function tick(now) {
      var k = Math.min(1, (now - start) / dur);
      var e = 1 - Math.pow(1 - k, 3);
      drawGauge(from + (to - from) * e);
      if (k < 1) state.gaugeFrame = requestAnimationFrame(tick);
    }
    state.gaugeFrame = requestAnimationFrame(tick);
  }

  function bitAt(hash, i) {
    var ch = hash.charAt(i % Math.max(1, hash.length));
    var v = parseInt(ch, 16);
    if (isNaN(v)) v = ch.charCodeAt(0) & 15;
    return (v >> (i % 4)) & 1;
  }

  function drawSeal(canvas, hash, size) {
    if (!canvas) return;
    var W = size || 260;
    var ctx = prep(canvas, W, W);
    if (!ctx) return;
    var p = palette();
    var n = W < 140 ? 13 : 19;
    var pad = Math.round(W * 0.105);
    var inner = W - pad * 2;
    var cell = inner / n;

    // 四角裁切标记：像一份档案，而不是二维码。
    var arm = Math.round(W * 0.045);
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1.2;
    [[pad - 12, pad - 12, 1, 1], [W - pad + 12, pad - 12, -1, 1],
     [pad - 12, W - pad + 12, 1, -1], [W - pad + 12, W - pad + 12, -1, -1]].forEach(function (c) {
      ctx.beginPath();
      ctx.moveTo(c[0] + arm * c[2], c[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(c[0], c[1] + arm * c[3]);
      ctx.stroke();
    });

    ctx.strokeStyle = p.rule;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad - 0.5, pad - 0.5, inner + 1, inner + 1);

    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        var bit = bitAt(hash, y * n + x);
        if (!bit) continue;
        // 中心留一个十字空位，让整块图案有「印」的重心。
        var mx = Math.abs(x - (n - 1) / 2), my = Math.abs(y - (n - 1) / 2);
        if (mx < 1.6 && my < 1.6) continue;
        ctx.fillStyle = alpha(p.accent, 0.88);
        roundRect(ctx, pad + x * cell + 0.6, pad + y * cell + 0.6, cell - 1.2, cell - 1.2, Math.max(1, cell * 0.18));
        ctx.fill();
      }
    }

    // 中央的小十字
    var cc = W / 2;
    ctx.strokeStyle = p.ink;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cc - cell * 0.9, cc);
    ctx.lineTo(cc + cell * 0.9, cc);
    ctx.moveTo(cc, cc - cell * 0.9);
    ctx.lineTo(cc, cc + cell * 0.9);
    ctx.stroke();

    ctx.fillStyle = p.faint;
    ctx.font = Math.max(6, Math.round(W * 0.031)) + 'px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    var label = String(hash || '').slice(0, 8).toUpperCase();
    ctx.fillText('· ' + label + ' ·', W / 2, W - pad * 0.28);
  }

  function drawRadar(result) {
    var canvas = $('#inkRadar');
    if (!canvas || !result) return;
    var W = 560, H = 380;
    var ctx = prep(canvas, W, H);
    if (!ctx) return;
    var p = palette();
    var cx = W / 2, cy = H / 2 + 4, R = 112;
    var axes = [
      { key: 'avg_sentence', label: '句长' },
      { key: 'sentence_cv', label: '波动' },
      { key: 'connective', label: '路标' },
      { key: 'cliche', label: '套话' },
      { key: 'colloquial', label: '口语' },
      { key: 'repeat_bigram', label: '重复' },
      { key: 'specificity', label: '具体' },
      { key: 'abstract', label: '抽象' }
    ];
    var n = axes.length;
    var byKey = {};
    result.contributions.forEach(function (c) { byKey[c.key] = c; });

    function point(i, v) {
      var a = -Math.PI / 2 + i * Math.PI * 2 / n;
      return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v];
    }

    for (var ring = 1; ring <= 4; ring++) {
      ctx.beginPath();
      for (var i = 0; i < n; i++) {
        var pt = point(i, ring / 4);
        if (i === 0) ctx.moveTo(pt[0], pt[1]);
        else ctx.lineTo(pt[0], pt[1]);
      }
      ctx.closePath();
      ctx.strokeStyle = ring === 4 ? p.ruleStrong : p.rule;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    for (var s = 0; s < n; s++) {
      var end = point(s, 1);
      ctx.strokeStyle = p.rule;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(end[0], end[1]);
      ctx.stroke();
    }

    // 训练集均值 = z 0，对应半径 0.5
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = p.faint;
    ctx.beginPath();
    for (var b = 0; b < n; b++) {
      var bp = point(b, 0.5);
      if (b === 0) ctx.moveTo(bp[0], bp[1]);
      else ctx.lineTo(bp[0], bp[1]);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    var vals = [];
    axes.forEach(function (a, i) {
      var c = byKey[a.key];
      var z = c ? c.z : 0;
      var v = Math.max(0.08, Math.min(0.96, 0.5 + z * 0.17));
      vals.push(v);
    });

    ctx.beginPath();
    for (var v = 0; v < n; v++) {
      var vp = point(v, vals[v]);
      if (v === 0) ctx.moveTo(vp[0], vp[1]);
      else ctx.lineTo(vp[0], vp[1]);
    }
    ctx.closePath();
    ctx.fillStyle = alpha(p.accent, 0.12);
    ctx.fill();
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    for (var d = 0; d < n; d++) {
      var dp = point(d, vals[d]);
      ctx.fillStyle = p.accent;
      ctx.beginPath();
      ctx.arc(dp[0], dp[1], 3, 0, Math.PI * 2);
      ctx.fill();
    }

    axes.forEach(function (a, i) {
      var lp = point(i, 1.25);
      var align = 'center';
      if (lp[0] < cx - 8) align = 'right';
      else if (lp[0] > cx + 8) align = 'left';
      ctx.fillStyle = p.muted;
      ctx.font = '11px "PingFang SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = align;
      ctx.textBaseline = 'middle';
      ctx.fillText(a.label, lp[0], lp[1]);
    });

    ctx.fillStyle = p.faint;
    ctx.font = '8px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('外圈 = 偏离训练均值 +2.9σ', 12, 10);
  }

  function drawLoss(loss) {
    var canvas = $('#inkLoss');
    if (!canvas || !loss || !loss.length) return;
    var W = 620, H = 220;
    var ctx = prep(canvas, W, H);
    if (!ctx) return;
    var p = palette();
    var pad = { l: 38, r: 12, t: 12, b: 26 };
    var iw = W - pad.l - pad.r;
    var ih = H - pad.t - pad.b;
    var maxY = Math.max.apply(null, loss.map(function (d) { return d.loss; }));
    var minY = 0;
    var maxX = loss[loss.length - 1].epoch || 1;
    var y = function (v) { return pad.t + ih - (v - minY) / (maxY - minY || 1) * ih; };
    var x = function (v) { return pad.l + v / maxX * iw; };

    ctx.strokeStyle = p.rule;
    ctx.lineWidth = 1;
    ctx.fillStyle = p.faint;
    ctx.font = '9px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var g = 0; g <= 4; g++) {
      var gy = pad.t + ih * g / 4;
      ctx.beginPath();
      ctx.moveTo(pad.l, gy);
      ctx.lineTo(W - pad.r, gy);
      ctx.stroke();
      var val = maxY * (1 - g / 4);
      ctx.fillText(val.toFixed(2), pad.l - 6, gy);
    }

    ctx.beginPath();
    loss.forEach(function (d, i) {
      if (i === 0) ctx.moveTo(x(d.epoch), y(d.loss));
      else ctx.lineTo(x(d.epoch), y(d.loss));
    });
    ctx.strokeStyle = p.accent;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.lineTo(x(maxX), pad.t + ih);
    ctx.lineTo(x(0), pad.t + ih);
    ctx.closePath();
    ctx.fillStyle = alpha(p.accent, 0.08);
    ctx.fill();

    ctx.fillStyle = p.faint;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('epoch 0', pad.l, H - pad.b + 6);
    ctx.textAlign = 'right';
    ctx.fillText('epoch ' + maxX, W - pad.r, H - pad.b + 6);
  }

  /* --------------------------------------------------------------- result */

  function verdictCopy(result) {
    var ai = result.contributions.filter(function (c) { return c.contrib > 0.12; });
    var human = result.contributions.filter(function (c) { return c.contrib < -0.12; });
    function phrases(list) {
      return list.slice(0, 3).map(function (c) {
        var where = Math.abs(c.z) < 0.15 ? '接近均值' : (c.z > 0 ? '偏多' : '偏少');
        return c.label.name + where;
      }).join('、');
    }
    var main = '';
    var evidence = '';
    if (result.verdict === 'model') {
      main = '句长更整齐、路标词与抽象名词更密，这批语料里模型写的文字更像这样。';
      evidence = ai.length ? '推向模型：' + phrases(ai) + '。' : '';
      if (human.length) evidence += '反方向：' + phrases(human.slice(0, 1)) + '。';
    } else if (result.verdict === 'human') {
      main = '句长更参差、口语和具体细节更多，这批语料里人写的文字更像这样。';
      evidence = human.length ? '推向人写：' + phrases(human) + '。' : '';
      if (ai.length) evidence += '反方向：' + phrases(ai.slice(0, 1)) + '。';
    } else {
      main = '分数落在中间带：它更像两种文风的混合，或者这批语料没覆盖到的写法。';
      evidence = (ai.length ? '推向模型：' + phrases(ai) + '。' : '') +
        (human.length ? '推向人写：' + phrases(human) + '。' : '');
    }
    return {
      title: result.verdict === 'human' ? '更像人写' : result.verdict === 'model' ? '更像模型写的' : '证据不足',
      note: main + evidence
    };
  }

  function renderBars(result) {
    var host = $('#inkBars');
    if (!host) return;
    var items = result.contributions.slice();
    if (state.sort === 'table') {
      var order = {};
      Ink.KEYS.forEach(function (k, i) { order[k] = i; });
      items.sort(function (a, b) { return order[a.key] - order[b.key]; });
    }
    var maxAbs = Math.max.apply(null, items.map(function (c) { return Math.abs(c.contrib); }).concat([0.8]));
    var head = '<div class="ink-bar-head"><span></span><span></span><span>当前值</span><span>贡献</span></div>';
    host.innerHTML = head + items.map(function (c) {
      var human = c.contrib < 0;
      var w = Math.min(48, Math.abs(c.contrib) / maxAbs * 48);
      var side = human ? 'right:50%;' : 'left:50%;';
      return '<div class="ink-bar-row">' +
        '<div class="ink-bar-name">' + esc(c.label.name) + '<small>z ' + formatSigned(c.z, 1) + ' · w ' + formatSigned(c.weight, 2) + '</small></div>' +
        '<div class="ink-bar-track"><span class="ink-bar-fill ' + (human ? 'human' : 'model') + '" style="' + side + 'width:' + w.toFixed(2) + '%"></span></div>' +
        '<div class="ink-bar-value">' + esc(formatValue(c.key, result.features[c.key])) + '</div>' +
        '<div class="ink-bar-contrib ' + (human ? 'human' : 'model') + '">' + formatSigned(c.contrib, 2) + '</div>' +
        '</div>';
    }).join('');
  }

  function renderAnnotation(result) {
    var host = $('#inkAnnotated');
    if (!host) return;
    var text = result.text;
    var ranges = result.annotations || [];
    if (!ranges.length) {
      host.textContent = text;
    } else {
      var out = '', last = 0;
      ranges.forEach(function (r) {
        if (r.start > last) out += esc(text.slice(last, r.start));
        out += '<span class="mk mk-' + r.kind + '">' + esc(text.slice(r.start, r.end)) + '</span>';
        last = r.end;
      });
      out += esc(text.slice(last));
      host.innerHTML = out;
    }

    var hits = result.hits || {};
    var names = {};
    ranges.forEach(function (r) {
      names[r.kind] = names[r.kind] || [];
      if (names[r.kind].indexOf(r.word) < 0) names[r.kind].push(r.word);
    });

    var notes = [];
    var labels = { cliche: '套话', connective: '路标词', colloquial: '口语颗粒', hedge: '模糊限制语' };
    var phraseHits = 0;
    ['cliche', 'connective', 'colloquial', 'hedge'].forEach(function (k) {
      var n = hits[k] || 0;
      phraseHits += n;
      if (n > 0) {
        notes.push('<b>' + labels[k] + ' ' + n + ' 处</b>：' + esc((names[k] || []).slice(0, 4).join(' / ')));
      }
    });
    if (!phraseHits) {
      notes.push('<b>词典没有命中</b>：这段文字的分数主要来自句长、重复率和用字丰富度。');
    }
    if (result.longest && result.longest.length) {
      var s = result.longest[0];
      notes.push('<b>最长句 ' + s.chars + ' 字</b>：' + esc(s.text.slice(0, 34) + (s.text.length > 34 ? '…' : '')));
    }
    var formal = Math.round(result.features.formal_punct * 100);
    notes.push('<b>正式标点 ' + formal + '%</b>：分号、冒号、破折号、书名号占全部标点的比例。');
    if (result.chars < 80) {
      notes.push('<b>样本偏短</b>：只有 ' + result.chars + ' 字，可靠性 ' + pct(result.reliability) + '。结论容易被打脸。');
    }
    var list = $('#inkNotes');
    if (list) list.innerHTML = notes.map(function (n) { return '<li>' + n + '</li>'; }).join('');
  }

  function renderResult(result) {
    var card = $('#inkResult');
    if (!card) return;
    $('#inkEmpty').hidden = true;
    $('#inkResultBody').hidden = false;
    card.classList.add('is-ready');
    card.setAttribute('data-verdict', result.verdict);

    var copy = verdictCopy(result);
    $('#inkVerdict').textContent = copy.title;
    $('#inkVerdictNote').textContent = copy.note;
    $('#inkMeta').textContent = result.chars + ' 字 · ' + result.sentences + ' 句 · 可靠性 ' + pct(result.reliability) +
      (result.chars < 80 ? ' · 样本偏短' : '');

    var from = Number($('#inkScore').textContent) || 0;
    animateGauge(from, result.score);
    $('#inkScore').textContent = result.score;

    $('#inkHash').textContent = shortHash(result.digest);
    drawSeal($('#inkSeal'), result.digest, 260);
    drawRadar(result);
    renderBars(result);
    renderAnnotation(result);

    $('#inkEvidence').hidden = false;
    $('#inkAnnotate').hidden = false;

    if ($('#inkEvidence').scrollIntoView && window.innerWidth < 1100) {
      try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {}
    }
  }

  /* ---------------------------------------------------------------- ledger */

  function loadLedger() {
    try {
      var raw = localStorage.getItem(ledgerKey);
      var arr = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) state.ledger = arr.filter(function (r) { return r && r.sig; });
    } catch (e) { state.ledger = []; }
  }

  function saveLedger() {
    try { localStorage.setItem(ledgerKey, JSON.stringify(state.ledger)); }
    catch (e) { console.warn('墨证：本地档案写入失败', e); }
  }

  function timeText(ts) {
    var d = new Date(ts);
    function z(n) { return (n < 10 ? '0' : '') + n; }
    return z(d.getMonth() + 1) + '/' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
  }

  function sigPayload(r) {
    return [r.prev, r.seq, r.ts, r.textHash, r.modelHash, r.score, r.verdict, r.version].join('|');
  }

  async function appendLedger(result) {
    await state.ready;
    var rec = {
      seq: state.ledger.length ? state.ledger[state.ledger.length - 1].seq + 1 : 1,
      ts: Date.now(),
      excerpt: result.text.replace(/\s+/g, ' ').slice(0, 40),
      score: result.score,
      verdict: result.verdict,
      textHash: (result.textHash || '').slice(0, 16),
      modelHash: state.modelHash.slice(0, 16),
      version: Ink.VERSION,
      prev: state.ledger.length ? state.ledger[state.ledger.length - 1].sig : 'GENESIS'
    };
    rec.sig = (await Ink.sha256Hex(sigPayload(rec))).slice(0, 16);
    state.ledger.push(rec);
    saveLedger();
    renderLedger();
  }

  function renderLedger() {
    var list = $('#inkLedgerList');
    var status = $('#inkLedgerStatus');
    if (!list || !status) return;
    var n = state.ledger.length;
    status.className = 'ink-ledger-status';
    status.innerHTML = n
      ? '已记录 <b>' + n + '</b> 条 · 最新 #' + state.ledger[n - 1].seq + ' · 本机 localStorage'
      : '还没有记录。做一次取证，这里会写下第一条。';
    if (!n) {
      list.innerHTML = '<li class="ink-ledger-empty">档案为空。</li>';
      return;
    }
    var head = '<li class="ink-ledger-head"><span>#</span><span>摘要</span><span class="score">分数</span><span class="when">时间</span><span class="sig">链签名</span></li>';
    list.innerHTML = head + state.ledger.slice(-6).reverse().map(function (r) {
      return '<li>' +
        '<span class="seq">#' + r.seq + '</span>' +
        '<span class="excerpt" title="' + esc(r.excerpt) + '">' + esc(r.excerpt) + '</span>' +
        '<span class="score">' + r.score + '</span>' +
        '<span class="when">' + timeText(r.ts) + '</span>' +
        '<span class="sig">' + esc(r.sig.slice(0, 8)) + '…</span>' +
        '</li>';
    }).join('');
  }

  async function verifyLedger() {
    var status = $('#inkLedgerStatus');
    if (!state.ledger.length) {
      status.className = 'ink-ledger-status bad';
      status.innerHTML = '<b>空档案</b>：没有可校验的记录。';
      return;
    }
    var prev = 'GENESIS';
    var bad = null;
    for (var i = 0; i < state.ledger.length; i++) {
      var r = state.ledger[i];
      var expect = (await Ink.sha256Hex(sigPayload(r))).slice(0, 16);
      if (r.prev !== prev || r.sig !== expect) { bad = { i: i, r: r }; break; }
      prev = r.sig;
    }
    if (bad) {
      status.className = 'ink-ledger-status bad';
      status.innerHTML = '<b>校验失败</b>：第 #' + bad.r.seq + ' 条的链签名或前序对不上。档案被改过。';
    } else {
      status.className = 'ink-ledger-status';
      status.innerHTML = '<b>链条完整</b>：' + state.ledger.length + ' 条记录的哈希全部对得上。';
    }
  }

  function exportLedger() {
    var payload = {
      site: 'hulaoyu.github.io',
      engine: Ink.VERSION,
      modelHash: state.modelHash,
      exportedAt: new Date().toISOString(),
      note: '只含摘要与哈希，不含原文。sig = SHA-256(prev|seq|ts|textHash|modelHash|score|verdict|version) 前 16 位。',
      records: state.ledger
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'inkprint-ledger-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }

  /* ---------------------------------------------------------------- analyze */

  async function runAnalysis(opts) {
    opts = opts || {};
    var text = Ink.normalizeText($('#inkText').value);
    var chars = Ink.cjkCount(text);
    var hint = $('#inkInputHint');
    if (chars < 12) {
      hint.textContent = '至少写 12 个汉字再取证';
      hint.classList.add('is-warn');
      return;
    }
    hint.classList.remove('is-warn');
    hint.textContent = '建议 120 字以上';

    var result = Ink.analyze(text, state.model);
    await state.ready;
    result.textHash = await Ink.sha256Hex(text);
    result.digest = await Ink.sha256Hex([
      result.textHash, state.modelHash, result.score, result.sentences, Ink.VERSION
    ].join('|'));
    state.current = result;
    renderResult(result);

    if (opts.ledger !== false) {
      try { await appendLedger(result); }
      catch (e) { console.warn('墨证：写档案失败', e); }
    }

    // 地址栏里保留一个可分享的 case，不刷新页面。
    if (opts.url !== false) {
      try {
        var url = location.pathname + '#case=' + b64urlEncode(result.text);
        history.replaceState(null, '', url);
      } catch (e) {}
    }
  }

  function reportMarkdown(result) {
    var lines = [
      '# 墨证 · 鉴伪报告',
      '',
      '- 时间：' + new Date().toLocaleString('zh-CN'),
      '- 分数：' + result.score + '/100（' + (result.verdict === 'human' ? '更像人写' : result.verdict === 'model' ? '更像模型写的' : '证据不足') + '）',
      '- 文本：' + result.chars + ' 字 / ' + result.sentences + ' 句 / 可靠性 ' + pct(result.reliability),
      '- 内容指纹：' + shortHash(result.digest),
      '- 文本哈希：' + (result.textHash || '').slice(0, 16),
      '- 模型：' + Ink.VERSION + ' / ' + state.modelHash.slice(0, 16),
      '',
      '## 主要证据',
      ''
    ];
    result.contributions.slice(0, 6).forEach(function (c) {
      lines.push('- ' + c.label.name + '：' + formatValue(c.key, result.features[c.key]) +
        '（z ' + formatSigned(c.z, 2) + '，贡献 ' + formatSigned(c.contrib, 2) + '）');
    });
    lines.push('', '## 原文', '', result.text, '');
    lines.push('> 这是文风距离，不是作者身份。请勿作为处分或指控依据。');
    return lines.join('\n');
  }

  /* ----------------------------------------------------------------- blind */

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function renderBlind() {
    var grid = $('#inkBlindGrid');
    if (!grid) return;
    var rows = state.fit.blind.rows;
    state.blind.order = shuffle(rows);
    state.blind.answers = {};
    state.blind.done = false;
    var machineTotal = rows.filter(function (r) {
      return (r.p >= 0.5 ? 1 : 0) === r.label;
    }).length;
    $('#inkYouScore').textContent = '0';
    $('#inkMachineScore').textContent = machineTotal;
    $('#inkBlindSummary').textContent = '选完六段，这里会给出总结。';

    grid.innerHTML = state.blind.order.map(function (row, i) {
      return '<article class="ink-blind-card" data-index="' + i + '">' +
        '<p class="ink-blind-text">' + esc(row.text) + '</p>' +
        '<div class="ink-blind-card-foot">' +
        '<button type="button" class="ink-guess" data-guess="0">人写</button>' +
        '<button type="button" class="ink-guess" data-guess="1">模型写</button>' +
        '<span class="ink-reveal" hidden></span>' +
        '</div></article>';
    }).join('');
  }

  function answerBlind(card, guess) {
    var i = Number(card.getAttribute('data-index'));
    if (state.blind.answers[i] != null) return;
    var row = state.blind.order[i];
    state.blind.answers[i] = guess;

    var truth = row.label === 0 ? '人写' : '模型写';
    var machine = row.p >= 0.5 ? '模型写' : '人写';
    var machineHit = (row.p >= 0.5 ? 1 : 0) === row.label;
    var humanHit = guess === row.label;

    $$('.ink-guess', card).forEach(function (b) {
      b.disabled = true;
      b.classList.toggle('is-picked', Number(b.getAttribute('data-guess')) === guess);
    });
    card.classList.add('is-done', humanHit ? 'is-correct' : 'is-wrong');

    var reveal = $('.ink-reveal', card);
    reveal.hidden = false;
    reveal.innerHTML = '真相：<b>' + truth + '</b><br>鉴伪台：<span class="' + (machineHit ? 'ok' : 'bad') + '">' +
      machine + ' ' + Math.round(row.p * 100) + '</span>';

    var you = 0, machineScore = 0, answered = 0;
    state.blind.order.forEach(function (r, idx) {
      if (state.blind.answers[idx] != null) {
        answered++;
        if (state.blind.answers[idx] === r.label) you++;
      }
      if ((r.p >= 0.5 ? 1 : 0) === r.label) machineScore++;
    });
    $('#inkYouScore').textContent = you;
    $('#inkMachineScore').textContent = machineScore;

    if (answered === state.blind.order.length && !state.blind.done) {
      state.blind.done = true;
      var summary = '你答对 ' + you + '/6，鉴伪台答对 ' + machineScore + '/6。';
      if (machineScore > you) summary += ' 这一次它赢了你。';
      else if (machineScore === you) summary += ' 打平。';
      else summary += ' 这一次你赢了它。';
      summary += ' 但别急着服气：盲测里有一段口语化的模型文字被它放过了（A18），也有一段写得整齐的人写文字差点被判成模型（H18）。分数测的是文风，不是作者。';
      $('#inkBlindSummary').textContent = summary;
    }
  }

  /* ------------------------------------------------------------ adversary */

  function findCorpus(id) {
    for (var i = 0; i < Ink.CORPUS.length; i++) {
      if (Ink.CORPUS[i].id === id) return Ink.CORPUS[i];
    }
    return null;
  }

  function advStrip(text) {
    var out = text;
    ['首先，', '其次，', '再次，', '最后，', '此外，', '然而，', '因此，', '同时，', '综上所述，', '总而言之，', '由此可见，', '值得注意的是，', '与此同时，'].forEach(function (w) {
      out = out.split(w).join('');
    });
    out = out.replace(/([，。；：])\1+/g, '$1');
    return out;
  }

  function advColloquial(text) {
    var map = [
      ['首先，', '先说，'], ['其次，', '再说，'], ['最后，', '末了，'],
      ['因此', '所以'], ['此外', '还有'], ['然而', '不过'], ['同时', '另外'],
      ['我们', '我'], ['应当', '得'], ['应该', '得'], ['不仅', '不光'], ['而且', '还'],
      ['从而', '这样'], ['具有重要意义', '挺重要的'], ['随着', '跟着']
    ];
    var out = text;
    map.forEach(function (p) { out = out.split(p[0]).join(p[1]); });
    if (out.indexOf('说实话') !== 0) out = '说实话，' + out;
    if (out.slice(-6).indexOf('反正') < 0) out += '反正我是这么想的。';
    return out;
  }

  function advSplit(text) {
    var out = text.replace(/；/g, '。');
    var parts = out.match(/[^。！？]+[。！？]?/g) || [out];
    return parts.map(function (s) {
      if (Ink.cjkCount(s) <= 30) return s;
      var bits = s.split('，');
      if (bits.length < 4) return s;
      var mid = Math.floor(bits.length / 2);
      return bits.slice(0, mid).join('，') + '。' + bits.slice(mid).join('，');
    }).join('');
  }

  function advDetail(text) {
    var map = [
      ['生活', '我在合肥租的那间次卧'], ['人们', '楼下修车的老陈他们'], ['社会', '我们小区'],
      ['工作', '在超市理货'], ['学习', '背那本翻烂了的单词书'], ['效率', '一个下午能多做两顿饭'],
      ['时代', '2026 年春天'], ['技术', '那台二手笔记本'], ['城市', '合肥'], ['团队', '我们四个人'],
      ['未来', '下个月十五号'], ['成长', '膝盖上那块疤']
    ];
    var out = text, hit = false;
    map.forEach(function (p) {
      if (out.indexOf(p[0]) >= 0) { out = out.split(p[0]).join(p[1]); hit = true; }
    });
    if (!hit) out += '（说具体点：上周三晚上十点，我在望江路的天桥上又想起这件事。）';
    return out;
  }

  function advReset() {
    state.adv.text = state.adv.base;
  }

  function renderAdv() {
    var host = $('#inkAdvText');
    if (!host) return;
    host.textContent = state.adv.text;
    var before = state.adv.before ? state.adv.before.score : null;
    var after = state.adv.after ? state.adv.after.score : null;
    $('#inkAdvBefore').textContent = before == null ? '–' : before;
    $('#inkAdvAfter').textContent = after == null ? '–' : after;
    var delta = $('#inkAdvDelta');
    if (before == null || after == null) {
      delta.textContent = '';
      delta.className = 'ink-delta';
    } else {
      var d = after - before;
      delta.textContent = (d > 0 ? '+' : '') + d;
      delta.className = 'ink-delta ' + (d < 0 ? 'down' : d > 0 ? 'up' : '');
    }
    var note = $('#inkAdvNote');
    if (note) {
      if (before != null && after != null && after < before) {
        note.textContent = '分数掉了 ' + (before - after) + ' 分。没有改事实，只改了文风，探测器就松口了。';
      } else if (before != null && after != null && after > before) {
        note.textContent = '分数反而升了 ' + (after - before) + ' 分。改写不一定朝一个方向走，这也是它不可靠的地方。';
      } else {
        note.textContent = '分数掉得越快，说明这个探测器越依赖表面文风。它不是一个「AI 作者探测器」。';
      }
    }
  }

  async function runAdv() {
    if (!state.adv.text) return;
    var r = Ink.analyze(state.adv.text, state.model);
    if (!state.adv.before) state.adv.before = r;
    state.adv.after = r;
    renderAdv();
  }

  function applyAdv(kind) {
    var text = state.adv.text;
    if (kind === 'reset') {
      advReset();
    } else if (kind === 'colloquial') {
      text = advColloquial(text);
    } else if (kind === 'split') {
      text = advSplit(text);
    } else if (kind === 'strip') {
      text = advStrip(text);
    } else if (kind === 'detail') {
      text = advDetail(text);
    }
    state.adv.text = text.slice(0, 1600);
    runAdv();
  }

  /* ---------------------------------------------------------------- engine */

  function renderEngine() {
    var fit = state.fit;
    if (!fit) return;
    $('#inkTrainAcc').textContent = accPct(fit.train.acc) + ' · ' + fit.train.n;
    $('#inkLooAcc').textContent = accPct(fit.loo.acc);
    $('#inkTestAcc').textContent = accPct(fit.test.acc) + ' · ' + fit.test.n;
    $('#inkBlindAcc').textContent = accPct(fit.blind.acc) + ' · ' + fit.blind.n;
    $('#inkLossNote').textContent = fit.model.epochs + ' 轮 · 末值 ' + fit.model.loss[fit.model.loss.length - 1].loss.toFixed(3);
    drawLoss(fit.model.loss);

    var host = $('#inkFeatureTable');
    if (!host) return;
    var maxAbs = Math.max.apply(null, Ink.KEYS.map(function (k) { return Math.abs(fit.model.w[k]); }).concat([0.2]));
    host.innerHTML = Ink.KEYS.map(function (k) {
      var w = fit.model.w[k];
      var human = w < 0;
      var width = Math.min(48, Math.abs(w) / maxAbs * 48);
      var lab = Ink.LABELS[k];
      var side = human ? 'right:50%;' : 'left:50%;';
      return '<div class="ink-weight-row" title="' + esc(lab.desc) + '">' +
        '<div class="ink-weight-name">' + esc(lab.name) + '<small>' + esc(lab.family) + ' · ' + esc(lab.desc) + '</small></div>' +
        '<div class="ink-weight-track"><span class="ink-weight-fill ' + (human ? 'human' : 'model') + '" style="' + side + 'width:' + width.toFixed(2) + '%"></span></div>' +
        '<div class="ink-weight-num">' + formatSigned(w, 2) + '</div>' +
        '</div>';
    }).join('');
  }

  /* ------------------------------------------------------------- bootstrap */

  function updateCount() {
    var text = $('#inkText').value;
    var n = Ink.cjkCount(text);
    var el = $('#inkCount');
    el.textContent = n + ' 字';
    el.classList.toggle('is-warn', n > 0 && n < 40);
    var hint = $('#inkInputHint');
    if (n >= 120) {
      hint.textContent = '长度够了';
      hint.classList.remove('is-warn');
    } else if (n > 0) {
      hint.textContent = n < 40 ? '再写一点' : '还可以更长';
      hint.classList.toggle('is-warn', n < 40);
    } else {
      hint.textContent = '建议 120 字以上';
      hint.classList.remove('is-warn');
    }
  }

  function loadSample(id) {
    var box = $('#inkText');
    if (id === 'short') {
      box.value = '今天下雨。没带伞。地铁口排队的人比平时多了一倍。';
    } else {
      var item = findCorpus(id);
      if (!item) return;
      box.value = item.text;
    }
    updateCount();
    runAnalysis();
  }

  function parseCase() {
    var m = /(?:^|[#&])case=([^&]+)/.exec(location.hash);
    if (!m) return;
    try {
      var text = b64urlDecode(m[1]);
      if (text && Ink.cjkCount(text) >= 12) {
        $('#inkText').value = text;
        updateCount();
        runAnalysis({ url: false });
      }
    } catch (e) {}
  }

  function observeTheme() {
    var last = document.documentElement.getAttribute('data-theme');
    var mo = new MutationObserver(function () {
      var now = document.documentElement.getAttribute('data-theme');
      if (now === last) return;
      last = now;
      drawSeal($('#inkHeroSeal'), heroHash, 360);
      drawSeal($('#inkEmptySeal'), 'INKPRINT-EMPTY', 300);
      if (state.current) {
        drawGauge(state.current.score);
        drawSeal($('#inkSeal'), state.current.digest, 260);
        drawRadar(state.current);
      }
      if (state.fit) drawLoss(state.fit.model.loss);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  function observeNav() {
    var sections = $$('.ink-section, #text-appendix').sort(function (a, b) {
      return a.offsetTop - b.offsetTop;
    });
    var links = $$('.ink-subnav a');
    if (!sections.length || !links.length) return;
    var ticking = false;
    function sync() {
      var y = window.scrollY + 140;
      var current = sections[0];
      sections.forEach(function (s) { if (s.offsetTop <= y) current = s; });
      links.forEach(function (a) {
        a.classList.toggle('is-active', a.getAttribute('href') === '#' + current.id);
      });
      ticking = false;
    }
    document.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(sync); }
    }, { passive: true });
    sync();
  }

  var heroHash = '';

  function bind() {
    var text = $('#inkText');
    text.addEventListener('input', updateCount);

    $('#inkAnalyze').addEventListener('click', function () { runAnalysis(); });
    text.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        runAnalysis();
      }
    });
    $('#inkClear').addEventListener('click', function () {
      text.value = '';
      updateCount();
      $('#inkResultBody').hidden = true;
      $('#inkEmpty').hidden = false;
      $('#inkResult').classList.remove('is-ready');
      $('#inkResult').removeAttribute('data-verdict');
      $('#inkEvidence').hidden = true;
      $('#inkAnnotate').hidden = true;
      $('#inkScore').textContent = '0';
      state.current = null;
      drawGauge(0);
      try { history.replaceState(null, '', location.pathname); } catch (e) {}
      text.focus();
    });

    $$('[data-sample]').forEach(function (b) {
      b.addEventListener('click', function () { loadSample(b.getAttribute('data-sample')); });
    });

    $('#inkCopyReport').addEventListener('click', async function () {
      if (!state.current) return;
      await copyText(reportMarkdown(state.current));
      flash(this, '已复制报告');
    });
    $('#inkCopyLink').addEventListener('click', async function () {
      if (!state.current) return;
      if (state.current.text.length > 4000) {
        flash(this, '文本太长');
        return;
      }
      var url = location.href.split('#')[0] + '#case=' + b64urlEncode(state.current.text);
      await copyText(url);
      flash(this, '已复制链接');
    });

    $$('[data-sort]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.sort = b.getAttribute('data-sort');
        $$('[data-sort]').forEach(function (x) {
          x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
        });
        if (state.current) renderBars(state.current);
      });
    });

    $('#inkBlindGrid').addEventListener('click', function (e) {
      var btn = e.target.closest('.ink-guess');
      if (!btn) return;
      var card = btn.closest('.ink-blind-card');
      answerBlind(card, Number(btn.getAttribute('data-guess')));
    });
    $('#inkBlindReset').addEventListener('click', renderBlind);

    $$('[data-adv]').forEach(function (b) {
      b.addEventListener('click', function () { applyAdv(b.getAttribute('data-adv')); });
    });

    $('#inkVerify').addEventListener('click', verifyLedger);
    $('#inkExport').addEventListener('click', exportLedger);
    $('#inkWipe').addEventListener('click', function () {
      if (!state.ledger.length) return;
      if (!window.confirm('清空本机的 ' + state.ledger.length + ' 条鉴伪档案？这个操作不能撤销。')) return;
      state.ledger = [];
      saveLedger();
      renderLedger();
      var status = $('#inkLedgerStatus');
      status.className = 'ink-ledger-status';
      status.innerHTML = '档案已清空。';
    });

    window.addEventListener('hashchange', parseCase);
  }

  async function boot() {
    drawSeal($('#inkHeroSeal'), 'INKPRINT-TASK-03-2026', 360);
    drawSeal($('#inkEmptySeal'), 'INKPRINT-EMPTY', 300);
    drawGauge(0);
    loadLedger();
    renderLedger();
    bind();
    updateCount();
    observeTheme();
    observeNav();

    state.fit = Ink.fit();
    state.model = state.fit.model;
    state.ready = Ink.modelFingerprint(state.model).then(function (h) {
      state.modelHash = h;
      var el = $('#inkEngineHash');
      if (el) el.textContent = h.slice(0, 12);
      return h;
    });

    renderEngine();
    renderBlind();

    var base = findCorpus('A02');
    state.adv.base = base ? base.text : '首先，我们需要明确目标。其次，要制定合理的计划。最后，还要及时复习。';
    state.adv.text = state.adv.base;
    state.adv.before = Ink.analyze(state.adv.base, state.model);
    state.adv.after = state.adv.before;
    renderAdv();

    heroHash = await Ink.sha256Hex('INKPRINT|TASK-03|墨证|2026');
    drawSeal($('#inkHeroSeal'), heroHash, 360);

    parseCase();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
