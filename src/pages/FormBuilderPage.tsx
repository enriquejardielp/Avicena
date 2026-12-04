import { useEffect, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, CalendarClock, Copy, LayoutTemplate, Plus, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  CLINICAL_FORM_TEMPLATES,
  computeCrfCalculatedValues,
  DEFAULT_VISIT_CHOICES,
  DEFAULT_VISIT_WINDOWS,
  evaluateCrfCrossChecks,
  isCrfFieldVisible,
  sanitizeFormField,
  type ClinicalFormTemplate,
} from "../../shared/crfLogic.ts";
import { FieldInput } from "../components/forms/FieldInput.tsx";
import { AppShell } from "../components/layout/AppShell.tsx";
import { errMsg } from "../lib/api.ts";
import { useAuth } from "../lib/AuthContext.tsx";
import { createForm, findFormProjectId, getForm, updateForm } from "../lib/firestoreDb.ts";
import { Link, useNavigate } from "../lib/router.tsx";
import type {
  CrfCalculatedRule,
  CrfCrossCheckRule,
  CrfVisibilityRule,
  FieldType,
  FormField,
} from "../lib/types.ts";
import { cn, slugifyVarName } from "../lib/utils.ts";

const FIELD_TYPES: { type: FieldType; label: string }[] = [
  { type: "text", label: "Texto corto" },
  { type: "number", label: "Número clínico" },
  { type: "date", label: "Fecha" },
  { type: "select", label: "Desplegable" },
  { type: "radio", label: "Opción única (radio)" },
  { type: "yesno", label: "Sí / No" },
  { type: "checkbox", label: "Selección múltiple" },
  { type: "textarea", label: "Observaciones" },
];

function createEmptyField(type: FieldType, existingCount: number): FormField {
  const baseLabel = FIELD_TYPES.find((t) => t.type === type)?.label ?? "Campo";
  const label = `${baseLabel} ${existingCount + 1}`;
  return {
    name: slugifyVarName(label),
    label,
    type,
    required: false,
    choices: type === "select" || type === "radio" || type === "checkbox" ? ["Opción 1", "Opción 2"] : [],
    min: null,
    max: null,
    unit: "",
    help: "",
  };
}

