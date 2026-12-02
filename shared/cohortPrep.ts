import { z } from "zod";
import type { Cell, Variable, VarType } from "../src/lib/types.ts";

export const FilterOperatorSchema = z.enum([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "in",
  "not_empty",
  "empty",
]);

export type FilterOperator = z.infer<typeof FilterOperatorSchema>;

export const CohortFilterRuleSchema = z.object({
  field: z.string().trim().min(1).max(160),
  op: FilterOperatorSchema,
  value: z.union([z.string().max(240), z.number(), z.array(z.string().max(120)).max(50)]).optional(),
});

export type CohortFilterRule = z.infer<typeof CohortFilterRuleSchema>;

const safeIdentifierSchema = z
  .string()
  .trim()
  .min(1, "Nombre de variable derivada requerido.")
  .max(80)
  .regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "El nombre de variable derivada solo puede usar letras, números y guion bajo.");

export const DerivedVariableSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bmi"),
    name: safeIdentifierSchema,
    label: z.string().trim().max(160).optional(),
    weightVar: z.string().trim().min(1).max(160),
    heightVar: z.string().trim().min(1).max(160),
    heightUnit: z.enum(["auto", "m", "cm"]).default("auto"),
  }),
  z.object({
    kind: z.literal("arithmetic"),
    name: safeIdentifierSchema,
    label: z.string().trim().max(160).optional(),
    leftVar: z.string().trim().min(1).max(160),
    op: z.enum(["+", "-", "*", "/"]),
    rightType: z.enum(["var", "const"]).default("var"),
    rightVar: z.string().trim().max(160).optional(),
    rightConst: z.number().finite().optional(),
  }),
  z.object({
    kind: z.literal("cut_threshold"),
    name: safeIdentifierSchema,
    label: z.string().trim().max(160).optional(),
    sourceVar: z.string().trim().min(1).max(160),
    op: z.enum([">=", ">", "<=", "<", "=="]),
    threshold: z.union([z.number().finite(), z.string().max(120)]),
    trueLabel: z.string().trim().min(1).max(60).default("Sí"),
    falseLabel: z.string().trim().min(1).max(60).default("No"),
  }),
  z.object({
    kind: z.literal("quantiles"),
    name: safeIdentifierSchema,
    label: z.string().trim().max(160).optional(),
    sourceVar: z.string().trim().min(1).max(160),
    bins: z.union([z.literal(2), z.literal(3), z.literal(4)]).default(4),
  }),
  z.object({
    kind: z.literal("log1p"),
    name: safeIdentifierSchema,
    label: z.string().trim().max(160).optional(),
    sourceVar: z.string().trim().min(1).max(160),
  }),
]);

export type DerivedVariableSpec = z.infer<typeof DerivedVariableSpecSchema>;

export const CohortPreparationSpecSchema = z.object({
  filters: z.array(CohortFilterRuleSchema).max(15).default([]),
  derived: z.array(DerivedVariableSpecSchema).max(15).default([]),
});

export type CohortPreparationSpec = z.infer<typeof CohortPreparationSpecSchema>;

export interface CohortPreparationResult {
  variables: Variable[];
  rows: Record<string, Cell>[];
  totalRows: number;
  eligibleRows: number;
  excludedRows: number;
  appliedFiltersCount: number;
  appliedDerivedCount: number;
  filterDescriptions: string[];
  derivedDescriptions: string[];
  prepSummary: string;
}

function toNumberLoose(v: Cell | undefined): number | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : null;
}

function isEmptyCell(v: Cell | undefined): boolean {
  return v === null || v === undefined || String(v).trim() === "";
}

function cellToText(v: Cell | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "1" : "0";
  return String(v).trim();
}

