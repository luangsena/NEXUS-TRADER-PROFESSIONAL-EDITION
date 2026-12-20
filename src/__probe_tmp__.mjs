// src/__probe_tmp__.ts
import fs from "node:fs";
import path from "node:path";

// src/lib/engine/utils.ts
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// src/lib/engine/vision.ts
function classifyCandlePixel(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 55) return 0;
  const d = max - min;
  if (d === 0) return 0;
  const s = d / max;
  if (s < 0.24) return 0;
  let h;
  if (max === r) h = (g - b) / d % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  if (h >= 92 && h <= 170 && s >= 0.26 && g > r + 10 && g > b + 6) return 1;
  if ((h >= 344 || h <= 15) && s >= 0.28 && r > g + 14 && r > b + 14) return 2;
  return 0;
}
function rgbHueSatVal(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = (g - b) / d % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max };
}
function isWarmRedBodyPixel(r, g, b) {
  const { h, s, v } = rgbHueSatVal(r, g, b);
  if (v < 90 || s < 0.34) return false;
  return (h >= 340 || h <= 22) && r > g + 28 && r > b + 45;
}
function isTintedRedWickPixel(r, g, b) {
  const { h, s, v } = rgbHueSatVal(r, g, b);
  if (v < 110 || s < 0.3) return false;
  return (h >= 338 || h <= 35) && r > g + 18 && r > b + 40;
}
function isBrightGreenPixel(r, g, b) {
  return g > 120 && g > r + 10 && g > b + 6;
}
function groupDominantColor(g) {
  if (g.green.pixels >= g.red.pixels * 1.08 && g.green.pixels > 0) return "green";
  if (g.red.pixels >= g.green.pixels * 1.08 && g.red.pixels > 0) return "red";
  return "doji";
}
function groupColorBox(g, color) {
  if (color === "green") return g.green;
  if (color === "red") return g.red;
  return { pixels: g.totalPixels, x0: g.boxX0, x1: g.boxX1, y0: g.boxY0, y1: g.boxY1 };
}
function mergeGroupInto(host, src) {
  host.boxX0 = Math.min(host.boxX0, src.boxX0);
  host.boxX1 = Math.max(host.boxX1, src.boxX1);
  host.boxY0 = Math.min(host.boxY0, src.boxY0);
  host.boxY1 = Math.max(host.boxY1, src.boxY1);
  host.totalPixels += src.totalPixels;
  for (const key of ["green", "red"]) {
    const from = src[key];
    if (from.pixels > 0) {
      const dst = host[key];
      dst.pixels += from.pixels;
      dst.x0 = Math.min(dst.x0, from.x0);
      dst.x1 = Math.max(dst.x1, from.x1);
      dst.y0 = Math.min(dst.y0, from.y0);
      dst.y1 = Math.max(dst.y1, from.y1);
    }
  }
}
function detectIqOptionLayout(classified, width, height) {
  const startX = Math.floor(width * 0.7);
  const minRun = Math.floor(height * 0.06);
  const cols = [];
  for (let x = startX; x < width; x++) {
    let run = 0;
    let best2 = 0;
    for (let y = 0; y < height; y++) {
      if (classified[y * width + x]) {
        run++;
        if (run > best2) best2 = run;
      } else {
        run = 0;
      }
    }
    if (best2 >= minRun) cols.push(x);
  }
  if (cols.length === 0) return null;
  const clusters = [];
  let cur = { x0: cols[0], x1: cols[0], count: 1, last: cols[0] };
  for (let i = 1; i < cols.length; i++) {
    if (cols[i] - cur.last <= 14) {
      cur.x1 = cols[i];
      cur.count++;
      cur.last = cols[i];
    } else {
      clusters.push(cur);
      cur = { x0: cols[i], x1: cols[i], count: 1, last: cols[i] };
    }
  }
  clusters.push(cur);
  let best = null;
  for (const c of clusters) {
    if (!best || c.count > best.count) best = c;
  }
  if (!best) return null;
  const minCount = Math.max(16, Math.round(width * 0.01));
  const minSpan = Math.round(width * 0.032);
  if (best.count < minCount || best.x1 - best.x0 < minSpan) return null;
  const rightCut = Math.max(Math.round(width * 0.5), best.x0 - 4);
  const leftCut = Math.max(0, Math.round(width * 0.088));
  const topCut = Math.max(0, Math.round(height * 0.16));
  const bottomCut = Math.min(height, Math.round(height * 0.845));
  if (rightCut - leftCut < 80 || bottomCut - topCut < 80) return null;
  return { x: leftCut, y: topCut, width: rightCut - leftCut, height: bottomCut - topCut };
}
function fallbackChartArea(width, height) {
  const left = Math.round(width * 0.03);
  const top = Math.round(height * 0.05);
  const right = Math.round(width * 0.97);
  const bottom = Math.round(height * 0.9);
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}
function isLooseChartGreen(r, g, b) {
  if (g < 55) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 25 || sat < 0.16) return false;
  return g > r * 1.12 && g >= b * 0.95 && g - r >= 8;
}
function isLooseChartRed(r, g, b) {
  if (r < 55) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 25 || sat < 0.16) return false;
  return r > g * 1.15 && r > b * 1.08 && r - g >= 8;
}
function detectMainBandArea(fullData, width, height) {
  const step = 2;
  const rowCount = Math.ceil(height / step);
  const rowCounts = new Array(rowCount).fill(0);
  const rowMinX = new Array(rowCount).fill(width);
  const rowMaxX = new Array(rowCount).fill(0);
  let found = 0;
  for (let y2 = 0; y2 < height; y2 += step) {
    const ri = Math.floor(y2 / step);
    for (let x2 = 0; x2 < width; x2 += step) {
      const i = (y2 * width + x2) * 4;
      const r = fullData[i];
      const g = fullData[i + 1];
      const b = fullData[i + 2];
      if (isLooseChartGreen(r, g, b) || isLooseChartRed(r, g, b)) {
        found++;
        rowCounts[ri]++;
        if (x2 < rowMinX[ri]) rowMinX[ri] = x2;
        if (x2 > rowMaxX[ri]) rowMaxX[ri] = x2;
      }
    }
  }
  if (found <= 80) return null;
  const bands = [];
  let cur = null;
  for (let ri = 0; ri < rowCount; ri++) {
    if (rowCounts[ri] > 0) {
      const y2 = Math.min(height - 1, ri * step);
      if (!cur) {
        cur = { y0: y2, y1: y2, total: rowCounts[ri], minX: rowMinX[ri], maxX: rowMaxX[ri] };
      } else {
        cur.y1 = y2;
        cur.total += rowCounts[ri];
        cur.minX = Math.min(cur.minX, rowMinX[ri]);
        cur.maxX = Math.max(cur.maxX, rowMaxX[ri]);
      }
    } else if (cur) {
      bands.push(cur);
      cur = null;
    }
  }
  if (cur) bands.push(cur);
  if (bands.length === 0) return null;
  const merged = [];
  for (const b of bands) {
    const last = merged[merged.length - 1];
    if (last && b.y0 - last.y1 <= Math.max(12, height * 0.025)) {
      last.y1 = b.y1;
      last.total += b.total;
      last.minX = Math.min(last.minX, b.minX);
      last.maxX = Math.max(last.maxX, b.maxX);
    } else {
      merged.push({ ...b });
    }
  }
  let chosen = merged[0];
  for (const b of merged) {
    const areaB = (b.y1 - b.y0) * Math.max(1, b.maxX - b.minX);
    const areaC = (chosen.y1 - chosen.y0) * Math.max(1, chosen.maxX - chosen.minX);
    const scoreB = b.total + areaB * 0.02 + (b.y0 < height * 0.55 ? b.total * 0.25 : 0);
    const scoreC = chosen.total + areaC * 0.02 + (chosen.y0 < height * 0.55 ? chosen.total * 0.25 : 0);
    if (scoreB > scoreC) chosen = b;
  }
  if (!chosen || chosen.maxX - chosen.minX < 40 || chosen.y1 - chosen.y0 < 30) return null;
  const padX = Math.round(width * 0.03);
  const padY = Math.round(height * 0.04);
  const x = clamp(chosen.minX - padX, 0, width - 1);
  const y = clamp(chosen.y0 - padY, 0, height - 1);
  const right = clamp(chosen.maxX + padX, 0, width - 1);
  const bottom = clamp(chosen.y1 + padY, y + 40, height - 1);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}
