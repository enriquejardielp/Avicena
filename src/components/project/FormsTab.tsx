import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Download,
  FilePlus2,
  Grid3X3,
  Lock,
  MessageSquare,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { buildLongitudinalTimelines, DEFAULT_VISIT_CHOICES } from "../../../shared/crfLogic.ts";
import { errMsg } from "../../lib/api.ts";
import { useAuth } from "../../lib/AuthContext.tsx";
import { deleteForm, listClinicalQueries, listFormRecords } from "../../lib/firestoreDb.ts";
import { buildCrfDataDictionaryCsv, downloadTextFile } from "../../lib/manuscriptExport.ts";
import { Link } from "../../lib/router.tsx";
import {
  CRF_STATUS_LABEL,
  type ClinicalQuery,
  type CrfRecordStatus,
  type Dataset,
  type Form,
  type RecordOut,
  type Role,
} from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";

interface FormsTabProps {
  projectId: string;
  forms: Form[];
  datasets?: Dataset[];
  canEdit: boolean;
  myRole?: Role;
  onChanged: () => void;
}

const MATRIX_STATUS_STYLE: Record<CrfRecordStatus, string> = {
  borrador: "border-zinc-300/80 bg-zinc-100/80 text-zinc-800 dark:border-zinc-600/50 dark:bg-zinc-800/70 dark:text-zinc-200",
  completado: "border-sky-300/80 bg-sky-50/90 text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-200",
  enviado: "border-indigo-300/80 bg-indigo-50/90 text-indigo-900 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-200",
  verificado: "border-emerald-300/80 bg-emerald-50/90 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-200",
  bloqueado: "border-amber-300/80 bg-amber-50/90 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200",
};

