import { neutralizeCsvCell } from "../../shared/crfLogic.ts";
import type { AnalysisResult, Cell, Dataset, Form, ResultTable, SavedAnalysis } from "./types.ts";

function formatMdCell(v: Cell): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function tableToMarkdown(tbl: ResultTable): string {
  const header = `| ${tbl.columns.map((c) => formatMdCell(c)).join(" | ")} |`;
  const sep = `| ${tbl.columns.map((_, idx) => (idx === 0 ? ":---" : "---:")).join(" | ")} |`;
  const rows = tbl.rows.map((r) => `| ${r.map((c) => formatMdCell(c)).join(" | ")} |`).join("\n");
  const parts = [`#### ${tbl.title}`, "", header, sep, rows];
  if (tbl.note) {
    parts.push("", `*Nota:* ${tbl.note}`);
  }
  return parts.join("\n");
}

function escapeLatex(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

export function tableToLatex(tbl: ResultTable): string {
  const colSpec = tbl.columns.map((_, i) => (i === 0 ? "l" : "r")).join("");
  const head = tbl.columns.map((c) => `\\textbf{${escapeLatex(String(c))}}`).join(" & ") + " \\\\";
  const body = tbl.rows
    .map((r) =>
      r
        .map((c) => escapeLatex(c === null || c === undefined || c === "" ? "—" : String(c)))
        .join(" & ") + " \\\\"
    )
    .join("\n    ");
  const lines = [
    "\\begin{table}[htbp]",
    "  \\centering",
    `  \\caption{${escapeLatex(tbl.title)}}`,
    `  \\begin{tabular}{${colSpec}}`,
    "    \\hline",
    `    ${head}`,
    "    \\hline",
    `    ${body}`,
    "    \\hline",
    "  \\end{tabular}",
  ];
  if (tbl.note) {
    lines.push(`  \\\\[4pt]\\footnotesize{\\textit{Nota:} ${escapeLatex(tbl.note)}}`);
  }
  lines.push("\\end{table}");
  return lines.join("\n");
}

export function buildRImportScript(dataset: Dataset, csvFilename = "datos_exportados.csv"): string {
  const safeRStr = (s: string) => JSON.stringify(s);
  const lines: string[] = [
    `# Script reproducible de lectura y tipado en R · Cohorte: ${dataset.name}`,
    `# Generado por Avicena el ${new Date().toISOString().slice(0, 10)}`,
    "",
    `df <- read.csv(${safeRStr(csvFilename)}, stringsAsFactors = FALSE, na.strings = c("", "NA", "null"))`,
    "",
    "# Asignación de tipos y niveles clínicos según libro de códigos",
  ];

  for (const v of dataset.variables) {
    const col = `df[[${safeRStr(v.name)}]]`;
    if (v.type === "numeric") {
      lines.push(`if (${safeRStr(v.name)} %in% names(df)) ${col} <- suppressWarnings(as.numeric(gsub(",", ".", as.character(${col}))))`);
    } else if (v.type === "date") {
      lines.push(`if (${safeRStr(v.name)} %in% names(df)) ${col} <- as.Date(as.character(${col}))`);
    } else if (v.type === "ordinal" && v.levels.length > 0) {
      const lvls = v.levels.map(safeRStr).join(", ");
      lines.push(`if (${safeRStr(v.name)} %in% names(df)) ${col} <- factor(as.character(${col}), levels = c(${lvls}), ordered = TRUE)`);
    } else if ((v.type === "categorical" || v.type === "binary") && v.levels.length > 0) {
      const lvls = v.levels.map(safeRStr).join(", ");
      lines.push(`if (${safeRStr(v.name)} %in% names(df)) ${col} <- factor(as.character(${col}), levels = c(${lvls}))`);
    }
  }

  lines.push(
    "",
    "# Etiquetas descriptivas de variables (compatible con paquetes clínicos / Hmisc / labelled)",
    "var_labels <- list(",
    ...dataset.variables.map(
      (v, idx) =>
        `  ${safeRStr(v.name)} = ${safeRStr(v.label || v.name)}${idx < dataset.variables.length - 1 ? "," : ""}`
    ),
    ")",
    "",
    "str(df)",
    "summary(df)",
    ""
  );
  return lines.join("\n");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildStudyHtmlReport(analyses: SavedAnalysis[], studyName?: string): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const sections = analyses
    .map((a, idx) => {
      const tablesHtml = (a.tables ?? [])
        .map((tbl) => {
          const ths = tbl.columns.map((c) => `<th>${escapeHtml(String(c))}</th>`).join("");
          const trs = tbl.rows
            .map(
              (r) =>
                `<tr>${r
                  .map((c) => `<td>${escapeHtml(c === null || c === undefined || c === "" ? "—" : String(c))}</td>`)
                  .join("")}</tr>`
            )
            .join("");
          return `
            <div class="table-block">
              <h4>${escapeHtml(tbl.title)}</h4>
              <table>
                <thead><tr>${ths}</tr></thead>
                <tbody>${trs}</tbody>
              </table>
              ${tbl.note ? `<p class="note"><em>Nota:</em> ${escapeHtml(tbl.note)}</p>` : ""}
            </div>
          `;
        })
        .join("");

      const provHtml = a.provenance
        ? `<div class="prov">Motor: <strong>${escapeHtml(a.provenance.runtime)}</strong> · Hash datos: <code>${escapeHtml(
            a.provenance.dataset_sha256.slice(0, 12)
          )}</code> · Semilla: <code>${a.provenance.seed}</code></div>`
        : "";

      return `
        <section class="analysis">
          <div class="meta">${escapeHtml(a.dataset_name)} · ${escapeHtml(a.created_by_name)} · ${escapeHtml(
            a.created_at.slice(0, 10)
          )}</div>
          <h2>${idx + 1}. ${escapeHtml(a.title)}</h2>
          <p class="summary">${escapeHtml(a.summary)}</p>
          ${provHtml}
          ${a.note ? `<p class="clinical-note"><strong>Nota metodológica:</strong> ${escapeHtml(a.note)}</p>` : ""}
          ${a.interpretation ? `<p class="clinical-note"><strong>Interpretación clínica:</strong> ${escapeHtml(a.interpretation)}</p>` : ""}
          ${tablesHtml}
        </section>
      `;
    })
    .join("\n");

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>Informe Bioestadístico${studyName ? ` · ${escapeHtml(studyName)}` : ""}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1d1d1f; max-width: 960px; margin: 36px auto; padding: 0 24px; line-height: 1.55; }
    header { border-bottom: 2px solid #0071e3; padding-bottom: 14px; margin-bottom: 28px; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .sub { color: #6e6e73; font-size: 13px; }
    section.analysis { border-bottom: 1px solid #e5e5ea; padding-bottom: 24px; margin-bottom: 28px; page-break-inside: avoid; }
    .meta { font-size: 12px; color: #6e6e73; margin-bottom: 4px; }
    h2 { margin: 0 0 8px; font-size: 18px; }
    .summary { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; color: #005bb5; background: #f5f5f7; padding: 10px 12px; border-radius: 8px; }
    .prov { font-size: 12px; color: #424245; margin: 8px 0; }
    .clinical-note { font-size: 13px; color: #1d1d1f; margin: 8px 0; }
    .table-block { margin-top: 14px; }
    .table-block h4 { margin: 0 0 6px; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { border-top: 1px solid #d2d2d7; border-bottom: 1px solid #d2d2d7; padding: 7px 10px; text-align: left; }
    th { background: #f5f5f7; font-weight: 600; }
    td:not(:first-child), th:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
    .note { font-size: 12px; color: #6e6e73; margin-top: 6px; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <header>
    <h1>Informe Estadístico del Estudio${studyName ? ` · ${escapeHtml(studyName)}` : ""}</h1>
    <div class="sub">Generado el ${dateStr} · ${analyses.length} análisis incluidos · Listo para imprimir o guardar en PDF</div>
  </header>
  ${sections}
</body>
</html>`;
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