function roundCalc(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function matchesFilter(row: Record<string, Cell>, rule: CohortFilterRule): boolean {
  const cell = row[rule.field];
  if (rule.op === "empty") return isEmptyCell(cell);
  if (rule.op === "not_empty") return !isEmptyCell(cell);
  if (isEmptyCell(cell)) return false;

  const numVal = toNumberLoose(cell);
  const targetNum = typeof rule.value === "number" ? rule.value : Number(String(rule.value ?? "").replace(",", "."));
  const strVal = cellToText(cell).toLowerCase();
  const targetStr = String(rule.value ?? "").trim().toLowerCase();

  switch (rule.op) {
    case "eq":
      if (numVal !== null && Number.isFinite(targetNum) && String(rule.value ?? "").trim() !== "") {
        return numVal === targetNum;
      }
      return strVal === targetStr;
    case "neq":
      if (numVal !== null && Number.isFinite(targetNum) && String(rule.value ?? "").trim() !== "") {
        return numVal !== targetNum;
      }
      return strVal !== targetStr;
    case "gt":
      return numVal !== null && Number.isFinite(targetNum) && numVal > targetNum;
    case "gte":
      return numVal !== null && Number.isFinite(targetNum) && numVal >= targetNum;
    case "lt":
      return numVal !== null && Number.isFinite(targetNum) && numVal < targetNum;
    case "lte":
      return numVal !== null && Number.isFinite(targetNum) && numVal <= targetNum;
    case "contains":
      return strVal.includes(targetStr);
    case "in": {
      const arr = Array.isArray(rule.value)
        ? rule.value.map((x) => String(x).trim().toLowerCase())
        : String(rule.value ?? "")
            .split(",")
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean);
      return arr.includes(strVal);
    }
    default:
      return true;
  }
}

export function describeFilterRule(rule: CohortFilterRule): string {
  const opMap: Record<FilterOperator, string> = {
    eq: "=",
    neq: "≠",
    gt: ">",
    gte: "≥",
    lt: "<",
    lte: "≤",
    contains: "contiene",
    in: "en",
    not_empty: "no vacío",
    empty: "vacío",
  };
  if (rule.op === "empty" || rule.op === "not_empty") {
    return `${rule.field} ${opMap[rule.op]}`;
  }
  const valStr = Array.isArray(rule.value) ? rule.value.join(", ") : String(rule.value ?? "");
  return `${rule.field} ${opMap[rule.op]} ${valStr}`;
}

export function describeDerivedVar(spec: DerivedVariableSpec): string {
  switch (spec.kind) {
    case "bmi":
      return `${spec.name} = ${spec.weightVar} / (${spec.heightVar})²`;
    case "arithmetic": {
      const rhs = spec.rightType === "const" ? String(spec.rightConst ?? 0) : (spec.rightVar ?? "");
      return `${spec.name} = ${spec.leftVar} ${spec.op} ${rhs}`;
    }
    case "cut_threshold":
      return `${spec.name} = 1 si ${spec.sourceVar} ${spec.op} ${spec.threshold}`;
    case "quantiles":
      return `${spec.name} = cuantiles(${spec.sourceVar}, k=${spec.bins})`;
    case "log1p":
      return `${spec.name} = ln(1 + ${spec.sourceVar})`;
  }
}

function inferHeightInMeters(raw: number, unit: "auto" | "m" | "cm", medianHeight: number): number {
  if (unit === "cm") return raw / 100;
  if (unit === "m") return raw;
  return medianHeight > 3 ? raw / 100 : raw;
}

