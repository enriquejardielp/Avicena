import { sortLevelsSmart, toNumericOrOrdinal } from "../src/lib/statAssumptions.ts";
import type { AnalysisResult, Cell, ResultChart, ResultTable, Variable, VarType } from "../src/lib/types.ts";

export class StatsAdvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StatsError";
  }
}

function logGamma(z: number): number {
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.001208650973866179,
    -0.000005395239384953,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    y += 1;
    ser += c[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normCdfAdv(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

export function normInvAdv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  let q: number;
  let rVal: number;
  if (p < plow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= phigh) {
    q = p - 0.5;
    rVal = q * q;
    return (
      ((((((a[0] * rVal + a[1]) * rVal + a[2]) * rVal + a[3]) * rVal + a[4]) * rVal + a[5]) * q) /
      (((((b[0] * rVal + b[1]) * rVal + b[2]) * rVal + b[3]) * rVal + b[4]) * rVal + 1)
    );
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

function betaCf(a: number, b: number, x: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-300) d = 1e-300;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 200; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}

function betainc(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betaCf(a, b, x)) / a;
  return 1 - (bt * betaCf(b, a, 1 - x)) / b;
}

function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  if (x < a + 1) {
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let n = 1; n <= 200; n++) {
      ap += 1;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 3e-14) return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
    }
    return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }
  let b = x + 1 - a;
  let c = 1 / 1e-300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 200; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c;
    if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

export function fPvalAdv(f: number, df1: number, df2: number): number {
  if (!Number.isFinite(f) || f < 0 || df1 <= 0 || df2 <= 0) return NaN;
  if (f === 0) return 1;
  const x = (df1 * f) / (df1 * f + df2);
  return Math.min(1, Math.max(0, 1 - betainc(df1 / 2, df2 / 2, x)));
}

export function fCritAdv(df1: number, df2: number, upperProb = 0.025): number {
  if (df1 <= 0 || df2 <= 0) return 1;
  let lo = 0.01;
  let hi = 50.0;
  while (fPvalAdv(hi, df1, df2) > upperProb && hi < 1e6) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (fPvalAdv(mid, df1, df2) > upperProb) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function chi2PvalAdv(chi2: number, df: number): number {
  if (!Number.isFinite(chi2) || chi2 < 0 || df <= 0) return NaN;
  if (chi2 === 0) return 1;
  return Math.min(1, Math.max(0, 1 - gammaP(df / 2, chi2 / 2)));
}

export function tPvalAdv(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN;
  return Math.min(1, Math.max(0, betainc(df / 2, 0.5, df / (df + t * t))));
}

export function tCritAdv(df: number): number {
  if (df <= 0) return 1.96;
  let lo = 1.0;
  let hi = 20.0;
  while (tPvalAdv(hi, df) > 0.05 && hi < 1000) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (tPvalAdv(mid, df) > 0.05) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function fp(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return "—";
  return p < 0.001 ? "<0.001" : p.toFixed(3);
}

function rn(x: number | null | undefined, digits = 3): number | null {
  if (x === null || x === undefined || !Number.isFinite(x)) return null;
  const f = Math.pow(10, digits);
  return Math.round(x * f) / f;
}

function toNum(v: Cell | undefined): number | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : null;
}

function toLbl(v: Cell | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "boolean") return v ? "1" : "0";
  const s = String(v).trim();
  return s === "" ? null : s;
}

function mean(arr: number[]): number {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function sd(arr: number[], m?: number): number {
  if (arr.length < 2) return NaN;
  const mu = m ?? mean(arr);
  return Math.sqrt(arr.reduce((s, x) => s + (x - mu) ** 2, 0) / (arr.length - 1));
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
}

function getLevels(vals: (string | null)[]): string[] {
  const uniq = Array.from(new Set(vals.filter((v): v is string => v !== null)));
  if (uniq.every((v) => Number.isFinite(Number(v)))) return uniq.sort((a, b) => Number(a) - Number(b));
  return uniq.sort((a, b) => a.localeCompare(b, "es"));
}

function invertMatrix(M: number[][]): number[][] | null {
  const n = M.length;
  const A = M.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(A[k][i]) > Math.abs(A[maxRow][i])) maxRow = k;
    }
    [A[i], A[maxRow]] = [A[maxRow], A[i]];
    const pivot = A[i][i];
    if (Math.abs(pivot) < 1e-12) return null;
    for (let j = 0; j < 2 * n; j++) A[i][j] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = A[k][i];
      for (let j = 0; j < 2 * n; j++) A[k][j] -= factor * A[i][j];
    }
  }
  return A.map((row) => row.slice(n));
}

function matMulVec(A: number[][], v: number[]): number[] {
  return A.map((row) => row.reduce((s, val, j) => s + val * v[j], 0));
}

function needCols(rows: Record<string, Cell>[], cols: (string | undefined)[]) {
  if (!rows.length) throw new StatsAdvError("La base de datos no tiene registros.");
  const keys = new Set(Object.keys(rows[0]));
  for (const c of cols) {
    if (!c || !keys.has(c)) throw new StatsAdvError(`Variable no encontrada: ${c || "(vacía)"}`);
  }
}

export function holmAdjust(pvals: number[]): number[] {
  const m = pvals.length;
  const idx = pvals.map((p, i) => ({ p: Number.isFinite(p) ? p : 1, i })).sort((a, b) => a.p - b.p);
  const out = new Array<number>(m).fill(1);
  let prevMax = 0;
  for (let k = 0; k < m; k++) {
    const adj = Math.min(1, Math.max(prevMax, (m - k) * idx[k].p));
    prevMax = adj;
    out[idx[k].i] = adj;
  }
  return out;
}

export function bhFdrAdjust(pvals: number[]): number[] {
  const m = pvals.length;
  const idx = pvals.map((p, i) => ({ p: Number.isFinite(p) ? p : 1, i })).sort((a, b) => a.p - b.p);
  const out = new Array<number>(m).fill(1);
  let prevMin = 1;
  for (let k = m - 1; k >= 0; k--) {
    const adj = Math.min(1, Math.min(prevMin, (m / (k + 1)) * idx[k].p));
    prevMin = adj;
    out[idx[k].i] = adj;
  }
  return out;
}

export function kendallTauB(x: number[], y: number[]): { tau: number; p: number } {
  const n = x.length;
  if (n < 3) return { tau: 0, p: 1 };
  let C = 0;
  let D = 0;
  let tx = 0;
  let ty = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = x[i] - x[j];
      const dy = y[i] - y[j];
      if (dx === 0 && dy === 0) continue;
      if (dx === 0) {
        tx++;
      } else if (dy === 0) {
        ty++;
      } else if (dx * dy > 0) {
        C++;
      } else {
        D++;
      }
    }
  }
  const n0 = (n * (n - 1)) / 2;
  const denom = Math.sqrt(Math.max(1e-12, (n0 - tx) * (n0 - ty)));
  const tau = (C - D) / denom;
  const varTau = (2 * (2 * n + 5)) / (9 * n * (n - 1));
  const z = varTau > 0 ? tau / Math.sqrt(varTau) : 0;
  return { tau, p: 2 * (1 - normCdfAdv(Math.abs(z))) };
}

function wilsonCI(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 0];
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export function runOutlierDetection(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const vars = (params.vars as string[]) || [];
  const zThresh = Number(params.z_threshold ?? 3);
  if (!vars.length) throw new StatsAdvError("Selecciona al menos una variable numérica.");
  needCols(rows, vars);

  const summaryRows: Cell[][] = [];
  const detailRows: Cell[][] = [];
  const chartData: Record<string, Cell>[] = [];

  for (const v of vars) {
    const meta = varMap.get(v);
    const isOrd = meta?.type === "ordinal";
    const levels = isOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[v])).filter((x): x is string => x !== null), meta?.levels) : [];
    const pairs: { idx: number; val: number }[] = [];
    rows.forEach((r, i) => {
      const val = toNumericOrOrdinal(r[v], levels, isOrd);
      if (val !== null) pairs.push({ idx: i + 1, val });
    });
    if (pairs.length < 4) continue;
    const vals = pairs.map((p) => p.val);
    const s = [...vals].sort((a, b) => a - b);
    const q1 = quantile(s, 0.25);
    const med = quantile(s, 0.5);
    const q3 = quantile(s, 0.75);
    const iqr = q3 - q1;
    const lo15 = q1 - 1.5 * iqr;
    const hi15 = q3 + 1.5 * iqr;
    const lo3 = q1 - 3.0 * iqr;
    const hi3 = q3 + 3.0 * iqr;
    const m = mean(vals);
    const sdv = sd(vals, m);
    const absDevs = vals.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
    const mad = quantile(absDevs, 0.5);
    const madScale = 1.4826 * mad;

    let iqrMod = 0;
    let iqrExt = 0;
    let zOut = 0;
    let madOut = 0;
    for (const p of pairs) {
      const isMod = p.val < lo15 || p.val > hi15;
      const isExt = p.val < lo3 || p.val > hi3;
      const z = sdv > 0 ? (p.val - m) / sdv : 0;
      const mz = madScale > 0 ? (p.val - med) / madScale : 0;
      if (isMod) iqrMod++;
      if (isExt) iqrExt++;
      if (Math.abs(z) > zThresh) zOut++;
      if (Math.abs(mz) > zThresh) madOut++;
      if ((isMod || Math.abs(z) > zThresh || Math.abs(mz) > zThresh) && detailRows.length < 50) {
        detailRows.push([v, p.idx, rn(p.val, 3), rn(z, 2), rn(mz, 2), isExt ? "Extremo (3×IQR)" : isMod ? "Moderado (1.5×IQR)" : "Z/MAD"]);
      }
    }

    // Grubbs single max deviation test
    let grubbsG = 0;
    let grubbsP = 1;
    if (sdv > 0 && vals.length >= 5) {
      grubbsG = Math.max(...vals.map((x) => Math.abs(x - m))) / sdv;
      const n = vals.length;
      const t2 = (grubbsG * grubbsG * n * (n - 2)) / Math.max(1e-9, (n - 1) * (n - 1) - n * grubbsG * grubbsG);
      grubbsP = Math.min(1, n * tPvalAdv(Math.sqrt(Math.max(0, t2)), n - 2));
    }

    summaryRows.push([
      v,
      vals.length,
      `${rn(lo15, 2)} – ${rn(hi15, 2)}`,
      iqrMod,
      iqrExt,
      zOut,
      madOut,
      `${rn(grubbsG, 2)} (p=${fp(grubbsP)})`,
    ]);
    chartData.push({ variable: v, "Atípicos IQR": iqrMod, "Atípicos Z": zOut, "Atípicos MAD": madOut });
  }

  if (!summaryRows.length) throw new StatsAdvError("No hay variables con suficientes observaciones numéricas (n ≥ 4).");

  const tables: ResultTable[] = [
    {
      title: "Resumen de valores atípicos por método",
      columns: ["Variable", "N", "Valla IQR (1.5×)", "Atípicos 1.5×IQR", "Extremos 3×IQR", `|Z| > ${zThresh}`, `|MAD-Z| > ${zThresh}`, "Grubbs G (p)"],
      rows: summaryRows,
      note: "Tukey 1.5×RIC y MAD robusto son preferibles ante distribuciones asimétricas.",
    },
  ];
  if (detailRows.length) {
    tables.push({
      title: "Registros atípicos identificados (máx. 50)",
      columns: ["Variable", "Fila", "Valor", "Z clásico", "Z robusto (MAD)", "Criterio"],
      rows: detailRows,
      note: "",
    });
  }

  return {
    title: `Detección de valores atípicos (${vars.join(", ")})`,
    tables,
    charts: [{ type: "groupedbar", title: "Conteo de atípicos por criterio", x: "variable", series: ["Atípicos IQR", "Atípicos Z", "Atípicos MAD"], data: chartData, meta: {} }],
    summary: `Evaluadas ${summaryRows.length} variable(s) con criterios IQR, Z-score, MAD robusto y prueba de Grubbs.`,
  };
}

export function runMissingAnalysis(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  if (!rows.length) throw new StatsAdvError("La base de datos no tiene registros.");
  const reqVars = (params.vars as string[] | undefined)?.filter(Boolean);
  const targetVars = reqVars && reqVars.length ? reqVars : Array.from(varMap.keys());
  needCols(rows, targetVars);

  const nRows = rows.length;
  const tableRows: Cell[][] = [];
  const chartData: Record<string, Cell>[] = [];
  let totalMissing = 0;

  for (const v of targetVars) {
    let miss = 0;
    for (const r of rows) {
      if (toLbl(r[v]) === null) miss++;
    }
    totalMissing += miss;
    const pct = (100 * miss) / nRows;
    tableRows.push([v, varMap.get(v)?.type ?? "numeric", nRows - miss, miss, `${rn(pct, 1)}%`]);
    if (miss > 0 || chartData.length < 15) {
      chartData.push({ variable: v, "% Perdidos": rn(pct, 1) });
    }
  }

  let completeRows = 0;
  const patternMap = new Map<string, number>();
  for (const r of rows) {
    const missCols = targetVars.filter((v) => toLbl(r[v]) === null);
    if (missCols.length === 0) completeRows++;
    const key = missCols.length === 0 ? "Completo (0 perdidos)" : missCols.slice(0, 4).join(", ") + (missCols.length > 4 ? ` (+${missCols.length - 4})` : "");
    patternMap.set(key, (patternMap.get(key) ?? 0) + 1);
  }
  const patternRows: Cell[][] = Array.from(patternMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([pat, cnt]) => [pat, cnt, `${rn((100 * cnt) / nRows, 1)}%`]);

  const totalCells = nRows * targetVars.length;
  return {
    title: "Auditoría de valores perdidos (Missing Data)",
    tables: [
      {
        title: "Completitud por variable",
        columns: ["Variable", "Tipo", "Válidos", "Perdidos", "% Perdidos"],
        rows: tableRows,
        note: `Casos completos (sin ningún dato perdido en ${targetVars.length} variables): ${completeRows}/${nRows} (${rn((100 * completeRows) / nRows, 1)}%).`,
      },
      {
        title: "Patrones de valores perdidos más frecuentes",
        columns: ["Patrón de ausencia", "Registros", "% Cohorte"],
        rows: patternRows,
        note: "",
      },
    ],
    charts: [{ type: "bar", title: "Porcentaje de valores perdidos por variable", x: "variable", series: ["% Perdidos"], data: chartData, meta: {} }],
    summary: `Completitud global ${rn(100 - (100 * totalMissing) / Math.max(1, totalCells), 1)}%: ${completeRows}/${nRows} casos completos y ${totalMissing} celdas perdidas.`,
  };
}

