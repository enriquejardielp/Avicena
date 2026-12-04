import type { Cell, FormField, RecordOut } from "../src/lib/types.ts";

function isEmptyVal(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(",", ".").trim());
  return Number.isFinite(n) ? n : null;
}

function normalizeComparableText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).join(", ").toLowerCase();
  return String(v).trim().toLowerCase();
}

function roundCalc(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isCrfFieldVisible(field: FormField, values: Record<string, unknown>): boolean {
  const rule = field.visible_when;
  if (!rule || !rule.field) return true;
  const raw = values[rule.field];

  if (rule.op === "empty") return isEmptyVal(raw);
  if (rule.op === "not_empty") return !isEmptyVal(raw);
  if (isEmptyVal(raw)) return false;

  const numA = toNum(raw);
  const numTarget =
    typeof rule.value === "number"
      ? rule.value
      : Number(String(rule.value ?? "").replace(",", ".").trim());

  const textA = normalizeComparableText(raw);
  const textTarget = normalizeComparableText(rule.value ?? "");

  // Support human-friendly Sí/No matching against yesno fields stored as 1/0
  const matchesYesNo = (a: string, b: string) => {
    const yesSet = new Set(["1", "sí", "si", "true"]);
    const noSet = new Set(["0", "no", "false"]);
    if (yesSet.has(a) && yesSet.has(b)) return true;
    if (noSet.has(a) && noSet.has(b)) return true;
    return false;
  };

  switch (rule.op) {
    case "eq":
      if (numA !== null && Number.isFinite(numTarget) && String(rule.value ?? "").trim() !== "") {
        return numA === numTarget;
      }
      return textA === textTarget || matchesYesNo(textA, textTarget);
    case "neq":
      if (numA !== null && Number.isFinite(numTarget) && String(rule.value ?? "").trim() !== "") {
        return numA !== numTarget;
      }
      return textA !== textTarget && !matchesYesNo(textA, textTarget);
    case "gt":
      return numA !== null && Number.isFinite(numTarget) && numA > numTarget;
    case "gte":
      return numA !== null && Number.isFinite(numTarget) && numA >= numTarget;
    case "lt":
      return numA !== null && Number.isFinite(numTarget) && numA < numTarget;
    case "lte":
      return numA !== null && Number.isFinite(numTarget) && numA <= numTarget;
    default:
      return true;
  }
}

export function computeCrfCalculatedValues(
  fields: FormField[],
  values: Record<string, unknown>
): Record<string, unknown> {
  const next = { ...values };
  for (const field of fields) {
    const calc = field.calculated;
    if (!calc || !calc.leftVar) continue;
    if (!isCrfFieldVisible(field, next)) {
      next[field.name] = null;
      continue;
    }

    if (calc.kind === "bmi") {
      const weight = toNum(next[calc.leftVar]);
      const heightRaw = toNum(calc.rightVar ? next[calc.rightVar] : undefined);
      if (weight !== null && weight > 0 && heightRaw !== null && heightRaw > 0) {
        const hm = heightRaw > 3 ? heightRaw / 100 : heightRaw;
        next[field.name] = hm > 0.2 ? roundCalc(weight / (hm * hm)) : null;
      } else {
        next[field.name] = null;
      }
    } else if (calc.kind === "arithmetic") {
      const a = toNum(next[calc.leftVar]);
      const b =
        calc.rightType === "const"
          ? (typeof calc.rightConst === "number" && Number.isFinite(calc.rightConst) ? calc.rightConst : null)
          : toNum(calc.rightVar ? next[calc.rightVar] : undefined);
      if (a === null || b === null || !Number.isFinite(b)) {
        next[field.name] = null;
        continue;
      }
      const op = calc.op ?? "/";
      let out: number | null = null;
      if (op === "+") out = a + b;
      else if (op === "-") out = a - b;
      else if (op === "*") out = a * b;
      else if (op === "/") out = b !== 0 ? a / b : null;
      next[field.name] = out !== null && Number.isFinite(out) ? roundCalc(out) : null;
    }
  }
  return next;
}

export interface CrfCrossCheckViolation {
  field: string;
  otherField: string;
  message: string;
}

function isIsoDateLike(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export function evaluateCrfCrossChecks(
  fields: FormField[],
  values: Record<string, unknown>
): CrfCrossCheckViolation[] {
  const violations: CrfCrossCheckViolation[] = [];
  for (const field of fields) {
    const check = field.cross_check;
    if (!check || !check.otherField) continue;
    if (!isCrfFieldVisible(field, values)) continue;

    const aRaw = values[field.name];
    const bRaw = values[check.otherField];
    if (isEmptyVal(aRaw) || isEmptyVal(bRaw)) continue;

    const dateA = isIsoDateLike(aRaw);
    const dateB = isIsoDateLike(bRaw);
    let ok = true;

    if (dateA && dateB) {
      if (check.op === ">") ok = dateA > dateB;
      else if (check.op === ">=") ok = dateA >= dateB;
      else if (check.op === "<") ok = dateA < dateB;
      else if (check.op === "<=") ok = dateA <= dateB;
      else if (check.op === "!=") ok = dateA !== dateB;
    } else {
      const numA = toNum(aRaw);
      const numB = toNum(bRaw);
      if (numA !== null && numB !== null) {
        if (check.op === ">") ok = numA > numB;
        else if (check.op === ">=") ok = numA >= numB;
        else if (check.op === "<") ok = numA < numB;
        else if (check.op === "<=") ok = numA <= numB;
        else if (check.op === "!=") ok = numA !== numB;
      } else if (check.op === "!=") {
        ok = normalizeComparableText(aRaw) !== normalizeComparableText(bRaw);
      }
    }

    if (!ok) {
      const otherLabel = fields.find((f) => f.name === check.otherField)?.label || check.otherField;
      violations.push({
        field: field.name,
        otherField: check.otherField,
        message: check.message?.trim() || `«${field.label}» debe cumplir (${check.op}) respecto a «${otherLabel}».`,
      });
    }
  }
  return violations;
}

export const DEFAULT_VISIT_CHOICES = [
  "Basal (Día 0)",
  "Mes 1 (Día 30)",
  "Mes 3 (Día 90)",
  "Mes 6 (Día 180)",
  "Mes 12 (Día 365)",
  "Visita no programada",
] as const;

export const DEFAULT_VISIT_WINDOWS: Record<string, { targetDay: number; toleranceDays: number }> = {
  "Basal (Día 0)": { targetDay: 0, toleranceDays: 0 },
  "Mes 1 (Día 30)": { targetDay: 30, toleranceDays: 7 },
  "Mes 3 (Día 90)": { targetDay: 90, toleranceDays: 14 },
  "Mes 6 (Día 180)": { targetDay: 180, toleranceDays: 14 },
  "Mes 12 (Día 365)": { targetDay: 365, toleranceDays: 30 },
};

export interface VisitWindowAssessment {
  visitLabel: string;
  visitDate: string | null;
  baselineDate: string | null;
  actualDay: number | null;
  targetDay: number | null;
  toleranceDays: number | null;
  status: "en_ventana" | "fuera_de_ventana" | "sin_referencia";
  detail: string;
}

export function evaluateVisitWindow(
  visitLabel: string,
  visitDate: string | null,
  baselineDate: string | null,
  customWindows?: Record<string, { targetDay: number; toleranceDays: number }> | null
): VisitWindowAssessment {
  const windows = customWindows && Object.keys(customWindows).length ? customWindows : DEFAULT_VISIT_WINDOWS;
  const spec = windows[visitLabel];
  if (!spec || !visitDate || !baselineDate) {
    return {
      visitLabel,
      visitDate,
      baselineDate,
      actualDay: null,
      targetDay: spec ? spec.targetDay : null,
      toleranceDays: spec ? spec.toleranceDays : null,
      status: "sin_referencia",
      detail: spec ? `Objetivo protocolo: día ${spec.targetDay} (±${spec.toleranceDays} d)` : "Visita sin ventana fija",
    };
  }

  const tVisit = Date.parse(`${visitDate}T00:00:00Z`);
  const tBase = Date.parse(`${baselineDate}T00:00:00Z`);
  if (!Number.isFinite(tVisit) || !Number.isFinite(tBase)) {
    return {
      visitLabel,
      visitDate,
      baselineDate,
      actualDay: null,
      targetDay: spec.targetDay,
      toleranceDays: spec.toleranceDays,
      status: "sin_referencia",
      detail: "Fecha inválida para cálculo de ventana",
    };
  }

  const actualDay = Math.round((tVisit - tBase) / 86400000);
  const diff = Math.abs(actualDay - spec.targetDay);
  const inWindow = diff <= spec.toleranceDays;
  return {
    visitLabel,
    visitDate,
    baselineDate,
    actualDay,
    targetDay: spec.targetDay,
    toleranceDays: spec.toleranceDays,
    status: inWindow ? "en_ventana" : "fuera_de_ventana",
    detail: inWindow
      ? `Día ${actualDay} (en ventana ${spec.targetDay} ± ${spec.toleranceDays} d)`
      : `Día ${actualDay} — fuera de ventana (objetivo ${spec.targetDay} ± ${spec.toleranceDays} d)`,
  };
}

export interface SubjectTimelineSummary {
  subjectPseudoId: string;
  baselineDate: string | null;
  visits: Array<{
    recordId: string;
    visitLabel: string;
    visitDate: string | null;
    status: RecordOut["status"];
    assessment: VisitWindowAssessment;
  }>;
}

export function buildLongitudinalTimelines(
  records: RecordOut[],
  fields: FormField[]
): SubjectTimelineSummary[] {
  const visitField = fields.find((f) => f.name === "visita_estudio" || f.name === "visita");
  const dateField = fields.find((f) => f.name === "fecha_visita" || f.type === "date");
  if (!visitField) return [];

  const bySubject = new Map<string, RecordOut[]>();
  for (const r of records) {
    if (!r.subject_pseudo_id) continue;
    const arr = bySubject.get(r.subject_pseudo_id) ?? [];
    arr.push(r);
    bySubject.set(r.subject_pseudo_id, arr);
  }

  const timelines: SubjectTimelineSummary[] = [];
  for (const [subj, recs] of bySubject.entries()) {
    const sorted = [...recs].sort((a, b) => {
      const da = dateField ? String(a.data[dateField.name] ?? "") : "";
      const db = dateField ? String(b.data[dateField.name] ?? "") : "";
      if (da && db && da !== db) return da.localeCompare(db);
      return a.created_at.localeCompare(b.created_at);
    });

    const baselineRec =
      sorted.find((r) => String(r.data[visitField.name] ?? "").toLowerCase().includes("basal")) ?? sorted[0];
    const baselineDate =
      dateField && baselineRec && isIsoDateLike(baselineRec.data[dateField.name])
        ? String(baselineRec.data[dateField.name])
        : null;

    const visits = sorted.map((r) => {
      const visitLabel = String(r.data[visitField.name] ?? "Sin visita");
      const visitDate =
        dateField && isIsoDateLike(r.data[dateField.name]) ? String(r.data[dateField.name]) : null;
      return {
        recordId: r.id,
        visitLabel,
        visitDate,
        status: r.status,
        assessment: evaluateVisitWindow(visitLabel, visitDate, baselineDate, visitField.visit_windows),
      };
    });

    timelines.push({ subjectPseudoId: subj, baselineDate, visits });
  }

  return timelines.sort((a, b) => a.subjectPseudoId.localeCompare(b.subjectPseudoId));
}

export function neutralizeCsvCell(val: Cell | undefined): string {
  const raw = val === null || val === undefined ? "" : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function cleanRecordInput(fields: FormField[], inputData: Record<string, unknown>): Record<string, Cell> {
  const computedInput = computeCrfCalculatedValues(fields, inputData);
  const cleanedRecord: Record<string, Cell> = {};
  for (const field of fields) {
    if (!isCrfFieldVisible(field, computedInput)) {
      cleanedRecord[field.name] = null;
      continue;
    }

    const raw = computedInput[field.name];
    const isEmpty =
      raw === null ||
      raw === undefined ||
      (typeof raw === "string" && raw.trim() === "") ||
      (Array.isArray(raw) && raw.length === 0);

    if (field.required && !field.calculated && isEmpty) {
      throw new Error(`El campo obligatorio «${field.label}» está vacío.`);
    }
    if (isEmpty) {
      cleanedRecord[field.name] = null;
      continue;
    }

    if (field.type === "number") {
      const num = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
      if (!Number.isFinite(num)) {
        throw new Error(`«${field.label}» debe ser un valor numérico válido.`);
      }
      if (field.min !== null && num < field.min) {
        throw new Error(`«${field.label}» (${num}) es menor que el mínimo clínico permitido (${field.min}).`);
      }
      if (field.max !== null && num > field.max) {
        throw new Error(`«${field.label}» (${num}) supera el máximo clínico permitido (${field.max}).`);
      }
      cleanedRecord[field.name] = Math.round(num * 10000) / 10000;
    } else if (field.type === "yesno") {
      const low = String(raw).toLowerCase().trim();
      cleanedRecord[field.name] =
        raw === true || raw === 1 || low === "1" || low === "sí" || low === "si" ? 1 : 0;
    } else if (field.type === "checkbox") {
      cleanedRecord[field.name] = Array.isArray(raw) ? raw.map(String).join(", ") : String(raw).trim();
    } else {
      cleanedRecord[field.name] = String(raw).trim();
    }
  }

  const crossViolations = evaluateCrfCrossChecks(fields, cleanedRecord);
  if (crossViolations.length > 0) {
    throw new Error(crossViolations[0].message);
  }
  return cleanedRecord;
}

export function sanitizeFormField(field: FormField): FormField {
  const clean: FormField = {
    name: field.name,
    label: field.label,
    type: field.type,
    required: Boolean(field.required),
    choices: Array.isArray(field.choices) ? field.choices.map((s) => s.trim()).filter(Boolean) : [],
    min: typeof field.min === "number" && Number.isFinite(field.min) ? field.min : null,
    max: typeof field.max === "number" && Number.isFinite(field.max) ? field.max : null,
    unit: field.unit ?? "",
    help: field.help ?? "",
  };

  if (field.visible_when && field.visible_when.field) {
    clean.visible_when = {
      field: field.visible_when.field,
      op: field.visible_when.op,
      ...(field.visible_when.value !== undefined && field.visible_when.value !== ""
        ? { value: field.visible_when.value }
        : {}),
    };
  }

  if (field.type === "number" && field.calculated && field.calculated.leftVar) {
    const c = field.calculated;
    clean.calculated = {
      kind: c.kind,
      leftVar: c.leftVar,
      ...(c.kind === "arithmetic" ? { op: c.op ?? "/", rightType: c.rightType ?? "var" } : {}),
      ...(c.rightVar ? { rightVar: c.rightVar } : {}),
      ...(c.rightType === "const" && typeof c.rightConst === "number" && Number.isFinite(c.rightConst)
        ? { rightConst: c.rightConst }
        : {}),
    };
  }

  if (field.cross_check && field.cross_check.otherField) {
    clean.cross_check = {
      otherField: field.cross_check.otherField,
      op: field.cross_check.op,
      message: (field.cross_check.message ?? "").trim(),
    };
  }

  if (field.visit_windows && Object.keys(field.visit_windows).length > 0) {
    clean.visit_windows = field.visit_windows;
  }

  return clean;
}

export const CLINICAL_EDIT_REASON_PRESETS = [
  "Corrección de error de transcripción",
  "Actualización con informe fuente",
  "Resolución de query de monitorización",
  "Dato completado tras verificación",
] as const;

export function validateCrfFieldValue(
  field: FormField,
  value: unknown,
  options?: { checkRequired?: boolean }
): string | null {
  const isEmpty =
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);

  if (isEmpty) {
    if (options?.checkRequired && field.required && !field.calculated) {
      return `El campo obligatorio «${field.label}» está vacío.`;
    }
    return null;
  }

  if (field.type === "number") {
    const num = typeof value === "number" ? value : Number(String(value).replace(",", "."));
    if (!Number.isFinite(num)) {
      return "Introduce un valor numérico válido.";
    }
    if (field.min !== null && num < field.min) {
      return `Por debajo del mínimo clínico (${field.min}${field.unit ? ` ${field.unit}` : ""}).`;
    }
    if (field.max !== null && num > field.max) {
      return `Supera el máximo clínico (${field.max}${field.unit ? ` ${field.unit}` : ""}).`;
    }
  }

  return null;
}

export function areCrfValuesEqual(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join(", ");
    if (typeof v === "number") return Number.isFinite(v) ? String(Math.round(v * 10000) / 10000) : "";
    const s = String(v).trim();
    if (s === "") return "";
    if (/^-?\d+([.,]\d+)?$/.test(s)) {
      const n = Number(s.replace(",", "."));
      if (Number.isFinite(n)) return String(Math.round(n * 10000) / 10000);
    }
    return s;
  };
  return norm(a) === norm(b);
}

export interface ClinicalFormTemplate {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  fields: FormField[];
}

export const CLINICAL_FORM_TEMPLATES: ClinicalFormTemplate[] = [
  {
    id: "basal_antropo_vitales",
    name: "Basal: Demografía y Constantes Vitales",
    subtitle: "Incluye IMC automático y validación PAS ≥ PAD",
    description: "Recogida basal estructurada con datos demográficos, antropometría y constantes clínicas.",
    fields: [
      {
        name: "id_paciente",
        label: "ID del participante",
        type: "text",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "Código pseudonimizado del estudio",
      },
      {
        name: "sexo",
        label: "Sexo biológico",
        type: "radio",
        required: true,
        choices: ["Mujer", "Hombre"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "edad",
        label: "Edad",
        type: "number",
        required: true,
        choices: [],
        min: 18,
        max: 110,
        unit: "años",
        help: "",
      },
      {
        name: "peso_kg",
        label: "Peso corporal",
        type: "number",
        required: false,
        choices: [],
        min: 25,
        max: 280,
        unit: "kg",
        help: "",
      },
      {
        name: "talla_cm",
        label: "Talla",
        type: "number",
        required: false,
        choices: [],
        min: 90,
        max: 230,
        unit: "cm",
        help: "",
      },
      {
        name: "imc",
        label: "IMC calculado",
        type: "number",
        required: false,
        choices: [],
        min: 10,
        max: 80,
        unit: "kg/m²",
        help: "Calculado automáticamente a partir de peso y talla",
        calculated: { kind: "bmi", leftVar: "peso_kg", rightVar: "talla_cm" },
      },
      {
        name: "pad_mmhg",
        label: "Presión arterial diastólica (PAD)",
        type: "number",
        required: false,
        choices: [],
        min: 30,
        max: 160,
        unit: "mmHg",
        help: "",
      },
      {
        name: "pas_mmhg",
        label: "Presión arterial sistólica (PAS)",
        type: "number",
        required: false,
        choices: [],
        min: 50,
        max: 260,
        unit: "mmHg",
        help: "",
        cross_check: {
          otherField: "pad_mmhg",
          op: ">=",
          message: "La PAS debe ser mayor o igual que la PAD.",
        },
      },
    ],
  },
  {
    id: "seguimiento_longitudinal",
    name: "Seguimiento Longitudinal por Visitas",
    subtitle: "Ventanas temporales según protocolo + estado clínico",
    description: "Control evolutivo longitudinal con evaluación de cumplimiento de ventana de visita.",
    fields: [
      {
        name: "visita_estudio",
        label: "Visita del protocolo",
        type: "select",
        required: true,
        choices: [...DEFAULT_VISIT_CHOICES],
        min: null,
        max: null,
        unit: "",
        help: "Momento longitudinal del seguimiento",
        visit_windows: DEFAULT_VISIT_WINDOWS,
      },
      {
        name: "fecha_visita",
        label: "Fecha de la visita",
        type: "date",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "Se evalúa frente a la fecha basal del participante",
      },
      {
        name: "adherencia_tratamiento",
        label: "Adherencia terapéutica",
        type: "radio",
        required: true,
        choices: ["Completa (≥80%)", "Parcial (50–79%)", "Baja (<50%)"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "respuesta_clinica",
        label: "Respuesta clínica global",
        type: "select",
        required: false,
        choices: ["Remisión completa", "Mejoría parcial", "Estable", "Progresión"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "evento_clinico",
        label: "¿Presentó evento clínico relevante desde la última visita?",
        type: "yesno",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "detalle_evento",
        label: "Descripción clínica del evento",
        type: "textarea",
        required: false,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "Visible únicamente si se registró un evento clínico",
        visible_when: { field: "evento_clinico", op: "eq", value: "1" },
      },
    ],
  },
  {
    id: "evento_adverso",
    name: "Registro de Eventos Adversos (EA / EAS)",
    subtitle: "Gravedad, causalidad y criterios de seriedad con lógica condicional",
    description: "Formulario estructurado de farmacovigilancia clínica y seguridad del participante.",
    fields: [
      {
        name: "termino_ea",
        label: "Término médico del evento adverso",
        type: "text",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "Descripción clínica estandarizada sin datos identificativos",
      },
      {
        name: "fecha_inicio_ea",
        label: "Fecha de inicio",
        type: "date",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "fecha_resolucion_ea",
        label: "Fecha de resolución",
        type: "date",
        required: false,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "",
        cross_check: {
          otherField: "fecha_inicio_ea",
          op: ">=",
          message: "La fecha de resolución no puede ser anterior al inicio del evento.",
        },
      },
      {
        name: "gravedad_ea",
        label: "Gravedad (CTCAE)",
        type: "radio",
        required: true,
        choices: ["Grado 1 · Leve", "Grado 2 · Moderado", "Grado 3 · Grave", "Grado 4 · Riesgo vital"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "causalidad_ea",
        label: "Relación causal con la intervención",
        type: "select",
        required: true,
        choices: ["No relacionado", "Improbable", "Posible", "Probable", "Definitivo"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "es_eas",
        label: "¿Cumple criterio de Evento Adverso Serio (EAS)?",
        type: "yesno",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "criterio_seriedad",
        label: "Criterio de seriedad",
        type: "checkbox",
        required: true,
        choices: [
          "Hospitalización o prolongación",
          "Riesgo vital inmediato",
          "Incapacidad persistente",
          "Fallecimiento",
          "Evento médicamente significativo",
        ],
        min: null,
        max: null,
        unit: "",
        help: "",
        visible_when: { field: "es_eas", op: "eq", value: "1" },
      },
    ],
  },
  {
    id: "cuestionario_likert",
    name: "Escala de Síntomas y Calidad de Vida",
    subtitle: "Ítems ordinales estandarizados (0–4) y puntuación global",
    description: "Cuestionario clínico cuantitativo listo para análisis de fiabilidad y escalas ordinales.",
    fields: [
      {
        name: "dolor_intensidad",
        label: "Intensidad de dolor percibido (EVA 0–10)",
        type: "number",
        required: true,
        choices: [],
        min: 0,
        max: 10,
        unit: "puntos",
        help: "0 = ausencia de dolor, 10 = máximo dolor imaginable",
      },
      {
        name: "limitacion_funcional",
        label: "Limitación en actividades cotidianas",
        type: "radio",
        required: true,
        choices: ["0 · Ninguna", "1 · Leve", "2 · Moderada", "3 · Intensa", "4 · Extrema"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "calidad_sueno",
        label: "Calidad del descanso nocturno",
        type: "radio",
        required: true,
        choices: ["Muy buena", "Buena", "Regular", "Mala", "Muy mala"],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
      {
        name: "observaciones_clinicas",
        label: "Observaciones del evaluador",
        type: "textarea",
        required: false,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "",
      },
    ],
  },
];

export interface CodebookVariableSummary {
  name: string;
  label: string;
  type: "numeric" | "ordinal" | "categorical" | "binary" | "date" | "text";
  totalRows: number;
  validCount: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  summaryText: string;
  rangeText: string;
  topCategories: Array<{ label: string; count: number; pct: number }>;
  outlierCount: number;
}

function quantileSorted(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function computeCodebookSummary(
  variables: Array<{ name: string; label: string; type: "numeric" | "ordinal" | "categorical" | "binary" | "date" | "text"; levels: string[] }>,
  rows: Record<string, Cell>[]
): CodebookVariableSummary[] {
  const totalRows = rows.length;
  return variables.map((v) => {
    const rawVals = rows.map((r) => r[v.name]);
    const validRaw = rawVals.filter((val) => val !== null && val !== undefined && String(val).trim() !== "");
    const validCount = validRaw.length;
    const missingCount = totalRows - validCount;
    const missingPct = totalRows > 0 ? Math.round((missingCount / totalRows) * 1000) / 10 : 0;

    const strVals = validRaw.map((val) => String(val).trim());
    const freq = new Map<string, number>();
    for (const s of strVals) {
      freq.set(s, (freq.get(s) ?? 0) + 1);
    }
    const uniqueCount = freq.size;

    const topCategories = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([label, count]) => ({
        label,
        count,
        pct: validCount > 0 ? Math.round((count / validCount) * 1000) / 10 : 0,
      }));

    let summaryText = "—";
    let rangeText = "—";
    let outlierCount = 0;

    if (v.type === "numeric" || v.type === "ordinal") {
      const nums = validRaw
        .map((val) => (typeof val === "number" ? val : Number(String(val).replace(",", ".").trim())))
        .filter((n) => Number.isFinite(n))
        .sort((a, b) => a - b);

      if (nums.length > 0) {
        const mean = nums.reduce((acc, x) => acc + x, 0) / nums.length;
        const sd =
          nums.length > 1
            ? Math.sqrt(nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (nums.length - 1))
            : 0;
        const q1 = quantileSorted(nums, 0.25);
        const med = quantileSorted(nums, 0.5);
        const q3 = quantileSorted(nums, 0.75);
        const iqr = q3 - q1;
        if (iqr > 0) {
          const lo = q1 - 1.5 * iqr;
          const hi = q3 + 1.5 * iqr;
          outlierCount = nums.filter((n) => n < lo || n > hi).length;
        }
        const fmt = (n: number) => (Number.isInteger(n) ? String(n) : (Math.round(n * 100) / 100).toString());
        summaryText = `Media ${fmt(mean)} ± ${fmt(sd)} · Mediana ${fmt(med)} [${fmt(q1)}–${fmt(q3)}]`;
        rangeText = `${fmt(nums[0])} a ${fmt(nums[nums.length - 1])}`;
      } else if (topCategories.length > 0) {
        summaryText = topCategories.map((c) => `${c.label} (${c.pct}%)`).join(" · ");
      }
    } else if (v.type === "date") {
      const sortedDates = [...strVals].sort();
      if (sortedDates.length > 0) {
        rangeText = `${sortedDates[0]} → ${sortedDates[sortedDates.length - 1]}`;
        summaryText = `${uniqueCount} fechas distintas`;
      }
    } else if (topCategories.length > 0) {
      summaryText = topCategories.map((c) => `${c.label}: ${c.count} (${c.pct}%)`).join(" · ");
      rangeText = `${uniqueCount} ${uniqueCount === 1 ? "nivel" : "niveles"}`;
    }

    return {
      name: v.name,
      label: v.label || v.name,
      type: v.type,
      totalRows,
      validCount,
      missingCount,
      missingPct,
      uniqueCount,
      summaryText,
      rangeText,
      topCategories,
      outlierCount,
    };
  });
}