export function applyCohortPreparation(
  variables: Variable[],
  rows: Record<string, Cell>[],
  rawPrep?: CohortPreparationSpec | null
): CohortPreparationResult {
  const totalRows = rows.length;
  const prep = rawPrep
    ? CohortPreparationSpecSchema.parse(rawPrep)
    : { filters: [], derived: [] };

  if (!prep.filters.length && !prep.derived.length) {
    return {
      variables,
      rows,
      totalRows,
      eligibleRows: totalRows,
      excludedRows: 0,
      appliedFiltersCount: 0,
      appliedDerivedCount: 0,
      filterDescriptions: [],
      derivedDescriptions: [],
      prepSummary: "",
    };
  }

  let workingVars: Variable[] = variables.map((v) => ({ ...v, levels: [...v.levels] }));
  let workingRows: Record<string, Cell>[] = rows.map((r) => ({ ...r }));

  const rowLevelDerived = prep.derived.filter((d) => d.kind !== "quantiles");
  const distLevelDerived = prep.derived.filter((d) => d.kind === "quantiles");

  const registerVar = (name: string, label: string, type: VarType, levels: string[] = []) => {
    const existingIdx = workingVars.findIndex((v) => v.name === name);
    const nextVar: Variable = { name, label, type, levels };
    if (existingIdx >= 0) workingVars[existingIdx] = nextVar;
    else workingVars.push(nextVar);
  };

  // 1. Row-level derived variables (calculated before subgroup filtering so filters can reference them)
  for (const spec of rowLevelDerived) {
    if (spec.kind === "bmi") {
      const hVals = workingRows
        .map((r) => toNumberLoose(r[spec.heightVar]))
        .filter((x): x is number => x !== null && x > 0)
        .sort((a, b) => a - b);
      const medH = hVals.length ? hVals[Math.floor(hVals.length / 2)] : 1.7;
      for (const r of workingRows) {
        const w = toNumberLoose(r[spec.weightVar]);
        const hRaw = toNumberLoose(r[spec.heightVar]);
        if (w !== null && w > 0 && hRaw !== null && hRaw > 0) {
          const hm = inferHeightInMeters(hRaw, spec.heightUnit, medH);
          r[spec.name] = hm > 0.2 ? roundCalc(w / (hm * hm)) : null;
        } else {
          r[spec.name] = null;
        }
      }
      registerVar(spec.name, spec.label || "IMC calculado (kg/m²)", "numeric", []);
    } else if (spec.kind === "arithmetic") {
      for (const r of workingRows) {
        const a = toNumberLoose(r[spec.leftVar]);
        const b = spec.rightType === "const" ? (spec.rightConst ?? null) : toNumberLoose(r[spec.rightVar ?? ""]);
        if (a === null || b === null || !Number.isFinite(b)) {
          r[spec.name] = null;
          continue;
        }
        let val: number | null = null;
        if (spec.op === "+") val = a + b;
        else if (spec.op === "-") val = a - b;
        else if (spec.op === "*") val = a * b;
        else if (spec.op === "/") val = b !== 0 ? a / b : null;
        r[spec.name] = val !== null && Number.isFinite(val) ? roundCalc(val) : null;
      }
      registerVar(spec.name, spec.label || describeDerivedVar(spec), "numeric", []);
    } else if (spec.kind === "cut_threshold") {
      const tNum = typeof spec.threshold === "number" ? spec.threshold : Number(String(spec.threshold).replace(",", "."));
      for (const r of workingRows) {
        const cell = r[spec.sourceVar];
        if (isEmptyCell(cell)) {
          r[spec.name] = null;
          continue;
        }
        const nVal = toNumberLoose(cell);
        let match = false;
        if (spec.op === "==") {
          match =
            nVal !== null && Number.isFinite(tNum) && String(spec.threshold).trim() !== ""
              ? nVal === tNum
              : cellToText(cell).toLowerCase() === String(spec.threshold).trim().toLowerCase();
        } else if (nVal !== null && Number.isFinite(tNum)) {
          if (spec.op === ">=") match = nVal >= tNum;
          else if (spec.op === ">") match = nVal > tNum;
          else if (spec.op === "<=") match = nVal <= tNum;
          else if (spec.op === "<") match = nVal < tNum;
        } else {
          r[spec.name] = null;
          continue;
        }
        r[spec.name] = match ? spec.trueLabel : spec.falseLabel;
      }
      registerVar(spec.name, spec.label || describeDerivedVar(spec), "binary", [spec.falseLabel, spec.trueLabel]);
    } else if (spec.kind === "log1p") {
      for (const r of workingRows) {
        const v = toNumberLoose(r[spec.sourceVar]);
        r[spec.name] = v !== null && v > -1 ? roundCalc(Math.log1p(v)) : null;
      }
      registerVar(spec.name, spec.label || `ln(1 + ${spec.sourceVar})`, "numeric", []);
    }
  }

  // 2. Apply subgroup filters
  if (prep.filters.length > 0) {
    workingRows = workingRows.filter((row) => prep.filters.every((rule) => matchesFilter(row, rule)));
  }

  // 3. Distribution-level derived variables (computed over eligible filtered subgroup)
  for (const spec of distLevelDerived) {
    if (spec.kind !== "quantiles") continue;
    const vals = workingRows
      .map((r) => toNumberLoose(r[spec.sourceVar]))
      .filter((x): x is number => x !== null)
      .sort((a, b) => a - b);
    const k = spec.bins;
    const prefix = k === 2 ? "M" : k === 3 ? "T" : "Q";
    const levels = Array.from({ length: k }, (_, i) => `${prefix}${i + 1}`);
    if (vals.length < k) {
      for (const r of workingRows) r[spec.name] = null;
    } else {
      const cuts: number[] = [];
      for (let i = 1; i < k; i++) {
        const pos = ((vals.length - 1) * i) / k;
        const base = Math.floor(pos);
        const rest = pos - base;
        const qVal =
          vals[base + 1] !== undefined ? vals[base] + rest * (vals[base + 1] - vals[base]) : vals[base];
        cuts.push(qVal);
      }
      for (const r of workingRows) {
        const v = toNumberLoose(r[spec.sourceVar]);
        if (v === null) {
          r[spec.name] = null;
          continue;
        }
        let binIdx = 0;
        while (binIdx < cuts.length && v > cuts[binIdx]) binIdx++;
        r[spec.name] = levels[binIdx];
      }
    }
    registerVar(spec.name, spec.label || `${spec.sourceVar} (${k} cuantiles)`, "ordinal", levels);
  }

  const filterDescriptions = prep.filters.map(describeFilterRule);
  const derivedDescriptions = prep.derived.map(describeDerivedVar);
  const parts: string[] = [];
  if (prep.filters.length) {
    parts.push(`Subgrupo filtrado: N=${workingRows.length}/${totalRows} (${filterDescriptions.join(" Y ")})`);
  }
  if (prep.derived.length) {
    parts.push(`Variables calculadas: ${derivedDescriptions.join("; ")}`);
  }

  return {
    variables: workingVars,
    rows: workingRows,
    totalRows,
    eligibleRows: workingRows.length,
    excludedRows: totalRows - workingRows.length,
    appliedFiltersCount: prep.filters.length,
    appliedDerivedCount: prep.derived.length,
    filterDescriptions,
    derivedDescriptions,
    prepSummary: parts.join(" · "),
  };
}