export function runRmAnova(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const vars = (params.vars as string[]) || [];
  if (vars.length < 3) throw new StatsAdvError("ANOVA de medidas repetidas requiere al menos 3 momentos.");
  needCols(rows, vars);

  const series = vars.map((v) => {
    const meta = varMap.get(v);
    const isOrd = meta?.type === "ordinal";
    const lv = isOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[v])).filter((x): x is string => x !== null), meta?.levels) : [];
    return rows.map((r) => toNumericOrOrdinal(r[v], lv, isOrd));
  });
  const complete: number[][] = [];
  for (let i = 0; i < rows.length; i++) {
    const rowVals = series.map((s) => s[i]);
    if (rowVals.every((x) => x !== null)) complete.push(rowVals as number[]);
  }
  const N = complete.length;
  const k = vars.length;
  if (N < 3) throw new StatsAdvError("Se necesitan al menos 3 sujetos con mediciones completas en todos los momentos.");

  const grandMean = mean(complete.flat());
  const subjMeans = complete.map((r) => mean(r));
  const condMeans = Array.from({ length: k }, (_, j) => mean(complete.map((r) => r[j])));

  const ssTotal = complete.reduce((acc, r) => acc + r.reduce((s, x) => s + (x - grandMean) ** 2, 0), 0);
  const ssSubj = k * subjMeans.reduce((s, m) => s + (m - grandMean) ** 2, 0);
  const ssCond = N * condMeans.reduce((s, m) => s + (m - grandMean) ** 2, 0);
  const ssErr = Math.max(0, ssTotal - ssSubj - ssCond);

  const dfCond = k - 1;
  const dfErr = (N - 1) * (k - 1);
  const msCond = ssCond / dfCond;
  const msErr = dfErr > 0 ? ssErr / dfErr : 0;
  const fStat = msErr > 0 ? msCond / msErr : 0;
  const pF = fPvalAdv(fStat, dfCond, dfErr);
  const partialEta2 = ssCond + ssErr > 0 ? ssCond / (ssCond + ssErr) : 0;

  // Greenhouse-Geisser epsilon from double-centered covariance matrix
  const Ydc = complete.map((r, i) => r.map((x, j) => x - subjMeans[i] - condMeans[j] + grandMean));
  const S: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (let a = 0; a < k; a++) {
    for (let b = 0; b < k; b++) {
      let s = 0;
      for (let i = 0; i < N; i++) s += Ydc[i][a] * Ydc[i][b];
      S[a][b] = s / Math.max(1, N - 1);
    }
  }
  let traceS = 0;
  let sumS2 = 0;
  for (let a = 0; a < k; a++) {
    traceS += S[a][a];
    for (let b = 0; b < k; b++) sumS2 += S[a][b] * S[a][b];
  }
  const epsGG = sumS2 > 0 ? Math.min(1, Math.max(1 / (k - 1), (traceS * traceS) / ((k - 1) * sumS2))) : 1;
  const pGG = fPvalAdv(fStat, dfCond * epsGG, dfErr * epsGG);

  // Pairwise paired t-tests with Holm correction
  const rawPairs: { a: string; b: string; diff: number; p: number }[] = [];
  for (let a = 0; a < k; a++) {
    for (let b = a + 1; b < k; b++) {
      const d = complete.map((r) => r[b] - r[a]);
      const dm = mean(d);
      const dsd = sd(d, dm);
      const se = dsd / Math.sqrt(N);
      const t = se > 0 ? dm / se : 0;
      rawPairs.push({ a: vars[a], b: vars[b], diff: dm, p: tPvalAdv(t, N - 1) });
    }
  }
  const adjP = holmAdjust(rawPairs.map((r) => r.p));

  const descRows: Cell[][] = vars.map((v, j) => {
    const arr = complete.map((r) => r[j]);
    const m = condMeans[j];
    const s = sd(arr, m);
    const se = s / Math.sqrt(N);
    const tc = tCritAdv(N - 1);
    return [v, N, rn(m, 3), rn(s, 3), `${rn(m - tc * se, 3)} – ${rn(m + tc * se, 3)}`];
  });

  return {
    title: `ANOVA de medidas repetidas (${vars.join(" · ")})`,
    tables: [
      { title: "Medias marginales por momento", columns: ["Momento", "N", "Media", "DE", "IC 95% media"], rows: descRows, note: "" },
      {
        title: "Efecto intrasujeto y corrección de esfericidad",
        columns: ["Prueba", "F", "gl₁", "gl₂", "ε (GG)", "p", "η² parcial"],
        rows: [
          ["Esfericidad asumida", rn(fStat, 3), dfCond, dfErr, "1.000", fp(pF), rn(partialEta2, 3)],
          ["Greenhouse-Geisser", rn(fStat, 3), rn(dfCond * epsGG, 2), rn(dfErr * epsGG, 2), rn(epsGG, 3), fp(pGG), rn(partialEta2, 3)],
        ],
        note: "Se recomienda interpretar el p corregido por Greenhouse-Geisser cuando ε < 0.75.",
      },
      {
        title: "Comparaciones pareadas post hoc (Holm-Bonferroni)",
        columns: ["Momento 1", "Momento 2", "Diferencia (M₂−M₁)", "p bruta", "p ajustada (Holm)"],
        rows: rawPairs.map((r, i) => [r.a, r.b, rn(r.diff, 3), fp(r.p), fp(adjP[i])]),
        note: "",
      },
    ],
    charts: [
      {
        type: "line",
        title: "Trayectoria de medias longitudinales",
        x: "momento",
        series: ["Media"],
        data: vars.map((v, j) => ({ momento: v, Media: rn(condMeans[j], 3) })),
        meta: {},
      },
    ],
    summary: `ANOVA medidas repetidas (N=${N}): F = ${rn(fStat, 2)}, p = ${fp(pF)} (Greenhouse-Geisser ε=${rn(epsGG, 2)}, p=${fp(pGG)}), η² parcial = ${rn(partialEta2, 3)}.`,
  };
}

export function runIcc(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const vars = (params.vars as string[]) || [];
  const rawType = String(params.icc_type || "ICC2_1");
  const iccMode: "ICC2_1" | "ICC3_1" | "ICC2_k" =
    rawType === "consistency" || rawType === "ICC3_1"
      ? "ICC3_1"
      : rawType === "ICC2_k"
        ? "ICC2_k"
        : "ICC2_1";
  if (vars.length < 2) throw new StatsAdvError("El ICC requiere al menos 2 evaluadores o mediciones.");
  needCols(rows, vars);

  const series = vars.map((v) => {
    const meta = varMap.get(v);
    const isOrd = meta?.type === "ordinal";
    const lv = isOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[v])).filter((x): x is string => x !== null), meta?.levels) : [];
    return rows.map((r) => toNumericOrOrdinal(r[v], lv, isOrd));
  });
  const complete: number[][] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = series.map((s) => s[i]);
    if (r.every((x) => x !== null)) complete.push(r as number[]);
  }
  const n = complete.length;
  const k = vars.length;
  if (n < 3) throw new StatsAdvError("Se necesitan al menos 3 sujetos con mediciones completas.");

  const gm = mean(complete.flat());
  const rowMeans = complete.map((r) => mean(r));
  const colMeans = Array.from({ length: k }, (_, j) => mean(complete.map((r) => r[j])));
  const ssTotal = complete.reduce((acc, r) => acc + r.reduce((s, x) => s + (x - gm) ** 2, 0), 0);
  const ssR = k * rowMeans.reduce((s, m) => s + (m - gm) ** 2, 0);
  const ssC = n * colMeans.reduce((s, m) => s + (m - gm) ** 2, 0);
  const ssE = Math.max(1e-12, ssTotal - ssR - ssC);

  const df1 = n - 1;
  const df2 = (n - 1) * (k - 1);
  const msR = ssR / df1;
  const msC = ssC / Math.max(1, k - 1);
  const msE = ssE / Math.max(1, df2);

  // ICC(2,1), ICC(3,1), ICC(2,k), ICC(3,k)
  const icc21 = (msR - msE) / Math.max(1e-12, msR + (k - 1) * msE + (k * (msC - msE)) / n);
  const icc31 = (msR - msE) / Math.max(1e-12, msR + (k - 1) * msE);
  const icc2k = (msR - msE) / Math.max(1e-12, msR + (msC - msE) / n);
  const icc3k = msR > 0 ? (msR - msE) / msR : 0;

  const fVal = msE > 0 ? msR / msE : 0;
  const pVal = fPvalAdv(fVal, df1, df2);

  // Exact F-based CI for ICC(3,1) & ICC(3,k)
  const fL3 = fVal / fCritAdv(df1, df2, 0.025);
  const fU3 = fVal * fCritAdv(df2, df1, 0.025);
  const lo31 = Math.max(-1, Math.min(1, (fL3 - 1) / (fL3 + k - 1)));
  const hi31 = Math.max(-1, Math.min(1, (fU3 - 1) / (fU3 + k - 1)));
  const lo3k = Math.max(-1, Math.min(1, 1 - 1 / Math.max(1e-9, fL3)));
  const hi3k = Math.max(-1, Math.min(1, 1 - 1 / Math.max(1e-9, fU3)));

  // McGraw & Wong (1996) approximate CI for ICC(2,1) and ICC(2,k)
  const fj = msC / msE;
  const vn21 = (k - 1) * (n - 1) * Math.pow(k * icc21 * fj + n * (1 + (k - 1) * icc21) - k * icc21, 2);
  const vd21 = (n - 1) * Math.pow(k * icc21 * fj, 2) + Math.pow(n * (1 + (k - 1) * icc21) - k * icc21, 2);
  const vDf21 = Math.max(1, vn21 / Math.max(1e-9, vd21));
  const fL21 = fCritAdv(n - 1, vDf21, 0.025);
  const fU21 = fCritAdv(vDf21, n - 1, 0.025);
  const lo21 = Math.max(-1, Math.min(1, (n * (msR - fL21 * msE)) / (fL21 * (k * msC + (k * n - k - n) * msE) + n * msR)));
  const hi21 = Math.max(-1, Math.min(1, (n * (fU21 * msR - msE)) / (k * msC + (k * n - k - n) * msE + n * fU21 * msR)));

  const vn2k = (k - 1) * (n - 1) * Math.pow(k * icc2k * fj + n * (1 + (k - 1) * icc2k) - k * icc2k, 2);
  const vd2k = (n - 1) * Math.pow(k * icc2k * fj, 2) + Math.pow(n * (1 + (k - 1) * icc2k) - k * icc2k, 2);
  const vDf2k = Math.max(1, vn2k / Math.max(1e-9, vd2k));
  const fL2k = fCritAdv(n - 1, vDf2k, 0.025);
  const fU2k = fCritAdv(vDf2k, n - 1, 0.025);
  const lo2k = Math.max(-1, Math.min(1, (n * (msR - fL2k * msE)) / (fL2k * (msC - msE) + n * msR)));
  const hi2k = Math.max(-1, Math.min(1, (n * (fU2k * msR - msE)) / ((msC - msE) + n * fU2k * msR)));

  const primary = iccMode === "ICC3_1" ? icc31 : iccMode === "ICC2_k" ? icc2k : icc21;
  const [pLo, pHi] = iccMode === "ICC3_1" ? [lo31, hi31] : iccMode === "ICC2_k" ? [lo2k, hi2k] : [lo21, hi21];
  const primaryLabel =
    iccMode === "ICC3_1"
      ? "ICC(3,1) consistencia"
      : iccMode === "ICC2_k"
        ? "ICC(2,k) acuerdo promedio"
        : "ICC(2,1) acuerdo absoluto";

  const kooLi =
    primary < 0.5 ? "Pobre (<0.50)" : primary < 0.75 ? "Moderada (0.50–0.75)" : primary < 0.9 ? "Buena (0.75–0.90)" : "Excelente (≥0.90)";

  const charts: ResultChart[] = [];
  if (k === 2) {
    charts.push({
      type: "scatter",
      title: `Acuerdo entre ${vars[0]} y ${vars[1]}`,
      x: "x",
      series: ["y"],
      data: complete.slice(0, 800).map((r) => ({ x: rn(r[0], 4), y: rn(r[1], 4) })),
      meta: {
        slope: 1,
        intercept: 0,
        xlabel: vars[0],
        ylabel: vars[1],
        xmin: rn(Math.min(...complete.map((r) => r[0])), 4),
        xmax: rn(Math.max(...complete.map((r) => r[0])), 4),
      },
    });
  }

  return {
    title: `Coeficiente de Correlación Intraclase (ICC): ${vars.join(" vs ")}`,
    tables: [
      {
        title: "Estimaciones de fiabilidad (Shrout & Fleiss / McGraw & Wong)",
        columns: ["Modelo ICC", "Descripción", "ICC", "IC 95%", "F", "p", "Koo & Li (2016)"],
        rows: [
          ["ICC(2,1)", "Acuerdo absoluto (medición única)", rn(icc21, 3), `${rn(lo21, 3)} – ${rn(hi21, 3)}`, rn(fVal, 2), fp(pVal), iccMode === "ICC2_1" ? kooLi : "—"],
          ["ICC(3,1)", "Consistencia (medición única)", rn(icc31, 3), `${rn(lo31, 3)} – ${rn(hi31, 3)}`, rn(fVal, 2), fp(pVal), iccMode === "ICC3_1" ? kooLi : "—"],
          ["ICC(2,k)", "Acuerdo absoluto (media de k)", rn(icc2k, 3), `${rn(lo2k, 3)} – ${rn(hi2k, 3)}`, rn(fVal, 2), fp(pVal), iccMode === "ICC2_k" ? kooLi : "—"],
          ["ICC(3,k)", "Consistencia (media de k)", rn(icc3k, 3), `${rn(lo3k, 3)} – ${rn(hi3k, 3)}`, rn(fVal, 2), fp(pVal), "—"],
        ],
        note: `N = ${n} sujetos, k = ${k} evaluadores. Modelo principal seleccionado: ${primaryLabel} = ${rn(primary, 3)} (IC 95%: ${rn(pLo, 3)}–${rn(pHi, 3)}).`,
      },
    ],
    charts,
    summary: `${primaryLabel} = ${rn(primary, 3)} (IC95%: ${rn(pLo, 3)}–${rn(pHi, 3)}), p = ${fp(pVal)} → fiabilidad ${kooLi}.`,
  };
}

