/* ==========================================================================
   墨证 · AI 鉴伪引擎
   --------------------------------------------------------------------------
   一个不联网、不调用模型接口的中文文风探测器：
   1. 从文本里抽 12 个可解释特征；
   2. 用页面自带的 24 段标注样本训练一个 12 维逻辑回归；
   3. 输出分数、逐维贡献、标注区间与可复核指纹。

   它测量的是「这段文字离训练语料里哪种文风更近」，
   不是「作者到底是不是 AI」。请不要把它当成处分或指控的依据。
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.Inkprint = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var CORPUS = root.INKPRINT_CORPUS || [];

  var VERSION = 'inkprint-1.0.0';
  var TEMPERATURE = 1.5;

  var KEYS = [
    'avg_sentence', 'sentence_cv', 'connective', 'cliche',
    'colloquial', 'formal_punct', 'q_exclaim', 'repeat_bigram',
    'specificity', 'abstract', 'hedge', 'ttr'
  ];

  var LABELS = {
    avg_sentence: {
      name: '平均句长', unit: '字/句', family: '节律',
      desc: '每个句子平均有多少个汉字。长句多、句子整齐，是模板化文本的常见外观。'
    },
    sentence_cv: {
      name: '句长波动', unit: 'CV', family: '节律',
      desc: '句长标准差除以均值。人写东西往往忽长忽短；机器更容易保持同一口气。'
    },
    connective: {
      name: '路标词密度', unit: '/百字', family: '句法',
      desc: '「首先、其次、因此、然而、综上所述」这类把结构说出口的词。'
    },
    cliche: {
      name: '套话密度', unit: '/百字', family: '词汇',
      desc: '「在当今」「具有重要意义」「前所未有的」这类放之四海皆准的短语。'
    },
    colloquial: {
      name: '口语颗粒', unit: '/百字', family: '词汇',
      desc: '「其实、后来、挺、吧、呗」这类带口气的词。'
    },
    formal_punct: {
      name: '正式标点占比', unit: '比例', family: '标点',
      desc: '分号、冒号、破折号、书名号在全部标点里的比例。'
    },
    q_exclaim: {
      name: '问叹密度', unit: '个/句', family: '标点',
      desc: '每个句子平均带几个问号或感叹号。'
    },
    repeat_bigram: {
      name: '二字重复率', unit: '比例', family: '词汇',
      desc: '相邻两字组合里重复出现的比例。词语层面的复读机指数。'
    },
    specificity: {
      name: '具体性', unit: '/百字', family: '内容',
      desc: '数字、时间、地名、书名、引语的数量。具体细节通常更难凭空生成。'
    },
    abstract: {
      name: '抽象名词密度', unit: '/百字', family: '词汇',
      desc: '「价值、意义、体系、能力、过程」这类不落在具体事物上的词。'
    },
    hedge: {
      name: '模糊限制语', unit: '/百字', family: '句法',
      desc: '「可能、往往、应当、值得、越来越」这类留有余地的说法。'
    },
    ttr: {
      name: '用字丰富度', unit: 'TTR', family: '词汇',
      desc: '不同汉字数除以总汉字数。越接近 1，重复用字越少。'
    }
  };

  var CONNECTIVES = [
    '首先', '其次', '再次', '最后', '此外', '然而', '因此', '同时', '不仅', '而且',
    '另一方面', '一方面', '综上所述', '总而言之', '由此可见', '换言之', '值得注意的是',
    '与此同时', '不仅如此', '更重要的是', '在此基础上', '总的来说', '也就是说',
    '除此之外', '正因如此'
  ];

  var CLICHES = [
    '在当今', '随着', '日益', '深刻影响', '重要意义', '扮演着', '发挥着', '不容忽视',
    '值得深思', '毋庸置疑', '不可否认', '极大地', '有效地', '更好地', '从而实现',
    '具有重要意义', '提供了', '在这个', '我们应当', '我们应该', '让我们', '共同营造',
    '赋能', '助力', '彰显', '新篇章', '一加一大于二', '良性循环', '可持续发展',
    '前所未有的', '信息爆炸', '快节奏', '宝贵财富', '必经之路', '立身之本',
    '重要课题', '广阔的发展空间'
  ];

  var COLLOQUIAL = [
    '其实', '反正', '大概', '挺', '特别', '有点儿', '一下', '你看', '你说', '说白了',
    '老实说', '说实话', '结果', '后来', '居然', '倒是', '呗', '嘛', '吧', '呢',
    '啊', '呀', '唉', '哎', '哈', '甭', '咋', '啥', '捣鼓', '折腾', '支棱', '蔫',
    '硬撑', '将错就错', '凉飕飕', '迷迷糊糊', '皱巴巴', '吱吱', '啪'
  ];

  var HEDGES = [
    '可能', '或许', '也许', '往往', '通常', '一般来说', '在一定程度上', '某种程度上',
    '相对而言', '总体而言', '可以说', '应当', '应该', '需要', '值得', '难免',
    '显得', '尤为', '更加', '越来越'
  ];

  var ABSTRACT = [
    '重要性', '必要性', '可能性', '有效性', '自觉性', '现代化', '城市化', '多元化',
    '能力', '素养', '水平', '质量', '价值', '意义', '体系', '机制', '模式', '结构',
    '空间', '过程', '意识', '观念', '思维', '心态', '作用', '影响', '发展', '建设',
    '管理', '服务', '资源', '环境', '关系', '问题', '挑战', '机遇', '目标', '方向',
    '基础', '条件', '保障', '支撑', '动力', '活力', '秩序', '温度', '归属感'
  ];

  var FORMAL_PUNCT = /[；：—（）《》〈〉]/g;
  var QUESTION = /[？?！!]/g;
  var SPECIFIC = /(\d+|[一二三四五六七八九十百千两]+(?:年|月|日|点|岁|块|毛|米|圈|次|个|本|张|辆)|大学|中学|小学|公司|小区|街道|路|市|县|村|省|医院|银行|书店|市场|车站|机场|《[^》]+》|“[^”]+”)/g;

  /* ---------------------------------------------------------------- utils */

  function cjkCount(text) {
    var m = String(text).match(/[\u4e00-\u9fff]/g);
    return m ? m.length : 0;
  }

  function countList(text, list) {
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      var w = list[i], at = 0, hit;
      while ((hit = text.indexOf(w, at)) >= 0) {
        n++;
        at = hit + w.length;
      }
    }
    return n;
  }

  function sentenceRanges(text) {
    var out = [];
    var re = /[^。！？!?…\n]+[。！？!?…]*/g;
    var m;
    while ((m = re.exec(text))) {
      var raw = m[0];
      if (cjkCount(raw) === 0) continue;
      out.push({ start: m.index, end: m.index + raw.length, text: raw.trim() });
    }
    return out;
  }

  function normalizeText(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
  }

  /* ------------------------------------------------------------- features */

  function features(input) {
    var text = normalizeText(input);
    var clean = text.replace(/\s+/g, '');
    var total = Math.max(1, cjkCount(clean));
    var sents = sentenceRanges(text);
    var lens = sents.map(function (s) { return cjkCount(s.text); });
    var n = Math.max(1, lens.length);
    var avg = lens.reduce(function (a, b) { return a + b; }, 0) / n;
    var variance = lens.reduce(function (a, b) { return a + (b - avg) * (b - avg); }, 0) / n;
    var cv = avg ? Math.sqrt(variance) / avg : 0;

    var punct = (clean.match(/[，。！？；：、…—“”‘’（）《》〈〉·～,.!?;:]/g) || []).length;
    var formal = (clean.match(FORMAL_PUNCT) || []).length;
    var q = (clean.match(QUESTION) || []).length;

    var chars = clean.replace(/[^\u4e00-\u9fff]/g, '');
    var uniq = Object.create(null);
    var bigrams = 0;
    for (var i = 0; i < chars.length - 1; i++) {
      var bg = chars.slice(i, i + 2);
      if (!uniq[bg]) uniq[bg] = 1;
      bigrams++;
    }
    var uniqCount = Object.keys(uniq).length;
    var repeat = bigrams ? 1 - uniqCount / bigrams : 0;
    var ttr = chars.length ? Object.keys(chars.split('').reduce(function (o, c) { o[c] = 1; return o; }, {})).length / chars.length : 0;

    var spec = (clean.match(SPECIFIC) || []).length;

    return {
      avg_sentence: avg,
      sentence_cv: cv,
      connective: countList(clean, CONNECTIVES) / total * 100,
      cliche: countList(clean, CLICHES) / total * 100,
      colloquial: countList(clean, COLLOQUIAL) / total * 100,
      formal_punct: punct ? formal / punct : 0,
      q_exclaim: q / n,
      repeat_bigram: repeat,
      specificity: spec / total * 100,
      abstract: countList(clean, ABSTRACT) / total * 100,
      hedge: countList(clean, HEDGES) / total * 100,
      ttr: ttr
    };
  }

  /* --------------------------------------------------------------- model */

  function stats(matrix) {
    var mean = {}, std = {};
    KEYS.forEach(function (k) {
      var vals = matrix.map(function (r) { return r[k]; });
      var m = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
      var v = vals.reduce(function (a, b) { return a + (b - m) * (b - m); }, 0) / vals.length;
      mean[k] = m;
      std[k] = Math.sqrt(v) || 1;
    });
    return { mean: mean, std: std };
  }

  function standardize(row, st) {
    var out = {};
    KEYS.forEach(function (k) { out[k] = (row[k] - st.mean[k]) / st.std[k]; });
    return out;
  }

  function sigmoid(x) {
    if (x > 30) return 1;
    if (x < -30) return 0;
    return 1 / (1 + Math.exp(-x));
  }

  function trainModel(rows, labels, opts) {
    opts = opts || {};
    var epochs = opts.epochs || 900;
    var lr = opts.lr || 0.25;
    var l2 = opts.l2 == null ? 0.015 : opts.l2;
    var st = stats(rows);
    var Z = rows.map(function (r) { return standardize(r, st); });
    var w = {};
    KEYS.forEach(function (k) { w[k] = 0; });
    var b = 0;
    var loss = [];

    for (var e = 0; e < epochs; e++) {
      var L = 0, gb = 0;
      var gw = {};
      KEYS.forEach(function (k) { gw[k] = 0; });

      for (var i = 0; i < Z.length; i++) {
        var s = b;
        for (var j = 0; j < KEYS.length; j++) s += w[KEYS[j]] * Z[i][KEYS[j]];
        var p = sigmoid(s);
        var y = labels[i];
        var err = p - y;
        L += -(y * Math.log(p + 1e-9) + (1 - y) * Math.log(1 - p + 1e-9));
        for (var q = 0; q < KEYS.length; q++) gw[KEYS[q]] += err * Z[i][KEYS[q]];
        gb += err;
      }

      for (var r = 0; r < KEYS.length; r++) {
        var k = KEYS[r];
        gw[k] = gw[k] / Z.length + l2 * w[k];
        w[k] -= lr * gw[k];
      }
      b -= lr * gb / Z.length;

      if (e % 20 === 0 || e === epochs - 1) loss.push({ epoch: e, loss: L / Z.length });
    }

    return { keys: KEYS.slice(), mean: st.mean, std: st.std, w: w, b: b, loss: loss, epochs: epochs, temperature: TEMPERATURE };
  }

  function decision(model, row) {
    var z = standardize(row, model);
    var logit = model.b;
    var contributions = [];
    KEYS.forEach(function (k) {
      var c = model.w[k] * z[k];
      logit += c;
      contributions.push({
        key: k, z: z[k], weight: model.w[k], contrib: c,
        label: LABELS[k]
      });
    });
    var raw = sigmoid(logit);
    var p = sigmoid(logit / (model.temperature || TEMPERATURE));
    contributions.sort(function (a, b) { return Math.abs(b.contrib) - Math.abs(a.contrib); });
    return { logit: logit, raw: raw, p: p, z: z, contributions: contributions };
  }

  function accuracy(model, rows, labels) {
    var ok = 0;
    var items = rows.map(function (row, i) {
      var d = decision(model, row);
      var pred = d.p >= 0.5 ? 1 : 0;
      if (pred === labels[i]) ok++;
      return { p: d.p, raw: d.raw, label: labels[i], pred: pred, hit: pred === labels[i] };
    });
    return { acc: rows.length ? ok / rows.length : 0, n: rows.length, items: items };
  }

  /* ----------------------------------------------------------- evaluation */

  function fit() {
    var train = [], test = [], blind = [];
    CORPUS.forEach(function (item) {
      var row = features(item.text);
      var copy = { id: item.id, text: item.text, topic: item.topic || '', label: item.label, row: row };
      if (item.split === 'train') train.push(copy);
      else if (item.split === 'test') test.push(copy);
      else blind.push(copy);
    });

    var model = trainModel(
      train.map(function (d) { return d.row; }),
      train.map(function (d) { return d.label; })
    );

    // 留一法：每次抽掉一段训练样本，重新训练后只预测它。
    var looOk = 0;
    var looMiss = [];
    train.forEach(function (hold, i) {
      var rows = [], labels = [];
      train.forEach(function (d, j) {
        if (j === i) return;
        rows.push(d.row);
        labels.push(d.label);
      });
      var m = trainModel(rows, labels, { epochs: 500 });
      var d = decision(m, hold.row);
      var pred = d.p >= 0.5 ? 1 : 0;
      if (pred === hold.label) looOk++;
      else looMiss.push({ id: hold.id, p: d.p, label: hold.label, pred: pred });
    });

    var trainAcc = accuracy(model, train.map(function (d) { return d.row; }), train.map(function (d) { return d.label; }));
    var testAcc = accuracy(model, test.map(function (d) { return d.row; }), test.map(function (d) { return d.label; }));
    var blindAcc = accuracy(model, blind.map(function (d) { return d.row; }), blind.map(function (d) { return d.label; }));

    return {
      version: VERSION,
      corpus: CORPUS.length,
      model: model,
      train: { n: train.length, acc: trainAcc.acc },
      loo: { acc: train.length ? looOk / train.length : 0, n: train.length, misses: looMiss },
      test: {
        acc: testAcc.acc, n: testAcc.n,
        rows: test.map(function (d, i) { var it = testAcc.items[i]; return { id: d.id, label: d.label, p: it.p, hit: it.hit, topic: d.topic }; })
      },
      blind: {
        acc: blindAcc.acc, n: blindAcc.n,
        rows: blind.map(function (d, i) { var it = blindAcc.items[i]; return { id: d.id, text: d.text, label: d.label, p: it.p, hit: it.hit, topic: d.topic }; })
      }
    };
  }

  /* --------------------------------------------------------------- analyze */

  function annotate(input) {
    var text = normalizeText(input);
    var groups = [
      { kind: 'cliche', words: CLICHES, priority: 4 },
      { kind: 'connective', words: CONNECTIVES, priority: 3 },
      { kind: 'hedge', words: HEDGES, priority: 2 },
      { kind: 'colloquial', words: COLLOQUIAL, priority: 1 }
    ];
    var hits = [];
    groups.forEach(function (g) {
      g.words.forEach(function (w) {
        var at = 0, idx;
        while ((idx = text.indexOf(w, at)) >= 0) {
          hits.push({ start: idx, end: idx + w.length, kind: g.kind, word: w, priority: g.priority });
          at = idx + w.length;
        }
      });
    });

    hits.sort(function (a, b) {
      return a.start - b.start || b.priority - a.priority || (b.end - b.start) - (a.end - a.start);
    });

    var chosen = [];
    var lastEnd = -1;
    hits.forEach(function (h) {
      if (h.start >= lastEnd) {
        chosen.push(h);
        lastEnd = h.end;
      }
    });
    return chosen;
  }

  function analyze(input, model) {
    var text = normalizeText(input);
    var f = features(text);
    var d = decision(model, f);
    var chars = cjkCount(text);
    var sents = sentenceRanges(text);
    var longest = sents.slice().sort(function (a, b) { return cjkCount(b.text) - cjkCount(a.text); }).slice(0, 3);

    var score = Math.round(d.p * 100);
    var verdict = d.p >= 0.6 ? 'model' : d.p <= 0.4 ? 'human' : 'uncertain';

    // 长度不足时，分数照算，但单独标出可靠性。
    var reliability = Math.max(0, Math.min(1, chars / 120));
    if (sents.length < 3) reliability *= 0.65;

    var marks = annotate(text);
    var hits = { cliche: 0, connective: 0, colloquial: 0, hedge: 0 };
    marks.forEach(function (h) { if (hits[h.kind] != null) hits[h.kind]++; });

    return {
      text: text,
      chars: chars,
      sentences: sents.length,
      score: score,
      p: d.p,
      raw: d.raw,
      logit: d.logit,
      verdict: verdict,
      reliability: reliability,
      features: f,
      contributions: d.contributions,
      annotations: marks,
      hits: hits,
      longest: longest.map(function (s) { return { text: s.text.trim(), chars: cjkCount(s.text) }; })
    };
  }

  /* ---------------------------------------------------------------- digest */

  function hex(buf) {
    var bytes = new Uint8Array(buf);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += ('0' + bytes[i].toString(16)).slice(-2);
    return out;
  }

  function fnv1a(str, seed) {
    var h = (seed >>> 0) || 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
    }
    return ('00000000' + h.toString(16)).slice(-8);
  }

  function fallbackDigest(str) {
    return fnv1a(str, 0x811c9dc5) + fnv1a(str, 0x9e3779b9) +
      fnv1a(str, 0x85ebca6b) + fnv1a(str, 0xc2b2ae35);
  }

  function sha256Hex(str) {
    var text = String(str);
    if (root.crypto && root.crypto.subtle && root.TextEncoder) {
      return root.crypto.subtle.digest('SHA-256', new root.TextEncoder().encode(text))
        .then(function (buf) { return hex(buf); })
        .catch(function () { return fallbackDigest(text); });
    }
    return Promise.resolve(fallbackDigest(text));
  }

  function modelFingerprint(model) {
    var payload = {
      version: VERSION,
      keys: model.keys,
      w: model.w,
      b: model.b,
      mean: model.mean,
      std: model.std
    };
    return sha256Hex(JSON.stringify(payload));
  }

  /* ------------------------------------------------------------------ api */

  return {
    VERSION: VERSION,
    TEMPERATURE: TEMPERATURE,
    KEYS: KEYS,
    LABELS: LABELS,
    CORPUS: CORPUS,
    features: features,
    fit: fit,
    trainModel: trainModel,
    decision: decision,
    analyze: analyze,
    annotate: annotate,
    normalizeText: normalizeText,
    cjkCount: cjkCount,
    sentenceRanges: sentenceRanges,
    sha256Hex: sha256Hex,
    modelFingerprint: modelFingerprint,
    fallbackDigest: fallbackDigest
  };
});