function detectChartArea(fullData, classified, width, height) {
  const iq = detectIqOptionLayout(classified, width, height);
  if (iq) return { area: iq, source: "iq-option-layout" };
  const main = detectMainBandArea(fullData, width, height);
  if (main) return { area: main, source: "main-band" };
  return { area: fallbackChartArea(width, height), source: "fallback" };
}
function detectTimeframeHint(_width, _height) {
  return {
    timeframe: "UNKNOWN",
    reason: "O timeframe n\xE3o p\xF4de ser lido automaticamente da imagem (OCR de UI n\xE3o integrado). O motor analisa a estrutura vis\xEDvel dos candles sem assumir M1/M5."
  };
}
function detectMarketTypeFromPixels(_data, _width, _height, _area) {
  return "unknown";
}
function collectComponents(mask, w, h) {
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const comps = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const start = y * w + x;
      const color = mask[start];
      if (!color || visited[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      visited[start] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixels = 0;
      while (sp > 0) {
        const p = stack[--sp];
        const py = Math.floor(p / w);
        const px = p - py * w;
        pixels++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = px + dx;
            if (nx < 0 || nx >= w) continue;
            const np = ny * w + nx;
            if (!visited[np] && mask[np] === color) {
              visited[np] = 1;
              stack[sp++] = np;
            }
          }
        }
      }
      comps.push({ color, x0: minX, x1: maxX, y0: minY, y1: maxY, pixels });
    }
  }
  return comps;
}
function emptyColorBox() {
  return { pixels: 0, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
}
function addToColorBox(box, comp) {
  box.pixels += comp.pixels;
  if (comp.x0 < box.x0) box.x0 = comp.x0;
  if (comp.x1 > box.x1) box.x1 = comp.x1;
  if (comp.y0 < box.y0) box.y0 = comp.y0;
  if (comp.y1 > box.y1) box.y1 = comp.y1;
}
function extractChartFromImageData(width, height, fullData) {
  const classified = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < width * height; p++, i += 4) {
    if (fullData[i + 3] < 10) continue;
    classified[p] = classifyCandlePixel(fullData[i], fullData[i + 1], fullData[i + 2]);
  }
  const areaInfo = detectChartArea(fullData, classified, width, height);
  const area = areaInfo.area;
  const areaW = area.width;
  const areaH = area.height;
  const mask = new Uint8Array(areaW * areaH);
  for (let y = 0; y < areaH; y++) {
    const srcRow = (area.y + y) * width + area.x;
    const dstRow = y * areaW;
    for (let x = 0; x < areaW; x++) {
      mask[dstRow + x] = classified[srcRow + x];
    }
  }
  let excludedSentimentBar = false;
  const sentimentLimitX = Math.floor(areaW * 0.16);
  const sentimentCols = [];
  for (let x = 0; x < sentimentLimitX; x++) {
    let colored = 0;
    for (let y = 0; y < areaH; y++) {
      if (mask[y * areaW + x]) colored++;
    }
    if (colored >= areaH * 0.55) sentimentCols.push(x);
  }
  if (sentimentCols.length > 0) {
    excludedSentimentBar = true;
    let cMin = Math.min(...sentimentCols) - 2;
    let cMax = Math.max(...sentimentCols) + 2;
    for (let x = Math.max(0, cMin - 3); x <= Math.min(areaW - 1, cMax + 3); x++) {
      let colored = 0;
      for (let y = 0; y < areaH; y++) if (mask[y * areaW + x]) colored++;
      if (colored > areaH * 0.1) {
        cMin = Math.min(cMin, x);
        cMax = Math.max(cMax, x);
      }
    }
    cMin = Math.max(0, cMin);
    cMax = Math.min(areaW - 1, cMax);
    for (let y = 0; y < areaH; y++) {
      const row = y * areaW;
      for (let x = cMin; x <= cMax; x++) mask[row + x] = 0;
    }
  }
  let dottedLineX = null;
  {
    const scanStart = Math.floor(areaW * 0.38);
    let bestX = null;
    let bestCount = 0;
    for (let x = scanStart; x < areaW; x++) {
      let count = 0;
      let firstY = -1;
      let lastY = -1;
      for (let y = 0; y < areaH; y++) {
        const i = ((area.y + y) * width + (area.x + x)) * 4;
        const r = fullData[i];
        const g = fullData[i + 1];
        const b = fullData[i + 2];
        const a = fullData[i + 3];
        if (a < 10) continue;
        if (r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 35) {
          count++;
          if (firstY === -1) firstY = y;
          lastY = y;
        }
      }
      if (count === 0 || firstY === -1) continue;
      const span = lastY - firstY + 1;
      const density = count / Math.max(1, span);
      const minCount = Math.max(12, Math.round(areaH * 0.08));
      const minSpan = Math.round(areaH * 0.35);
      if (count >= minCount && span >= minSpan && density >= 0.08 && density <= 0.85) {
        if (bestX === null || x > bestX || x === bestX && count > bestCount) {
          bestX = x;
          bestCount = count;
        }
      }
    }
    if (bestX !== null) {
      dottedLineX = bestX;
      for (let dx = 1; dx <= 2; dx++) {
        const nx = bestX - dx;
        if (nx < scanStart) break;
        let cnt = 0;
        for (let y = 0; y < areaH; y++) {
          const i = ((area.y + y) * width + (area.x + nx)) * 4;
          const r = fullData[i];
          const g = fullData[i + 1];
          const b = fullData[i + 2];
          if (r >= 205 && g >= 205 && b >= 205 && Math.max(r, g, b) - Math.min(r, g, b) <= 35) cnt++;
        }
        if (cnt >= Math.max(8, Math.round(areaH * 0.05))) dottedLineX = nx;
        else break;
      }
    }
  }
  const vrun = new Int32Array(areaW * areaH);
  for (let x = 0; x < areaW; x++) {
    let y = 0;
    while (y < areaH) {
      const c = mask[y * areaW + x];
      if (!c) {
        y++;
        continue;
      }
      let y2 = y;
      while (y2 + 1 < areaH && mask[(y2 + 1) * areaW + x] === c) y2++;
      const len = y2 - y + 1;
      for (let k = y; k <= y2; k++) vrun[k * areaW + x] = len;
      y = y2 + 1;
    }
  }
  const maxHorizontalRun = Math.max(40, Math.round(areaW * 0.06));
  const minVerticalKeep = 8;
  for (let y = 0; y < areaH; y++) {
    let x = 0;
    while (x < areaW) {
      const c = mask[y * areaW + x];
      if (!c) {
        x++;
        continue;
      }
      let x2 = x;
      while (x2 + 1 < areaW && mask[y * areaW + x2 + 1] === c) x2++;
      const len = x2 - x + 1;
      if (len > maxHorizontalRun) {
        for (let k = x; k <= x2; k++) {
          if (vrun[y * areaW + k] < minVerticalKeep) mask[y * areaW + k] = 0;
        }
      }
      x = x2 + 1;
    }
  }
  const rawComps = collectComponents(mask, areaW, areaH);
  let overlayLinesFiltered = 0;
  const comps = rawComps.filter((c) => {
    const w = c.x1 - c.x0 + 1;
    const hh = c.y1 - c.y0 + 1;
    if (w > areaW * 0.35) return false;
    if (c.pixels > areaW * areaH * 0.08) return false;
    const fill = c.pixels / Math.max(1, w * hh);
    const pixelsPerWidth = c.pixels / Math.max(1, w);
    if (w > 14 && fill < 0.12 && pixelsPerWidth <= 3.5) {
      overlayLinesFiltered++;
      return false;
    }
    if (w > 18 && hh <= 6 && c.pixels <= w * 3) {
      overlayLinesFiltered++;
      return false;
    }
    return true;
  });
  comps.sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
  const parent = comps.map((_, i) => i);
  const findRoot = (i) => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    let c = i;
    while (parent[c] !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const vProx = Math.max(6, Math.round(areaH * 0.012));
  for (let i = 0; i < comps.length; i++) {
    const a = comps[i];
    for (let j = i + 1; j < comps.length; j++) {
      const b = comps[j];
      if (b.x0 > a.x1) break;
      if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 + vProx && b.y0 <= a.y1 + vProx) {
        union(i, j);
      }
    }
  }
  const groupMap = /* @__PURE__ */ new Map();
  for (let i = 0; i < comps.length; i++) {
    const comp = comps[i];
    const root = findRoot(i);
    let grp = groupMap.get(root);
    if (!grp) {
      grp = {
        boxX0: comp.x0,
        boxX1: comp.x1,
        boxY0: comp.y0,
        boxY1: comp.y1,
        totalPixels: 0,
        green: emptyColorBox(),
        red: emptyColorBox()
      };
      groupMap.set(root, grp);
    }
    grp.boxX0 = Math.min(grp.boxX0, comp.x0);
    grp.boxX1 = Math.max(grp.boxX1, comp.x1);
    grp.boxY0 = Math.min(grp.boxY0, comp.y0);
    grp.boxY1 = Math.max(grp.boxY1, comp.y1);
    grp.totalPixels += comp.pixels;
    addToColorBox(comp.color === 1 ? grp.green : grp.red, comp);
  }
  const groups = [...groupMap.values()];
  const vMerge = Math.max(10, Math.round(areaH * 0.022));
  let mergedPass = true;
  while (mergedPass) {
    mergedPass = false;
    outer: for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i];
        const b = groups[j];
        const aCx = (a.boxX0 + a.boxX1) / 2;
        const bCx = (b.boxX0 + b.boxX1) / 2;
        const xOverlap = Math.min(a.boxX1, b.boxX1) >= Math.max(a.boxX0, b.boxX0);
        const xInside = bCx >= a.boxX0 && bCx <= a.boxX1 || aCx >= b.boxX0 && aCx <= b.boxX1;
        if (!xOverlap && !xInside) continue;
        const vGap = Math.max(0, Math.max(a.boxY0, b.boxY0) - Math.min(a.boxY1, b.boxY1) - 1);
        if (vGap > vMerge) continue;
        a.boxX0 = Math.min(a.boxX0, b.boxX0);
        a.boxX1 = Math.max(a.boxX1, b.boxX1);
        a.boxY0 = Math.min(a.boxY0, b.boxY0);
        a.boxY1 = Math.max(a.boxY1, b.boxY1);
        a.totalPixels += b.totalPixels;
        for (const key of ["green", "red"]) {
          const src = b[key];
          if (src.pixels > 0) {
            const dst = a[key];
            dst.pixels += src.pixels;
            dst.x0 = Math.min(dst.x0, src.x0);
            dst.x1 = Math.max(dst.x1, src.x1);
            dst.y0 = Math.min(dst.y0, src.y0);
            dst.y1 = Math.max(dst.y1, src.y1);
          }
        }
        groups.splice(j, 1);
        mergedPass = true;
        break outer;
      }
    }
  }
  const gapTol = Math.max(12, Math.round(areaH * 0.05));
  const byY = [...groups].sort((a, b) => a.boxY0 - b.boxY0);
  const bands = [];
  for (const g of byY) {
    const lastBand = bands[bands.length - 1];
    if (!lastBand || g.boxY0 > lastBand.maxY1 + gapTol) {
      bands.push({ groups: [g], maxY1: g.boxY1, pixels: g.totalPixels });
    } else {
      lastBand.groups.push(g);
      if (g.boxY1 > lastBand.maxY1) lastBand.maxY1 = g.boxY1;
      lastBand.pixels += g.totalPixels;
    }
  }
  let mainBand = null;
  for (const b of bands) {
    if (!mainBand || b.groups.length > mainBand.groups.length || b.groups.length === mainBand.groups.length && b.pixels > mainBand.pixels) {
      mainBand = b;
    }
  }
  const bandGroups = mainBand ? mainBand.groups : [];
  {
    const widthsPrelim = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1);
    const typicalPrelim = widthsPrelim.length ? median(widthsPrelim) : 1;
    const absorbTolY = Math.max(16, Math.round(areaH * 0.04));
    const maxCenterDx = Math.max(2.5, typicalPrelim * 0.12);
    const hosts = [...bandGroups].sort((a, b) => b.boxX1 - b.boxX0 - (a.boxX1 - a.boxX0));
    const absorbed = /* @__PURE__ */ new Set();
    for (const host of hosts) {
      if (absorbed.has(host)) continue;
      const hostW = host.boxX1 - host.boxX0 + 1;
      if (hostW < typicalPrelim * 0.75) continue;
      const hostColor = groupDominantColor(host);
      if (hostColor === "doji") continue;
      const hostBox = groupColorBox(host, hostColor);
      const hostCx = (hostBox.x0 + hostBox.x1) / 2;
      for (const g of bandGroups) {
        if (g === host || absorbed.has(g) || g.boxX0 < host.boxX0) continue;
        const gColor = groupDominantColor(g);
        const gW = g.boxX1 - g.boxX0 + 1;
        if (gW > hostW * 0.75) continue;
        const gBox = groupColorBox(g, gColor);
        const gCx = (gBox.x0 + gBox.x1) / 2;
        if (Math.abs(gCx - hostCx) > maxCenterDx) continue;
        const vGap = Math.max(0, g.boxY0 - host.boxY1 - 1, host.boxY0 - g.boxY1 - 1);
        if (vGap > absorbTolY) continue;
        mergeGroupInto(host, g);
        absorbed.add(g);
      }
    }
    if (absorbed.size > 0) {
      const remaining = bandGroups.filter((g) => !absorbed.has(g));
      bandGroups.length = 0;
      bandGroups.push(...remaining);
    }
  }
  {
    const widthsPrelim = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1);
    let typicalMerge = widthsPrelim.length ? median(widthsPrelim) : 1;
    let changed = true;
    while (changed) {
      changed = false;
      outerMerge: for (let i = 0; i < bandGroups.length; i++) {
        for (let j = 0; j < bandGroups.length; j++) {
          if (i === j) continue;
          const a = bandGroups[i];
          const b = bandGroups[j];
          const ca = groupDominantColor(a);
          const cb = groupDominantColor(b);
          if (ca === "doji" || ca !== cb) continue;
          const ba = groupColorBox(a, ca);
          const bb = groupColorBox(b, cb);
          if (bb.x0 < ba.x0) continue;
          const wA = ba.x1 - ba.x0 + 1;
          const wB = bb.x1 - bb.x0 + 1;
          if (Math.min(wA, wB) > typicalMerge * 0.75) continue;
          const gap = bb.x0 - ba.x1 - 1;
          if (gap > 3) continue;
          const overlap = Math.min(ba.y1, bb.y1) - Math.max(ba.y0, bb.y0) + 1;
          const minHeight = Math.min(ba.y1 - ba.y0 + 1, bb.y1 - bb.y0 + 1);
          if (minHeight <= 0 || overlap / minHeight < 0.6) continue;
          const combinedWidth = Math.max(ba.x1, bb.x1) - Math.min(ba.x0, bb.x0) + 1;
          if (combinedWidth > typicalMerge * 1.75) continue;
          mergeGroupInto(a, b);
          bandGroups.splice(j, 1);
          const after = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1);
          typicalMerge = after.length ? median(after) : typicalMerge;
          changed = true;
          break outerMerge;
        }
      }
    }
  }
  const widths = bandGroups.map((g) => g.boxX1 - g.boxX0 + 1);
  const typicalWidth = widths.length ? median(widths) : 1;
  const fullRef = Math.max(2, typicalWidth * 0.75);
  const fullGroups = bandGroups.filter((g) => g.boxX1 - g.boxX0 + 1 >= fullRef);
  const firstFullX0 = fullGroups.length ? Math.min(...fullGroups.map((g) => g.boxX0)) : 0;
  const kept = bandGroups.filter((g) => {
    const w = g.boxX1 - g.boxX0 + 1;
    if (w >= fullRef) return true;
    if (g.totalPixels < 5) return false;
    if (g.boxX1 < firstFullX0 - 1) return false;
    return true;
  }).sort((a, b) => a.boxX0 - b.boxX0);
  const rawCandles = [];
  const candleMeta = /* @__PURE__ */ new Map();
  let wickPixelsRejected = 0;
  for (let idx = 0; idx < kept.length; idx++) {
    const g = kept[idx];
    let color;
    let x0, x1, y0, y1;
    const gPix = g.green.pixels;
    const rPix = g.red.pixels;
    if (gPix >= rPix * 1.08 && gPix > 0) {
      color = "green";
      x0 = g.green.x0;
      x1 = g.green.x1;
      y0 = g.green.y0;
      y1 = g.green.y1;
    } else if (rPix >= gPix * 1.08 && rPix > 0) {
      color = "red";
      x0 = g.red.x0;
      x1 = g.red.x1;
      y0 = g.red.y0;
      y1 = g.red.y1;
    } else {
      color = "doji";
      x0 = g.boxX0;
      x1 = g.boxX1;
      y0 = g.boxY0;
      y1 = g.boxY1;
    }
    const groupWidth = x1 - x0 + 1;
    if (groupWidth < 2) continue;
    const isDomPixel = (x, y) => {
      if (x < 0 || x >= areaW || y < 0 || y >= areaH) return false;
      const c = mask[y * areaW + x];
      if (!c) return false;
      if (color === "green") return c === 1;
      if (color === "red") return c === 2;
      return true;
    };
    const boxH = y1 - y0 + 1;
    const rowHits = new Int32Array(boxH);
    for (let y = y0; y <= y1; y++) {
      let hits = 0;
      for (let x = x0; x <= x1; x++) {
        if (isDomPixel(x, y)) hits++;
      }
      rowHits[y - y0] = hits;
    }
    let maxHits = 0;
    for (let i = 0; i < boxH; i++) if (rowHits[i] > maxHits) maxHits = rowHits[i];
    if (maxHits === 0) continue;
    const bodyThreshold = Math.max(2, Math.ceil(maxHits * 0.55));
    const bodyGapTol = Math.max(2, Math.min(4, Math.round(boxH * 0.05)));
    let bodyMinY = -1;
    let bodyMaxY = -1;
    let bestDense = 0;
    let bestSpan = 0;
    let segStart = -1;
    let segEnd = -1;
    let segDense = 0;
    let gap = 0;
    const flushSegment = () => {
      if (segStart === -1) return;
      const span = segEnd - segStart + 1;
      if (segDense > bestDense || segDense === bestDense && span > bestSpan) {
        bestDense = segDense;
        bestSpan = span;
        bodyMinY = y0 + segStart;
        bodyMaxY = y0 + segEnd;
      }
      segStart = -1;
      segEnd = -1;
      segDense = 0;
      gap = 0;
    };
    for (let i = 0; i < boxH; i++) {
      if (rowHits[i] >= bodyThreshold) {
        if (segStart === -1) {
          segStart = i;
          segDense = 0;
        } else if (gap > bodyGapTol) {
          flushSegment();
          segStart = i;
        }
        segEnd = i;
        segDense++;
        gap = 0;
      } else if (segStart !== -1) {
        gap++;
      }
    }
    flushSegment();
    if (bodyMinY === -1 || bodyMaxY === -1) {
      bodyMinY = y0;
      bodyMaxY = y1;
    }
    const bodyH = bodyMaxY - bodyMinY + 1;
    const colMin = Math.max(1, Math.ceil(bodyH * 0.6));
    let bodyX0 = x1;
    let bodyX1 = x0;
    for (let x = x0; x <= x1; x++) {
      let colHits = 0;
      for (let y = bodyMinY; y <= bodyMaxY; y++) if (isDomPixel(x, y)) colHits++;
      if (colHits >= colMin) {
        if (x < bodyX0) bodyX0 = x;
        if (x > bodyX1) bodyX1 = x;
      }
    }
    if (bodyX0 > bodyX1) {
      bodyX0 = x0;
      bodyX1 = x1;
    }
    const bodyWidth = bodyX1 - bodyX0 + 1;
    if (bodyWidth < 2) continue;
    const axisX = (bodyX0 + bodyX1) / 2;
    const centralCols = [];
    for (let x = x0; x <= x1; x++) {
      if (Math.abs(x - axisX) <= 1.25) centralCols.push(x);
    }
    const rowWickWidth = (y) => {
      let w = 0;
      for (const x of centralCols) if (isDomPixel(x, y)) w++;
      return w;
    };
    let wickTopY = bodyMinY;
    let wickBottomY = bodyMaxY;
    if (centralCols.length > 0) {
      let gap2 = 0;
      for (let y = bodyMinY - 1; y >= y0; y--) {
        const w = rowWickWidth(y);
        if (w >= 1 && w <= 2) {
          wickTopY = y;
          gap2 = 0;
        } else if (w === 0) {
          gap2++;
          if (gap2 > 2) break;
        } else {
          gap2++;
          if (gap2 > 1) break;
        }
      }
      gap2 = 0;
      for (let y = bodyMaxY + 1; y <= y1; y++) {
        const w = rowWickWidth(y);
        if (w >= 1 && w <= 2) {
          wickBottomY = y;
          gap2 = 0;
        } else if (w === 0) {
          gap2++;
          if (gap2 > 2) break;
        } else {
          gap2++;
          if (gap2 > 1) break;
        }
      }
    }
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!isDomPixel(x, y)) continue;
        if (y >= bodyMinY && y <= bodyMaxY && x >= bodyX0 && x <= bodyX1) continue;
        if (y >= wickTopY && y < bodyMinY || y > bodyMaxY && y <= wickBottomY) {
          if (Math.abs(x - axisX) <= 1.25) continue;
        }
        wickPixelsRejected++;
      }
    }
    const yToPrice = (y) => 1 - y / Math.max(1, areaH - 1);
    const wickTop = yToPrice(wickTopY);
    const wickBottom = yToPrice(wickBottomY);
    const bodyTop = yToPrice(bodyMinY);
    const bodyBottom = yToPrice(bodyMaxY);
    let open;
    let close;
    if (color === "green") {
      open = bodyBottom;
      close = bodyTop;
    } else if (color === "red") {
      open = bodyTop;
      close = bodyBottom;
    } else {
      open = (bodyTop + bodyBottom) / 2;
      close = open;
    }
    const high = Math.max(wickTop, wickBottom, bodyTop, bodyBottom);
    const low = Math.min(wickTop, wickBottom, bodyTop, bodyBottom);
    let body = Math.abs(close - open);
    const range = Math.max(1e-4, high - low);
    let upperWick = high - Math.max(open, close);
    let lowerWick = Math.min(open, close) - low;
    if (body / range <= 0.07 && color !== "doji") {
      color = "doji";
      const mid = (open + close) / 2;
      open = mid;
      close = mid;
      body = 0;
      upperWick = high - mid;
      lowerWick = mid - low;
    }
    const narrow = bodyWidth < typicalWidth * 0.7;
    const touchesRightEdge = bodyX1 >= areaW - 2;
    const candle = {
      index: idx,
      x: (bodyX0 + bodyX1) / 2,
      open,
      high,
      low,
      close,
      bodyTop,
      bodyBottom,
      wickTop: high,
      wickBottom: low,
      color,
      range,
      body,
      upperWick,
      lowerWick,
      // Conservador: sinaliza apenas candle estreito/incompleto ou cortado na borda direita da ROI.
      possiblyForming: narrow || touchesRightEdge
    };
    candleMeta.set(candle, { color, bodyX0, bodyX1 });
    rawCandles.push(candle);
  }
  rawCandles.sort((a, b) => a.x - b.x);
  const filtered = rawCandles.filter((c) => c.range > 5e-4);
  const yPxToPrice = (y) => 1 - y / Math.max(1, areaH - 1);
  const refineFormingCandle = (c, meta) => {
    if (!meta || c.color === "doji") return;
    const bx0 = meta.bodyX0;
    const bx1 = meta.bodyX1;
    const bodyW = bx1 - bx0 + 1;
    if (bodyW < 3) return;
    const rawPixel = (x, y) => {
      const gx = clamp(area.x + x, 0, width - 1);
      const gy = clamp(area.y + y, 0, height - 1);
      const off = (gy * width + gx) * 4;
      return [fullData[off], fullData[off + 1], fullData[off + 2]];
    };
    const axisCols = [];
    for (let x = Math.max(bx0, Math.ceil(c.x - 1.5)); x <= Math.min(bx1, Math.floor(c.x + 1.5)); x++) axisCols.push(x);
    if (axisCols.length === 0) return;
    let bodyTopY = Math.round((1 - Math.max(c.open, c.close)) * (areaH - 1));
    let bodyBotY = Math.round((1 - Math.min(c.open, c.close)) * (areaH - 1));
    let wickTopY = Math.round((1 - c.wickTop) * (areaH - 1));
    let wickBotY = Math.round((1 - c.wickBottom) * (areaH - 1));
    if (c.color === "red") {
      let warmCountRow = 0;
      const denseWarmRow = (y) => {
        if (y < 0 || y >= areaH) return false;
        let n = 0;
        for (let x = bx0; x <= bx1; x++) {
          const [r, g, b] = rawPixel(x, y);
          if (isWarmRedBodyPixel(r, g, b)) n++;
        }
        warmCountRow = n;
        return n >= Math.max(3, Math.ceil(bodyW * 0.22));
      };
      const maxBodyExtend = Math.max(8, Math.round(areaH * 0.08));
      let miss = 0;
      for (let y = bodyBotY + 1, steps = 0; y < areaH && steps < maxBodyExtend; y++, steps++) {
        if (denseWarmRow(y)) {
          bodyBotY = y;
          miss = 0;
        } else if (++miss > 1) break;
      }
      miss = 0;
      for (let y = bodyTopY - 1, steps = 0; y >= 0 && steps < maxBodyExtend; y--, steps++) {
        if (denseWarmRow(y)) {
          bodyTopY = y;
          miss = 0;
        } else if (++miss > 1) break;
      }
      void warmCountRow;
      const axisWickCount = (y) => {
        let n = 0;
        for (const x of axisCols) {
          const [r, g, b] = rawPixel(x, y);
          if (isTintedRedWickPixel(r, g, b)) n++;
        }
        return n;
      };
      const axisHasBrightGreen = (y) => axisCols.some((x) => {
        const [r, g, b] = rawPixel(x, y);
        return isBrightGreenPixel(r, g, b);
      });
      let idle = 0;
      let missed = 0;
      for (let y = bodyTopY - 1; y >= 0; y--) {
        const n = axisWickCount(y);
        if (n >= 1 && n <= 2) {
          wickTopY = Math.min(wickTopY, y);
          idle = 0;
          missed = 0;
        } else if (n > 2) break;
        else if (axisHasBrightGreen(y)) {
          idle = 0;
          missed++;
          if (missed > 10) break;
        } else {
          idle++;
          missed++;
          if (idle > 2 || missed > 10) break;
        }
      }
      idle = 0;
      missed = 0;
      for (let y = bodyBotY + 1; y < areaH; y++) {
        const n = axisWickCount(y);
        if (n >= 1 && n <= 2) {
          wickBotY = Math.max(wickBotY, y);
          idle = 0;
          missed = 0;
        } else if (n > 2) break;
        else if (axisHasBrightGreen(y)) {
          idle = 0;
          missed++;
          if (missed > 10) break;
        } else {
          idle++;
          missed++;
          if (idle > 2 || missed > 10) break;
        }
      }
    }
    const wickTop = yPxToPrice(wickTopY);
    const wickBottom = yPxToPrice(wickBotY);
    const bodyTop = yPxToPrice(bodyTopY);
    const bodyBottom = yPxToPrice(bodyBotY);
    let open;
    let close;
    if (c.color === "green") {
      open = bodyBottom;
      close = bodyTop;
    } else {
      open = bodyTop;
      close = bodyBottom;
    }
    const high = Math.max(wickTop, wickBottom, bodyTop, bodyBottom);
    const low = Math.min(wickTop, wickBottom, bodyTop, bodyBottom);
    c.open = open;
    c.close = close;
    c.high = high;
    c.low = low;
    c.bodyTop = bodyTop;
    c.bodyBottom = bodyBottom;
    c.wickTop = high;
    c.wickBottom = low;
    c.range = Math.max(1e-4, high - low);
    c.body = Math.abs(close - open);
    c.upperWick = high - Math.max(open, close);
    c.lowerWick = Math.min(open, close) - low;
  };
  let formingCandleIndex = null;
  {
    let currentIdx = -1;
    if (dottedLineX !== null && filtered.length > 0) {
      let candidate = -1;
      for (let i = filtered.length - 1; i >= 0; i--) {
        if (filtered[i].x <= dottedLineX + 2) {
          candidate = i;
          break;
        }
      }
      if (candidate >= 0) {
        const c = filtered[candidate];
        const spacings = [];
        for (let i = Math.max(1, candidate - 5); i <= candidate; i++) spacings.push(filtered[i].x - filtered[i - 1].x);
        const typicalSpacing = spacings.length ? median(spacings) : typicalWidth * 1.4;
        if (dottedLineX - c.x <= Math.max(typicalWidth * 2.2, typicalSpacing * 3)) {
          currentIdx = candidate;
        }
      }
    }
    if (currentIdx === -1 && dottedLineX === null && filtered.length > 0) {
      if (filtered[filtered.length - 1].possiblyForming) currentIdx = filtered.length - 1;
    }
    for (let i = 0; i < filtered.length; i++) filtered[i].possiblyForming = i === currentIdx;
    if (currentIdx >= 0) {
      formingCandleIndex = currentIdx;
      const c = filtered[currentIdx];
      if (dottedLineX !== null) refineFormingCandle(c, candleMeta.get(c));
    }
  }
  let nonChartReason = null;
  if (filtered.length >= 8 && areaInfo.source !== "iq-option-layout" && dottedLineX === null) {
    const colorSet = new Set(filtered.map((c) => c.color));
    const binBand = Math.max(3, Math.round(areaH * 0.025));
    const binCounts = /* @__PURE__ */ new Map();
    for (const c of filtered) {
      const cenY = (1 - c.bodyTop + (1 - c.bodyBottom)) / 2 * (areaH - 1);
      const bin = Math.round(cenY / binBand);
      binCounts.set(bin, (binCounts.get(bin) ?? 0) + 1);
    }
    const top3 = [...binCounts.values()].sort((a, b) => b - a).slice(0, 3).reduce((s, v) => s + v, 0);
    const top3Coverage = top3 / filtered.length;
    if (colorSet.size === 1 && filtered.length >= 10 && top3Coverage >= 0.7) {
      nonChartReason = "A imagem n\xE3o parece ser um gr\xE1fico de candles: os elementos coloridos detectados t\xEAm uma \xFAnica cor e est\xE3o alinhados como texto/UI em poucas linhas horizontais.";
    }
  }
  filtered.forEach((c, i) => {
    c.index = i;
  });
  const validCandles = nonChartReason ? [] : filtered;
  const candlesBeforeTrim = validCandles.length;
  const maxCandles = 140;
  let candles = validCandles.length > maxCandles ? validCandles.slice(-maxCandles) : validCandles;
  candles = candles.map((c, i) => ({ ...c, index: i }));
  const coloredRatio = foundColoredPixelRatioFromMask(mask);
  const qualityIssues = [];
  const notes = [];
  if (nonChartReason) {
    qualityIssues.push(nonChartReason);
  } else {
    if (candles.length < 10) qualityIssues.push("Poucos candles detectados (m\xEDnimo recomendado: 10).");
    if (candles.length < 20) qualityIssues.push("Quantidade limitada de candles pode reduzir a confiabilidade dos indicadores.");
    if (candles.length === 0) qualityIssues.push("Nenhum candle foi detectado na imagem.");
    if (coloredRatio < 2e-3) qualityIssues.push("Poucos pixels de candle (verde/vermelho) detectados; a imagem pode n\xE3o ser um gr\xE1fico de candles padr\xE3o.");
    if (coloredRatio > 0.35) qualityIssues.push("Muitos pixels coloridos detectados; pode haver ru\xEDdo/elementos de UI afetando a extra\xE7\xE3o.");
  }
  const last = candles[candles.length - 1];
  if (last?.possiblyForming) {
    notes.push(
      formingCandleIndex !== null && candles.length - 1 === formingCandleIndex ? "Candle em forma\xE7\xE3o identificado imediatamente \xE0 esquerda da linha temporal branca pontilhada (leitura provis\xF3ria at\xE9 o fechamento)." : "O \xFAltimo candle parece estar incompleto/estreito (possivelmente em forma\xE7\xE3o)."
    );
  }
  if (excludedSentimentBar) notes.push("Barra lateral de sentimento (ACIMA/ABAIXO %) exclu\xEDda da leitura de candles.");
  if (overlayLinesFiltered > 0) notes.push(`${overlayLinesFiltered} fragmento(s) de linhas de indicadores sobrepostos filtrados da m\xE1scara de candles.`);
  if (wickPixelsRejected > 0) notes.push(`${wickPixelsRejected} pixel(s) laterais fora do eixo central do corpo foram descartados na leitura de pavios (linhas/ru\xEDdo cruzando candles).`);
  if (dottedLineX !== null) notes.push("Linha temporal vertical branca pontilhada detectada para localizar o candle atual/em forma\xE7\xE3o.");
  notes.push("OHLC extra\xEDdo por an\xE1lise visual geom\xE9trica (coordenadas normalizadas). N\xE3o \xE9 leitura de feed de pre\xE7os da corretora.");
  notes.push("Quando a escala de pre\xE7o/tempo da UI n\xE3o \xE9 leg\xEDvel por OCR, a an\xE1lise usa normaliza\xE7\xE3o visual e indicadores derivados da sequ\xEAncia extra\xEDda.");
  const timeframeInfo = detectTimeframeHint(width, height);
  const marketType = detectMarketTypeFromPixels(fullData, width, height, area);
  let qualityScore = 100;
  if (nonChartReason) qualityScore = 0;
  else if (candles.length === 0) qualityScore = 5;
  else {
    if (candles.length < 10) qualityScore -= 45;
    else if (candles.length < 20) qualityScore -= 25;
    else if (candles.length < 40) qualityScore -= 10;
    if (coloredRatio < 2e-3) qualityScore -= 30;
    if (coloredRatio > 0.35) qualityScore -= 20;
  }
  qualityScore = clamp(Math.round(qualityScore), 0, 100);
  const prices = candles.flatMap((c) => [c.high, c.low]);
  const priceMin = prices.length ? Math.min(...prices) : 0;
  const priceMax = prices.length ? Math.max(...prices) : 1;
  return {
    ok: candles.length >= 5 && !nonChartReason,
    imageWidth: width,
    imageHeight: height,
    chartArea: area,
    candles,
    priceMin,
    priceMax,
    scale: "pixel-normalized",
    timeframe: timeframeInfo.timeframe,
    timeframeReason: timeframeInfo.reason,
    asset: null,
    marketType,
    qualityScore,
    qualityIssues,
    notes,
    visionMeta: {
      roiSource: areaInfo.source,
      dottedLineX,
      formingCandleIndex: formingCandleIndex !== null && !nonChartReason ? Math.max(0, formingCandleIndex - (candlesBeforeTrim - candles.length)) : last?.possiblyForming && !nonChartReason ? candles.length - 1 : null,
      formingCandleDetected: formingCandleIndex !== null && !nonChartReason,
      excludedSentimentBar,
      overlayLinesFiltered,
      wickPixelsRejected,
      candlesBeforeTrim,
      rejectedReason: nonChartReason
    }
  };
}
function foundColoredPixelRatioFromMask(mask) {
  let colored = 0;
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i]) colored++;
  }
  return mask.length === 0 ? 0 : colored / (mask.length / 4);
}