export function FormsTab({ projectId, forms, datasets, canEdit, myRole = "investigador", onChanged }: FormsTabProps) {
  const { user } = useAuth();
  const [viewMode, setViewMode] = useState<"cards" | "matrix">("cards");
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [recordsByForm, setRecordsByForm] = useState<Record<string, RecordOut[]>>({});
  const [openQueries, setOpenQueries] = useState<ClinicalQuery[]>([]);
  const [matrixSearch, setMatrixSearch] = useState("");
  const [selectedMatrixFormId, setSelectedMatrixFormId] = useState<string>("");

  const handleDelete = async (f: Form) => {
    if (!user) return;
    const linkedDs = datasets?.find((d) => d.id === f.dataset_id);
    try {
      await deleteForm(projectId, f, user);
      if (linkedDs?.source === "upload") {
        toast.success(`Formulario «${f.name}» eliminado. La base importada «${linkedDs.name}» se ha conservado.`);
      } else {
        toast.success(`Formulario «${f.name}» eliminado.`);
      }
      onChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo eliminar el formulario."));
    }
  };

  useEffect(() => {
    if (viewMode !== "matrix" || !user || !forms.length) return;
    let active = true;
    setLoadingMatrix(true);
    (async () => {
      try {
        const [qList, recEntries] = await Promise.all([
          listClinicalQueries(projectId).catch(() => [] as ClinicalQuery[]),
          Promise.all(
            forms.map(async (f) => {
              const recs = await listFormRecords(projectId, f.id, user, myRole).catch(() => [] as RecordOut[]);
              return [f.id, recs] as const;
            })
          ),
        ]);
        if (!active) return;
        const nextMap: Record<string, RecordOut[]> = {};
        for (const [fid, recs] of recEntries) nextMap[fid] = recs;
        setRecordsByForm(nextMap);
        setOpenQueries(qList.filter((q) => q.status !== "cerrada" && q.status !== "cancelada"));
      } finally {
        if (active) setLoadingMatrix(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [viewMode, projectId, forms, user, myRole]);

  const activeMatrixForm = useMemo(() => {
    if (!forms.length) return null;
    const longitudinalForm = forms.find((f) => f.fields.some((fld) => fld.name === "visita_estudio" || fld.name === "visita"));
    return forms.find((f) => f.id === selectedMatrixFormId) ?? longitudinalForm ?? forms[0];
  }, [forms, selectedMatrixFormId]);

  const visitMatrix = useMemo(() => {
    if (!activeMatrixForm) return null;
    const visitField = activeMatrixForm.fields.find((f) => f.name === "visita_estudio" || f.name === "visita");
    const recs = recordsByForm[activeMatrixForm.id] ?? [];
    const timelines = visitField ? buildLongitudinalTimelines(recs, activeMatrixForm.fields) : [];
    const visitCols = visitField
      ? visitField.choices.length > 0
        ? visitField.choices
        : [...DEFAULT_VISIT_CHOICES]
      : [];

    // Also compute multi-form subject coverage across all project forms
    const allSubjectsMap = new Map<string, Record<string, RecordOut>>();
    for (const f of forms) {
      const fRecs = recordsByForm[f.id] ?? [];
      for (const r of fRecs) {
        const subj =
          (r.subject_pseudo_id || "").trim() ||
          (r.seq != null ? `Registro #${r.seq + 1}` : `Registro ${r.id.slice(0, 6)}`);
        const existing = allSubjectsMap.get(subj) ?? {};
        existing[f.id] = r;
        allSubjectsMap.set(subj, existing);
      }
    }

    const qCountByRecord = new Map<string, number>();
    for (const q of openQueries) {
      qCountByRecord.set(q.record_id, (qCountByRecord.get(q.record_id) ?? 0) + 1);
    }

    return {
      hasVisits: Boolean(visitField),
      visitCols,
      timelines,
      records: recs,
      allSubjects: Array.from(allSubjectsMap.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      qCountByRecord,
    };
  }, [activeMatrixForm, recordsByForm, forms, openQueries]);

  const totalCaptured = useMemo(() => forms.reduce((acc, f) => acc + f.record_count, 0), [forms]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-heading text-base font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
            Cuadernos de recogida de datos clínicos (CRF)
          </h3>
          <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            {forms.length} {forms.length === 1 ? "formulario" : "formularios"} ·{" "}
            <span className="font-mono tabular-nums">{totalCaptured}</span> registros capturados con trazabilidad
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {forms.length > 0 && (
            <div className="inline-flex rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                  viewMode === "cards"
                    ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                    : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                )}
              >
                <ClipboardList className="h-3.5 w-3.5" />
                Cuadernos CRF
              </button>
              <button
                type="button"
                onClick={() => setViewMode("matrix")}
                data-testid="forms-matrix-tab-btn"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all",
                  viewMode === "matrix"
                    ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                    : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                )}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
                Matriz de sujetos y visitas
              </button>
            </div>
          )}

          {canEdit && (
            <Link
              to={`/proyectos/${projectId}/formularios/nuevo`}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0077ED] dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
              data-testid="new-form-btn"
            >
              <FilePlus2 className="h-4 w-4" />
              Nuevo formulario CRF
            </Link>
          )}
        </div>
      </div>

      {!forms.length ? (
        <div className="apple-card rounded-3xl border border-dashed border-black/[0.12] p-14 text-center dark:border-white/[0.12]">
          <p className="text-sm font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
            Este estudio aún no tiene formularios clínicos CRF configurados.
          </p>
          <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            Diseña un formulario nuevo o importa un Excel/CSV en Datos para generarlo automáticamente.
          </p>
          {canEdit && (
            <Link
              to={`/proyectos/${projectId}/formularios/nuevo`}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#0077ED] dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
            >
              <FilePlus2 className="h-4 w-4" />
              Diseñar primer CRF
            </Link>
          )}
        </div>
      ) : viewMode === "matrix" ? (
        <div className="apple-card overflow-hidden rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
                <input
                  type="text"
                  value={matrixSearch}
                  onChange={(e) => setMatrixSearch(e.target.value)}
                  placeholder="Buscar participante (ID)…"
                  className="w-56 rounded-xl border border-black/[0.08] bg-white/75 py-1.5 pl-8 pr-3 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                />
              </div>

              {forms.length > 1 && (
                <select
                  value={activeMatrixForm?.id ?? ""}
                  onChange={(e) => setSelectedMatrixFormId(e.target.value)}
                  className="rounded-xl border border-black/[0.08] bg-white/75 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                >
                  {forms.map((f) => (
                    <option key={f.id} value={f.id}>
                      Visitas longitudinales: {f.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
              <span className="inline-flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Verificado
              </span>
              <span className="inline-flex items-center gap-1">
                <CalendarClock className="h-3.5 w-3.5 text-amber-600" /> Fuera de ventana
              </span>
              <span className="inline-flex items-center gap-1">
                <MessageSquare className="h-3.5 w-3.5 text-rose-600" /> Con query abierta
              </span>
            </div>
          </div>

          {loadingMatrix ? (
            <div className="h-64 animate-pulse p-8 text-center text-xs text-[#6E6E73] dark:text-[#98989D]">
              Cargando matriz de participantes y visitas…
            </div>
          ) : !visitMatrix || (visitMatrix.timelines.length === 0 && visitMatrix.allSubjects.length === 0) ? (
            <div className="p-12 text-center text-xs text-[#6E6E73] dark:text-[#98989D]">
              Aún no hay registros capturados en estos formularios. Empieza capturando el primer participante.
            </div>
          ) : visitMatrix.hasVisits && activeMatrixForm ? (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-black/[0.06] bg-[#F5F5F7]/75 text-left text-[11px] font-semibold text-[#6E6E73] dark:border-white/[0.08] dark:bg-[#1C1C1E]/80 dark:text-[#98989D]">
                    <th className="sticky left-0 z-10 bg-[#F5F5F7]/95 px-4 py-3 dark:bg-[#1C1C1E]">
                      Participante (ID)
                    </th>
                    <th className="px-3.5 py-3">Basal</th>
                    {visitMatrix.visitCols.map((vLabel) => (
                      <th key={vLabel} className="px-3.5 py-3 whitespace-nowrap">
                        {vLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.05]">
                  {visitMatrix.timelines
                    .filter((tl) => !matrixSearch.trim() || tl.subjectPseudoId.toLowerCase().includes(matrixSearch.trim().toLowerCase()))
                    .map((tl) => (
                      <tr key={tl.subjectPseudoId} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.025]">
                        <td className="sticky left-0 z-10 bg-white/90 px-4 py-3 font-mono font-semibold text-[#1D1D1F] dark:bg-[#14161D]/90 dark:text-white">
                          {tl.subjectPseudoId}
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                          {tl.baselineDate || "—"}
                        </td>
                        {visitMatrix.visitCols.map((vLabel) => {
                          const vEntry = tl.visits.find((v) => v.visitLabel === vLabel);
                          const rec = vEntry
                            ? visitMatrix.records.find((r) => r.id === vEntry.recordId)
                            : undefined;
                          const qCount = vEntry ? (visitMatrix.qCountByRecord.get(vEntry.recordId) ?? 0) : 0;

                          if (!vEntry) {
                            return (
                              <td key={vLabel} className="px-3.5 py-2.5">
                                <Link
                                  to={`/proyectos/${projectId}/formularios/${activeMatrixForm.id}/capturar`}
                                  className="inline-flex items-center rounded-lg border border-dashed border-black/[0.12] px-2.5 py-1 text-[11px] text-[#86868B] transition hover:border-[#0071E3] hover:text-[#0071E3] dark:border-white/[0.15] dark:hover:border-[#0A84FF] dark:hover:text-[#0A84FF]"
                                >
                                  Pendiente
                                </Link>
                              </td>
                            );
                          }

                          const status: CrfRecordStatus = rec?.status ?? "completado";
                          const outOfWindow = vEntry.assessment.status === "fuera_de_ventana";
                          return (
                            <td key={vLabel} className="px-3.5 py-2.5">
                              <Link
                                to={`/proyectos/${projectId}/formularios/${activeMatrixForm.id}/capturar`}
                                title={`${CRF_STATUS_LABEL[status]}${vEntry.visitDate ? ` · ${vEntry.visitDate}` : ""}${vEntry.assessment.detail ? ` · ${vEntry.assessment.detail}` : ""}`}
                                className={cn(
                                  "inline-flex flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition hover:opacity-85",
                                  MATRIX_STATUS_STYLE[status]
                                )}
                              >
                                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                  {(status === "verificado" || status === "bloqueado") && <Lock className="h-3 w-3" />}
                                  {CRF_STATUS_LABEL[status]}
                                  {qCount > 0 && <MessageSquare className="h-3 w-3 text-rose-600" />}
                                </span>
                                {(vEntry.visitDate || outOfWindow) && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10px] opacity-80">
                                    {vEntry.visitDate || ""}
                                    {outOfWindow && <AlertTriangle className="h-2.5 w-2.5 text-amber-600" />}
                                  </span>
                                )}
                              </Link>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-black/[0.06] bg-[#F5F5F7]/75 text-left text-[11px] font-semibold text-[#6E6E73] dark:border-white/[0.08] dark:bg-[#1C1C1E]/80 dark:text-[#98989D]">
                    <th className="sticky left-0 z-10 bg-[#F5F5F7]/95 px-4 py-3 dark:bg-[#1C1C1E]">
                      Participante / Registro
                    </th>
                    {forms.map((f) => (
                      <th key={f.id} className="px-3.5 py-3 whitespace-nowrap">
                        {f.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.045] dark:divide-white/[0.05]">
                  {visitMatrix.allSubjects
                    .filter(([subj]) => !matrixSearch.trim() || subj.toLowerCase().includes(matrixSearch.trim().toLowerCase()))
                    .map(([subj, byForm]) => (
                      <tr key={subj} className="hover:bg-black/[0.02] dark:hover:bg-white/[0.025]">
                        <td className="sticky left-0 z-10 bg-white/90 px-4 py-3 font-mono font-semibold text-[#1D1D1F] dark:bg-[#14161D]/90 dark:text-white">
                          {subj}
                        </td>
                        {forms.map((f) => {
                          const rec = byForm[f.id];
                          if (!rec) {
                            return (
                              <td key={f.id} className="px-3.5 py-2.5">
                                <Link
                                  to={`/proyectos/${projectId}/formularios/${f.id}/capturar`}
                                  className="inline-flex items-center rounded-lg border border-dashed border-black/[0.12] px-2.5 py-1 text-[11px] text-[#86868B] hover:border-[#0071E3] hover:text-[#0071E3] dark:border-white/[0.15]"
                                >
                                  Pendiente
                                </Link>
                              </td>
                            );
                          }
                          const st: CrfRecordStatus = rec.status ?? "completado";
                          const qCount = visitMatrix.qCountByRecord.get(rec.id) ?? 0;
                          return (
                            <td key={f.id} className="px-3.5 py-2.5">
                              <Link
                                to={`/proyectos/${projectId}/formularios/${f.id}/capturar`}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap",
                                  MATRIX_STATUS_STYLE[st]
                                )}
                              >
                                {CRF_STATUS_LABEL[st]} · v{rec.version ?? 1}
                                {qCount > 0 && <MessageSquare className="h-3 w-3 text-rose-600" />}
                              </Link>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {forms.map((f) => {
            const linkedDs = datasets?.find((d) => d.id === f.dataset_id);
            const isLongitudinal = f.fields.some((fld) => fld.name === "visita_estudio" || fld.name === "visita");
            return (
              <div
                key={f.id}
                className="apple-card flex flex-col justify-between rounded-2xl border border-black/[0.06] p-6 transition-all hover:border-black/[0.14] dark:border-white/[0.08] dark:hover:border-white/[0.18]"
                data-testid={`form-card-${f.id}`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="font-heading text-base font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {f.name}
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                        {f.description || "Cuaderno de recogida clínica estructurada."}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#6E6E73] dark:text-[#98989D]">
                    <span className="font-mono tabular-nums font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {f.fields.length} campos
                    </span>
                    <span>·</span>
                    <span className="font-mono tabular-nums font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {f.record_count} capturados por CRF
                    </span>
                    {isLongitudinal && (
                      <>
                        <span>·</span>
                        <span className="font-medium text-[#0071E3] dark:text-[#0A84FF]">Longitudinal</span>
                      </>
                    )}
                    {linkedDs && linkedDs.source === "upload" && (
                      <>
                        <span>·</span>
                        <span>
                          Base importada: <strong className="font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">{linkedDs.name}</strong>{" "}
                          (<span className="font-mono tabular-nums">{linkedDs.n_rows}</span> totales)
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-black/[0.05] pt-4 dark:border-white/[0.06]">
                  <Link
                    to={`/proyectos/${projectId}/formularios/${f.id}/capturar`}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full bg-emerald-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600"
                    data-testid={`capture-form-${f.id}`}
                  >
                    <ClipboardList className="h-3.5 w-3.5" />
                    Capturar paciente
                  </Link>

                  <button
                    type="button"
                    onClick={() => {
                      const csv = buildCrfDataDictionaryCsv(f);
                      const slug = f.name.replace(/[^a-zA-Z0-9_-]+/g, "_").toLowerCase();
                      downloadTextFile(csv, `diccionario_${slug || f.id}.csv`, "text/csv;charset=utf-8");
                      toast.success("Diccionario de variables CRF descargado (.csv).");
                    }}
                    data-testid={`export-dict-${f.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition hover:bg-[#F5F5F7] dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:bg-white/[0.08]"
                    title="Exportar libro de códigos y reglas del CRF para ética o publicación"
                  >
                    <Download className="h-3.5 w-3.5 text-[#6E6E73] dark:text-[#98989D]" />
                    Diccionario (.csv)
                  </button>

                  {canEdit && (
                    <>
                      <Link
                        to={`/proyectos/${projectId}/formularios/${f.id}/editar`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition hover:bg-[#F5F5F7] dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:hover:bg-white/[0.08]"
                        data-testid={`edit-form-${f.id}`}
                      >
                        <Pencil className="h-3.5 w-3.5 text-[#6E6E73] dark:text-[#98989D]" />
                        Editar diseño
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(f)}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200/80 bg-white px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50 dark:border-rose-500/30 dark:bg-[#1C1C1E] dark:text-rose-400 dark:hover:bg-rose-950/30"
                        aria-label={`Eliminar formulario ${f.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