export function buildCohortPrepPythonSnippet(rawPrep?: CohortPreparationSpec | null): string {
  if (!rawPrep) return "";
  const prep = CohortPreparationSpecSchema.parse(rawPrep);
  if (!prep.filters.length && !prep.derived.length) return "";

  const lines: string[] = ["# Preparación declarativa reproducible (variables derivadas y filtro de subgrupo)"];
  for (const d of prep.derived) {
    if (d.kind === "bmi") {
      lines.push(
        `h_vals = pd.to_numeric(df[${JSON.stringify(d.heightVar)}], errors="coerce")`,
        d.heightUnit === "cm"
          ? `h_m = h_vals / 100.0`
          : d.heightUnit === "m"
            ? `h_m = h_vals`
            : `h_m = h_vals / 100.0 if h_vals.median() > 3 else h_vals`,
        `df[${JSON.stringify(d.name)}] = pd.to_numeric(df[${JSON.stringify(d.weightVar)}], errors="coerce") / (h_m ** 2)`
      );
    } else if (d.kind === "arithmetic") {
      const leftExpr = `pd.to_numeric(df[${JSON.stringify(d.leftVar)}], errors="coerce")`;
      const rightExpr =
        d.rightType === "const"
          ? String(d.rightConst ?? 0)
          : `pd.to_numeric(df[${JSON.stringify(d.rightVar ?? "")}], errors="coerce")`;
      lines.push(`df[${JSON.stringify(d.name)}] = (${leftExpr}) ${d.op} (${rightExpr})`);
    } else if (d.kind === "cut_threshold") {
      const cond =
        typeof d.threshold === "number"
          ? `pd.to_numeric(df[${JSON.stringify(d.sourceVar)}], errors="coerce") ${d.op} ${d.threshold}`
          : `df[${JSON.stringify(d.sourceVar)}].astype(str).str.strip().str.lower() == ${JSON.stringify(String(d.threshold).trim().toLowerCase())}`;
      lines.push(
        `df[${JSON.stringify(d.name)}] = np.where(${cond}, ${JSON.stringify(d.trueLabel)}, ${JSON.stringify(d.falseLabel)})`
      );
    } else if (d.kind === "log1p") {
      lines.push(`df[${JSON.stringify(d.name)}] = np.log1p(pd.to_numeric(df[${JSON.stringify(d.sourceVar)}], errors="coerce"))`);
    }
  }

  for (const f of prep.filters) {
    const colExpr = `df[${JSON.stringify(f.field)}]`;
    if (f.op === "empty") {
      lines.push(`df = df[${colExpr}.isna() | (${colExpr}.astype(str).str.strip() == "")]`);
    } else if (f.op === "not_empty") {
      lines.push(`df = df[${colExpr}.notna() & (${colExpr}.astype(str).str.strip() != "")]`);
    } else if (f.op === "contains") {
      lines.push(`df = df[${colExpr}.astype(str).str.lower().str.contains(${JSON.stringify(String(f.value ?? "").toLowerCase())}, na=False)]`);
    } else if (f.op === "in") {
      const arr = Array.isArray(f.value)
        ? f.value.map((x) => x.trim().toLowerCase())
        : String(f.value ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
      lines.push(`df = df[${colExpr}.astype(str).str.strip().str.lower().isin(${JSON.stringify(arr)})]`);
    } else if (["gt", "gte", "lt", "lte"].includes(f.op)) {
      const pyOp = f.op === "gt" ? ">" : f.op === "gte" ? ">=" : f.op === "lt" ? "<" : "<=";
      lines.push(`df = df[pd.to_numeric(${colExpr}, errors="coerce") ${pyOp} ${Number(f.value ?? 0)}]`);
    } else {
      const pyOp = f.op === "eq" ? "==" : "!=";
      const numV = typeof f.value === "number" ? f.value : Number(String(f.value ?? "").replace(",", "."));
      if (Number.isFinite(numV) && String(f.value ?? "").trim() !== "") {
        lines.push(`df = df[pd.to_numeric(${colExpr}, errors="coerce") ${pyOp} ${numV}]`);
      } else {
        lines.push(`df = df[${colExpr}.astype(str).str.strip().str.lower() ${pyOp} ${JSON.stringify(String(f.value ?? "").trim().toLowerCase())}]`);
      }
    }
  }

  for (const d of prep.derived.filter((x) => x.kind === "quantiles")) {
    const prefix = d.bins === 2 ? "M" : d.bins === 3 ? "T" : "Q";
    const labels = Array.from({ length: d.bins }, (_, i) => `${prefix}${i + 1}`);
    lines.push(
      `df[${JSON.stringify(d.name)}] = pd.qcut(pd.to_numeric(df[${JSON.stringify(d.sourceVar)}], errors="coerce"), q=${d.bins}, labels=${JSON.stringify(labels)}, duplicates="drop")`
    );
  }

  return lines.join("\n") + "\n";
}