// src/lib/engine/colorRecognition.ts
var PALETTES = {
  iq_option: {
    platform: "iq_option",
    label: "IQ Option",
    theme: "dark",
    ema20: { r: 255, g: 215, b: 0 },
    ema50: { r: 0, g: 191, b: 255 },
    ema100: { r: 255, g: 140, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 0, g: 229, b: 255 },
    bbMiddle: { r: 160, g: 160, b: 160 },
    rsi: { r: 192, g: 132, b: 252 },
    rsiOb: { r: 255, g: 82, b: 82 },
    rsiOs: { r: 0, g: 200, b: 83 },
    macdLine: { r: 0, g: 188, b: 212 },
    macdSignal: { r: 255, g: 152, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 33, g: 150, b: 243 },
    stochD: { r: 255, g: 152, b: 0 },
    vwap: { r: 156, g: 39, b: 176 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 }
  },
  tradingview_dark: {
    platform: "tradingview_dark",
    label: "TradingView (Dark)",
    theme: "dark",
    ema20: { r: 255, g: 235, b: 59 },
    ema50: { r: 33, g: 150, b: 243 },
    ema100: { r: 255, g: 152, b: 0 },
    ema200: { r: 242, g: 54, b: 69 },
    bb: { r: 33, g: 150, b: 243 },
    bbMiddle: { r: 156, g: 39, b: 176 },
    rsi: { r: 126, g: 87, b: 194 },
    rsiOb: { r: 242, g: 54, b: 69 },
    rsiOs: { r: 8, g: 153, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 255, g: 109, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 255, g: 109, b: 0 },
    vwap: { r: 255, g: 152, b: 0 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 }
  },
  tradingview_light: {
    platform: "tradingview_light",
    label: "TradingView (Light)",
    theme: "light",
    ema20: { r: 245, g: 166, b: 35 },
    ema50: { r: 33, g: 150, b: 243 },
    ema100: { r: 255, g: 109, b: 0 },
    ema200: { r: 216, g: 27, b: 96 },
    bb: { r: 33, g: 150, b: 243 },
    bbMiddle: { r: 156, g: 39, b: 176 },
    rsi: { r: 126, g: 87, b: 194 },
    rsiOb: { r: 242, g: 54, b: 69 },
    rsiOs: { r: 8, g: 153, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 255, g: 109, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 255, g: 109, b: 0 },
    vwap: { r: 255, g: 152, b: 0 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 }
  },
  mt4_mt5: {
    platform: "mt4_mt5",
    label: "MT4/MT5",
    theme: "dark",
    ema20: { r: 255, g: 255, b: 0 },
    ema50: { r: 0, g: 255, b: 255 },
    ema100: { r: 255, g: 165, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 0, g: 255, b: 255 },
    bbMiddle: { r: 192, g: 192, b: 192 },
    rsi: { r: 255, g: 0, b: 255 },
    rsiOb: { r: 255, g: 0, b: 0 },
    rsiOs: { r: 0, g: 255, b: 0 },
    macdLine: { r: 192, g: 192, b: 192 },
    macdSignal: { r: 255, g: 0, b: 0 },
    macdHistUp: { r: 0, g: 128, b: 0 },
    macdHistDown: { r: 255, g: 0, b: 0 },
    stochK: { r: 0, g: 255, b: 0 },
    stochD: { r: 255, g: 0, b: 0 },
    vwap: { r: 255, g: 255, b: 0 },
    volumeUp: { r: 0, g: 255, b: 0 },
    volumeDown: { r: 255, g: 0, b: 0 }
  },
  binance: {
    platform: "binance",
    label: "Binance",
    theme: "dark",
    ema20: { r: 240, g: 185, b: 11 },
    ema50: { r: 41, g: 98, b: 255 },
    ema100: { r: 255, g: 152, b: 0 },
    ema200: { r: 255, g: 255, b: 255 },
    bb: { r: 130, g: 87, b: 229 },
    bbMiddle: { r: 183, g: 189, b: 198 },
    rsi: { r: 240, g: 185, b: 11 },
    rsiOb: { r: 246, g: 70, b: 93 },
    rsiOs: { r: 14, g: 203, b: 129 },
    macdLine: { r: 41, g: 98, b: 255 },
    macdSignal: { r: 240, g: 185, b: 11 },
    macdHistUp: { r: 14, g: 203, b: 129 },
    macdHistDown: { r: 246, g: 70, b: 93 },
    stochK: { r: 41, g: 98, b: 255 },
    stochD: { r: 240, g: 185, b: 11 },
    vwap: { r: 130, g: 87, b: 229 },
    volumeUp: { r: 14, g: 203, b: 129 },
    volumeDown: { r: 246, g: 70, b: 93 }
  },
  generic: {
    platform: "generic",
    label: "Gen\xC3\xA9rico",
    theme: "dark",
    ema20: { r: 255, g: 215, b: 0 },
    ema50: { r: 0, g: 191, b: 255 },
    ema100: { r: 255, g: 140, b: 0 },
    ema200: { r: 240, g: 240, b: 240 },
    bb: { r: 0, g: 229, b: 255 },
    bbMiddle: { r: 160, g: 160, b: 160 },
    rsi: { r: 192, g: 132, b: 252 },
    rsiOb: { r: 255, g: 82, b: 82 },
    rsiOs: { r: 0, g: 200, b: 83 },
    macdLine: { r: 0, g: 188, b: 212 },
    macdSignal: { r: 255, g: 152, b: 0 },
    macdHistUp: { r: 38, g: 166, b: 154 },
    macdHistDown: { r: 239, g: 83, b: 80 },
    stochK: { r: 66, g: 165, b: 245 },
    stochD: { r: 255, g: 167, b: 38 },
    vwap: { r: 156, g: 39, b: 176 },
    volumeUp: { r: 38, g: 166, b: 154 },
    volumeDown: { r: 239, g: 83, b: 80 }
  }
};
function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    switch (max) {
      case rn:
        h = (gn - bn) / d % 6;
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}
function colorDistance(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}
function matchesTarget(rgb, target, opts) {
  const maxDist = opts?.maxDist ?? 90;
  const dist = colorDistance(rgb, target);
  if (dist <= maxDist) return true;
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  const th = rgbToHsv(target.r, target.g, target.b);
  const minS = opts?.minS ?? 0.25;
  const minV = opts?.minV ?? 0.2;
  const maxV = opts?.maxV ?? 1;
  if (hsv.s < minS || hsv.v < minV || hsv.v > maxV) return false;
  if (th.s < 0.1) {
    return hsv.s <= (opts?.sRange?.[1] ?? 0.2) && hsv.v >= (opts?.minV ?? 0.55);
  }
  const hueTol = opts?.hueTol ?? 18;
  const hueDiff = Math.min(Math.abs(hsv.h - th.h), 360 - Math.abs(hsv.h - th.h));
  if (hueDiff > hueTol) return false;
  if (opts?.sRange && (hsv.s < opts.sRange[0] || hsv.s > opts.sRange[1])) return false;
  return dist <= maxDist * 1.8;
}
function hueOf(rgb) {
  return rgbToHsv(rgb.r, rgb.g, rgb.b).h;
}
function satOf(rgb) {
  return rgbToHsv(rgb.r, rgb.g, rgb.b).s;
}
function isWhiteish(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return hsv.s <= 0.12 && hsv.v >= 0.78 && rgb.r >= 180 && rgb.g >= 180 && rgb.b >= 180;
}
function isGrayish(rgb) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  return hsv.s <= 0.15 && hsv.v >= 0.35 && hsv.v <= 0.85 && Math.abs(rgb.r - rgb.g) < 18 && Math.abs(rgb.g - rgb.b) < 18;
}
function colorNearHue(rgb, targetHue, tol, minS = 0.25, minV = 0.25) {
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  if (hsv.s < minS || hsv.v < minV) return false;
  const diff = Math.min(Math.abs(hsv.h - targetHue), 360 - Math.abs(hsv.h - targetHue));
  return diff <= tol;
}
function platformTol(platform) {
  if (platform === "mt4_mt5") return 28;
  if (platform === "tradingview_light") return 22;
  return 20;
}
function makeColorMatcher(target, platform, kind) {
  const tol = platformTol(platform);
  const th = hueOf(target);
  const ts = satOf(target);
  if (kind === "white") {
    return (rgb) => {
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      const white = hsv.s <= 0.14 && hsv.v >= 0.72 && rgb.r >= 170 && rgb.g >= 170 && rgb.b >= 170;
      if (white) return true;
      if (th > 340 || th < 20) return matchesTarget(rgb, target, { maxDist: 110, hueTol: 18, minS: 0.25, minV: 0.35 });
      return matchesTarget(rgb, target, { maxDist: 110, hueTol: tol, minS: 0.2, minV: 0.3 });
    };
  }
  if (kind === "gray") {
    return (rgb) => isGrayish(rgb) || satOf(target) < 0.12 && matchesTarget(rgb, target, { maxDist: 90, hueTol: tol, minS: 0, minV: 0.35, sRange: [0, 0.25] });
  }
  return (rgb) => {
    if (ts < 0.12) return isGrayish(rgb);
    return matchesTarget(rgb, target, { maxDist: 115, hueTol: tol, minS: 0.22, minV: 0.22 }) || colorNearHue(rgb, th, tol, 0.22, 0.22);
  };
}
function buildMatchers(palette) {
  const p = palette.platform;
  const chromaticTargets = [
    { key: "ema20", target: palette.ema20 },
    { key: "ema50", target: palette.ema50 },
    { key: "ema100", target: palette.ema100 },
    { key: "ema200", target: palette.ema200 },
    { key: "bb", target: palette.bb },
    { key: "rsi", target: palette.rsi },
    { key: "rsiOb", target: palette.rsiOb },
    { key: "rsiOs", target: palette.rsiOs },
    { key: "macdLine", target: palette.macdLine },
    { key: "macdSignal", target: palette.macdSignal },
    { key: "stochK", target: palette.stochK },
    { key: "stochD", target: palette.stochD },
    { key: "vwap", target: palette.vwap }
  ].filter((t) => satOf(t.target) >= 0.12);
  const ownsColor = (rgb, key) => {
    const entry = chromaticTargets.find((t) => t.key === key);
    if (!entry) return true;
    const dSelf = colorDistance(rgb, entry.target);
    let minDist = dSelf;
    for (const t of chromaticTargets) {
      if (t.key === key) continue;
      const d = colorDistance(rgb, t.target);
      if (d < minDist) minDist = d;
    }
    return dSelf <= minDist + 4;
  };
  const own = (key, matcher) => (rgb) => ownsColor(rgb, key) && matcher(rgb);
  return {
    ema20: own("ema20", (rgb) => makeColorMatcher(palette.ema20, p, "ema")(rgb) && isHueBand(rgb, palette.ema20, 28)),
    ema50: own("ema50", (rgb) => makeColorMatcher(palette.ema50, p, "ema")(rgb) && isHueBand(rgb, palette.ema50, 30)),
    ema100: own("ema100", (rgb) => makeColorMatcher(palette.ema100, p, "ema")(rgb) && isHueBand(rgb, palette.ema100, 28)),
    ema200: (rgb) => {
      const targetIsWhite = satOf(palette.ema200) < 0.12;
      if (targetIsWhite) return isWhiteish(rgb);
      return ownsColor(rgb, "ema200") && makeColorMatcher(palette.ema200, p, "white")(rgb);
    },
    bb: own("bb", (rgb) => makeColorMatcher(palette.bb, p, "bb")(rgb) && isHueBand(rgb, palette.bb, 30)),
    bbMiddle: (rgb) => isGrayish(rgb) || makeColorMatcher(palette.bbMiddle, p, "gray")(rgb),
    rsi: own("rsi", (rgb) => makeColorMatcher(palette.rsi, p, "rsi")(rgb) && isHueBand(rgb, palette.rsi, 35)),
    rsiOb: own("rsiOb", (rgb) => makeColorMatcher(palette.rsiOb, p, "rsiob")(rgb) && isHueBand(rgb, palette.rsiOb, 28)),
    rsiOs: own("rsiOs", (rgb) => makeColorMatcher(palette.rsiOs, p, "rsios")(rgb) && isHueBand(rgb, palette.rsiOs, 32)),
    macdLine: own("macdLine", (rgb) => makeColorMatcher(palette.macdLine, p, "macd")(rgb) && isHueBand(rgb, palette.macdLine, 30)),
    macdSignal: own("macdSignal", (rgb) => makeColorMatcher(palette.macdSignal, p, "macd")(rgb) && isHueBand(rgb, palette.macdSignal, 30)),
    macdHistUp: (rgb) => makeColorMatcher(palette.macdHistUp, p, "macd")(rgb) && isHueBand(rgb, palette.macdHistUp, 35),
    macdHistDown: (rgb) => makeColorMatcher(palette.macdHistDown, p, "macd")(rgb) && isHueBand(rgb, palette.macdHistDown, 35),
    stochK: own("stochK", (rgb) => makeColorMatcher(palette.stochK, p, "stoch")(rgb) && isHueBand(rgb, palette.stochK, 30)),
    stochD: own("stochD", (rgb) => makeColorMatcher(palette.stochD, p, "stoch")(rgb) && isHueBand(rgb, palette.stochD, 30)),
    vwap: own("vwap", (rgb) => makeColorMatcher(palette.vwap, p, "vwap")(rgb) && isHueBand(rgb, palette.vwap, 35)),
    volumeUp: (rgb) => makeColorMatcher(palette.volumeUp, p, "vol")(rgb) && isHueBand(rgb, palette.volumeUp, 35),
    volumeDown: (rgb) => makeColorMatcher(palette.volumeDown, p, "vol")(rgb) && isHueBand(rgb, palette.volumeDown, 35)
  };
}
function isHueBand(rgb, target, tol) {
  const th = hueOf(target);
  const ts = satOf(target);
  if (ts < 0.12) return true;
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  if (hsv.s < 0.2 || hsv.v < 0.2) return false;
  const diff = Math.min(Math.abs(hsv.h - th), 360 - Math.abs(hsv.h - th));
  if (th < 15 || th > 345) return hsv.h <= tol || hsv.h >= 360 - tol;
  return diff <= tol;
}
function averageColor(colors) {
  if (colors.length === 0) return null;
  const sum = colors.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 });
  return { r: Math.round(sum.r / colors.length), g: Math.round(sum.g / colors.length), b: Math.round(sum.b / colors.length) };
}
function rgbToHex(c) {
  if (!c) return null;
  const h = (n) => n.toString(16).padStart(2, "0").toUpperCase();
  return `#${h(clamp(c.r, 0, 255))}${h(clamp(c.g, 0, 255))}${h(clamp(c.b, 0, 255))}`;
}
function median2(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[m - 1] + sorted[m]) / 2 : sorted[m];
}
function linearSlope(points) {
  if (points.length < 5) return null;
  const n = points.length;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumXX += p.x * p.x;
  }
  const den = n * sumXX - sumX * sumX;
  if (den === 0) return 0;
  return (n * sumXY - sumX * sumY) / den;
}
function sampleLineFromMask(mask, width, height, area, opts) {
  const xStep = opts?.xStep ?? 2;
  const minPixelsPerColumn = opts?.minPixelsPerColumn ?? 1;
  const maxJump = opts?.maxJump ?? Math.max(12, Math.round(area.height * 0.08));
  const yMinBand = opts?.band?.yMin ?? 0;
  const yMaxBand = opts?.band?.yMax ?? height - 1;
  const points = [];
  let prevY = null;
  const spreads = [];
  for (let x = area.x; x < area.x + area.width; x += xStep) {
    const ys = [];
    for (let y2 = Math.max(area.y, yMinBand); y2 < Math.min(area.y + area.height, yMaxBand + 1); y2++) {
      const idx = y2 * width + x;
      if (mask[idx]) ys.push(y2);
    }
    if (ys.length < minPixelsPerColumn) continue;
    const y = median2(ys);
    spreads.push(ys[ys.length - 1] - ys[0]);
    if (prevY !== null && Math.abs(y - prevY) > maxJump) {
      const closest = ys.reduce((best, cur) => Math.abs(cur - prevY) < Math.abs(best - prevY) ? cur : best, ys[0]);
      if (Math.abs(closest - prevY) <= maxJump) {
        points.push({ x, y: closest });
        prevY = closest;
      }
      continue;
    }
    points.push({ x, y });
    prevY = y;
  }
  const scannedCols = Math.max(1, Math.floor(area.width / xStep));
  const continuity = clamp(points.length / scannedCols * 100, 0, 100);
  const meanY = points.length ? points.reduce((a, p) => a + p.y, 0) / points.length : 0;
  const lastY = points.length ? points[points.length - 1].y : null;
  const slope = linearSlope(points);
  const verticalSpread = spreads.length ? median2(spreads) : 0;
  return { points, minX: points[0]?.x ?? 0, maxX: points[points.length - 1]?.x ?? 0, meanY, lastY, slope, continuity, colorSample: null, verticalSpread };
}
function sampleLineFromMaskWithColor(imgData, mask, width, height, area, opts) {
  const base = sampleLineFromMask(mask, width, height, area, opts);
  const colors = [];
  for (let i = 0; i < base.points.length; i += Math.max(1, Math.floor(base.points.length / 30))) {
    const p = base.points[i];
    const off = (Math.round(p.y) * width + Math.round(p.x)) * 4;
    colors.push({ r: imgData[off], g: imgData[off + 1], b: imgData[off + 2] });
  }
  base.colorSample = averageColor(colors);
  return base;
}
function splitMaskByHorizontalBands(mask, width, height, area, maxBands = 4) {
  const hist = new Array(area.height).fill(0);
  for (let y = area.y; y < area.y + area.height; y++) {
    let row = 0;
    for (let x = area.x; x < area.x + area.width; x++) {
      if (mask[y * width + x]) row++;
    }
    hist[y - area.y] = row;
  }
  const smooth = hist.map((_, i) => {
    let s = 0, n = 0;
    for (let k = i - 2; k <= i + 2; k++) {
      if (k >= 0 && k < hist.length) {
        s += hist[k];
        n++;
      }
    }
    return n ? s / n : 0;
  });
  const maxVal = Math.max(1, ...smooth);
  const threshold = Math.max(3, maxVal * 0.2);
  const bands = [];
  let inBand = false;
  let start = 0;
  let sum = 0;
  for (let i = 0; i < smooth.length; i++) {
    const on = smooth[i] >= threshold;
    if (on && !inBand) {
      inBand = true;
      start = i;
      sum = smooth[i];
    } else if (on && inBand) {
      sum += smooth[i];
    } else if (!on && inBand) {
      inBand = false;
      const end = i - 1;
      if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum });
      sum = 0;
    }
  }
  if (inBand) {
    const end = smooth.length - 1;
    if (end - start >= 2) bands.push({ yMin: area.y + start, yMax: area.y + end, pixelCount: sum });
  }
  const merged = [];
  for (const b of bands) {
    const last = merged[merged.length - 1];
    if (last && b.yMin - last.yMax < Math.max(4, area.height * 0.01)) {
      last.yMax = b.yMax;
      last.pixelCount += b.pixelCount;
    } else merged.push({ ...b });
  }
  merged.sort((a, b) => a.yMin - b.yMin);
  return merged.slice(0, maxBands);
}
function statusFromQuality(quality, continuity, pointsCount) {
  if (quality >= 65 && continuity >= 35 && pointsCount >= 20) return "IDENTIFICADO";
  if (quality >= 35 && continuity >= 15 && pointsCount >= 8) return "PARCIAL";
  return "NAO_IDENTIFICADO";
}
function slopeLabel(slope) {
  if (slope === null) return null;
  if (slope < -0.02) return "up";
  if (slope > 0.02) return "down";
  return "flat";
}
function makeMask(width, height, image, predicate, area) {
  const mask = new Uint8Array(width * height);
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (predicate(rgb, x, y)) mask[y * width + x] = 1;
    }
  }
  return mask;
}
function yFromPrice(price, priceMin, priceMax, area) {
  const range = Math.max(1e-4, priceMax - priceMin);
  const norm = (price - priceMin) / range;
  return area.y + (1 - norm) * (area.height - 1);
}
function buildConfidenceReasons(args) {
  const reasons = [];
  reasons.push({ factor: "color", impact: args.colorMatched ? 30 : -20, detail: args.colorMatched ? "Cor compat\xC3\xADvel com a paleta/plataforma." : "Cor n\xC3\xA3o compat\xC3\xADvel com a paleta esperada." });
  reasons.push({ factor: "continuity", impact: Math.round(clamp(args.continuity - 30, -30, 35)), detail: `Continuidade ${Math.round(args.continuity)}%.` });
  reasons.push({ factor: "geometry", impact: args.geometryOk ? 15 : -10, detail: args.geometryOk ? "Geometria de linha consistente." : "Geometria fraca/ruidosa." });
  reasons.push({ factor: "position", impact: args.inExpectedPanel ? 10 : -10, detail: args.inExpectedPanel ? "Posi\xC3\xA7\xC3\xA3o dentro do painel esperado." : "Fora do painel esperado." });
  reasons.push({ factor: "legend", impact: args.legendMatched ? 25 : 0, detail: args.legendMatched ? "Cor/linha associada \xC3\xA0 legenda detectada." : "Sem confirma\xC3\xA7\xC3\xA3o por legenda (ou legenda indispon\xC3\xADvel)." });
  if (args.ambiguous) reasons.push({ factor: "ambiguity", impact: -20, detail: "Padr\xC3\xA3o amb\xC3\xADguo (pode confundir com grade/eixo/outro elemento)." });
  if (args.notes?.length) {
    for (const n of args.notes.slice(0, 2)) reasons.push({ factor: "geometry", impact: 0, detail: n });
  }
  return reasons;
}
function confidenceFromReasons(baseQuality, reasons) {
  const delta = reasons.reduce((s, r) => s + r.impact, 0);
  return clamp(Math.round(baseQuality * 0.6 + (50 + delta) * 0.4), 0, 100);
}
function buildIndicatorLine(args) {
  const sample = args.sample;
  const pointsCount = sample?.points.length ?? 0;
  const continuity = sample?.continuity ?? 0;
  const geometryOk = pointsCount >= 10 && continuity >= 20 && (sample?.verticalSpread ?? 999) <= Math.max(8, pointsCount * 0.15);
  const baseQuality = pointsCount === 0 ? 0 : clamp(Math.round(continuity * 0.7 + Math.min(pointsCount, 80) * 0.3), 0, 100);
  const reasons = buildConfidenceReasons({
    colorMatched: pointsCount > 0,
    continuity,
    pointsCount,
    legendMatched: !!args.legendMatch?.matched,
    inExpectedPanel: args.inExpectedPanel ?? true,
    ambiguous: !!args.ambiguous,
    geometryOk,
    notes: args.extraNotes
  });
  const calibratedQuality = confidenceFromReasons(baseQuality, reasons);
  let status = args.forceStatus ?? statusFromQuality(calibratedQuality, continuity, pointsCount);
  if (args.legendMatch?.matched && status === "PARCIAL" && calibratedQuality >= 50) status = "IDENTIFICADO";
  if (args.ambiguous && status === "IDENTIFICADO" && calibratedQuality < 72) status = "PARCIAL";
  const notes = [...args.extraNotes ?? []];
  if (pointsCount === 0) notes.push("Nenhuma linha cont\xC3\xADnua detectada para esta cor/regi\xC3\xA3o.");
  if (args.legendMatch?.matched) notes.push(`Legenda associada (${args.legendMatch.source ?? "heuristic"}): ${args.legendMatch.text ?? "cor correspondente"}.`);
  if (args.ambiguous) notes.push("Marcado como amb\xC3\xADguo/candidato: evid\xC3\xAAncia visual insuficiente para confian\xC3\xA7a plena.");
  return {
    name: args.name,
    indicator: args.indicator,
    expectedColor: args.expectedColor,
    detectedColor: args.detectedColor,
    region: args.region,
    continuity: Math.round(continuity),
    quality: calibratedQuality,
    status,
    pointsCount,
    slope: sample?.slope ?? null,
    yMean: sample ? Number(sample.meanY.toFixed(2)) : null,
    yLast: sample?.lastY != null ? Number(sample.lastY.toFixed(2)) : null,
    notes,
    confidenceReasons: reasons,
    legendMatch: args.legendMatch ?? null,
    ambiguous: !!args.ambiguous,
    candidate: !!args.candidate,
    crossingIndex: args.crossingIndex ?? null,
    panelId: args.panelId ?? null
  };
}
function detectPanelByColors(width, height, image, searchArea, predicate, opts) {
  const minCount = opts?.minCount ?? 30;
  const padY = opts?.padY ?? 12;
  const padX = opts?.padX ?? 8;
  const maxHeightRatio = opts?.maxHeightRatio ?? 0.75;
  const minHeight = opts?.minHeight ?? 18;
  let minY = height, maxY = 0, minX = width, maxX = 0, count = 0;
  for (let y = searchArea.y; y < searchArea.y + searchArea.height; y += 2) {
    for (let x = searchArea.x; x < searchArea.x + searchArea.width; x += 2) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (predicate(rgb)) {
        count++;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (count < minCount) return null;
  const ay = clamp(minY - padY, 0, height - 10);
  const by = clamp(maxY + padY, ay + 10, height - 1);
  const ax = clamp(minX - padX, 0, width - 10);
  const bx = clamp(maxX + padX, ax + 10, width - 1);
  const area = { x: ax, y: ay, width: bx - ax, height: by - ay };
  if (area.height > searchArea.height * maxHeightRatio) return null;
  if (area.height < minHeight) return null;
  return area;
}
function emptyLineSample() {
  return { points: [], minX: 0, maxX: 0, meanY: 0, lastY: null, slope: null, continuity: 0, colorSample: null, verticalSpread: 0 };
}
function isFlatPriceLikeLine(sample, area) {
  if (sample.points.length < 20) return false;
  const rightEdgeGap = area.x + area.width - sample.maxX;
  if (rightEdgeGap > Math.max(6, area.width * 0.02)) return false;
  const minSpan = Math.max(80, area.width * 0.18);
  const med = median2(sample.points.map((p) => p.y));
  const inliers = sample.points.filter((p) => Math.abs(p.y - med) <= 1.5);
  if (inliers.length < 20) return false;
  if (inliers.length / sample.points.length < 0.6) return false;
  const inlierSpan = inliers[inliers.length - 1].x - inliers[0].x;
  return inlierSpan >= minSpan;
}
function hasPanelLineGeometry(sample, panel) {
  if (sample.points.length < 10) return false;
  if (sample.continuity < 30) return false;
  const span = sample.points.length >= 2 ? sample.maxX - sample.minX : 0;
  return span >= panel.width * 0.25;
}
function detectRsiPanelArea(width, height, image, mainArea, matchers) {
  const yStart = mainArea.y + mainArea.height + 4;
  if (yStart >= height - 18) return null;
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 4) };
  const area = detectPanelByColors(width, height, image, search, (rgb) => matchers.rsi(rgb) || matchers.rsiOb(rgb) || matchers.rsiOs(rgb), { minCount: 25, maxHeightRatio: 0.7, minHeight: 56 });
  if (area) return area;
  return null;
}
function detectMacdPanelArea(width, height, image, mainArea, matchers, rsiArea) {
  const yStart = Math.min(height - 20, rsiArea ? rsiArea.y + rsiArea.height + 4 : mainArea.y + Math.floor(mainArea.height * 0.65));
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 5) };
  return detectPanelByColors(width, height, image, search, (rgb) => matchers.macdLine(rgb) || matchers.macdSignal(rgb) || matchers.macdHistUp(rgb) || matchers.macdHistDown(rgb), { minCount: 25, maxHeightRatio: 0.7, minHeight: 56 });
}
function detectStochPanelArea(width, height, image, mainArea, matchers, occupied) {
  const lowestOccupiedBottom = occupied.reduce((m, a) => Math.max(m, a.y + a.height), mainArea.y + Math.floor(mainArea.height * 0.65));
  const yStart = Math.min(height - 20, lowestOccupiedBottom + 4);
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 5) };
  return detectPanelByColors(width, height, image, search, (rgb) => matchers.stochK(rgb) || matchers.stochD(rgb), { minCount: 20, maxHeightRatio: 0.7, minHeight: 56 });
}
function detectVolumePanelArea(width, height, image, mainArea, matchers, occupied = []) {
  const occupiedBottom = occupied.reduce((m, a) => Math.max(m, a.y + a.height), mainArea.y + mainArea.height);
  const yStart = occupiedBottom + 4;
  if (yStart >= height - 18) return null;
  const search = { x: mainArea.x, y: yStart, width: mainArea.width, height: Math.max(20, height - yStart - 4) };
  const area = detectPanelByColors(width, height, image, search, (rgb) => {
    if (!(matchers.volumeUp(rgb) || matchers.volumeDown(rgb))) return false;
    const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    return hsv.s > 0.25 && hsv.v > 0.2;
  }, { minCount: 40, maxHeightRatio: 0.6, padY: 4, minHeight: 56 });
  if (!area) return null;
  if (area.width < mainArea.width * 0.25) return null;
  return area;
}
function buildPanels(mainArea, rsiArea, macdArea, stochArea, volumeArea) {
  const panels = [{ kind: "price", area: mainArea, confidence: 0.9 }];
  if (rsiArea) panels.push({ kind: "rsi", area: rsiArea, confidence: 0.75 });
  if (macdArea) panels.push({ kind: "macd", area: macdArea, confidence: 0.7 });
  if (stochArea) panels.push({ kind: "stochastic", area: stochArea, confidence: 0.7 });
  if (volumeArea) panels.push({ kind: "volume", area: volumeArea, confidence: 0.65 });
  return panels;
}
function detectLegendSwatches(width, height, image, mainArea, palette) {
  const yStart = clamp(mainArea.y - Math.round(mainArea.height * 0.06), 0, height - 10);
  const yEnd = clamp(mainArea.y + Math.round(mainArea.height * 0.18), yStart + 10, height - 1);
  const xStart = mainArea.x;
  const xEnd = Math.min(width - 1, mainArea.x + mainArea.width);
  const mask = new Uint8Array(width * height);
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      const isNeutral = hsv.s < 0.18 || hsv.v < 0.2;
      if (isNeutral) continue;
      mask[y * width + x] = 1;
    }
  }
  const swatches = [];
  const visited = new Uint8Array(width * height);
  for (let y = yStart; y <= yEnd; y++) {
    for (let x = xStart; x <= xEnd; x++) {
      const idx = y * width + x;
      if (!mask[idx] || visited[idx]) continue;
      const q = [idx];
      visited[idx] = 1;
      let minX = x, maxX = x, minY = y, maxY = y;
      let count = 0;
      const colors = [];
      while (q.length > 0 && count < 2e3) {
        const cur = q.pop();
        const cy = Math.floor(cur / width);
        const cx = cur % width;
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        const off = cur * 4;
        colors.push({ r: image[off], g: image[off + 1], b: image[off + 2] });
        const neighbors = [cur - 1, cur + 1, cur - width, cur + width];
        for (const n of neighbors) {
          if (n < 0 || n >= width * height) continue;
          const ny = Math.floor(n / width);
          const nx = n % width;
          if (nx < xStart || nx > xEnd || ny < yStart || ny > yEnd) continue;
          if (visited[n] || !mask[n]) continue;
          const noff = n * 4;
          const nrgb = { r: image[noff], g: image[noff + 1], b: image[noff + 2] };
          const crgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
          if (colorDistance(nrgb, crgb) > 60) continue;
          visited[n] = 1;
          q.push(n);
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (count < 8) continue;
      if (w > mainArea.width * 0.45) continue;
      if (h > Math.max(30, mainArea.height * 0.12)) continue;
      if (w < 4 && h < 4) continue;
      const avg = averageColor(colors);
      if (!avg) continue;
      const hsv = rgbToHsv(avg.r, avg.g, avg.b);
      if (hsv.s < 0.2 || hsv.v < 0.25) continue;
      swatches.push({ color: avg, hex: rgbToHex(avg) || "#FFFFFF", x: minX, y: minY, width: w, height: h, pixelCount: count });
    }
  }
  const filtered = [];
  for (const s of swatches.sort((a, b) => b.pixelCount - a.pixelCount)) {
    if (filtered.some((f) => Math.abs(f.x - s.x) < 10 && Math.abs(f.y - s.y) < 10 && colorDistance(f.color, s.color) < 30)) continue;
    filtered.push(s);
  }
  return filtered.slice(0, 12);
}
function indicatorFromColor(rgb, palette) {
  const matchers = buildMatchers(palette);
  const tests = [
    ["EMA20", matchers.ema20],
    ["EMA50", matchers.ema50],
    ["EMA100", matchers.ema100],
    ["EMA200", matchers.ema200],
    ["BB_UPPER", matchers.bb],
    ["RSI", matchers.rsi],
    ["MACD", matchers.macdLine],
    ["STOCH", matchers.stochK],
    ["VWAP", matchers.vwap]
  ];
  for (const [name, fn] of tests) {
    if (fn(rgb)) return name;
  }
  const candidates = [
    ["EMA20", palette.ema20],
    ["EMA50", palette.ema50],
    ["EMA100", palette.ema100],
    ["EMA200", palette.ema200],
    ["BB_UPPER", palette.bb],
    ["RSI", palette.rsi],
    ["MACD", palette.macdLine],
    ["STOCH", palette.stochK],
    ["VWAP", palette.vwap]
  ];
  let best = "UNKNOWN";
  let bestDist = Infinity;
  for (const [name, c] of candidates) {
    const d = colorDistance(rgb, c);
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return bestDist <= 140 ? best : "UNKNOWN";
}
function parseLegendTextToIndicator(text) {
  const t = text.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").trim();
  if (!t) return null;
  if (/\bema\s*20\b|\bema20\b|\bmm\s*20\b/.test(t)) return "EMA20";
  if (/\bema\s*50\b|\bema50\b|\bmm\s*50\b/.test(t)) return "EMA50";
  if (/\bema\s*100\b|\bema100\b|\bmm\s*100\b/.test(t)) return "EMA100";
  if (/\bema\s*200\b|\bema200\b|\bmm\s*200\b/.test(t)) return "EMA200";
  if (/\bbollinger\b|\bbb\b|\bbandas?\b/.test(t)) return "BB_UPPER";
  if (/\brsi\b/.test(t)) return "RSI";
  if (/\bmacd\b/.test(t)) return "MACD";
  if (/\bstoch\b|\bestoc/.test(t)) return "STOCH";
  if (/\bvwap\b/.test(t)) return "VWAP";
  if (/\bvol(ume)?\b/.test(t)) return "VOLUME";
  return null;
}
function buildLegendMap(width, height, image, mainArea, palette, options) {
  const notes = [];
  const entries = [];
  const swatches = detectLegendSwatches(width, height, image, mainArea, palette);
  for (const sw of swatches) {
    const ind = indicatorFromColor(sw.color, palette);
    entries.push({
      text: ind !== "UNKNOWN" ? ind : "swatch",
      indicator: ind,
      color: sw.hex,
      confidence: ind !== "UNKNOWN" ? 58 : 25,
      source: "color_swatch",
      area: { x: sw.x, y: sw.y, width: sw.width, height: sw.height }
    });
  }
  for (const hint of options?.legendHints ?? []) {
    entries.push({ ...hint, source: hint.source ?? "manual" });
  }
  const ocrTexts = options?.legendOcrTexts ?? [];
  for (const t of ocrTexts) {
    const ind = parseLegendTextToIndicator(t.text);
    if (!ind) continue;
    let nearest = null;
    let bestDist = Infinity;
    for (const sw of swatches) {
      const cx = sw.x + sw.width / 2;
      const cy = sw.y + sw.height / 2;
      const tx = t.x + t.width / 2;
      const ty = t.y + t.height / 2;
      const d = Math.hypot(cx - tx, cy - ty);
      if (d < bestDist) {
        bestDist = d;
        nearest = sw;
      }
    }
    entries.push({
      text: t.text,
      indicator: ind,
      color: nearest?.hex ?? null,
      confidence: nearest && bestDist < 120 ? 85 : 65,
      source: "ocr",
      area: { x: t.x, y: t.y, width: t.width, height: t.height }
    });
  }
  const byIndicator = /* @__PURE__ */ new Map();
  for (const e of entries) {
    const key = e.indicator;
    const prev = byIndicator.get(key);
    if (!prev || e.confidence > prev.confidence || e.source === "ocr" && prev.source !== "ocr") {
      byIndicator.set(key, e);
    }
  }
  const deduped = Array.from(byIndicator.values()).filter((e) => e.indicator !== "UNKNOWN" || e.source !== "color_swatch");
  if (swatches.length > 0) notes.push(`${swatches.length} swatch(es) de cor detectado(s) na faixa de legenda.`);
  if (ocrTexts.length > 0) notes.push(`${ocrTexts.length} texto(s) OCR recebidos para mapeamento de legenda.`);
  if (deduped.some((e) => e.source === "ocr")) notes.push("Legenda textual (OCR) usada com prioridade para associa\xC3\xA7\xC3\xA3o cor-indicador.");
  if (deduped.length === 0) notes.push("Nenhuma legenda detectada; reconhecimento usar\xC3\xA1 cor+posi\xC3\xA7\xC3\xA3o+continuidade.");
  return { detected: deduped.length > 0, entries: deduped, notes };
}
function legendMatchFor(indicator, legend) {
  const candidates = [indicator];
  if (indicator.startsWith("BB_")) candidates.push("BB_UPPER");
  if (indicator === "RSI_OB" || indicator === "RSI_OS") candidates.push("RSI");
  if (indicator === "MACD_LINE" || indicator === "MACD_SIGNAL" || indicator === "MACD_HIST") candidates.push("MACD");
  if (indicator === "STOCH_K" || indicator === "STOCH_D" || indicator === "STOCH_OB" || indicator === "STOCH_OS") candidates.push("STOCH");
  for (const c of candidates) {
    const e = legend.entries.find((x) => String(x.indicator) === c);
    if (e) return { matched: true, text: e.text, source: e.source, confidence: e.confidence };
  }
  return { matched: false };
}
function detectTheme(width, height, image, area) {
  let sum = 0;
  let n = 0;
  const step = 4;
  for (let y = area.y; y < area.y + area.height; y += step) {
    for (let x = area.x; x < area.x + area.width; x += step) {
      const off = (y * width + x) * 4;
      const luma = 0.2126 * image[off] + 0.7152 * image[off + 1] + 0.0722 * image[off + 2];
      sum += luma;
      n++;
    }
  }
  const avg = n ? sum / n : 0;
  return avg > 140 ? "light" : "dark";
}
function detectPlatform(width, height, image, mainArea) {
  const theme = detectTheme(width, height, image, mainArea);
  const scores = {};
  const platforms = ["iq_option", "tradingview_dark", "tradingview_light", "mt4_mt5", "binance", "generic"];
  for (const p of platforms) {
    const pal = PALETTES[p];
    let score = 0;
    if (pal.theme === theme) score += 20;
    else score -= 10;
    const matchers = buildMatchers(pal);
    const keys = ["ema20", "ema50", "ema100", "bb", "rsi"];
    const stepX = Math.max(2, Math.floor(mainArea.width / 120));
    const stepY = Math.max(2, Math.floor(mainArea.height / 70));
    const belowY = Math.min(height - 4, mainArea.y + mainArea.height + 4);
    for (const k of keys) {
      const fn = matchers[k];
      const area = k === "rsi" && belowY < height - 8 ? { x: mainArea.x, y: belowY, width: mainArea.width, height: height - belowY - 1 } : mainArea;
      let hits = 0;
      for (let y = area.y; y < area.y + area.height; y += stepY) {
        for (let x = area.x; x < area.x + area.width; x += stepX) {
          const off = (y * width + x) * 4;
          const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
          if (fn(rgb)) hits++;
        }
      }
      score += Math.min(18, hits);
    }
    scores[p] = score;
  }
  const iq = scores["iq_option"] ?? 0;
  const tvd = scores["tradingview_dark"] ?? 0;
  const bin = scores["binance"] ?? 0;
  let best = "unknown";
  let bestScore = -Infinity;
  for (const p of platforms) {
    if (scores[p] > bestScore) {
      bestScore = scores[p];
      best = p;
    }
  }
  if (bestScore < 35) return { detected: "unknown", scores, theme };
  if (best === "generic" && (iq > 40 || tvd > 40 || bin > 40)) {
    best = iq >= tvd && iq >= bin ? "iq_option" : tvd >= bin ? "tradingview_dark" : "binance";
  }
  if (best === "tradingview_light" && theme === "dark") best = tvd >= iq ? "tradingview_dark" : "iq_option";
  if (best === "tradingview_dark" && theme === "light") best = "tradingview_light";
  return { detected: best, scores, theme };
}
function detectGridPattern(width, height, image, area) {
  let horizontalRuns = 0;
  let verticalRuns = 0;
  const stepY = Math.max(2, Math.floor(area.height / 60));
  const stepX = Math.max(2, Math.floor(area.width / 60));
  for (let y = area.y; y < area.y + area.height; y += stepY) {
    let run = 0;
    let maxRun = 0;
    for (let x = area.x; x < area.x + area.width; x++) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (isWhiteish(rgb) || isGrayish(rgb)) {
        run++;
        maxRun = Math.max(maxRun, run);
      } else run = 0;
    }
    if (maxRun > area.width * 0.55) horizontalRuns++;
  }
  for (let x = area.x; x < area.x + area.width; x += stepX) {
    let run = 0;
    let maxRun = 0;
    for (let y = area.y; y < area.y + area.height; y++) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (isWhiteish(rgb) || isGrayish(rgb)) {
        run++;
        maxRun = Math.max(maxRun, run);
      } else run = 0;
    }
    if (maxRun > area.height * 0.55) verticalRuns++;
  }
  const score = horizontalRuns * 2 + verticalRuns;
  const isGridLike = horizontalRuns >= 3 || score >= 6;
  const reason = isGridLike ? `Padr\xC3\xA3o de grade detectado (linhas horizontais longas=${horizontalRuns}, verticais=${verticalRuns}).` : `Sem padr\xC3\xA3o forte de grade (h=${horizontalRuns}, v=${verticalRuns}).`;
  return { isGridLike, score, reason };
}
function isSingleLinePattern(sample, area) {
  const spreadOk = sample.verticalSpread <= Math.max(3, area.height * 0.015);
  const pointsOk = sample.points.length >= 20;
  const continuityOk = sample.continuity >= 40;
  const ok = spreadOk && pointsOk && continuityOk;
  return {
    ok,
    reason: ok ? `Padr\xC3\xA3o de linha \xC3\xBAnica (spread vertical ${sample.verticalSpread.toFixed(1)}px, continuidade ${sample.continuity.toFixed(0)}%).` : `Padr\xC3\xA3o n\xC3\xA3o confirmado como linha \xC3\xBAnica (spread ${sample.verticalSpread.toFixed(1)}px, continuidade ${sample.continuity.toFixed(0)}%, pontos ${sample.points.length}).`
  };
}
function detectCrossWithWindow(a, b, windowSize = 8) {
  if (!a || !b || a.points.length < 10 || b.points.length < 10) {
    return { cross: null, index: null, confidence: 0, reason: "Pontos insuficientes para validar cruzamento." };
  }
  const mapB = /* @__PURE__ */ new Map();
  for (const p of b.points) mapB.set(p.x, p.y);
  const diffs = [];
  for (let i = 0; i < a.points.length; i++) {
    const p = a.points[i];
    let yb = mapB.get(p.x);
    if (yb === void 0) {
      let best = null;
      for (const pb of b.points) {
        if (!best || Math.abs(pb.x - p.x) < Math.abs(best.x - p.x)) best = pb;
      }
      if (best && Math.abs(best.x - p.x) <= 3) yb = best.y;
    }
    if (yb !== void 0) diffs.push({ x: p.x, d: p.y - yb, idx: i });
  }
  if (diffs.length < windowSize * 2) return { cross: null, index: null, confidence: 0, reason: "Sobreposi\xC3\xA7\xC3\xA3o insuficiente entre linhas para cruzamento." };
  const minPersist = Math.max(3, Math.floor(windowSize / 2));
  for (let i = minPersist; i < diffs.length - minPersist; i++) {
    const prevWindow = diffs.slice(Math.max(0, i - windowSize), i);
    const nextWindow = diffs.slice(i, Math.min(diffs.length, i + windowSize));
    const prevAvg = prevWindow.reduce((s, p) => s + p.d, 0) / prevWindow.length;
    const nextAvg = nextWindow.reduce((s, p) => s + p.d, 0) / nextWindow.length;
    const prevNeg = prevWindow.filter((p) => p.d < -0.5).length;
    const prevPos = prevWindow.filter((p) => p.d > 0.5).length;
    const nextNeg = nextWindow.filter((p) => p.d < -0.5).length;
    const nextPos = nextWindow.filter((p) => p.d > 0.5).length;
    if (prevAvg >= 0 && nextAvg < -0.5 && prevPos >= minPersist && nextNeg >= minPersist) {
      const confidence = clamp(Math.round(55 + Math.min(prevPos, nextNeg) * 5), 0, 95);
      return { cross: "bullish", index: diffs[i].x, confidence, reason: `Cruzamento bullish confirmado em janela temporal (prevAvg=${prevAvg.toFixed(2)}, nextAvg=${nextAvg.toFixed(2)}, persist\xC3\xAAncia=${minPersist}+).` };
    }
    if (prevAvg <= 0 && nextAvg > 0.5 && prevNeg >= minPersist && nextPos >= minPersist) {
      const confidence = clamp(Math.round(55 + Math.min(prevNeg, nextPos) * 5), 0, 95);
      return { cross: "bearish", index: diffs[i].x, confidence, reason: `Cruzamento bearish confirmado em janela temporal (prevAvg=${prevAvg.toFixed(2)}, nextAvg=${nextAvg.toFixed(2)}, persist\xC3\xAAncia=${minPersist}+).` };
    }
  }
  const last = diffs[diffs.length - 1];
  return { cross: "none", index: null, confidence: 60, reason: `Sem cruzamento persistente na janela analisada (\xC3\xBAltimo delta=${last?.d.toFixed(2) ?? "N/D"}).` };
}
function detectVolumeBars(width, height, image, area, matchers) {
  let up = 0;
  let down = 0;
  const xStep = 2;
  const colTotals = [];
  for (let x = area.x; x < area.x + area.width; x += xStep) {
    let col = 0;
    for (let y = area.y; y < area.y + area.height; y += 2) {
      const off = (y * width + x) * 4;
      const rgb = { r: image[off], g: image[off + 1], b: image[off + 2] };
      if (matchers.volumeUp(rgb)) {
        up++;
        col++;
      } else if (matchers.volumeDown(rgb)) {
        down++;
        col++;
      }
    }
    if (col > 0) colTotals.push(col);
  }
  const bars = Math.round((up + down) / Math.max(1, area.height / 4));
  let dominant = "unknown";
  if (up + down < 20) dominant = "unknown";
  else if (up > down * 1.3) dominant = "green";
  else if (down > up * 1.3) dominant = "red";
  else dominant = "mixed";
  let increasing = null;
  if (colTotals.length >= 8) {
    const first = colTotals.slice(0, Math.floor(colTotals.length / 2)).reduce((a, b) => a + b, 0);
    const second = colTotals.slice(Math.floor(colTotals.length / 2)).reduce((a, b) => a + b, 0);
    if (second > first * 1.2) increasing = true;
    else if (second < first * 0.8) increasing = false;
    else increasing = false;
  }
  const status = bars >= 10 ? "IDENTIFICADO" : bars >= 4 ? "PARCIAL" : "NAO_IDENTIFICADO";
  const notes = [];
  notes.push(`Barras de volume detectadas (aprox.): ${bars}.`);
  notes.push(`Domin\xC3\xA2ncia: ${dominant}.`);
  if (increasing !== null) notes.push(`Tend\xC3\xAAncia de volume: ${increasing ? "aumentando" : "est\xC3\xA1vel/caindo"}.`);
  return { bars, dominant, increasing, status, notes };
}
function detectMacdVisual(width, height, image, area, matchers) {
  const macdMask = makeMask(width, height, image, (rgb) => matchers.macdLine(rgb), area);
  const sigMask = makeMask(width, height, image, (rgb) => matchers.macdSignal(rgb), area);
  const histUpMask = makeMask(width, height, image, (rgb) => matchers.macdHistUp(rgb), area);
  const histDownMask = makeMask(width, height, image, (rgb) => matchers.macdHistDown(rgb), area);
  const macdSample = sampleLineFromMask(macdMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.2)) });
  const sigSample = sampleLineFromMask(sigMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.2)) });
  const cross = detectCrossWithWindow(macdSample.points.length ? macdSample : null, sigSample.points.length ? sigSample : null, 6);
  let histUp = 0, histDown = 0;
  for (let y = area.y; y < area.y + area.height; y += 2) {
    for (let x = area.x; x < area.x + area.width; x += 2) {
      const idx = y * width + x;
      if (histUpMask[idx]) histUp++;
      if (histDownMask[idx]) histDown++;
    }
  }
  const histTotal = histUp + histDown;
  const histogramDetected = histTotal > 20;
  let histDirection = "unknown";
  if (histogramDetected) {
    const mid = area.x + Math.floor(area.width / 2);
    let left = 0, right = 0;
    for (let y = area.y; y < area.y + area.height; y += 2) {
      for (let x = area.x; x < area.x + area.width; x += 2) {
        const idx = y * width + x;
        if (!(histUpMask[idx] || histDownMask[idx])) continue;
        if (x < mid) left++;
        else right++;
      }
    }
    if (right > left * 1.2) histDirection = "increasing";
    else if (right < left * 0.8) histDirection = "decreasing";
    else histDirection = "flat";
  }
  const lineDetected = macdSample.points.length >= 10;
  const signalDetected = sigSample.points.length >= 10;
  const detected = lineDetected || signalDetected || histogramDetected;
  let status = "NAO_IDENTIFICADO";
  if (lineDetected && signalDetected || lineDetected && histogramDetected || signalDetected && histogramDetected) status = "IDENTIFICADO";
  else if (detected) status = "PARCIAL";
  const notes = [];
  if (lineDetected) notes.push(`Linha MACD detectada (${macdSample.points.length} pts, cont. ${macdSample.continuity.toFixed(0)}%).`);
  if (signalDetected) notes.push(`Linha de sinal detectada (${sigSample.points.length} pts, cont. ${sigSample.continuity.toFixed(0)}%).`);
  if (histogramDetected) notes.push(`Histograma detectado (up=${histUp}, down=${histDown}, dire\xC3\xA7\xC3\xA3o ${histDirection}).`);
  if (!detected) notes.push("MACD n\xC3\xA3o identificado visualmente no painel.");
  return { detected, lineDetected, signalDetected, histogramDetected, histogramDirection: histDirection, crossover: cross.cross, status, notes };
}
function detectStochasticVisual(width, height, image, area, matchers) {
  const kMask = makeMask(width, height, image, (rgb) => matchers.stochK(rgb), area);
  const dMask = makeMask(width, height, image, (rgb) => matchers.stochD(rgb), area);
  const obMask = makeMask(width, height, image, (rgb) => matchers.rsiOb(rgb), area);
  const osMask = makeMask(width, height, image, (rgb) => matchers.rsiOs(rgb), area);
  const kSample = sampleLineFromMask(kMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.25)) });
  const dSample = sampleLineFromMask(dMask, width, height, area, { maxJump: Math.max(10, Math.round(area.height * 0.25)) });
  const obSample = sampleLineFromMask(obMask, width, height, area, { maxJump: 6 });
  const osSample = sampleLineFromMask(osMask, width, height, area, { maxJump: 6 });
  const kDetected = kSample.points.length >= 10;
  const dDetected = dSample.points.length >= 10;
  const detected = kDetected || dDetected;
  let position = "unknown";
  const yLast = kSample.points[kSample.points.length - 1]?.y;
  const obY = obSample.points.length >= 8 ? obSample.meanY : null;
  const osY = osSample.points.length >= 8 ? osSample.meanY : null;
  if (yLast != null && obY != null && osY != null) {
    const range = Math.max(1, osY - obY);
    const near = range * 0.12;
    if (yLast < obY - near) position = "above_80";
    else if (Math.abs(yLast - obY) <= near) position = "near_80";
    else if (yLast > osY + near) position = "below_20";
    else if (Math.abs(yLast - osY) <= near) position = "near_20";
    else position = "between";
  }
  const cross = detectCrossWithWindow(kDetected ? kSample : null, dDetected ? dSample : null, 6);
  let status = "NAO_IDENTIFICADO";
  if (kDetected && dDetected) status = "IDENTIFICADO";
  else if (detected) status = "PARCIAL";
  const notes = [];
  if (kDetected) notes.push(`%K detectado (${kSample.points.length} pts).`);
  if (dDetected) notes.push(`%D detectado (${dSample.points.length} pts).`);
  if (!detected) notes.push("Estoc\xC3\xA1stico n\xC3\xA3o identificado visualmente.");
  if (position !== "unknown") notes.push(`Posi\xC3\xA7\xC3\xA3o visual aproximada: ${position}.`);
  return { detected, kDetected, dDetected, position, crossover: cross.cross, status, notes };
}
function detectVwapVisual(width, height, image, mainArea, matchers, extraction) {
  const mask = makeMask(width, height, image, (rgb) => matchers.vwap(rgb), mainArea);
  const sample = sampleLineFromMask(mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.05)) });
  const detected = sample.points.length >= 12 && sample.continuity >= 18;
  const status = detected && sample.continuity >= 35 ? "IDENTIFICADO" : detected ? "PARCIAL" : "NAO_IDENTIFICADO";
  const slope = slopeLabel(sample.slope);
  let priceAbove = null;
  const lastCandle = extraction.candles[extraction.candles.length - 1];
  if (lastCandle && sample.lastY != null) {
    const lastCloseY = yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea);
    priceAbove = lastCloseY < sample.lastY;
  }
  const notes = [];
  if (detected) notes.push(`VWAP detectado (${sample.points.length} pts, cont. ${sample.continuity.toFixed(0)}%).`);
  else notes.push("VWAP n\xC3\xA3o identificado visualmente.");
  return { detected, slope, priceAbove, status, notes };
}
function detectCross(a, b) {
  const r = detectCrossWithWindow(a, b, 8);
  return { cross: r.cross, index: r.index };
}
function recognizeVisualIndicatorsFromPixels(width, height, data, extraction, options) {
  const mode = options?.mode ?? "hybrid";
  const requestedPlatform = options?.platform ?? "auto";
  const earlyPlatform = requestedPlatform === "auto" ? "iq_option" : requestedPlatform;
  if (!extraction || !extraction.ok || !Array.isArray(extraction.candles) || extraction.candles.length === 0) {
    const reason = extraction?.visionMeta?.rejectedReason || extraction?.qualityIssues?.[0] || "Nenhum candle v\xE1lido extra\xEDdo da imagem.";
    const base = unavailableRecognition(`Reconhecimento de indicadores n\xE3o aplicado: ${reason}`, earlyPlatform, mode);
    return { ...base, notes: [`Extra\xE7\xE3o rejeitada: ${reason}`] };
  }
  const mainArea = extraction.chartArea ?? { x: Math.round(width * 0.04), y: Math.round(height * 0.1), width: Math.round(width * 0.9), height: Math.round(height * 0.72) };
  const auto = detectPlatform(width, height, data, mainArea);
  const platformUsed = requestedPlatform === "auto" ? auto.detected !== "unknown" ? auto.detected : "iq_option" : requestedPlatform;
  const platformAutoDetected = requestedPlatform === "auto";
  const palette = PALETTES[platformUsed];
  const matchers = buildMatchers(palette);
  const legend = buildLegendMap(width, height, data, mainArea, palette, options);
  const belowChartY = clamp(mainArea.y + mainArea.height + 4, 0, Math.max(0, height - 24));
  const fallbackRsiHeight = Math.max(10, Math.min(Math.floor(height * 0.22), height - belowChartY));
  const rsiAreaDetected = detectRsiPanelArea(width, height, data, mainArea, matchers);
  const rsiArea = rsiAreaDetected ?? {
    x: mainArea.x,
    y: belowChartY,
    width: mainArea.width,
    height: fallbackRsiHeight
  };
  const macdArea = detectMacdPanelArea(width, height, data, mainArea, matchers, rsiArea);
  const stochArea = detectStochPanelArea(width, height, data, mainArea, matchers, [rsiArea, ...macdArea ? [macdArea] : []].filter(Boolean));
  const volumeArea = detectVolumePanelArea(width, height, data, mainArea, matchers, [rsiArea, ...macdArea ? [macdArea] : [], ...stochArea ? [stochArea] : []].filter(Boolean));
  const panels = buildPanels(mainArea, rsiArea, macdArea, stochArea, volumeArea);
  const warnings = [];
  const notes = [];
  notes.push("Reconhecimento baseado em cor + posi\xC3\xA7\xC3\xA3o + continuidade + geometria (e legenda quando dispon\xC3\xADvel).");
  if (platformAutoDetected) notes.push(`Plataforma detectada automaticamente: ${palette.label}${auto.detected === "unknown" ? " (fallback IQ Option por baixa confian\xC3\xA7a)" : ""}.`);
  else notes.push(`Plataforma selecionada manualmente: ${palette.label}.`);
  notes.push(`Tema detectado: ${auto.theme}.`);
  if (legend.detected) notes.push("Legenda detectada: associa\xC3\xA7\xC3\xA3o cor+legenda aplicada com prioridade.");
  else notes.push("Sem legenda textual confirmada: usando heur\xC3\xADstica de cor/posi\xC3\xA7\xC3\xA3o.");
  const ema20Mask = makeMask(width, height, data, (rgb) => matchers.ema20(rgb), mainArea);
  const ema50Mask = makeMask(width, height, data, (rgb) => matchers.ema50(rgb), mainArea);
  const ema100Mask = makeMask(width, height, data, (rgb) => matchers.ema100(rgb), mainArea);
  const ema200Mask = makeMask(width, height, data, (rgb) => matchers.ema200(rgb), mainArea);
  const rawEma20Sample = sampleLineFromMaskWithColor(data, ema20Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const rawEma50Sample = sampleLineFromMaskWithColor(data, ema50Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const rawEma100Sample = sampleLineFromMaskWithColor(data, ema100Mask, width, height, mainArea, { maxJump: Math.max(14, Math.round(mainArea.height * 0.06)) });
  const ema20Sample = isFlatPriceLikeLine(rawEma20Sample, mainArea) ? emptyLineSample() : rawEma20Sample;
  const ema50Sample = isFlatPriceLikeLine(rawEma50Sample, mainArea) ? emptyLineSample() : rawEma50Sample;
  const ema100Sample = isFlatPriceLikeLine(rawEma100Sample, mainArea) ? emptyLineSample() : rawEma100Sample;
  const ema200Sample = sampleLineFromMaskWithColor(data, ema200Mask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.04)), minPixelsPerColumn: 1 });
  const grid = detectGridPattern(width, height, data, mainArea);
  const ema200Single = isSingleLinePattern(ema200Sample, mainArea);
  const ema200Ambiguous = !ema200Single.ok || grid.isGridLike && ema200Sample.continuity < 75;
  const ema200Candidate = ema200Ambiguous && ema200Sample.points.length >= 20 && ema200Sample.continuity >= 25 && ema200Sample.verticalSpread <= Math.max(4, mainArea.height * 0.02);
  if (grid.isGridLike) warnings.push(`EMA200: ${grid.reason}`);
  if (ema200Sample.points.length > 0) notes.push(`EMA200: ${ema200Single.reason}`);
  const bbMask = makeMask(width, height, data, (rgb) => matchers.bb(rgb), mainArea);
  const bbGrayMask = makeMask(width, height, data, (rgb) => matchers.bbMiddle(rgb), mainArea);
  const bbBands = splitMaskByHorizontalBands(bbMask, width, height, mainArea, 4);
  let upperBand = null;
  let lowerBand = null;
  if (bbBands.length >= 2) {
    const sortedByStrength = [...bbBands].sort((a, b) => b.pixelCount - a.pixelCount).slice(0, 3);
    const sortedByPos = [...sortedByStrength].sort((a, b) => a.yMin - b.yMin);
    upperBand = { yMin: sortedByPos[0].yMin, yMax: sortedByPos[0].yMax };
    lowerBand = { yMin: sortedByPos[sortedByPos.length - 1].yMin, yMax: sortedByPos[sortedByPos.length - 1].yMax };
  } else if (bbBands.length === 1) {
    upperBand = { yMin: bbBands[0].yMin, yMax: bbBands[0].yMax };
  }
  const bbUpperSample = upperBand ? sampleLineFromMaskWithColor(data, bbMask, width, height, mainArea, { band: upperBand, maxJump: 10 }) : null;
  const bbLowerSample = lowerBand ? sampleLineFromMaskWithColor(data, bbMask, width, height, mainArea, { band: lowerBand, maxJump: 10 }) : null;
  const middleBandArea = upperBand && lowerBand ? { yMin: upperBand.yMax + 2, yMax: Math.max(upperBand.yMax + 3, lowerBand.yMin - 2) } : void 0;
  const bbMiddleSample = sampleLineFromMaskWithColor(data, bbGrayMask, width, height, mainArea, { band: middleBandArea, maxJump: 10, minPixelsPerColumn: 1 });
  const rsiMask = makeMask(width, height, data, (rgb) => matchers.rsi(rgb), rsiArea);
  const rsiObMask = makeMask(width, height, data, (rgb) => matchers.rsiOb(rgb), rsiArea);
  const rsiOsMask = makeMask(width, height, data, (rgb) => matchers.rsiOs(rgb), rsiArea);
  const rsiSample = sampleLineFromMaskWithColor(data, rsiMask, width, height, rsiArea, { maxJump: Math.max(10, Math.round(rsiArea.height * 0.25)), minPixelsPerColumn: 1 });
  const rsiObSample = sampleLineFromMaskWithColor(data, rsiObMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 });
  const rsiOsSample = sampleLineFromMaskWithColor(data, rsiOsMask, width, height, rsiArea, { maxJump: 6, minPixelsPerColumn: 1 });
  const indicators = [];
  indicators.push(buildIndicatorLine({
    name: "EMA 20",
    indicator: "EMA20",
    expectedColor: rgbToHex(palette.ema20) || "#FFD700",
    detectedColor: rgbToHex(ema20Sample.colorSample),
    region: "main_chart",
    sample: ema20Sample.points.length ? ema20Sample : null,
    extraNotes: ["Cor alvo EMA20 + linha cont\xC3\xADnua no gr\xC3\xA1fico principal."],
    legendMatch: legendMatchFor("EMA20", legend),
    inExpectedPanel: true
  }));
  indicators.push(buildIndicatorLine({
    name: "EMA 50",
    indicator: "EMA50",
    expectedColor: rgbToHex(palette.ema50) || "#00BFFF",
    detectedColor: rgbToHex(ema50Sample.colorSample),
    region: "main_chart",
    sample: ema50Sample.points.length ? ema50Sample : null,
    extraNotes: ["Cor alvo EMA50 + linha cont\xC3\xADnua no gr\xC3\xA1fico principal."],
    legendMatch: legendMatchFor("EMA50", legend),
    inExpectedPanel: true
  }));
  indicators.push(buildIndicatorLine({
    name: "EMA 100",
    indicator: "EMA100",
    expectedColor: rgbToHex(palette.ema100) || "#FF8C00",
    detectedColor: rgbToHex(ema100Sample.colorSample),
    region: "main_chart",
    sample: ema100Sample.points.length ? ema100Sample : null,
    extraNotes: ["Cor alvo EMA100 + linha cont\xC3\xADnua no gr\xC3\xA1fico principal."],
    legendMatch: legendMatchFor("EMA100", legend),
    inExpectedPanel: true
  }));
  const ema200Legend = legendMatchFor("EMA200", legend);
  const ema200ForceStatus = ema200Sample.points.length ? ema200Ambiguous && !ema200Legend.matched ? ema200Candidate ? "PARCIAL" : "NAO_IDENTIFICADO" : void 0 : "NAO_IDENTIFICADO";
  indicators.push(buildIndicatorLine({
    name: "EMA 200",
    indicator: "EMA200",
    expectedColor: rgbToHex(palette.ema200) || "#FFFFFF",
    detectedColor: rgbToHex(ema200Sample.colorSample),
    region: "main_chart",
    sample: ema200Sample.points.length ? ema200Sample : null,
    extraNotes: [
      "Linha branca/clara \xC3\xA9 amb\xC3\xADgua (pode confundir com grade/eixo).",
      ema200Single.reason,
      grid.reason,
      ema200Legend.matched ? "Legenda confirmou EMA200." : "Sem confirma\xC3\xA7\xC3\xA3o por legenda para EMA200."
    ],
    legendMatch: ema200Legend,
    ambiguous: ema200Ambiguous,
    candidate: ema200Candidate,
    forceStatus: ema200ForceStatus,
    inExpectedPanel: true
  }));
  const bbUpperOk = !!bbUpperSample && bbUpperSample.points.length >= 10;
  const bbLowerOk = !!bbLowerSample && bbLowerSample.points.length >= 10 && lowerBand !== upperBand;
  const bbMiddleOk = !!bbMiddleSample && bbMiddleSample.points.length >= 10;
  if (bbBands.length === 1) warnings.push("Apenas uma faixa da cor de Bollinger detectada; bandas superior/inferior podem estar parciais/amb\xC3\xADguas.");
  if (bbBands.length === 0) warnings.push("Nenhuma banda de Bollinger detectada com a paleta atual.");
  const bbLegend = legendMatchFor("BB_UPPER", legend);
  indicators.push(buildIndicatorLine({ name: "Bollinger Superior", indicator: "BB_UPPER", expectedColor: rgbToHex(palette.bb) || "#00E5FF", detectedColor: rgbToHex(bbUpperSample?.colorSample ?? null), region: "main_chart", sample: bbUpperOk ? bbUpperSample : null, extraNotes: ["Linha superior da banda (cor + posi\xC3\xA7\xC3\xA3o geom\xC3\xA9trica + continuidade)."], legendMatch: bbLegend, inExpectedPanel: true }));
  indicators.push(buildIndicatorLine({ name: "Bollinger M\xC3\xA9dia", indicator: "BB_MIDDLE", expectedColor: rgbToHex(palette.bbMiddle) || "#A0A0A0", detectedColor: rgbToHex(bbMiddleSample?.colorSample ?? null), region: "main_chart", sample: bbMiddleOk ? bbMiddleSample : null, extraNotes: ["Linha m\xC3\xA9dia (posi\xC3\xA7\xC3\xA3o entre bandas quando dispon\xC3\xADvel)."], legendMatch: bbLegend, inExpectedPanel: true }));
  indicators.push(buildIndicatorLine({ name: "Bollinger Inferior", indicator: "BB_LOWER", expectedColor: rgbToHex(palette.bb) || "#00E5FF", detectedColor: rgbToHex(bbLowerSample?.colorSample ?? null), region: "main_chart", sample: bbLowerOk ? bbLowerSample : null, extraNotes: ["Linha inferior da banda (cor + posi\xC3\xA7\xC3\xA3o geom\xC3\xA9trica + continuidade)."], legendMatch: bbLegend, inExpectedPanel: true }));
  const rsiDetected = hasPanelLineGeometry(rsiSample, rsiArea);
  const rsiObDetected = hasPanelLineGeometry(rsiObSample, rsiArea);
  const rsiOsDetected = hasPanelLineGeometry(rsiOsSample, rsiArea);
  const rsiLegend = legendMatchFor("RSI", legend);
  indicators.push(buildIndicatorLine({ name: "RSI (linha)", indicator: "RSI", expectedColor: rgbToHex(palette.rsi) || "#C084FC", detectedColor: rgbToHex(rsiSample.colorSample), region: "rsi_panel", sample: rsiDetected ? rsiSample : null, extraNotes: ["Linha RSI detectada apenas dentro do painel RSI (painel inferior)."], legendMatch: rsiLegend, inExpectedPanel: true, panelId: "rsi_panel" }));
  indicators.push(buildIndicatorLine({ name: "RSI Sobrecompra (70)", indicator: "RSI_OB", expectedColor: rgbToHex(palette.rsiOb) || "#FF5252", detectedColor: rgbToHex(rsiObSample.colorSample), region: "rsi_panel", sample: rsiObDetected ? rsiObSample : null, extraNotes: ["Linha de refer\xC3\xAAncia 70 (painel RSI)."], legendMatch: rsiLegend, inExpectedPanel: true, panelId: "rsi_panel" }));
  indicators.push(buildIndicatorLine({ name: "RSI Sobrevenda (30)", indicator: "RSI_OS", expectedColor: rgbToHex(palette.rsiOs) || "#00C853", detectedColor: rgbToHex(rsiOsSample.colorSample), region: "rsi_panel", sample: rsiOsDetected ? rsiOsSample : null, extraNotes: ["Linha de refer\xC3\xAAncia 30 (painel RSI)."], legendMatch: rsiLegend, inExpectedPanel: true, panelId: "rsi_panel" }));
  const macdVisual = macdArea ? detectMacdVisual(width, height, data, macdArea, matchers) : { detected: false, lineDetected: false, signalDetected: false, histogramDetected: false, histogramDirection: "unknown", crossover: null, status: "NAO_IDENTIFICADO", notes: ["Painel MACD n\xC3\xA3o detectado."] };
  if (macdArea) {
    const macdLegend = legendMatchFor("MACD_LINE", legend);
    const macdLineMask = makeMask(width, height, data, (rgb) => matchers.macdLine(rgb), macdArea);
    const macdSigMask = makeMask(width, height, data, (rgb) => matchers.macdSignal(rgb), macdArea);
    const macdLineSample = sampleLineFromMaskWithColor(data, macdLineMask, width, height, macdArea, { maxJump: Math.max(8, Math.round(macdArea.height * 0.2)) });
    const macdSigSample = sampleLineFromMaskWithColor(data, macdSigMask, width, height, macdArea, { maxJump: Math.max(8, Math.round(macdArea.height * 0.2)) });
    const macdCross = detectCrossWithWindow(macdLineSample.points.length ? macdLineSample : null, macdSigSample.points.length ? macdSigSample : null, 6);
    indicators.push(buildIndicatorLine({ name: "MACD Linha", indicator: "MACD_LINE", expectedColor: rgbToHex(palette.macdLine) || "#00BCD4", detectedColor: rgbToHex(macdLineSample.colorSample), region: "macd_panel", sample: macdLineSample.points.length >= 8 ? macdLineSample : null, extraNotes: ["Detectado apenas no painel MACD."], legendMatch: macdLegend, inExpectedPanel: true, panelId: "macd_panel", crossingIndex: macdCross.index }));
    indicators.push(buildIndicatorLine({ name: "MACD Sinal", indicator: "MACD_SIGNAL", expectedColor: rgbToHex(palette.macdSignal) || "#FF9800", detectedColor: rgbToHex(macdSigSample.colorSample), region: "macd_panel", sample: macdSigSample.points.length >= 8 ? macdSigSample : null, extraNotes: ["Detectado apenas no painel MACD."], legendMatch: macdLegend, inExpectedPanel: true, panelId: "macd_panel", crossingIndex: macdCross.index }));
    indicators.push({
      name: "MACD Histograma",
      indicator: "MACD_HIST",
      expectedColor: `${rgbToHex(palette.macdHistUp) || "#26A69A"}/${rgbToHex(palette.macdHistDown) || "#EF5350"}`,
      detectedColor: macdVisual.histogramDetected ? rgbToHex(palette.macdHistUp) || "#26A69A" : null,
      region: "macd_panel",
      continuity: macdVisual.histogramDetected ? 60 : 0,
      quality: macdVisual.histogramDetected ? 60 : 0,
      status: macdVisual.histogramDetected ? "PARCIAL" : "NAO_IDENTIFICADO",
      pointsCount: macdVisual.histogramDetected ? 1 : 0,
      slope: null,
      yMean: null,
      yLast: null,
      notes: macdVisual.notes,
      confidenceReasons: [
        { factor: "color", impact: macdVisual.histogramDetected ? 20 : -10, detail: macdVisual.histogramDetected ? "Barras de histograma detectadas por cor." : "Histograma n\xC3\xA3o detectado." },
        { factor: "panel", impact: 10, detail: "An\xC3\xA1lise restrita ao painel MACD." }
      ],
      legendMatch: macdLegend,
      ambiguous: false,
      candidate: macdVisual.histogramDetected,
      panelId: "macd_panel"
    });
  } else {
    indicators.push(buildIndicatorLine({ name: "MACD Linha", indicator: "MACD_LINE", expectedColor: rgbToHex(palette.macdLine) || "#00BCD4", detectedColor: null, region: "macd_panel", sample: null, extraNotes: ["Painel MACD n\xC3\xA3o detectado."], inExpectedPanel: false }));
    indicators.push(buildIndicatorLine({ name: "MACD Sinal", indicator: "MACD_SIGNAL", expectedColor: rgbToHex(palette.macdSignal) || "#FF9800", detectedColor: null, region: "macd_panel", sample: null, extraNotes: ["Painel MACD n\xC3\xA3o detectado."], inExpectedPanel: false }));
    indicators.push(buildIndicatorLine({ name: "MACD Histograma", indicator: "MACD_HIST", expectedColor: `${rgbToHex(palette.macdHistUp) || "#26A69A"}/${rgbToHex(palette.macdHistDown) || "#EF5350"}`, detectedColor: null, region: "macd_panel", sample: null, extraNotes: ["Painel MACD n\xC3\xA3o detectado."], inExpectedPanel: false }));
  }
  const stochasticVisual = stochArea ? detectStochasticVisual(width, height, data, stochArea, matchers) : { detected: false, kDetected: false, dDetected: false, position: "unknown", crossover: null, status: "NAO_IDENTIFICADO", notes: ["Painel Estoc\xE1stico n\xE3o detectado."] };
  if (stochArea) {
    const stochLegend = legendMatchFor("STOCH_K", legend);
    const kMask = makeMask(width, height, data, (rgb) => matchers.stochK(rgb), stochArea);
    const dMask = makeMask(width, height, data, (rgb) => matchers.stochD(rgb), stochArea);
    const kSample = sampleLineFromMaskWithColor(data, kMask, width, height, stochArea, { maxJump: Math.max(8, Math.round(stochArea.height * 0.25)) });
    const dSample = sampleLineFromMaskWithColor(data, dMask, width, height, stochArea, { maxJump: Math.max(8, Math.round(stochArea.height * 0.25)) });
    indicators.push(buildIndicatorLine({ name: "Estoc\xC3\xA1stico %K", indicator: "STOCH_K", expectedColor: rgbToHex(palette.stochK) || "#2196F3", detectedColor: rgbToHex(kSample.colorSample), region: "stoch_panel", sample: kSample.points.length >= 8 ? kSample : null, extraNotes: ["Detectado apenas no painel estoc\xC3\xA1stico."], legendMatch: stochLegend, inExpectedPanel: true, panelId: "stoch_panel" }));
    indicators.push(buildIndicatorLine({ name: "Estoc\xC3\xA1stico %D", indicator: "STOCH_D", expectedColor: rgbToHex(palette.stochD) || "#FF9800", detectedColor: rgbToHex(dSample.colorSample), region: "stoch_panel", sample: dSample.points.length >= 8 ? dSample : null, extraNotes: ["Detectado apenas no painel estoc\xC3\xA1stico."], legendMatch: stochLegend, inExpectedPanel: true, panelId: "stoch_panel" }));
  } else {
    indicators.push(buildIndicatorLine({ name: "Estoc\xC3\xA1stico %K", indicator: "STOCH_K", expectedColor: rgbToHex(palette.stochK) || "#2196F3", detectedColor: null, region: "stoch_panel", sample: null, extraNotes: ["Painel estoc\xC3\xA1stico n\xC3\xA3o detectado."], inExpectedPanel: false }));
    indicators.push(buildIndicatorLine({ name: "Estoc\xC3\xA1stico %D", indicator: "STOCH_D", expectedColor: rgbToHex(palette.stochD) || "#FF9800", detectedColor: null, region: "stoch_panel", sample: null, extraNotes: ["Painel estoc\xC3\xA1stico n\xC3\xA3o detectado."], inExpectedPanel: false }));
  }
  const volumeInfo = volumeArea ? detectVolumeBars(width, height, data, volumeArea, matchers) : { bars: 0, dominant: "unknown", increasing: null, status: "NAO_IDENTIFICADO", notes: ["Painel de volume dedicado n\xE3o identificado abaixo do gr\xE1fico; leitura de volume indispon\xEDvel."] };
  indicators.push({
    name: "Volume (barras)",
    indicator: "VOLUME_BARS",
    expectedColor: `${rgbToHex(palette.volumeUp) || "#26A69A"}/${rgbToHex(palette.volumeDown) || "#EF5350"}`,
    detectedColor: volumeInfo.bars > 0 ? volumeInfo.dominant === "red" ? rgbToHex(palette.volumeDown) : rgbToHex(palette.volumeUp) : null,
    region: "volume_panel",
    continuity: clamp(Math.round(volumeInfo.bars * 5), 0, 100),
    quality: volumeInfo.bars >= 10 ? 65 : volumeInfo.bars >= 4 ? 40 : 0,
    status: volumeInfo.status,
    pointsCount: volumeInfo.bars,
    slope: null,
    yMean: null,
    yLast: null,
    notes: volumeInfo.notes,
    confidenceReasons: [
      { factor: "color", impact: volumeInfo.bars > 0 ? 20 : -10, detail: volumeInfo.bars > 0 ? "Barras coloridas de volume detectadas." : "Sem barras de volume detectadas." },
      { factor: "position", impact: volumeArea ? 10 : 0, detail: volumeArea ? "Painel de volume dedicado identificado abaixo do gr\xE1fico." : "Sem painel de volume dedicado abaixo do gr\xE1fico." }
    ],
    legendMatch: { matched: false },
    ambiguous: false,
    candidate: false,
    panelId: volumeArea ? "volume_panel" : null
  });
  const volumeVisual = {
    detected: volumeInfo.bars > 0,
    barsDetected: volumeInfo.bars,
    dominantColor: volumeInfo.dominant,
    increasing: volumeInfo.increasing,
    status: volumeInfo.status,
    notes: volumeInfo.notes
  };
  const vwapVisual = detectVwapVisual(width, height, data, mainArea, matchers, extraction);
  const vwapMask = makeMask(width, height, data, (rgb) => matchers.vwap(rgb), mainArea);
  const vwapSample = sampleLineFromMaskWithColor(data, vwapMask, width, height, mainArea, { maxJump: Math.max(10, Math.round(mainArea.height * 0.05)) });
  indicators.push(buildIndicatorLine({ name: "VWAP", indicator: "VWAP", expectedColor: rgbToHex(palette.vwap) || "#9C27B0", detectedColor: rgbToHex(vwapSample.colorSample), region: "main_chart", sample: vwapSample.points.length >= 10 ? vwapSample : null, extraNotes: vwapVisual.notes, legendMatch: legendMatchFor("VWAP", legend), inExpectedPanel: true }));
  const ema20 = indicators.find((i) => i.indicator === "EMA20");
  const ema50 = indicators.find((i) => i.indicator === "EMA50");
  const ema100 = indicators.find((i) => i.indicator === "EMA100");
  const lastCandle = extraction.candles[extraction.candles.length - 1];
  const lastCandleY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const ema20Ok = !!ema20 && ema20.status !== "NAO_IDENTIFICADO";
  const ema50Ok = !!ema50 && ema50.status !== "NAO_IDENTIFICADO";
  const ema100Ok = !!ema100 && ema100.status !== "NAO_IDENTIFICADO";
  const cross20_50 = ema20Ok && ema50Ok ? detectCross(ema20Sample, ema50Sample) : { cross: null, index: null };
  const cross50_100 = ema50Ok && ema100Ok ? detectCross(ema50Sample, ema100Sample) : { cross: null, index: null };
  if (ema20 && cross20_50.index != null) ema20.crossingIndex = cross20_50.index;
  if (ema50 && cross50_100.index != null) ema50.crossingIndex = cross50_100.index;
  const ema20Y = ema20Ok ? ema20?.yLast ?? null : null;
  const ema50Y = ema50Ok ? ema50?.yLast ?? null : null;
  const ema100Y = ema100Ok ? ema100?.yLast ?? null : null;
  const emaAlignment = {
    ema20AboveEma50: ema20Y != null && ema50Y != null ? ema20Y < ema50Y : null,
    ema20AboveEma100: ema20Y != null && ema100Y != null ? ema20Y < ema100Y : null,
    ema50AboveEma100: ema50Y != null && ema100Y != null ? ema50Y < ema100Y : null,
    priceAboveEma20: lastCandleY != null && ema20Y != null ? lastCandleY < ema20Y : null,
    priceAboveEma50: lastCandleY != null && ema50Y != null ? lastCandleY < ema50Y : null,
    ema20Slope: ema20Ok ? slopeLabel(ema20Sample.slope) : null,
    ema50Slope: ema50Ok ? slopeLabel(ema50Sample.slope) : null,
    ema100Slope: ema100Ok ? slopeLabel(ema100Sample.slope) : null,
    separation: computeEmaSeparation(ema20Y, ema50Y, ema100Y, mainArea.height),
    cross20_50: cross20_50.cross,
    cross50_100: cross50_100.cross,
    cross20_50Index: cross20_50.index,
    cross50_100Index: cross50_100.index
  };
  const bbUpperY = bbUpperSample?.lastY ?? null;
  const bbLowerY = bbLowerSample?.lastY ?? null;
  const lastHighY = lastCandle ? yFromPrice(lastCandle.high, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const lastLowY = lastCandle ? yFromPrice(lastCandle.low, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const lastCloseY = lastCandle ? yFromPrice(lastCandle.close, extraction.priceMin, extraction.priceMax, mainArea) : null;
  const bbRange = bbUpperY != null && bbLowerY != null ? Math.abs(bbLowerY - bbUpperY) : null;
  const nearTol = bbRange != null ? bbRange * 0.12 : mainArea.height * 0.03;
  const rejectionUpper = !!(bbUpperY != null && lastHighY != null && lastCloseY != null && lastHighY <= bbUpperY + nearTol && lastCloseY > bbUpperY + nearTol * 0.6);
  const rejectionLower = !!(bbLowerY != null && lastLowY != null && lastCloseY != null && lastLowY >= bbLowerY - nearTol && lastCloseY < bbLowerY - nearTol * 0.6);
  const priceOutsideUpper = bbUpperY != null && lastCloseY != null ? lastCloseY < bbUpperY - nearTol * 0.2 : null;
  const priceOutsideLower = bbLowerY != null && lastCloseY != null ? lastCloseY > bbLowerY + nearTol * 0.2 : null;
  const bbWidthSeries = getBandWidthSeries(bbUpperSample, bbLowerSample);
  const squeezeExpansion = classifyBandWidth(bbWidthSeries);
  const bollingerVisual = {
    upperDetected: bbUpperOk,
    middleDetected: bbMiddleOk,
    lowerDetected: bbLowerOk,
    priceNearUpper: bbUpperY != null && lastHighY != null ? lastHighY <= bbUpperY + nearTol : null,
    priceNearLower: bbLowerY != null && lastLowY != null ? lastLowY >= bbLowerY - nearTol : null,
    priceOutsideUpper,
    priceOutsideLower,
    squeeze: squeezeExpansion.squeeze,
    expansion: squeezeExpansion.expansion,
    rejectionUpper,
    rejectionLower,
    walkingUpper: bbUpperY != null && lastCloseY != null ? Math.abs(lastCloseY - bbUpperY) < nearTol && !rejectionUpper : null,
    walkingLower: bbLowerY != null && lastCloseY != null ? Math.abs(lastCloseY - bbLowerY) < nearTol && !rejectionLower : null
  };
  const rsiVisual = computeRsiVisual(rsiSample, rsiObSample, rsiOsSample, rsiArea);
  const recognizedCount = indicators.filter((i) => i.status === "IDENTIFICADO").length;
  const partialCount = indicators.filter((i) => i.status === "PARCIAL").length;
  const overallQuality = clamp(Math.round(indicators.reduce((s, i) => s + i.quality, 0) / Math.max(1, indicators.length)), 0, 100);
  if (recognizedCount === 0) warnings.push("Nenhum indicador visual foi identificado com seguran\xC3\xA7a nesta imagem.");
  if (ema20?.status === "NAO_IDENTIFICADO" && ema50?.status === "NAO_IDENTIFICADO") warnings.push("EMAs principais (20/50) n\xC3\xA3o identificadas visualmente; tend\xC3\xAAncia visual por EMA pode ficar indispon\xC3\xADvel.");
  if (!rsiDetected) warnings.push("Linha RSI n\xC3\xA3o identificada no painel RSI; leitura visual de RSI ficar\xC3\xA1 indispon\xC3\xADvel.");
  const status = recognizedCount > 0 ? partialCount > 0 || recognizedCount < 3 ? "partial" : "ok" : "unavailable";
  const confirmedPanels = panels.filter((p) => {
    if (p.kind === "price") return true;
    if (p.kind === "rsi") return rsiDetected || rsiObDetected || rsiOsDetected;
    if (p.kind === "macd") return macdVisual.lineDetected || macdVisual.signalDetected || macdVisual.histogramDetected;
    if (p.kind === "stochastic") return stochasticVisual.kDetected || stochasticVisual.dDetected;
    if (p.kind === "volume") return volumeInfo.bars > 0;
    return false;
  });
  return {
    engine: "NEXUS COLOR RECOGNITION ENGINE",
    status,
    overallQuality,
    notes,
    warnings,
    indicators,
    emaAlignment,
    bollingerVisual,
    rsiVisual,
    macdVisual,
    stochasticVisual,
    volumeVisual,
    vwapVisual,
    platformUsed,
    platformDetected: auto.detected,
    platformAutoDetected,
    legend,
    panels: confirmedPanels,
    recognitionMode: mode
  };
}
function computeEmaSeparation(ema20Y, ema50Y, ema100Y, chartHeight) {
  const vals = [ema20Y, ema50Y, ema100Y].filter((v) => typeof v === "number");
  if (vals.length < 2) return null;
  const spread = Math.max(...vals) - Math.min(...vals);
  const ratio = spread / Math.max(1, chartHeight);
  if (ratio < 0.02) return "tight";
  if (ratio < 0.06) return "moderate";
  return "wide";
}
function getBandWidthSeries(upper, lower) {
  if (!upper || !lower) return [];
  const lowerMap = /* @__PURE__ */ new Map();
  for (const p of lower.points) lowerMap.set(p.x, p.y);
  const widths = [];
  for (const p of upper.points) {
    const yl = lowerMap.get(p.x);
    if (yl != null) widths.push(Math.abs(yl - p.y));
  }
  return widths;
}
function classifyBandWidth(widths) {
  if (widths.length < 10) return { squeeze: null, expansion: null };
  const recent = widths.slice(-10);
  const prev = widths.slice(-30, -10);
  if (prev.length < 5) return { squeeze: null, expansion: null };
  const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length;
  const avgPrev = prev.reduce((a, b) => a + b, 0) / prev.length;
  if (avgPrev === 0) return { squeeze: null, expansion: null };
  return {
    squeeze: avgRecent < avgPrev * 0.8,
    expansion: avgRecent > avgPrev * 1.2
  };
}
function computeRsiVisual(rsi, ob, os, panel) {
  const rsiDetected = hasPanelLineGeometry(rsi, panel);
  const obDetected = hasPanelLineGeometry(ob, panel);
  const osDetected = hasPanelLineGeometry(os, panel);
  if (!rsiDetected) {
    return {
      rsiLineDetected: false,
      overboughtLineDetected: obDetected,
      oversoldLineDetected: osDetected,
      position: "unknown",
      direction: "unknown",
      leavingOverbought: null,
      leavingOversold: null,
      valueEstimateAllowed: false
    };
  }
  const yLast = rsi.points[rsi.points.length - 1]?.y;
  const yPrev = rsi.points[Math.max(0, rsi.points.length - 4)]?.y;
  const obY = obDetected ? ob.meanY : null;
  const osY = osDetected ? os.meanY : null;
  let position = "unknown";
  if (yLast != null && obY != null && osY != null) {
    const range = Math.max(1, osY - obY);
    const near = range * 0.12;
    if (yLast < obY - near) position = "above_70";
    else if (Math.abs(yLast - obY) <= near) position = "near_70";
    else if (yLast > osY + near) position = "below_30";
    else if (Math.abs(yLast - osY) <= near) position = "near_30";
    else position = "between";
  } else if (yLast != null && obY != null) {
    const near = Math.max(4, Math.abs((osY ?? obY + 40) - obY) * 0.12);
    if (yLast < obY - near) position = "above_70";
    else if (Math.abs(yLast - obY) <= near) position = "near_70";
    else position = "between";
  } else if (yLast != null && osY != null) {
    const near = Math.max(4, Math.abs(osY - (obY ?? osY - 40)) * 0.12);
    if (yLast > osY + near) position = "below_30";
    else if (Math.abs(yLast - osY) <= near) position = "near_30";
    else position = "between";
  }
  let direction = "unknown";
  if (yLast != null && yPrev != null) {
    const delta = yPrev - yLast;
    if (delta > 1.5) direction = "up";
    else if (delta < -1.5) direction = "down";
    else direction = "flat";
  }
  let leavingOverbought = null;
  let leavingOversold = null;
  if (yLast != null && yPrev != null && obY != null) {
    leavingOverbought = yPrev <= obY && yLast > obY || position === "near_70" && direction === "down";
  }
  if (yLast != null && yPrev != null && osY != null) {
    leavingOversold = yPrev >= osY && yLast < osY || position === "near_30" && direction === "up";
  }
  return {
    rsiLineDetected: rsiDetected,
    overboughtLineDetected: obDetected,
    oversoldLineDetected: osDetected,
    position,
    direction,
    leavingOverbought,
    leavingOversold,
    valueEstimateAllowed: false
  };
}
function unavailableRecognition(reason, platformUsed = "iq_option", mode = "hybrid") {
  return {
    engine: "NEXUS COLOR RECOGNITION ENGINE",
    status: "unavailable",
    overallQuality: 0,
    notes: [],
    warnings: [reason],
    indicators: [],
    emaAlignment: { ema20AboveEma50: null, ema20AboveEma100: null, ema50AboveEma100: null, priceAboveEma20: null, priceAboveEma50: null, ema20Slope: null, ema50Slope: null, ema100Slope: null, separation: null, cross20_50: null, cross50_100: null, cross20_50Index: null, cross50_100Index: null },
    bollingerVisual: { upperDetected: false, middleDetected: false, lowerDetected: false, priceNearUpper: null, priceNearLower: null, priceOutsideUpper: null, priceOutsideLower: null, squeeze: null, expansion: null, rejectionUpper: null, rejectionLower: null, walkingUpper: null, walkingLower: null },
    rsiVisual: { rsiLineDetected: false, overboughtLineDetected: false, oversoldLineDetected: false, position: "unknown", direction: "unknown", leavingOverbought: null, leavingOversold: null, valueEstimateAllowed: false },
    macdVisual: { detected: false, lineDetected: false, signalDetected: false, histogramDetected: false, histogramDirection: "unknown", crossover: null, status: "NAO_IDENTIFICADO", notes: [] },
    stochasticVisual: { detected: false, kDetected: false, dDetected: false, position: "unknown", crossover: null, status: "NAO_IDENTIFICADO", notes: [] },
    volumeVisual: { detected: false, barsDetected: 0, dominantColor: "unknown", increasing: null, status: "NAO_IDENTIFICADO", notes: [] },
    vwapVisual: { detected: false, slope: null, priceAbove: null, status: "NAO_IDENTIFICADO", notes: [] },
    platformUsed,
    platformDetected: "unknown",
    platformAutoDetected: true,
    legend: { detected: false, entries: [], notes: [] },
    panels: [],
    recognitionMode: mode
  };
}

// src/__probe_tmp__.ts
var items = [
  ["upload_20_sei_1m", 1359, 682],
  ["upload_21_palantir_1m", 1365, 656],
  ["upload_22_tron_1m", 1366, 686]
];
for (const [name, w, h] of items) {
  const p = path.resolve(process.cwd(), "test-charts/real/_rgba", `${name}.rgba`);
  const buf = fs.readFileSync(p);
  const data = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);
  const ex = extractChartFromImageData(w, h, data);
  const rec = recognizeVisualIndicatorsFromPixels(w, h, data, ex);
  console.log("=== " + name, w + "x" + h, "ok=" + ex.ok, "q=" + ex.qualityScore, "candles=" + ex.candles.length, "area=" + JSON.stringify(ex.chartArea), "roi=" + ex.visionMeta?.roiSource);
  console.log("vm:", JSON.stringify(ex.visionMeta));
  console.log("indicators:", rec.status, rec.indicators.filter((i) => i.status !== "NAO_IDENTIFICADO").map((i) => i.indicator + ":" + i.status).join(","), "panels=" + rec.panels.map((p2) => p2.kind).join(","));
  console.log("seq:", ex.candles.map((c) => c.color === "green" ? "G" : c.color === "red" ? "R" : "D").join(""));
  const ax = ex.chartArea?.x ?? 0;
  for (const c of ex.candles) {
    const y = (v) => (ex.chartArea.y + (1 - v) * (ex.chartArea.height - 1)).toFixed(1);
    console.log(`  #${c.index} ${c.color} cx=${(ax + c.x).toFixed(1)} px[${y(c.high)},${y(Math.max(c.open, c.close))},${y(Math.min(c.open, c.close))},${y(c.low)}] forming=${c.possiblyForming}`);
  }
  console.log("notes:", ex.notes.join(" | "));
  console.log("issues:", ex.qualityIssues.join(" | "));
}