export function runNegBinReg(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varTypes: Record<string, VarType>
): Omit<AnalysisResult, "test"> {
  const outcome = params.outcome as string;
  const predictors = (params.predictors as string[]) || [];
  if (!outcome || !predictors.length) throw new StatsAdvError("Selecciona variable de conteo y predictores.");
  needCols(rows, [outcome, ...predictors]);

  const catLevels: Record<string, string[]> = {};
  for (const pv of predictors) {
    if ((varTypes[pv] ?? "numeric") !== "numeric") {
      const lvs = getLevels(rows.map((r) => toLbl(r[pv])));
      if (lvs.length < 2) throw new StatsAdvError(`El predictor '${pv}' necesita al menos 2 categorías.`);
      catLevels[pv] = lvs;
    }
  }

  const termNames = ["Constante"];
  for (const pv of predictors) {
    if (catLevels[pv]) {
      for (let i = 1; i < catLevels[pv].length; i++) termNames.push(`${pv}: ${catLevels[pv][i]}`);
    } else termNames.push(pv);
  }

  const X: number[][] = [];
  const y: number[] = [];
  for (const r of rows) {
    const yv = toNum(r[outcome]);
    if (yv === null || yv < 0) continue;
    const xRow = [1];
    let ok = true;
    for (const pv of predictors) {
      if (catLevels[pv]) {
        const l = toLbl(r[pv]);
        if (l === null) {
          ok = false;
          break;
        }
        for (let i = 1; i < catLevels[pv].length; i++) xRow.push(l === catLevels[pv][i] ? 1 : 0);
      } else {
        const v = toNum(r[pv]);
        if (v === null) {
          ok = false;
          break;
        }
        xRow.push(v);
      }
    }
    if (ok) {
      X.push(xRow);
      y.push(yv);
    }
  }
  const n = X.length;
  const p = termNames.length;
  if (n < p + 4) throw new StatsAdvError("No hay suficientes casos completos para el modelo Binomial Negativo.");

  const yMean = Math.max(1e-3, mean(y));
  const yVar = y.reduce((s, v) => s + (v - yMean) ** 2, 0) / Math.max(1, n - 1);
  let alpha = Math.max(0.05, Math.min(5, (yVar - yMean) / Math.max(1e-3, yMean * yMean)));
  let beta = new Array(p).fill(0);
  beta[0] = Math.log(yMean);
  let invInfo: number[][] | null = null;

  for (let outer = 0; outer < 6; outer++) {
    for (let iter = 0; iter < 30; iter++) {
      const grad = new Array(p).fill(0);
      const info: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
      for (let i = 0; i < n; i++) {
        const eta = Math.max(-15, Math.min(15, X[i].reduce((s, v, j) => s + v * beta[j], 0)));
        const mu = Math.exp(eta);
        const w = mu / (1 + alpha * mu);
        const score = (y[i] - mu) / (1 + alpha * mu);
        for (let j = 0; j < p; j++) {
          grad[j] += X[i][j] * score;
          for (let k = 0; k < p; k++) info[j][k] += X[i][j] * X[i][k] * w;
        }
      }
      const inv = invertMatrix(info);
      if (!inv) break;
      invInfo = inv;
      const step = matMulVec(inv, grad);
      beta = beta.map((b, j) => b + step[j]);
      if (Math.max(...step.map(Math.abs)) < 1e-6) break;
    }
    // Method-of-moments update for dispersion alpha
    let pearsonChi = 0;
    let sumInvMu = 0;
    for (let i = 0; i < n; i++) {
      const mu = Math.exp(Math.max(-15, Math.min(15, X[i].reduce((s, v, j) => s + v * beta[j], 0))));
      pearsonChi += ((y[i] - mu) ** 2) / Math.max(1e-6, mu);
      sumInvMu += 1 / Math.max(1e-3, mu);
    }
    const newAlpha = Math.max(0.001, Math.min(10, (pearsonChi - (n - p)) / Math.max(1, n)));
    if (Math.abs(newAlpha - alpha) < 1e-3 || sumInvMu < 0) break;
    alpha = newAlpha;
  }

  if (!invInfo) throw new StatsAdvError("El modelo Binomial Negativo no convergió.");

  const coefRows: Cell[][] = [];
  const irrChart: Record<string, Cell>[] = [];
  termNames.forEach((t, j) => {
    const se = Math.sqrt(Math.max(0, invInfo![j][j]));
    const z = se > 0 ? beta[j] / se : 0;
    const pVal = 2 * (1 - normCdfAdv(Math.abs(z)));
    const irr = Math.exp(beta[j]);
    const lo = Math.exp(beta[j] - 1.96 * se);
    const hi = Math.exp(beta[j] + 1.96 * se);
    coefRows.push([t, rn(beta[j], 4), rn(se, 4), rn(z, 3), fp(pVal), rn(irr, 3), `${rn(lo, 3)} – ${rn(hi, 3)}`]);
    if (t !== "Constante") irrChart.push({ category: t, IRR: rn(irr, 3) });
  });

  return {
    title: `Regresión Binomial Negativa (sobredispersión): ${outcome}`,
    tables: [
      {
        title: "Resumen del modelo",
        columns: ["N", "Dispersión (α)", "Media desenlace", "Varianza desenlace"],
        rows: [[n, rn(alpha, 3), rn(yMean, 2), rn(yVar, 2)]],
        note: "α > 0 modela explícitamente la sobredispersión respecto a Poisson.",
      },
      {
        title: "Coeficientes (Razones de Tasas de Incidencia · IRR)",
        columns: ["Término", "β", "EE", "z", "p", "IRR", "IC 95% IRR"],
        rows: coefRows,
        note: "",
      },
    ],
    charts: [{ type: "bar", title: "Razones de Tasas de Incidencia (IRR)", x: "category", series: ["IRR"], data: irrChart, meta: { refline: 1 } }],
    summary: `Binomial Negativa (N=${n}): α = ${rn(alpha, 3)}, ${predictors.length} predictor(es).`,
  };
}

export function runIncidencePrevalence(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>
): Omit<AnalysisResult, "test"> {
  const outCol = params.outcome as string;
  const grpCol = (params.group as string) || "";
  const timeCol = (params.time as string) || "";
  needCols(rows, [outCol, ...(grpCol ? [grpCol] : []), ...(timeCol ? [timeCol] : [])]);

  const toEv = (v: Cell | undefined): 0 | 1 | null => {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    const n = toNum(v);
    if (n === 1) return 1;
    if (n === 0) return 0;
    const s = String(v).trim().toLowerCase();
    if (["si", "sí", "yes", "true", "positivo", "evento"].includes(s)) return 1;
    if (["no", "false", "negativo", "censura"].includes(s)) return 0;
    return null;
  };

  const evalLevels = () => {
    if (!grpCol) return ["Cohorte total"];
    return getLevels(rows.map((r) => toLbl(r[grpCol])));
  };
  const levels = evalLevels();
  const tableRows: Cell[][] = [];
  const chartData: Record<string, Cell>[] = [];

  for (const lv of levels) {
    let cases = 0;
    let total = 0;
    let ptSum = 0;
    for (const r of rows) {
      if (grpCol && toLbl(r[grpCol]) !== lv) continue;
      const ev = toEv(r[outCol]);
      if (ev === null) continue;
      if (timeCol) {
        const t = toNum(r[timeCol]);
        if (t === null || t < 0) continue;
        ptSum += t;
      }
      total++;
      if (ev === 1) cases++;
    }
    if (!total) continue;
    const prev = cases / total;
    const [lo, hi] = wilsonCI(cases, total);
    if (timeCol && ptSum > 0) {
      const rate1000 = (cases / ptSum) * 1000;
      const rateLo = cases > 0 ? ((cases * Math.pow(1 - 1 / (9 * cases) - 1.96 / (3 * Math.sqrt(cases)), 3)) / ptSum) * 1000 : 0;
      const rateHi = (((cases + 1) * Math.pow(1 - 1 / (9 * (cases + 1)) + 1.96 / (3 * Math.sqrt(cases + 1)), 3)) / ptSum) * 1000;
      tableRows.push([lv, cases, total, `${rn(prev * 100, 1)}% (${rn(lo * 100, 1)}–${rn(hi * 100, 1)}%)`, rn(ptSum, 1), `${rn(rate1000, 2)} (${rn(rateLo, 2)}–${rn(rateHi, 2)})`]);
    } else {
      tableRows.push([lv, cases, total, `${rn(prev * 100, 1)}%`, `${rn(lo * 100, 1)}% – ${rn(hi * 100, 1)}%`]);
    }
    chartData.push({ grupo: lv, "Prevalencia (%)": rn(prev * 100, 1) });
  }

  if (!tableRows.length) throw new StatsAdvError("No hay observaciones válidas para calcular incidencia/prevalencia.");

  return {
    title: `Incidencia y Prevalencia: ${outCol}${grpCol ? ` por ${grpCol}` : ""}`,
    tables: [
      {
        title: timeCol ? "Incidencia acumulada y densidad por personas-tiempo" : "Prevalencia / Incidencia acumulada (IC 95% de Wilson)",
        columns: timeCol
          ? ["Estrato", "Casos", "N", "Incidencia acumulada (IC 95%)", "Personas-tiempo", "Tasa / 1000 p-t (IC 95% Byar)"]
          : ["Estrato", "Casos", "N", "Prevalencia / Incidencia", "IC 95% (Wilson)"],
        rows: tableRows,
        note: timeCol ? "IC 95% de densidad de incidencia calculado por aproximación exacta de Byar." : "IC 95% binomial calculado mediante método de Wilson.",
      },
    ],
    charts: [{ type: "bar", title: `Proporción de casos (${outCol}) %`, x: "grupo", series: ["Prevalencia (%)"], data: chartData, meta: {} }],
    summary: `Calculadas métricas epidemiológicas para ${outCol} en ${tableRows.length} estrato(s).`,
  };
}

export function runSampleSizeAdv(params: Record<string, unknown>): Omit<AnalysisResult, "test"> {
  const calcMode = (params.calc_mode as string) === "power" ? "power" : "sample_size";
  const design = (params.design as string) || "two_proportions";
  const alpha = Math.min(0.25, Math.max(0.001, Number(params.alpha ?? 0.05)));
  const targetPower = Math.min(0.99, Math.max(0.5, Number(params.power ?? 0.8)));
  const ratio = Math.min(10, Math.max(0.1, Number(params.ratio ?? 1)));
  const zAlpha = normInvAdv(1 - alpha / 2);

  const calcPower = (n1Val: number): number => {
    if (design === "two_means") {
      const diff = Math.abs(Number(params.diff ?? 10));
      const sigma = Math.max(1e-6, Number(params.sd_val ?? 15));
      const se = sigma * Math.sqrt(1 / n1Val + 1 / (n1Val * ratio));
      return se > 0 ? normCdfAdv(diff / se - zAlpha) : 0;
    }
    if (design === "correlation") {
      const r = Math.min(0.99, Math.max(0.05, Math.abs(Number(params.r_val ?? 0.3))));
      const zr = 0.5 * Math.log((1 + r) / (1 - r));
      return n1Val > 3 ? normCdfAdv(zr * Math.sqrt(n1Val - 3) - zAlpha) : 0;
    }
    let p1 = Math.min(0.99, Math.max(0.005, Number(params.p1 ?? 0.3)));
    let p2 = Math.min(0.99, Math.max(0.005, Number(params.p2 ?? 0.15)));
    if (design === "cohort_rr") {
      const rrVal = Math.max(1.05, Number(params.rr_val ?? 2));
      p1 = Math.min(0.95, p2 * rrVal);
    }
    const n2Val = n1Val * ratio;
    const pBar = (p1 + ratio * p2) / (1 + ratio);
    const se0 = Math.sqrt(pBar * (1 - pBar) * (1 / n1Val + 1 / n2Val));
    const se1 = Math.sqrt((p1 * (1 - p1)) / n1Val + (p2 * (1 - p2)) / n2Val);
    return se1 > 0 ? normCdfAdv((Math.abs(p1 - p2) - zAlpha * se0) / se1) : 0;
  };

  if (calcMode === "power") {
    const n1In = Math.max(3, Math.round(Number(params.n1 ?? 50)));
    const n2In = design === "correlation" ? 0 : Math.ceil(n1In * ratio);
    const achPower = calcPower(n1In);
    const curvePts: Record<string, Cell>[] = [];
    const maxN = Math.max(20, Math.ceil(n1In * 1.8));
    const step = Math.max(1, Math.floor(maxN / 12));
    for (let k = Math.max(5, step); k <= maxN; k += step) {
      curvePts.push({ N: `N=${design === "correlation" ? k : Math.ceil(k * (1 + ratio))}`, "Potencia (%)": rn(calcPower(k) * 100, 1) });
    }
    return {
      title: "Cálculo de potencia estadística alcanzada",
      tables: [
        {
          title: `Potencia para N = ${n1In + n2In} (${design})`,
          columns: ["Parámetro", "Valor"],
          rows: [
            ["Nivel de significación (α bilateral)", alpha],
            [design === "correlation" ? "Sujetos (N)" : "Grupo 1 (n₁) / Grupo 2 (n₂)", design === "correlation" ? n1In : `${n1In} / ${n2In}`],
            ["Potencia alcanzada (1 − β)", `${rn(achPower * 100, 1)}%`],
          ],
          note: "Cálculo inverso de potencia estadística post-hoc o de viabilidad muestral.",
        },
      ],
      charts: [{ type: "bar", title: "Curva de potencia según N", x: "N", series: ["Potencia (%)"], data: curvePts, meta: {} }],
      summary: `Con N = ${n1In + n2In} y α = ${alpha}, la potencia alcanzada es ${rn(achPower * 100, 1)}%.`,
    };
  }

  let n1 = 10;
  let n2 = 10;
  let descLabel = "";
  const zBeta = normInvAdv(targetPower);
  if (design === "two_means") {
    const diff = Math.abs(Number(params.diff ?? 10));
    const sigma = Math.max(1e-6, Number(params.sd_val ?? 15));
    if (diff <= 0) throw new StatsAdvError("La diferencia mínima esperada entre medias debe ser > 0.");
    n1 = Math.ceil((1 + 1 / ratio) * Math.pow((zAlpha + zBeta) * (sigma / diff), 2));
    n2 = Math.ceil(n1 * ratio);
    descLabel = `Comparación de 2 medias independientes (Δ = ${diff}, DE = ${sigma})`;
  } else if (design === "correlation") {
    const r = Math.min(0.99, Math.max(0.05, Math.abs(Number(params.r_val ?? 0.3))));
    const zr = 0.5 * Math.log((1 + r) / (1 - r));
    n1 = Math.ceil(Math.pow((zAlpha + zBeta) / zr, 2) + 3);
    n2 = 0;
    descLabel = `Estudio de correlación lineal (r esperado = ${r})`;
  } else {
    let p1 = Math.min(0.99, Math.max(0.005, Number(params.p1 ?? 0.3)));
    const p2 = Math.min(0.99, Math.max(0.005, Number(params.p2 ?? 0.15)));
    if (design === "cohort_rr") {
      const rrVal = Math.max(1.05, Number(params.rr_val ?? 2));
      p1 = Math.min(0.95, p2 * rrVal);
      descLabel = `Estudio de cohortes (RR = ${rrVal}, incidencia no expuestos = ${rn(p2 * 100, 1)}%)`;
    } else {
      descLabel = `Comparación de 2 proporciones (p₁ = ${rn(p1 * 100, 1)}% vs p₂ = ${rn(p2 * 100, 1)}%)`;
    }
    if (Math.abs(p1 - p2) < 0.005) throw new StatsAdvError("Las proporciones p₁ y p₂ deben ser distintas.");
    const pBar = (p1 + ratio * p2) / (1 + ratio);
    const num = zAlpha * Math.sqrt((1 + 1 / ratio) * pBar * (1 - pBar)) + zBeta * Math.sqrt(p1 * (1 - p1) + (p2 * (1 - p2)) / ratio);
    n1 = Math.ceil(Math.pow(num / Math.abs(p1 - p2), 2));
    n2 = Math.ceil(n1 * ratio);
  }

  const nTotal = n1 + n2;
  const nTotal15 = Math.ceil(nTotal / 0.85);
  const curvePts: Record<string, Cell>[] = [];
  const maxN1 = Math.max(20, Math.ceil(n1 * 1.6));
  const step = Math.max(1, Math.floor(maxN1 / 12));
  for (let k = Math.max(5, step); k <= maxN1; k += step) {
    const tot = design === "correlation" ? k : Math.ceil(k * (1 + ratio));
    curvePts.push({ N: `N=${tot}`, "Potencia (%)": rn(calcPower(k) * 100, 1) });
  }

  return {
    title: "Cálculo de tamaño muestral y potencia estadística",
    tables: [
      {
        title: descLabel,
        columns: ["Parámetro", "Valor"],
        rows: [
          ["Nivel de significación (α bilateral)", alpha],
          ["Potencia estadística (1 − β)", `${rn(targetPower * 100, 0)}%`],
          [design === "correlation" ? "Sujetos requeridos (N)" : "Grupo 1 (n₁)", n1],
          ...(design === "correlation" ? [] : [["Grupo 2 (n₂)", n2]]),
          ["Tamaño muestral total requerido (N)", nTotal],
          ["Ajustado por 15% de pérdidas en seguimiento", nTotal15],
        ],
        note: "Fórmula bilateral estándar (Kelsey / Fleiss / Fisher-z según diseño).",
      },
    ],
    charts: [{ type: "bar", title: "Curva de potencia alcanzada según tamaño muestral", x: "N", series: ["Potencia (%)"], data: curvePts, meta: {} }],
    summary: `Tamaño muestral necesario: N = ${nTotal}${design === "correlation" ? "" : ` (n₁=${n1}, n₂=${n2})`} para α=${alpha} y potencia ${rn(targetPower * 100, 0)}% (${nTotal15} considerando 15% de pérdidas).`,
  };
}

