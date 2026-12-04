import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildValidatedAnalysisSpec, extractReferencedVariables, VALID_TEST_NAMES } from "../shared/analysisSpec.ts";
import { applyCohortPreparation, buildCohortPrepPythonSnippet } from "../shared/cohortPrep.ts";
import { buildReproduciblePythonScript, computeDatasetSha256, computeSpecHash } from "../server/analysisProvenance.ts";
import { signAuditEntry, verifyAuditChain } from "../server/auditChain.ts";
import { resolveAnalysisPlaceholders, verifyNarrativeAgainstResult } from "../server/narrativeVerifier.ts";
import { runStatTest, StatsError } from "../server/statsEngine.ts";
import {
  executeStatisticalAnalysis,
  resetPythonWorkerHealthCacheForTests,
  VerifiedEngineUnavailableError,
} from "../server/statsWorkerClient.ts";
import type { Cell, Variable } from "../src/lib/types.ts";

describe("Avicena Phase 1 — AnalysisSpec, Provenance & Golden Biostatistics", () => {
  it("validates strict AnalysisSpec discriminated unions and rejects invalid specs", () => {
    const valid = buildValidatedAnalysisSpec(
      "cox_ph",
      { time: "dias", event: "evento", predictors: ["edad", "tratamiento"] },
      { seed: 123, alpha: 0.05, confLevel: 0.95, tieMethod: "efron" }
    );
    assert.equal(valid.test, "cox_ph");
    assert.equal(valid.options.seed, 123);
    assert.equal(valid.options.tieMethod, "efron");
    assert.equal(VALID_TEST_NAMES.length, 34);

    assert.throws(() =>
      buildValidatedAnalysisSpec("friedman", { vars: ["v1", "v2"] })
    );
    assert.throws(() =>
      buildValidatedAnalysisSpec("linreg", { outcome: "", predictors: ["x"] })
    );
  });

  it("produces deterministic datasetSha256 and specHash independent of key order", () => {
    const varsA: Variable[] = [
      { name: "pas", label: "PAS", type: "numeric", levels: [] },
      { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B"] },
    ];
    const varsB: Variable[] = [varsA[1], varsA[0]];
    const rowsA: Record<string, Cell>[] = [
      { pas: 120, grupo: "A" },
      { pas: 140, grupo: "B" },
    ];
    const rowsB: Record<string, Cell>[] = [
      { grupo: "A", pas: 120 },
      { grupo: "B", pas: 140 },
    ];

    const h1 = computeDatasetSha256(varsA, rowsA);
    const h2 = computeDatasetSha256(varsB, rowsB);
    assert.equal(h1, h2);
    assert.match(h1, /^[a-f0-9]{64}$/);

    const spec1 = buildValidatedAnalysisSpec("ttest", { outcome: "pas", group: "grupo" });
    const spec2 = buildValidatedAnalysisSpec("ttest", { group: "grupo", outcome: "pas" });
    assert.equal(computeSpecHash(spec1), computeSpecHash(spec2));
  });

  it("matches golden closed-form benchmark for Student t-test & Mann-Whitney", () => {
    const variables: Variable[] = [
      { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B"] },
      { name: "valor", label: "Valor", type: "numeric", levels: [] },
    ];
    // Symmetric identical variances: A=[10,12,14,16,18] (mean=14, sd=sqrt(10)), B=[20,22,24,26,28] (mean=24, sd=sqrt(10))
    // diff = -10, se = sqrt(10/5 + 10/5) = 2, t = -5.0, df = 8
    const rows: Record<string, Cell>[] = [
      { grupo: "A", valor: 10 },
      { grupo: "A", valor: 12 },
      { grupo: "A", valor: 14 },
      { grupo: "A", valor: 16 },
      { grupo: "A", valor: 18 },
      { grupo: "B", valor: 20 },
      { grupo: "B", valor: 22 },
      { grupo: "B", valor: 24 },
      { grupo: "B", valor: 26 },
      { grupo: "B", valor: 28 },
    ];

    const tRes = runStatTest("ttest", rows, variables, { outcome: "valor", group: "grupo" });
    const tRow = tRes.tables[1].rows[0];
    assert.equal(Number(tRow[1]), -5);
    assert.equal(Number(tRow[2]), 8);
    assert.ok(tRow[3] === "<0.001" || Number(String(tRow[3])) < 0.002);

    const mwRes = runStatTest("mannwhitney", rows, variables, { outcome: "valor", group: "grupo" });
    // Complete separation between 5 and 5 observations -> U = 0
    assert.equal(Number(mwRes.tables[1].rows[0][0]), 0);
  });

  it("matches golden analytical benchmark for paired t-test, OLS linear regression, and 2x2 Chi-square", () => {
    const variables: Variable[] = [
      { name: "x", label: "X", type: "numeric", levels: [] },
      { name: "y", label: "Y", type: "numeric", levels: [] },
      { name: "pre", label: "Pre", type: "numeric", levels: [] },
      { name: "post", label: "Post", type: "numeric", levels: [] },
      { name: "exp", label: "Exp", type: "binary", levels: ["No", "Sí"] },
      { name: "out", label: "Out", type: "binary", levels: ["No", "Sí"] },
    ];
    // Exact analytical OLS for x=[1..6], y=[4,9,10,15,16,21]: cov(x,y)/var(x) = 55.5 / 17.5 = 3.17142857
    const rows: Record<string, Cell>[] = [
      { x: 1, y: 4, pre: 10, post: 15, exp: "Sí", out: "Sí" },
      { x: 2, y: 9, pre: 12, post: 17, exp: "Sí", out: "Sí" },
      { x: 3, y: 10, pre: 14, post: 19, exp: "Sí", out: "No" },
      { x: 4, y: 15, pre: 16, post: 21, exp: "No", out: "No" },
      { x: 5, y: 16, pre: 18, post: 23, exp: "No", out: "No" },
      { x: 6, y: 21, pre: 20, post: 25, exp: "No", out: "Sí" },
    ];

    const ols = runStatTest("linreg", rows, variables, { outcome: "y", predictors: ["x"] });
    const summaryRow = ols.tables[0].rows[0];
    const r2 = Number(summaryRow[1]);
    assert.ok(r2 > 0.94 && r2 < 0.98, `Expected R² near 0.96, got ${r2}`);
    const slope = Number(ols.tables[1].rows[1][1]);
    assert.ok(Math.abs(slope - 3.1714) < 0.005, `Expected slope ~3.1714, got ${slope}`);
    assert.ok(ols.tables.length >= 3, "Expected residual diagnostics table in linreg");
    assert.ok(ols.charts.some((c) => c.title.includes("Residuos vs")));

    const paired = runStatTest("paired_ttest", rows, variables, { var1: "pre", var2: "post" });
    // Exact constant 5-unit shift between pre and post
    assert.equal(Math.abs(Number(paired.tables[1].rows[0][4])), 5);

    const chi = runStatTest("chi2", rows, variables, { row: "exp", col: "out" });
    // [[2,1],[1,2]] -> chi2 Pearson = 0.667, df = 1
    assert.ok(Math.abs(Number(chi.tables[1].rows[0][1]) - 0.667) < 0.02);
    assert.equal(Number(chi.tables[1].rows[0][2]), 1);
  });

  it("matches golden benchmarks for ROC AUC, Kaplan-Meier Greenwood CI, McNemar, Kappa, Logistic, Poisson, and Cox PH", () => {
    const variables: Variable[] = [
      { name: "score", label: "Score", type: "numeric", levels: [] },
      { name: "evento", label: "Evento", type: "binary", levels: ["0", "1"] },
      { name: "tiempo", label: "Tiempo", type: "numeric", levels: [] },
      { name: "edad", label: "Edad", type: "numeric", levels: [] },
      { name: "conteo", label: "Conteo", type: "numeric", levels: [] },
      { name: "r1", label: "R1", type: "binary", levels: ["0", "1"] },
      { name: "r2", label: "R2", type: "binary", levels: ["0", "1"] },
    ];

    const rows: Record<string, Cell>[] = [
      { score: 1, evento: 0, tiempo: 2, edad: 40, conteo: 1, r1: 0, r2: 0 },
      { score: 2, evento: 0, tiempo: 4, edad: 42, conteo: 1, r1: 0, r2: 0 },
      { score: 3, evento: 0, tiempo: 6, edad: 45, conteo: 1, r1: 0, r2: 1 },
      { score: 4, evento: 0, tiempo: 8, edad: 48, conteo: 2, r1: 0, r2: 0 },
      { score: 5, evento: 0, tiempo: 10, edad: 50, conteo: 2, r1: 0, r2: 0 },
      { score: 6, evento: 1, tiempo: 3, edad: 60, conteo: 4, r1: 1, r2: 1 },
      { score: 7, evento: 1, tiempo: 5, edad: 63, conteo: 5, r1: 1, r2: 1 },
      { score: 8, evento: 1, tiempo: 7, edad: 67, conteo: 5, r1: 1, r2: 1 },
      { score: 9, evento: 1, tiempo: 9, edad: 70, conteo: 6, r1: 1, r2: 1 },
      { score: 10, evento: 1, tiempo: 11, edad: 74, conteo: 7, r1: 1, r2: 1 },
    ];

    // Perfect marker separation -> AUC = 1.0
    const roc = runStatTest("roc_auc", rows, variables, { marker: "score", outcome: "evento" });
    assert.equal(Number(roc.tables[0].rows[0][2]), 1);

    // McNemar exact: b=0, c=1 -> p exact = 1.0000
    const mcn = runStatTest("mcnemar", rows, variables, { var1: "r1", var2: "r2" });
    assert.equal(Number(mcn.tables[1].rows[0][5]), 1);

    // Cohen's kappa with 9/10 agreement -> kappa = 0.8
    const kap = runStatTest("kappa_agreement", rows, variables, { var1: "r1", var2: "r2" });
    assert.ok(Math.abs(Number(kap.tables[0].rows[0][3]) - 0.8) < 0.05);

    // Kaplan-Meier bounds [0, 1] and 5 events
    const km = runStatTest("kaplan_meier", rows, variables, { time: "tiempo", event: "evento" });
    assert.equal(Number(km.tables[0].rows[0][2]), 5);
    const kmSeries = km.charts[0].series[0];
    for (const pt of km.charts[0].data) {
      const s = Number(pt[kmSeries]);
      const lo = Number(pt[`${kmSeries}__ci_lo`]);
      const hi = Number(pt[`${kmSeries}__ci_hi`]);
      assert.ok(lo >= 0 && lo <= s && s <= hi && hi <= 1);
    }

    // Poisson regression positive slope on score
    const pois = runStatTest("poisson_reg", rows, variables, { outcome: "conteo", predictors: ["score"] });
    const irr = Number(pois.tables[1].rows[1][5]);
    assert.ok(irr > 1.15 && irr < 1.35, `Expected positive IRR ~1.22, got ${irr}`);

    // Cox PH with a dedicated coherent survival fixture (earlier events in older patients -> HR > 1)
    const coxRows: Record<string, Cell>[] = [
      { tiempo: 2, evento: 1, edad: 76 },
      { tiempo: 3, evento: 1, edad: 72 },
      { tiempo: 4, evento: 1, edad: 68 },
      { tiempo: 5, evento: 1, edad: 64 },
      { tiempo: 6, evento: 1, edad: 60 },
      { tiempo: 8, evento: 0, edad: 50 },
      { tiempo: 9, evento: 0, edad: 48 },
      { tiempo: 10, evento: 0, edad: 45 },
      { tiempo: 11, evento: 0, edad: 42 },
      { tiempo: 12, evento: 0, edad: 38 },
    ];
    const cox = runStatTest("cox_ph", coxRows, variables, { time: "tiempo", event: "evento", predictors: ["edad"] });
    const cIndex = Number(cox.tables[0].rows[0][2]);
    const hrEdad = Number(cox.tables[1].rows[0][5]);
    assert.ok(cIndex > 0.85, `Expected C-index > 0.85, got ${cIndex}`);
    assert.ok(hrEdad > 1.0, `Expected HR > 1 for edad, got ${hrEdad}`);
    assert.ok(cox.tables.length >= 3, "Expected Schoenfeld proportional hazards diagnostic table");
  });

  it("validates all 9 new tests and upgraded post-hoc / epidemiology / diagnostic extensions", () => {
    const variables: Variable[] = [
      { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B", "C"] },
      { name: "v1", label: "V1", type: "numeric", levels: [] },
      { name: "v2", label: "V2", type: "numeric", levels: [] },
      { name: "v3", label: "V3", type: "numeric", levels: [] },
      { name: "count_od", label: "Count OD", type: "numeric", levels: [] },
      { name: "evento", label: "Evento", type: "binary", levels: ["0", "1"] },
      { name: "exp", label: "Exposición", type: "binary", levels: ["0", "1"] },
      { name: "tiempo", label: "Tiempo", type: "numeric", levels: [] },
      { name: "serie", label: "Serie", type: "numeric", levels: [] },
      { name: "t_idx", label: "Mes", type: "numeric", levels: [] },
    ];

    const rows: Record<string, Cell>[] = Array.from({ length: 18 }, (_, i) => ({
      grupo: i < 6 ? "A" : i < 12 ? "B" : "C",
      v1: i === 17 ? 120 : 10 + i * 1.2,
      v2: 14 + i * 1.3 + (i % 2 === 0 ? 0.4 : -0.4),
      v3: 18 + i * 1.5,
      count_od: i < 6 ? 1 : i < 12 ? 3 : 28 + (i % 4) * 9,
      evento: i % 3 === 0 ? 1 : 0,
      exp: i >= 9 ? 1 : 0,
      tiempo: 10 + i,
      serie: 50 + i * 2.5 + Math.sin((2 * Math.PI * i) / 6) * 4,
      t_idx: i + 1,
    }));
    rows[2].v2 = null;

    // 1. Outlier detection (should flag row 18 v1=120)
    const outRes = runStatTest("outlier_detection", rows, variables, { vars: ["v1"], z_threshold: 2.5 });
    assert.ok(Number(outRes.tables[0].rows[0][3]) >= 1);

    // 2. Missing data analysis
    const missRes = runStatTest("missing_analysis", rows, variables, { vars: ["v1", "v2", "grupo"] });
    assert.ok(missRes.summary.includes("Completitud global"));
    assert.equal(Number(missRes.tables[0].rows[1][3]), 1);

    // 3. Repeated-measures ANOVA with Greenhouse-Geisser + Holm post-hoc
    const rmRes = runStatTest("rm_anova", rows, variables, { vars: ["v1", "v2", "v3"] });
    assert.equal(rmRes.tables.length, 3);
    assert.equal(rmRes.charts[0].type, "line");

    // 4. ICC (Shrout-Fleiss)
    const iccRes = runStatTest("icc", rows, variables, { vars: ["v1", "v2"], icc_type: "agreement" });
    assert.equal(iccRes.tables[0].rows.length, 4);

    // 5. ANOVA + Kruskal-Wallis post-hoc table & Friedman post-hoc table
    const anovaRes = runStatTest("anova", rows, variables, { outcome: "v1", group: "grupo" });
    assert.ok(anovaRes.tables.length >= 4, "Expected Kruskal-Wallis Holm post-hoc table[3]");
    const friedRes = runStatTest("friedman", rows, variables, { vars: ["v1", "v2", "v3"] });
    assert.ok(friedRes.tables.length >= 3, "Expected Friedman Wilcoxon-Holm post-hoc table[2]");

    // 6. Correlation with Kendall tau-b
    const kendallRes = runStatTest("correlation", rows, variables, { vars: ["v1", "v3"], method: "kendall" });
    assert.ok(kendallRes.title.includes("τ-b"));
    assert.ok(kendallRes.summary.includes("τ ="));

    // 7. Poisson overdispersion warning + Negative Binomial regression
    const poisOd = runStatTest("poisson_reg", rows, variables, { outcome: "count_od", predictors: ["t_idx"] });
    assert.ok(poisOd.summary.includes("Sobredispersión") || (poisOd.tables[0].note ?? "").includes("Sobredispersión"));
    const nbRes = runStatTest("negbin_reg", rows, variables, { outcome: "count_od", predictors: ["t_idx"] });
    assert.ok(Number(nbRes.tables[0].rows[0][1]) > 0);

    // 8. Epidemiology RRR + Diagnostic Simel LR CI + Incidence/Prevalence person-time
    const epiRes = runStatTest("epidemiology_2x2", rows, variables, { exposure: "exp", outcome: "evento" });
    assert.ok(epiRes.tables[1].rows.some((r) => String(r[0]).includes("RRR")));
    const diagRes = runStatTest("diagnostic_test", rows, variables, { test_var: "exp", gold_standard: "evento" });
    assert.ok(diagRes.tables[1].rows.some((r) => String(r[0]).includes("Odds Ratio Diagnóstica")));
    const incRes = runStatTest("incidence_prevalence", rows, variables, { outcome: "evento", group: "grupo", time: "tiempo" });
    assert.equal(incRes.tables[0].rows.length, 3);

    // 9. Sample size (power mode + cohort_rr) and Multiple Testing (screen + pvalues modes)
    const powRes = runStatTest("sample_size", rows, variables, {
      calc_mode: "power",
      design: "cohort_rr",
      n1: 80,
      p2: 0.15,
      rr_val: 2.0,
      alpha: 0.05,
    });
    assert.ok(powRes.summary.includes("potencia alcanzada"));

    const mtPvalRes = runStatTest("multiple_testing", rows, variables, {
      mode: "pvalues",
      pvalues: [0.001, 0.02, 0.04, 0.5],
      labels: ["H1", "H2", "H3", "H4"],
      method: "fdr_bh",
    });
    assert.equal(mtPvalRes.tables[0].rows.length, 4);
    const mtScreenRes = runStatTest("multiple_testing", rows, variables, {
      mode: "screen",
      group: "grupo",
      vars: ["v1", "v3"],
      method: "holm",
    });
    assert.equal(mtScreenRes.tables[0].rows.length, 2);

    // 10. Time series: Trend/Seasonal + ARIMA
    const tsTrend = runStatTest("ts_trend_seasonal", rows, variables, { outcome: "serie", time: "t_idx", period: 6 });
    assert.equal(tsTrend.charts[0].type, "line");
    assert.ok(tsTrend.tables.length === 2, "Expected seasonal indices table when n >= 2 * period");

    const tsArima = runStatTest("ts_arima", rows, variables, {
      outcome: "serie",
      time: "t_idx",
      p: 1,
      d: 1,
      q: 0,
      forecast_steps: 4,
      auto_order: true,
    });
    assert.equal(tsArima.tables[2].rows.length, 4);
    assert.equal(tsArima.charts[0].type, "line");
  });

  it("validates Bland-Altman, ANCOVA, PCA, Ordinal Logistic Regression and upgraded ICC models", () => {
    const variables: Variable[] = [
      { name: "tratamiento", label: "Tratamiento", type: "categorical", levels: ["Control", "Activo", "Combinado"] },
      { name: "pas_pre", label: "PAS basal", type: "numeric", levels: [] },
      { name: "pas_post", label: "PAS 12s", type: "numeric", levels: [] },
      { name: "edad", label: "Edad", type: "numeric", levels: [] },
      { name: "m1", label: "Método 1", type: "numeric", levels: [] },
      { name: "m2", label: "Método 2", type: "numeric", levels: [] },
      { name: "v1", label: "V1", type: "numeric", levels: [] },
      { name: "v2", label: "V2", type: "numeric", levels: [] },
      { name: "v3", label: "V3", type: "numeric", levels: [] },
      { name: "gravedad", label: "Gravedad", type: "ordinal", levels: ["Leve", "Moderado", "Grave"] },
      { name: "biomarcador", label: "Biomarcador", type: "numeric", levels: [] },
    ];

    // 1. ICC variants (ICC2_1, ICC3_1, ICC2_k) + schema validation
    const iccSpec = buildValidatedAnalysisSpec("icc", { vars: ["m1", "m2"], icc_type: "ICC2_k" });
    if (iccSpec.test !== "icc") assert.fail("Expected icc spec");
    assert.equal(iccSpec.params.icc_type, "ICC2_k");

    const baRows: Record<string, Cell>[] = [
      { m1: 120, m2: 118, tratamiento: "Control", pas_pre: 140, pas_post: 138, edad: 50, v1: 10, v2: 20, v3: 5, gravedad: "Leve", biomarcador: 1.1 },
      { m1: 132, m2: 129, tratamiento: "Control", pas_pre: 145, pas_post: 142, edad: 54, v1: 12, v2: 24, v3: 6, gravedad: "Leve", biomarcador: 1.5 },
      { m1: 144, m2: 140, tratamiento: "Control", pas_pre: 150, pas_post: 147, edad: 58, v1: 14, v2: 28, v3: 7, gravedad: "Leve", biomarcador: 1.9 },
      { m1: 155, m2: 152, tratamiento: "Control", pas_pre: 155, pas_post: 151, edad: 62, v1: 16, v2: 31, v3: 8, gravedad: "Moderado", biomarcador: 2.0 },
      { m1: 162, m2: 159, tratamiento: "Control", pas_pre: 160, pas_post: 156, edad: 65, v1: 18, v2: 35, v3: 9, gravedad: "Moderado", biomarcador: 2.3 },
      { m1: 128, m2: 126, tratamiento: "Activo", pas_pre: 142, pas_post: 130, edad: 51, v1: 11, v2: 21, v3: 9, gravedad: "Leve", biomarcador: 1.6 },
      { m1: 136, m2: 133, tratamiento: "Activo", pas_pre: 148, pas_post: 134, edad: 55, v1: 13, v2: 25, v3: 10, gravedad: "Moderado", biomarcador: 2.4 },
      { m1: 146, m2: 142, tratamiento: "Activo", pas_pre: 152, pas_post: 137, edad: 60, v1: 15, v2: 29, v3: 12, gravedad: "Moderado", biomarcador: 2.8 },
      { m1: 158, m2: 154, tratamiento: "Activo", pas_pre: 158, pas_post: 141, edad: 63, v1: 17, v2: 33, v3: 13, gravedad: "Moderado", biomarcador: 3.1 },
      { m1: 168, m2: 165, tratamiento: "Activo", pas_pre: 164, pas_post: 145, edad: 67, v1: 19, v2: 37, v3: 14, gravedad: "Grave", biomarcador: 3.5 },
      { m1: 118, m2: 116, tratamiento: "Combinado", pas_pre: 144, pas_post: 122, edad: 49, v1: 9, v2: 18, v3: 15, gravedad: "Leve", biomarcador: 1.8 },
      { m1: 130, m2: 127, tratamiento: "Combinado", pas_pre: 149, pas_post: 126, edad: 53, v1: 11, v2: 22, v3: 16, gravedad: "Moderado", biomarcador: 2.9 },
      { m1: 141, m2: 138, tratamiento: "Combinado", pas_pre: 154, pas_post: 129, edad: 57, v1: 13, v2: 26, v3: 18, gravedad: "Grave", biomarcador: 3.7 },
      { m1: 150, m2: 147, tratamiento: "Combinado", pas_pre: 159, pas_post: 133, edad: 61, v1: 15, v2: 30, v3: 20, gravedad: "Grave", biomarcador: 4.1 },
      { m1: 160, m2: 157, tratamiento: "Combinado", pas_pre: 165, pas_post: 137, edad: 66, v1: 17, v2: 34, v3: 21, gravedad: "Grave", biomarcador: 4.6 },
      { m1: 125, m2: 123, tratamiento: "Control", pas_pre: 138, pas_post: 136, edad: 48, v1: 10, v2: 19, v3: 4, gravedad: "Leve", biomarcador: 1.2 },
      { m1: 138, m2: 135, tratamiento: "Activo", pas_pre: 150, pas_post: 136, edad: 59, v1: 14, v2: 27, v3: 11, gravedad: "Moderado", biomarcador: 2.6 },
      { m1: 148, m2: 145, tratamiento: "Combinado", pas_pre: 156, pas_post: 131, edad: 60, v1: 16, v2: 32, v3: 19, gravedad: "Grave", biomarcador: 4.2 },
    ];

    const icc2k = runStatTest("icc", baRows, variables, { vars: ["m1", "m2"], icc_type: "ICC2_k" });
    assert.ok(icc2k.summary.includes("ICC(2,k)"));
    assert.equal(icc2k.tables[0].rows.length, 4);
    assert.equal(icc2k.charts[0].type, "scatter");

    // 2. Bland-Altman (systematic positive bias m1 > m2 ~ 2.9, LoA lines in chart meta)
    const baSpec = buildValidatedAnalysisSpec("bland_altman", { var1: "m1", var2: "m2" });
    assert.deepEqual(extractReferencedVariables(baSpec).sort(), ["m1", "m2"]);
    const baRes = runStatTest("bland_altman", baRows, variables, { var1: "m1", var2: "m2" });
    const biasVal = Number(baRes.tables[0].rows[1][1]);
    const loaLow = Number(baRes.tables[0].rows[3][1]);
    const loaHigh = Number(baRes.tables[0].rows[4][1]);
    assert.ok(biasVal > 2.0 && biasVal < 4.0, `Expected bias near ~2.9, got ${biasVal}`);
    assert.ok(loaLow < biasVal && biasVal < loaHigh);
    assert.equal(baRes.charts[0].type, "scatter");
    assert.ok(typeof baRes.charts[0].meta?.loaLow === "number");
    assert.ok(typeof baRes.charts[0].meta?.loaHigh === "number");

    // 3. ANCOVA (outcome ~ group + covariates; extractReferencedVariables must include covariates)
    const ancSpec = buildValidatedAnalysisSpec("ancova", {
      outcome: "pas_post",
      group: "tratamiento",
      covariates: ["pas_pre", "edad"],
    });
    assert.deepEqual(extractReferencedVariables(ancSpec).sort(), ["edad", "pas_post", "pas_pre", "tratamiento"]);
    const ancRes = runStatTest("ancova", baRows, variables, ancSpec.params);
    assert.equal(ancRes.tables.length, 3);
    assert.ok(ancRes.tables[0].rows.some((r) => String(r[0]).includes("pas_pre")));
    assert.ok(Number(ancRes.tables[0].rows[0][6]) > 0.85, "Expected high partial eta^2 for tratamiento after adjusting for baseline PAS");
    assert.equal(ancRes.tables[2].rows.length, 3); // 3 pairwise Holm contrasts across 3 groups
    assert.equal(ancRes.charts[0].type, "bar");

    // 4. PCA (standardized eigenvalues sum to p=3, variance sums to 100%, KMO + Bartlett + Scree + CP1/CP2)
    const pcaSpec = buildValidatedAnalysisSpec("pca", { vars: ["v1", "v2", "v3"], scale: "true", group: "tratamiento" });
    if (pcaSpec.test !== "pca") assert.fail("Expected pca spec");
    assert.equal(pcaSpec.params.scale, true);
    assert.deepEqual(extractReferencedVariables(pcaSpec).sort(), ["tratamiento", "v1", "v2", "v3"]);
    const pcaRes = runStatTest("pca", baRows, variables, pcaSpec.params);
    assert.equal(pcaRes.tables.length, 3);
    const eigSum = pcaRes.tables[1].rows.reduce((s, r) => s + Number(r[1]), 0);
    assert.ok(Math.abs(eigSum - 3) < 0.05, `Expected sum of eigenvalues = 3, got ${eigSum}`);
    assert.equal(pcaRes.charts[0].type, "bar");
    assert.equal(pcaRes.charts[1].type, "scatter");
    assert.equal(pcaRes.charts[1].meta?.refZero, true);

    // 5. Ordinal Logistic Regression (proportional odds on 3-level ordinal outcome)
    const ordSpec = buildValidatedAnalysisSpec("ordinal_logreg", {
      outcome: "gravedad",
      predictors: ["biomarcador", "edad"],
    });
    assert.deepEqual(extractReferencedVariables(ordSpec).sort(), ["biomarcador", "edad", "gravedad"]);
    const ordRes = runStatTest("ordinal_logreg", baRows, variables, ordSpec.params);
    assert.equal(ordRes.tables.length, 3);
    const pseudoR2 = Number(ordRes.tables[0].rows[0][3]);
    const cIndex = Number(ordRes.tables[0].rows[0][7]);
    const orBiom = Number(ordRes.tables[1].rows[0][5]);
    const alpha1 = Number(ordRes.tables[2].rows[0][1]);
    const alpha2 = Number(ordRes.tables[2].rows[1][1]);
    assert.ok(pseudoR2 > 0.3, `Expected Pseudo R² > 0.3, got ${pseudoR2}`);
    assert.ok(cIndex > 0.85, `Expected C-index > 0.85, got ${cIndex}`);
    assert.ok(orBiom > 1.0, `Expected proportional OR > 1 for biomarcador, got ${orBiom}`);
    assert.ok(alpha1 < alpha2, `Expected strictly increasing thresholds alpha1 (${alpha1}) < alpha2 (${alpha2})`);
  });

  it("enforces zero fabricated numbers in AI narratives and resolves {{resultado.*}} placeholders", () => {
    const sampleResult = {
      test: "ttest" as const,
      title: "Prueba t de Student",
      summary: "t(8) = -5.000, p = <0.001, d de Cohen = 3.162",
      tables: [
        {
          title: "Descriptivos",
          columns: ["Grupo", "N", "Media", "DE"],
          rows: [
            ["A", 5, 14, 3.162],
            ["B", 5, 24, 3.162],
          ],
          note: "",
        },
      ],
      charts: [],
    };

    const resolved = resolveAnalysisPlaceholders(
      "Resumen: {{resultado.summary}} (Media A = {{resultado.tables[0].rows[0][2]}}).",
      sampleResult
    );
    assert.ok(resolved.includes("t(8) = -5.000"));
    assert.ok(resolved.includes("Media A = 14"));

    const validNarrative = verifyNarrativeAgainstResult(
      "Se observó una diferencia estadísticamente significativa ({{resultado.summary}}) entre el grupo A (media 14) y B (media 24) al nivel α = 0.05.",
      sampleResult
    );
    assert.equal(validNarrative.ok, true);
    assert.deepEqual(validNarrative.unverifiedNumbers, []);

    const hallucinatedNarrative = verifyNarrativeAgainstResult(
      "La diferencia alcanzó t = -5.000 con p = 0.023 y una razón de odds de 9.99 en 420 pacientes.",
      sampleResult
    );
    assert.equal(hallucinatedNarrative.ok, false);
    assert.ok(hallucinatedNarrative.unverifiedNumbers.includes("0.023"));
    assert.ok(hallucinatedNarrative.unverifiedNumbers.includes("9.99"));
    assert.ok(hallucinatedNarrative.unverifiedNumbers.includes("420"));
    assert.ok(hallucinatedNarrative.safeText.includes("Resumen estadístico verificado (Avicena)"));
    assert.ok(!hallucinatedNarrative.safeText.includes("420 pacientes"));

    const spec = buildValidatedAnalysisSpec("ts_arima", { outcome: "pas", p: 1, d: 1, q: 0, forecast_steps: 4, auto_order: true });
    const pyScript = buildReproduciblePythonScript(spec, "spec_hash_123", "abc123def4567890");
    assert.ok(pyScript.includes("scipy import stats"));
    assert.ok(pyScript.includes("abc123def4567890"));
  });

  it("tags ts-legacy provenance when scientific Python is absent and blocks with 503-class error when requireVerifiedEngine=true", async () => {
    resetPythonWorkerHealthCacheForTests();
    const variables: Variable[] = [
      { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B"] },
      { name: "pas", label: "PAS", type: "numeric", levels: [] },
    ];
    const rows: Record<string, Cell>[] = [
      { grupo: "A", pas: 140 },
      { grupo: "A", pas: 144 },
      { grupo: "B", pas: 120 },
      { grupo: "B", pas: 124 },
    ];

    const env = await executeStatisticalAnalysis({
      test: "ttest",
      rows,
      variables,
      params: { outcome: "pas", group: "grupo" },
      pythonBin: "/nonexistent/python-bin",
      requireVerifiedEngine: false,
    });

    assert.equal(env.result.provenance?.engine, "ts-legacy");
    assert.equal(env.result.provenance?.verified_by_library, false);
    assert.equal(env.result.provenance?.dataset_sha256, env.datasetSha256);
    assert.equal(env.result.provenance?.spec_hash, env.specHash);
    assert.ok(env.result.reproducible_script?.includes("scipy import stats"));

    await assert.rejects(
      () =>
        executeStatisticalAnalysis({
          test: "ttest",
          rows,
          variables,
          params: { outcome: "pas", group: "grupo" },
          pythonBin: "/nonexistent/python-bin",
          requireVerifiedEngine: true,
        }),
      VerifiedEngineUnavailableError
    );

    // Invalid statistical params still throw StatsError (not masked by fallback)
    await assert.rejects(
      () =>
        executeStatisticalAnalysis({
          test: "ttest",
          rows,
          variables,
          params: { outcome: "", group: "grupo" },
          pythonBin: "/nonexistent/python-bin",
          requireVerifiedEngine: false,
        }),
      StatsError
    );
  });

  it("supports ANALYSIS_UPDATED in HMAC audit chain verification", () => {
    const e1 = signAuditEntry({
      projectId: "proj_1",
      actorUid: "u1",
      actorName: "Dra. Demo",
      actorRole: "estadistico",
      action: "ANALYSIS_SAVED",
      resourceType: "savedAnalysis",
      resourceId: "ana_1",
      outcome: "SUCCESS",
      prevHash: "GENESIS",
    });
    const e2 = signAuditEntry({
      projectId: "proj_1",
      actorUid: "u1",
      actorName: "Dra. Demo",
      actorRole: "estadistico",
      action: "ANALYSIS_UPDATED",
      resourceType: "savedAnalysis",
      resourceId: "ana_1",
      outcome: "SUCCESS",
      details: { updatedFields: ["note"] },
      prevHash: e1.entryHash,
    });
    const check = verifyAuditChain([e1, e2]);
    assert.equal(check.valid, true);
  });

  it("invokes isolated worker with minimal column projection and zero secret environment variables", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "avicena-worker-test-"));
    const mockPy = path.join(tmpDir, "mock-python");
    const envCaptureFile = path.join(tmpDir, "captured-input.json");
    fs.writeFileSync(
      mockPy,
      `#!/usr/bin/env node
const fs = require("fs");
if (process.argv.includes("--health")) {
  console.log(JSON.stringify({ ok: true, engine: "python-scientific" }));
  process.exit(0);
}
const raw = fs.readFileSync(0, "utf8");
const payload = JSON.parse(raw);
fs.writeFileSync(${JSON.stringify(envCaptureFile)}, JSON.stringify({
  hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
  hasAuditSecret: Boolean(process.env.AUDIT_HMAC_SECRET),
  hasVaultSecret: Boolean(process.env.VAULT_ENCRYPTION_SECRET),
  rowKeys: Object.keys(payload.rows[0] || {}),
  varNames: (payload.variables || []).map((v) => v.name),
}));
console.log(JSON.stringify({
  ok: true,
  result: {
    test: "ttest",
    title: "Prueba t verificada",
    summary: "t(8) = -5.000, p = <0.001",
    tables: [{ title: "T", columns: ["t"], rows: [[-5]], note: "" }],
    charts: [],
    provenance: {
      spec_version: "1.0",
      spec_hash: payload.spec_hash,
      dataset_sha256: payload.dataset_sha256,
      engine: "python-scientific",
      engine_version: "python-3.11.mock",
      runtime: "Python 3.11 (Mock Scientific)",
      libraries: [{ package: "scipy", version: "1.14.1", method: "ttest_ind", citation: "Virtanen et al., 2020", role: "core" }],
      seed: 42,
      executed_at_utc: "2026-11-20T00:00:00Z",
      verified_by_library: true,
      warnings: []
    }
  }
}));
`,
      { mode: 0o755 }
    );

    const prevGemini = process.env.GEMINI_API_KEY;
    const prevAudit = process.env.AUDIT_HMAC_SECRET;
    process.env.GEMINI_API_KEY = "super-secret-test-key";
    process.env.AUDIT_HMAC_SECRET = "super-secret-audit-hmac-32-chars-min";
    try {
      const variables: Variable[] = [
        { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B"] },
        { name: "pas", label: "PAS", type: "numeric", levels: [] },
        { name: "notas_libres", label: "Notas", type: "text", levels: [] },
      ];
      const rows: Record<string, Cell>[] = [
        { grupo: "A", pas: 140, notas_libres: "Texto libre no referenciado" },
        { grupo: "B", pas: 120, notas_libres: "Otro texto libre" },
      ];

      const env = await executeStatisticalAnalysis({
        test: "ttest",
        rows,
        variables,
        params: { outcome: "pas", group: "grupo" },
        pythonBin: mockPy,
        requireVerifiedEngine: true,
      });

      assert.equal(env.result.provenance?.engine, "python-scientific");
      assert.equal(env.result.provenance?.verified_by_library, true);
      assert.equal(env.result.provenance?.libraries[0]?.package, "scipy");

      const captured = JSON.parse(fs.readFileSync(envCaptureFile, "utf8")) as {
        hasGeminiKey: boolean;
        hasAuditSecret: boolean;
        hasVaultSecret: boolean;
        rowKeys: string[];
        varNames: string[];
      };
      assert.equal(captured.hasGeminiKey, false);
      assert.equal(captured.hasAuditSecret, false);
      assert.equal(captured.hasVaultSecret, false);
      assert.deepEqual(captured.rowKeys.sort(), ["grupo", "pas"]);
      assert.deepEqual(captured.varNames.sort(), ["grupo", "pas"]);
    } finally {
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
      if (prevAudit === undefined) delete process.env.AUDIT_HMAC_SECRET;
      else process.env.AUDIT_HMAC_SECRET = prevAudit;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("applies declarative subgroup filters & derived clinical variables safely and emits reproducible Python prep", async () => {
    resetPythonWorkerHealthCacheForTests();
    const variables: Variable[] = [
      { name: "edad", label: "Edad", type: "numeric", levels: [] },
      { name: "peso_kg", label: "Peso", type: "numeric", levels: [] },
      { name: "talla_cm", label: "Talla", type: "numeric", levels: [] },
      { name: "pas_pre", label: "PAS Basal", type: "numeric", levels: [] },
      { name: "pas_post", label: "PAS 12s", type: "numeric", levels: [] },
      { name: "grupo", label: "Grupo", type: "categorical", levels: ["A", "B"] },
    ];
    const rows: Record<string, Cell>[] = [
      { edad: 35, peso_kg: 65, talla_cm: 170, pas_pre: 130, pas_post: 125, grupo: "A" },
      { edad: 52, peso_kg: 70, talla_cm: 170, pas_pre: 140, pas_post: 128, grupo: "A" },
      { edad: 58, peso_kg: 82, talla_cm: 175, pas_pre: 145, pas_post: 130, grupo: "A" },
      { edad: 66, peso_kg: 76, talla_cm: 168, pas_pre: 150, pas_post: 132, grupo: "A" },
      { edad: 72, peso_kg: 85, talla_cm: 172, pas_pre: 155, pas_post: 148, grupo: "B" },
      { edad: 68, peso_kg: 92, talla_cm: 178, pas_pre: 160, pas_post: 156, grupo: "B" },
      { edad: 61, peso_kg: 88, talla_cm: 174, pas_pre: 152, pas_post: 147, grupo: "B" },
      { edad: 75, peso_kg: 90, talla_cm: 170, pas_pre: 162, pas_post: 155, grupo: "B" },
    ];

    const prepSpec = {
      derived: [
        { kind: "bmi" as const, name: "imc_calc", weightVar: "peso_kg", heightVar: "talla_cm", heightUnit: "auto" as const },
        { kind: "arithmetic" as const, name: "delta_pas", leftVar: "pas_post", op: "-" as const, rightType: "var" as const, rightVar: "pas_pre" },
        { kind: "cut_threshold" as const, name: "mayor_65", sourceVar: "edad", op: ">=" as const, threshold: 65, trueLabel: "Sí", falseLabel: "No" },
        { kind: "log1p" as const, name: "log_peso", sourceVar: "peso_kg" },
        { kind: "quantiles" as const, name: "imc_cuartil", sourceVar: "imc_calc", bins: 4 as const },
      ],
      filters: [{ field: "edad", op: "gte" as const, value: 50 }],
    };

    const prepared = applyCohortPreparation(variables, rows, prepSpec);
    assert.equal(prepared.totalRows, 8);
    assert.equal(prepared.eligibleRows, 7);
    assert.equal(prepared.excludedRows, 1);
    assert.ok(prepared.variables.some((v) => v.name === "imc_calc" && v.type === "numeric"));
    assert.ok(prepared.variables.some((v) => v.name === "mayor_65" && v.type === "binary"));
    assert.ok(prepared.variables.some((v) => v.name === "imc_cuartil" && v.type === "ordinal"));
    // Row with edad=52 has weight=70, height=170cm -> BMI = 70 / 1.7^2 = 24.2215
    assert.ok(Math.abs(Number(prepared.rows[0].imc_calc) - 24.2215) < 0.01);
    assert.equal(prepared.rows[0].delta_pas, -12);
    assert.equal(prepared.rows[0].mayor_65, "No");
    assert.equal(prepared.rows[2].mayor_65, "Sí");

    const snippet = buildCohortPrepPythonSnippet(prepSpec);
    assert.ok(snippet.includes("h_m = h_vals / 100.0"));
    assert.ok(snippet.includes("pd.qcut"));

    // Execute statistical test directly on derived variable + filtered subgroup
    const env = await executeStatisticalAnalysis({
      test: "ttest",
      rows,
      variables,
      params: { outcome: "imc_calc", group: "grupo" },
      prep: prepSpec,
      pythonBin: "/nonexistent/python-bin",
      requireVerifiedEngine: false,
    });
    assert.equal(env.eligibleRows, 7);
    assert.equal(env.totalRows, 8);
    assert.ok(env.result.provenance?.warnings.some((w) => w.includes("Subgrupo filtrado: N=7/8")));
    assert.ok(env.result.reproducible_script?.includes("Preparación declarativa reproducible"));

    // Empty filtered subgroup throws StatsError
    await assert.rejects(
      () =>
        executeStatisticalAnalysis({
          test: "ttest",
          rows,
          variables,
          params: { outcome: "pas_pre", group: "grupo" },
          prep: { filters: [{ field: "edad", op: "gt", value: 120 }], derived: [] },
          pythonBin: "/nonexistent/python-bin",
          requireVerifiedEngine: false,
        }),
      StatsError
    );
  });

  it("verifies multi-step pipeline narratives against all executed step results", () => {
    const step1 = {
      test: "missing_analysis" as const,
      title: "Análisis de datos perdidos",
      summary: "Completitud global: 98.5% (3 celdas vacías de 200).",
      tables: [{ title: "Perdidos", columns: ["Variable", "N"], rows: [["pas", 40]], note: "" }],
      charts: [],
    };
    const step2 = {
      test: "ttest" as const,
      title: "Prueba t de Student",
      summary: "t(38) = -3.450, p = 0.001",
      tables: [{ title: "Grupos", columns: ["Grupo", "Media"], rows: [["A", 142.5], ["B", 128.0]], note: "" }],
      charts: [],
    };

    const resolved = resolveAnalysisPlaceholders(
      "Paso 1: {{pasos[0].summary}} Paso 2: {{pasos[1].summary}}",
      [step1, step2]
    );
    assert.ok(resolved.includes("98.5%"));
    assert.ok(resolved.includes("t(38) = -3.450"));

    const valid = verifyNarrativeAgainstResult(
      "La completitud fue del 98.5% (3 celdas vacías de 200) y el grupo A mostró media 142.5 vs 128.0 (p = 0.001).",
      [step1, step2]
    );
    assert.equal(valid.ok, true);

    const invalid = verifyNarrativeAgainstResult(
      "La completitud fue del 98.5%, pero inventamos una media de 999.9 y p = 0.049.",
      [step1, step2]
    );
    assert.equal(invalid.ok, false);
    assert.ok(invalid.unverifiedNumbers.includes("999.9"));
    assert.ok(invalid.unverifiedNumbers.includes("0.049"));
  });
});