export default function FormBuilderPage({ projectId, formId }: { projectId?: string; formId?: string }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isEdit = Boolean(formId);

  const [resolvedProjectId, setResolvedProjectId] = useState(projectId ?? "");
  const [name, setName] = useState("Nuevo cuaderno CRF");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<FormField[]>([
    {
      name: "id_paciente",
      label: "ID del paciente",
      type: "text",
      required: true,
      choices: [],
      min: null,
      max: null,
      unit: "",
      help: "Identificador anonimizado del participante",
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
  ]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [choicesDraft, setChoicesDraft] = useState("");
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>({});
  const [showTemplates, setShowTemplates] = useState(false);
  const [saving, setSaving] = useState(false);

  // Sync raw textarea draft when switching selected field (preserves trailing newlines while typing)
  useEffect(() => {
    const f = fields[selectedIdx];
    setChoicesDraft(f ? f.choices.join("\n") : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIdx]);

  useEffect(() => {
    if (!formId || !user) return;
    let active = true;
    (async () => {
      try {
        const pid = projectId || (await findFormProjectId(formId, user));
        if (!pid) {
          throw new Error("No se encontró el estudio de este formulario.");
        }
        const f = await getForm(pid, formId);
        if (!active) return;
        setResolvedProjectId(f.project_id);
        setName(f.name);
        setDescription(f.description);
        setFields(f.fields);
        setSelectedIdx(0);
        setChoicesDraft(f.fields[0]?.choices.join("\n") ?? "");
      } catch (err) {
        if (active) toast.error(errMsg(err, "No se pudo cargar el formulario."));
      }
    })();
    return () => {
      active = false;
    };
  }, [formId, projectId, user]);

  const addField = (type: FieldType) => {
    const next = createEmptyField(type, fields.length);
    const nextIdx = fields.length;
    setFields((prev) => [...prev, next]);
    setSelectedIdx(nextIdx);
    setChoicesDraft(next.choices.join("\n"));
  };

  const updateField = (idx: number, patch: Partial<FormField>) => {
    setFields((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeField = (idx: number) => {
    if (fields.length <= 1) {
      toast.error("El formulario debe conservar al menos un campo.");
      return;
    }
    const nextFields = fields.filter((_, i) => i !== idx);
    const nextIdx = Math.max(0, idx - 1);
    setFields(nextFields);
    setSelectedIdx(nextIdx);
    setChoicesDraft(nextFields[nextIdx]?.choices.join("\n") ?? "");
  };

  const moveField = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= fields.length) return;
    const copy = [...fields];
    [copy[idx], copy[target]] = [copy[target], copy[idx]];
    setFields(copy);
    setSelectedIdx(target);
    setChoicesDraft(copy[target]?.choices.join("\n") ?? "");
  };

  const duplicateField = (idx: number) => {
    const source = fields[idx];
    if (!source) return;
    const usedNames = new Set(fields.map((f) => f.name));
    let suffix = 2;
    let candidate = `${source.name}_${suffix}`;
    while (usedNames.has(candidate)) {
      suffix++;
      candidate = `${source.name}_${suffix}`;
    }
    const clone: FormField = {
      ...source,
      name: candidate,
      label: `${source.label} (copia)`,
      choices: [...source.choices],
    };
    const nextFields = [...fields.slice(0, idx + 1), clone, ...fields.slice(idx + 1)];
    setFields(nextFields);
    setSelectedIdx(idx + 1);
    setChoicesDraft(clone.choices.join("\n"));
    toast.success(`Campo «${source.label}» duplicado.`);
  };

  const applyTemplate = (tpl: ClinicalFormTemplate, mode: "replace" | "append") => {
    const clonedFields = tpl.fields.map((f) => ({
      ...f,
      choices: [...f.choices],
      ...(f.visible_when ? { visible_when: { ...f.visible_when } } : {}),
      ...(f.calculated ? { calculated: { ...f.calculated } } : {}),
      ...(f.cross_check ? { cross_check: { ...f.cross_check } } : {}),
      ...(f.visit_windows ? { visit_windows: { ...f.visit_windows } } : {}),
    }));

    if (mode === "replace") {
      if (!isEdit || name === "Nuevo cuaderno CRF") {
        setName(tpl.name);
      }
      if (!description.trim()) {
        setDescription(tpl.description);
      }
      setFields(clonedFields);
      setSelectedIdx(0);
      setChoicesDraft(clonedFields[0]?.choices.join("\n") ?? "");
      toast.success(`Plantilla «${tpl.name}» aplicada (${clonedFields.length} campos).`);
    } else {
      const existingNames = new Set(fields.map((f) => f.name));
      const deduped = clonedFields.map((f) => {
        let candidate = f.name;
        let i = 2;
        while (existingNames.has(candidate)) {
          candidate = `${f.name}_${i++}`;
        }
        existingNames.add(candidate);
        return { ...f, name: candidate };
      });
      const startIdx = fields.length;
      setFields((prev) => [...prev, ...deduped]);
      setSelectedIdx(startIdx);
      setChoicesDraft(deduped[0]?.choices.join("\n") ?? "");
      toast.success(`${deduped.length} campos añadidos desde «${tpl.name}».`);
    }
    setShowTemplates(false);
  };

  const enableLongitudinalVisits = () => {
    const hasVisit = fields.some((f) => f.name === "visita_estudio" || f.name === "visita");
    const hasVisitDate = fields.some((f) => f.name === "fecha_visita");
    if (hasVisit && hasVisitDate) {
      toast.info("Este CRF ya incluye variables de visita y fecha longitudinal.");
      return;
    }

    const toPrepend: FormField[] = [];
    if (!hasVisit) {
      toPrepend.push({
        name: "visita_estudio",
        label: "Visita del protocolo",
        type: "select",
        required: true,
        choices: [...DEFAULT_VISIT_CHOICES],
        min: null,
        max: null,
        unit: "",
        help: "Momento del seguimiento longitudinal según protocolo",
        visit_windows: DEFAULT_VISIT_WINDOWS,
      });
    }
    if (!hasVisitDate) {
      toPrepend.push({
        name: "fecha_visita",
        label: "Fecha de la visita",
        type: "date",
        required: true,
        choices: [],
        min: null,
        max: null,
        unit: "",
        help: "Fecha clínica de evaluación para cálculo de ventana temporal",
      });
    }

    setFields((prev) => [...toPrepend, ...prev]);
    setSelectedIdx(0);
    setChoicesDraft(toPrepend[0]?.choices.join("\n") ?? "");
    toast.success("Seguimiento longitudinal activado (visita + fecha de control).");
  };

  const handleSave = async () => {
    if (!user) return;
    if (!name.trim()) {
      toast.error("Escribe un nombre para el formulario CRF.");
      return;
    }
    if (!resolvedProjectId) {
      toast.error("No se pudo identificar el estudio destino.");
      return;
    }
    const sanitizedFields = fields.map(sanitizeFormField);

    setSaving(true);
    try {
      if (isEdit && formId) {
        const updated = await updateForm(
          resolvedProjectId,
          formId,
          { name: name.trim(), description: description.trim(), fields: sanitizedFields },
          user
        );
        toast.success("Diseño del CRF guardado.");
        navigate(`/proyectos/${updated.project_id}`);
      } else {
        const created = await createForm(
          resolvedProjectId,
          {
            name: name.trim(),
            description: description.trim(),
            fields: sanitizedFields,
          },
          user
        );
        toast.success(`Formulario «${created.name}» creado.`);
        navigate(`/proyectos/${created.project_id}`);
      }
    } catch (err) {
      toast.error(errMsg(err, "No se pudo guardar el formulario."));
    } finally {
      setSaving(false);
    }
  };

  const activeField = fields[selectedIdx] ?? null;
  const otherFields = fields.filter((_, i) => i !== selectedIdx);
  const otherNumberFields = otherFields.filter((f) => f.type === "number");
  const previewComputed = computeCrfCalculatedValues(fields, previewValues);
  const previewViolations = evaluateCrfCrossChecks(fields, previewComputed);
  const builderInputClass =
    "w-full rounded-xl border border-transparent bg-[#F5F5F7] px-3.5 py-2 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF] dark:focus:ring-[#0A84FF]/15";

  return (
    <AppShell>
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              to={resolvedProjectId ? `/proyectos/${resolvedProjectId}` : "/"}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6E6E73] transition-colors hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Volver al estudio
            </Link>
            <h1 className="mt-1.5 font-heading text-2xl font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              {isEdit ? "Editar cuaderno clínico CRF" : "Diseñador de formulario clínico CRF"}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              data-testid="toggle-crf-templates-btn"
              className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white/80 px-4 py-2 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
            >
              <LayoutTemplate className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
              Plantillas clínicas
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              data-testid="save-form-btn"
              className="inline-flex items-center gap-2 rounded-full bg-[#0071E3] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
            >
              <Save className="h-4 w-4" />
              {saving ? "Guardando…" : "Guardar formulario"}
            </button>
          </div>
        </div>

        {showTemplates && (
          <div className="apple-card rounded-2xl border border-[#0071E3]/30 p-5 space-y-3 dark:border-[#0A84FF]/35">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-heading text-sm font-semibold text-[#1D1D1F] dark:text-white">
                  Biblioteca de plantillas clínicas validadas
                </h3>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  Aplica un cuaderno completo con rangos, lógica condicional y cálculos automáticos, o añade sus campos al diseño actual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplates(false)}
                className="rounded-full p-1.5 text-[#86868B] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                aria-label="Cerrar plantillas"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {CLINICAL_FORM_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-xl border border-black/[0.07] bg-white/70 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]"
                >
                  <div>
                    <div className="font-heading text-xs font-semibold text-[#1D1D1F] dark:text-white">{tpl.name}</div>
                    <div className="mt-1 text-[11px] text-[#0071E3] dark:text-[#0A84FF]">{tpl.subtitle}</div>
                    <div className="mt-1.5 text-[11px] leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                      {tpl.fields.length} campos · {tpl.description}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-1.5 pt-2">
                    <button
                      type="button"
                      onClick={() => applyTemplate(tpl, "replace")}
                      className="flex-1 rounded-lg bg-[#0071E3] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#0077ED] dark:bg-[#0A84FF]"
                    >
                      Usar plantilla
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTemplate(tpl, "append")}
                      className="rounded-lg border border-black/[0.08] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#1D1D1F] hover:bg-[#F5F5F7] dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                    >
                      + Añadir
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Metadata bar */}
        <div className="apple-card grid grid-cols-1 gap-4 rounded-2xl border border-black/[0.06] p-5 sm:grid-cols-2 dark:border-white/[0.08]">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Título del CRF *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={builderInputClass}
              data-testid="form-title-input"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Descripción clínica</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ej: Visita basal de inclusión y cribado"
              className={builderInputClass}
            />
          </div>
        </div>

        {/* 3-Column Designer */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Palette & Field Order */}
          <div className="lg:col-span-4 space-y-4">
            <div className="apple-card rounded-2xl border border-black/[0.06] p-5 dark:border-white/[0.08]">
              <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                Añadir campo clínico
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {FIELD_TYPES.map((ft) => (
                  <button
                    key={ft.type}
                    type="button"
                    onClick={() => addField(ft.type)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.06] bg-[#F5F5F7]/70 px-3 py-2 text-left text-xs font-medium text-[#1D1D1F] transition-all hover:border-[#0071E3]/40 hover:bg-[#0071E3]/[0.06] dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#E5E5EA] dark:hover:border-[#0A84FF]/50 dark:hover:bg-[#0A84FF]/[0.1]"
                    data-testid={`add-field-${ft.type}`}
                  >
                    <Plus className="h-3.5 w-3.5 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" />
                    {ft.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={enableLongitudinalVisits}
                data-testid="enable-longitudinal-btn"
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[#0071E3]/25 bg-[#0071E3]/[0.06] px-3 py-2 text-xs font-medium text-[#0071E3] transition hover:bg-[#0071E3]/[0.12] dark:border-[#0A84FF]/35 dark:bg-[#0A84FF]/10 dark:text-[#0A84FF]"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                Activar seguimiento longitudinal (visita + fecha)
              </button>
            </div>

            <div className="apple-card rounded-2xl border border-black/[0.06] p-5 dark:border-white/[0.08]">
              <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                Estructura ({fields.length} variables)
              </h3>
              <div className="mt-3 space-y-1.5">
                {fields.map((f, idx) => (
                  <div
                    key={idx}
                    onClick={() => setSelectedIdx(idx)}
                    className={cn(
                      "flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs transition-all",
                      selectedIdx === idx
                        ? "border-[#0071E3]/50 bg-[#0071E3]/[0.07] text-[#1D1D1F] dark:border-[#0A84FF]/60 dark:bg-[#0A84FF]/[0.14] dark:text-white"
                        : "border-black/[0.06] bg-white/55 text-[#424245] hover:bg-white/85 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-[#D1D1D6] dark:hover:bg-white/[0.08]"
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{f.label}</div>
                      <div className="truncate font-mono text-[11px] text-[#86868B]">
                        {f.name} · {f.type}
                        {f.visible_when?.field ? " · condicional" : ""}
                        {f.calculated ? " · calculado" : ""}
                        {f.cross_check?.otherField ? " · edit check" : ""}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => duplicateField(idx)}
                        className="rounded-lg p-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#0071E3] dark:text-[#98989D] dark:hover:bg-white/[0.08] dark:hover:text-[#0A84FF]"
                        aria-label="Duplicar campo"
                        title="Duplicar campo"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveField(idx, -1)}
                        className="rounded-lg p-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.08] dark:hover:text-white"
                        aria-label="Subir"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveField(idx, 1)}
                        className="rounded-lg p-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.08] dark:hover:text-white"
                        aria-label="Bajar"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeField(idx)}
                        className="rounded-lg p-1 text-rose-500 transition hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        aria-label="Eliminar campo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Field Property Editor */}
          <div className="lg:col-span-4">
            {activeField && (
              <div className="apple-card rounded-2xl border border-black/[0.06] p-5 space-y-4 dark:border-white/[0.08]">
                <h3 className="font-heading text-sm font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Propiedades de variable
                </h3>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">Etiqueta visible</label>
                  <input
                    type="text"
                    value={activeField.label}
                    onChange={(e) =>
                      updateField(selectedIdx, {
                        label: e.target.value,
                        name: slugifyVarName(e.target.value),
                      })
                    }
                    className={builderInputClass}
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                    Nombre de columna (slug)
                  </label>
                  <input
                    type="text"
                    value={activeField.name}
                    onChange={(e) => updateField(selectedIdx, { name: slugifyVarName(e.target.value) })}
                    className={cn(builderInputClass, "font-mono text-xs")}
                  />
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-[#1D1D1F] dark:text-[#E5E5EA]">
                  <input
                    type="checkbox"
                    checked={activeField.required}
                    onChange={(e) => updateField(selectedIdx, { required: e.target.checked })}
                    className="h-4 w-4 rounded border-black/20 text-[#0071E3] focus:ring-[#0071E3] dark:border-white/20 dark:text-[#0A84FF]"
                  />
                  Campo obligatorio en captura
                </label>

                {activeField.type === "number" && (
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Mínimo</label>
                      <input
                        type="number"
                        value={activeField.min ?? ""}
                        onChange={(e) =>
                          updateField(selectedIdx, { min: e.target.value === "" ? null : Number(e.target.value) })
                        }
                        className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-2.5 py-1.5 font-mono text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Máximo</label>
                      <input
                        type="number"
                        value={activeField.max ?? ""}
                        onChange={(e) =>
                          updateField(selectedIdx, { max: e.target.value === "" ? null : Number(e.target.value) })
                        }
                        className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-2.5 py-1.5 font-mono text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-[#6E6E73] dark:text-[#98989D]">Unidad</label>
                      <input
                        type="text"
                        value={activeField.unit}
                        placeholder="mmHg"
                        onChange={(e) => updateField(selectedIdx, { unit: e.target.value })}
                        className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-2.5 py-1.5 font-mono text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                      />
                    </div>
                  </div>
                )}

                {(activeField.type === "select" || activeField.type === "radio" || activeField.type === "checkbox") && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                      Opciones (una por línea · pulsa Enter para añadir filas)
                    </label>
                    <textarea
                      rows={5}
                      value={choicesDraft}
                      data-testid="field-choices-textarea"
                      onChange={(e) => {
                        const raw = e.target.value;
                        setChoicesDraft(raw);
                        updateField(selectedIdx, {
                          choices: raw
                            .split(/\r?\n/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        });
                      }}
                      placeholder={"Opción 1\nOpción 2\nOpción 3"}
                      className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-3.5 py-2.5 text-xs leading-relaxed text-[#1D1D1F] focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF]"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                    Texto de ayuda clínica
                  </label>
                  <input
                    type="text"
                    value={activeField.help}
                    onChange={(e) => updateField(selectedIdx, { help: e.target.value })}
                    placeholder="Instrucción breve para el capturador…"
                    className={cn(builderInputClass, "text-xs")}
                  />
                </div>

                {/* Branching / Skip Logic */}
                <div className="border-t border-black/[0.06] pt-3.5 space-y-2.5 dark:border-white/[0.08]">
                  <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Visibilidad condicional (Skip Logic)
                  </div>
                  <select
                    value={activeField.visible_when?.field ?? ""}
                    data-testid="field-branching-trigger"
                    onChange={(e) => {
                      const trigger = e.target.value;
                      if (!trigger) {
                        updateField(selectedIdx, { visible_when: null });
                        return;
                      }
                      const nextRule: CrfVisibilityRule = {
                        field: trigger,
                        op: activeField.visible_when?.op ?? "eq",
                        value: activeField.visible_when?.value ?? "",
                      };
                      updateField(selectedIdx, { visible_when: nextRule });
                    }}
                    className={cn(builderInputClass, "text-xs")}
                  >
                    <option value="">— Siempre visible —</option>
                    {otherFields.map((of) => (
                      <option key={of.name} value={of.name}>
                        Mostrar si «{of.label}» ({of.name})
                      </option>
                    ))}
                  </select>

                  {activeField.visible_when?.field && (
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={activeField.visible_when.op}
                        data-testid="field-branching-op"
                        onChange={(e) =>
                          updateField(selectedIdx, {
                            visible_when: {
                              ...activeField.visible_when!,
                              op: e.target.value as CrfVisibilityRule["op"],
                            },
                          })
                        }
                        className={cn(builderInputClass, "text-xs")}
                      >
                        <option value="eq">es igual a</option>
                        <option value="neq">es distinto de</option>
                        <option value="gt">mayor que (&gt;)</option>
                        <option value="gte">mayor o igual (&gt;=)</option>
                        <option value="lt">menor que (&lt;)</option>
                        <option value="lte">menor o igual (&lt;=)</option>
                        <option value="not_empty">no está vacío</option>
                        <option value="empty">está vacío</option>
                      </select>
                      {activeField.visible_when.op !== "empty" &&
                        activeField.visible_when.op !== "not_empty" && (
                          <input
                            type="text"
                            value={String(activeField.visible_when.value ?? "")}
                            data-testid="field-branching-value"
                            onChange={(e) =>
                              updateField(selectedIdx, {
                                visible_when: {
                                  ...activeField.visible_when!,
                                  value: e.target.value,
                                },
                              })
                            }
                            placeholder="Ej: Sí, 1, Basal…"
                            className={cn(builderInputClass, "text-xs")}
                          />
                        )}
                    </div>
                  )}
                </div>

                {/* Calculated Field (Numeric Only) */}
                {activeField.type === "number" && (
                  <div className="border-t border-black/[0.06] pt-3.5 space-y-2.5 dark:border-white/[0.08]">
                    <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Cálculo automático en tiempo real
                    </div>
                    <select
                      value={activeField.calculated?.kind ?? ""}
                      data-testid="field-calc-kind"
                      onChange={(e) => {
                        const kind = e.target.value as "" | CrfCalculatedRule["kind"];
                        if (!kind) {
                          updateField(selectedIdx, { calculated: null });
                          return;
                        }
                        const defaultLeft = otherNumberFields[0]?.name ?? "";
                        const defaultRight = otherNumberFields[1]?.name ?? otherNumberFields[0]?.name ?? "";
                        updateField(selectedIdx, {
                          calculated:
                            kind === "bmi"
                              ? { kind: "bmi", leftVar: defaultLeft, rightVar: defaultRight }
                              : {
                                  kind: "arithmetic",
                                  leftVar: defaultLeft,
                                  op: "/",
                                  rightType: "var",
                                  rightVar: defaultRight,
                                },
                        });
                      }}
                      className={cn(builderInputClass, "text-xs")}
                    >
                      <option value="">— Entrada manual (sin cálculo) —</option>
                      <option value="bmi">IMC automático (peso / talla²)</option>
                      <option value="arithmetic">Fórmula aritmética (+, -, *, /)</option>
                    </select>

                    {activeField.calculated && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="mb-1 block text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                              {activeField.calculated.kind === "bmi" ? "Variable peso (kg)" : "Operando A"}
                            </label>
                            <select
                              value={activeField.calculated.leftVar}
                              onChange={(e) =>
                                updateField(selectedIdx, {
                                  calculated: { ...activeField.calculated!, leftVar: e.target.value },
                                })
                              }
                              className={cn(builderInputClass, "text-xs font-mono")}
                            >
                              <option value="">Selecciona…</option>
                              {otherNumberFields.map((nf) => (
                                <option key={nf.name} value={nf.name}>
                                  {nf.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                              {activeField.calculated.kind === "bmi" ? "Variable talla (cm o m)" : "Operador"}
                            </label>
                            {activeField.calculated.kind === "bmi" ? (
                              <select
                                value={activeField.calculated.rightVar ?? ""}
                                onChange={(e) =>
                                  updateField(selectedIdx, {
                                    calculated: { ...activeField.calculated!, rightVar: e.target.value },
                                  })
                                }
                                className={cn(builderInputClass, "text-xs font-mono")}
                              >
                                <option value="">Selecciona…</option>
                                {otherNumberFields.map((nf) => (
                                  <option key={nf.name} value={nf.name}>
                                    {nf.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <select
                                value={activeField.calculated.op ?? "/"}
                                onChange={(e) =>
                                  updateField(selectedIdx, {
                                    calculated: {
                                      ...activeField.calculated!,
                                      op: e.target.value as CrfCalculatedRule["op"],
                                    },
                                  })
                                }
                                className={cn(builderInputClass, "text-xs font-mono")}
                              >
                                <option value="+">+ (Suma)</option>
                                <option value="-">- (Resta)</option>
                                <option value="*">* (Multiplicación)</option>
                                <option value="/">/ (División)</option>
                              </select>
                            )}
                          </div>
                        </div>

                        {activeField.calculated.kind === "arithmetic" && (
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={activeField.calculated.rightType ?? "var"}
                              onChange={(e) =>
                                updateField(selectedIdx, {
                                  calculated: {
                                    ...activeField.calculated!,
                                    rightType: e.target.value as "var" | "const",
                                  },
                                })
                              }
                              className={cn(builderInputClass, "text-xs")}
                            >
                              <option value="var">Operando B: variable</option>
                              <option value="const">Operando B: constante</option>
                            </select>
                            {activeField.calculated.rightType === "const" ? (
                              <input
                                type="number"
                                step="any"
                                value={activeField.calculated.rightConst ?? ""}
                                onChange={(e) =>
                                  updateField(selectedIdx, {
                                    calculated: {
                                      ...activeField.calculated!,
                                      rightConst: e.target.value === "" ? undefined : Number(e.target.value),
                                    },
                                  })
                                }
                                placeholder="Ej: 100"
                                className={cn(builderInputClass, "text-xs font-mono")}
                              />
                            ) : (
                              <select
                                value={activeField.calculated.rightVar ?? ""}
                                onChange={(e) =>
                                  updateField(selectedIdx, {
                                    calculated: { ...activeField.calculated!, rightVar: e.target.value },
                                  })
                                }
                                className={cn(builderInputClass, "text-xs font-mono")}
                              >
                                <option value="">Selecciona…</option>
                                {otherNumberFields.map((nf) => (
                                  <option key={nf.name} value={nf.name}>
                                    {nf.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Cross-Field Edit Check */}
                <div className="border-t border-black/[0.06] pt-3.5 space-y-2.5 dark:border-white/[0.08]">
                  <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Validación cruzada (Edit Check)
                  </div>
                  <select
                    value={activeField.cross_check?.otherField ?? ""}
                    data-testid="field-crosscheck-other"
                    onChange={(e) => {
                      const otherField = e.target.value;
                      if (!otherField) {
                        updateField(selectedIdx, { cross_check: null });
                        return;
                      }
                      const nextCheck: CrfCrossCheckRule = {
                        otherField,
                        op: activeField.cross_check?.op ?? ">=",
                        message: activeField.cross_check?.message ?? "",
                      };
                      updateField(selectedIdx, { cross_check: nextCheck });
                    }}
                    className={cn(builderInputClass, "text-xs")}
                  >
                    <option value="">— Sin validación cruzada —</option>
                    {otherFields.map((of) => (
                      <option key={of.name} value={of.name}>
                        Comparar frente a «{of.label}» ({of.name})
                      </option>
                    ))}
                  </select>

                  {activeField.cross_check?.otherField && (
                    <div className="space-y-2">
                      <select
                        value={activeField.cross_check.op}
                        data-testid="field-crosscheck-op"
                        onChange={(e) =>
                          updateField(selectedIdx, {
                            cross_check: {
                              ...activeField.cross_check!,
                              op: e.target.value as CrfCrossCheckRule["op"],
                            },
                          })
                        }
                        className={cn(builderInputClass, "text-xs")}
                      >
                        <option value=">=">Este campo debe ser mayor o igual (&gt;=)</option>
                        <option value=">">Este campo debe ser estrictamente mayor (&gt;)</option>
                        <option value="<=">Este campo debe ser menor o igual (&lt;=)</option>
                        <option value="<">Este campo debe ser estrictamente menor (&lt;)</option>
                        <option value="!=">Este campo debe ser distinto (!=)</option>
                      </select>
                      <input
                        type="text"
                        value={activeField.cross_check.message}
                        data-testid="field-crosscheck-msg"
                        onChange={(e) =>
                          updateField(selectedIdx, {
                            cross_check: {
                              ...activeField.cross_check!,
                              message: e.target.value,
                            },
                          })
                        }
                        placeholder="Mensaje si falla (ej: La PAS debe ser ≥ PAD)"
                        className={cn(builderInputClass, "text-xs")}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Live Preview */}
          <div className="lg:col-span-4">
            <div className="apple-card rounded-2xl border border-black/[0.06] p-5 space-y-4 dark:border-white/[0.08]">
              <div className="border-b border-black/[0.05] pb-3 dark:border-white/[0.06]">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0071E3] dark:text-[#0A84FF]">
                  Vista previa en vivo
                </div>
                <h3 className="mt-0.5 font-heading text-base font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {name}
                </h3>
              </div>
              <div className="space-y-4">
                {fields
                  .filter((f) => isCrfFieldVisible(f, previewComputed))
                  .map((f) => (
                    <FieldInput
                      key={f.name}
                      field={f}
                      value={previewComputed[f.name]}
                      onChange={(val) => setPreviewValues((prev) => ({ ...prev, [f.name]: val }))}
                    />
                  ))}
              </div>
              {previewViolations.length > 0 && (
                <div className="rounded-xl border border-rose-300/70 bg-rose-50/80 px-3 py-2 text-xs text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200">
                  {previewViolations.map((v) => (
                    <div key={`${v.field}-${v.otherField}`}>{v.message}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
