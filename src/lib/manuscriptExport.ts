import { neutralizeCsvCell } from "../../shared/crfLogic.ts";
import type { AnalysisResult, Cell, Form, ResultTable, SavedAnalysis } from "./types.ts";

function formatMdCell(v: Cell): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function tableToMarkdown(tbl: ResultTable): string {
  const header = `| ${tbl.columns.map((c) => formatMdCell(c)).join(" | ")} |`;
  const sep = `| ${tbl.columns.map((_, idx) => (idx === 0 ? ":---" : "---:")).join(" | ")} |`;
  const rows = tbl.rows.map((r) => `| ${r.map((c) => formatMdCell(c)).join(" | ")} |`).join("\n");
  const parts = [`#### ${tbl.title}`, "", header, sep, rows];
  if (tbl.note) {
    parts.push("", `*Nota:* ${tbl.note}`);
  }
  return parts.join("\n");
}

export function buildManuscriptMarkdownPack(
  result: AnalysisResult,
  options?: { studyName?: string; datasetName?: string; note?: string; interpretation?: string | null }
): string {
  const lines: string[] = [
    `# Paquete de Publicación · ${result.title}`,
    "",
  ];
  if (options?.studyName) lines.push(`- **Estudio:** ${options.studyName}`);
  if (options?.datasetName) lines.push(`- **Cohorte / Base:** ${options.datasetName}`);
  lines.push(`- **Prueba estadística:** \`${result.test}\``);
  if (result.provenance) {
    lines.push(
      `- **Motor:** ${result.provenance.runtime} (\`${result.provenance.engine}\`)`,
      `- **Verificado por librería científica:** ${result.provenance.verified_by_library ? "Sí" : "No (transición local)"}`,
      `- **SHA-256 dataset:** \`${result.provenance.dataset_sha256}\``,
      `- **Hash especificación (` + "`spec_hash`" + `):** \`${result.provenance.spec_hash}\``,
      `- **Semilla:** \`${result.provenance.seed}\` · **Ejecutado (UTC):** ${result.provenance.executed_at_utc}`
    );
  }

  lines.push("", "## Resumen estadístico", "", result.summary);

  if (options?.interpretation?.trim()) {
    lines.push("", "## Interpretación clínica", "", options.interpretation.trim());
  }

  if (options?.note?.trim()) {
    lines.push("", "## Notas del investigador", "", options.note.trim());
  }

  if (result.tables?.length) {
    lines.push("", "## Tablas (formato manuscrito APA)", "");
    for (const tbl of result.tables) {
      lines.push(tableToMarkdown(tbl), "");
    }
  }

  if (result.provenance?.libraries?.length) {
    lines.push("## Métodos estadísticos y referencias citables", "");
    for (const lib of result.provenance.libraries) {
      lines.push(`- **${lib.package} v${lib.version}** (${lib.method}): ${lib.citation}`);
    }
    lines.push("");
  }

  if (result.provenance?.warnings?.length) {
    lines.push("## Advertencias de trazabilidad y supuestos", "");
    for (const w of result.provenance.warnings) {
      lines.push(`- ${w}`);
    }
    lines.push("");
  }

  if (result.reproducible_script?.trim()) {
    lines.push(
      "## Apéndice suplementario: script Python reproducible",
      "",
      "```python",
      result.reproducible_script.trim(),
      "```",
      ""
    );
  }

  return lines.join("\n");
}

export function buildStudyManuscriptReport(
  analyses: SavedAnalysis[],
  studyName?: string
): string {
  const header: string[] = [
    `# Informe Estadístico para Manuscrito${studyName ? ` · ${studyName}` : ""}`,
    "",
    `Generado el ${new Date().toISOString().slice(0, 10)} · ${analyses.length} análisis incluidos.`,
    "",
    "---",
    "",
  ];
  const body = analyses.map((a, idx) => {
    const res: AnalysisResult = {
      test: a.test,
      title: `${idx + 1}. ${a.title}`,
      summary: a.summary,
      tables: a.tables,
      charts: a.charts,
      ...(a.provenance ? { provenance: a.provenance } : {}),
      ...(a.reproducible_script ? { reproducible_script: a.reproducible_script } : {}),
    };
    return buildManuscriptMarkdownPack(res, {
      datasetName: a.dataset_name,
      note: a.note,
      interpretation: a.interpretation,
    });
  });

  return [...header, ...body.join("\n\n---\n\n").split("\n")].join("\n");
}

export function buildCrfDataDictionaryCsv(form: Form): string {
  const headers = [
    "variable_name",
    "label",
    "field_type",
    "required",
    "unit",
    "min",
    "max",
    "choices",
    "branching_logic",
    "calculated_rule",
    "cross_check",
    "help_text",
  ];
  const rows = form.fields.map((f) => {
    const branching = f.visible_when
      ? `${f.visible_when.field} ${f.visible_when.op} ${f.visible_when.value ?? ""}`.trim()
      : "";
    const calc = f.calculated
      ? f.calculated.kind === "bmi"
        ? `BMI(${f.calculated.leftVar}, ${f.calculated.rightVar ?? ""})`
        : `${f.calculated.leftVar} ${f.calculated.op ?? "/"} ${
            f.calculated.rightType === "const" ? (f.calculated.rightConst ?? 0) : (f.calculated.rightVar ?? "")
          }`
      : "";
    const cross = f.cross_check
      ? `${f.cross_check.op} ${f.cross_check.otherField}: ${f.cross_check.message}`
      : "";
    return [
      f.name,
      f.label,
      f.type,
      f.required ? "1" : "0",
      f.unit || "",
      f.min ?? "",
      f.max ?? "",
      f.choices.join(" | "),
      branching,
      calc,
      cross,
      f.help || "",
    ]
      .map((cell) => neutralizeCsvCell(cell))
      .join(",");
  });
  return [headers.map((h) => neutralizeCsvCell(h)).join(","), ...rows].join("\n");
}

export function downloadTextFile(content: string, filename: string, mimeType = "text/markdown;charset=utf-8") {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
