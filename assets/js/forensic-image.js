/* ==========================================================================
   墨证 · 图像鉴伪
   三张脸的盲测 + 共享编码器 / 人物专属解码器的换脸流水线。
   所有脸都由 Canvas 现场合成，不对应任何真实人物。
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var IDS = [
    {
      name: '人物 1', skin: '#d8a488', skinDark: '#b87c65', skinLight: '#efc0a6',
      hair: '#2e2622', hairLight: '#5a4436', brow: '#3c2c24', eye: '#49301e',
      lip: '#a75b55', cloth: '#33424c', bg0: '#738fa0', bg1: '#cbd8dc',
      faceW: 1.0, hairStyle: 'short', eyeSize: 1.0, browSize: 1.0, noseW: 1.0, mouthW: 1.0
    },
    {
      name: '人物 2', skin: '#c98f73', skinDark: '#a56852', skinLight: '#e3b198',
      hair: '#3b2b22', hairLight: '#6a4a36', brow: '#30231d', eye: '#3c2b20',
      lip: '#9c4f49', cloth: '#2d3a33', bg0: '#708d7e', bg1: '#d2ded4',
      faceW: 0.96, hairStyle: 'long', eyeSize: 0.95, browSize: 0.95, noseW: 0.95, mouthW: 1.05
    },
    {
      name: '人物 3', skin: '#e0b29a', skinDark: '#bd836d', skinLight: '#f3cdb5',
      hair: '#231f22', hairLight: '#4b3d42', brow: '#282126', eye: '#2d2928',
      lip: '#b76860', cloth: '#3b3430', bg0: '#8d7f6b', bg1: '#e0d6c6',
      faceW: 1.04, hairStyle: 'short', eyeSize: 1.05, browSize: 1.05, noseW: 1.0, mouthW: 0.95
    }
  ];

  var TYPES = ['camera', 'gan', 'swap'];
  var LETTERS = ['A', 'B', 'C'];
  var W = 280, H = 350;

  var state = {
    challenge: {
      faces: [],
      picked: -1,
      revealed: false,
      spectraVisible: false,
      spectraReady: false,
      games: 0,
      wins: 0
    },
    pipe: { src: 0, target: 1, alpha: 1, seam: true },
    cleanFaces: []
  };

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  function rgba(hex, a) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    var n = parseInt(m[1], 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /* ------------------------------------------------------------- portraits */

  function headPath(ctx, cx, cy, rx, ry) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.bezierCurveTo(cx + rx * 0.62, cy - ry * 1.02, cx + rx * 0.98, cy - ry * 0.55, cx + rx * 0.99, cy - ry * 0.05);
    ctx.bezierCurveTo(cx + rx * 1.0, cy + ry * 0.35, cx + rx * 0.64, cy + ry * 0.82, cx, cy + ry * 1.04);
    ctx.bezierCurveTo(cx - rx * 0.64, cy + ry * 0.82, cx - rx * 1.0, cy + ry * 0.35, cx - rx * 0.99, cy - ry * 0.05);
    ctx.bezierCurveTo(cx - rx * 0.98, cy - ry * 0.55, cx - rx * 0.62, cy - ry * 1.02, cx, cy - ry);
    ctx.closePath();
  }

  function drawEar(ctx, x, y, side, base) {
    ctx.save();
    ctx.fillStyle = base.skinDark;
    ctx.beginPath();
    ctx.ellipse(x, y, 9, 16, side * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(base.skinLight, 0.35);
    ctx.beginPath();
    ctx.ellipse(x + side * 1, y + 1, 4.5, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(base.skinDark, 0.7);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y + 1, 5, 0.2, Math.PI * 1.4);
    ctx.stroke();
    ctx.restore();
  }

  function drawHairBack(ctx, base, cx, cy, rx, ry) {
    if (base.hairStyle !== 'long') return;
    ctx.fillStyle = base.hair;
    for (var s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + s * rx * 1.02, cy - ry * 0.45);
      ctx.bezierCurveTo(cx + s * rx * 1.55, cy + ry * 0.15, cx + s * rx * 1.45, cy + ry * 1.25, cx + s * rx * 0.98, cy + ry * 1.58);
      ctx.lineTo(cx + s * rx * 0.55, cy + ry * 1.46);
      ctx.bezierCurveTo(cx + s * rx * 0.95, cy + ry * 0.65, cx + s * rx * 0.92, cy - ry * 0.05, cx + s * rx * 0.8, cy - ry * 0.46);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawHairFront(ctx, base, cx, cy, rx, ry) {
    ctx.fillStyle = base.hair;

    // 发际线：从太阳穴越过头顶，再沿发际线回到另一侧
    ctx.beginPath();
    ctx.moveTo(cx - rx * 1.02, cy - ry * 0.30);
    ctx.bezierCurveTo(cx - rx * 1.18, cy - ry * 1.08, cx + rx * 1.18, cy - ry * 1.08, cx + rx * 1.02, cy - ry * 0.30);
    ctx.bezierCurveTo(cx + rx * 0.90, cy - ry * 0.53, cx + rx * 0.54, cy - ry * 0.60, cx + rx * 0.28, cy - ry * 0.52);
    ctx.bezierCurveTo(cx + rx * 0.10, cy - ry * 0.46, cx + rx * 0.02, cy - ry * 0.43, cx, cy - ry * 0.43);
    ctx.bezierCurveTo(cx - rx * 0.04, cy - ry * 0.45, cx - rx * 0.16, cy - ry * 0.50, cx - rx * 0.32, cy - ry * 0.54);
    ctx.bezierCurveTo(cx - rx * 0.58, cy - ry * 0.62, cx - rx * 0.88, cy - ry * 0.48, cx - rx * 1.02, cy - ry * 0.30);
    ctx.closePath();
    ctx.fill();

    // 两侧鬓角
    for (var s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + s * rx * 1.02, cy - ry * 0.34);
      ctx.bezierCurveTo(cx + s * rx * 1.16, cy - ry * 0.08, cx + s * rx * 1.08, cy + ry * 0.20, cx + s * rx * 0.95, cy + ry * 0.36);
      ctx.lineTo(cx + s * rx * 0.84, cy + ry * 0.31);
      ctx.bezierCurveTo(cx + s * rx * 0.92, cy + ry * 0.05, cx + s * rx * 0.94, cy - ry * 0.2, cx + s * rx * 0.86, cy - ry * 0.38);
      ctx.closePath();
      ctx.fill();
    }

  }

  function drawLongHairFront(ctx, base, cx, cy, rx, ry) {
    if (base.hairStyle !== 'long') return;
    ctx.fillStyle = base.hair;
    for (var s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + s * rx * 1.0, cy - ry * 0.18);
      ctx.bezierCurveTo(cx + s * rx * 1.34, cy + ry * 0.35, cx + s * rx * 1.25, cy + ry * 1.1, cx + s * rx * 0.86, cy + ry * 1.42);
      ctx.lineTo(cx + s * rx * 0.66, cy + ry * 1.3);
      ctx.bezierCurveTo(cx + s * rx * 0.98, cy + ry * 0.88, cx + s * rx * 1.0, cy + ry * 0.28, cx + s * rx * 0.88, cy - ry * 0.12);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawBlush(ctx, x, y, r, color) {
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(170,70,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawEye(ctx, x, y, side, base, feat, opts) {
    var ew = 9.8 * (feat.eyeSize || 1), eh = 4.8 * (feat.eyeSize || 1);

    ctx.save();
    ctx.fillStyle = 'rgba(90,45,32,.10)';
    ctx.beginPath();
    ctx.ellipse(x, y - 1, ew * 1.2, eh * 1.9, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f3ede2';
    ctx.beginPath();
    ctx.ellipse(x, y, ew, eh, 0, 0, Math.PI * 2);
    ctx.fill();

    // 虹膜 / 瞳孔
    var irisX = x + (opts.gaze || 0);
    ctx.fillStyle = feat.eye;
    ctx.beginPath();
    ctx.arc(irisX, y, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#140f0c';
    ctx.beginPath();
    ctx.arc(irisX, y, 2.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.82)';
    ctx.beginPath();
    ctx.arc(irisX - 1.4, y - 1.5, 0.95, 0, Math.PI * 2);
    ctx.fill();

    // 上眼睑遮住一点眼白，眼神不会太瞪
    ctx.fillStyle = rgba(base.skin, 0.92);
    ctx.beginPath();
    ctx.moveTo(x - ew, y - 0.5);
    ctx.quadraticCurveTo(x, y - eh - 1.6, x + ew, y - 0.5);
    ctx.lineTo(x + ew, y - eh - 4.2);
    ctx.lineTo(x - ew, y - eh - 4.2);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = base.brow;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(x, y, ew, eh, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(120,70,55,.34)';
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.ellipse(x, y, ew, eh, 0, 0.05, Math.PI - 0.05);
    ctx.stroke();
    ctx.restore();
  }

  function drawBrow(ctx, x, y, side, base, feat) {
    ctx.save();
    ctx.strokeStyle = base.brow;
    ctx.lineWidth = 3.5 * (feat.browSize || 1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - side * 11, y + 1.2);
    ctx.quadraticCurveTo(x, y - 4.5, x + side * 11, y - 0.5);
    ctx.stroke();
    ctx.restore();
  }

  function drawNose(ctx, cx, cy, rx, ry, base, feat, opts) {
    ctx.save();
    var nw = 5.5 * (feat.noseW || 1);
    ctx.strokeStyle = rgba(base.skinDark, 0.45);
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 2, cy - 12);
    ctx.quadraticCurveTo(cx - nw, cy + 18, cx - 1, cy + 29);
    ctx.stroke();

    ctx.strokeStyle = rgba(base.skinLight, 0.35);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx + 3, cy - 10);
    ctx.quadraticCurveTo(cx + nw * 0.8, cy + 16, cx + 2, cy + 27);
    ctx.stroke();

    ctx.fillStyle = rgba(base.skinDark, 0.55);
    ctx.beginPath();
    ctx.ellipse(cx - nw * 0.85, cy + 28, 2.2, 1.5, 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx + nw * 0.85, cy + 28, 2.2, 1.5, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawMouth(ctx, cx, y, rx, base, feat, opts) {
    ctx.save();
    var mw = 20 * (feat.mouthW || 1);
    var tilt = opts.asym ? 0.8 : 0;
    ctx.fillStyle = feat.lip;
    ctx.beginPath();
    ctx.moveTo(cx - mw, y + tilt);
    ctx.quadraticCurveTo(cx - mw * 0.4, y - 5.5, cx, y - 2.5);
    ctx.quadraticCurveTo(cx + mw * 0.4, y - 5.5, cx + mw, y - tilt);
    ctx.quadraticCurveTo(cx + mw * 0.35, y + 10, cx, y + 8.5);
    ctx.quadraticCurveTo(cx - mw * 0.35, y + 10, cx - mw, y + tilt);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(70,25,22,.38)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(cx - mw * 0.75, y + 1);
    ctx.quadraticCurveTo(cx, y + 3.2, cx + mw * 0.75, y + 1);
    ctx.stroke();
    ctx.restore();
  }

  function drawSeam(ctx, cx, cy, rx, ry, strength, dashed) {
    ctx.save();
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,240,224,' + (0.34 * strength) + ')';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.95, cy - ry * 0.14);
    ctx.bezierCurveTo(cx - rx * 0.88, cy + ry * 0.45, cx - rx * 0.4, cy + ry * 0.88, cx, cy + ry * 0.95);
    ctx.bezierCurveTo(cx + rx * 0.4, cy + ry * 0.88, cx + rx * 0.88, cy + ry * 0.45, cx + rx * 0.95, cy - ry * 0.14);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(30,20,15,' + (0.22 * strength) + ')';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - rx * 0.95 + 1.4, cy - ry * 0.14 + 1.6);
    ctx.bezierCurveTo(cx - rx * 0.88 + 1.4, cy + ry * 0.45 + 1.6, cx - rx * 0.4 + 1.4, cy + ry * 0.88 + 1.6, cx, cy + ry * 0.95 + 1.6);
    ctx.bezierCurveTo(cx + rx * 0.4 + 1.4, cy + ry * 0.88 + 1.6, cx + rx * 0.88 + 1.4, cy + ry * 0.45 + 1.6, cx + rx * 0.95 + 1.4, cy - ry * 0.14 + 1.6);
    ctx.stroke();
    ctx.restore();
  }

  function applyNoise(canvas, type, seed) {
    var ctx = canvas.getContext('2d');
    var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    var d = img.data;
    var rng = mulberry32(seed >>> 0);
    var w = canvas.width, h = canvas.height;

    var map = document.createElement('canvas');
    map.width = w;
    map.height = h;
    var mctx = map.getContext('2d');
    var mimg = mctx.createImageData(w, h);

    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var i = (y * w + x) * 4;
        var n = 0, cr = 0, cg = 0, cb = 0;
        if (type === 'camera') {
          n = (rng() * 2 - 1) * 6.2;
          cr = (rng() * 2 - 1) * 2.2;
          cg = (rng() * 2 - 1) * 2.2;
          cb = (rng() * 2 - 1) * 2.2;
        } else if (type === 'gan') {
          n = (((x + y) & 1) ? 1 : -1) * 3.6 + (rng() * 2 - 1) * 0.8;
        } else if (type === 'swap') {
          var amp = x < 146 ? 1.9 : 6.2;
          n = (rng() * 2 - 1) * amp;
        } else {
          n = (rng() * 2 - 1) * 1.0;
        }
        d[i] = clamp(d[i] + n + cr);
        d[i + 1] = clamp(d[i + 1] + n + cg);
        d[i + 2] = clamp(d[i + 2] + n + cb);

        var g = clamp(128 + n * 5);
        mimg.data[i] = g;
        mimg.data[i + 1] = g;
        mimg.data[i + 2] = g;
        mimg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    mctx.putImageData(mimg, 0, 0);
    return map;
  }

  function drawPortrait(canvas, baseId, featId, opts) {
    opts = opts || {};
    var base = IDS[baseId], feat = IDS[featId == null ? baseId : featId];
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');
    var cx = 140, cy = 162;
    var rx = 64 * base.faceW, ry = 84;
    var rng = mulberry32((opts.seed || 1) >>> 0);

    ctx.clearRect(0, 0, W, H);

    // 证件照背景
    var bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, base.bg0);
    bg.addColorStop(1, base.bg1);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    var glow = ctx.createRadialGradient(cx - 32, 82, 8, cx - 32, 82, 260);
    glow.addColorStop(0, 'rgba(255,255,255,.30)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    drawHairBack(ctx, base, cx, cy, rx, ry);

    // 肩膀
    ctx.fillStyle = base.cloth;
    ctx.beginPath();
    ctx.moveTo(4, H);
    ctx.bezierCurveTo(20, 310, 66, 286, 104, 278);
    ctx.lineTo(176, 278);
    ctx.bezierCurveTo(214, 286, 260, 310, 276, H);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.beginPath();
    ctx.moveTo(118, 286);
    ctx.lineTo(162, 286);
    ctx.lineTo(151, 322);
    ctx.lineTo(129, 322);
    ctx.closePath();
    ctx.fill();

    // 脖子
    ctx.fillStyle = base.skinDark;
    ctx.beginPath();
    ctx.moveTo(118, 232);
    ctx.lineTo(162, 232);
    ctx.bezierCurveTo(164, 262, 168, 282, 178, 292);
    ctx.bezierCurveTo(158, 304, 122, 304, 102, 292);
    ctx.bezierCurveTo(112, 282, 116, 262, 118, 232);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = rgba(base.skin, 0.28);
    ctx.beginPath();
    ctx.ellipse(140, 262, 16, 26, 0, 0, Math.PI * 2);
    ctx.fill();

    // 耳朵
    drawEar(ctx, cx - rx * 0.99, cy + 8, -1, base);
    drawEar(ctx, cx + rx * 0.99, cy + 8, 1, base);

    // 头
    ctx.fillStyle = base.skin;
    headPath(ctx, cx, cy, rx, ry);
    ctx.fill();

    // 脸部明暗
    ctx.save();
    headPath(ctx, cx, cy, rx, ry);
    ctx.clip();
    var shade = ctx.createLinearGradient(cx - rx, cy - ry, cx + rx, cy + ry);
    shade.addColorStop(0, 'rgba(255,255,255,.20)');
    shade.addColorStop(0.38, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(80,36,24,.24)');
    ctx.fillStyle = shade;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

    drawBlush(ctx, cx - rx * 0.55, cy + 20, rx * 0.58, 'rgba(170,70,60,.13)');
    drawBlush(ctx, cx + rx * 0.55, cy + 20, rx * 0.58, 'rgba(170,70,60,.13)');

    var fh = ctx.createRadialGradient(cx - 12, cy - ry * 0.55, 2, cx - 12, cy - ry * 0.55, rx * 0.72);
    fh.addColorStop(0, 'rgba(255,255,255,.20)');
    fh.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = fh;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 1.2);

    var js = ctx.createLinearGradient(0, cy + ry * 0.42, 0, cy + ry);
    js.addColorStop(0, 'rgba(60,25,20,0)');
    js.addColorStop(1, 'rgba(60,25,20,.18)');
    ctx.fillStyle = js;
    ctx.fillRect(cx - rx, cy + ry * 0.4, rx * 2, ry);

    if (opts.blemish) {
      ctx.fillStyle = 'rgba(110,55,40,.20)';
      ctx.beginPath();
      ctx.arc(cx + rx * 0.45, cy + 7, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 头发
    drawHairFront(ctx, base, cx, cy, rx, ry);
    drawLongHairFront(ctx, base, cx, cy, rx, ry);

    // 五官
    var eyeY = cy - ry * 0.12 + (opts.asym ? 0.8 : 0);
    var eyeDx = rx * 0.43;
    drawEye(ctx, cx - eyeDx, eyeY, -1, base, feat, opts);
    drawEye(ctx, cx + eyeDx, eyeY + (opts.asym ? -0.6 : 0), 1, base, feat, opts);
    drawBrow(ctx, cx - eyeDx, eyeY - 13, -1, base, feat);
    drawBrow(ctx, cx + eyeDx, eyeY - 13, 1, base, feat);
    drawNose(ctx, cx, cy, rx, ry, base, feat, opts);
    drawMouth(ctx, cx, cy + ry * 0.43 + (opts.asym ? 1 : 0), rx, base, feat, opts);

    if (opts.soften !== false) {
      var tmp = document.createElement('canvas');
      tmp.width = W;
      tmp.height = H;
      var tctx = tmp.getContext('2d');
      tctx.filter = 'blur(' + (opts.blur == null ? 0.95 : opts.blur) + 'px)';
      tctx.drawImage(canvas, 0, 0);
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(tmp, 0, 0);
    }

    canvas._noiseMap = applyNoise(canvas, opts.artifact || 'clean', (opts.seed || 1) ^ 0x9e3779b9);

    // 轻微暗角，让样本更像一张低清证件照
    var vg = ctx.createRadialGradient(cx, cy, rx * 0.9, cx, cy, 250);
    vg.addColorStop(0, 'rgba(8,12,16,0)');
    vg.addColorStop(1, 'rgba(8,12,16,.22)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    if (opts.seam) {
      drawSeam(ctx, cx, cy, rx, ry, opts.seamStrength == null ? 0.55 : opts.seamStrength, !!opts.dashedSeam);
    }

    return canvas;
  }

  function faceCanvas(baseId, featId, opts) {
    var c = document.createElement('canvas');
    return drawPortrait(c, baseId, featId, opts);
  }

  /* ------------------------------------------------------------- frequency */

  function fft1d(re, im) {
    var n = re.length;
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        var tr = re[i]; re[i] = re[j]; re[j] = tr;
        var ti = im[i]; im[i] = im[j]; im[j] = ti;
      }
    }
    for (var len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len;
      var wr = Math.cos(ang), wi = Math.sin(ang);
      for (var start = 0; start < n; start += len) {
        var curRe = 1, curIm = 0;
        for (var k = 0; k < len / 2; k++) {
          var i1 = start + k, i2 = i1 + len / 2;
          var uRe = re[i1], uIm = im[i1];
          var vRe = re[i2] * curRe - im[i2] * curIm;
          var vIm = re[i2] * curIm + im[i2] * curRe;
          re[i1] = uRe + vRe; im[i1] = uIm + vIm;
          re[i2] = uRe - vRe; im[i2] = uIm - vIm;
          var nextRe = curRe * wr - curIm * wi;
          curIm = curRe * wi + curIm * wr;
          curRe = nextRe;
        }
      }
    }
  }

  function spectrumFor(face) {
    var N = 128;
    var small = document.createElement('canvas');
    small.width = N; small.height = N;
    var sctx = small.getContext('2d');
    var isNoiseMap = !!face._noiseMap;
    var source = isNoiseMap ? face._noiseMap : face;
    sctx.drawImage(source, 0, 0, W, H, 0, 0, N, N);
    var src = sctx.getImageData(0, 0, N, N).data;
    var gray = new Float32Array(N * N);
    for (var i = 0; i < N * N; i++) {
      var o = i * 4;
      gray[i] = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
    }

    var re = new Float32Array(N * N), im = new Float32Array(N * N);
    var leftSq = 0, rightSq = 0, leftN = 0, rightN = 0;

    if (isNoiseMap) {
      // 噪声层：去掉均值就是残差
      var mean = 0;
      for (var mi = 0; mi < N * N; mi++) mean += gray[mi];
      mean /= N * N;
      for (var mp = 0; mp < N * N; mp++) re[mp] = gray[mp] - mean;
    } else {
      // 普通图片：3×3 均值滤波，残差里主要是高频
      var blur = new Float32Array(N * N);
      for (var y = 0; y < N; y++) {
        for (var x = 0; x < N; x++) {
          var sum = 0, cnt = 0;
          for (var dy = -1; dy <= 1; dy++) {
            for (var dx = -1; dx <= 1; dx++) {
              var yy = y + dy, xx = x + dx;
              if (yy >= 0 && yy < N && xx >= 0 && xx < N) { sum += gray[yy * N + xx]; cnt++; }
            }
          }
          blur[y * N + x] = sum / cnt;
        }
      }
      for (var p = 0; p < N * N; p++) re[p] = gray[p] - blur[p];
    }

    for (var ly = 0; ly < N; ly++) {
      for (var lx = 0; lx < N; lx++) {
        var lv = re[ly * N + lx];
        if (lx < N / 2) { leftSq += lv * lv; leftN++; }
        else { rightSq += lv * lv; rightN++; }
      }
    }

    var rowRe = new Float32Array(N), rowIm = new Float32Array(N);
    for (var ry = 0; ry < N; ry++) {
      for (var x2 = 0; x2 < N; x2++) { rowRe[x2] = re[ry * N + x2]; rowIm[x2] = 0; }
      fft1d(rowRe, rowIm);
      for (var x3 = 0; x3 < N; x3++) { re[ry * N + x3] = rowRe[x3]; im[ry * N + x3] = rowIm[x3]; }
    }
    var colRe = new Float32Array(N), colIm = new Float32Array(N);
    for (var rx = 0; rx < N; rx++) {
      for (var y2 = 0; y2 < N; y2++) { colRe[y2] = re[y2 * N + rx]; colIm[y2] = im[y2 * N + rx]; }
      fft1d(colRe, colIm);
      for (var y3 = 0; y3 < N; y3++) { re[y3 * N + rx] = colRe[y3]; im[y3 * N + rx] = colIm[y3]; }
    }

    var mag = new Float32Array(N * N);
    var max = 0;
    for (var y4 = 0; y4 < N; y4++) {
      for (var x4 = 0; x4 < N; x4++) {
        var idx = y4 * N + x4;
        var v = Math.sqrt(re[idx] * re[idx] + im[idx] * im[idx]);
        mag[idx] = v;
        if (v > max) max = v;
      }
    }

    // 指标：去掉中心低频
    var hf = 0, total = 0, peak = 0, peakSum = 0, peakCount = 0;
    var cx = N / 2, cy = N / 2;
    for (var y5 = 0; y5 < N; y5++) {
      for (var x5 = 0; x5 < N; x5++) {
        var ddx = x5 - cx, ddy = y5 - cy;
        var rad = Math.sqrt(ddx * ddx + ddy * ddy);
        if (rad < 3) continue;
        var m = mag[y5 * N + x5];
        total += m * m;
        if (rad > 22) {
          hf += m * m;
          peakSum += m; peakCount++;
          if (m > peak) peak = m;
        }
      }
    }
    var leftStd = Math.sqrt(leftSq / Math.max(1, leftN));
    var rightStd = Math.sqrt(rightSq / Math.max(1, rightN));
    var lr = Math.abs(Math.log((leftStd + 1e-6) / (rightStd + 1e-6)));

    // 频谱图
    var out = document.createElement('canvas');
    out.width = 112; out.height = 112;
    var octx = out.getContext('2d');
    var outData = octx.createImageData(112, 112);
    for (var oy = 0; oy < 112; oy++) {
      for (var ox = 0; ox < 112; ox++) {
        var sx = Math.floor(ox / 112 * N), sy = Math.floor(oy / 112 * N);
        var dx2 = sx - cx, dy2 = sy - cy;
        var rr = Math.sqrt(dx2 * dx2 + dy2 * dy2);
        var m2 = mag[sy * N + sx] / (max || 1);
        m2 = Math.pow(m2, 0.55);
        if (rr < 2) m2 = 0.2;
        var o = (oy * 112 + ox) * 4;
        outData.data[o] = Math.floor(10 + 245 * m2);
        outData.data[o + 1] = Math.floor(16 + 155 * Math.pow(m2, 1.2));
        outData.data[o + 2] = Math.floor(18 + 85 * Math.pow(m2, 1.5));
        outData.data[o + 3] = 255;
      }
    }
    octx.putImageData(outData, 0, 0);

    return {
      canvas: out,
      metrics: {
        hf: total ? hf / total : 0,
        peak: peakCount ? peak / (peakSum / peakCount + 1e-6) : 0,
        lr: lr
      }
    };
  }

  /* ------------------------------------------------------------- challenge */

  function typeLabel(f) {
    if (f.type === 'camera') return '相机原片（模拟）';
    if (f.type === 'gan') return '生成模型 · GAN 痕迹';
    return '换脸：' + IDS[f.base].name + '的头 + ' + IDS[f.feat].name + '的五官';
  }

  function typeClue(f) {
    if (f.type === 'camera') {
      return '高频噪声连续、没有规则周期峰；它是本页唯一按相机噪声特性模拟的样本。';
    }
    if (f.type === 'gan') {
      return '皮肤过于干净，噪声残差里出现规则周期峰；生成模型的上采样会留下格点。';
    }
    return '五官来自另一个人，脸缘有融合缝；左右两侧的噪声强度对不上。';
  }

  function buildChallenge() {
    var seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    var ids = shuffle([0, 1, 2]);
    var types = shuffle(TYPES.slice());

    state.challenge.faces = types.map(function (type, i) {
      var base = ids[i];
      var feat = type === 'swap' ? ids[(i + 1) % 3] : ids[i];
      var canvas = faceCanvas(base, feat, {
        seed: seed + i * 97,
        artifact: type,
        seam: type === 'swap',
        seamStrength: 0.48,
        asym: type === 'camera',
        blemish: type === 'camera',
        grain: type === 'camera'
      });
      return { type: type, base: base, feat: feat, canvas: canvas, slot: i };
    });
    state.challenge.picked = -1;
    state.challenge.revealed = false;
    state.challenge.spectraVisible = false;
    state.challenge.spectraReady = false;

    var grid = $('#inkFaceGrid');
    if (!grid) return;
    grid.innerHTML = '';

    state.challenge.faces.forEach(function (f, i) {
      var card = el('div', 'ink-face-card');
      card.setAttribute('data-index', String(i));

      var pick = el('button', 'ink-face-pick');
      pick.type = 'button';
      pick.setAttribute('aria-label', '选择人脸 ' + LETTERS[i]);
      pick.appendChild(f.canvas);

      var tag = el('span', 'ink-face-tag', LETTERS[i]);
      pick.appendChild(tag);
      var picked = el('span', 'ink-face-picked', '你选的');
      picked.hidden = true;
      pick.appendChild(picked);

      var meta = el('div', 'ink-face-meta');
      var type = el('p', 'ink-face-type', '');
      type.hidden = true;
      var clue = el('p', 'ink-face-clue', '');
      clue.hidden = true;
      meta.appendChild(type);
      meta.appendChild(clue);

      card.appendChild(pick);
      card.appendChild(meta);
      grid.appendChild(card);

      pick.addEventListener('click', function () { pickFace(i); });
      f.card = card;
      f.pick = pick;
      f.typeEl = type;
      f.clueEl = clue;
      f.pickedEl = picked;
      f.specEl = null;
      f.metricsEl = null;
    });

    var result = $('#inkFaceResult');
    if (result) result.textContent = '先选一张你认为来自相机的脸。';
    var specBtn = $('#inkFaceSpectrum');
    if (specBtn) {
      specBtn.disabled = true;
      specBtn.textContent = '先选一张';
    }
  }

  function pickFace(index) {
    if (state.challenge.revealed) return;
    var faces = state.challenge.faces;
    var picked = faces[index];
    var cameraIndex = -1;
    faces.forEach(function (f, i) { if (f.type === 'camera') cameraIndex = i; });

    state.challenge.picked = index;
    state.challenge.revealed = true;
    state.challenge.games++;
    var correct = picked.type === 'camera';
    if (correct) state.challenge.wins++;

    faces.forEach(function (f, i) {
      f.pick.disabled = true;
      f.pickedEl.hidden = i !== index;
      f.typeEl.hidden = false;
      f.typeEl.textContent = typeLabel(f);
      f.clueEl.hidden = false;
      f.clueEl.textContent = typeClue(f);
      if (i === index) f.card.classList.add('is-picked');
      if (i === cameraIndex) f.card.classList.add('is-correct');
      else if (i === index) f.card.classList.add('is-wrong');
    });

    var result = $('#inkFaceResult');
    if (result) {
      result.innerHTML = '第 ' + state.challenge.games + ' 次：你选了 <b>' + LETTERS[index] + '</b>，' +
        (correct ? '它就是相机原片（模拟）。' : '它其实是「' + typeLabel(picked) + '」；' + LETTERS[cameraIndex] + ' 才是相机原片（模拟）。') +
        ' 已猜 ' + state.challenge.games + ' 次，猜对 ' + state.challenge.wins + ' 次。';
    }

    var specBtn = $('#inkFaceSpectrum');
    if (specBtn) {
      specBtn.disabled = false;
      specBtn.textContent = '看噪声层频谱';
    }
  }

  function showSpectra() {
    var ch = state.challenge;
    if (!ch.revealed) return;
    var btn = $('#inkFaceSpectrum');

    if (!ch.spectraReady) {
      ch.faces.forEach(function (f) {
        var sp = spectrumFor(f.canvas);
        f.specEl = sp.canvas;
        f.specEl.className = 'ink-face-spec';
        f.specEl.hidden = true;
        f.specEl.setAttribute('aria-label', LETTERS[f.slot] + ' 的噪声频谱');

        var m = el('p', 'ink-face-metrics');
        m.hidden = true;
        m.textContent = '高频 ' + sp.metrics.hf.toFixed(2) +
          ' · 周期峰 ' + sp.metrics.peak.toFixed(1) +
          ' · 左右差 ' + sp.metrics.lr.toFixed(2);
        f.metricsEl = m;

        var meta = f.card.querySelector('.ink-face-meta');
        meta.appendChild(f.specEl);
        meta.appendChild(m);
      });
      ch.spectraReady = true;
    }

    ch.spectraVisible = !ch.spectraVisible;
    ch.faces.forEach(function (f) {
      if (f.specEl) f.specEl.hidden = !ch.spectraVisible;
      if (f.metricsEl) f.metricsEl.hidden = !ch.spectraVisible;
    });
    if (btn) btn.textContent = ch.spectraVisible ? '隐藏频谱' : '看噪声层频谱';
  }

  /* --------------------------------------------------------------- pipeline */

  function buildCleanFaces() {
    state.cleanFaces = [0, 1, 2].map(function (id) {
      return faceCanvas(id, id, { seed: 20261216 + id * 31, artifact: 'clean', asym: true, grain: true });
    });
  }

  function drawPipe() {
    var out = $('#inkPipeOut');
    var src = $('#inkPipeSource');
    if (!out || !src || !state.cleanFaces.length) return;

    var sctx = src.getContext('2d');
    sctx.clearRect(0, 0, W, H);
    sctx.drawImage(state.cleanFaces[0], 0, 0);

    var ctx = out.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(state.cleanFaces[0], 0, 0);
    if (state.pipe.alpha > 0) {
      ctx.save();
      ctx.globalAlpha = state.pipe.alpha;
      ctx.drawImage(state.cleanFaces[state.pipe.target], 0, 0);
      ctx.restore();
    }
    if (state.pipe.seam) {
      drawSeam(ctx, 140, 162, 64 * IDS[0].faceW, 84, 0.85, true);
    }

    var label = $('#inkPipeOutLabel');
    if (label) label.textContent = '目标人物 ' + LETTERS[state.pipe.target];

    var alphaOut = $('#inkPipeAlphaOut');
    if (alphaOut) alphaOut.textContent = state.pipe.alpha.toFixed(2);

    var note = $('#inkPipeNote');
    if (note) {
      var a = state.pipe.alpha;
      var t = state.pipe.target;
      var txt;
      if (a <= 0.001) txt = 'α = 0.00：输出还是源人物 ' + LETTERS[0] + '。';
      else if (a >= 0.999) txt = 'α = 1.00：输出交给 ' + LETTERS[t] + ' 的解码器；真实换脸也常在这一步留下噪声差异。';
      else txt = 'α = ' + a.toFixed(2) + '：中间融合区会出现重影，脸缘的接缝也会更明显。';
      note.textContent = txt;
    }

    $$('#inkPipeDecoders .ink-pipe-decoder').forEach(function (b) {
      b.classList.toggle('is-active', Number(b.getAttribute('data-pipe-id')) === state.pipe.target);
    });
  }

  function initPipe() {
    buildCleanFaces();
    var latent = $('#inkPipeLatent');
    if (latent) {
      latent.innerHTML = '';
      for (var i = 0; i < 12; i++) {
        var s = document.createElement('span');
        s.style.height = (8 + ((i * 37 + 19) % 34)) + 'px';
        latent.appendChild(s);
      }
    }

    var decoders = $('#inkPipeDecoders');
    if (decoders) {
      decoders.addEventListener('click', function (e) {
        var btn = e.target.closest('.ink-pipe-decoder');
        if (!btn) return;
        state.pipe.target = Number(btn.getAttribute('data-pipe-id'));
        drawPipe();
      });
    }

    var range = $('#inkPipeAlpha');
    if (range) {
      range.addEventListener('input', function () {
        state.pipe.alpha = Number(range.value) / 100;
        drawPipe();
      });
    }

    var seam = $('#inkPipeSeam');
    if (seam) {
      seam.addEventListener('change', function () {
        state.pipe.seam = seam.checked;
        drawPipe();
      });
    }

    var reset = $('#inkPipeReset');
    if (reset) {
      reset.addEventListener('click', function () {
        state.pipe.src = 0;
        state.pipe.target = 1;
        state.pipe.alpha = 1;
        state.pipe.seam = true;
        if (range) range.value = '100';
        if (seam) seam.checked = true;
        drawPipe();
      });
    }

    drawPipe();
  }

  /* ------------------------------------------------------- block experiment */

  var BLOCK_G = [1, 2, 3, 4, 5, 8];
  var BLOCK_PERSON = 12;
  var BLOCK_IMG = 10;
  var BLOCK_REG = 6;
  var BLOCK_SIZE = 40;
  var BLOCK_DEFAULT = 0.99;

  var blockState = {
    data: null,
    results: {},
    g: 3,
    threshold: BLOCK_DEFAULT
  };

  function randn(rng) {
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function makeBlockFace(person, rng, expression) {
    var img = new Float32Array(BLOCK_SIZE * BLOCK_SIZE);
    var cx = BLOCK_SIZE / 2, cy = BLOCK_SIZE / 2;
    var faceW = person.faceW;
    var mouthW = 4 + (rng() - 0.5) * 2 * (expression || 1);
    for (var y = 0; y < BLOCK_SIZE; y++) {
      for (var x = 0; x < BLOCK_SIZE; x++) {
        var i = y * BLOCK_SIZE + x;
        var v = 0;
        var ex = (x - cx) / faceW, ey = (y - cy) / (faceW + 4);
        if (ex * ex + ey * ey <= 1) v = person.base[0];
        var dxL = x - (cx - person.eyeDx), dxR = x - (cx + person.eyeDx);
        if (((dxL / 3) * (dxL / 3)) + ((y - person.eyeY) / 2) * ((y - person.eyeY) / 2) <= 1 ||
            ((dxR / 3) * (dxR / 3)) + ((y - person.eyeY) / 2) * ((y - person.eyeY) / 2) <= 1) {
          v = person.base[1] * 0.25;
        }
        if (Math.abs(y - person.mouthY) <= 1 && Math.abs(x - cx) <= mouthW) {
          v = person.base[2] * 0.4;
        }
        img[i] = v + randn(rng) * 0.008;
      }
    }
    return img;
  }

  function blockFeature(img, g) {
    var bh = Math.floor(BLOCK_SIZE / g);
    var bw = Math.floor(BLOCK_SIZE / g);
    var out = new Float32Array(g * g);
    var k = 0;
    for (var i = 0; i < g; i++) {
      for (var j = 0; j < g; j++) {
        var sum = 0, n = 0;
        for (var y = i * bh; y < (i + 1) * bh; y++) {
          for (var x = j * bw; x < (j + 1) * bw; x++) {
            sum += img[y * BLOCK_SIZE + x];
            n++;
          }
        }
        out[k++] = sum / n;
      }
    }
    return out;
  }

  function blockSimilarity(a, b) {
    var sq = 0;
    for (var i = 0; i < a.length; i++) {
      var d = a[i] - b[i];
      sq += d * d;
    }
    var dist = Math.sqrt(sq) / Math.sqrt(a.length);
    return 1 / (1 + dist);
  }

  function buildBlockData() {
    var rng = mulberry32(450);
    var persons = [];
    for (var p = 0; p < BLOCK_PERSON; p++) {
      persons.push({
        base: [0.3 + rng() * 0.6, 0.3 + rng() * 0.6, 0.3 + rng() * 0.6],
        eyeDx: 3 + Math.floor(rng() * 9),
        eyeY: 10 + Math.floor(rng() * 12),
        mouthY: 24 + Math.floor(rng() * 11),
        faceW: 9 + Math.floor(rng() * 9)
      });
    }

    var reg = [], test = [];
    for (var pid = 0; pid < BLOCK_PERSON; pid++) {
      for (var n = 0; n < BLOCK_IMG; n++) {
        var item = { p: pid, img: makeBlockFace(persons[pid], rng, 1) };
        if (n < BLOCK_REG) reg.push(item);
        else test.push(item);
      }
    }

    return { reg: reg, test: test };
  }

  function evaluateBlockStrategy(g, data) {
    var templates = [];
    for (var p = 0; p < BLOCK_PERSON; p++) {
      var sum = new Float32Array(g * g);
      var count = 0;
      data.reg.forEach(function (item) {
        if (item.p !== p) return;
        var f = blockFeature(item.img, g);
        for (var i = 0; i < f.length; i++) sum[i] += f[i];
        count++;
      });
      for (var i = 0; i < sum.length; i++) sum[i] /= Math.max(1, count);
      templates.push(sum);
    }

    var pos = [], neg = [];
    data.test.forEach(function (item) {
      var feat = blockFeature(item.img, g);
      pos.push(blockSimilarity(feat, templates[item.p]));
      var other = 0;
      for (var k = 0; k < templates.length; k++) {
        if (k === item.p) continue;
        var s = blockSimilarity(feat, templates[k]);
        if (s > other) other = s;
      }
      neg.push(other);
    });

    // 多次重复，避免 performance.now 的粗粒度把小耗时量成 0
    var reps = 60;
    var t0 = performance.now();
    var sink = 0;
    for (var r = 0; r < reps; r++) {
      data.test.forEach(function (item) {
        var feat = blockFeature(item.img, g);
        for (var k = 0; k < templates.length; k++) sink += blockSimilarity(feat, templates[k]);
      });
    }
    var ms = (performance.now() - t0) / (reps * data.test.length);
    if (sink === -1) console.log(sink);

    var base = {
      pos: pos,
      neg: neg,
      time: ms
    };
    base.far = farAt(base, BLOCK_DEFAULT);
    base.frr = frrAt(base, BLOCK_DEFAULT);
    base.acc = accAt(base, BLOCK_DEFAULT);
    return base;
  }

  function farAt(r, th) {
    var n = 0;
    for (var i = 0; i < r.neg.length; i++) if (r.neg[i] >= th) n++;
    return n / r.neg.length;
  }
  function frrAt(r, th) {
    var n = 0;
    for (var i = 0; i < r.pos.length; i++) if (r.pos[i] < th) n++;
    return n / r.pos.length;
  }
  function accAt(r, th) {
    var ok = 0;
    for (var i = 0; i < r.pos.length; i++) {
      if (r.pos[i] >= th && r.pos[i] > r.neg[i]) ok++;
    }
    return ok / r.pos.length;
  }

  function pctText(x) { return (x * 100).toFixed(1) + '%'; }

  function drawBlockScatter(r, th) {
    var canvas = $('#inkBlockScatter');
    if (!canvas || !r) return;
    var W = 620, H = 260;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var cs = getComputedStyle(document.documentElement);
    var col = function (n, f) { return cs.getPropertyValue(n).trim() || f; };
    var accent = col('--accent', '#b23a24');
    var teal = col('--teal', '#245a51');
    var ink = col('--ink', '#1d1c19');
    var muted = col('--muted', '#756d5c');
    var faint = col('--faint', '#8b8271');
    var rule = col('--rule', '#e3dbca');
    var surface2 = col('--surface-2', '#f7f2e7');

    ctx.fillStyle = surface2;
    ctx.fillRect(0, 0, W, H);

    var pad = { l: 48, r: 18, t: 18, b: 34 };
    var iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
    var lo = 0.90, hi = 1.0;
    var all = r.pos.concat(r.neg);
    var minV = Math.min.apply(null, all);
    if (minV < lo) lo = Math.max(0.80, Math.floor((minV - 0.005) * 100) / 100);
    var X = function (v) { return pad.l + (v - lo) / (hi - lo) * iw; };
    var Y = function (v, i) { return pad.t + ih * 0.5 + (v - 0.5) * (ih * 0.62); };

    // 网格
    ctx.strokeStyle = rule;
    ctx.lineWidth = 1;
    ctx.fillStyle = faint;
    ctx.font = '9px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var g = 0; g <= 4; g++) {
      var x = pad.l + iw * g / 4;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + ih);
      ctx.stroke();
      ctx.fillText((lo + (hi - lo) * g / 4).toFixed(2), x, pad.t + ih + 7);
    }

    // 正负样本
    var drawDots = function (arr, color, seed) {
      ctx.fillStyle = color;
      arr.forEach(function (v, i) {
        var jitter = Math.sin(i * 12.9898 + seed) * 0.5;
        var y = pad.t + ih * (0.26 + (i % 7) / 12) + jitter * 8;
        if (v < lo) return;
        ctx.beginPath();
        ctx.arc(X(v), y, 2.3, 0, Math.PI * 2);
        ctx.fill();
      });
    };
    drawDots(r.pos, teal, 1.3);
    drawDots(r.neg, accent, 3.7);

    // 阈值线
    if (th >= lo) {
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(X(th), pad.t - 4);
      ctx.lineTo(X(th), pad.t + ih + 4);
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.textAlign = 'center';
      ctx.fillText('阈值 ' + th.toFixed(3), X(th), pad.t - 14);
    }

    ctx.fillStyle = muted;
    ctx.font = '9px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('相似度', W - pad.r - 40, H - 12);
    ctx.save();
    ctx.translate(12, pad.t + ih / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText('测试样本', 0, 0);
    ctx.restore();
  }

  function updateBlockView() {
    var g = blockState.g;
    var r = blockState.results[g];
    if (!r || !state.blocks.ready) return;
    var th = blockState.threshold;
    var far = farAt(r, th), frr = frrAt(r, th), acc = accAt(r, th);

    $('#inkBlockFar').textContent = pctText(far);
    $('#inkBlockFrr').textContent = pctText(frr);
    $('#inkBlockTime').textContent = r.time.toFixed(3) + ' ms';
    $('#inkBlockAcc').textContent = pctText(acc);
    $('#inkBlockThresholdOut').textContent = th.toFixed(3);
    drawBlockScatter(r, th);
    drawBlockTable();
  }

  function drawBlockTable() {
    var body = $('#inkBlockTableBody');
    if (!body || !blockState.results) return;
    var html = '';
    BLOCK_G.forEach(function (g) {
      var r = blockState.results[g];
      if (!r) return;
      html += '<tr class="' + (g === blockState.g ? 'is-current' : '') + '">' +
        '<td>' + g + '×' + g + '</td>' +
        '<td>' + pctText(r.acc) + '</td>' +
        '<td>' + pctText(r.far) + '</td>' +
        '<td>' + pctText(r.frr) + '</td>' +
        '<td>' + r.time.toFixed(3) + ' ms</td>' +
        '</tr>';
    });
    body.innerHTML = html;
  }

  function initBlocks() {
    if (!document.getElementById('inkBlockG')) return;
    var data = buildBlockData();
    blockState.data = data;
    BLOCK_G.forEach(function (g) {
      blockState.results[g] = evaluateBlockStrategy(g, data);
    });
    state.blocks = { ready: true };

    var select = $('#inkBlockG');
    var range = $('#inkBlockThreshold');
    select.value = String(blockState.g);
    range.value = String(thresholdToRange(blockState.threshold));
    range.addEventListener('input', function () {
      blockState.threshold = Number(range.value);
      updateBlockView();
    });
    select.addEventListener('change', function () {
      blockState.g = Number(select.value);
      updateBlockView();
    });
    var reset = $('#inkBlockReset');
    if (reset) {
      reset.addEventListener('click', function () {
        blockState.g = 3;
        blockState.threshold = BLOCK_DEFAULT;
        select.value = '3';
        range.value = String(thresholdToRange(BLOCK_DEFAULT));
        updateBlockView();
      });
    }
    updateBlockView();
  }

  function thresholdToRange(v) {
    // range 的 min 是 0.80，但 HTML 里直接写 0.80-1.00，value 就是原值
    return v;
  }

  /* ------------------------------------------------------------------ boot */

  function init() {
    if (!document.getElementById('inkFaceGrid')) return;
    buildChallenge();
    initPipe();
    initBlocks();

    var specBtn = $('#inkFaceSpectrum');
    if (specBtn) specBtn.addEventListener('click', showSpectra);
    var reset = $('#inkFaceReset');
    if (reset) reset.addEventListener('click', buildChallenge);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
