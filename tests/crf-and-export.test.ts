import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLongitudinalTimelines,
  cleanRecordInput,
  computeCrfCalculatedValues,
  DEFAULT_VISIT_CHOICES,
  DEFAULT_VISIT_WINDOWS,
  evaluateCrfCrossChecks,
  evaluateVisitWindow,
  isCrfFieldVisible,
  sanitizeFormField,
} from "../shared/crfLogic.ts";
import {
  buildCrfDataDictionaryCsv,
  buildManuscriptMarkdownPack,
  buildStudyManuscriptReport,
} from "../src/lib/manuscriptExport.ts";
import type { AnalysisResult, Form, FormField, RecordOut, SavedAnalysis } from "../src/lib/types.ts";

function makeField(overrides: Partial<FormField>): FormField {
  return {
    name: "campo",
    label: "Campo",
    type: "text",
    required: false,
    choices: [],
    min: null,
    max: null,
    unit: "",
    help: "",
    ...overrides,
  };
}

describe("CRF Branching / Skip Logic, Calculated Fields & Cross-Field Edit Checks", () => {
  it("evaluates conditional visibility for yesno, text, numeric, empty and not_empty rules", () => {
    const embarazo = makeField({
      name: "embarazo_actual",
      label: "Embarazo actual",
      type: "yesno",
      required: true,
      visible_when: { field: "sexo", op: "eq", value: "Mujer" },
    });
    const semanas = makeField({
      name: "semanas_gestacion",
      label: "Semanas de gestación",
      type: "number",
      visible_when: { field: "embarazo_actual", op: "eq", value: "Sí" },
    });
    const nota = makeField({
      name: "nota_alta",
      label: "Nota de alta",
      type: "text",
      visible_when: { field: "edad", op: "gte", value: 65 },
    });
    const observacion = makeField({
      name: "observacion_extra",
      label: "Observación extra",
      type: "text",
      visible_when: { field: "motivo", op: "not_empty" },
    });
    const motivoVacio = makeField({
      name: "sin_motivo_flag",
      label: "Sin motivo",
      type: "text",
      visible_when: { field: "motivo", op: "empty" },
    });

    assert.equal(isCrfFieldVisible(embarazo, { sexo: "Hombre" }), false);
    assert.equal(isCrfFieldVisible(embarazo, { sexo: "Mujer" }), true);
    assert.equal(isCrfFieldVisible(semanas, { embarazo_actual: 1 }), true);
    assert.equal(isCrfFieldVisible(semanas, { embarazo_actual: 0 }), false);
    assert.equal(isCrfFieldVisible(nota, { edad: 64 }), false);
    assert.equal(isCrfFieldVisible(nota, { edad: 65 }), true);
    assert.equal(isCrfFieldVisible(observacion, { motivo: "" }), false);
    assert.equal(isCrfFieldVisible(observacion, { motivo: "Toxicidad" }), true);
    assert.equal(isCrfFieldVisible(motivoVacio, { motivo: "" }), true);
    assert.equal(isCrfFieldVisible(motivoVacio, { motivo: "Alta" }), false);
  });

  it("computes BMI (auto cm/m) and arithmetic formulas safely, clearing hidden calculated fields", () => {
    const fields: FormField[] = [
      makeField({ name: "registrar_antropo", label: "Registrar antropometría", type: "yesno" }),
      makeField({ name: "peso", label: "Peso", type: "number" }),
      makeField({ name: "talla", label: "Talla", type: "number" }),
      makeField({
        name: "imc",
        label: "IMC",
        type: "number",
        unit: "kg/m²",
        visible_when: { field: "registrar_antropo", op: "eq", value: "1" },
        calculated: { kind: "bmi", leftVar: "peso", rightVar: "talla" },
      }),
      makeField({ name: "pas", label: "PAS", type: "number" }),
      makeField({ name: "pad", label: "PAD", type: "number" }),
      makeField({
        name: "presion_pulso",
        label: "Presión de pulso",
        type: "number",
        calculated: { kind: "arithmetic", leftVar: "pas", op: "-", rightType: "var", rightVar: "pad" },
      }),
      makeField({
        name: "ratio_cero",
        label: "Ratio",
        type: "number",
        calculated: { kind: "arithmetic", leftVar: "pas", op: "/", rightType: "const", rightConst: 0 },
      }),
    ];

    const cmRes = computeCrfCalculatedValues(fields, {
      registrar_antropo: 1,
      peso: 70,
      talla: 175,
      pas: 130,
      pad: 80,
    });
    assert.equal(cmRes.imc, 22.86);
    assert.equal(cmRes.presion_pulso, 50);
    assert.equal(cmRes.ratio_cero, null);

    const metersRes = computeCrfCalculatedValues(fields, {
      registrar_antropo: "Sí",
      peso: 70,
      talla: 1.75,
    });
    assert.equal(metersRes.imc, 22.86);

    const hiddenRes = computeCrfCalculatedValues(fields, {
      registrar_antropo: 0,
      peso: 70,
      talla: 175,
      imc: 22.86,
    });
    assert.equal(hiddenRes.imc, null);
  });

  it("validates cross-field edit checks for numbers and ISO dates, and cleanRecordInput enforces all rules", () => {
    const fields: FormField[] = [
      makeField({ name: "sexo", label: "Sexo", type: "select", choices: ["Hombre", "Mujer"], required: true }),
      makeField({
        name: "semanas_gestacion",
        label: "Semanas de gestación",
        type: "number",
        required: true,
        visible_when: { field: "sexo", op: "eq", value: "Mujer" },
      }),
      makeField({ name: "peso", label: "Peso", type: "number" }),
      makeField({ name: "talla", label: "Talla", type: "number" }),
      makeField({
        name: "imc",
        label: "IMC",
        type: "number",
        required: true,
        calculated: { kind: "bmi", leftVar: "peso", rightVar: "talla" },
      }),
      makeField({ name: "pad", label: "PAD", type: "number" }),
      makeField({
        name: "pas",
        label: "PAS",
        type: "number",
        cross_check: { otherField: "pad", op: ">=", message: "La PAS debe ser mayor o igual que la PAD." },
      }),
      makeField({ name: "fecha_ingreso", label: "Fecha de ingreso", type: "date" }),
      makeField({
        name: "fecha_alta",
        label: "Fecha de alta",
        type: "date",
        cross_check: { otherField: "fecha_ingreso", op: ">=", message: "El alta no puede preceder al ingreso." },
      }),
    ];

    const bad = evaluateCrfCrossChecks(fields, {
      pas: 75,
      pad: 90,
      fecha_ingreso: "2026-05-10",
      fecha_alta: "2026-05-08",
    });
    assert.equal(bad.length, 2);
    assert.equal(bad[0].message, "La PAS debe ser mayor o igual que la PAD.");

    assert.throws(
      () =>
        cleanRecordInput(fields, {
          sexo: "Hombre",
          peso: 80,
          talla: 180,
          pas: 70,
          pad: 90,
        }),
      /La PAS debe ser mayor o igual que la PAD/
    );

    const cleaned = cleanRecordInput(fields, {
      sexo: "Hombre",
      semanas_gestacion: 12,
      peso: 80,
      talla: 180,
      pas: 125,
      pad: 80,
      fecha_ingreso: "2026-05-10",
      fecha_alta: "2026-05-14",
    });
    assert.equal(cleaned.semanas_gestacion, null);
    assert.equal(cleaned.imc, 24.69);
    assert.equal(cleaned.pas, 125);
  });

  it("sanitizes FormField objects without undefined properties for Firestore", () => {
    const dirty = makeField({
      name: "imc",
      label: "IMC",
      type: "number",
      visible_when: { field: "", op: "eq", value: "" },
      calculated: { kind: "bmi", leftVar: "peso", rightVar: "talla" },
      cross_check: undefined,
    });
    const clean = sanitizeFormField(dirty);
    assert.equal("visible_when" in clean, false);
    assert.equal("cross_check" in clean, false);
    assert.deepEqual(clean.calculated, { kind: "bmi", leftVar: "peso", rightVar: "talla" });
  });
});