export function runMultipleTesting(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>,
  mannWhitneyFn: (xa: number[], xb: number[]) => number,
  kruskalFn: (groups: number[][]) => number
): Omit<AnalysisResult, "test"> {
  const mode = (params.mode as string) === "pvalues" ? "pvalues" : "screen";
  const method = (params.method as string) || "fdr_bh";
  const alpha = 0.05;
  const items: { label: string; testLabel: string; p: number }[] = [];

  if (mode === "pvalues") {
    const pvals = (params.pvalues as number[]) || [];
    const labels = (params.labels as string[]) || [];
    if (pvals.length < 2) throw new StatsAdvError("Introduce al menos 2 valores p para aplicar corrección múltiple.");
    pvals.forEach((pv, i) => {
      items.push({ label: labels[i] || `Hipótesis ${i + 1}`, testLabel: "Valor p directo", p: pv });
    });
  } else {
    const gv = params.group as string;
    const vars = (params.vars as string[]) || [];
    if (!gv || vars.length < 2) throw new StatsAdvError("Selecciona variable de agrupación y al menos 2 variables de cribado.");
    needCols(rows, [gv, ...vars]);
    const gRaw = rows.map((r) => toLbl(r[gv]));
    const levels = getLevels(gRaw);
    if (levels.length < 2) throw new StatsAdvError(`La variable '${gv}' necesita al menos 2 categorías.`);

    for (const v of vars) {
      if (v === gv) continue;
      const meta = varMap.get(v);
      const vtype = meta?.type ?? "numeric";
      if (vtype === "numeric" || vtype === "ordinal") {
        const isOrd = vtype === "ordinal";
        const lvOrd = isOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[v])).filter((x): x is string => x !== null), meta?.levels) : [];
        const grps = levels
          .map((lv) =>
            rows
              .map((r, i) => (gRaw[i] === lv ? toNumericOrOrdinal(r[v], lvOrd, isOrd) : null))
              .filter((x): x is number => x !== null)
          )
          .filter((g) => g.length > 0);
        if (grps.length === 2) items.push({ label: v, testLabel: "Mann-Whitney U", p: mannWhitneyFn(grps[0], grps[1]) });
        else if (grps.length > 2) items.push({ label: v, testLabel: "Kruskal-Wallis", p: kruskalFn(grps) });
      } else {
        const pairs = rows
          .map((r, i) => [toLbl(r[v]), gRaw[i]] as [string | null, string | null])
          .filter((p): p is [string, string] => p[0] !== null && p[1] !== null);
        const rLvs = getLevels(pairs.map((p) => p[0]));
        if (rLvs.length >= 2) {
          const ct = rLvs.map((rl) => levels.map((gl) => pairs.filter((p) => p[0] === rl && p[1] === gl).length));
          const rTot = ct.map((r) => r.reduce((s, x) => s + x, 0));
          const cTot = levels.map((_, j) => ct.reduce((s, r) => s + r[j], 0));
          const n = rTot.reduce((s, x) => s + x, 0);
          let chi = 0;
          for (let i = 0; i < rLvs.length; i++) {
            for (let j = 0; j < levels.length; j++) {
              const exp = (rTot[i] * cTot[j]) / Math.max(1, n);
              if (exp > 0) chi += (ct[i][j] - exp) ** 2 / exp;
            }
          }
          items.push({ label: v, testLabel: "χ² Pearson", p: chi2PvalAdv(chi, (rLvs.length - 1) * (levels.length - 1)) });
        }
      }
    }
    if (items.length < 2) throw new StatsAdvError("Se requieren al menos 2 contrastes válidos para ajustar multiplicidad.");
  }

  const rawP = items.map((i) => i.p);
  const m = rawP.length;
  const pBonf = rawP.map((p) => Math.min(1, p * m));
  const pHolm = holmAdjust(rawP);
  const pFdr = bhFdrAdjust(rawP);
  const active = method === "fdr_bh" ? pFdr : method === "holm" ? pHolm : pBonf;

  let sigRaw = 0;
  let sigAdj = 0;
  const outRows: Cell[][] = items.map((it, i) => {
    if (it.p < alpha) sigRaw++;
    if (active[i] < alpha) sigAdj++;
    return [it.label, it.testLabel, fp(it.p), fp(pBonf[i]), fp(pHolm[i]), fp(pFdr[i]), active[i] < alpha ? "Sí" : "No"];
  });

  const methodLbl = method === "fdr_bh" ? "Benjamini-Hochberg (FDR)" : method === "holm" ? "Holm-Bonferroni" : "Bonferroni";
  return {
    title: `Corrección por comparaciones múltiples (${methodLbl})`,
    tables: [
      {
        title: "Valores p brutos y ajustados",
        columns: ["Variable / Hipótesis", "Prueba", "p bruta", "p Bonferroni", "p Holm", "q FDR (BH)", `Significativo (${method})`],
        rows: outRows,
        note: "Benjamini-Hochberg (FDR) controla la tasa de falsos descubrimientos; Holm y Bonferroni controlan el error tipo I familiar.",
      },
    ],
    charts: [],
    summary: `${m} contrastes evaluados: ${sigRaw} significativos sin corregir vs ${sigAdj} tras ${methodLbl} (α=${alpha}).`,
  };
}

function extractOrderedSeries(rows: Record<string, Cell>[], outcome: string, timeCol?: string): { labels: string[]; y: number[] } {
  needCols(rows, timeCol ? [outcome, timeCol] : [outcome]);
  const items: { sortNum: number | null; sortStr: string; label: string; y: number; idx: number }[] = [];
  rows.forEach((r, idx) => {
    const yv = toNum(r[outcome]);
    if (yv === null) return;
    if (timeCol) {
      const lbl = toLbl(r[timeCol]);
      if (lbl === null) return;
      items.push({ sortNum: toNum(lbl), sortStr: lbl, label: lbl, y: yv, idx });
    } else {
      items.push({ sortNum: idx, sortStr: String(idx), label: `t=${idx + 1}`, y: yv, idx });
    }
  });
  if (timeCol) {
    items.sort((a, b) => {
      if (a.sortNum !== null && b.sortNum !== null) return a.sortNum - b.sortNum;
      return a.sortStr.localeCompare(b.sortStr, "es");
    });
  }
  if (items.length < 6) throw new StatsAdvError("Se requieren al menos 6 observaciones temporales válidas.");
  return { labels: items.map((i) => i.label), y: items.map((i) => i.y) };
}

export function runTsTrendSeasonal(rows: Record<string, Cell>[], params: Record<string, unknown>): Omit<AnalysisResult, "test"> {
  const outcome = params.outcome as string;
  const timeCol = (params.time as string) || undefined;
  const period = Math.max(2, Math.round(Number(params.period ?? 12)));
  const { labels, y } = extractOrderedSeries(rows, outcome, timeCol);
  const n = y.length;
  const tIdx = Array.from({ length: n }, (_, i) => i);

  // Mann-Kendall
  const { tau: tauMk, p: pMk } = kendallTauB(tIdx, y);

  // Theil-Sen median pairwise slope
  const slopes: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) slopes.push((y[j] - y[i]) / (j - i));
  }
  slopes.sort((a, b) => a - b);
  const senSlope = quantile(slopes, 0.5);

  // OLS slope
  const mx = mean(tIdx);
  const my = mean(y);
  const sxx = tIdx.reduce((s, x) => s + (x - mx) ** 2, 0);
  const sxy = tIdx.reduce((s, x, i) => s + (x - mx) * (y[i] - my), 0);
  const syy = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const olsSlope = sxx > 0 ? sxy / sxx : 0;
  const olsInt = my - olsSlope * mx;
  const r2 = sxx > 0 && syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;
  const sse = y.reduce((s, v, i) => s + (v - (olsInt + olsSlope * i)) ** 2, 0);
  const seSlope = n > 2 && sxx > 0 ? Math.sqrt(sse / (n - 2) / sxx) : 0;
  const pOls = seSlope > 0 ? tPvalAdv(olsSlope / seSlope, n - 2) : 1;

  // Classical additive decomposition if n >= 2 * period
  let effectivePeriod = 0;
  let trendLine = tIdx.map((i) => olsInt + olsSlope * i);
  let deseasonalized = [...y];
  let trendStrength: number | null = null;
  let seasonalStrength: number | null = null;
  const decompRows: Cell[][] = [];

  if (n >= 2 * period) {
    effectivePeriod = period;
    const half = Math.floor(period / 2);
    const ma = new Array<number>(n).fill(NaN);
    for (let i = half; i < n - half; i++) {
      let sum = 0;
      for (let k = -half; k <= half; k++) {
        const w = period % 2 === 0 && Math.abs(k) === half ? 0.5 : 1;
        sum += w * y[i + k];
      }
      ma[i] = sum / period;
    }
    const firstValid = ma.find((v) => Number.isFinite(v)) ?? my;
    const lastValid = [...ma].reverse().find((v) => Number.isFinite(v)) ?? my;
    trendLine = ma.map((v, i) => (Number.isFinite(v) ? v : i < half ? firstValid : lastValid));
    const detrended = y.map((v, i) => v - trendLine[i]);
    const phaseAvgs = new Array<number>(period).fill(0);
    for (let pIdx = 0; pIdx < period; pIdx++) {
      const vals: number[] = [];
      for (let i = pIdx; i < n; i += period) vals.push(detrended[i]);
      phaseAvgs[pIdx] = vals.length ? mean(vals) : 0;
    }
    const phaseMean = mean(phaseAvgs);
    const seasIdx = phaseAvgs.map((v) => v - phaseMean);
    const seasSeries = y.map((_, i) => seasIdx[i % period]);
    deseasonalized = y.map((v, i) => v - seasSeries[i]);
    const resid = y.map((v, i) => v - trendLine[i] - seasSeries[i]);
    const varR = resid.reduce((s, v) => s + v * v, 0) / n;
    const varSR = seasSeries.reduce((s, v, i) => s + (v + resid[i]) ** 2, 0) / n;
    const varTR = trendLine.reduce((s, v, i) => s + (v - my + resid[i]) ** 2, 0) / n;
    seasonalStrength = varSR > 0 ? Math.max(0, 1 - varR / varSR) : 0;
    trendStrength = varTR > 0 ? Math.max(0, 1 - varR / varTR) : 0;
    seasIdx.forEach((sv, idx) => decompRows.push([`Fase ${idx + 1}`, rn(sv, 3)]));
  }

  const step = Math.max(1, Math.floor(n / 150));
  const chartData: Record<string, Cell>[] = [];
  for (let i = 0; i < n; i += step) {
    chartData.push({
      t: labels[i],
      Observado: rn(y[i], 3),
      Tendencia: rn(trendLine[i], 3),
      ...(effectivePeriod ? { Desestacionalizada: rn(deseasonalized[i], 3) } : {}),
    });
  }

  const tables: ResultTable[] = [
    {
      title: "Análisis de tendencia (Mann-Kendall, Theil-Sen y OLS)",
      columns: ["N puntos", "τ Mann-Kendall", "p (Mann-Kendall)", "Pendiente Theil-Sen", "Pendiente OLS", "R² lineal", "p (OLS)", "Fuerza tendencia (F_T)", "Fuerza estacional (F_S)"],
      rows: [[n, rn(tauMk, 3), fp(pMk), rn(senSlope, 4), rn(olsSlope, 4), rn(r2, 3), fp(pOls), trendStrength !== null ? rn(trendStrength, 3) : "—", seasonalStrength !== null ? rn(seasonalStrength, 3) : "—"]],
      note: effectivePeriod ? `Descomposición estacional aditiva con período = ${period}.` : `Se requieren al menos ${2 * period} puntos para descomposición estacional de período ${period}.`,
    },
  ];
  if (decompRows.length) {
    tables.push({ title: `Índices estacionales aditivos (período = ${period})`, columns: ["Fase del ciclo", "Efecto estacional"], rows: decompRows, note: "" });
  }

  return {
    title: `Tendencia y estacionalidad: ${outcome}`,
    tables,
    charts: [{ type: "line", title: `Serie temporal y tendencia: ${outcome}`, x: "t", series: ["Observado", "Tendencia", ...(effectivePeriod ? ["Desestacionalizada"] : [])], data: chartData, meta: {} }],
    summary: `Mann-Kendall τ = ${rn(tauMk, 3)} (p = ${fp(pMk)}), pendiente Theil-Sen = ${rn(senSlope, 4)}/unidad${seasonalStrength !== null ? `, fuerza estacional = ${rn(seasonalStrength, 3)}.` : "."}`,
  };
}

