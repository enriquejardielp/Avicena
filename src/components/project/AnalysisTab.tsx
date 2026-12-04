import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Calculator,
  CheckCircle2,
  ClipboardList,
  Clock,
  Compass,
  Filter,
  GitCompare,
  Info,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  applyCohortPreparation,
  describeDerivedVar,
  describeFilterRule,
  type CohortFilterRule,
  type CohortPreparationSpec,
  type DerivedVariableSpec,
  type FilterOperator,
} from "../../../shared/cohortPrep.ts";
import { apiPost, errMsg } from "../../lib/api.ts";
import { useAuth } from "../../lib/AuthContext.tsx";
import {
  getDatasetWithRows,
  saveAnalysisToProject,
  updateSavedAnalysisMeta,
} from "../../lib/firestoreDb.ts";
import { assessTestAssumptions } from "../../lib/statAssumptions.ts";
import type { AnalysisResult, Cell, Dataset, SavedAnalysis, TestName } from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";
import { ResultView } from "../analysis/ResultView.tsx";

type CategoryId =
  | "descriptiva"
  | "calidad"
  | "grupos"
  | "tablas_riesgo"
  | "diagnostico"
  | "modelos"
  | "supervivencia"
  | "avanzado";

interface CategoryMeta {
  id: CategoryId;
  label: string;
  shortLabel: string;
  icon: typeof ClipboardList;
}

interface TestMeta {
  id: TestName;
  label: string;
  category: CategoryId;
  desc: string;
  whenToUse: string;
  keywords: string;
}

const CATEGORIES: CategoryMeta[] = [
  { id: "descriptiva", label: "1. Descriptiva y Tabla 1", shortLabel: "Descriptiva", icon: ClipboardList },
  { id: "calidad", label: "2. Calidad y Datos Perdidos", shortLabel: "Calidad / NA", icon: ShieldAlert },
  { id: "grupos", label: "3. Comparación de grupos", shortLabel: "Grupos", icon: GitCompare },
  { id: "tablas_riesgo", label: "4. Riesgo, Incidencia y Acuerdo", shortLabel: "Riesgo / ICC", icon: Activity },
  { id: "diagnostico", label: "5. Diagnóstico y Curvas ROC", shortLabel: "Diagnóstico", icon: Stethoscope },
  { id: "modelos", label: "6. Correlación, Modelos y PCA", shortLabel: "Modelos / PCA", icon: TrendingUp },
  { id: "supervivencia", label: "7. Supervivencia y Cox", shortLabel: "Supervivencia", icon: Clock },
  { id: "avanzado", label: "8. Muestreo, Multiplicidad y Series", shortLabel: "Muestreo / TS", icon: Calculator },
];

const TESTS: TestMeta[] = [
  // 1. Descriptiva y Tabla 1
  {
    id: "table1",
    label: "Tabla 1 clínica",
    category: "descriptiva",
    desc: "Características basales estratificadas con valores p",
    whenToUse: "Primera tabla de artículos biomédicos (cohorte o ensayo clínico).",
    keywords: "tabla 1 basal publicacion estratificada cohorte",
  },
  {
    id: "descriptives",
    label: "Estadísticos descriptivos",
    category: "descriptiva",
    desc: "Media, DE, mediana, RIC y normalidad Shapiro-Wilk",
    whenToUse: "Resumir variables continuas/ordinales y verificar normalidad.",
    keywords: "media mediana desviacion normalidad shapiro wilk histograma",
  },
  {
    id: "frequencies",
    label: "Frecuencias y proporciones",
    category: "descriptiva",
    desc: "Conteos, porcentajes válidos y gráfico circular / barras",
    whenToUse: "Describir variables cualitativas, diagnósticos o categorías clínicas.",
    keywords: "porcentaje conteo categorica moda barras circular",
  },

  // 2. Calidad y datos perdidos
  {
    id: "outlier_detection",
    label: "Detección de valores atípicos",
    category: "calidad",
    desc: "Criterios IQR (1.5×RIC / Tukey) y |z| modificado (MAD)",
    whenToUse: "Auditar valores extremos y errores de captura antes de modelar.",
    keywords: "outliers atipicos extremos mad zscore iqr tukey limpieza",
  },
  {
    id: "missing_analysis",
    label: "Análisis de datos perdidos (NA)",
    category: "calidad",
    desc: "Porcentaje faltante por variable, completitud y patrones de ausencia",
    whenToUse: "Evaluar riesgo de sesgo por datos faltantes antes de imputar o analizar.",
    keywords: "perdidos missing na valores faltantes completitud patrones",
  },

  // 3. Comparación de grupos
  {
    id: "ttest",
    label: "t de Student / Welch",
    category: "grupos",
    desc: "2 grupos independientes, Levene y d de Cohen",
    whenToUse: "Comparar una variable continua normal entre 2 grupos independientes.",
    keywords: "t student welch levene cohen 2 grupos medias",
  },
  {
    id: "mannwhitney",
    label: "U de Mann-Whitney",
    category: "grupos",
    desc: "Contraste no paramétrico de 2 grupos (rango medio y r)",
    whenToUse: "Comparar variables ordinales o no normales entre 2 grupos.",
    keywords: "mann whitney wilcoxon no parametrica mediana 2 grupos ordinal",
  },
  {
    id: "paired_ttest",
    label: "t pareada / Wilcoxon",
    category: "grupos",
    desc: "Medidas repetidas antes/después en los mismos pacientes",
    whenToUse: "Comparar basal vs seguimiento (2 momentos) en el mismo individuo.",
    keywords: "pareada wilcoxon antes despues basal seguimiento repetidas",
  },
  {
    id: "anova",
    label: "ANOVA / Kruskal-Wallis",
    category: "grupos",
    desc: "≥2 grupos con Tukey HSD, η²/ω² y post-hoc Holm no paramétrico",
    whenToUse: "Comparar una variable numérica u ordinal entre 3 o más grupos clínicos.",
    keywords: "anova kruskal wallis tukey holm eta omega posthoc multiples grupos",
  },
  {
    id: "rm_anova",
    label: "ANOVA de medidas repetidas",
    category: "grupos",
    desc: "Intra-sujeto (≥3 tiempos), Greenhouse-Geisser y post-hoc Holm",
    whenToUse: "Evaluar evolución longitudinal paramétrica en ≥3 visitas por paciente.",
    keywords: "anova medidas repetidas greenhouse geisser esfericidad longitudinal",
  },
  {
    id: "friedman",
    label: "ANOVA de Friedman",
    category: "grupos",
    desc: "≥3 medidas repetidas no paramétricas, W de Kendall y Wilcoxon-Holm",
    whenToUse: "Alternativa no paramétrica/ordinal para ≥3 momentos longitudinales.",
    keywords: "friedman kendall medidas repetidas longitudinal 3 momentos ordinal",
  },
  {
    id: "ancova",
    label: "ANCOVA (ajuste por covariables)",
    category: "grupos",
    desc: "Comparación entre grupos ajustada por confusores, medias marginales y η² parcial",
    whenToUse: "Comparar una variable continua entre grupos controlando valores basales o edad.",
    keywords: "ancova covarianza ajuste confusores medias marginales emmeans pendientes",
  },

  // 4. Tablas, Riesgo, Incidencia y Acuerdo
  {
    id: "chi2",
    label: "χ² de Pearson / Fisher",
    category: "tablas_riesgo",
    desc: "Tablas cruzadas, Cramér's V y exacto de Fisher 2×2",
    whenToUse: "Evaluar independencia entre dos variables categóricas.",
    keywords: "chi cuadrado fisher cramer contingencia categoricas",
  },
  {
    id: "epidemiology_2x2",
    label: "Riesgo epidemiológico 2×2",
    category: "tablas_riesgo",
    desc: "RR, OR, RAR, RRR, NNT/NNH y fracción etiológica",
    whenToUse: "Cuantificar impacto clínico de una exposición o tratamiento binario.",
    keywords: "riesgo relativo rr odds ratio or nnt nnh rar rrr epidemiologia 2x2",
  },
  {
    id: "incidence_prevalence",
    label: "Incidencia y prevalencia",
    category: "tablas_riesgo",
    desc: "Proporción acumulada (IC 95% Wilson) y tasa por persona-tiempo",
    whenToUse: "Estimar prevalencia/incidencia global o estratificada y tasas por persona-año.",
    keywords: "incidencia prevalencia persona tiempo tasa wilson ic95 cohorte",
  },
  {
    id: "mcnemar",
    label: "Prueba de McNemar",
    category: "tablas_riesgo",
    desc: "Cambio pareado en variable binaria (antes vs después)",
    whenToUse: "Comparar proporciones dicotómicas emparejadas en los mismos sujetos.",
    keywords: "mcnemar binaria pareada concordancia cambio antes despues",
  },
  {
    id: "kappa_agreement",
    label: "Concordancia (κ de Cohen)",
    category: "tablas_riesgo",
    desc: "Acuerdo categórico interobservador (Landis & Koch)",
    whenToUse: "Medir reproducibilidad diagnóstica categórica entre 2 evaluadores.",
    keywords: "kappa cohen concordancia interobservador landis koch acuerdo",
  },
  {
    id: "icc",
    label: "Correlación Intraclase (ICC)",
    category: "tablas_riesgo",
    desc: "Fiabilidad cuantitativa ICC(2,1), ICC(3,1) o ICC(2,k) entre ≥2 mediciones",
    whenToUse: "Evaluar acuerdo continuo entre evaluadores o instrumentos repetidos.",
    keywords: "icc intraclase fiabilidad reproducibilidad acuerdo continuo evaluadores",
  },
  {
    id: "bland_altman",
    label: "Acuerdo de Bland-Altman",
    category: "tablas_riesgo",
    desc: "Sesgo sistemático, límites de acuerdo ±1.96 DE (IC 95%) y sesgo proporcional",
    whenToUse: "Validar concordancia clínica entre dos dispositivos o métodos continuos de medida.",
    keywords: "bland altman acuerdo sesgo limites loa concordancia metodos medicion",
  },

  // 5. Diagnóstico y Curvas ROC
  {
    id: "diagnostic_test",
    label: "Prueba diagnóstica 2×2",
    category: "diagnostico",
    desc: "Sensibilidad, Especificidad, VPP, VPN, LR+/LR− (IC 95%) y DOR",
    whenToUse: "Validar un test binario frente al estándar de oro (gold standard).",
    keywords: "sensibilidad especificidad vpp vpn lr dor youden gold standard diagnostico",
  },
  {
    id: "roc_auc",
    label: "Curva ROC y AUC",
    category: "diagnostico",
    desc: "Área bajo la curva (Hanley-McNeil) y punto de corte óptimo",
    whenToUse: "Evaluar discriminación de un biomarcador y hallar corte óptimo.",
    keywords: "roc auc curva biomarcador punto corte youden discriminacion",
  },

  // 6. Correlación y Regresiones
  {
    id: "correlation",
    label: "Correlación (r / ρ / τ-b)",
    category: "modelos",
    desc: "Matriz de Pearson, Spearman o τ-b de Kendall con mapa de calor",
    whenToUse: "Medir asociación bivariada entre variables numéricas u ordinales.",
    keywords: "correlacion pearson spearman kendall tau dispersion matriz heatmap",
  },
  {
    id: "linreg",
    label: "Regresión lineal múltiple",
    category: "modelos",
    desc: "OLS con R², FIV, Breusch-Pagan, Durbin-Watson y CV 5-fold",
    whenToUse: "Predecir un desenlace numérico y validar supuestos de residuos.",
    keywords: "regresion lineal ols multivariable vif fiv residuos breusch pagan cv",
  },
  {
    id: "logreg",
    label: "Regresión logística",
    category: "modelos",
    desc: "OR ajustados, Nagelkerke, Brier, Hosmer-Lemeshow y calibración",
    whenToUse: "Modelar un evento binario (0/1) con discriminación y calibración interna.",
    keywords: "regresion logistica odds ratio ajustado calibracion brier hosmer lemeshow auc",
  },
  {
    id: "poisson_reg",
    label: "Regresión de Poisson (IRR)",
    category: "modelos",
    desc: "Razones de Tasas de Incidencia (IRR) + chequeo de sobredispersión",
    whenToUse: "Modelar número de ingresos, eventos o días cuando varianza ≈ media.",
    keywords: "poisson irr tasa incidencia conteo sobredispersión",
  },
  {
    id: "negbin_reg",
    label: "Binomial Negativa (IRR)",
    category: "modelos",
    desc: "Modelado de conteos con sobredispersión (parámetro θ e IRR ajustados)",
    whenToUse: "Cuando la varianza del conteo supera claramente a la media (φ > 1.5).",
    keywords: "binomial negativa negbin sobredispersión conteo irr theta",
  },
  {
    id: "ordinal_logreg",
    label: "Regresión logística ordinal",
    category: "modelos",
    desc: "Odds Ratios proporcionales acumulados para escalas clínicas ordenadas (≥3 niveles)",
    whenToUse: "Predecir desenlaces ordinales (ej. leve/moderado/grave, mRS, estadio) con covariables.",
    keywords: "regresion ordinal logistica proporcional odds escala mrs estadio severidad",
  },
  {
    id: "pca",
    label: "Componentes Principales (PCA)",
    category: "modelos",
    desc: "KMO, Bartlett, autovalores, gráfico Scree, cargas y proyección CP1–CP2",
    whenToUse: "Reducir dimensionalidad de múltiples variables cuantitativas correlacionadas.",
    keywords: "pca componentes principales dimensionalidad kmo bartlett scree cargas",
  },

  // 7. Supervivencia
  {
    id: "kaplan_meier",
    label: "Kaplan-Meier y Log-Rank",
    category: "supervivencia",
    desc: "Curvas escalonadas S(t), IC 95% Greenwood log-log y χ² Log-Rank",
    whenToUse: "Analizar tiempo hasta el evento comparando brazos con censura.",
    keywords: "kaplan meier log rank supervivencia censura tiempo evento greenwood",
  },
  {
    id: "cox_ph",
    label: "Regresión de Cox (HR)",
    category: "supervivencia",
    desc: "Hazard Ratios ajustados (IC 95%), C-index y test PH de Schoenfeld",
    whenToUse: "Modelar tiempo hasta evento multivariable y verificar riesgos proporcionales.",
    keywords: "cox hazard ratio hr riesgos proporcionales schoenfeld c-index",
  },

  // 8. Planificación, Multiplicidad y Series Temporales
  {
    id: "sample_size",
    label: "Tamaño muestral y potencia",
    category: "avanzado",
    desc: "Calcula N requerido o potencia alcanzada (proporciones, medias, r, cohorte RR)",
    whenToUse: "Planificar protocolo clínico o evaluar potencia estadística a posteriori.",
    keywords: "tamano muestral potencia n protocolo ensayo clinico alfa beta cohorte rr",
  },
  {
    id: "multiple_testing",
    label: "Corrección por multiplicidad (FDR)",
    category: "avanzado",
    desc: "Ajuste Benjamini-Hochberg (FDR), Holm y Bonferroni (cribado o p-valores)",
    whenToUse: "Controlar falsos positivos al contrastar múltiples variables o hipótesis.",
    keywords: "multiplicidad fdr benjamini hochberg holm bonferroni cribado p valores",
  },
  {
    id: "ts_trend_seasonal",
    label: "Tendencia y estacionalidad",
    category: "avanzado",
    desc: "Mann-Kendall, pendiente de Sen y descomposición estacional",
    whenToUse: "Detectar tendencias monótonas y ciclos periódicos en registros longitudinales.",
    keywords: "serie temporal tendencia mann kendall sen estacionalidad ciclo",
  },
  {
    id: "ts_arima",
    label: "Autocorrelación y ARIMA",
    category: "avanzado",
    desc: "ACF, Ljung-Box, prueba ADF, ARIMA(p,d,q) y pronóstico con IC 95%",
    whenToUse: "Evaluar estacionariedad, autocorrelación y proyectar valores futuros.",
    keywords: "arima autocorrelacion acf ljung box adf estacionariedad pronostico",
  },
];