describe("Longitudinal Visit Windows & Timeline Assessment", () => {
  it("evaluates protocol visit windows and builds sorted timelines per subject", () => {
    const inWin = evaluateVisitWindow("Mes 1 (Día 30)", "2026-02-02", "2026-01-01", DEFAULT_VISIT_WINDOWS);
    assert.equal(inWin.status, "en_ventana");
    assert.equal(inWin.actualDay, 32);

    const outWin = evaluateVisitWindow("Mes 1 (Día 30)", "2026-02-20", "2026-01-01", DEFAULT_VISIT_WINDOWS);
    assert.equal(outWin.status, "fuera_de_ventana");
    assert.equal(outWin.actualDay, 50);

    const fields: FormField[] = [
      makeField({
        name: "visita_estudio",
        label: "Visita",
        type: "select",
        choices: [...DEFAULT_VISIT_CHOICES],
        visit_windows: DEFAULT_VISIT_WINDOWS,
      }),
      makeField({ name: "fecha_visita", label: "Fecha", type: "date" }),
    ];

    const records: RecordOut[] = [
      {
        id: "rec_m1",
        dataset_id: "ds_1",
        subject_pseudo_id: "SUBJ-001",
        status: "completado",
        version: 1,
        created_at: "2026-02-20T10:00:00Z",
        created_by: "uid_1",
        data: { visita_estudio: "Mes 1 (Día 30)", fecha_visita: "2026-02-20" },
      },
      {
        id: "rec_b",
        dataset_id: "ds_1",
        subject_pseudo_id: "SUBJ-001",
        status: "verificado",
        version: 1,
        created_at: "2026-01-01T10:00:00Z",
        created_by: "uid_1",
        data: { visita_estudio: "Basal (Día 0)", fecha_visita: "2026-01-01" },
      },
    ];

    const timelines = buildLongitudinalTimelines(records, fields);
    assert.equal(timelines.length, 1);
    assert.equal(timelines[0].baselineDate, "2026-01-01");
    assert.equal(timelines[0].visits[0].visitLabel, "Basal (Día 0)");
    assert.equal(timelines[0].visits[0].assessment.status, "en_ventana");
    assert.equal(timelines[0].visits[1].visitLabel, "Mes 1 (Día 30)");
    assert.equal(timelines[0].visits[1].assessment.status, "fuera_de_ventana");
  });
});