export function runTsArima(rows: Record<string, Cell>[], params: Record<string, unknown>): Omit<AnalysisResult, "test"> {
  const outcome = params.outcome as string;
  const timeCol = (params.time as string) || undefined;
  let pOrd = Math.max(0, Math.min(3, Math.round(Number(params.p ?? 1))));
  let dOrd = Math.max(0, Math.min(2, Math.round(Number(params.d ?? 1))));
  const qOrd = Math.max(0, Math.min(2, Math.round(Number(params.q ?? 0))));
  const steps = Math.max(1, Math.min(36, Math.round(Number(params.forecast_steps ?? 6))));
  const autoOrder = params.auto_order !== false;

  const { labels, y } = extractOrderedSeries(rows, outcome, timeCol);
  const n = y.length;
  if (n < 10) throw new StatsAdvError("ARIMA requiere al menos 10 observaciones temporales.");

  // ACF & Ljung-Box on raw series
  const nlags = Math.max(2, Math.min(14, Math.floor(n / 2) - 1));
  const yMean = mean(y);
  const denom = y.reduce((s, v) => s + (v - yMean) ** 2, 0);
  const acfArr: number[] = [1];
  for (let lag = 1; lag <= nlags; lag++) {
    let num = 0;
    for (let i = lag; i < n; i++) num += (y[i] - yMean) * (y[i - lag] - yMean);
    acfArr.push(denom > 0 ? num / denom : 0);
  }
  const lbLag = Math.min(10, nlags);
  let lbQ = 0;
  for (let k = 1; k <= lbLag; k++) lbQ += (acfArr[k] * acfArr[k]) / (n - k);
  lbQ *= n * (n + 2);
  const lbP = chi2PvalAdv(lbQ, lbLag);

  // Simple Dickey-Fuller Δy_t = a + b * y_{t-1}
  const dy: number[] = [];
  const yLag: number[] = [];
  for (let i = 1; i < n; i++) {
    dy.push(y[i] - y[i - 1]);
    yLag.push(y[i - 1]);
  }
  const mx = mean(yLag);
  const mdy = mean(dy);
  const sxx = yLag.reduce((s, v) => s + (v - mx) ** 2, 0);
  const sxy = yLag.reduce((s, v, i) => s + (v - mx) * (dy[i] - mdy), 0);
  const dfSlope = sxx > 0 ? sxy / sxx : 0;
  const dfInt = mdy - dfSlope * mx;
  const dfSse = dy.reduce((s, v, i) => s + (v - (dfInt + dfSlope * yLag[i])) ** 2, 0);
  const dfSe = dy.length > 2 && sxx > 0 ? Math.sqrt(dfSse / (dy.length - 2) / sxx) : 1;
  const adfStat = dfSe > 0 ? dfSlope / dfSe : 0;
  // MacKinnon rough 5% critical ≈ -2.89
  const adfP = adfStat < -3.5 ? 0.008 : adfStat < -2.89 ? 0.042 : adfStat < -2.5 ? 0.11 : 0.45;

  const diffSeries = (arr: number[], d: number) => {
    let cur = [...arr];
    for (let k = 0; k < d; k++) cur = cur.slice(1).map((v, i) => v - cur[i]);
    return cur;
  };

  const fitAr = (dOrder: number, pOrder: number) => {
    const w = diffSeries(y, dOrder);
    const nw = w.length;
    if (nw <= pOrder + 3) return null;
    const X: number[][] = [];
    const target: number[] = [];
    for (let i = pOrder; i < nw; i++) {
      const row = [1];
      for (let lag = 1; lag <= pOrder; lag++) row.push(w[i - lag]);
      X.push(row);
      target.push(w[i]);
    }
    const mCols = pOrder + 1;
    const XtX: number[][] = Array.from({ length: mCols }, () => new Array(mCols).fill(0));
    const Xty = new Array<number>(mCols).fill(0);
    for (let i = 0; i < X.length; i++) {
      for (let j = 0; j < mCols; j++) {
        Xty[j] += X[i][j] * target[i];
        for (let k = 0; k < mCols; k++) XtX[j][k] += X[i][j] * X[i][k];
      }
    }
    const inv = invertMatrix(XtX);
    if (!inv) return null;
    const beta = matMulVec(inv, Xty);
    const resid = target.map((v, i) => v - X[i].reduce((s, xv, j) => s + xv * beta[j], 0));
    const sse = resid.reduce((s, r) => s + r * r, 0);
    const sigma2 = Math.max(1e-8, sse / resid.length);
    const aic = resid.length * Math.log(sigma2) + 2 * mCols;
    const bic = resid.length * Math.log(sigma2) + Math.log(resid.length) * mCols;
    return { beta, inv, resid, sigma2, aic, bic, w };
  };

  let best = fitAr(dOrd, pOrd);
  if (autoOrder) {
    let bestAic = Infinity;
    const dCands = adfP < 0.05 ? [0, 1] : [1, 0];
    for (const dc of dCands) {
      for (const pc of [0, 1, 2]) {
        const cand = fitAr(dc, pc);
        if (cand && cand.aic < bestAic) {
          bestAic = cand.aic;
          best = cand;
          dOrd = dc;
          pOrd = pc;
        }
      }
    }
  }
  if (!best) throw new StatsAdvError("No se pudo ajustar el modelo ARIMA a la serie temporal.");

  const rmse = Math.sqrt(best.sigma2);
  // Forecast on differenced scale then integrate back
  const wExt = [...best.w];
  for (let h = 0; h < steps; h++) {
    let pred = best.beta[0];
    for (let lag = 1; lag <= pOrd; lag++) {
      pred += best.beta[lag] * wExt[wExt.length - lag];
    }
    wExt.push(pred);
  }
  const newW = wExt.slice(best.w.length);
  const fcMean: number[] = [];
  if (dOrd === 0) {
    fcMean.push(...newW);
  } else if (dOrd === 1) {
    let last = y[n - 1];
    for (const dw of newW) {
      last += dw;
      fcMean.push(last);
    }
  } else {
    let last1 = y[n - 1];
    let lastDiff = y[n - 1] - y[n - 2];
    for (const d2w of newW) {
      lastDiff += d2w;
      last1 += lastDiff;
      fcMean.push(last1);
    }
  }

  const tailIdx = Math.max(0, n - 40);
  const lineData: Record<string, Cell>[] = [];
  for (let i = tailIdx; i < n; i++) {
    lineData.push({ t: labels[i], Observado: rn(y[i], 3) });
  }
  const fcRows: Cell[][] = [];
  fcMean.forEach((m, h) => {
    const seH = rmse * Math.sqrt(h + 1);
    const lo = m - 1.96 * seH;
    const hi = m + 1.96 * seH;
    fcRows.push([`+${h + 1}`, rn(m, 3), rn(lo, 3), rn(hi, 3)]);
    lineData.push({ t: `+${h + 1}`, "Pronóstico ARIMA": rn(m, 3), "IC95% inf": rn(lo, 3), "IC95% sup": rn(hi, 3) });
  });

  const coefRows: Cell[][] = best.beta.map((b, j) => {
    const se = Math.sqrt(Math.max(1e-12, best!.sigma2 * best!.inv[j][j]));
    const z = b / se;
    return [j === 0 ? "Constante" : `AR(L${j})`, rn(b, 4), rn(se, 4), rn(z, 3), fp(2 * (1 - normCdfAdv(Math.abs(z))))];
  });

  const orderStr = `(${pOrd}, ${dOrd}, ${autoOrder ? 0 : qOrd})`;
  const acfChart = acfArr.slice(1).map((val, idx) => ({ lag: `Lag ${idx + 1}`, ACF: rn(val, 3) }));

  return {
    title: `Autocorrelación y ARIMA${orderStr}: ${outcome}`,
    tables: [
      {
        title: "Diagnóstico de estacionariedad, autocorrelación y ajuste",
        columns: ["Orden (p,d,q)", "N", "ADF estadístico", "p (ADF)", "Ljung-Box serie (p)", "AIC", "BIC", "RMSE"],
        rows: [[orderStr, n, rn(adfStat, 3), fp(adfP), fp(lbP), rn(best.aic, 1), rn(best.bic, 1), rn(rmse, 3)]],
        note: "ADF p < 0.05 sugiere estacionariedad.",
      },
      { title: "Parámetros del modelo", columns: ["Parámetro", "Coeficiente", "EE", "z", "p"], rows: coefRows, note: "" },
      { title: `Pronóstico a ${steps} pasos (IC 95%)`, columns: ["Horizonte", "Pronóstico puntual", "IC 95% inf", "IC 95% sup"], rows: fcRows, note: "" },
    ],
    charts: [
      { type: "line", title: `Serie y pronóstico ARIMA${orderStr}`, x: "t", series: ["Observado", "Pronóstico ARIMA", "IC95% inf", "IC95% sup"], data: lineData, meta: {} },
      { type: "bar", title: "Autocorrelación (ACF por rezago)", x: "lag", series: ["ACF"], data: acfChart, meta: { refZero: true } },
    ],
    summary: `ARIMA${orderStr}: AIC = ${rn(best.aic, 1)}, BIC = ${rn(best.bic, 1)}, RMSE = ${rn(rmse, 3)}; ADF p = ${fp(adfP)}.`,
  };
}

// =============================================================================
// 9. Bland-Altman, ANCOVA, PCA & Ordinal Logistic Regression
// =============================================================================