interface AnalysisTabProps {
  projectId: string;
  datasets: Dataset[];
  activeDatasetId: string;
  onSelectDataset: (id: string) => void;
  onAskCopilot: (prompt: string) => void;
  onAnalysisSaved?: (saved: SavedAnalysis) => void;
  onAnalysisUpdated?: (updated: SavedAnalysis) => void;
  reloadedAnalysis?: SavedAnalysis | null;
  onConsumeReloadedAnalysis?: () => void;
}

type WizardGoal =
  | "compare_2"
  | "compare_3"
  | "repeated"
  | "association"
  | "diagnostic"
  | "regression"
  | "survival"
  | "quality";

interface WizardOption {
  id: string;
  label: string;
  hint: string;
  testId: TestName;
  rationale: string;
}

const WIZARD_OPTIONS: Record<WizardGoal, { label: string; options: WizardOption[] }> = {
  compare_2: {
    label: "Comparar 2 grupos independientes",
    options: [
      {
        id: "c2_norm",
        label: "Variable numérica normal",
        hint: "Compara medias entre dos brazos (ej. tratamiento vs control).",
        testId: "ttest",
        rationale: "La prueba t de Student / Welch estima diferencia de medias, IC 95% y d de Cohen con contraste de Levene.",
      },
      {
        id: "c2_nonnorm",
        label: "Variable ordinal o asimétrica (no normal)",
        hint: "Escalas clínicas, estancias hospitalarias o datos muy sesgados.",
        testId: "mannwhitney",
        rationale: "La U de Mann-Whitney compara rangos y medianas sin requerir distribución normal.",
      },
      {
        id: "c2_cat",
        label: "Proporciones o desenlace binario (2×2)",
        hint: "Eventos clínicos, curación o complicaciones entre expuestos y no expuestos.",
        testId: "epidemiology_2x2",
        rationale: "Calcula RR, OR, RAR, NNT/NNH e intervalos de confianza en tablas 2×2 clínicas.",
      },
      {
        id: "c2_table1",
        label: "Múltiples variables basales a la vez (Tabla 1)",
        hint: "Describir toda la cohorte basal estratificada por grupo.",
        testId: "table1",
        rationale: "Genera automáticamente la Tabla 1 biomédica seleccionando pruebas paramétricas/no paramétricas por fila.",
      },
    ],
  },
  compare_3: {
    label: "Comparar 3 o más grupos",
    options: [
      {
        id: "c3_unadj",
        label: "Comparación directa entre ≥3 grupos",
        hint: "Incluye comparaciones múltiples post-hoc (Tukey / Holm).",
        testId: "anova",
        rationale: "ANOVA de 1 vía (con Tukey HSD) o Kruskal-Wallis con post-hoc de Holm si no se cumple normalidad.",
      },
      {
        id: "c3_ancova",
        label: "Comparación ajustada por covariables (confusores)",
        hint: "Controla edad, valor basal u otras covariables continuas.",
        testId: "ancova",
        rationale: "ANCOVA calcula medias marginales ajustadas por confusores y tamaño del efecto η² parcial.",
      },
      {
        id: "c3_cat",
        label: "Tabla cruzada entre variables categóricas",
        hint: "Tablas R×C con estadístico χ² de Pearson y V de Cramér.",
        testId: "chi2",
        rationale: "Evalúa asociación e independencia en tablas de contingencia de cualquier dimensión.",
      },
    ],
  },
  repeated: {
    label: "Medidas repetidas / mismo paciente",
    options: [
      {
        id: "rep_2_num",
        label: "2 tiempos (antes vs después) · numérica",
        hint: "Valoración basal frente a seguimiento en los mismos sujetos.",
        testId: "paired_ttest",
        rationale: "Ejecuta t pareada y test de rangos con signo de Wilcoxon según normalidad de las diferencias.",
      },
      {
        id: "rep_2_bin",
        label: "2 tiempos (antes vs después) · binaria",
        hint: "Cambio dicotómico emparejado (ej. positivo/negativo).",
        testId: "mcnemar",
        rationale: "La prueba de McNemar contrasta la simetría de discordancias en pares binarios.",
      },
      {
        id: "rep_3_param",
        label: "≥3 tiempos · continua paramétrica",
        hint: "Evolución longitudinal con corrección de esfericidad.",
        testId: "rm_anova",
        rationale: "ANOVA de medidas repetidas con corrección de Greenhouse-Geisser y comparaciones post-hoc de Holm.",
      },
      {
        id: "rep_3_np",
        label: "≥3 tiempos · ordinal o no paramétrica",
        hint: "Puntuaciones seriadas o escalas sin normalidad.",
        testId: "friedman",
        rationale: "ANOVA de Friedman con W de Kendall y pares de Wilcoxon-Holm.",
      },
    ],
  },
  association: {
    label: "Correlación y acuerdo entre métodos",
    options: [
      {
        id: "assoc_corr",
        label: "Correlación bivariada o matriz",
        hint: "Pearson (r), Spearman (ρ) o Kendall (τ-b).",
        testId: "correlation",
        rationale: "Genera matriz de coeficientes, significación bilateral y mapa de calor clínico.",
      },
      {
        id: "assoc_ba",
        label: "Acuerdo entre 2 métodos numéricos (sesgo)",
        hint: "Comparar nuevo dispositivo frente al método estándar.",
        testId: "bland_altman",
        rationale: "Análisis de Bland-Altman con sesgo medio, límites de acuerdo ±1.96 DE e IC 95%.",
      },
      {
        id: "assoc_icc",
        label: "Fiabilidad cuantitativa (ICC)",
        hint: "Reproducibilidad intra o interobservador en mediciones continuas.",
        testId: "icc",
        rationale: "Coeficiente de Correlación Intraclase ICC(2,1), ICC(3,1) o ICC(2,k) con IC 95%.",
      },
      {
        id: "assoc_kappa",
        label: "Concordancia diagnóstica categórica",
        hint: "Acuerdo más allá del azar entre dos evaluadores.",
        testId: "kappa_agreement",
        rationale: "Calcula κ de Cohen con interpretación estándar de Landis & Koch.",
      },
    ],
  },
  diagnostic: {
    label: "Pruebas diagnósticas y biomarcadores",
    options: [
      {
        id: "diag_2x2",
        label: "Test binario vs estándar de oro",
        hint: "Sensibilidad, especificidad, valores predictivos y razones de verosimilitud.",
        testId: "diagnostic_test",
        rationale: "Estima rendimiento diagnóstico completo con IC 95% exactos y Diagnostic Odds Ratio.",
      },
      {
        id: "diag_roc",
        label: "Marcador continuo vs evento (Curva ROC)",
        hint: "Capacidad discriminativa (AUC) y punto de corte óptimo.",
        testId: "roc_auc",
        rationale: "Traza la curva ROC, calcula AUC (Hanley-McNeil) y punto de corte óptimo por índice de Youden.",
      },
    ],
  },
  regression: {
    label: "Modelos multivariables y predicción",
    options: [
      {
        id: "reg_lin",
        label: "Desenlace numérico continuo",
        hint: "Regresión lineal múltiple con diagnóstico de colinealidad y residuos.",
        testId: "linreg",
        rationale: "OLS multivariable con coeficientes β, FIV, Breusch-Pagan, Durbin-Watson y validación cruzada.",
      },
      {
        id: "reg_log",
        label: "Desenlace binario (0/1)",
        hint: "Estimar Odds Ratios ajustados por múltiples covariables.",
        testId: "logreg",
        rationale: "Regresión logística binaria con OR ajustados, pseudo-R² Nagelkerke, Brier y Hosmer-Lemeshow.",
      },
      {
        id: "reg_ord",
        label: "Desenlace ordinal (≥3 niveles ordenados)",
        hint: "Severidad clínica, estadios o escalas funcionales.",
        testId: "ordinal_logreg",
        rationale: "Regresión logística ordinal de Odds Proporcionales acumulados.",
      },
      {
        id: "reg_count",
        label: "Conteo de eventos / ingresos",
        hint: "Tasas de incidencia ajustadas (Poisson o Binomial Negativa).",
        testId: "poisson_reg",
        rationale: "Modela tasas de incidencia (IRR) comprobando automáticamente sobredispersión.",
      },
    ],
  },
  survival: {
    label: "Análisis de supervivencia",
    options: [
      {
        id: "surv_km",
        label: "Curvas de supervivencia entre grupos",
        hint: "Tiempo hasta evento con datos censurados.",
        testId: "kaplan_meier",
        rationale: "Estimador Kaplan-Meier con intervalos Greenwood y test de Log-Rank.",
      },
      {
        id: "surv_cox",
        label: "Modelo multivariable de riesgos proporcionales",
        hint: "Estimar Hazard Ratios ajustados (HR) y validar Schoenfeld.",
        testId: "cox_ph",
        rationale: "Regresión de Cox con HR ajustados, C-index de Harrell y contraste de riesgos proporcionales.",
      },
    ],
  },
  quality: {
    label: "Planificación, calidad y cribado",
    options: [
      {
        id: "qual_ss",
        label: "Calcular tamaño muestral o potencia",
        hint: "Estimar N necesario para protocolo o potencia alcanzada.",
        testId: "sample_size",
        rationale: "Calculadora de tamaño muestral y potencia para proporciones, medias, cohortes (RR) y r.",
      },
      {
        id: "qual_na",
        label: "Auditar datos perdidos (NA)",
        hint: "Completitud por variable y patrones de ausencia.",
        testId: "missing_analysis",
        rationale: "Cuantifica pérdidas por columna y detecta posibles sesgos de captura.",
      },
      {
        id: "qual_out",
        label: "Detectar valores atípicos extremos",
        hint: "Criterios IQR de Tukey y |z| robusto basado en MAD.",
        testId: "outlier_detection",
        rationale: "Identifica observaciones aberrantes antes del análisis definitivo.",
      },
      {
        id: "qual_mt",
        label: "Corregir por comparaciones múltiples",
        hint: "Control de tasa de falsos descubrimientos (FDR / Holm / Bonferroni).",
        testId: "multiple_testing",
        rationale: "Ajusta p-valores cuando se contrastan múltiples hipótesis simultáneas.",
      },
    ],
  },
};