describe("Manuscript Pack Export & REDCap-style Data Dictionary CSV", () => {
  it("exports Markdown manuscript pack with APA tables, citations, and reproducible Python script", () => {
    const result: AnalysisResult = {
      test: "t_test_ind",
      title: "Comparación de PAS por grupo",
      summary: "Diferencia estadísticamente significativa (t = 3.42, p = 0.002).",
      tables: [
        {
          title: "Tabla 1 · Comparación de grupos",
          columns: ["Grupo", "n", "Media ± DE", "p"],
          rows: [
            ["Control", 30, "142.1 ± 8.2", "0.002"],
            ["Tratamiento", 30, "128.4 ± 7.5", "—"],
          ],
          note: "Prueba t de Welch bilateral.",
        },
      ],
      charts: [],
      provenance: {
        spec_version: "1.0",
        engine: "python-scientific",
        engine_version: "1.0.0",
        runtime: "Python 3.11",
        verified_by_library: true,
        libraries: [
          {
            package: "scipy",
            version: "1.14.1",
            method: "scipy.stats.ttest_ind",
            citation: "Virtanen P et al. SciPy 1.0. Nat Methods. 2020.",
            role: "core",
          },
        ],
        dataset_sha256: "abc123",
        spec_hash: "def456",
        seed: 202604,
        executed_at_utc: "2026-05-01T12:00:00Z",
        warnings: ["Normalidad verificada mediante Shapiro-Wilk."],
      },
      reproducible_script: "from scipy import stats\nprint(stats.ttest_ind(a, b, equal_var=False))",
    };

    const md = buildManuscriptMarkdownPack(result, {
      studyName: "Ensayo HTA-2026",
      datasetName: "Cohorte Basal",
      interpretation: "El grupo tratado redujo 13.7 mmHg la PAS.",
    });

    assert.match(md, /# Paquete de Publicación · Comparación de PAS por grupo/);
    assert.match(md, /\| Control \| 30 \| 142\.1 ± 8\.2 \| 0\.002 \|/);
    assert.match(md, /\*\*scipy v1\.14\.1\*\*/);
    assert.match(md, /```python/);
    assert.match(md, /abc123/);

    const saved: SavedAnalysis = {
      id: "an_1",
      project_id: "proj_1",
      dataset_id: "ds_1",
      dataset_name: "Cohorte Basal",
      test: result.test,
      title: result.title,
      summary: result.summary,
      params: {},
      tables: result.tables,
      charts: [],
      source: "manual",
      is_pinned: false,
      note: "Revisado por estadístico",
      interpretation: "Significativo",
      provenance: result.provenance,
      reproducible_script: result.reproducible_script,
      created_by: "uid_1",
      created_by_name: "Dra. López",
      created_at: "2026-05-01T12:00:00Z",
      updated_at: "2026-05-01T12:00:00Z",
    };
    const report = buildStudyManuscriptReport([saved], "Ensayo HTA-2026");
    assert.match(report, /# Informe Estadístico para Manuscrito · Ensayo HTA-2026/);
    assert.match(report, /1 análisis incluidos/);
  });

  it("exports CRF Data Dictionary CSV with branching/calculated metadata and CSV formula neutralization", () => {
    const form: Form = {
      id: "frm_1",
      project_id: "proj_1",
      dataset_id: "ds_1",
      name: "Basal",
      description: "",
      created_at: "2026-01-01T00:00:00Z",
      record_count: 0,
      fields: [
        makeField({
          name: "imc",
          label: "=CMD('calc')",
          type: "number",
          unit: "kg/m²",
          min: 10,
          max: 80,
          visible_when: { field: "sexo", op: "eq", value: "Mujer" },
          calculated: { kind: "bmi", leftVar: "peso", rightVar: "talla" },
          cross_check: { otherField: "edad", op: ">", message: "Control" },
        }),
      ],
    };

    const csv = buildCrfDataDictionaryCsv(form);
    assert.match(csv, /"variable_name","label","field_type"/);
    assert.match(csv, /"'=CMD\('calc'\)"/);
    assert.match(csv, /"sexo eq Mujer"/);
    assert.match(csv, /"BMI\(peso, talla\)"/);
    assert.match(csv, /"> edad: Control"/);
  });
});