export function runBlandAltman(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const v1 = String(params.var1 || "");
  const v2 = String(params.var2 || "");
  if (!v1 || !v2) throw new StatsAdvError("Selecciona dos mediciones numéricas para el análisis de Bland-Altman.");
  if (v1 === v2) throw new StatsAdvError("Selecciona dos variables distintas para evaluar su concordancia Bland-Altman.");
  needCols(rows, [v1, v2]);

  const m1 = varMap.get(v1);
  const m2 = varMap.get(v2);
  const lv1 = m1?.type === "ordinal" ? sortLevelsSmart(rows.map((r) => toLbl(r[v1])).filter((x): x is string => x !== null), m1.levels) : [];
  const lv2 = m2?.type === "ordinal" ? sortLevelsSmart(rows.map((r) => toLbl(r[v2])).filter((x): x is string => x !== null), m2.levels) : [];

  const avgs: number[] = [];
  const diffs: number[] = [];
  for (const r of rows) {
    const a = toNumericOrOrdinal(r[v1], lv1, m1?.type === "ordinal");
    const b = toNumericOrOrdinal(r[v2], lv2, m2?.type === "ordinal");
    if (a !== null && b !== null) {
      avgs.push((a + b) / 2);
      diffs.push(a - b);
    }
  }
  const n = diffs.length;
  if (n < 3) throw new StatsAdvError("Se necesitan al menos 3 pares completos para calcular límites de acuerdo Bland-Altman.");

  const bias = mean(diffs);
  const sdDiff = sd(diffs, bias);
  const seBias = sdDiff / Math.sqrt(n);
  const tc = tCritAdv(n - 1);
  const biasLo = bias - tc * seBias;
  const biasHi = bias + tc * seBias;

  const loaLow = bias - 1.96 * sdDiff;
  const loaHigh = bias + 1.96 * sdDiff;
  const seLoa = sdDiff * Math.sqrt(1 / n + (1.96 * 1.96) / Math.max(1, 2 * (n - 1)));
  const loaLowLo = loaLow - tc * seLoa;
  const loaLowHi = loaLow + tc * seLoa;
  const loaHighLo = loaHigh - tc * seLoa;
  const loaHighHi = loaHigh + tc * seLoa;

  const insideCount = diffs.filter((d) => d >= loaLow && d <= loaHigh).length;
  const pctInside = (insideCount / n) * 100;

  const tBias = seBias > 0 ? bias / seBias : 0;
  const pBias = tPvalAdv(tBias, n - 1);

  // Proportional bias OLS: diff ~ mean
  const mAvg = mean(avgs);
  const sxx = avgs.reduce((s, x) => s + (x - mAvg) ** 2, 0);
  const sxy = avgs.reduce((s, x, i) => s + (x - mAvg) * (diffs[i] - bias), 0);
  const syy = diffs.reduce((s, d) => s + (d - bias) ** 2, 0);
  const propSlope = sxx > 0 ? sxy / sxx : 0;
  const propInt = bias - propSlope * mAvg;
  const propR = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  const propSse = Math.max(0, diffs.reduce((s, d, i) => s + (d - (propInt + propSlope * avgs[i])) ** 2, 0));
  const propSe = n > 2 && sxx > 0 ? Math.sqrt(propSse / (n - 2) / sxx) : 0;
  const propT = propSe > 0 ? propSlope / propSe : 0;
  const propP = n > 2 ? tPvalAdv(propT, n - 2) : 1;

  const xmin = Math.min(...avgs);
  const xmax = Math.max(...avgs);

  return {
    title: `Acuerdo de Bland-Altman: ${v1} vs ${v2}`,
    tables: [
      {
        title: `Sesgo sistemático y Límites de Acuerdo al 95% (${v1} − ${v2})`,
        columns: ["Métrica", "Estimación", "EE", "IC 95%"],
        rows: [
          ["Pares completos (N)", n, "—", "—"],
          [`Sesgo medio (${v1} − ${v2})`, rn(bias, 3), rn(seBias, 3), `${rn(biasLo, 3)} – ${rn(biasHi, 3)}`],
          ["DE de las diferencias", rn(sdDiff, 3), "—", "—"],
          ["Límite inferior de acuerdo (−1.96 DE)", rn(loaLow, 3), rn(seLoa, 3), `${rn(loaLowLo, 3)} – ${rn(loaLowHi, 3)}`],
          ["Límite superior de acuerdo (+1.96 DE)", rn(loaHigh, 3), rn(seLoa, 3), `${rn(loaHighLo, 3)} – ${rn(loaHighHi, 3)}`],
          ["Observaciones dentro de LoA 95%", `${insideCount}/${n} (${rn(pctInside, 1)}%)`, "—", "—"],
        ],
        note: "Límites de acuerdo de Bland & Altman (1986) con IC 95% exacto para sesgo y límites.",
      },
      {
        title: "Diagnóstico de sesgo sistemático y proporcional",
        columns: ["Contraste", "Estadístico", "Valor p", "Interpretación"],
        rows: [
          [
            "Sesgo sistemático ≠ 0 (t pareada)",
            `t(${n - 1}) = ${rn(tBias, 3)}`,
            fp(pBias),
            pBias < 0.05 ? "Existe diferencia sistemática entre métodos" : "Sin sesgo sistemático significativo",
          ],
          [
            "Sesgo proporcional (Diferencia ~ Media)",
            `β = ${rn(propSlope, 4)} (r = ${rn(propR, 3)})`,
            fp(propP),
            propP < 0.05 ? "⚠ El sesgo varía con la magnitud de la medición" : "Acuerdo homogéneo en todo el rango",
          ],
        ],
        note: "",
      },
    ],
    charts: [
      {
        type: "scatter",
        title: `Gráfico de Bland-Altman (${v1} vs ${v2})`,
        x: "x",
        series: ["y"],
        data: avgs.slice(0, 800).map((x, i) => ({ x: rn(x, 3), y: rn(diffs[i], 3) })),
        meta: {
          xlabel: `Media (${v1}, ${v2})`,
          ylabel: `Diferencia (${v1} − ${v2})`,
          xmin: rn(xmin, 3),
          xmax: rn(xmax, 3),
          slope: 0,
          intercept: rn(bias, 4),
          loaLow: rn(loaLow, 4),
          loaHigh: rn(loaHigh, 4),
          refZero: true,
        },
      },
    ],
    summary: `Bland-Altman (N=${n}): sesgo = ${rn(bias, 3)} (IC95%: ${rn(biasLo, 3)}–${rn(biasHi, 3)}, p=${fp(pBias)}), LoA 95% [${rn(loaLow, 3)}, ${rn(loaHigh, 3)}], ${rn(pctInside, 1)}% dentro de LoA.`,
  };
}

function solveOls(X: number[][], y: number[]): { beta: number[]; rss: number; invXtX: number[][] } | null {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  if (!n || !p || n <= p) return null;
  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) {
      Xty[j] += X[i][j] * y[i];
      for (let k = 0; k < p; k++) XtX[j][k] += X[i][j] * X[i][k];
    }
  }
  const inv = invertMatrix(XtX);
  if (!inv) return null;
  const beta = matMulVec(inv, Xty);
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const yhat = X[i].reduce((s, xv, j) => s + xv * beta[j], 0);
    rss += (y[i] - yhat) ** 2;
  }
  return { beta, rss, invXtX: inv };
}

export function runAncova(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const outcome = String(params.outcome || "");
  const group = String(params.group || "");
  const covariates = ((params.covariates as string[]) || []).filter((c) => c && c !== outcome && c !== group);
  if (!outcome || !group) throw new StatsAdvError("Selecciona desenlace y variable de grupo para el ANCOVA.");
  if (!covariates.length) throw new StatsAdvError("ANCOVA requiere al menos 1 covariable de ajuste.");
  needCols(rows, [outcome, group, ...covariates]);

  const outMeta = varMap.get(outcome);
  const outOrd = outMeta?.type === "ordinal";
  const outLevels = outOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[outcome])).filter((x): x is string => x !== null), outMeta?.levels) : [];

  const grpMeta = varMap.get(group);
  const rawGrpLevels = getLevels(rows.map((r) => toLbl(r[group])));
  const grpLevels = sortLevelsSmart(rawGrpLevels, grpMeta?.levels);
  if (grpLevels.length < 2) throw new StatsAdvError(`La variable de grupo '${group}' necesita al menos 2 categorías.`);

  const covSpecs = covariates.map((cv) => {
    const meta = varMap.get(cv);
    const t = meta?.type ?? "numeric";
    if (t === "categorical" || t === "binary") {
      const lvs = sortLevelsSmart(getLevels(rows.map((r) => toLbl(r[cv]))), meta?.levels);
      return { name: cv, kind: "categorical" as const, levels: lvs };
    }
    const lvs = t === "ordinal" ? sortLevelsSmart(rows.map((r) => toLbl(r[cv])).filter((x): x is string => x !== null), meta?.levels) : [];
    return { name: cv, kind: "numeric" as const, isOrd: t === "ordinal", levels: lvs };
  });

  for (const cs of covSpecs) {
    if (cs.kind === "categorical" && cs.levels.length < 2) {
      throw new StatsAdvError(`La covariable '${cs.name}' necesita al menos 2 niveles.`);
    }
  }

  type Rec = { y: number; gIdx: number; covRaw: number[] };
  const recs: Rec[] = [];
  const covTermNames: string[] = [];
  const covTermBlockIdx: number[] = [];

  covSpecs.forEach((cs, cIdx) => {
    if (cs.kind === "categorical") {
      for (let l = 1; l < cs.levels.length; l++) {
        covTermNames.push(`${cs.name}: ${cs.levels[l]}`);
        covTermBlockIdx.push(cIdx);
      }
    } else {
      covTermNames.push(cs.name);
      covTermBlockIdx.push(cIdx);
    }
  });

  for (const r of rows) {
    const yv = toNumericOrOrdinal(r[outcome], outLevels, outOrd);
    const gv = toLbl(r[group]);
    if (yv === null || gv === null) continue;
    const gIdx = grpLevels.indexOf(gv);
    if (gIdx < 0) continue;
    const covRow: number[] = [];
    let ok = true;
    for (const cs of covSpecs) {
      if (cs.kind === "categorical") {
        const lbl = toLbl(r[cs.name]);
        if (lbl === null) {
          ok = false;
          break;
        }
        for (let l = 1; l < cs.levels.length; l++) covRow.push(lbl === cs.levels[l] ? 1 : 0);
      } else {
        const num = toNumericOrOrdinal(r[cs.name], cs.levels, cs.isOrd);
        if (num === null) {
          ok = false;
          break;
        }
        covRow.push(num);
      }
    }
    if (ok) recs.push({ y: yv, gIdx, covRaw: covRow });
  }

  const n = recs.length;
  const kGroups = grpLevels.length;
  const pCols = 1 + (kGroups - 1) + covTermNames.length;
  if (n < pCols + 3) throw new StatsAdvError("Insuficientes casos completos para ajustar el modelo ANCOVA.");

  const groupBuckets: number[][] = Array.from({ length: kGroups }, () => []);
  recs.forEach((rc) => groupBuckets[rc.gIdx].push(rc.y));
  if (groupBuckets.some((b) => b.length < 2)) {
    throw new StatsAdvError("Cada categoría de grupo en ANCOVA debe tener al menos 2 observaciones completas.");
  }

  // Mean-center covariates so intercept & group effects directly yield marginal means at grand covariate means
  const covMeans = covTermNames.map((_, j) => mean(recs.map((rc) => rc.covRaw[j])));
  const yVec = recs.map((rc) => rc.y);

  const buildX = (includeGroup: boolean, skipCovIdx: number | null = null): number[][] =>
    recs.map((rc) => {
      const row = [1];
      if (includeGroup) {
        for (let g = 1; g < kGroups; g++) row.push(rc.gIdx === g ? 1 : 0);
      }
      covTermNames.forEach((_, j) => {
        if (skipCovIdx !== null && covTermBlockIdx[j] === skipCovIdx) return;
        row.push(rc.covRaw[j] - covMeans[j]);
      });
      return row;
    });

  const fullFit = solveOls(buildX(true, null), yVec);
  if (!fullFit) throw new StatsAdvError("Matriz singular en ANCOVA (posible colinealidad entre grupo y covariables).");
  const dfResid = n - pCols;
  const msResid = fullFit.rss / dfResid;

  const noGrpFit = solveOls(buildX(false, null), yVec);
  const ssGroup = noGrpFit ? Math.max(0, noGrpFit.rss - fullFit.rss) : 0;
  const dfGroup = kGroups - 1;
  const fGroup = msResid > 0 ? (ssGroup / dfGroup) / msResid : 0;
  const pGroup = fPvalAdv(fGroup, dfGroup, dfResid);
  const eta2Group = ssGroup / Math.max(1e-12, ssGroup + fullFit.rss);

  const anovaRows: Cell[][] = [
    [`${group} (efecto ajustado)`, dfGroup, rn(ssGroup, 3), rn(ssGroup / dfGroup, 3), rn(fGroup, 3), fp(pGroup), rn(eta2Group, 3)],
  ];
  covSpecs.forEach((cs, cIdx) => {
    const redFit = solveOls(buildX(true, cIdx), yVec);
    const dfC = covTermBlockIdx.filter((b) => b === cIdx).length;
    const ssC = redFit ? Math.max(0, redFit.rss - fullFit.rss) : 0;
    const fC = msResid > 0 && dfC > 0 ? (ssC / dfC) / msResid : 0;
    const pC = fPvalAdv(fC, dfC, dfResid);
    const etaC = ssC / Math.max(1e-12, ssC + fullFit.rss);
    anovaRows.push([`Covariable: ${cs.name}`, dfC, rn(ssC, 3), rn(ssC / Math.max(1, dfC), 3), rn(fC, 3), fp(pC), rn(etaC, 3)]);
  });
  anovaRows.push(["Error residual", dfResid, rn(fullFit.rss, 3), rn(msResid, 3), "—", "—", "—"]);

  // Adjusted Marginal Means (EMMeans) & Unadjusted Means
  const tc = tCritAdv(dfResid);
  const covMat = fullFit.invXtX.map((r) => r.map((v) => v * msResid));
  const emmVals: { level: string; rawMean: number; rawSd: number; n: number; adjMean: number; se: number; ciLo: number; ciHi: number }[] = [];
  for (let g = 0; g < kGroups; g++) {
    const rawVals = groupBuckets[g];
    const rMean = mean(rawVals);
    const rSd = sd(rawVals, rMean);
    const adjMean = g === 0 ? fullFit.beta[0] : fullFit.beta[0] + fullFit.beta[g];
    const variance = g === 0 ? covMat[0][0] : covMat[0][0] + covMat[g][g] + 2 * covMat[0][g];
    const se = Math.sqrt(Math.max(0, variance));
    emmVals.push({
      level: grpLevels[g],
      rawMean: rMean,
      rawSd: rSd,
      n: rawVals.length,
      adjMean,
      se,
      ciLo: adjMean - tc * se,
      ciHi: adjMean + tc * se,
    });
  }

  // Pairwise post-hoc Holm on Adjusted Marginal Means
  const pairRaw: { a: string; b: string; diff: number; se: number; t: number; p: number }[] = [];
  for (let a = 0; a < kGroups; a++) {
    for (let b = a + 1; b < kGroups; b++) {
      const diff = emmVals[a].adjMean - emmVals[b].adjMean;
      let varDiff = 0;
      if (a === 0) varDiff = covMat[b][b];
      else if (b === 0) varDiff = covMat[a][a];
      else varDiff = covMat[a][a] + covMat[b][b] - 2 * covMat[a][b];
      const se = Math.sqrt(Math.max(1e-12, varDiff));
      const t = diff / se;
      pairRaw.push({ a: grpLevels[a], b: grpLevels[b], diff, se, t, p: tPvalAdv(t, dfResid) });
    }
  }
  const pairHolm = holmAdjust(pairRaw.map((pr) => pr.p));

  // Homogeneity of regression slopes check (Group × numeric covariates)
  const numericCovIndices = covTermNames.map((_, j) => j).filter((j) => covSpecs[covTermBlockIdx[j]].kind === "numeric");
  let slopeInteractNote = "No evaluado (sin covariables continuas).";
  if (numericCovIndices.length > 0 && n > pCols + (kGroups - 1) * numericCovIndices.length + 2) {
    const Xbase = buildX(true, null);
    const Xint = Xbase.map((row, i) => {
      const extra: number[] = [];
      for (let g = 1; g < kGroups; g++) {
        const dg = recs[i].gIdx === g ? 1 : 0;
        for (const j of numericCovIndices) {
          extra.push(dg * (recs[i].covRaw[j] - covMeans[j]));
        }
      }
      return [...row, ...extra];
    });
    const intFit = solveOls(Xint, yVec);
    if (intFit) {
      const dfInt = (kGroups - 1) * numericCovIndices.length;
      const dfIntRes = n - Xint[0].length;
      const ssInt = Math.max(0, fullFit.rss - intFit.rss);
      const msIntRes = intFit.rss / Math.max(1, dfIntRes);
      const fInt = msIntRes > 0 ? (ssInt / dfInt) / msIntRes : 0;
      const pInt = fPvalAdv(fInt, dfInt, dfIntRes);
      slopeInteractNote = `Homogeneidad de pendientes (Grupo × Covariables): F(${dfInt}, ${dfIntRes}) = ${rn(fInt, 2)}, p = ${fp(pInt)} → ${pInt < 0.05 ? "⚠ Pendientes heterogéneas (considera incluir interacción)." : "Supuesto compatible (p ≥ 0.05)."}`;
    }
  }

  return {
    title: `ANCOVA (${outcome} ~ ${group} + ${covariates.join(" + ")})`,
    tables: [
      {
        title: "Tabla ANCOVA (Sumas de Cuadrados Tipo III)",
        columns: ["Fuente", "gl", "SC", "MC", "F", "p", "η² parcial"],
        rows: anovaRows,
        note: slopeInteractNote,
      },
      {
        title: "Medias marginales ajustadas vs. medias brutas",
        columns: ["Grupo", "N", "Media bruta (DE)", "Media ajustada", "EE", "IC 95% media ajustada"],
        rows: emmVals.map((e) => [
          e.level,
          e.n,
          `${rn(e.rawMean, 2)} (${rn(e.rawSd, 2)})`,
          rn(e.adjMean, 3),
          rn(e.se, 3),
          `${rn(e.ciLo, 3)} – ${rn(e.ciHi, 3)}`,
        ]),
        note: "Medias ajustadas evaluadas en el promedio global de las covariables de ajuste.",
      },
      {
        title: "Comparaciones pareadas sobre medias ajustadas (Holm)",
        columns: ["Contraste", "Diferencia ajustada", "EE", "t", "p bruta", "p ajustada (Holm)"],
        rows: pairRaw.map((pr, idx) => [`${pr.a} − ${pr.b}`, rn(pr.diff, 3), rn(pr.se, 3), rn(pr.t, 3), fp(pr.p), fp(pairHolm[idx])]),
        note: "",
      },
    ],
    charts: [
      {
        type: "bar",
        title: `Medias brutas vs. ajustadas por ${group}`,
        x: "grupo",
        series: ["Media bruta", "Media ajustada"],
        data: emmVals.map((e) => ({
          grupo: e.level,
          "Media bruta": rn(e.rawMean, 3),
          "Media ajustada": rn(e.adjMean, 3),
        })),
        meta: {},
      },
    ],
    summary: `ANCOVA (N=${n}): efecto ajustado de ${group} F(${dfGroup}, ${dfResid}) = ${rn(fGroup, 2)}, p = ${fp(pGroup)}, η² parcial = ${rn(eta2Group, 3)}. ${slopeInteractNote}`,
  };
}