export function AnalysisTab({
  projectId,
  datasets,
  activeDatasetId,
  onSelectDataset,
  onAskCopilot,
  onAnalysisSaved,
  onAnalysisUpdated,
  reloadedAnalysis,
  onConsumeReloadedAnalysis,
}: AnalysisTabProps) {
  const { user } = useAuth();
  const ds = datasets.find((d) => d.id === activeDatasetId) ?? null;
  const skipResetRef = useRef(false);
  const skipAutoDefaultsRef = useRef(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardGoal, setWizardGoal] = useState<WizardGoal>("compare_2");
  const [wizardOptionId, setWizardOptionId] = useState<string>("c2_norm");

  const [prepOpen, setPrepOpen] = useState(false);
  const [filters, setFilters] = useState<CohortFilterRule[]>([]);
  const [derived, setDerived] = useState<DerivedVariableSpec[]>([]);

  const [newFilterField, setNewFilterField] = useState("");
  const [newFilterOp, setNewFilterOp] = useState<FilterOperator>("gte");
  const [newFilterVal, setNewFilterVal] = useState("");

  const [newDerivedKind, setNewDerivedKind] = useState<DerivedVariableSpec["kind"]>("cut_threshold");
  const [newDerivedName, setNewDerivedName] = useState("subgrupo_clinico");
  const [newDerivedVarA, setNewDerivedVarA] = useState("");
  const [newDerivedVarB, setNewDerivedVarB] = useState("");
  const [newDerivedArithOp, setNewDerivedArithOp] = useState<"+" | "-" | "*" | "/">("/");
  const [newDerivedRightType, setNewDerivedRightType] = useState<"var" | "const">("var");
  const [newDerivedRightConst, setNewDerivedRightConst] = useState(1);
  const [newDerivedCutOp, setNewDerivedCutOp] = useState<">=" | ">" | "<=" | "<" | "==">(">=");
  const [newDerivedThreshold, setNewDerivedThreshold] = useState("65");
  const [newDerivedBins, setNewDerivedBins] = useState<2 | 3 | 4>(4);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [savedRecord, setSavedRecord] = useState<SavedAnalysis | null>(null);
  const [cachedRows, setCachedRows] = useState<Record<string, Cell>[]>([]);

  const prepSpec = useMemo<CohortPreparationSpec>(() => ({ filters, derived }), [filters, derived]);
  const hasPrep = filters.length > 0 || derived.length > 0;

  const preparedCohort = useMemo(() => {
    if (!ds) return null;
    try {
      return applyCohortPreparation(ds.variables, cachedRows, hasPrep ? prepSpec : null);
    } catch {
      return applyCohortPreparation(ds.variables, cachedRows, null);
    }
  }, [ds, cachedRows, hasPrep, prepSpec]);

  const effectiveVars = useMemo(
    () => (preparedCohort ? preparedCohort.variables : ds?.variables ?? []),
    [preparedCohort, ds]
  );
  const effectiveRows = useMemo(
    () => (preparedCohort ? preparedCohort.rows : cachedRows),
    [preparedCohort, cachedRows]
  );

  const numVars = useMemo(() => effectiveVars.filter((v) => v.type === "numeric"), [effectiveVars]);
  const numOrOrdVars = useMemo(
    () => effectiveVars.filter((v) => v.type === "numeric" || v.type === "ordinal"),
    [effectiveVars]
  );
  const catVars = useMemo(
    () => effectiveVars.filter((v) => v.type === "categorical" || v.type === "binary" || v.type === "ordinal"),
    [effectiveVars]
  );
  const binVars = useMemo(() => effectiveVars.filter((v) => v.type === "binary"), [effectiveVars]);
  const twoLevelVars = useMemo(
    () =>
      effectiveVars.filter(
        (v) => (v.type === "binary" || v.type === "categorical" || v.type === "ordinal") && v.levels.length === 2
      ),
    [effectiveVars]
  );
  const ordMultiVars = useMemo(() => {
    const multi = effectiveVars.filter((v) => (v.type === "ordinal" || v.type === "categorical") && v.levels.length >= 3);
    return multi.length ? multi : catVars;
  }, [effectiveVars, catVars]);
  const allAnalysisVars = useMemo(
    () => effectiveVars.filter((v) => v.type !== "text" && v.type !== "date"),
    [effectiveVars]
  );

  const [activeCategory, setActiveCategory] = useState<CategoryId>("descriptiva");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTest, setSelectedTest] = useState<TestName>("table1");

  const [outcome, setOutcome] = useState("");
  const [groupVar, setGroupVar] = useState("");
  const [secondVar, setSecondVar] = useState("");
  const [multiVars, setMultiVars] = useState<string[]>([]);
  const [corrMethod, setCorrMethod] = useState<"pearson" | "spearman" | "kendall">("pearson");

  // Advanced test parameters
  const [zThreshold, setZThreshold] = useState(3.0);
  const [iccType, setIccType] = useState<"ICC2_1" | "ICC3_1" | "ICC2_k">("ICC2_1");
  const [pcaScale, setPcaScale] = useState(true);

  // Sample size & power calculator parameters
  const [ssCalcMode, setSsCalcMode] = useState<"sample_size" | "power">("sample_size");
  const [ssDesign, setSsDesign] = useState<"two_proportions" | "two_means" | "correlation" | "cohort_rr">("two_proportions");
  const [ssAlpha, setSsAlpha] = useState(0.05);
  const [ssPower, setSsPower] = useState(0.8);
  const [ssRatio, setSsRatio] = useState(1);
  const [ssN1, setSsN1] = useState(50);
  const [ssP1, setSsP1] = useState(0.35);
  const [ssP2, setSsP2] = useState(0.18);
  const [ssRrVal, setSsRrVal] = useState(2.0);
  const [ssDiff, setSsDiff] = useState(10);
  const [ssSd, setSsSd] = useState(15);
  const [ssR, setSsR] = useState(0.35);

  // Multiple testing parameters
  const [mtMode, setMtMode] = useState<"screen" | "pvalues">("screen");
  const [mtMethod, setMtMethod] = useState<"fdr_bh" | "holm" | "bonferroni">("fdr_bh");
  const [mtPvaluesText, setMtPvaluesText] = useState("0.002, 0.018, 0.041, 0.120, 0.350");

  // Time series parameters
  const [tsPeriod, setTsPeriod] = useState(4);
  const [tsAutoOrder, setTsAutoOrder] = useState(true);
  const [tsP, setTsP] = useState(1);
  const [tsD, setTsD] = useState(1);
  const [tsQ, setTsQ] = useState(0);
  const [tsSteps, setTsSteps] = useState(6);

  useEffect(() => {
    if (skipResetRef.current) {
      skipResetRef.current = false;
      return;
    }
    setResult(null);
    setSavedRecord(null);
    setFilters([]);
    setDerived([]);
    if (ds) {
      const firstNum = ds.variables.find((v) => v.type === "numeric")?.name || ds.variables[0]?.name || "";
      const secondNum = ds.variables.filter((v) => v.type === "numeric")[1]?.name || firstNum;
      setNewFilterField(firstNum);
      setNewDerivedVarA(firstNum);
      setNewDerivedVarB(secondNum);
    }
  }, [activeDatasetId]);

  useEffect(() => {
    let active = true;
    if (!ds) {
      setCachedRows([]);
      return;
    }
    getDatasetWithRows(projectId, ds)
      .then((res) => {
        if (active) setCachedRows(res.rows);
      })
      .catch(() => {
        if (active) setCachedRows([]);
      });
    return () => {
      active = false;
    };
  }, [projectId, activeDatasetId, ds?.n_rows]);

  // Restore saved analysis parameters when triggered from "Análisis guardados"
  useEffect(() => {
    if (!reloadedAnalysis) return;
    const meta = TESTS.find((t) => t.id === reloadedAnalysis.test);
    const wrapper = (reloadedAnalysis.params ?? {}) as Record<string, unknown>;
    const p = (
      wrapper.params && typeof wrapper.params === "object"
        ? wrapper.params
        : wrapper
    ) as Record<string, unknown>;
    const prep =
      wrapper.prep && typeof wrapper.prep === "object"
        ? (wrapper.prep as Partial<CohortPreparationSpec>)
        : null;

    if (reloadedAnalysis.dataset_id && reloadedAnalysis.dataset_id !== activeDatasetId) {
      skipResetRef.current = true;
      onSelectDataset(reloadedAnalysis.dataset_id);
    }

    if (prep) {
      const nextFilters = Array.isArray(prep.filters) ? prep.filters : [];
      const nextDerived = Array.isArray(prep.derived) ? prep.derived : [];
      setFilters(nextFilters);
      setDerived(nextDerived);
      if (nextFilters.length > 0 || nextDerived.length > 0) setPrepOpen(true);
    } else {
      setFilters([]);
      setDerived([]);
    }

    if (meta) {
      skipAutoDefaultsRef.current = true;
      setSelectedTest(meta.id);
      setActiveCategory(meta.category);
    }

    const str = (k: string) => (typeof p[k] === "string" ? String(p[k]) : "");
    const strArr = (k: string) => (Array.isArray(p[k]) ? (p[k] as unknown[]).map(String) : []);
    const t = reloadedAnalysis.test;

    if (t === "kaplan_meier" || t === "cox_ph") {
      setOutcome(str("time"));
      setSecondVar(str("event"));
      setGroupVar(str("group"));
      setMultiVars(strArr("predictors"));
    } else if (t === "incidence_prevalence") {
      setSecondVar(str("outcome"));
      setOutcome(str("time"));
      setGroupVar(str("group"));
    } else if (t === "epidemiology_2x2") {
      setGroupVar(str("exposure"));
      setOutcome(str("outcome"));
    } else if (t === "chi2") {
      setOutcome(str("row"));
      setGroupVar(str("col"));
    } else if (t === "roc_auc") {
      setOutcome(str("marker"));
      setSecondVar(str("outcome"));
    } else if (t === "diagnostic_test") {
      setOutcome(str("test_var"));
      setSecondVar(str("gold_standard"));
    } else if (t === "paired_ttest" || t === "mcnemar" || t === "kappa_agreement" || t === "bland_altman") {
      setOutcome(str("var1"));
      setSecondVar(str("var2"));
    } else if (t === "ts_trend_seasonal" || t === "ts_arima") {
      setOutcome(str("outcome"));
      setSecondVar(str("time"));
      if (typeof p.period === "number") setTsPeriod(p.period);
      if (typeof p.auto_order === "boolean") setTsAutoOrder(p.auto_order);
      if (typeof p.p === "number") setTsP(p.p);
      if (typeof p.d === "number") setTsD(p.d);
      if (typeof p.q === "number") setTsQ(p.q);
      if (typeof p.forecast_steps === "number") setTsSteps(p.forecast_steps);
    } else if (t === "linreg" || t === "logreg" || t === "ordinal_logreg" || t === "poisson_reg" || t === "negbin_reg") {
      setOutcome(str("outcome"));
      setMultiVars(strArr("predictors"));
    } else if (t === "ancova") {
      setOutcome(str("outcome"));
      setGroupVar(str("group"));
      setMultiVars(strArr("covariates"));
    } else if (t === "frequencies") {
      setOutcome(str("var"));
    } else if (t === "ttest" || t === "mannwhitney" || t === "anova") {
      setOutcome(str("outcome"));
      setGroupVar(str("group"));
    } else if (t === "multiple_testing") {
      if (p.mode === "pvalues") {
        setMtMode("pvalues");
        if (Array.isArray(p.pvalues)) setMtPvaluesText(p.pvalues.join(", "));
      } else {
        setMtMode("screen");
        setOutcome(str("outcome"));
        setMultiVars(strArr("predictors"));
      }
      if (p.method === "fdr_bh" || p.method === "holm" || p.method === "bonferroni") setMtMethod(p.method);
    } else if (t === "sample_size") {
      if (p.calc_mode === "sample_size" || p.calc_mode === "power") setSsCalcMode(p.calc_mode);
      if (p.design === "two_proportions" || p.design === "two_means" || p.design === "correlation" || p.design === "cohort_rr") {
        setSsDesign(p.design);
      }
      if (typeof p.alpha === "number") setSsAlpha(p.alpha);
      if (typeof p.power === "number") setSsPower(p.power);
      if (typeof p.ratio === "number") setSsRatio(p.ratio);
      if (typeof p.n1 === "number") setSsN1(p.n1);
      if (typeof p.p1 === "number") setSsP1(p.p1);
      if (typeof p.p2 === "number") setSsP2(p.p2);
      if (typeof p.rr_val === "number") setSsRrVal(p.rr_val);
      if (typeof p.diff === "number") setSsDiff(p.diff);
      if (typeof p.sd_val === "number") setSsSd(p.sd_val);
      if (typeof p.r_val === "number") setSsR(p.r_val);
    } else {
      if (Array.isArray(p.vars)) setMultiVars(strArr("vars"));
      if (typeof p.group === "string") setGroupVar(p.group);
      if (p.method === "pearson" || p.method === "spearman" || p.method === "kendall") setCorrMethod(p.method);
      if (typeof p.z_threshold === "number") setZThreshold(p.z_threshold);
      if (p.icc_type === "ICC2_1" || p.icc_type === "ICC3_1" || p.icc_type === "ICC2_k") setIccType(p.icc_type);
      if (typeof p.scale === "boolean") setPcaScale(p.scale);
    }

    setResult({
      test: reloadedAnalysis.test,
      title: reloadedAnalysis.title,
      summary: reloadedAnalysis.summary,
      tables: reloadedAnalysis.tables,
      charts: reloadedAnalysis.charts,
      ...(reloadedAnalysis.provenance ? { provenance: reloadedAnalysis.provenance } : {}),
      ...(reloadedAnalysis.reproducible_script ? { reproducible_script: reloadedAnalysis.reproducible_script } : {}),
    });
    setSavedRecord(reloadedAnalysis);
    onConsumeReloadedAnalysis?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadedAnalysis]);

  // Smart defaults whenever dataset or selectedTest changes
  useEffect(() => {
    if (!ds) return;
    if (skipAutoDefaultsRef.current) {
      skipAutoDefaultsRef.current = false;
      return;
    }
    if (selectedTest === "table1") {
      setGroupVar(twoLevelVars[0]?.name || catVars[0]?.name || "");
      setMultiVars(allAnalysisVars.slice(0, 6).map((v) => v.name));
    } else if (selectedTest === "descriptives" || selectedTest === "outlier_detection") {
      setMultiVars(numOrOrdVars.slice(0, 4).map((v) => v.name));
    } else if (selectedTest === "missing_analysis") {
      setMultiVars(allAnalysisVars.slice(0, 8).map((v) => v.name));
    } else if (selectedTest === "frequencies") {
      setOutcome(catVars[0]?.name || allAnalysisVars[0]?.name || "");
    } else if (selectedTest === "ttest") {
      setOutcome(numVars[0]?.name || numOrOrdVars[0]?.name || "");
      setGroupVar(twoLevelVars[0]?.name || "");
    } else if (selectedTest === "mannwhitney") {
      setOutcome(numOrOrdVars[0]?.name || "");
      setGroupVar(twoLevelVars[0]?.name || "");
    } else if (selectedTest === "paired_ttest" || selectedTest === "bland_altman") {
      setOutcome(numOrOrdVars[0]?.name || "");
      setSecondVar(numOrOrdVars[1]?.name || numOrOrdVars[0]?.name || "");
    } else if (selectedTest === "anova") {
      setOutcome(numOrOrdVars[0]?.name || "");
      setGroupVar(catVars.find((v) => v.levels.length >= 2)?.name || catVars[0]?.name || "");
    } else if (selectedTest === "ancova") {
      const y = numVars[0]?.name || numOrOrdVars[0]?.name || "";
      const g = catVars.find((v) => v.levels.length >= 2)?.name || catVars[0]?.name || "";
      setOutcome(y);
      setGroupVar(g);
      setMultiVars(allAnalysisVars.filter((v) => v.name !== y && v.name !== g).slice(0, 2).map((v) => v.name));
    } else if (selectedTest === "rm_anova" || selectedTest === "friedman" || selectedTest === "icc") {
      const pool = selectedTest === "friedman" ? numOrOrdVars : numVars;
      const fallbackPool = pool.length >= 2 ? pool : numOrOrdVars;
      setMultiVars(fallbackPool.slice(0, Math.min(4, fallbackPool.length)).map((v) => v.name));
    } else if (selectedTest === "pca") {
      const pool = numVars.length >= 2 ? numVars : numOrOrdVars;
      setMultiVars(pool.slice(0, Math.min(5, pool.length)).map((v) => v.name));
      setGroupVar("");
    } else if (selectedTest === "ordinal_logreg") {
      const y = ordMultiVars[0]?.name || "";
      setOutcome(y);
      setMultiVars(allAnalysisVars.filter((v) => v.name !== y).slice(0, 3).map((v) => v.name));
    } else if (selectedTest === "chi2") {
      setOutcome(catVars[0]?.name || "");
      setGroupVar(catVars[1]?.name || catVars[0]?.name || "");
    } else if (selectedTest === "mcnemar" || selectedTest === "diagnostic_test") {
      const a = twoLevelVars[0]?.name || "";
      const b = twoLevelVars[1]?.name || twoLevelVars[0]?.name || "";
      setOutcome(a);
      setSecondVar(b);
    } else if (selectedTest === "epidemiology_2x2") {
      const exp = twoLevelVars[0]?.name || "";
      const out = twoLevelVars[1]?.name || twoLevelVars[0]?.name || "";
      setGroupVar(exp);
      setOutcome(out);
    } else if (selectedTest === "incidence_prevalence") {
      const ev = binVars[0]?.name || twoLevelVars[0]?.name || "";
      const tVar = numVars.find((v) => v.name.includes("tiempo") || v.name.includes("dias"))?.name || "";
      setSecondVar(ev);
      setOutcome(tVar);
      setGroupVar("");
    } else if (selectedTest === "kappa_agreement") {
      setOutcome(catVars[0]?.name || "");
      setSecondVar(catVars[1]?.name || catVars[0]?.name || "");
    } else if (selectedTest === "roc_auc") {
      setOutcome(numOrOrdVars[0]?.name || "");
      setSecondVar(binVars[binVars.length - 1]?.name || twoLevelVars[0]?.name || "");
    } else if (selectedTest === "correlation") {
      setMultiVars(numOrOrdVars.slice(0, 3).map((v) => v.name));
    } else if (selectedTest === "linreg" || selectedTest === "poisson_reg" || selectedTest === "negbin_reg") {
      const y =
        selectedTest === "poisson_reg" || selectedTest === "negbin_reg"
          ? numVars.find((v) => v.name.includes("dias") || v.name.includes("evento"))?.name || numVars[0]?.name || ""
          : numVars[numVars.length - 1]?.name || numVars[0]?.name || "";
      setOutcome(y);
      setMultiVars(allAnalysisVars.filter((v) => v.name !== y).slice(0, 3).map((v) => v.name));
    } else if (selectedTest === "logreg") {
      const y = binVars[binVars.length - 1]?.name || twoLevelVars[0]?.name || "";
      setOutcome(y);
      setMultiVars(allAnalysisVars.filter((v) => v.name !== y).slice(0, 3).map((v) => v.name));
    } else if (selectedTest === "multiple_testing") {
      const y = twoLevelVars[0]?.name || numVars[0]?.name || "";
      setOutcome(y);
      setMultiVars(allAnalysisVars.filter((v) => v.name !== y).slice(0, 6).map((v) => v.name));
    } else if (selectedTest === "ts_trend_seasonal" || selectedTest === "ts_arima") {
      setOutcome(numVars[0]?.name || "");
      const dateOrOrder = ds.variables.find((v) => v.type === "date" || v.name.includes("fecha") || v.name.includes("tiempo"))?.name || "";
      setSecondVar(dateOrOrder);
    } else if (selectedTest === "kaplan_meier" || selectedTest === "cox_ph") {
      const tVar = numVars.find((v) => v.name.includes("tiempo") || v.name.includes("dias"))?.name || numVars[0]?.name || "";
      const eVar =
        binVars.find((v) => v.name.includes("muerte") || v.name.includes("evento"))?.name ||
        binVars[0]?.name ||
        twoLevelVars[0]?.name ||
        "";
      setOutcome(tVar);
      setSecondVar(eVar);
      setGroupVar(catVars.find((v) => v.name !== eVar)?.name || "");
      setMultiVars(allAnalysisVars.filter((v) => v.name !== tVar && v.name !== eVar).slice(0, 3).map((v) => v.name));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTest, activeDatasetId]);

  const toggleMultiVar = (name: string) => {
    setMultiVars((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]));
  };

  const handleSelectTest = (meta: TestMeta) => {
    setSelectedTest(meta.id);
    setActiveCategory(meta.category);
  };

  const runAnalysis = async () => {
    if (!ds) return;
    let params: Record<string, unknown> = {};
    switch (selectedTest) {
      case "descriptives":
      case "rm_anova":
      case "friedman":
        params = { vars: multiVars };
        break;
      case "outlier_detection":
        params = { vars: multiVars, z_threshold: zThreshold };
        break;
      case "missing_analysis":
        params = { vars: multiVars.length ? multiVars : undefined };
        break;
      case "icc":
        params = { vars: multiVars, icc_type: iccType };
        break;
      case "frequencies":
        params = { var: outcome };
        break;
      case "ttest":
      case "mannwhitney":
      case "anova":
        params = { outcome, group: groupVar };
        break;
      case "paired_ttest":
      case "mcnemar":
      case "kappa_agreement":
      case "bland_altman":
        params = { var1: outcome, var2: secondVar };
        break;
      case "ancova":
        params = { outcome, group: groupVar, covariates: multiVars };
        break;
      case "pca":
        params = { vars: multiVars, scale: pcaScale, group: groupVar || undefined };
        break;
      case "chi2":
        params = { row: outcome, col: groupVar };
        break;
      case "epidemiology_2x2":
        params = { exposure: groupVar, outcome };
        break;
      case "incidence_prevalence":
        params = { outcome: secondVar, time: outcome || undefined, group: groupVar || undefined };
        break;
      case "diagnostic_test":
        params = { test_var: outcome, gold_standard: secondVar };
        break;
      case "roc_auc":
        params = { marker: outcome, outcome: secondVar };
        break;
      case "correlation":
        params = { vars: multiVars, method: corrMethod };
        break;
      case "linreg":
      case "logreg":
      case "ordinal_logreg":
      case "poisson_reg":
      case "negbin_reg":
        params = { outcome, predictors: multiVars };
        break;
      case "kaplan_meier":
        params = { time: outcome, event: secondVar, group: groupVar || undefined };
        break;
      case "cox_ph":
        params = { time: outcome, event: secondVar, predictors: multiVars };
        break;
      case "table1":
        params = { group: groupVar || undefined, vars: multiVars };
        break;
      case "multiple_testing":
        if (mtMode === "pvalues") {
          const parsedP = mtPvaluesText
            .split(/[,;\s]+/)
            .map((s) => Number(s.trim().replace(",", ".")))
            .filter((n) => Number.isFinite(n) && n >= 0 && n <= 1);
          params = { mode: "pvalues", pvalues: parsedP, method: mtMethod };
        } else {
          params = { mode: "screen", outcome, predictors: multiVars, method: mtMethod };
        }
        break;
      case "ts_trend_seasonal":
        params = { outcome, time: secondVar || undefined, period: tsPeriod };
        break;
      case "ts_arima":
        params = {
          outcome,
          time: secondVar || undefined,
          auto_order: tsAutoOrder,
          p: tsP,
          d: tsD,
          q: tsQ,
          forecast_steps: tsSteps,
        };
        break;
      case "sample_size":
        params = {
          calc_mode: ssCalcMode,
          design: ssDesign,
          alpha: ssAlpha,
          power: ssPower,
          ratio: ssRatio,
          n1: ssN1,
          p1: ssP1,
          p2: ssP2,
          rr_val: ssRrVal,
          diff: ssDiff,
          sd_val: ssSd,
          r_val: ssR,
        };
        break;
    }

    if (hasPrep && preparedCohort && cachedRows.length > 0 && preparedCohort.eligibleRows === 0) {
      toast.error("Los filtros de subgrupo excluyen el 100% de las filas (N elegible = 0).");
      return;
    }

    setRunning(true);
    try {
      const { dataset: freshDs, rows } = await getDatasetWithRows(projectId, ds);
      const res = await apiPost<AnalysisResult>("/analyze", {
        projectId,
        dataset: freshDs,
        rows,
        test: selectedTest,
        params,
        ...(hasPrep ? { prep: prepSpec } : {}),
      });
      setResult(res);
      setSavedRecord(null);

      if (user && user.emailVerified) {
        try {
          const saved = await saveAnalysisToProject(
            projectId,
            freshDs,
            res,
            { params, ...(hasPrep ? { prep: prepSpec } : {}), source: "manual" },
            user
          );
          setSavedRecord(saved);
          onAnalysisSaved?.(saved);
          toast.success("Análisis guardado automáticamente en «Análisis guardados».");
        } catch {
          // Non-fatal: still display result
        }
      }
    } catch (err) {
      toast.error(errMsg(err, "No se pudo completar el análisis estadístico."));
    } finally {
      setRunning(false);
    }
  };

  const handleToggleFavorite = async () => {
    if (!savedRecord || !user) return;
    const nextPinned = !savedRecord.is_pinned;
    try {
      await updateSavedAnalysisMeta(projectId, savedRecord.id, { is_pinned: nextPinned }, user);
      const updated: SavedAnalysis = {
        ...savedRecord,
        is_pinned: nextPinned,
        updated_at: new Date().toISOString(),
      };
      setSavedRecord(updated);
      onAnalysisUpdated?.(updated);
      toast.success(nextPinned ? "Análisis fijado en favoritos." : "Análisis retirado de favoritos.");
    } catch (err) {
      toast.error(errMsg(err, "No se pudo actualizar el favorito."));
    }
  };

  if (!ds) {
    return (
      <div className="apple-card rounded-3xl border border-dashed border-black/[0.12] p-14 text-center text-sm text-[#6E6E73] dark:border-white/[0.12] dark:text-[#98989D]">
        Carga primero una base de datos en la pestaña Datos para ejecutar análisis bioestadísticos.
      </div>
    );
  }

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const visibleTests = trimmedQuery
    ? TESTS.filter(
        (t) =>
          t.label.toLowerCase().includes(trimmedQuery) ||
          t.desc.toLowerCase().includes(trimmedQuery) ||
          t.keywords.includes(trimmedQuery)
      )
    : TESTS.filter((t) => t.category === activeCategory);

  const selectedMeta = TESTS.find((t) => t.id === selectedTest) ?? TESTS[0];
  const appleSelectClass =
    "w-full rounded-xl border border-transparent bg-[#F5F5F7] px-3 py-2 text-sm text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF] dark:focus:ring-[#0A84FF]/15";
  const appleSmallInputClass =
    "w-full rounded-xl border border-transparent bg-[#F5F5F7] px-2.5 py-1.5 text-xs font-mono text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF]";

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)]">
      {/* Left rail: categorized test selector & parameter builder */}
      <aside className="space-y-4">
        <div className="apple-card rounded-2xl border border-black/[0.06] p-4 dark:border-white/[0.08]">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
              Base activa · {TESTS.length} pruebas
            </label>
            <button
              type="button"
              onClick={() => setWizardOpen(true)}
              data-testid="open-test-wizard-btn"
              className="inline-flex items-center gap-1 rounded-lg border border-[#0071E3]/30 bg-[#0071E3]/[0.08] px-2 py-0.5 text-[11px] font-medium text-[#0071E3] transition-colors hover:bg-[#0071E3]/[0.15] dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
            >
              <Compass className="h-3 w-3" />
              ¿Qué prueba necesito?
            </button>
          </div>
          <select
            value={activeDatasetId}
            onChange={(e) => onSelectDataset(e.target.value)}
            className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-3 py-2 text-sm font-medium text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF]"
          >
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} (N={d.n_rows})
              </option>
            ))}
          </select>

          {/* Search box */}
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar prueba (ROC, Cox, NNT, κ, McNemar…)"
              data-testid="test-search-input"
              className="w-full rounded-xl border border-transparent bg-[#F5F5F7] py-1.5 pl-8 pr-8 text-xs text-[#1D1D1F] placeholder:text-[#86868B] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:placeholder:text-[#6E6E73] dark:focus:border-[#0A84FF] dark:focus:ring-[#0A84FF]/15"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* 6 Clinical Category Tabs */}
          {!trimmedQuery && (
            <div className="mt-3 grid grid-cols-2 gap-1.5" role="tablist" aria-label="Categorías bioestadísticas">
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const isActive = activeCategory === cat.id;
                const count = TESTS.filter((t) => t.category === cat.id).length;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-testid={`cat-tab-${cat.id}`}
                    onClick={() => {
                      setActiveCategory(cat.id);
                      const inCat = TESTS.filter((t) => t.category === cat.id);
                      if (!inCat.some((t) => t.id === selectedTest) && inCat[0]) {
                        setSelectedTest(inCat[0].id);
                      }
                    }}
                    className={cn(
                      "flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition-all",
                      isActive
                        ? "border-[#0071E3]/40 bg-[#0071E3]/[0.07] text-[#0071E3] dark:border-[#0A84FF]/50 dark:bg-[#0A84FF]/[0.12] dark:text-[#0A84FF]"
                        : "border-black/[0.06] bg-white text-[#6E6E73] hover:bg-[#F5F5F7] hover:text-[#1D1D1F] dark:border-white/[0.08] dark:bg-[#1C1C1E]/60 dark:text-[#98989D] dark:hover:bg-[#1C1C1E] dark:hover:text-white"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Icon className={cn("h-3.5 w-3.5 shrink-0", isActive ? "text-[#0071E3] dark:text-[#0A84FF]" : "text-[#86868B]")} />
                      <span className="truncate">{cat.shortLabel}</span>
                    </span>
                    <span className="font-mono text-[10px] opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filtered tests */}
          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#86868B] dark:text-[#98989D]">
              <span>
                {trimmedQuery
                  ? `Resultados (${visibleTests.length})`
                  : CATEGORIES.find((c) => c.id === activeCategory)?.label}
              </span>
            </div>

            {visibleTests.length === 0 ? (
              <div className="rounded-xl border border-dashed border-black/[0.12] p-4 text-center text-xs text-[#6E6E73] dark:border-white/[0.12] dark:text-[#98989D]">
                No hay pruebas que coincidan con «{searchQuery}».
              </div>
            ) : (
              <div className="clinical-scroll max-h-[250px] space-y-1.5 overflow-y-auto pr-1">
                {visibleTests.map((t) => {
                  const active = selectedTest === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelectTest(t)}
                      data-testid={`test-btn-${t.id}`}
                      className={cn(
                        "w-full rounded-xl px-3 py-2 text-left transition-all",
                        active
                          ? "bg-[#0071E3]/[0.08] text-[#1D1D1F] ring-1 ring-[#0071E3]/45 dark:bg-[#0A84FF]/[0.15] dark:text-white dark:ring-[#0A84FF]/55"
                          : "border border-black/[0.05] text-[#424245] hover:bg-[#F5F5F7] dark:border-white/[0.06] dark:text-[#D1D1D6] dark:hover:bg-white/[0.04]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold">{t.label}</span>
                        {trimmedQuery && (
                          <span className="text-[10px] text-[#86868B]">
                            {CATEGORIES.find((c) => c.id === t.category)?.shortLabel}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-snug text-[#6E6E73] dark:text-[#98989D]">{t.desc}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Declarative Subgroup Filters & Derived Clinical Variables */}
        <div className="apple-card rounded-2xl border border-black/[0.06] p-4 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => setPrepOpen((v) => !v)}
            data-testid="toggle-cohort-prep-btn"
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
              <span className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                Subgrupo y variables calculadas
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {preparedCohort && (
                <span className="rounded-md bg-[#F5F5F7] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#424245] dark:bg-white/[0.08] dark:text-[#D1D1D6]">
                  N={preparedCohort.eligibleRows}/{preparedCohort.totalRows}
                </span>
              )}
              {(filters.length > 0 || derived.length > 0) && (
                <span className="rounded-md bg-[#0071E3]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0071E3] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]">
                  {filters.length + derived.length}
                </span>
              )}
            </div>
          </button>

          {prepOpen && (
            <div className="mt-3.5 space-y-4 border-t border-black/[0.05] pt-3.5 dark:border-white/[0.06]">
              {/* Active filters & derived chips */}
              {(filters.length > 0 || derived.length > 0) && (
                <div className="space-y-1.5">
                  {derived.map((d, idx) => (
                    <div
                      key={`drv-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#0071E3]/[0.06] px-2.5 py-1.5 text-[11px] text-[#1D1D1F] dark:bg-[#0A84FF]/15 dark:text-[#F5F5F7]"
                    >
                      <span className="truncate font-mono">{describeDerivedVar(d)}</span>
                      <button
                        type="button"
                        onClick={() => setDerived((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#6E6E73] hover:text-rose-600"
                        aria-label="Eliminar variable derivada"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {filters.map((f, idx) => (
                    <div
                      key={`flt-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg bg-amber-50/90 px-2.5 py-1.5 text-[11px] text-amber-950 dark:bg-amber-500/15 dark:text-amber-200"
                    >
                      <span className="truncate font-mono">
                        <Filter className="mr-1 inline h-3 w-3" />
                        {describeFilterRule(f)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFilters((prev) => prev.filter((_, i) => i !== idx))}
                        className="opacity-70 hover:text-rose-600 hover:opacity-100"
                        aria-label="Eliminar filtro"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Subgroup filter builder */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                  Añadir filtro de subgrupo
                </div>
                <div className="grid grid-cols-12 gap-1.5">
                  <select
                    value={newFilterField}
                    onChange={(e) => setNewFilterField(e.target.value)}
                    className={cn(appleSmallInputClass, "col-span-5")}
                  >
                    {effectiveVars.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newFilterOp}
                    onChange={(e) => setNewFilterOp(e.target.value as FilterOperator)}
                    className={cn(appleSmallInputClass, "col-span-3")}
                  >
                    <option value="gte">≥</option>
                    <option value="gt">&gt;</option>
                    <option value="lte">≤</option>
                    <option value="lt">&lt;</option>
                    <option value="eq">=</option>
                    <option value="neq">≠</option>
                    <option value="contains">contiene</option>
                    <option value="in">en lista</option>
                    <option value="not_empty">no vacío</option>
                    <option value="empty">vacío</option>
                  </select>
                  <input
                    type="text"
                    value={newFilterVal}
                    disabled={newFilterOp === "empty" || newFilterOp === "not_empty"}
                    onChange={(e) => setNewFilterVal(e.target.value)}
                    placeholder="Valor"
                    className={cn(appleSmallInputClass, "col-span-4 disabled:opacity-50")}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!newFilterField) return;
                    const needsVal = newFilterOp !== "empty" && newFilterOp !== "not_empty";
                    if (needsVal && !newFilterVal.trim()) {
                      toast.error("Indica un valor para el filtro de subgrupo.");
                      return;
                    }
                    setFilters((prev) => [
                      ...prev,
                      {
                        field: newFilterField,
                        op: newFilterOp,
                        value: needsVal ? newFilterVal.trim() : undefined,
                      },
                    ]);
                    setNewFilterVal("");
                  }}
                  data-testid="add-filter-rule-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1 text-[11px] font-medium text-[#1D1D1F] hover:bg-black/[0.06] dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                >
                  <Plus className="h-3 w-3" />
                  Aplicar filtro
                </button>
              </div>

              {/* Derived variable builder */}
              <div className="space-y-2 border-t border-black/[0.05] pt-3 dark:border-white/[0.06]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                    Crear variable derivada
                  </span>
                  <select
                    value={newDerivedKind}
                    onChange={(e) => {
                      const k = e.target.value as DerivedVariableSpec["kind"];
                      setNewDerivedKind(k);
                      if (k === "bmi") setNewDerivedName("imc_calc");
                      else if (k === "cut_threshold") setNewDerivedName("subgrupo_bin");
                      else if (k === "quantiles") setNewDerivedName("cuartiles");
                      else if (k === "log1p") setNewDerivedName("log_var");
                      else setNewDerivedName("indice_calc");
                    }}
                    className="rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2 py-0.5 text-[11px] text-[#1D1D1F] dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                  >
                    <option value="cut_threshold">Corte binario (umbral)</option>
                    <option value="bmi">IMC (peso / talla²)</option>
                    <option value="arithmetic">Fórmula aritmética (+ − × ÷)</option>
                    <option value="quantiles">Cuantiles (Q1–Q4 / terciles)</option>
                    <option value="log1p">Logaritmo ln(1 + x)</option>
                  </select>
                </div>

                <input
                  type="text"
                  value={newDerivedName}
                  onChange={(e) => setNewDerivedName(e.target.value.replace(/[^a-zA-Z0-9_]/g, "_"))}
                  placeholder="nombre_variable_sin_espacios"
                  className={appleSmallInputClass}
                />

                {newDerivedKind === "bmi" && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={newDerivedVarA}
                      onChange={(e) => setNewDerivedVarA(e.target.value)}
                      className={appleSmallInputClass}
                    >
                      {numVars.map((v) => (
                        <option key={v.name} value={v.name}>
                          Peso: {v.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newDerivedVarB}
                      onChange={(e) => setNewDerivedVarB(e.target.value)}
                      className={appleSmallInputClass}
                    >
                      {numVars.map((v) => (
                        <option key={v.name} value={v.name}>
                          Talla: {v.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {newDerivedKind === "arithmetic" && (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-12 gap-1.5">
                      <select
                        value={newDerivedVarA}
                        onChange={(e) => setNewDerivedVarA(e.target.value)}
                        className={cn(appleSmallInputClass, "col-span-5")}
                      >
                        {numVars.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={newDerivedArithOp}
                        onChange={(e) => setNewDerivedArithOp(e.target.value as "+" | "-" | "*" | "/")}
                        className={cn(appleSmallInputClass, "col-span-2")}
                      >
                        <option value="/">÷</option>
                        <option value="-">−</option>
                        <option value="+">+</option>
                        <option value="*">×</option>
                      </select>
                      <select
                        value={newDerivedRightType}
                        onChange={(e) => setNewDerivedRightType(e.target.value as "var" | "const")}
                        className={cn(appleSmallInputClass, "col-span-5")}
                      >
                        <option value="var">Variable</option>
                        <option value="const">Constante</option>
                      </select>
                    </div>
                    {newDerivedRightType === "var" ? (
                      <select
                        value={newDerivedVarB}
                        onChange={(e) => setNewDerivedVarB(e.target.value)}
                        className={appleSmallInputClass}
                      >
                        {numVars.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="number"
                        step="any"
                        value={newDerivedRightConst}
                        onChange={(e) => setNewDerivedRightConst(Number(e.target.value) || 0)}
                        className={appleSmallInputClass}
                      />
                    )}
                  </div>
                )}

                {newDerivedKind === "cut_threshold" && (
                  <div className="grid grid-cols-12 gap-1.5">
                    <select
                      value={newDerivedVarA}
                      onChange={(e) => setNewDerivedVarA(e.target.value)}
                      className={cn(appleSmallInputClass, "col-span-5")}
                    >
                      {allAnalysisVars.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newDerivedCutOp}
                      onChange={(e) => setNewDerivedCutOp(e.target.value as ">=" | ">" | "<=" | "<" | "==")}
                      className={cn(appleSmallInputClass, "col-span-3")}
                    >
                      <option value=">=">≥</option>
                      <option value=">">&gt;</option>
                      <option value="<=">≤</option>
                      <option value="<">&lt;</option>
                      <option value="==">=</option>
                    </select>
                    <input
                      type="text"
                      value={newDerivedThreshold}
                      onChange={(e) => setNewDerivedThreshold(e.target.value)}
                      placeholder="Umbral"
                      className={cn(appleSmallInputClass, "col-span-4")}
                    />
                  </div>
                )}

                {newDerivedKind === "quantiles" && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={newDerivedVarA}
                      onChange={(e) => setNewDerivedVarA(e.target.value)}
                      className={appleSmallInputClass}
                    >
                      {numVars.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newDerivedBins}
                      onChange={(e) => setNewDerivedBins(Number(e.target.value) as 2 | 3 | 4)}
                      className={appleSmallInputClass}
                    >
                      <option value={2}>Mediana (2 grupos)</option>
                      <option value={3}>Terciles (T1–T3)</option>
                      <option value={4}>Cuartiles (Q1–Q4)</option>
                    </select>
                  </div>
                )}

                {newDerivedKind === "log1p" && (
                  <select
                    value={newDerivedVarA}
                    onChange={(e) => setNewDerivedVarA(e.target.value)}
                    className={appleSmallInputClass}
                  >
                    {numVars.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const cleanName = newDerivedName.trim();
                    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(cleanName)) {
                      toast.error("El nombre debe empezar por letra y usar solo letras, números o _.");
                      return;
                    }
                    if (!newDerivedVarA) {
                      toast.error("Selecciona una variable de origen.");
                      return;
                    }
                    let spec: DerivedVariableSpec;
                    if (newDerivedKind === "bmi") {
                      spec = {
                        kind: "bmi",
                        name: cleanName,
                        weightVar: newDerivedVarA,
                        heightVar: newDerivedVarB || newDerivedVarA,
                        heightUnit: "auto",
                      };
                    } else if (newDerivedKind === "arithmetic") {
                      spec = {
                        kind: "arithmetic",
                        name: cleanName,
                        leftVar: newDerivedVarA,
                        op: newDerivedArithOp,
                        rightType: newDerivedRightType,
                        rightVar: newDerivedRightType === "var" ? newDerivedVarB : undefined,
                        rightConst: newDerivedRightType === "const" ? newDerivedRightConst : undefined,
                      };
                    } else if (newDerivedKind === "cut_threshold") {
                      const numT = Number(newDerivedThreshold.replace(",", "."));
                      spec = {
                        kind: "cut_threshold",
                        name: cleanName,
                        sourceVar: newDerivedVarA,
                        op: newDerivedCutOp,
                        threshold:
                          newDerivedThreshold.trim() !== "" && Number.isFinite(numT)
                            ? numT
                            : newDerivedThreshold.trim(),
                        trueLabel: "Sí",
                        falseLabel: "No",
                      };
                    } else if (newDerivedKind === "quantiles") {
                      spec = {
                        kind: "quantiles",
                        name: cleanName,
                        sourceVar: newDerivedVarA,
                        bins: newDerivedBins,
                      };
                    } else {
                      spec = {
                        kind: "log1p",
                        name: cleanName,
                        sourceVar: newDerivedVarA,
                      };
                    }
                    setDerived((prev) => [...prev.filter((d) => d.name !== cleanName), spec]);
                    toast.success(`Variable calculada «${cleanName}» añadida a los selectores.`);
                  }}
                  data-testid="add-derived-var-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0071E3]/25 bg-[#0071E3]/[0.08] px-2.5 py-1 text-[11px] font-medium text-[#0071E3] hover:bg-[#0071E3]/15 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
                >
                  <Plus className="h-3 w-3" />
                  Añadir variable calculada
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Dynamic Parameter Form */}
        <div className="apple-card rounded-2xl border border-black/[0.06] p-5 space-y-4 dark:border-white/[0.08]">
          <div>
            <h4 className="font-heading text-sm font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              {selectedMeta.label}
            </h4>
            <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
              <span className="font-medium text-[#1D1D1F] dark:text-[#E5E5EA]">Cuándo usarla:</span>{" "}
              {selectedMeta.whenToUse}
            </p>
          </div>

          {(selectedTest === "ttest" ||
            selectedTest === "mannwhitney" ||
            selectedTest === "anova" ||
            selectedTest === "ancova") && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Variable de resultado ({selectedTest === "ancova" ? "numérica" : "numérica u ordinal"})
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                  data-testid="param-outcome"
                >
                  {(selectedTest === "ancova" ? numVars : numOrOrdVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                      {v.type === "ordinal" ? " (Ordinal)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Variable de agrupación {selectedTest === "anova" || selectedTest === "ancova" ? "(≥2 categorías)" : "(2 grupos)"}
                </label>
                <select
                  value={groupVar}
                  onChange={(e) => setGroupVar(e.target.value)}
                  className={appleSelectClass}
                  data-testid="param-group"
                >
                  {(selectedTest === "anova" || selectedTest === "ancova" ? catVars : twoLevelVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name} ({v.levels.join(" vs ")})
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {(selectedTest === "paired_ttest" || selectedTest === "bland_altman") && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  {selectedTest === "bland_altman" ? "Medición / Método A" : "Medida 1 (basal)"}
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {(selectedTest === "bland_altman" ? numVars : numOrOrdVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                      {v.type === "ordinal" ? " (Ordinal)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  {selectedTest === "bland_altman" ? "Medición / Método B" : "Medida 2 (seguimiento)"}
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {(selectedTest === "bland_altman" ? numVars : numOrOrdVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                      {v.type === "ordinal" ? " (Ordinal)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "frequencies" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                Variable categórica o binaria
              </label>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className={appleSelectClass}
              >
                {catVars.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {selectedTest === "chi2" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Variable fila</label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Variable columna</label>
                <select
                  value={groupVar}
                  onChange={(e) => setGroupVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "epidemiology_2x2" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Exposición / Factor / Tratamiento (binaria)
                </label>
                <select
                  value={groupVar}
                  onChange={(e) => setGroupVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name} ({v.levels.join(" / ")})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Desenlace clínico (binaria)
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name} ({v.levels.join(" / ")})
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "mcnemar" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Condición binaria 1 (basal / método A)
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Condición binaria 2 (seguimiento / método B)
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "kappa_agreement" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Evaluador / Método 1
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Evaluador / Método 2
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "diagnostic_test" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Prueba diagnóstica evaluada (binaria)
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Estándar de oro / Diagnóstico real (binaria)
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "roc_auc" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Marcador / Puntuación (numérica u ordinal)
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {numOrOrdVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                      {v.type === "ordinal" ? " (Ordinal)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Evento / Enfermedad (binaria 0/1)
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {twoLevelVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {(selectedTest === "kaplan_meier" || selectedTest === "cox_ph") && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Tiempo de seguimiento (numérica)
                </label>
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                  className={appleSelectClass}
                >
                  {numVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Evento (0 = censura, 1 = evento)
                </label>
                <select
                  value={secondVar}
                  onChange={(e) => setSecondVar(e.target.value)}
                  className={appleSelectClass}
                >
                  {(binVars.length ? binVars : twoLevelVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              {selectedTest === "kaplan_meier" && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                    Estratificar por (opcional, Log-Rank)
                  </label>
                  <select
                    value={groupVar}
                    onChange={(e) => setGroupVar(e.target.value)}
                    className={appleSelectClass}
                  >
                    <option value="">Cohorte completa</option>
                    {catVars.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}

          {(selectedTest === "linreg" ||
            selectedTest === "logreg" ||
            selectedTest === "ordinal_logreg" ||
            selectedTest === "poisson_reg" ||
            selectedTest === "negbin_reg") && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                Variable dependiente (
                {selectedTest === "logreg"
                  ? "binaria 0/1"
                  : selectedTest === "ordinal_logreg"
                    ? "ordinal ≥3 niveles"
                    : selectedTest === "poisson_reg" || selectedTest === "negbin_reg"
                      ? "conteo ≥ 0"
                      : "numérica"}
                )
              </label>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className={appleSelectClass}
              >
                {(selectedTest === "logreg"
                  ? twoLevelVars
                  : selectedTest === "ordinal_logreg"
                    ? ordMultiVars
                    : numVars
                ).map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                    {v.type === "ordinal" ? " (Ordinal)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {selectedTest === "incidence_prevalence" && (
            <>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Evento / Caso incidente o prevalente (binaria 0/1)
                </label>
                <select value={secondVar} onChange={(e) => setSecondVar(e.target.value)} className={appleSelectClass}>
                  {(binVars.length ? binVars : twoLevelVars).map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Tiempo-persona en riesgo (opcional, numérica)
                </label>
                <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={appleSelectClass}>
                  <option value="">Solo prevalencia / incidencia acumulada</option>
                  {numVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Estratificar por grupo (opcional)
                </label>
                <select value={groupVar} onChange={(e) => setGroupVar(e.target.value)} className={appleSelectClass}>
                  <option value="">Cohorte completa</option>
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {selectedTest === "table1" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                Estratificar por grupo (opcional)
              </label>
              <select
                value={groupVar}
                onChange={(e) => setGroupVar(e.target.value)}
                className={appleSelectClass}
              >
                <option value="">Sin estratificación</option>
                {catVars.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {selectedTest === "outlier_detection" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                Umbral |z| modificado (MAD)
              </label>
              <input
                type="number"
                min={2.0}
                max={6.0}
                step={0.5}
                value={zThreshold}
                onChange={(e) => setZThreshold(Number(e.target.value) || 3.0)}
                className={appleSmallInputClass}
              />
            </div>
          )}

          {selectedTest === "icc" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                Modelo de Correlación Intraclase
              </label>
              <select
                value={iccType}
                onChange={(e) => setIccType(e.target.value as "ICC2_1" | "ICC3_1" | "ICC2_k")}
                className={appleSelectClass}
              >
                <option value="ICC2_1">ICC(2,1) — Acuerdo absoluto (jueces aleatorios)</option>
                <option value="ICC3_1">ICC(3,1) — Consistencia (jueces fijos)</option>
                <option value="ICC2_k">ICC(2,k) — Promedio de k evaluadores</option>
              </select>
            </div>
          )}

          {selectedTest === "pca" && (
            <div className="space-y-3">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#424245] dark:text-[#D1D1D6]">
                <input
                  type="checkbox"
                  checked={pcaScale}
                  onChange={(e) => setPcaScale(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-black/20 text-[#0071E3] focus:ring-[#0071E3] dark:border-white/20 dark:text-[#0A84FF]"
                />
                Estandarizar variables (matriz de correlación Z · recomendado)
              </label>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Etiqueta de grupo para puntos (opcional)
                </label>
                <select value={groupVar} onChange={(e) => setGroupVar(e.target.value)} className={appleSelectClass}>
                  <option value="">Sin etiqueta de grupo</option>
                  {catVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {selectedTest === "correlation" && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Método</label>
              <div className="grid grid-cols-3 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
                {(["pearson", "spearman", "kendall"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCorrMethod(m)}
                    className={cn(
                      "rounded-lg py-1.5 text-xs font-medium capitalize transition-all",
                      corrMethod === m
                        ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2C2C2E] dark:text-white"
                        : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D]"
                    )}
                  >
                    {m === "kendall" ? "Kendall τ-b" : m}
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedTest === "multiple_testing" && (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Modo</label>
                <div className="grid grid-cols-2 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
                  <button
                    type="button"
                    onClick={() => setMtMode("screen")}
                    className={cn(
                      "rounded-lg py-1.5 text-xs font-medium transition-all",
                      mtMode === "screen"
                        ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2C2C2E] dark:text-white"
                        : "text-[#6E6E73] dark:text-[#98989D]"
                    )}
                  >
                    Cribado en base
                  </button>
                  <button
                    type="button"
                    onClick={() => setMtMode("pvalues")}
                    className={cn(
                      "rounded-lg py-1.5 text-xs font-medium transition-all",
                      mtMode === "pvalues"
                        ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2C2C2E] dark:text-white"
                        : "text-[#6E6E73] dark:text-[#98989D]"
                    )}
                  >
                    Lista de p-valores
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Método de ajuste
                </label>
                <select
                  value={mtMethod}
                  onChange={(e) => setMtMethod(e.target.value as "fdr_bh" | "holm" | "bonferroni")}
                  className={appleSelectClass}
                >
                  <option value="fdr_bh">Benjamini-Hochberg (FDR · recomendado)</option>
                  <option value="holm">Holm-Bonferroni (FWER secuencial)</option>
                  <option value="bonferroni">Bonferroni clásico</option>
                </select>
              </div>

              {mtMode === "pvalues" ? (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                    p-valores brutos (separados por comas)
                  </label>
                  <textarea
                    rows={2}
                    value={mtPvaluesText}
                    onChange={(e) => setMtPvaluesText(e.target.value)}
                    className={appleSmallInputClass}
                    placeholder="0.002, 0.018, 0.041, 0.120, 0.350"
                  />
                </div>
              ) : (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                    Desenlace a cribar (binaria o numérica)
                  </label>
                  <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={appleSelectClass}>
                    {allAnalysisVars.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {(selectedTest === "ts_trend_seasonal" || selectedTest === "ts_arima") && (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Serie numérica a analizar
                </label>
                <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={appleSelectClass}>
                  {numVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Columna de fecha / orden temporal (opcional)
                </label>
                <select value={secondVar} onChange={(e) => setSecondVar(e.target.value)} className={appleSelectClass}>
                  <option value="">Orden actual de filas</option>
                  {effectiveVars.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              {selectedTest === "ts_trend_seasonal" ? (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                    Periodo estacional (ej. 4 trimestres, 12 meses)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={52}
                    value={tsPeriod}
                    onChange={(e) => setTsPeriod(Math.max(2, Number(e.target.value) || 4))}
                    className={appleSmallInputClass}
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[#424245] dark:text-[#D1D1D6]">
                    <input
                      type="checkbox"
                      checked={tsAutoOrder}
                      onChange={(e) => setTsAutoOrder(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-black/20 text-[#0071E3]"
                    />
                    Selección automática por criterio AIC
                  </label>
                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#6E6E73]">p (AR)</label>
                      <input
                        type="number"
                        min={0}
                        max={4}
                        disabled={tsAutoOrder}
                        value={tsP}
                        onChange={(e) => setTsP(Number(e.target.value) || 0)}
                        className={cn(appleSmallInputClass, "disabled:opacity-50")}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#6E6E73]">d (Diff)</label>
                      <input
                        type="number"
                        min={0}
                        max={2}
                        disabled={tsAutoOrder}
                        value={tsD}
                        onChange={(e) => setTsD(Number(e.target.value) || 0)}
                        className={cn(appleSmallInputClass, "disabled:opacity-50")}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#6E6E73]">q (MA)</label>
                      <input
                        type="number"
                        min={0}
                        max={2}
                        disabled={tsAutoOrder}
                        value={tsQ}
                        onChange={(e) => setTsQ(Number(e.target.value) || 0)}
                        className={cn(appleSmallInputClass, "disabled:opacity-50")}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-medium text-[#6E6E73]">Horizonte</label>
                      <input
                        type="number"
                        min={1}
                        max={24}
                        value={tsSteps}
                        onChange={(e) => setTsSteps(Math.max(1, Number(e.target.value) || 6))}
                        className={appleSmallInputClass}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {(selectedTest === "descriptives" ||
            selectedTest === "outlier_detection" ||
            selectedTest === "missing_analysis" ||
            selectedTest === "rm_anova" ||
            selectedTest === "friedman" ||
            selectedTest === "icc" ||
            selectedTest === "ancova" ||
            selectedTest === "pca" ||
            selectedTest === "correlation" ||
            selectedTest === "linreg" ||
            selectedTest === "logreg" ||
            selectedTest === "ordinal_logreg" ||
            selectedTest === "poisson_reg" ||
            selectedTest === "negbin_reg" ||
            selectedTest === "cox_ph" ||
            selectedTest === "table1" ||
            (selectedTest === "multiple_testing" && mtMode === "screen")) && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                {selectedTest === "linreg" ||
                selectedTest === "logreg" ||
                selectedTest === "ordinal_logreg" ||
                selectedTest === "poisson_reg" ||
                selectedTest === "negbin_reg" ||
                selectedTest === "cox_ph"
                  ? "Covariables / Predictores"
                  : selectedTest === "ancova"
                    ? "Covariables de ajuste (≥1)"
                    : selectedTest === "pca"
                      ? "Variables incluidas (≥2 numéricas u ordinales)"
                      : selectedTest === "friedman" || selectedTest === "rm_anova"
                        ? "Medidas repetidas (≥3 variables)"
                        : selectedTest === "icc"
                          ? "Evaluadores / Mediciones numéricas (≥2)"
                          : selectedTest === "multiple_testing"
                            ? "Variables candidatas a cribar"
                            : "Variables incluidas"}
              </label>
              <div className="max-h-48 overflow-y-auto space-y-1 rounded-xl border border-black/[0.06] bg-[#F5F5F7]/60 p-2 dark:border-white/[0.08] dark:bg-[#1C1C1E]/60">
                {(selectedTest === "correlation" ||
                selectedTest === "friedman" ||
                selectedTest === "rm_anova" ||
                selectedTest === "icc" ||
                selectedTest === "pca" ||
                selectedTest === "outlier_detection" ||
                selectedTest === "descriptives"
                  ? selectedTest === "icc" || selectedTest === "outlier_detection" || selectedTest === "rm_anova"
                    ? numVars
                    : numOrOrdVars
                  : allAnalysisVars
                )
                  .filter((v) =>
                    selectedTest === "linreg" ||
                    selectedTest === "logreg" ||
                    selectedTest === "ordinal_logreg" ||
                    selectedTest === "poisson_reg" ||
                    selectedTest === "negbin_reg" ||
                    selectedTest === "multiple_testing"
                      ? v.name !== outcome
                      : selectedTest === "ancova"
                        ? v.name !== outcome && v.name !== groupVar
                        : selectedTest === "cox_ph"
                          ? v.name !== outcome && v.name !== secondVar
                          : selectedTest === "table1"
                            ? v.name !== groupVar
                            : true
                  )
                  .map((v) => {
                    const checked = multiVars.includes(v.name);
                    return (
                      <label
                        key={v.name}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs transition hover:bg-white dark:hover:bg-white/[0.06]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMultiVar(v.name)}
                          className="h-3.5 w-3.5 rounded border-black/20 text-[#0071E3] focus:ring-[#0071E3] dark:border-white/20 dark:text-[#0A84FF]"
                        />
                        <span className="font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">{v.name}</span>
                        {v.type === "ordinal" && (
                          <span className="rounded bg-[#0071E3]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                            Ordinal
                          </span>
                        )}
                      </label>
                    );
                  })}
              </div>
            </div>
          )}

          {selectedTest === "sample_size" && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setSsCalcMode("sample_size")}
                  className={cn(
                    "rounded-lg py-1.5 text-xs font-medium transition-all",
                    ssCalcMode === "sample_size"
                      ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2C2C2E] dark:text-white"
                      : "text-[#6E6E73] dark:text-[#98989D]"
                  )}
                >
                  Calcular N requerido
                </button>
                <button
                  type="button"
                  onClick={() => setSsCalcMode("power")}
                  className={cn(
                    "rounded-lg py-1.5 text-xs font-medium transition-all",
                    ssCalcMode === "power"
                      ? "bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.08)] dark:bg-[#2C2C2E] dark:text-white"
                      : "text-[#6E6E73] dark:text-[#98989D]"
                  )}
                >
                  Calcular Potencia (1−β)
                </button>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Diseño del estudio
                </label>
                <select
                  value={ssDesign}
                  onChange={(e) =>
                    setSsDesign(e.target.value as "two_proportions" | "two_means" | "correlation" | "cohort_rr")
                  }
                  className={appleSelectClass}
                >
                  <option value="two_proportions">Comparación de 2 proporciones (%)</option>
                  <option value="two_means">Comparación de 2 medias independientes</option>
                  <option value="cohort_rr">Estudio de cohorte (Riesgo Relativo · RR)</option>
                  <option value="correlation">Estudio de correlación lineal (r)</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                    Alfa (α)
                  </label>
                  <select
                    value={ssAlpha}
                    onChange={(e) => setSsAlpha(Number(e.target.value))}
                    className={appleSmallInputClass}
                  >
                    <option value={0.05}>0.05</option>
                    <option value={0.01}>0.01</option>
                    <option value={0.1}>0.10</option>
                  </select>
                </div>
                {ssCalcMode === "sample_size" ? (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      Potencia (1−β)
                    </label>
                    <select
                      value={ssPower}
                      onChange={(e) => setSsPower(Number(e.target.value))}
                      className={appleSmallInputClass}
                    >
                      <option value={0.8}>80%</option>
                      <option value={0.85}>85%</option>
                      <option value={0.9}>90%</option>
                      <option value={0.95}>95%</option>
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      {ssDesign === "correlation" ? "N total" : "n₁ disponible"}
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={100000}
                      value={ssN1}
                      onChange={(e) => setSsN1(Math.max(5, Number(e.target.value) || 30))}
                      className={appleSmallInputClass}
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                    Razón n₂/n₁
                  </label>
                  <input
                    type="number"
                    min={0.2}
                    max={5}
                    step={0.5}
                    disabled={ssDesign === "correlation"}
                    value={ssRatio}
                    onChange={(e) => setSsRatio(Number(e.target.value) || 1)}
                    className={cn(appleSmallInputClass, "disabled:opacity-50")}
                  />
                </div>
              </div>

              {ssDesign === "two_proportions" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      Proporción p₁ (0–1)
                    </label>
                    <input
                      type="number"
                      min={0.01}
                      max={0.99}
                      step={0.01}
                      value={ssP1}
                      onChange={(e) => setSsP1(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      Proporción p₂ (0–1)
                    </label>
                    <input
                      type="number"
                      min={0.01}
                      max={0.99}
                      step={0.01}
                      value={ssP2}
                      onChange={(e) => setSsP2(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                </div>
              )}

              {ssDesign === "cohort_rr" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      Incidencia no expuestos (p₀)
                    </label>
                    <input
                      type="number"
                      min={0.01}
                      max={0.95}
                      step={0.01}
                      value={ssP1}
                      onChange={(e) => setSsP1(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      RR esperado a detectar
                    </label>
                    <input
                      type="number"
                      min={0.1}
                      max={20}
                      step={0.1}
                      value={ssRrVal}
                      onChange={(e) => setSsRrVal(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                </div>
              )}

              {ssDesign === "two_means" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      Diferencia mínima (Δ)
                    </label>
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={ssDiff}
                      onChange={(e) => setSsDiff(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                      DE esperada (σ)
                    </label>
                    <input
                      type="number"
                      min={0.1}
                      step={0.5}
                      value={ssSd}
                      onChange={(e) => setSsSd(Number(e.target.value))}
                      className={appleSmallInputClass}
                    />
                  </div>
                </div>
              )}

              {ssDesign === "correlation" && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">
                    Correlación mínima esperada (r)
                  </label>
                  <input
                    type="number"
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    value={ssR}
                    onChange={(e) => setSsR(Number(e.target.value))}
                    className={appleSmallInputClass}
                  />
                </div>
              )}
            </div>
          )}

          {(() => {
            const assessment = assessTestAssumptions({
              test: selectedTest,
              rows: effectiveRows,
              variables: effectiveVars,
              outcome,
              groupVar,
              secondVar,
              multiVars,
              corrMethod,
            });
            if (!assessment) return null;
            const styles =
              assessment.severity === "warning"
                ? "border-amber-300/80 bg-amber-50/90 text-amber-950 dark:border-amber-500/35 dark:bg-amber-500/10 dark:text-amber-200"
                : assessment.severity === "info"
                  ? "border-[#0071E3]/30 bg-[#0071E3]/[0.07] text-[#1D1D1F] dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/15 dark:text-[#F5F5F7]"
                  : "border-emerald-300/70 bg-emerald-50/80 text-emerald-950 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200";
            const Icon =
              assessment.severity === "warning"
                ? AlertTriangle
                : assessment.severity === "info"
                  ? Info
                  : CheckCircle2;
            return (
              <div
                data-testid="assumption-guidance-banner"
                className={cn("rounded-xl border p-3 text-xs space-y-1.5", styles)}
              >
                <div className="flex items-start gap-2">
                  <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <div className="space-y-1">
                    <div className="font-semibold">{assessment.title}</div>
                    <ul className="space-y-0.5 text-[11px] leading-relaxed opacity-90">
                      {assessment.reasons.map((r, i) => (
                        <li key={i}>• {r}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                {assessment.recommendedActionLabel &&
                  (assessment.recommendedTest || assessment.recommendedCorrMethod) && (
                    <button
                      type="button"
                      data-testid="switch-nonparametric-btn"
                      onClick={() => {
                        if (assessment.recommendedTest) {
                          const target = TESTS.find((t) => t.id === assessment.recommendedTest);
                          if (target) {
                            setSelectedTest(target.id);
                            setActiveCategory(target.category);
                          }
                        } else if (assessment.recommendedCorrMethod) {
                          setCorrMethod(assessment.recommendedCorrMethod);
                        }
                      }}
                      className="inline-flex items-center rounded-lg bg-[#1D1D1F] px-3 py-1 text-[11px] font-semibold text-white transition hover:opacity-90 dark:bg-white dark:text-[#1D1D1F]"
                    >
                      {assessment.recommendedActionLabel}
                    </button>
                  )}
              </div>
            );
          })()}

          <button
            type="button"
            disabled={running}
            onClick={runAnalysis}
            data-testid="run-analysis-btn"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0071E3] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
          >
            <Play className="h-4 w-4" />
            {running ? "Calculando…" : "Ejecutar análisis"}
          </button>
        </div>
      </aside>

      {/* Right stage: analytical results */}
      <section className="min-w-0">
        {result ? (
          <div className="space-y-4">
            {savedRecord && (
              <div className="apple-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/[0.06] px-4 py-2.5 text-xs dark:border-white/[0.08]">
                <span className="text-[#6E6E73] dark:text-[#98989D]">
                  Guardado automáticamente en <strong className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">Análisis guardados</strong>
                </span>
                <button
                  type="button"
                  onClick={() => void handleToggleFavorite()}
                  data-testid="pin-active-analysis-btn"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    savedRecord.is_pinned
                      ? "border-amber-300/80 bg-amber-50/85 text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
                      : "border-black/[0.08] bg-white/70 text-[#1D1D1F] hover:bg-white/95 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                  )}
                >
                  {savedRecord.is_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                  {savedRecord.is_pinned ? "Favorito fijado" : "Fijar favorito"}
                </button>
              </div>
            )}
            <ResultView result={result} onAskCopilot={onAskCopilot} />
          </div>
        ) : (
          <div className="apple-card flex h-full min-h-[calc(100vh-14.5rem)] flex-col justify-between rounded-2xl border border-black/[0.07] p-7 sm:p-9 dark:border-white/[0.08]">
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4 border-b border-black/[0.06] pb-5 dark:border-white/[0.07]">
                <div className="flex items-start gap-3.5">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                    <BarChart3 className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#0071E3] dark:text-[#0A84FF]">
                      {CATEGORIES.find((c) => c.id === selectedMeta.category)?.label ?? "Bioestadística"}
                    </p>
                    <h3 className="mt-0.5 font-heading text-xl font-semibold tracking-tight text-[#1D1D1F] dark:text-white">
                      {selectedMeta.label}
                    </h3>
                    <p className="mt-1 max-w-xl text-sm leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                      {selectedMeta.desc}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-black/[0.06] bg-[#F5F5F7]/60 p-4 dark:border-white/[0.07] dark:bg-[#1C1C1E]/60">
                  <div className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Cohorte activa</div>
                  <div className="mt-1 truncate font-heading text-sm font-semibold text-[#1D1D1F] dark:text-white">
                    {ds.name}
                  </div>
                </div>
                <div className="rounded-xl border border-black/[0.06] bg-[#F5F5F7]/60 p-4 dark:border-white/[0.07] dark:bg-[#1C1C1E]/60">
                  <div className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Registros elegibles</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1D1D1F] dark:text-white">
                    {effectiveRows.length}
                    {preparedCohort && preparedCohort.eligibleRows !== preparedCohort.totalRows && (
                      <span className="ml-1.5 text-xs font-normal text-[#6E6E73] dark:text-[#98989D]">
                        / {preparedCohort.totalRows}
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-black/[0.06] bg-[#F5F5F7]/60 p-4 dark:border-white/[0.07] dark:bg-[#1C1C1E]/60">
                  <div className="text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Variables disponibles</div>
                  <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#1D1D1F] dark:text-white">
                    {effectiveVars.length}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-4 border-t border-black/[0.06] pt-6 sm:grid-cols-3 dark:border-white/[0.07]">
              <div>
                <div className="font-mono text-[11px] font-semibold text-[#0071E3] dark:text-[#0A84FF]">01 · Prueba</div>
                <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                  Explora las {CATEGORIES.length} categorías clínicas o busca entre las {TESTS.length} pruebas disponibles.
                </p>
              </div>
              <div>
                <div className="font-mono text-[11px] font-semibold text-[#0071E3] dark:text-[#0A84FF]">02 · Variables</div>
                <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                  Asigna las columnas en el panel izquierdo y revisa el chequeo automático de supuestos.
                </p>
              </div>
              <div>
                <div className="font-mono text-[11px] font-semibold text-[#0071E3] dark:text-[#0A84FF]">03 · Publicación</div>
                <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                  Obtén tablas APA, gráficos PNG, citas metodológicas y script Python reproducible.
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Interactive Statistical Test Decision Wizard Modal */}
      {wizardOpen && (() => {
        const goalGroup = WIZARD_OPTIONS[wizardGoal];
        const chosenOpt =
          goalGroup.options.find((o) => o.id === wizardOptionId) ?? goalGroup.options[0];
        const recTestMeta = TESTS.find((t) => t.id === chosenOpt.testId) ?? TESTS[0];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md">
            <div
              data-testid="test-wizard-modal"
              className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white/90 shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#14161D]/92"
            >
              <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0071E3]/10 text-[#0071E3] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]">
                    <Compass className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="font-heading text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Asistente metodológico de selección de pruebas
                    </h3>
                    <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                      Elige tu objetivo clínico y la naturaleza de la variable para identificar la prueba indicada.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setWizardOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#86868B] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto p-6">
                <div>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                    1 · Objetivo clínico del contraste
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {(Object.keys(WIZARD_OPTIONS) as WizardGoal[]).map((gKey) => {
                      const active = wizardGoal === gKey;
                      return (
                        <button
                          key={gKey}
                          type="button"
                          onClick={() => {
                            setWizardGoal(gKey);
                            setWizardOptionId(WIZARD_OPTIONS[gKey].options[0].id);
                          }}
                          className={cn(
                            "rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors",
                            active
                              ? "border-[#0071E3] bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
                              : "border-black/[0.08] bg-white/70 text-[#1D1D1F] hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#F5F5F7]"
                          )}
                        >
                          {WIZARD_OPTIONS[gKey].label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                    2 · Escala de medida o diseño específico
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {goalGroup.options.map((opt) => {
                      const active = chosenOpt.id === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setWizardOptionId(opt.id)}
                          className={cn(
                            "rounded-xl border p-3 text-left transition-colors",
                            active
                              ? "border-[#0071E3] bg-[#0071E3]/[0.07] dark:border-[#0A84FF] dark:bg-[#0A84FF]/15"
                              : "border-black/[0.08] bg-white/70 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04]"
                          )}
                        >
                          <div className="text-xs font-semibold text-[#1D1D1F] dark:text-white">{opt.label}</div>
                          <div className="mt-1 text-[11px] text-[#6E6E73] dark:text-[#98989D]">{opt.hint}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#0071E3]/30 bg-[#0071E3]/[0.06] p-4 dark:border-[#0A84FF]/35 dark:bg-[#0A84FF]/10">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0071E3] dark:text-[#0A84FF]">
                    Prueba recomendada
                  </div>
                  <h4 className="mt-1 font-heading text-base font-semibold text-[#1D1D1F] dark:text-white">
                    {recTestMeta.label}
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-[#424245] dark:text-[#D1D1D6]">
                    {chosenOpt.rationale}
                  </p>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-black/[0.06] bg-white/80 px-6 py-4 dark:border-white/[0.08] dark:bg-[#14161D]/85">
                <button
                  type="button"
                  onClick={() => setWizardOpen(false)}
                  className="rounded-full border border-black/[0.08] px-4 py-2 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.12] dark:text-[#F5F5F7]"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  data-testid="apply-wizard-test-btn"
                  onClick={() => {
                    setSelectedTest(recTestMeta.id);
                    setActiveCategory(recTestMeta.category);
                    setSearchQuery("");
                    setWizardOpen(false);
                    toast.success(`Prueba seleccionada: ${recTestMeta.label}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] dark:bg-[#0A84FF]"
                >
                  Aplicar prueba recomendada
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
