import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from engine import dispatch_test  # noqa: E402


class TestPythonStatsEngineGolden(unittest.TestCase):
    def setUp(self) -> None:
        self.variables = [
            {"name": "grupo", "label": "Grupo", "type": "categorical", "levels": ["A", "B"]},
            {"name": "valor", "label": "Valor", "type": "numeric", "levels": []},
            {"name": "x", "label": "X", "type": "numeric", "levels": []},
            {"name": "y", "label": "Y", "type": "numeric", "levels": []},
            {"name": "tiempo", "label": "Tiempo", "type": "numeric", "levels": []},
            {"name": "evento", "label": "Evento", "type": "binary", "levels": ["0", "1"]},
            {"name": "conteo", "label": "Conteo", "type": "numeric", "levels": []},
        ]
        self.rows = [
            {"grupo": "A", "valor": 10, "x": 1, "y": 4, "tiempo": 2, "evento": 0, "conteo": 1},
            {"grupo": "A", "valor": 12, "x": 2, "y": 9, "tiempo": 4, "evento": 0, "conteo": 1},
            {"grupo": "A", "valor": 14, "x": 3, "y": 10, "tiempo": 6, "evento": 0, "conteo": 1},
            {"grupo": "A", "valor": 16, "x": 4, "y": 15, "tiempo": 8, "evento": 0, "conteo": 2},
            {"grupo": "A", "valor": 18, "x": 5, "y": 16, "tiempo": 10, "evento": 0, "conteo": 2},
            {"grupo": "B", "valor": 20, "x": 6, "y": 21, "tiempo": 3, "evento": 1, "conteo": 4},
            {"grupo": "B", "valor": 22, "x": 7, "y": 23, "tiempo": 5, "evento": 1, "conteo": 5},
            {"grupo": "B", "valor": 24, "x": 8, "y": 27, "tiempo": 7, "evento": 1, "conteo": 5},
            {"grupo": "B", "valor": 26, "x": 9, "y": 28, "tiempo": 9, "evento": 1, "conteo": 6},
            {"grupo": "B", "valor": 28, "x": 10, "y": 33, "tiempo": 11, "evento": 1, "conteo": 7},
        ]

    def test_ttest_and_mannwhitney(self) -> None:
        res_t = dispatch_test(
            {"specVersion": "1.0", "test": "ttest", "params": {"outcome": "valor", "group": "grupo"}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        t_val = float(res_t["result"]["tables"][1]["rows"][0][0])
        self.assertAlmostEqual(t_val, -5.0, places=4)
        self.assertTrue(any(c["package"] == "scipy" for c in res_t["citations"]))

        res_mw = dispatch_test(
            {"specVersion": "1.0", "test": "mannwhitney", "params": {"outcome": "valor", "group": "grupo"}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        u_val = float(res_mw["result"]["tables"][0]["rows"][0][5])
        self.assertAlmostEqual(u_val, 0.0, places=4)

    def test_linreg_logreg_poisson_km_cox_roc(self) -> None:
        ols = dispatch_test(
            {"specVersion": "1.0", "test": "linreg", "params": {"outcome": "y", "predictors": ["x"]}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        self.assertGreater(float(ols["result"]["tables"][0]["rows"][0][1]), 0.96)
        self.assertTrue(any(c["package"] == "statsmodels" for c in ols["citations"]))

        pois = dispatch_test(
            {"specVersion": "1.0", "test": "poisson_reg", "params": {"outcome": "conteo", "predictors": ["x"]}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        self.assertGreater(float(pois["result"]["tables"][1]["rows"][1][5]), 1.15)

        km = dispatch_test(
            {"specVersion": "1.0", "test": "kaplan_meier", "params": {"time": "tiempo", "event": "evento"}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        self.assertEqual(int(km["result"]["tables"][0]["rows"][0][2]), 5)
        self.assertTrue(any(c["package"] == "lifelines" for c in km["citations"]))

        cox_rows = [
            {"tiempo": 2, "evento": 1, "valor": 76},
            {"tiempo": 3, "evento": 1, "valor": 72},
            {"tiempo": 4, "evento": 1, "valor": 68},
            {"tiempo": 5, "evento": 1, "valor": 64},
            {"tiempo": 6, "evento": 1, "valor": 60},
            {"tiempo": 8, "evento": 0, "valor": 50},
            {"tiempo": 9, "evento": 0, "valor": 48},
            {"tiempo": 10, "evento": 0, "valor": 45},
            {"tiempo": 11, "evento": 0, "valor": 42},
            {"tiempo": 12, "evento": 0, "valor": 38},
        ]
        cox = dispatch_test(
            {"specVersion": "1.0", "test": "cox_ph", "params": {"time": "tiempo", "event": "evento", "predictors": ["valor"]}, "options": {"seed": 42}},
            self.variables,
            cox_rows,
        )
        self.assertGreater(float(cox["result"]["tables"][0]["rows"][0][2]), 0.85)
        self.assertGreater(float(cox["result"]["tables"][1]["rows"][0][5]), 1.0)

        roc = dispatch_test(
            {"specVersion": "1.0", "test": "roc_auc", "params": {"marker": "valor", "outcome": "evento"}, "options": {"seed": 42}},
            self.variables,
            self.rows,
        )
        self.assertAlmostEqual(float(roc["result"]["tables"][0]["rows"][0][3]), 1.0, places=4)
        self.assertTrue(any(c["package"] == "scikit-learn" for c in roc["citations"]))

    def test_advanced_tests_coverage(self) -> None:
        ext_vars = self.variables + [
            {"name": "v1", "label": "V1", "type": "numeric", "levels": []},
            {"name": "v2", "label": "V2", "type": "numeric", "levels": []},
            {"name": "v3", "label": "V3", "type": "numeric", "levels": []},
        ]
        ext_rows = [
            {**r, "v1": float(r["x"]) + (50.0 if i == 9 else 0.0), "v2": float(r["x"]) * 1.1 + 1.0, "v3": float(r["x"]) * 1.3 + 2.0}
            for i, r in enumerate(self.rows)
        ]

        kendall = dispatch_test(
            {"specVersion": "1.0", "test": "correlation", "params": {"vars": ["x", "y"], "method": "kendall"}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertIn("kendall", kendall["result"]["summary"].lower())

        out = dispatch_test(
            {"specVersion": "1.0", "test": "outlier_detection", "params": {"vars": ["v1"], "z_threshold": 2.5}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertGreaterEqual(int(out["result"]["tables"][0]["rows"][0][3]), 1)

        miss = dispatch_test(
            {"specVersion": "1.0", "test": "missing_analysis", "params": {"vars": ["x", "y"]}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertEqual(len(miss["result"]["tables"][0]["rows"]), 2)

        rm = dispatch_test(
            {"specVersion": "1.0", "test": "rm_anova", "params": {"vars": ["v1", "v2", "v3"]}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertEqual(len(rm["result"]["tables"]), 3)

        icc = dispatch_test(
            {"specVersion": "1.0", "test": "icc", "params": {"vars": ["v2", "v3"], "icc_type": "agreement"}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertEqual(len(icc["result"]["tables"][0]["rows"]), 4)

        inc = dispatch_test(
            {"specVersion": "1.0", "test": "incidence_prevalence", "params": {"outcome": "evento", "group": "grupo", "time": "tiempo"}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertEqual(len(inc["result"]["tables"][0]["rows"]), 2)

        mt = dispatch_test(
            {"specVersion": "1.0", "test": "multiple_testing", "params": {"mode": "pvalues", "pvalues": [0.002, 0.03, 0.4], "labels": ["H1", "H2", "H3"], "method": "fdr_bh"}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertEqual(len(mt["result"]["tables"][0]["rows"]), 3)

        pwr = dispatch_test(
            {"specVersion": "1.0", "test": "sample_size", "params": {"calc_mode": "power", "design": "two_proportions", "n1": 80, "p1": 0.3, "p2": 0.15, "alpha": 0.05}, "options": {"seed": 42}},
            ext_vars,
            ext_rows,
        )
        self.assertIn("potencia", pwr["result"]["summary"].lower())

        ts_rows = [{"x": i + 1, "y": 20.0 + i * 1.5 + (2.0 if i % 2 == 0 else -2.0)} for i in range(16)]
        trend = dispatch_test(
            {"specVersion": "1.0", "test": "ts_trend_seasonal", "params": {"outcome": "y", "time": "x", "period": 4}, "options": {"seed": 42}},
            self.variables,
            ts_rows,
        )
        self.assertEqual(trend["result"]["charts"][0]["type"], "line")

        arima = dispatch_test(
            {"specVersion": "1.0", "test": "ts_arima", "params": {"outcome": "y", "time": "x", "p": 1, "d": 1, "q": 0, "forecast_steps": 3, "auto_order": True}, "options": {"seed": 42}},
            self.variables,
            ts_rows,
        )
        self.assertEqual(len(arima["result"]["tables"][2]["rows"]), 3)

    def test_clinical_extensions_ba_ancova_pca_ordinal_and_icc2k(self) -> None:
        ext_vars = [
            {"name": "tratamiento", "label": "Tratamiento", "type": "categorical", "levels": ["Control", "Activo", "Combinado"]},
            {"name": "pas_pre", "label": "PAS basal", "type": "numeric", "levels": []},
            {"name": "pas_post", "label": "PAS 12s", "type": "numeric", "levels": []},
            {"name": "edad", "label": "Edad", "type": "numeric", "levels": []},
            {"name": "m1", "label": "M1", "type": "numeric", "levels": []},
            {"name": "m2", "label": "M2", "type": "numeric", "levels": []},
            {"name": "v1", "label": "V1", "type": "numeric", "levels": []},
            {"name": "v2", "label": "V2", "type": "numeric", "levels": []},
            {"name": "v3", "label": "V3", "type": "numeric", "levels": []},
            {"name": "gravedad", "label": "Gravedad", "type": "ordinal", "levels": ["Leve", "Moderado", "Grave"]},
            {"name": "biomarcador", "label": "Biomarcador", "type": "numeric", "levels": []},
        ]
        ext_rows = [
            {"m1": 120, "m2": 118, "tratamiento": "Control", "pas_pre": 140, "pas_post": 138, "edad": 50, "v1": 10, "v2": 20, "v3": 5, "gravedad": "Leve", "biomarcador": 1.1},
            {"m1": 132, "m2": 129, "tratamiento": "Control", "pas_pre": 145, "pas_post": 142, "edad": 54, "v1": 12, "v2": 24, "v3": 6, "gravedad": "Leve", "biomarcador": 1.5},
            {"m1": 144, "m2": 140, "tratamiento": "Control", "pas_pre": 150, "pas_post": 147, "edad": 58, "v1": 14, "v2": 28, "v3": 7, "gravedad": "Leve", "biomarcador": 1.9},
            {"m1": 155, "m2": 152, "tratamiento": "Control", "pas_pre": 155, "pas_post": 151, "edad": 62, "v1": 16, "v2": 31, "v3": 8, "gravedad": "Moderado", "biomarcador": 2.0},
            {"m1": 162, "m2": 159, "tratamiento": "Control", "pas_pre": 160, "pas_post": 156, "edad": 65, "v1": 18, "v2": 35, "v3": 9, "gravedad": "Moderado", "biomarcador": 2.3},
            {"m1": 128, "m2": 126, "tratamiento": "Activo", "pas_pre": 142, "pas_post": 130, "edad": 51, "v1": 11, "v2": 21, "v3": 9, "gravedad": "Leve", "biomarcador": 1.6},
            {"m1": 136, "m2": 133, "tratamiento": "Activo", "pas_pre": 148, "pas_post": 134, "edad": 55, "v1": 13, "v2": 25, "v3": 10, "gravedad": "Moderado", "biomarcador": 2.4},
            {"m1": 146, "m2": 142, "tratamiento": "Activo", "pas_pre": 152, "pas_post": 137, "edad": 60, "v1": 15, "v2": 29, "v3": 12, "gravedad": "Moderado", "biomarcador": 2.8},
            {"m1": 158, "m2": 154, "tratamiento": "Activo", "pas_pre": 158, "pas_post": 141, "edad": 63, "v1": 17, "v2": 33, "v3": 13, "gravedad": "Moderado", "biomarcador": 3.1},
            {"m1": 168, "m2": 165, "tratamiento": "Activo", "pas_pre": 164, "pas_post": 145, "edad": 67, "v1": 19, "v2": 37, "v3": 14, "gravedad": "Grave", "biomarcador": 3.5},
            {"m1": 118, "m2": 116, "tratamiento": "Combinado", "pas_pre": 144, "pas_post": 122, "edad": 49, "v1": 9, "v2": 18, "v3": 15, "gravedad": "Leve", "biomarcador": 1.8},
            {"m1": 130, "m2": 127, "tratamiento": "Combinado", "pas_pre": 149, "pas_post": 126, "edad": 53, "v1": 11, "v2": 22, "v3": 16, "gravedad": "Moderado", "biomarcador": 2.9},
            {"m1": 141, "m2": 138, "tratamiento": "Combinado", "pas_pre": 154, "pas_post": 129, "edad": 57, "v1": 13, "v2": 26, "v3": 18, "gravedad": "Grave", "biomarcador": 3.7},
            {"m1": 150, "m2": 147, "tratamiento": "Combinado", "pas_pre": 159, "pas_post": 133, "edad": 61, "v1": 15, "v2": 30, "v3": 20, "gravedad": "Grave", "biomarcador": 4.1},
            {"m1": 160, "m2": 157, "tratamiento": "Combinado", "pas_pre": 165, "pas_post": 137, "edad": 66, "v1": 17, "v2": 34, "v3": 21, "gravedad": "Grave", "biomarcador": 4.6},
            {"m1": 125, "m2": 123, "tratamiento": "Control", "pas_pre": 138, "pas_post": 136, "edad": 48, "v1": 10, "v2": 19, "v3": 4, "gravedad": "Leve", "biomarcador": 1.2},
            {"m1": 138, "m2": 135, "tratamiento": "Activo", "pas_pre": 150, "pas_post": 136, "edad": 59, "v1": 14, "v2": 27, "v3": 11, "gravedad": "Moderado", "biomarcador": 2.6},
            {"m1": 148, "m2": 145, "tratamiento": "Combinado", "pas_pre": 156, "pas_post": 131, "edad": 60, "v1": 16, "v2": 32, "v3": 19, "gravedad": "Grave", "biomarcador": 4.2},
        ]

        icc2k = dispatch_test({"specVersion": "1.0", "test": "icc", "params": {"vars": ["m1", "m2"], "icc_type": "ICC2_k"}, "options": {"seed": 42}}, ext_vars, ext_rows)
        self.assertIn("ICC(2,k)", icc2k["result"]["summary"])

        ba = dispatch_test({"specVersion": "1.0", "test": "bland_altman", "params": {"var1": "m1", "var2": "m2"}, "options": {"seed": 42}}, ext_vars, ext_rows)
        self.assertGreater(float(ba["result"]["tables"][0]["rows"][1][1]), 2.0)

        anc = dispatch_test({"specVersion": "1.0", "test": "ancova", "params": {"outcome": "pas_post", "group": "tratamiento", "covariates": ["pas_pre", "edad"]}, "options": {"seed": 42}}, ext_vars, ext_rows)
        self.assertEqual(len(anc["result"]["tables"]), 3)
        self.assertGreater(float(anc["result"]["tables"][0]["rows"][0][6]), 0.85)

        pca = dispatch_test({"specVersion": "1.0", "test": "pca", "params": {"vars": ["v1", "v2", "v3"], "scale": True, "group": "tratamiento"}, "options": {"seed": 42}}, ext_vars, ext_rows)
        self.assertAlmostEqual(sum(float(r[1]) for r in pca["result"]["tables"][1]["rows"]), 3.0, places=1)

        ord_lr = dispatch_test({"specVersion": "1.0", "test": "ordinal_logreg", "params": {"outcome": "gravedad", "predictors": ["biomarcador", "edad"]}, "options": {"seed": 42}}, ext_vars, ext_rows)
        self.assertGreater(float(ord_lr["result"]["tables"][0]["rows"][0][3]), 0.3)
        self.assertGreater(float(ord_lr["result"]["tables"][1]["rows"][0][5]), 1.0)


if __name__ == "__main__":
    unittest.main()