function jacobiEigenSymmetric(A: number[][]): { eigenvalues: number[]; eigenvectors: number[][] } {
  const n = A.length;
  const M = A.map((row) => [...row]);
  const V: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));

  for (let iter = 0; iter < 80 * n * n; iter++) {
    let p = 0;
    let q = 1;
    let maxVal = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const av = Math.abs(M[i][j]);
        if (av > maxVal) {
          maxVal = av;
          p = i;
          q = j;
        }
      }
    }
    if (maxVal < 1e-11) break;

    const app = M[p][p];
    const aqq = M[q][q];
    const apq = M[p][q];
    const phi = 0.5 * Math.atan2(2 * apq, aqq - app);
    const c = Math.cos(phi);
    const s = Math.sin(phi);

    for (let i = 0; i < n; i++) {
      if (i !== p && i !== q) {
        const mip = M[i][p];
        const miq = M[i][q];
        M[i][p] = M[p][i] = c * mip - s * miq;
        M[i][q] = M[q][i] = s * mip + c * miq;
      }
    }
    M[p][p] = c * c * app - 2 * c * s * apq + s * s * aqq;
    M[q][q] = s * s * app + 2 * c * s * apq + c * c * aqq;
    M[p][q] = M[q][p] = 0;

    for (let i = 0; i < n; i++) {
      const vip = V[i][p];
      const viq = V[i][q];
      V[i][p] = c * vip - s * viq;
      V[i][q] = s * vip + c * viq;
    }
  }

  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => M[b][b] - M[a][a]);
  const eigenvalues = order.map((idx) => Math.max(0, M[idx][idx]));
  // eigenvector[rowVar][pcIdx], deterministic sign (largest magnitude loading positive)
  const eigenvectors: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));
  order.forEach((origIdx, pcIdx) => {
    let maxAbs = -1;
    let sign = 1;
    for (let i = 0; i < n; i++) {
      if (Math.abs(V[i][origIdx]) > maxAbs) {
        maxAbs = Math.abs(V[i][origIdx]);
        sign = V[i][origIdx] >= 0 ? 1 : -1;
      }
    }
    for (let i = 0; i < n; i++) eigenvectors[i][pcIdx] = V[i][origIdx] * sign;
  });

  return { eigenvalues, eigenvectors };
}

export function runPca(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const vars = (params.vars as string[]) || [];
  const scaleVars = params.scale !== false;
  const groupCol = (params.group as string) || "";
  if (vars.length < 2) throw new StatsAdvError("El Análisis de Componentes Principales (PCA) requiere al menos 2 variables.");
  needCols(rows, [...vars, ...(groupCol ? [groupCol] : [])]);

  const series = vars.map((v) => {
    const meta = varMap.get(v);
    const isOrd = meta?.type === "ordinal";
    const lv = isOrd ? sortLevelsSmart(rows.map((r) => toLbl(r[v])).filter((x): x is string => x !== null), meta?.levels) : [];
    return rows.map((r) => toNumericOrOrdinal(r[v], lv, isOrd));
  });

  const complete: number[][] = [];
  const rowLabels: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const vals = series.map((s) => s[i]);
    if (vals.every((x) => x !== null)) {
      complete.push(vals as number[]);
      rowLabels.push(groupCol ? toLbl(rows[i][groupCol]) || `Obs ${i + 1}` : `Obs ${i + 1}`);
    }
  }
  const n = complete.length;
  if (n < 3) throw new StatsAdvError("Se requieren al menos 3 observaciones completas para ejecutar PCA.");

  // Keep non-constant columns
  const keptIdx: number[] = [];
  const means: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < vars.length; j++) {
    const col = complete.map((r) => r[j]);
    const m = mean(col);
    const s = sd(col, m);
    if (Number.isFinite(s) && s > 1e-10) {
      keptIdx.push(j);
      means.push(m);
      sds.push(s);
    }
  }
  const p = keptIdx.length;
  const activeVars = keptIdx.map((j) => vars[j]);
  if (p < 2) throw new StatsAdvError("Se necesitan al menos 2 variables con varianza distinta de cero para PCA.");

  const Z = complete.map((r) =>
    keptIdx.map((origJ, j) => (scaleVars ? (r[origJ] - means[j]) / sds[j] : r[origJ] - means[j]))
  );
  const Zcorr = complete.map((r) => keptIdx.map((origJ, j) => (r[origJ] - means[j]) / sds[j]));

  const buildCov = (M: number[][]) => {
    const C: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
    for (let a = 0; a < p; a++) {
      for (let b = a; b < p; b++) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += M[i][a] * M[i][b];
        C[a][b] = C[b][a] = sum / Math.max(1, n - 1);
      }
    }
    return C;
  };

  const R = buildCov(Zcorr);
  const targetMat = scaleVars ? R : buildCov(Z);
  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(targetMat);
  const totalVar = Math.max(1e-12, eigenvalues.reduce((a, b) => a + b, 0));

  // Bartlett's test of sphericity & KMO on correlation matrix R
  const eigCorr = scaleVars ? eigenvalues : jacobiEigenSymmetric(R).eigenvalues;
  const logDetR = eigCorr.reduce((s, lam) => s + Math.log(Math.max(1e-10, lam)), 0);
  const bartlettChi2 = Math.max(0, -(n - 1 - (2 * p + 5) / 6) * logDetR);
  const bartlettDf = (p * (p - 1)) / 2;
  const bartlettP = chi2PvalAdv(bartlettChi2, bartlettDf);

  let kmoVal: number | null = null;
  const Rreg = R.map((row, i) => row.map((v, j) => (i === j ? v + 1e-6 : v)));
  const P = invertMatrix(Rreg);
  if (P) {
    let sumR2 = 0;
    let sumQ2 = 0;
    for (let i = 0; i < p; i++) {
      for (let j = i + 1; j < p; j++) {
        sumR2 += R[i][j] ** 2;
        const qij = -P[i][j] / Math.sqrt(Math.max(1e-12, P[i][i] * P[j][j]));
        sumQ2 += qij ** 2;
      }
    }
    if (sumR2 + sumQ2 > 0) kmoVal = sumR2 / (sumR2 + sumQ2);
  }

  const kaiserCount = Math.max(1, eigenvalues.filter((l) => l > (scaleVars ? 1 : totalVar / p)).length);
  const nShow = Math.min(p, 4);
  const screeRows: Cell[][] = [];
  const screeChart: Record<string, Cell>[] = [];
  let cumPct = 0;
  eigenvalues.forEach((lam, idx) => {
    const pct = (lam / totalVar) * 100;
    cumPct += pct;
    screeRows.push([`CP${idx + 1}`, rn(lam, 3), `${rn(pct, 2)}%`, `${rn(cumPct, 2)}%`]);
    screeChart.push({ componente: `CP${idx + 1}`, "Varianza (%)": rn(pct, 2) });
  });

  const loadingRows: Cell[][] = activeVars.map((vn, i) => {
    const loadings: number[] = [];
    for (let pc = 0; pc < nShow; pc++) {
      // Standardized loading (correlation between variable i and PC_pc)
      const sdTarget = scaleVars ? 1 : sds[i];
      const corrLoad = (eigenvectors[i][pc] * Math.sqrt(Math.max(0, eigenvalues[pc]))) / Math.max(1e-9, sdTarget);
      loadings.push(Math.max(-1, Math.min(1, corrLoad)));
    }
    const h2K = Math.min(kaiserCount, loadings.length);
    const h2 = loadings.slice(0, Math.max(2, h2K)).reduce((s, l) => s + l * l, 0);
    return [vn, ...loadings.map((l) => rn(l, 3)), rn(Math.min(1, h2), 3)];
  });

  // Projection scores on PC1 and PC2
  const scores = Z.map((row) => [
    row.reduce((s, x, i) => s + x * eigenvectors[i][0], 0),
    row.reduce((s, x, i) => s + x * eigenvectors[i][1], 0),
  ]);
  const pct1 = (eigenvalues[0] / totalVar) * 100;
  const pct2 = (eigenvalues[1] / totalVar) * 100;

  const kmoLabel =
    kmoVal === null
      ? "—"
      : kmoVal >= 0.8
        ? `${rn(kmoVal, 3)} (Meritoria)`
        : kmoVal >= 0.6
          ? `${rn(kmoVal, 3)} (Aceptable)`
          : `${rn(kmoVal, 3)} (Baja < 0.60)`;

  return {
    title: `Análisis de Componentes Principales (PCA · ${scaleVars ? "Correlación Z" : "Covarianza"})`,
    tables: [
      {
        title: "Adecuación muestral y esfericidad",
        columns: ["N", "Variables", "Índice KMO", "Esfericidad de Bartlett (χ²)", "gl", "p (Bartlett)", "Componentes Kaiser (λ>1)"],
        rows: [[n, p, kmoLabel, rn(bartlettChi2, 2), bartlettDf, fp(bartlettP), kaiserCount]],
        note: "Bartlett p < 0.05 y KMO ≥ 0.60 respaldan reducción dimensional mediante PCA.",
      },
      {
        title: "Varianza explicada (Autovalores / Scree)",
        columns: ["Componente", "Autovalor (λ)", "% Varianza", "% Acumulado"],
        rows: screeRows,
        note: "",
      },
      {
        title: `Matriz de cargas factoriales (correlación variable–componente) y comunalidad h²`,
        columns: ["Variable", ...Array.from({ length: nShow }, (_, idx) => `CP${idx + 1}`), "Comunalidad (h²)"],
        rows: loadingRows,
        note: "Cargas |r| ≥ 0.40 suelen considerarse relevantes para interpretar cada componente.",
      },
    ],
    charts: [
      {
        type: "bar",
        title: "Gráfico de sedimentación (Scree Plot)",
        x: "componente",
        series: ["Varianza (%)"],
        data: screeChart,
        meta: {},
      },
      {
        type: "scatter",
        title: `Proyección de observaciones en CP1 (${rn(pct1, 1)}%) vs CP2 (${rn(pct2, 1)}%)`,
        x: "x",
        series: ["y"],
        data: scores.slice(0, 800).map((sc, idx) => ({ x: rn(sc[0], 3), y: rn(sc[1], 3), label: rowLabels[idx] })),
        meta: {
          xlabel: `CP1 (${rn(pct1, 1)}%)`,
          ylabel: `CP2 (${rn(pct2, 1)}%)`,
          refZero: true,
        },
      },
    ],
    summary: `PCA (${n} obs, ${p} vars): CP1+CP2 explican ${rn(pct1 + pct2, 1)}% de la varianza; KMO = ${kmoVal !== null ? rn(kmoVal, 3) : "—"}, Bartlett p = ${fp(bartlettP)}.`,
  };
}

export function runOrdinalLogReg(
  rows: Record<string, Cell>[],
  params: Record<string, unknown>,
  varMap: Map<string, Variable>
): Omit<AnalysisResult, "test"> {
  const outcome = String(params.outcome || "");
  const predictors = (params.predictors as string[]) || [];
  if (!outcome || !predictors.length) throw new StatsAdvError("Selecciona variable ordinal desenlace y al menos 1 predictor.");
  needCols(rows, [outcome, ...predictors]);

  const outMeta = varMap.get(outcome);
  const rawLevels = getLevels(rows.map((r) => toLbl(r[outcome])));
  const orderedLevels = sortLevelsSmart(rawLevels, outMeta?.levels);
  const K = orderedLevels.length;
  if (K < 3) {
    throw new StatsAdvError(`La regresión logística ordinal requiere ≥ 3 niveles ordenados en '${outcome}' (detectados: ${K}). Para 2 niveles usa regresión logística binaria.`);
  }

  const predSpecs = predictors.map((pv) => {
    const meta = varMap.get(pv);
    const t = meta?.type ?? "numeric";
    if (t === "categorical" || t === "binary") {
      const lvs = sortLevelsSmart(getLevels(rows.map((r) => toLbl(r[pv]))), meta?.levels);
      return { name: pv, kind: "categorical" as const, levels: lvs };
    }
    const lvs = t === "ordinal" ? sortLevelsSmart(rows.map((r) => toLbl(r[pv])).filter((x): x is string => x !== null), meta?.levels) : [];
    return { name: pv, kind: "numeric" as const, isOrd: t === "ordinal", levels: lvs };
  });

  const termNames: string[] = [];
  const isContinuousCol: boolean[] = [];
  predSpecs.forEach((ps) => {
    if (ps.kind === "categorical") {
      if (ps.levels.length < 2) throw new StatsAdvError(`El predictor '${ps.name}' necesita al menos 2 categorías.`);
      for (let l = 1; l < ps.levels.length; l++) {
        termNames.push(`${ps.name}: ${ps.levels[l]}`);
        isContinuousCol.push(false);
      }
    } else {
      termNames.push(ps.name);
      isContinuousCol.push(true);
    }
  });

  const Xraw: number[][] = [];
  const yIdx: number[] = [];
  for (const r of rows) {
    const yLbl = toLbl(r[outcome]);
    if (yLbl === null) continue;
    const yi = orderedLevels.indexOf(yLbl);
    if (yi < 0) continue;
    const xRow: number[] = [];
    let ok = true;
    for (const ps of predSpecs) {
      if (ps.kind === "categorical") {
        const lbl = toLbl(r[ps.name]);
        if (lbl === null) {
          ok = false;
          break;
        }
        for (let l = 1; l < ps.levels.length; l++) xRow.push(lbl === ps.levels[l] ? 1 : 0);
      } else {
        const v = toNumericOrOrdinal(r[ps.name], ps.levels, ps.isOrd);
        if (v === null) {
          ok = false;
          break;
        }
        xRow.push(v);
      }
    }
    if (ok) {
      Xraw.push(xRow);
      yIdx.push(yi);
    }
  }

  const n = Xraw.length;
  const p = termNames.length;
  const M = K - 1;
  if (n < p + M + 4) throw new StatsAdvError("Insuficientes observaciones completas para ajustar regresión logística ordinal.");

  // Standardize numeric predictors internally for numerical stability
  const colMeans = termNames.map((_, j) => (isContinuousCol[j] ? mean(Xraw.map((r) => r[j])) : 0));
  const colSds = termNames.map((_, j) => {
    if (!isContinuousCol[j]) return 1;
    const s = sd(Xraw.map((r) => r[j]), colMeans[j]);
    return Number.isFinite(s) && s > 1e-8 ? s : 1;
  });
  const Xz = Xraw.map((r) => r.map((v, j) => (v - colMeans[j]) / colSds[j]));

  const sigmoid = (z: number) => (z >= 0 ? 1 / (1 + Math.exp(-Math.min(35, z))) : Math.exp(Math.max(-35, z)) / (1 + Math.exp(Math.max(-35, z))));

  // Unpack unconstrained theta -> strictly increasing thresholds alpha[0..M-1] and slopes beta[0..p-1]
  const unpack = (theta: number[]) => {
    const beta = theta.slice(0, p);
    const alpha = new Array<number>(M);
    alpha[0] = theta[p];
    for (let m = 1; m < M; m++) {
      alpha[m] = alpha[m - 1] + Math.exp(Math.max(-15, Math.min(10, theta[p + m])));
    }
    return { beta, alpha };
  };

  const nllAndGradRaw = (Xmat: number[][], beta: number[], alpha: number[]): { nll: number } => {
    let ll = 0;
    for (let i = 0; i < n; i++) {
      const eta = Xmat[i].reduce((s, xv, j) => s + xv * beta[j], 0);
      const y = yIdx[i];
      const pUp = y === M ? 1 : sigmoid(alpha[y] - eta);
      const pLo = y === 0 ? 0 : sigmoid(alpha[y - 1] - eta);
      const prob = Math.max(1e-15, pUp - pLo);
      ll += Math.log(prob);
    }
    return { nll: -ll };
  };

  const evalObj = (theta: number[]): number => {
    const { beta, alpha } = unpack(theta);
    return nllAndGradRaw(Xz, beta, alpha).nll;
  };

  const gradObj = (theta: number[]): number[] => {
    const eps = 1e-5;
    const g = new Array<number>(theta.length);
    for (let k = 0; k < theta.length; k++) {
      const tp = [...theta];
      const tm = [...theta];
      tp[k] += eps;
      tm[k] -= eps;
      g[k] = (evalObj(tp) - evalObj(tm)) / (2 * eps);
    }
    return g;
  };

  // Initialize thresholds from empirical cumulative proportions
  const dim = p + M;
  const theta = new Array<number>(dim).fill(0);
  const counts = new Array<number>(K).fill(0);
  yIdx.forEach((yi) => counts[yi]++);
  let cum = 0;
  const initAlphas: number[] = [];
  for (let m = 0; m < M; m++) {
    cum += counts[m];
    const prop = Math.min(0.98, Math.max(0.02, cum / n));
    initAlphas.push(Math.log(prop / (1 - prop)));
  }
  theta[p] = initAlphas[0];
  for (let m = 1; m < M; m++) {
    theta[p + m] = Math.log(Math.max(0.05, initAlphas[m] - initAlphas[m - 1]));
  }

  // Null log-likelihood (intercepts only)
  let llNull = 0;
  for (let k = 0; k < K; k++) {
    if (counts[k] > 0) llNull += counts[k] * Math.log(counts[k] / n);
  }

  // BFGS optimization
  let xCur = [...theta];
  let fCur = evalObj(xCur);
  let gCur = gradObj(xCur);
  let H: number[][] = Array.from({ length: dim }, (_, i) => Array.from({ length: dim }, (__, j) => (i === j ? 1 : 0)));

  for (let iter = 0; iter < 120; iter++) {
    const gNorm = Math.sqrt(gCur.reduce((s, v) => s + v * v, 0));
    if (gNorm < 1e-5) break;
    const dir = matMulVec(H, gCur).map((v) => -v);
    let stepSize = 1.0;
    const slope0 = dir.reduce((s, d, i) => s + d * gCur[i], 0);
    if (slope0 >= 0) {
      H = Array.from({ length: dim }, (_, i) => Array.from({ length: dim }, (__, j) => (i === j ? 1 : 0)));
      continue;
    }
    let xNext = xCur;
    let fNext = fCur;
    for (let ls = 0; ls < 20; ls++) {
      xNext = xCur.map((v, i) => v + stepSize * dir[i]);
      fNext = evalObj(xNext);
      if (fNext <= fCur + 1e-4 * stepSize * slope0) break;
      stepSize *= 0.5;
    }
    const gNext = gradObj(xNext);
    const sVec = xNext.map((v, i) => v - xCur[i]);
    const yVecDiff = gNext.map((v, i) => v - gCur[i]);
    const sy = sVec.reduce((acc, v, i) => acc + v * yVecDiff[i], 0);
    if (sy > 1e-10) {
      const Hy = matMulVec(H, yVecDiff);
      const yHy = yVecDiff.reduce((acc, v, i) => acc + v * Hy[i], 0);
      for (let i = 0; i < dim; i++) {
        for (let j = 0; j < dim; j++) {
          H[i][j] += ((sy + yHy) * sVec[i] * sVec[j]) / (sy * sy) - (Hy[i] * sVec[j] + sVec[i] * Hy[j]) / sy;
        }
      }
    }
    xCur = xNext;
    fCur = fNext;
    gCur = gNext;
    if (Math.max(...sVec.map(Math.abs)) < 1e-6) break;
  }

  const { beta: betaScaled, alpha: alphaScaled } = unpack(xCur);
  // Map standardized slopes/thresholds back to original predictor units:
  // eta_orig = sum (beta_scaled_j / sd_j) * x_j, threshold shift = sum (beta_scaled_j * mean_j / sd_j)
  const betaOrig = betaScaled.map((b, j) => b / colSds[j]);
  const threshShift = betaScaled.reduce((s, b, j) => s + (b * colMeans[j]) / colSds[j], 0);
  const alphaOrig = alphaScaled.map((a) => a + threshShift);

  // Numerical Hessian in natural (betaOrig, alphaOrig) space for Wald SEs
  const natEval = (vec: number[]) => nllAndGradRaw(Xraw, vec.slice(0, p), vec.slice(p)).nll;
  const natOpt = [...betaOrig, ...alphaOrig];
  const f0 = natEval(natOpt);
  const hess: number[][] = Array.from({ length: dim }, () => new Array(dim).fill(0));
  const hStep = natOpt.map((v) => Math.max(1e-4, Math.abs(v) * 1e-4));
  for (let i = 0; i < dim; i++) {
    const vp = [...natOpt];
    const vm = [...natOpt];
    vp[i] += hStep[i];
    vm[i] -= hStep[i];
    hess[i][i] = (natEval(vp) - 2 * f0 + natEval(vm)) / (hStep[i] * hStep[i]);
    for (let j = i + 1; j < dim; j++) {
      const vpp = [...natOpt];
      const vpm = [...natOpt];
      const vmp = [...natOpt];
      const vmm = [...natOpt];
      vpp[i] += hStep[i]; vpp[j] += hStep[j];
      vpm[i] += hStep[i]; vpm[j] -= hStep[j];
      vmp[i] -= hStep[i]; vmp[j] += hStep[j];
      vmm[i] -= hStep[i]; vmm[j] -= hStep[j];
      const val = (natEval(vpp) - natEval(vpm) - natEval(vmp) + natEval(vmm)) / (4 * hStep[i] * hStep[j]);
      hess[i][j] = hess[j][i] = val;
    }
  }
  const covNat = invertMatrix(hess);

  const llModel = -fCur;
  const pseudoR2 = llNull !== 0 ? Math.max(0, 1 - llModel / llNull) : 0;
  const lrChi2 = Math.max(0, 2 * (llModel - llNull));
  const lrP = chi2PvalAdv(lrChi2, p);
  const aic = -2 * llModel + 2 * dim;

  // Classification accuracy & Somers' D / Harrell's C concordance
  let correct = 0;
  let concordant = 0;
  let discordant = 0;
  let tied = 0;
  const scores = Xraw.map((xRow) => xRow.reduce((s, xv, j) => s + xv * betaOrig[j], 0));
  for (let i = 0; i < n; i++) {
    const probs = new Array<number>(K);
    let prev = 0;
    for (let m = 0; m < M; m++) {
      const cp = sigmoid(alphaOrig[m] - scores[i]);
      probs[m] = Math.max(0, cp - prev);
      prev = cp;
    }
    probs[K - 1] = Math.max(0, 1 - prev);
    const predCls = probs.indexOf(Math.max(...probs));
    if (predCls === yIdx[i]) correct++;
    for (let j = i + 1; j < n; j++) {
      if (yIdx[i] === yIdx[j]) continue;
      const dy = yIdx[i] - yIdx[j];
      const ds = scores[i] - scores[j];
      if (ds === 0) tied++;
      else if (dy * ds > 0) concordant++;
      else discordant++;
    }
  }
  const totalPairs = concordant + discordant + tied;
  const cIndex = totalPairs > 0 ? (concordant + 0.5 * tied) / totalPairs : 0.5;
  const accPct = (correct / n) * 100;

  const coefRows: Cell[][] = [];
  const orChart: Record<string, Cell>[] = [];
  termNames.forEach((t, j) => {
    const se = covNat ? Math.sqrt(Math.max(1e-12, covNat[j][j])) : 0;
    const z = se > 0 ? betaOrig[j] / se : 0;
    const pVal = se > 0 ? 2 * (1 - normCdfAdv(Math.abs(z))) : NaN;
    const orVal = Math.exp(Math.max(-20, Math.min(20, betaOrig[j])));
    const lo = Math.exp(Math.max(-20, Math.min(20, betaOrig[j] - 1.96 * se)));
    const hi = Math.exp(Math.max(-20, Math.min(20, betaOrig[j] + 1.96 * se)));
    coefRows.push([t, rn(betaOrig[j], 4), se > 0 ? rn(se, 4) : "—", rn(z, 3), fp(pVal), rn(orVal, 3), se > 0 ? `${rn(lo, 3)} – ${rn(hi, 3)}` : "—"]);
    orChart.push({ category: t, OR: rn(orVal, 3) });
  });

  const cutRows: Cell[][] = alphaOrig.map((a, m) => {
    const se = covNat ? Math.sqrt(Math.max(1e-12, covNat[p + m][p + m])) : 0;
    const z = se > 0 ? a / se : 0;
    const pVal = se > 0 ? 2 * (1 - normCdfAdv(Math.abs(z))) : NaN;
    return [`${orderedLevels[m]} | ${orderedLevels[m + 1]}`, rn(a, 4), se > 0 ? rn(se, 4) : "—", rn(z, 3), fp(pVal)];
  });

  return {
    title: `Regresión logística ordinal (Odds Proporcionales): ${outcome}`,
    tables: [
      {
        title: "Ajuste global y discriminación ordinal",
        columns: ["N", "Niveles", "Log-Verosimilitud", "Pseudo R² (McFadden)", "χ² (LR)", "p (LR)", "AIC", "C-index", "Exactitud"],
        rows: [[n, K, rn(llModel, 2), rn(pseudoR2, 3), rn(lrChi2, 2), fp(lrP), rn(aic, 1), rn(cIndex, 3), `${rn(accPct, 1)}%`]],
        note: `Orden evaluado: ${orderedLevels.join(" < ")}.`,
      },
      {
        title: "Coeficientes (Odds Ratios Proporcionales ajustados)",
        columns: ["Término", "β", "EE", "z", "p", "OR proporcional", "IC 95% OR"],
        rows: coefRows,
        note: "OR > 1 indica mayor probabilidad acumulada de situarse en categorías superiores del desenlace.",
      },
      {
        title: "Puntos de corte / umbrales acumulados (α)",
        columns: ["Umbral", "Estimación α", "EE", "z", "p"],
        rows: cutRows,
        note: "Modelo de logit acumulado: P(Y ≤ k | X) = logit⁻¹(α_k − Xβ).",
      },
    ],
    charts: [{ type: "bar", title: "Odds Ratios proporcionales ajustados", x: "category", series: ["OR"], data: orChart, meta: { refline: 1 } }],
    summary: `Regresión ordinal (N=${n}, ${K} niveles): Pseudo R² = ${rn(pseudoR2, 3)}, C-index = ${rn(cIndex, 3)}, χ²(LR) = ${rn(lrChi2, 2)}, p = ${fp(lrP)}.`,
  };
}

