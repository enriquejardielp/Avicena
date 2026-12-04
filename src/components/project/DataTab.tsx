import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Calculator,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Columns3,
  Download,
  FileCode2,
  FilePlus2,
  Grid2x2Check,
  Lock,
  Pencil,
  PieChart,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  areCrfValuesEqual,
  CLINICAL_EDIT_REASON_PRESETS,
  computeCodebookSummary,
  validateCrfFieldValue,
} from "../../../shared/crfLogic.ts";
import { errMsg } from "../../lib/api.ts";
import { useAuth } from "../../lib/AuthContext.tsx";
import {
  addDatasetRow,
  cleanRecordInput,
  createFormFromDataset,
  deleteDataset,
  exportDatasetControlled,
  getDatasetWithRows,
  getForm,
  materializeDatasetVariable,
  updateDatasetRow,
  updateDatasetVariableLabel,
  updateDatasetVariableType,
  uploadDataset,
} from "../../lib/firestoreDb.ts";
import { buildRImportScript, downloadTextFile } from "../../lib/manuscriptExport.ts";
import { Link } from "../../lib/router.tsx";
import {
  CRF_STATUS_LABEL,
  VAR_LABEL,
  type Cell,
  type CrfRecordStatus,
  type Dataset,
  type DatasetRowItem,
  type Form,
  type Role,
  type Variable,
  type VarType,
} from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";
import { FieldInput } from "../forms/FieldInput.tsx";

const VAR_TYPES: VarType[] = ["numeric", "ordinal", "categorical", "binary", "date", "text"];

const STATUS_BADGE: Record<CrfRecordStatus, string> = {
  borrador: "bg-zinc-500/10 text-zinc-700 dark:text-zinc-300",
  completado: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  enviado: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300",
  verificado: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  bloqueado: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
};

function isMissingCell(val: unknown): boolean {
  return val === null || val === undefined || (typeof val === "string" && val.trim() === "");
}

function shouldSpanWideModalField(fieldType: string, choicesCount = 0): boolean {
  if (fieldType === "textarea" || fieldType === "checkbox") return true;
  if (fieldType === "radio" && choicesCount > 3) return true;
  return false;
}

interface DataTabProps {
  projectId: string;
  projectOwnerId: string;
  datasets: Dataset[];
  activeDatasetId: string;
  onSelectDataset: (id: string) => void;
  onDatasetsChanged: () => void;
  canEdit: boolean;
  canExport: boolean;
  myRole?: Role;
  refreshSignal?: number;
  onOpenSampleDashboard?: () => void;
}

export function DataTab({
  projectId,
  projectOwnerId,
  datasets,
  activeDatasetId,
  onSelectDataset,
  onDatasetsChanged,
  canEdit,
  canExport,
  myRole,
  refreshSignal = 0,
  onOpenSampleDashboard,
}: DataTabProps) {
  const { user } = useAuth();
  const [loadedDataset, setLoadedDataset] = useState<Dataset | null>(null);
  const [allRowItems, setAllRowItems] = useState<DatasetRowItem[]>([]);
  const [linkedForm, setLinkedForm] = useState<Form | null>(null);
  const [loading, setLoading] = useState(false);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [rowQualityFilter, setRowQualityFilter] = useState<"all" | "missing" | "drafts">("all");
  const [uploading, setUploading] = useState(false);
  const [creatingForm, setCreatingForm] = useState(false);
  const [uploadWarnings, setUploadWarnings] = useState<{
    identifierColumns: string[];
    piiWarnings: string[];
  } | null>(null);
  const [recentUploadInfo, setRecentUploadInfo] = useState<{ name: string; rows: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const limit = 30;

  // View mode, sorting & column visibility state
  const [dataViewMode, setDataViewMode] = useState<"table" | "codebook">("table");
  const [sortConfig, setSortConfig] = useState<{ varName: string; dir: "asc" | "desc" } | null>(null);
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(() => new Set());
  const [colsMenuOpen, setColsMenuOpen] = useState(false);
  const [colsSearch, setColsSearch] = useState("");

  // Codebook inline label editor
  const [editingLabelVar, setEditingLabelVar] = useState<string | null>(null);
  const [labelDraft, setLabelDraft] = useState("");
  const [savingLabel, setSavingLabel] = useState(false);

  // Add Row modal (for upload cohorts)
  const [addRowModalOpen, setAddRowModalOpen] = useState(false);
  const [addRowValues, setAddRowValues] = useState<Record<string, string>>({});
  const [savingNewRow, setSavingNewRow] = useState(false);

  // Persistent Compute / Recode variable modal (for upload cohorts)
  const [computeModalOpen, setComputeModalOpen] = useState(false);
  const [computeMode, setComputeMode] = useState<"arithmetic" | "bmi" | "cut_threshold" | "zscore" | "recode">("arithmetic");
  const [computeVarName, setComputeVarName] = useState("var_calculada");
  const [computeVarLabel, setComputeVarLabel] = useState("Variable calculada");
  const [computeLeftVar, setComputeLeftVar] = useState("");
  const [computeArithOp, setComputeArithOp] = useState<"+" | "-" | "*" | "/">("/");
  const [computeRightType, setComputeRightType] = useState<"var" | "const">("var");
  const [computeRightVar, setComputeRightVar] = useState("");
  const [computeRightConst, setComputeRightConst] = useState("1");
  const [computeCutOp, setComputeCutOp] = useState<">=" | ">" | "<=" | "<" | "==">(">=");
  const [computeThreshold, setComputeThreshold] = useState("65");
  const [computeRecodeMap, setComputeRecodeMap] = useState<Record<string, string>>({});
  const [computeReason, setComputeReason] = useState("");
  const [savingComputed, setSavingComputed] = useState(false);

  // Inline spreadsheet cell editing state
  const [inlineEditMode, setInlineEditMode] = useState(false);
  const [activeCell, setActiveCell] = useState<{ rowId: string; varName: string } | null>(null);
  const [activeCellDraft, setActiveCellDraft] = useState<string>("");
  const [pendingCellEdits, setPendingCellEdits] = useState<Record<string, Record<string, Cell>>>({});
  const [batchReason, setBatchReason] = useState("");
  const [savingBatch, setSavingBatch] = useState(false);

  // Full-record edit modal state
  const [editingRow, setEditingRow] = useState<DatasetRowItem | null>(null);
  const [editValues, setEditValues] = useState<Record<string, unknown>>({});
  const [originalEditValues, setOriginalEditValues] = useState<Record<string, unknown>>({});
  const [editReason, setEditReason] = useState("");
  const [modalVarSearch, setModalVarSearch] = useState("");
  const [modalFieldFilter, setModalFieldFilter] = useState<"all" | "missing" | "modified">("all");
  const [savingRow, setSavingRow] = useState(false);

  // Controlled CSV export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportReason, setExportReason] = useState("");
  const [includeIdentifiers, setIncludeIdentifiers] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastExportReport, setLastExportReport] = useState<{
    sha256: string;
    strippedColumns: string[];
    rowCount: number;
  } | null>(null);

  const canIncludeRawIdentifiers = myRole === "admin" || myRole === "coordinador";

  const selectedDatasetMeta = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? null,
    [datasets, activeDatasetId]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setOffset(0);
    }, 220);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setOffset(0);
    setSearch("");
    setDebouncedSearch("");
    setRowQualityFilter("all");
    setSortConfig(null);
    setHiddenCols(new Set());
    setColsMenuOpen(false);
    setEditingLabelVar(null);
    setEditingRow(null);
    setActiveCell(null);
    setPendingCellEdits({});
    setBatchReason("");
    setLastExportReport(null);
  }, [activeDatasetId]);

  const loadDatasetData = async () => {
    if (!selectedDatasetMeta) {
      setLoadedDataset(null);
      setAllRowItems([]);
      setLinkedForm(null);
      return;
    }
    setLoading(true);
    try {
      const [res, formRes] = await Promise.all([
        getDatasetWithRows(projectId, selectedDatasetMeta),
        selectedDatasetMeta.form_id ? getForm(projectId, selectedDatasetMeta.form_id).catch(() => null) : Promise.resolve(null),
      ]);
      setLoadedDataset(res.dataset);
      setAllRowItems(res.rowItems);
      setLinkedForm(formRes);
    } catch (err) {
      toast.error(errMsg(err, "No se pudo cargar la sábana de datos."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDatasetData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, activeDatasetId, selectedDatasetMeta?.n_rows, refreshSignal]);

  const activeDs = loadedDataset ?? selectedDatasetMeta;
  const hasCrfMetadata = allRowItems.some((it) => it.source === "crf");

  const linkedFormFieldMap = useMemo(() => {
    const map = new Map<string, Form["fields"][number]>();
    if (linkedForm) {
      for (const f of linkedForm.fields) {
        map.set(f.name, f);
      }
    }
    return map;
  }, [linkedForm]);

  const visibleVariables = useMemo(() => {
    if (!activeDs) return [];
    return activeDs.variables.filter((v) => !hiddenCols.has(v.name));
  }, [activeDs, hiddenCols]);

  const codebookSummary = useMemo(() => {
    if (!activeDs) return [];
    return computeCodebookSummary(
      activeDs.variables,
      allRowItems.map((it) => it.data)
    );
  }, [activeDs, allRowItems]);

  const filteredItems = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return allRowItems.filter((item) => {
      if (rowQualityFilter === "missing" && activeDs) {
        const hasMissing = activeDs.variables.some((v) => isMissingCell(item.data[v.name]));
        if (!hasMissing) return false;
      }
      if (rowQualityFilter === "drafts" && item.status !== "borrador") {
        return false;
      }
      if (!q) return true;
      return (
        (item.subject_pseudo_id && item.subject_pseudo_id.toLowerCase().includes(q)) ||
        Object.values(item.data).some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q))
      );
    });
  }, [allRowItems, debouncedSearch, rowQualityFilter, activeDs]);

  const sortedItems = useMemo(() => {
    if (!sortConfig) return filteredItems;
    const { varName, dir } = sortConfig;
    const varMeta = activeDs?.variables.find((v) => v.name === varName);
    const mult = dir === "asc" ? 1 : -1;
    return [...filteredItems].sort((a, b) => {
      const va = a.data[varName];
      const vb = b.data[varName];
      const emptyA = isMissingCell(va);
      const emptyB = isMissingCell(vb);
      if (emptyA && emptyB) return 0;
      if (emptyA) return 1;
      if (emptyB) return -1;

      if (varMeta?.type === "numeric" || varMeta?.type === "ordinal") {
        const na = typeof va === "number" ? va : Number(String(va).replace(",", ".").trim());
        const nb = typeof vb === "number" ? vb : Number(String(vb).replace(",", ".").trim());
        if (Number.isFinite(na) && Number.isFinite(nb)) {
          return (na - nb) * mult;
        }
      }
      return String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" }) * mult;
    });
  }, [filteredItems, sortConfig, activeDs]);

  const pagedItems = useMemo(
    () => sortedItems.slice(offset, offset + limit),
    [sortedItems, offset]
  );

  const editableFilteredItems = useMemo(
    () => sortedItems.filter((it) => !(it.source === "crf" && (it.status === "verificado" || it.status === "bloqueado"))),
    [sortedItems]
  );

  const pendingStats = useMemo(() => {
    const rowIds = Object.keys(pendingCellEdits);
    let cells = 0;
    for (const rid of rowIds) {
      cells += Object.keys(pendingCellEdits[rid] ?? {}).length;
    }
    return { rowCount: rowIds.length, cellCount: cells };
  }, [pendingCellEdits]);

  const handleFileUpload = async (file: File) => {
    if (!user) return;
    setUploading(true);
    setUploadWarnings(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || "");
          const idx = res.indexOf(",");
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(new Error("Error al leer el archivo local."));
        reader.readAsDataURL(file);
      });

      const created = await uploadDataset(projectId, projectOwnerId, file.name, base64, user);
      const idCols = created.identifier_columns ?? [];
      const piiWarns = created.pii_warnings ?? [];
      if (idCols.length > 0 || piiWarns.length > 0) {
        setUploadWarnings({ identifierColumns: idCols, piiWarnings: piiWarns });
        toast.warning(
          "Aviso de privacidad: se detectaron posibles columnas o valores identificativos en el archivo importado."
        );
      }

      if (created.auto_form) {
        toast.success(
          `Base «${created.name}» importada (${created.n_rows} registros) y formulario CRF creado automáticamente.`
        );
      } else {
        toast.success(`Base «${created.name}» importada (${created.n_rows} registros).`);
      }
      setRecentUploadInfo({ name: created.name, rows: created.n_rows });
      onDatasetsChanged();
      onSelectDataset(created.id);
    } catch (err) {
      toast.error(errMsg(err, "No se pudo importar el archivo CSV/Excel."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleCreateFormFromDataset = async () => {
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    setCreatingForm(true);
    try {
      const form = await createFormFromDataset(projectId, projectOwnerId, targetDs, user);
      toast.success(`Formulario CRF «${form.name}» creado y vinculado a esta base.`);
      onDatasetsChanged();
      await loadDatasetData();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo generar el formulario desde la base."));
    } finally {
      setCreatingForm(false);
    }
  };

  const handleChangeVarType = async (varName: string, newType: VarType) => {
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    try {
      const updated = await updateDatasetVariableType(projectId, targetDs, varName, newType, user);
      setLoadedDataset(updated);
      toast.success(`Variable «${varName}» actualizada a ${VAR_LABEL[newType]}.`);
      onDatasetsChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo cambiar el tipo de variable."));
    }
  };

  const handleSaveVarLabel = async (varName: string) => {
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    if (!labelDraft.trim()) {
      toast.error("La etiqueta no puede quedar vacía.");
      return;
    }
    setSavingLabel(true);
    try {
      const updated = await updateDatasetVariableLabel(projectId, targetDs, varName, labelDraft.trim(), user);
      setLoadedDataset(updated);
      setEditingLabelVar(null);
      toast.success(`Etiqueta de «${varName}» actualizada.`);
      onDatasetsChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo actualizar la etiqueta."));
    } finally {
      setSavingLabel(false);
    }
  };

  const toggleSortColumn = (varName: string) => {
    setSortConfig((prev) => {
      if (!prev || prev.varName !== varName) return { varName, dir: "asc" };
      if (prev.dir === "asc") return { varName, dir: "desc" };
      return null;
    });
    setOffset(0);
  };

  const openAddRowModal = () => {
    if (!activeDs) return;
    const init: Record<string, string> = {};
    for (const v of activeDs.variables) init[v.name] = "";
    setAddRowValues(init);
    setAddRowModalOpen(true);
  };

  const handleSaveNewRow = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    setSavingNewRow(true);
    try {
      const newData: Record<string, Cell> = {};
      for (const v of targetDs.variables) {
        const raw = (addRowValues[v.name] ?? "").trim();
        if (!raw) {
          newData[v.name] = null;
        } else if (v.type === "numeric") {
          const num = Number(raw.replace(",", "."));
          if (!Number.isFinite(num)) {
            throw new Error(`La variable «${v.name}» requiere un número válido.`);
          }
          newData[v.name] = Math.round(num * 10000) / 10000;
        } else if (v.type === "binary" && (raw === "0" || raw === "1")) {
          newData[v.name] = Number(raw);
        } else if (v.type === "ordinal" && /^-?\d+([.,]\d+)?$/.test(raw)) {
          const num = Number(raw.replace(",", "."));
          newData[v.name] = Number.isFinite(num) ? Math.round(num * 10000) / 10000 : raw;
        } else {
          newData[v.name] = raw;
        }
      }
      await addDatasetRow(projectId, targetDs, newData, user);
      toast.success("Nuevo registro añadido y auditado correctamente.");
      setAddRowModalOpen(false);
      await loadDatasetData();
      onDatasetsChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo añadir el registro."));
    } finally {
      setSavingNewRow(false);
    }
  };

  const openComputeModal = () => {
    if (!activeDs) return;
    const numVars = activeDs.variables.filter((v) => v.type === "numeric" || v.type === "ordinal");
    const firstVar = numVars[0]?.name || activeDs.variables[0]?.name || "";
    const secondVar = numVars[1]?.name || firstVar;
    setComputeMode("arithmetic");
    setComputeVarName("var_calculada");
    setComputeVarLabel("Variable calculada");
    setComputeLeftVar(firstVar);
    setComputeRightVar(secondVar);
    setComputeRightType("var");
    setComputeRightConst("1");
    setComputeThreshold("65");
    setComputeReason("");
    setComputeRecodeMap({});
    setComputeModalOpen(true);
  };

  const computeDistinctSourceLevels = useMemo(() => {
    if (!computeLeftVar) return [];
    const vals = new Set<string>();
    for (const row of allRowItems) {
      const v = row.data[computeLeftVar];
      if (!isMissingCell(v)) vals.add(String(v).trim());
    }
    return Array.from(vals).slice(0, 25);
  }, [allRowItems, computeLeftVar]);

  const handleMaterializeVariable = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    const cleanName = computeVarName.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(cleanName)) {
      toast.error("El nombre técnico debe empezar por letra y usar solo letras, números o guion bajo (_).");
      return;
    }
    if (allRowItems.some((it) => it.source === "crf")) {
      toast.error("Esta base contiene registros CRF; crea columnas derivadas en Bioestadística o en el editor CRF.");
      return;
    }
    const reasonText = computeReason.trim() || `Cálculo de variable ${cleanName} (${computeMode})`;

    const parseNumCell = (val: unknown): number | null => {
      if (isMissingCell(val)) return null;
      const n = typeof val === "number" ? val : Number(String(val).replace(",", ".").trim());
      return Number.isFinite(n) ? n : null;
    };

    let values: Cell[] = [];
    let inferredType: VarType = "numeric";

    if (computeMode === "arithmetic") {
      const cNum = Number(computeRightConst.replace(",", "."));
      values = allRowItems.map((it) => {
        const a = parseNumCell(it.data[computeLeftVar]);
        const b = computeRightType === "const" ? cNum : parseNumCell(it.data[computeRightVar]);
        if (a === null || b === null || !Number.isFinite(b)) return null;
        if (computeArithOp === "/" && b === 0) return null;
        const raw =
          computeArithOp === "+" ? a + b : computeArithOp === "-" ? a - b : computeArithOp === "*" ? a * b : a / b;
        return Number.isFinite(raw) ? Math.round(raw * 10000) / 10000 : null;
      });
    } else if (computeMode === "bmi") {
      values = allRowItems.map((it) => {
        const w = parseNumCell(it.data[computeLeftVar]);
        const hRaw = parseNumCell(it.data[computeRightVar]);
        if (w === null || hRaw === null || hRaw <= 0) return null;
        const hMeters = hRaw > 3 ? hRaw / 100 : hRaw;
        return Math.round((w / (hMeters * hMeters)) * 100) / 100;
      });
    } else if (computeMode === "zscore") {
      const nums = allRowItems.map((it) => parseNumCell(it.data[computeLeftVar])).filter((n): n is number => n !== null);
      if (nums.length < 2) {
        toast.error("Se necesitan al menos 2 valores numéricos válidos para tipificar (z-score).");
        return;
      }
      const mean = nums.reduce((s, x) => s + x, 0) / nums.length;
      const sd = Math.sqrt(nums.reduce((s, x) => s + (x - mean) ** 2, 0) / (nums.length - 1));
      if (!Number.isFinite(sd) || sd === 0) {
        toast.error("La desviación estándar de la variable origen es 0.");
        return;
      }
      values = allRowItems.map((it) => {
        const x = parseNumCell(it.data[computeLeftVar]);
        return x === null ? null : Math.round(((x - mean) / sd) * 10000) / 10000;
      });
    } else if (computeMode === "cut_threshold") {
      inferredType = "binary";
      const thrNum = Number(computeThreshold.replace(",", "."));
      values = allRowItems.map((it) => {
        const raw = it.data[computeLeftVar];
        if (isMissingCell(raw)) return null;
        const num = parseNumCell(raw);
        let ok = false;
        if (num !== null && Number.isFinite(thrNum)) {
          ok =
            computeCutOp === ">="
              ? num >= thrNum
              : computeCutOp === ">"
                ? num > thrNum
                : computeCutOp === "<="
                  ? num <= thrNum
                  : computeCutOp === "<"
                    ? num < thrNum
                    : num === thrNum;
        } else {
          ok = String(raw).trim() === computeThreshold.trim();
        }
        return ok ? "Sí" : "No";
      });
    } else {
      inferredType = "categorical";
      values = allRowItems.map((it) => {
        const raw = it.data[computeLeftVar];
        if (isMissingCell(raw)) return null;
        const key = String(raw).trim();
        const mapped = computeRecodeMap[key];
        return mapped !== undefined && mapped.trim() !== "" ? mapped.trim() : key;
      });
      const allNumeric = values.every((v) => v === null || /^-?\d+([.,]\d+)?$/.test(String(v)));
      if (allNumeric && values.some((v) => v !== null)) {
        inferredType = "numeric";
        values = values.map((v) => (v === null ? null : Number(String(v).replace(",", "."))));
      }
    }

    const newVar: Variable = {
      name: cleanName,
      label: computeVarLabel.trim() || cleanName,
      type: inferredType,
      levels: [],
    };

    setSavingComputed(true);
    try {
      const updated = await materializeDatasetVariable(projectId, targetDs, newVar, values, user, reasonText);
      setLoadedDataset(updated);
      setComputeModalOpen(false);
      toast.success(`Variable persistente «${cleanName}» guardada en la base.`);
      await loadDatasetData();
      onDatasetsChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo guardar la variable calculada."));
    } finally {
      setSavingComputed(false);
    }
  };

  const handleControlledExport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !canExport) return;
    if (exportReason.trim().length < 10) {
      toast.error("Indica el motivo clínico o analítico de la exportación (mínimo 10 caracteres).");
      return;
    }
    setExporting(true);
    try {
      const res = await exportDatasetControlled(
        projectId,
        targetDs,
        allRowItems.map((it) => it.data),
        exportReason.trim(),
        canIncludeRawIdentifiers ? includeIdentifiers : false
      );
      const blob = new Blob([res.csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setLastExportReport({
        sha256: res.sha256,
        strippedColumns: res.strippedColumns,
        rowCount: res.rowCount,
      });
      setExportModalOpen(false);
      setExportReason("");
      setIncludeIdentifiers(false);
      toast.success(`Exportación auditada (${res.rowCount} filas · SHA-256 ${res.sha256.slice(0, 12)}…).`);
    } catch (err) {
      toast.error(errMsg(err, "No se pudo completar la exportación controlada."));
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteDataset = async () => {
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user) return;
    try {
      await deleteDataset(projectId, targetDs, user);
      toast.success(`Base «${targetDs.name}» eliminada.`);
      onDatasetsChanged();
    } catch (err) {
      toast.error(errMsg(err, "No se pudo eliminar la base de datos."));
    }
  };

  // --- Inline spreadsheet cell editing handlers ---
  const startInlineCell = (item: DatasetRowItem, varName: string) => {
    if (!canEdit) return;
    if (item.source === "crf" && (item.status === "verificado" || item.status === "bloqueado")) {
      toast.error(`Registro en estado «${CRF_STATUS_LABEL[item.status]}»: requiere reapertura previa desde el CRF.`);
      return;
    }
    const staged = pendingCellEdits[item.row_id]?.[varName];
    const current = staged !== undefined ? staged : item.data[varName];
    setActiveCell({ rowId: item.row_id, varName });
    setActiveCellDraft(current === null || current === undefined ? "" : String(current));
  };

  const commitInlineCell = (
    item: DatasetRowItem,
    varName: string,
    rawDraft: string,
    advance?: "nextCol" | "nextRow"
  ) => {
    if (!activeDs) return;
    const varMeta = activeDs.variables.find((v) => v.name === varName);
    const crfField = linkedFormFieldMap.get(varName);
    let parsed: Cell;

    const trimmed = rawDraft.trim();
    if (trimmed === "") {
      if (crfField?.required && !crfField.calculated) {
        toast.error(`La variable obligatoria «${crfField.label}» no puede quedar vacía.`);
        return;
      }
      parsed = null;
    } else if ((crfField?.type === "number" || varMeta?.type === "numeric") && !crfField?.calculated) {
      const num = Number(trimmed.replace(",", "."));
      if (!Number.isFinite(num)) {
        toast.error(`«${varName}» requiere un número válido.`);
        return;
      }
      if (crfField) {
        const rangeErr = validateCrfFieldValue(crfField, num);
        if (rangeErr) {
          toast.error(`${crfField.label}: ${rangeErr}`);
          return;
        }
      }
      parsed = Math.round(num * 10000) / 10000;
    } else if (crfField?.type === "yesno" || varMeta?.type === "binary") {
      if (trimmed === "0" || trimmed === "1") parsed = Number(trimmed);
      else parsed = trimmed;
    } else if (varMeta?.type === "ordinal" && /^-?\d+([.,]\d+)?$/.test(trimmed)) {
      const num = Number(trimmed.replace(",", "."));
      parsed = Number.isFinite(num) ? Math.round(num * 10000) / 10000 : trimmed;
    } else {
      parsed = trimmed;
    }

    const originalVal = item.data[varName] ?? null;
    setPendingCellEdits((prev) => {
      const next = { ...prev };
      const rowPatch = { ...(next[item.row_id] ?? {}) };
      if (areCrfValuesEqual(originalVal, parsed)) {
        delete rowPatch[varName];
      } else {
        rowPatch[varName] = parsed;
      }
      if (Object.keys(rowPatch).length === 0) {
        delete next[item.row_id];
      } else {
        next[item.row_id] = rowPatch;
      }
      return next;
    });

    if (advance === "nextCol") {
      const colIdx = visibleVariables.findIndex((v) => v.name === varName);
      if (colIdx >= 0 && colIdx < visibleVariables.length - 1) {
        const nextVar = visibleVariables[colIdx + 1].name;
        startInlineCell(item, nextVar);
        return;
      }
    } else if (advance === "nextRow") {
      const rowIdx = pagedItems.findIndex((r) => r.row_id === item.row_id);
      if (rowIdx >= 0 && rowIdx < pagedItems.length - 1) {
        const nextItem = pagedItems[rowIdx + 1];
        const nextLocked = nextItem.source === "crf" && (nextItem.status === "verificado" || nextItem.status === "bloqueado");
        if (!nextLocked) {
          startInlineCell(nextItem, varName);
          return;
        }
      }
    }
    setActiveCell(null);
  };

  const handleSaveBatchInlineEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!targetDs || !user || pendingStats.rowCount === 0) return;
    if (batchReason.trim().length < 5) {
      toast.error("Indica un motivo de modificación (mínimo 5 caracteres) para guardar el lote.");
      return;
    }

    setSavingBatch(true);
    const succeededIds: string[] = [];
    try {
      for (const [rowId, patch] of Object.entries(pendingCellEdits)) {
        const rowItem = allRowItems.find((it) => it.row_id === rowId);
        if (!rowItem) continue;
        const mergedRaw: Record<string, unknown> = { ...rowItem.data, ...patch };
        const cleaned: Record<string, Cell> = linkedForm
          ? cleanRecordInput(linkedForm.fields, mergedRaw)
          : { ...rowItem.data, ...patch };
        await updateDatasetRow(projectId, targetDs, rowItem, cleaned, user, batchReason.trim());
        succeededIds.push(rowId);
      }
      toast.success(
        `${pendingStats.cellCount} ${pendingStats.cellCount === 1 ? "celda guardada" : "celdas guardadas"} en ${succeededIds.length} ${succeededIds.length === 1 ? "registro" : "registros"} con auditoría.`
      );
      setPendingCellEdits({});
      setBatchReason("");
      setActiveCell(null);
      await loadDatasetData();
      onDatasetsChanged();
    } catch (err) {
      if (succeededIds.length > 0) {
        setPendingCellEdits((prev) => {
          const next = { ...prev };
          for (const rid of succeededIds) delete next[rid];
          return next;
        });
        await loadDatasetData();
        onDatasetsChanged();
      }
      toast.error(errMsg(err, "No se pudieron guardar los cambios en lote."));
    } finally {
      setSavingBatch(false);
    }
  };

  // --- Full-record modal handlers ---
  const openEditModal = (item: DatasetRowItem) => {
    if (item.source === "crf" && (item.status === "verificado" || item.status === "bloqueado")) {
      toast.error(
        `El registro está en estado «${CRF_STATUS_LABEL[item.status]}». Un Coordinador o IP debe reabrirlo primero desde el CRF.`
      );
      return;
    }
    const stagedPatch = pendingCellEdits[item.row_id] ?? {};
    setEditingRow(item);
    setEditReason("");
    setModalVarSearch("");
    setModalFieldFilter("all");
    const initial: Record<string, unknown> = {};
    const mergedInitial: Record<string, unknown> = {};
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (linkedForm) {
      for (const field of linkedForm.fields) {
        const val = item.data[field.name];
        const stagedVal = stagedPatch[field.name];
        const normalizeVal = (rawVal: unknown) =>
          field.type === "checkbox" && typeof rawVal === "string"
            ? rawVal.split(",").map((s) => s.trim()).filter(Boolean)
            : (rawVal ?? "");
        initial[field.name] = normalizeVal(val);
        mergedInitial[field.name] = stagedVal !== undefined ? normalizeVal(stagedVal) : initial[field.name];
      }
    } else if (targetDs) {
      for (const v of targetDs.variables) {
        initial[v.name] = item.data[v.name] ?? "";
        mergedInitial[v.name] = stagedPatch[v.name] !== undefined ? (stagedPatch[v.name] ?? "") : initial[v.name];
      }
    }
    setOriginalEditValues(initial);
    setEditValues(mergedInitial);
  };

  const modalModifiedKeys = useMemo(() => {
    if (!editingRow || !activeDs) return [];
    const keys = linkedForm ? linkedForm.fields.map((f) => f.name) : activeDs.variables.map((v) => v.name);
    return keys.filter((k) => !areCrfValuesEqual(originalEditValues[k], editValues[k]));
  }, [editingRow, activeDs, linkedForm, originalEditValues, editValues]);

  const currentModalEditableIdx = editingRow
    ? editableFilteredItems.findIndex((it) => it.row_id === editingRow.row_id)
    : -1;

  const saveModalRowEdit = async (options?: { moveToNext?: boolean }) => {
    const targetDs = loadedDataset ?? selectedDatasetMeta;
    if (!editingRow || !targetDs || !user) return;
    if (editReason.trim().length < 5) {
      toast.error("Indica un motivo de modificación (mínimo 5 caracteres) para el historial.");
      return;
    }
    setSavingRow(true);
    try {
      let cleaned: Record<string, Cell>;
      if (linkedForm) {
        cleaned = cleanRecordInput(linkedForm.fields, editValues);
      } else {
        cleaned = {};
        for (const v of targetDs.variables) {
          const raw = editValues[v.name];
          if (raw === null || raw === undefined || String(raw).trim() === "") {
            cleaned[v.name] = null;
          } else if (v.type === "numeric") {
            const num = Number(String(raw).replace(",", "."));
            if (!Number.isFinite(num)) {
              throw new Error(`La variable «${v.name}» requiere un valor numérico válido.`);
            }
            cleaned[v.name] = Math.round(num * 10000) / 10000;
          } else if (v.type === "binary") {
            const s = String(raw).trim();
            if (s === "0" || s === "1") cleaned[v.name] = Number(s);
            else cleaned[v.name] = s;
          } else if (v.type === "ordinal") {
            const s = String(raw).trim();
            const num = Number(s.replace(",", "."));
            cleaned[v.name] = Number.isFinite(num) && /^-?\d+([.,]\d+)?$/.test(s) ? num : s;
          } else {
            cleaned[v.name] = String(raw).trim();
          }
        }
      }

      const nextRowCandidate =
        options?.moveToNext &&
        currentModalEditableIdx >= 0 &&
        currentModalEditableIdx < editableFilteredItems.length - 1
          ? editableFilteredItems[currentModalEditableIdx + 1]
          : null;

      await updateDatasetRow(projectId, targetDs, editingRow, cleaned, user, editReason.trim());
      setPendingCellEdits((prev) => {
        if (!prev[editingRow.row_id]) return prev;
        const next = { ...prev };
        delete next[editingRow.row_id];
        return next;
      });
      toast.success("Registro actualizado con trazabilidad de versión y auditoría.");
      await loadDatasetData();
      onDatasetsChanged();

      if (nextRowCandidate) {
        openEditModal(nextRowCandidate);
      } else {
        setEditingRow(null);
        setEditReason("");
      }
    } catch (err) {
      toast.error(errMsg(err, "No se pudo guardar la edición del registro."));
    } finally {
      setSavingRow(false);
    }
  };

  const handleSaveRowEdit = (e: React.FormEvent) => {
    e.preventDefault();
    void saveModalRowEdit();
  };

  return (
    <div className="space-y-5">
      <div className="apple-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.06] p-4 dark:border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-3">
          {datasets.length > 0 && (
            <select
              aria-label="Seleccionar base de datos"
              value={activeDatasetId}
              onChange={(e) => onSelectDataset(e.target.value)}
              className="rounded-xl border border-black/[0.08] bg-white/75 px-3.5 py-2 text-sm font-medium text-[#1D1D1F] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:focus:border-[#0A84FF] dark:focus:ring-[#0A84FF]/15"
              data-testid="dataset-selector"
            >
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} (N={d.n_rows})
                </option>
              ))}
            </select>
          )}

          {activeDs && (
            <div className="inline-flex rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
              <button
                type="button"
                onClick={() => setDataViewMode("table")}
                data-testid="data-view-table-btn"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap",
                  dataViewMode === "table"
                    ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                    : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                )}
              >
                <Table2 className="h-3.5 w-3.5" />
                Sábana de datos
              </button>
              <button
                type="button"
                onClick={() => setDataViewMode("codebook")}
                data-testid="data-view-codebook-btn"
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap",
                  dataViewMode === "codebook"
                    ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                    : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                )}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Diccionario y calidad
              </button>
            </div>
          )}

          {dataViewMode === "table" && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filtrar registros…"
                  className="w-48 sm:w-56 rounded-xl border border-black/[0.08] bg-white/75 py-2 pl-9 pr-3 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition focus:border-[#0071E3] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0071E3]/10 dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7] dark:placeholder:text-[#6E6E73] dark:focus:border-[#0A84FF] dark:focus:ring-[#0A84FF]/15"
                  data-testid="dataset-search"
                />
              </div>

              {activeDs && allRowItems.length > 0 && (
                <div className="inline-flex rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.07]">
                  {(
                    [
                      { id: "all", label: "Todos" },
                      { id: "missing", label: "Con perdidos" },
                      ...(hasCrfMetadata ? [{ id: "drafts", label: "Borradores" } as const] : []),
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setRowQualityFilter(tab.id);
                        setOffset(0);
                      }}
                      className={cn(
                        "rounded-lg px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap",
                        rowQualityFilter === tab.id
                          ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                          : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                      )}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}

              {activeDs && activeDs.variables.length > 0 && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setColsMenuOpen((v) => !v)}
                    data-testid="columns-selector-btn"
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-2 text-xs font-medium transition-colors",
                      hiddenCols.size > 0
                        ? "border-[#0071E3]/40 bg-[#0071E3]/[0.08] text-[#0071E3] dark:border-[#0A84FF]/45 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
                        : "border-black/[0.08] bg-white/75 text-[#1D1D1F] hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                    )}
                  >
                    <Columns3 className="h-3.5 w-3.5" />
                    Columnas ({visibleVariables.length}/{activeDs.variables.length})
                  </button>

                  {colsMenuOpen && (
                    <div className="absolute left-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-2xl border border-black/[0.08] bg-white/95 p-3 shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#1C1C1E]/95">
                      <div className="flex items-center justify-between gap-2 pb-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                          Columnas visibles
                        </span>
                        <button
                          type="button"
                          onClick={() => setColsMenuOpen(false)}
                          className="rounded p-0.5 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={colsSearch}
                        onChange={(e) => setColsSearch(e.target.value)}
                        placeholder="Buscar columna…"
                        className="mb-2 w-full rounded-lg border border-black/[0.08] bg-[#F5F5F7] px-2.5 py-1.5 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#14161D] dark:text-white"
                      />
                      <div className="mb-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setHiddenCols(new Set())}
                          className="rounded-md bg-black/[0.05] px-2 py-1 text-[11px] font-medium text-[#1D1D1F] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
                        >
                          Mostrar todas
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const emptyVars = activeDs.variables
                              .filter((v) => allRowItems.every((r) => isMissingCell(r.data[v.name])))
                              .map((v) => v.name);
                            setHiddenCols(new Set(emptyVars));
                            toast.info(`${emptyVars.length} columnas 100% vacías ocultadas.`);
                          }}
                          className="rounded-md bg-black/[0.05] px-2 py-1 text-[11px] font-medium text-[#1D1D1F] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
                        >
                          Ocultar vacías
                        </button>
                      </div>
                      <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                        {activeDs.variables
                          .filter(
                            (v) =>
                              !colsSearch.trim() ||
                              v.name.toLowerCase().includes(colsSearch.toLowerCase()) ||
                              (v.label && v.label.toLowerCase().includes(colsSearch.toLowerCase()))
                          )
                          .map((v) => {
                            const checked = !hiddenCols.has(v.name);
                            return (
                              <label
                                key={v.name}
                                className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    setHiddenCols((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(v.name)) next.delete(v.name);
                                      else next.add(v.name);
                                      return next;
                                    });
                                  }}
                                  className="h-3.5 w-3.5 rounded text-[#0071E3]"
                                />
                                <span className="truncate font-mono text-[11px] text-[#1D1D1F] dark:text-[#F5F5F7]">
                                  {v.name}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFileUpload(f);
            }}
            data-testid="upload-file-input"
          />

          {canEdit && activeDs && allRowItems.length > 0 && dataViewMode === "table" && (
            <button
              type="button"
              onClick={() => {
                setInlineEditMode((v) => !v);
                setActiveCell(null);
              }}
              aria-pressed={inlineEditMode}
              className={cn(
                "inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors",
                inlineEditMode
                  ? "border-[#0071E3] bg-[#0071E3] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]"
                  : "border-black/[0.08] bg-white/75 text-[#1D1D1F] hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
              )}
              title="Permite editar cualquier celda directamente dentro de la tabla con un clic"
            >
              <Grid2x2Check className="h-3.5 w-3.5" />
              {inlineEditMode ? "Edición directa activa" : "Edición en tabla"}
            </button>
          )}

          {canEdit && activeDs && activeDs.source === "upload" && (
            <button
              type="button"
              onClick={openAddRowModal}
              data-testid="add-row-btn"
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-black/[0.08] bg-white/75 px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
            >
              <Plus className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
              Añadir fila
            </button>
          )}

          {canEdit && activeDs && activeDs.source === "upload" && !hasCrfMetadata && allRowItems.length > 0 && (
            <button
              type="button"
              onClick={openComputeModal}
              data-testid="compute-var-btn"
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-black/[0.08] bg-white/75 px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
            >
              <Calculator className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
              Calcular / Recodificar
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-[#0071E3] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
              data-testid="upload-dataset-btn"
            >
              <Upload className="h-3.5 w-3.5" />
              {uploading ? "Importando…" : "Importar CSV / Excel"}
            </button>
          )}

          {activeDs?.form_id && (
            <Link
              to={`/proyectos/${projectId}/formularios/${activeDs.form_id}/capturar`}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-600"
              data-testid="capture-linked-form-btn"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              Capturar paciente (CRF)
            </Link>
          )}

          {canEdit && activeDs && !activeDs.form_id && (
            <button
              type="button"
              disabled={creatingForm}
              onClick={() => void handleCreateFormFromDataset()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#0071E3]/30 bg-[#0071E3]/[0.08] px-3.5 py-2 text-xs font-medium text-[#0071E3] transition-colors hover:bg-[#0071E3]/[0.14] disabled:opacity-60 dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/[0.12] dark:text-[#0A84FF]"
              data-testid="generate-form-from-dataset-btn"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              {creatingForm ? "Generando CRF…" : "Crear formulario CRF"}
            </button>
          )}

          {activeDs && onOpenSampleDashboard && (
            <button
              type="button"
              onClick={onOpenSampleDashboard}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[#0071E3]/30 bg-[#0071E3]/[0.08] px-3.5 py-2 text-xs font-medium text-[#0071E3] transition-colors hover:bg-[#0071E3]/[0.14] dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/[0.12] dark:text-[#0A84FF]"
              data-testid="open-sample-dashboard-btn"
            >
              <PieChart className="h-3.5 w-3.5" />
              Descripción de la muestra
            </button>
          )}

          {activeDs && canExport && (
            <>
              <button
                type="button"
                onClick={() => {
                  const csvName = `${activeDs.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "cohorte"}.csv`;
                  const rCode = buildRImportScript(activeDs, csvName);
                  downloadTextFile(
                    rCode,
                    `cargar_${activeDs.name.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "datos"}.R`,
                    "text/plain;charset=utf-8"
                  );
                  toast.success("Script reproducible en R (.R) descargado.");
                }}
                data-testid="export-r-script-btn"
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-black/[0.08] bg-white/75 px-3 py-2 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                title="Descargar script de lectura y tipado de factores en R"
              >
                <FileCode2 className="h-3.5 w-3.5 text-[#6E6E73] dark:text-[#98989D]" />
                Script R (.R)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportReason("");
                  setIncludeIdentifiers(false);
                  setExportModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-black/[0.08] bg-white/75 px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                data-testid="export-csv-btn"
              >
                <Download className="h-3.5 w-3.5 text-[#6E6E73] dark:text-[#98989D]" />
                Exportar CSV controlado
              </button>
            </>
          )}

          {canEdit && activeDs && !activeDs.form_id && (
            <button
              type="button"
              onClick={() => void handleDeleteDataset()}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-rose-200/80 bg-white/75 px-3 py-2 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:border-rose-500/30 dark:bg-white/[0.06] dark:text-rose-400 dark:hover:bg-rose-950/30"
              data-testid="delete-dataset-btn"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Eliminar
            </button>
          )}
        </div>
      </div>

      {/* Pending Inline Edits Batch Save Bar */}
      {pendingStats.cellCount > 0 && (
        <form
          onSubmit={handleSaveBatchInlineEdits}
          className="apple-card sticky top-16 z-30 flex flex-col gap-3 rounded-2xl border border-[#0071E3]/40 bg-[#0071E3]/[0.08] p-4 shadow-lg backdrop-blur-2xl dark:border-[#0A84FF]/45 dark:bg-[#0A84FF]/[0.14]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[#1D1D1F] dark:text-white">
              <strong className="font-semibold">
                {pendingStats.cellCount} {pendingStats.cellCount === 1 ? "celda modificada" : "celdas modificadas"}
              </strong>{" "}
              en <strong className="font-mono">{pendingStats.rowCount}</strong>{" "}
              {pendingStats.rowCount === 1 ? "registro" : "registros"} (pendientes de firma y auditoría)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CLINICAL_EDIT_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setBatchReason(preset)}
                  className={cn(
                    "rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                    batchReason.trim() === preset
                      ? "border-[#0071E3] bg-[#0071E3] text-white dark:border-[#0A84FF] dark:bg-[#0A84FF]"
                      : "border-black/[0.08] bg-white/75 text-[#1D1D1F] hover:bg-white dark:border-white/[0.14] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
                  )}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              required
              minLength={5}
              value={batchReason}
              onChange={(e) => setBatchReason(e.target.value)}
              placeholder="Motivo obligatorio para registrar las ediciones en Audit Trail (mín. 5 car.)…"
              className="flex-1 min-w-[240px] rounded-xl border border-black/[0.1] bg-white/85 px-3.5 py-2 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.15] dark:bg-[#1C1C1E] dark:text-white"
            />
            <button
              type="button"
              disabled={savingBatch}
              onClick={() => {
                setPendingCellEdits({});
                setBatchReason("");
                setActiveCell(null);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-black/[0.1] bg-white/80 px-3.5 py-2 text-xs font-medium text-[#1D1D1F] hover:bg-white dark:border-white/[0.14] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
            >
              <X className="h-3.5 w-3.5" />
              Descartar
            </button>
            <button
              type="submit"
              disabled={savingBatch || batchReason.trim().length < 5}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0077ED] disabled:opacity-55 dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
            >
              <Save className="h-3.5 w-3.5" />
              {savingBatch ? "Guardando lote…" : `Guardar ${pendingStats.cellCount} cambio(s)`}
            </button>
          </div>
        </form>
      )}

      {/* Ready-to-view Sample Dashboard Notification */}
      {recentUploadInfo && onOpenSampleDashboard && (
        <div
          data-testid="sample-dashboard-ready-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0071E3]/25 bg-[#0071E3]/[0.06] px-4 py-3 text-xs text-[#1D1D1F] dark:border-[#0A84FF]/35 dark:bg-[#0A84FF]/10 dark:text-[#F5F5F7]"
        >
          <div className="flex items-center gap-2.5">
            <PieChart className="h-4 w-4 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" />
            <span>
              Panel <strong>Descripción de la muestra</strong> generado automáticamente para{" "}
              <strong>{recentUploadInfo.name}</strong> ({recentUploadInfo.rows} registros) y sincronizado en tiempo real.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenSampleDashboard}
              className="inline-flex items-center gap-1 rounded-full bg-[#0071E3] px-3.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:bg-[#0077ED] dark:bg-[#0A84FF]"
            >
              Ver gráficos de la muestra
            </button>
            <button
              type="button"
              onClick={() => setRecentUploadInfo(null)}
              className="text-[11px] font-medium text-[#6E6E73] hover:underline dark:text-[#98989D]"
            >
              Ocultar
            </button>
          </div>
        </div>
      )}

      {/* Upload Privacy / PII Warning Banner */}
      {uploadWarnings && (
        <div
          data-testid="upload-pii-warning-banner"
          className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-1">
              <div className="font-semibold">
                Alerta RGPD al importar: posibles identificadores directos detectados en el archivo
              </div>
              {uploadWarnings.identifierColumns.length > 0 && (
                <div>
                  Columnas posiblemente identificativas:{" "}
                  <span className="font-mono font-medium">{uploadWarnings.identifierColumns.join(", ")}</span> (se excluirán automáticamente de exportaciones pseudonimizadas).
                </div>
              )}
              {uploadWarnings.piiWarnings.length > 0 && (
                <div>
                  Categorías detectadas en celdas: <strong>{uploadWarnings.piiWarnings.join(", ")}</strong>. Traslada las identidades civiles a <strong>Pseudonimización y consentimientos</strong>.
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setUploadWarnings(null)}
            className="text-[11px] font-medium underline hover:no-underline"
          >
            Cerrar aviso
          </button>
        </div>
      )}

      {/* Controlled Export Checksum Confirmation Banner */}
      {lastExportReport && (
        <div
          data-testid="export-checksum-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>
              Exportación auditada ({lastExportReport.rowCount} filas) · SHA-256:{" "}
              <code className="font-mono font-semibold">{lastExportReport.sha256}</code>
              {lastExportReport.strippedColumns.length > 0 && (
                <>
                  {" · "}Columnas identificativas suprimidas:{" "}
                  <span className="font-mono">{lastExportReport.strippedColumns.join(", ")}</span>
                </>
              )}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setLastExportReport(null)}
            className="text-[11px] font-medium underline"
          >
            Ocultar
          </button>
        </div>
      )}

      {!activeDs ? (
        <div className="apple-card rounded-3xl border border-dashed border-black/[0.12] p-14 text-center dark:border-white/[0.12]">
          <p className="text-sm font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
            Este estudio todavía no tiene bases de datos cargadas.
          </p>
          <p className="mt-1.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
            Importa un archivo CSV o Excel (.xlsx) para crear la base y su formulario CRF, o diseña un formulario desde cero.
          </p>
        </div>
      ) : dataViewMode === "codebook" ? (
        <div className="apple-card overflow-hidden rounded-2xl border border-black/[0.06] dark:border-white/[0.08]" data-testid="codebook-view">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.05] px-5 py-3.5 text-xs dark:border-white/[0.06]">
            <div>
              <h3 className="font-heading text-sm font-semibold text-[#1D1D1F] dark:text-white">
                Libro de códigos y auditoría de calidad · {activeDs.name}
              </h3>
              <p className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                {activeDs.variables.length} variables · {allRowItems.length} registros ·{" "}
                {codebookSummary.filter((s) => s.missingCount > 0).length} variables con valores perdidos ·{" "}
                {codebookSummary.filter((s) => s.outlierCount > 0).length} con atípicos (IQR 1.5×)
              </p>
            </div>
            {canEdit && (
              <span className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                Haz clic en el lápiz junto a la etiqueta o cambia el tipo analítico directamente.
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] bg-white/60 text-left text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#98989D]">
                  <th className="px-4 py-3">Variable</th>
                  <th className="px-4 py-3">Etiqueta clínica</th>
                  <th className="px-4 py-3">Medida</th>
                  <th className="px-4 py-3">Completitud</th>
                  <th className="px-4 py-3">Resumen descriptivo y rango</th>
                  <th className="px-4 py-3 text-right">Calidad</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {codebookSummary.map((item) => {
                  const pctComplete = item.totalRows > 0 ? Math.round((item.validCount / item.totalRows) * 1000) / 10 : 100;
                  const isEditingThisLabel = editingLabelVar === item.name;
                  return (
                    <tr key={item.name} className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]">
                      <td className="px-4 py-3 align-top font-mono font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        <div>{item.name}</div>
                        {hiddenCols.has(item.name) && (
                          <span className="mt-1 inline-block text-[10px] font-normal text-[#86868B]">
                            Oculta en tabla
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top max-w-[260px]">
                        {isEditingThisLabel ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              value={labelDraft}
                              onChange={(e) => setLabelDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void handleSaveVarLabel(item.name);
                                if (e.key === "Escape") setEditingLabelVar(null);
                              }}
                              className="w-full rounded-lg border border-[#0071E3] bg-white px-2 py-1 text-xs text-[#1D1D1F] focus:outline-none dark:border-[#0A84FF] dark:bg-[#1C1C1E] dark:text-white"
                            />
                            <button
                              type="button"
                              disabled={savingLabel}
                              onClick={() => void handleSaveVarLabel(item.name)}
                              className="rounded-md bg-[#0071E3] p-1 text-white dark:bg-[#0A84FF]"
                            >
                              <Check className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLabelVar(null)}
                              className="rounded-md p-1 text-[#86868B] hover:bg-black/[0.06]"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="group flex items-start gap-1.5 text-[#424245] dark:text-[#D1D1D6]">
                            <span>{item.label}</span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingLabelVar(item.name);
                                  setLabelDraft(item.label);
                                }}
                                className="opacity-0 transition-opacity group-hover:opacity-100 text-[#0071E3] dark:text-[#0A84FF]"
                                title="Editar etiqueta clínica"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        {canEdit ? (
                          <select
                            aria-label={`Tipo de variable ${item.name}`}
                            value={item.type}
                            onChange={(e) => void handleChangeVarType(item.name, e.target.value as VarType)}
                            className="rounded-lg border border-black/[0.08] bg-white/80 px-2 py-1 text-[11px] font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#D1D1D6]"
                          >
                            {VAR_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {VAR_LABEL[t]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span>{VAR_LABEL[item.type]}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top min-w-[160px]">
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                          <span className="text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {item.validCount}/{item.totalRows} ({pctComplete}%)
                          </span>
                          {item.missingCount > 0 && (
                            <span className="text-amber-700 dark:text-amber-300">
                              {item.missingCount} NA ({item.missingPct}%)
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              pctComplete >= 95
                                ? "bg-emerald-500"
                                : pctComplete >= 75
                                  ? "bg-amber-500"
                                  : "bg-rose-500"
                            )}
                            style={{ width: `${Math.min(100, pctComplete)}%` }}
                          />
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top max-w-[360px]">
                        <div className="font-mono text-[11.5px] tabular-nums text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {item.summaryText}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                          Rango/niveles: <span className="font-mono">{item.rangeText}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap space-y-1">
                        {item.outlierCount > 0 && (
                          <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            {item.outlierCount} atípico(s) IQR
                          </div>
                        )}
                        {item.missingCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setRowQualityFilter("missing");
                              setDataViewMode("table");
                              setOffset(0);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white/75 px-2.5 py-1 text-[11px] font-medium text-[#1D1D1F] hover:border-[#0071E3] hover:text-[#0071E3] dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                          >
                            Filtrar perdidos
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="apple-card overflow-hidden rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.05] px-5 py-3 text-xs text-[#6E6E73] dark:border-white/[0.06] dark:text-[#98989D]">
            <span>
              Mostrando{" "}
              <strong className="font-mono tabular-nums font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                {sortedItems.length
                  ? `${Math.min(sortedItems.length, offset + 1)}–${Math.min(sortedItems.length, offset + pagedItems.length)}`
                  : "0"}
              </strong>{" "}
              de <strong className="font-mono tabular-nums font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">{sortedItems.length}</strong> registros ·{" "}
              <strong className="font-mono tabular-nums font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">{visibleVariables.length}</strong>/{activeDs.variables.length} variables
              {sortConfig && (
                <>
                  {" · "}Orden:{" "}
                  <span className="font-mono text-[#0071E3] dark:text-[#0A84FF]">
                    {sortConfig.varName} ({sortConfig.dir === "asc" ? "↑" : "↓"})
                  </span>
                </>
              )}
              {linkedForm && (
                <>
                  {" · "}
                  <Link
                    to={`/proyectos/${projectId}/formularios/${linkedForm.id}/editar`}
                    className="font-medium text-[#0071E3] hover:underline dark:text-[#0A84FF]"
                  >
                    Formulario CRF: {linkedForm.name}
                  </Link>
                </>
              )}
            </span>
            <span>
              {canEdit
                ? inlineEditMode
                  ? "Haz clic en cualquier celda para editar directamente · Enter confirma · Tab avanza"
                  : "Doble clic en cualquier celda para editar en línea o pulsa Editar para abrir la ficha completa"
                : "Vista de solo lectura"}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] bg-white/60 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <th className="sticky left-0 z-10 bg-white/85 px-3.5 py-3 text-left font-mono text-[11px] font-medium text-[#86868B] backdrop-blur-md dark:bg-[#161820]/90">
                    #
                  </th>
                  {hasCrfMetadata && (
                    <>
                      <th className="px-3.5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                        Sujeto
                      </th>
                      <th className="px-3.5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                        Estado CRF
                      </th>
                    </>
                  )}
                  {canEdit && (
                    <th className="px-3.5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-[#6E6E73] dark:text-[#98989D]">
                      Ficha
                    </th>
                  )}
                  {visibleVariables.map((v) => {
                    const isSorted = sortConfig?.varName === v.name;
                    return (
                      <th key={v.name} className="min-w-[144px] px-3.5 py-3 text-left align-top">
                        <button
                          type="button"
                          onClick={() => toggleSortColumn(v.name)}
                          className="group flex w-full items-center justify-between gap-1 text-left font-mono text-xs font-semibold text-[#1D1D1F] hover:text-[#0071E3] dark:text-[#F5F5F7] dark:hover:text-[#0A84FF]"
                          title={`Ordenar por ${v.name}`}
                        >
                          <span className="truncate">{v.name}</span>
                          {isSorted ? (
                            sortConfig.dir === "asc" ? (
                              <ArrowUp className="h-3 w-3 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" />
                            ) : (
                              <ArrowDown className="h-3 w-3 shrink-0 text-[#0071E3] dark:text-[#0A84FF]" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
                          )}
                        </button>
                        {v.label && (
                          <div className="truncate text-[11px] font-normal text-[#6E6E73] dark:text-[#98989D]">{v.label}</div>
                        )}
                        <div className="mt-1.5">
                          {canEdit ? (
                            <select
                              aria-label={`Tipo de variable ${v.name}`}
                              value={v.type}
                              onChange={(e) => void handleChangeVarType(v.name, e.target.value as VarType)}
                              className="rounded-lg border border-black/[0.08] bg-white/80 px-2 py-0.5 text-[11px] font-medium text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#D1D1D6]"
                              data-testid={`vartype-${v.name}`}
                            >
                              {VAR_TYPES.map((t) => (
                                <option key={t} value={t}>
                                  {VAR_LABEL[t]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[11px] font-normal text-[#6E6E73] dark:text-[#98989D]">{VAR_LABEL[v.type]}</span>
                          )}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                {loading && !allRowItems.length ? (
                  <tr>
                    <td
                      colSpan={visibleVariables.length + (canEdit ? 2 : 1) + (hasCrfMetadata ? 2 : 0)}
                      className="px-4 py-12 text-center text-[#6E6E73] dark:text-[#98989D]"
                    >
                      Cargando matriz de datos…
                    </td>
                  </tr>
                ) : !pagedItems.length ? (
                  <tr>
                    <td
                      colSpan={visibleVariables.length + (canEdit ? 2 : 1) + (hasCrfMetadata ? 2 : 0)}
                      className="px-4 py-12 text-center text-[#6E6E73] dark:text-[#98989D]"
                    >
                      No hay registros que coincidan con el filtro.
                    </td>
                  </tr>
                ) : (
                  pagedItems.map((item, idx) => {
                    const isLockedCrf =
                      item.source === "crf" && (item.status === "verificado" || item.status === "bloqueado");
                    const rowPending = pendingCellEdits[item.row_id];
                    return (
                      <tr
                        key={item.row_id}
                        className={cn(
                          "transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]",
                          rowPending && "bg-[#0071E3]/[0.03] dark:bg-[#0A84FF]/[0.06]"
                        )}
                      >
                        <td className="sticky left-0 z-10 bg-white/80 px-3.5 py-2.5 font-mono tabular-nums text-[#86868B] backdrop-blur-md dark:bg-[#14161D]/85">
                          {offset + idx + 1}
                        </td>
                        {hasCrfMetadata && (
                          <>
                            <td className="px-3.5 py-2.5 whitespace-nowrap font-mono text-[11px] text-[#424245] dark:text-[#D1D1D6]">
                              {item.subject_pseudo_id || "—"}
                            </td>
                            <td className="px-3.5 py-2.5 whitespace-nowrap">
                              {item.status ? (
                                <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[item.status]}`}>
                                  {CRF_STATUS_LABEL[item.status]}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                          </>
                        )}
                        {canEdit && (
                          <td className="px-3.5 py-2.5 whitespace-nowrap">
                            {isLockedCrf ? (
                              <span
                                title="Registro verificado/bloqueado. Requiere reapertura controlada desde el CRF."
                                className="inline-flex items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50/70 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                              >
                                <Lock className="h-3 w-3" />
                                Bloqueado
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                data-testid={`edit-row-btn-${offset + idx}`}
                                className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-white/75 px-2.5 py-1 text-[11px] font-medium text-[#1D1D1F] transition-colors hover:border-[#0071E3] hover:text-[#0071E3] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:border-[#0A84FF] dark:hover:text-[#0A84FF]"
                              >
                                <Pencil className="h-3 w-3" />
                                Editar
                              </button>
                            )}
                          </td>
                        )}
                        {visibleVariables.map((v) => {
                          const hasStaged = Boolean(rowPending && Object.prototype.hasOwnProperty.call(rowPending, v.name));
                          const val = hasStaged ? rowPending![v.name] : item.data[v.name];
                          const isMissing = val === null || val === undefined || val === "";
                          const isNum = v.type === "numeric" && typeof val === "number";
                          const isCellEditing = activeCell?.rowId === item.row_id && activeCell?.varName === v.name;
                          const crfField = linkedFormFieldMap.get(v.name);
                          const isCalculated = Boolean(crfField?.calculated);
                          const editableCell = canEdit && !isLockedCrf && !isCalculated;

                          const choiceList =
                            crfField && (crfField.type === "select" || crfField.type === "radio")
                              ? crfField.choices
                              : (v.type === "categorical" || v.type === "binary" || v.type === "ordinal") &&
                                  v.levels.length > 0 &&
                                  v.levels.length <= 15
                                ? v.levels
                                : null;

                          if (isCellEditing && editableCell) {
                            return (
                              <td key={v.name} className="px-2 py-1.5 whitespace-nowrap">
                                <div className="flex items-center gap-1">
                                  {choiceList ? (
                                    <select
                                      autoFocus
                                      value={activeCellDraft}
                                      onChange={(e) => {
                                        setActiveCellDraft(e.target.value);
                                        commitInlineCell(item, v.name, e.target.value);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") setActiveCell(null);
                                        if (e.key === "Tab") {
                                          e.preventDefault();
                                          commitInlineCell(item, v.name, activeCellDraft, "nextCol");
                                        }
                                      }}
                                      className="w-full min-w-[115px] rounded-lg border border-[#0071E3] bg-white px-2 py-1 text-xs text-[#1D1D1F] focus:outline-none dark:border-[#0A84FF] dark:bg-[#1C1C1E] dark:text-white"
                                    >
                                      <option value="">(Perdido)</option>
                                      {choiceList.map((lv) => (
                                        <option key={lv} value={lv}>
                                          {lv}
                                        </option>
                                      ))}
                                    </select>
                                  ) : crfField?.type === "yesno" ? (
                                    <select
                                      autoFocus
                                      value={activeCellDraft}
                                      onChange={(e) => {
                                        setActiveCellDraft(e.target.value);
                                        commitInlineCell(item, v.name, e.target.value);
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape") setActiveCell(null);
                                        if (e.key === "Tab") {
                                          e.preventDefault();
                                          commitInlineCell(item, v.name, activeCellDraft, "nextCol");
                                        }
                                      }}
                                      className="w-full min-w-[100px] rounded-lg border border-[#0071E3] bg-white px-2 py-1 text-xs text-[#1D1D1F] focus:outline-none dark:border-[#0A84FF] dark:bg-[#1C1C1E] dark:text-white"
                                    >
                                      <option value="">(Perdido)</option>
                                      <option value="1">Sí (1)</option>
                                      <option value="0">No (0)</option>
                                    </select>
                                  ) : (
                                    <input
                                      autoFocus
                                      type={v.type === "numeric" ? "number" : v.type === "date" ? "date" : "text"}
                                      step="any"
                                      value={activeCellDraft}
                                      onChange={(e) => setActiveCellDraft(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                          e.preventDefault();
                                          commitInlineCell(item, v.name, activeCellDraft, "nextRow");
                                        } else if (e.key === "Tab") {
                                          e.preventDefault();
                                          commitInlineCell(item, v.name, activeCellDraft, "nextCol");
                                        } else if (e.key === "Escape") {
                                          setActiveCell(null);
                                        }
                                      }}
                                      className="w-full min-w-[110px] rounded-lg border border-[#0071E3] bg-white px-2 py-1 font-mono text-xs text-[#1D1D1F] focus:outline-none dark:border-[#0A84FF] dark:bg-[#1C1C1E] dark:text-white"
                                    />
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => commitInlineCell(item, v.name, activeCellDraft)}
                                    className="rounded-md bg-[#0071E3] p-1 text-white hover:bg-[#0077ED] dark:bg-[#0A84FF]"
                                    title="Confirmar celda (Enter)"
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveCell(null)}
                                    className="rounded-md p-1 text-[#86868B] hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                                    title="Cancelar (Esc)"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              </td>
                            );
                          }

                          return (
                            <td
                              key={v.name}
                              onClick={() => {
                                if (inlineEditMode && editableCell) {
                                  startInlineCell(item, v.name);
                                }
                              }}
                              onDoubleClick={() => {
                                if (editableCell) {
                                  startInlineCell(item, v.name);
                                }
                              }}
                              title={
                                hasStaged
                                  ? `Modificado · Original: ${String(item.data[v.name] ?? "vacío")} → Nuevo: ${String(val ?? "vacío")}`
                                  : editableCell
                                    ? inlineEditMode
                                      ? "Clic para editar celda"
                                      : "Doble clic para editar celda"
                                    : undefined
                              }
                              className={cn(
                                "group relative px-3.5 py-2.5 whitespace-nowrap transition-colors",
                                isNum ? "font-mono tabular-nums text-[#1D1D1F] dark:text-[#F5F5F7]" : "text-[#424245] dark:text-[#D1D1D6]",
                                editableCell && (inlineEditMode ? "cursor-pointer hover:bg-[#0071E3]/[0.07] dark:hover:bg-[#0A84FF]/[0.12]" : "cursor-text hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"),
                                hasStaged && "bg-[#0071E3]/[0.08] font-semibold text-[#0071E3] ring-1 ring-inset ring-[#0071E3]/30 dark:bg-[#0A84FF]/[0.15] dark:text-[#0A84FF] dark:ring-[#0A84FF]/40"
                              )}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span>
                                  {isMissing ? (
                                    <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                      — Perdido
                                    </span>
                                  ) : (
                                    String(val)
                                  )}
                                </span>
                                {hasStaged ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setPendingCellEdits((prev) => {
                                        const next = { ...prev };
                                        const rowPatch = { ...(next[item.row_id] ?? {}) };
                                        delete rowPatch[v.name];
                                        if (Object.keys(rowPatch).length === 0) delete next[item.row_id];
                                        else next[item.row_id] = rowPatch;
                                        return next;
                                      });
                                    }}
                                    className="rounded p-0.5 text-[#6E6E73] hover:bg-black/[0.08] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.15]"
                                    title="Deshacer edición de esta celda"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                ) : (
                                  editableCell && (
                                    <Pencil className="h-3 w-3 opacity-0 text-[#0071E3] transition-opacity group-hover:opacity-65 dark:text-[#0A84FF]" />
                                  )
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {sortedItems.length > limit && (
            <div className="flex items-center justify-between border-t border-black/[0.05] px-5 py-3 dark:border-white/[0.06]">
              <button
                type="button"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - limit))}
                className="rounded-full border border-black/[0.08] bg-white/75 px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-40 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
              >
                Anterior
              </button>
              <span className="font-mono text-xs tabular-nums text-[#6E6E73] dark:text-[#98989D]">
                Página {Math.floor(offset / limit) + 1} de {Math.ceil(sortedItems.length / limit)}
              </span>
              <button
                type="button"
                disabled={offset + limit >= sortedItems.length}
                onClick={() => setOffset(offset + limit)}
                className="rounded-full border border-black/[0.08] bg-white/75 px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-40 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
              >
                Siguiente
              </button>
            </div>
          )}
        </div>
      )}

      {/* Controlled Export Modal */}
      {exportModalOpen && activeDs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md">
          <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-white/60 bg-white/82 shadow-2xl backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.12] dark:bg-[#14161D]/82">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="font-heading text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Exportación controlada · {activeDs.name}
                </h3>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  Validada en servidor, auditada y con suma SHA-256 ({allRowItems.length} filas).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#86868B] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                aria-label="Cerrar modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleControlledExport} className="p-6 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#424245] dark:text-[#D1D1D6]">
                  Motivo de la exportación (mínimo 10 caracteres, queda registrado en Audit Trail) *
                </label>
                <textarea
                  rows={3}
                  required
                  minLength={10}
                  value={exportReason}
                  onChange={(e) => setExportReason(e.target.value)}
                  placeholder="Ej: Análisis intermedio para comité de ética del estudio cohorte 2026"
                  data-testid="export-reason-input"
                  className="w-full rounded-xl border border-transparent bg-[#F5F5F7] px-3.5 py-2.5 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.08] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                />
              </div>

              <label className="flex items-start gap-2.5 rounded-xl border border-black/[0.06] bg-[#F5F5F7]/70 p-3 text-xs dark:border-white/[0.08] dark:bg-[#1C1C1E]/70">
                <input
                  type="checkbox"
                  disabled={!canIncludeRawIdentifiers}
                  checked={canIncludeRawIdentifiers ? includeIdentifiers : false}
                  onChange={(e) => setIncludeIdentifiers(e.target.checked)}
                  data-testid="export-include-ids-checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-black/20 text-[#0071E3]"
                />
                <div>
                  <div className="font-medium text-[#1D1D1F] dark:text-white">
                    Incluir columnas posiblemente identificativas (por defecto se eliminan)
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    {canIncludeRawIdentifiers
                      ? "Desactivado por defecto para minimizar riesgo RGPD. Actívalo solo si está estrictamente justificado."
                      : "Solo el Investigador Principal (Admin) o Coordinador pueden incluir columnas identificativas."}
                  </p>
                </div>
              </label>

              {allRowItems.length > 500 && !canIncludeRawIdentifiers && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  Esta cohorte supera las 500 filas. Las exportaciones masivas (&gt;500 filas) están restringidas al Investigador Principal o Coordinador.
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  className="rounded-full border border-black/[0.08] px-4 py-2 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.12] dark:text-[#F5F5F7]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={exporting || exportReason.trim().length < 10}
                  data-testid="confirm-export-csv-btn"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-medium text-white hover:bg-[#0077ED] disabled:opacity-60"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exporting ? "Generando CSV…" : "Descargar CSV auditado"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Enhanced Wide Row Edit Modal with Prev/Next, Variable Search, Live Diff & Reason Presets */}
      {editingRow && activeDs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white/85 shadow-2xl backdrop-blur-2xl backdrop-saturate-150 dark:border-white/[0.12] dark:bg-[#14161D]/86">
            {/* Modal Header with Prev/Next Record Navigation */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
              <div className="min-w-0">
                <h3 className="font-heading text-base font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Editar registro #{editingRow.seq + 1}
                  {editingRow.subject_pseudo_id ? ` · ${editingRow.subject_pseudo_id}` : ""} · {activeDs.name}
                </h3>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  {linkedForm
                    ? "Validación clínica de rangos CRF activada."
                    : "Modifica los valores y guarda con motivo trazado."}{" "}
                  {modalModifiedKeys.length > 0 && (
                    <span className="font-semibold text-[#0071E3] dark:text-[#0A84FF]">
                      · {modalModifiedKeys.length} {modalModifiedKeys.length === 1 ? "cambio pendiente" : "cambios pendientes"}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {editableFilteredItems.length > 1 && (
                  <div className="inline-flex items-center rounded-xl border border-black/[0.08] bg-white/70 p-0.5 dark:border-white/[0.12] dark:bg-white/[0.06]">
                    <button
                      type="button"
                      disabled={savingRow || currentModalEditableIdx <= 0}
                      onClick={() => openEditModal(editableFilteredItems[currentModalEditableIdx - 1])}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#F5F5F7] dark:hover:bg-white/[0.08]"
                      title="Registro anterior"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      Anterior
                    </button>
                    <span className="px-2 font-mono text-[11px] tabular-nums text-[#6E6E73] dark:text-[#98989D]">
                      {currentModalEditableIdx + 1}/{editableFilteredItems.length}
                    </span>
                    <button
                      type="button"
                      disabled={savingRow || currentModalEditableIdx < 0 || currentModalEditableIdx >= editableFilteredItems.length - 1}
                      onClick={() => openEditModal(editableFilteredItems[currentModalEditableIdx + 1])}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#1D1D1F] hover:bg-black/[0.05] disabled:opacity-40 dark:text-[#F5F5F7] dark:hover:bg-white/[0.08]"
                      title="Siguiente registro"
                    >
                      Siguiente
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#86868B] transition hover:bg-black/[0.05] hover:text-[#1D1D1F] dark:hover:bg-white/[0.08] dark:hover:text-white"
                  aria-label="Cerrar modal"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Modal Toolbar: Variable Search & Missing/Modified Quick Filter */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.05] bg-black/[0.02] px-6 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
                <input
                  type="text"
                  value={modalVarSearch}
                  onChange={(e) => setModalVarSearch(e.target.value)}
                  placeholder="Buscar variable…"
                  className="w-full rounded-xl border border-black/[0.08] bg-white/75 py-1.5 pl-8 pr-7 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                />
                {modalVarSearch && (
                  <button
                    type="button"
                    onClick={() => setModalVarSearch("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#86868B] hover:text-[#1D1D1F]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <div className="inline-flex rounded-xl bg-black/[0.045] p-0.5 dark:bg-white/[0.07]">
                {(
                  [
                    { id: "all", label: "Todas" },
                    { id: "missing", label: "Solo perdidos" },
                    { id: "modified", label: `Modificados (${modalModifiedKeys.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setModalFieldFilter(tab.id)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-[11px] font-medium transition-all whitespace-nowrap",
                      modalFieldFilter === tab.id
                        ? "bg-white text-[#1D1D1F] shadow-2xs dark:bg-[#2C2C2E] dark:text-white"
                        : "text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-white"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleSaveRowEdit} className="flex flex-1 flex-col overflow-hidden">
              {/* Scrollable 2-Column Fields Area */}
              <div className="flex-1 overflow-y-auto p-6">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {linkedForm
                    ? linkedForm.fields
                        .filter((field) => {
                          const q = modalVarSearch.trim().toLowerCase();
                          if (
                            q &&
                            !field.name.toLowerCase().includes(q) &&
                            !field.label.toLowerCase().includes(q)
                          ) {
                            return false;
                          }
                          if (modalFieldFilter === "missing" && !isMissingCell(editValues[field.name])) {
                            return false;
                          }
                          if (
                            modalFieldFilter === "modified" &&
                            areCrfValuesEqual(originalEditValues[field.name], editValues[field.name])
                          ) {
                            return false;
                          }
                          return true;
                        })
                        .map((field) => {
                          const prevVal = originalEditValues[field.name];
                          const currVal = editValues[field.name];
                          const isMod = !field.calculated && !areCrfValuesEqual(prevVal, currVal);
                          return (
                            <div
                              key={field.name}
                              className={shouldSpanWideModalField(field.type, field.choices.length) ? "md:col-span-2" : ""}
                            >
                              <FieldInput
                                field={field}
                                value={currVal}
                                modified={isMod}
                                previousValue={isMod ? prevVal : undefined}
                                onResetValue={
                                  isMod
                                    ? () => setEditValues((prev) => ({ ...prev, [field.name]: prevVal }))
                                    : undefined
                                }
                                onChange={(val) => setEditValues((prev) => ({ ...prev, [field.name]: val }))}
                                disabled={savingRow}
                              />
                            </div>
                          );
                        })
                    : activeDs.variables
                        .filter((v) => {
                          const q = modalVarSearch.trim().toLowerCase();
                          if (
                            q &&
                            !v.name.toLowerCase().includes(q) &&
                            !(v.label && v.label.toLowerCase().includes(q))
                          ) {
                            return false;
                          }
                          if (modalFieldFilter === "missing" && !isMissingCell(editValues[v.name])) {
                            return false;
                          }
                          if (
                            modalFieldFilter === "modified" &&
                            areCrfValuesEqual(originalEditValues[v.name], editValues[v.name])
                          ) {
                            return false;
                          }
                          return true;
                        })
                        .map((v) => {
                          const val = editValues[v.name];
                          const prevVal = originalEditValues[v.name];
                          const isMod = !areCrfValuesEqual(prevVal, val);
                          const modalInputClass = cn(
                            "w-full rounded-xl border px-3.5 py-2.5 text-sm text-[#1D1D1F] transition focus:outline-none focus:ring-4 dark:text-[#F5F5F7]",
                            isMod
                              ? "border-[#0071E3]/50 bg-white/85 focus:border-[#0071E3] focus:ring-[#0071E3]/15 dark:border-[#0A84FF]/50 dark:bg-white/[0.08]"
                              : "border-black/[0.08] bg-white/65 focus:border-[#0071E3] focus:bg-white focus:ring-[#0071E3]/10 dark:border-white/[0.1] dark:bg-white/[0.05] dark:focus:border-[#0A84FF] dark:focus:bg-[#1C1C1E] dark:focus:ring-[#0A84FF]/15"
                          );
                          return (
                            <div
                              key={v.name}
                              className={cn(
                                "space-y-1.5 rounded-2xl transition-colors",
                                isMod && "bg-[#0071E3]/[0.04] p-3 ring-1 ring-[#0071E3]/20 dark:bg-[#0A84FF]/[0.07] dark:ring-[#0A84FF]/25"
                              )}
                            >
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <label className="font-mono text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                                  {v.label || v.name}
                                </label>
                                <div className="flex items-center gap-2">
                                  {isMod && (
                                    <>
                                      <span className="text-[11px] text-[#0071E3] dark:text-[#0A84FF]">
                                        Antes: <strong className="font-mono">{String(prevVal || "vacío")}</strong>
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setEditValues((prev) => ({ ...prev, [v.name]: prevVal }))}
                                        className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-[#6E6E73] hover:bg-black/[0.06] dark:text-[#98989D]"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                        Revertir
                                      </button>
                                    </>
                                  )}
                                  <span className="text-[11px] text-[#86868B]">{VAR_LABEL[v.type]}</span>
                                </div>
                              </div>
                              {v.type === "numeric" ? (
                                <input
                                  type="number"
                                  step="any"
                                  value={val === null || val === undefined ? "" : String(val)}
                                  onChange={(e) => setEditValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                                  className={`${modalInputClass} font-mono tabular-nums`}
                                />
                              ) : v.type === "date" ? (
                                <input
                                  type="date"
                                  value={val === null || val === undefined ? "" : String(val)}
                                  onChange={(e) => setEditValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                                  className={`${modalInputClass} font-mono`}
                                />
                              ) : (v.type === "categorical" || v.type === "binary" || v.type === "ordinal") &&
                                v.levels.length > 0 &&
                                v.levels.length <= 15 ? (
                                <select
                                  value={val === null || val === undefined ? "" : String(val)}
                                  onChange={(e) => setEditValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                                  className={modalInputClass}
                                >
                                  <option value="">(Perdido / vacío)</option>
                                  {v.levels.map((lv) => (
                                    <option key={lv} value={lv}>
                                      {lv}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  value={val === null || val === undefined ? "" : String(val)}
                                  onChange={(e) => setEditValues((prev) => ({ ...prev, [v.name]: e.target.value }))}
                                  className={modalInputClass}
                                />
                              )}
                            </div>
                          );
                        })}
                </div>
              </div>

              {/* Sticky Modal Footer: Reason Presets + Save */}
              <div className="border-t border-black/[0.06] bg-white/75 px-6 py-4 space-y-3 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#14161D]/80">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Motivo de modificación (obligatorio, mín. 5 caracteres) *
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {CLINICAL_EDIT_REASON_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setEditReason(preset)}
                          className={cn(
                            "rounded-lg border px-2 py-0.5 text-[11px] font-medium transition-colors",
                            editReason.trim() === preset
                              ? "border-[#0071E3] bg-[#0071E3]/10 text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]"
                              : "border-black/[0.08] bg-white/70 text-[#424245] hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#D1D1D6]"
                          )}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    required
                    minLength={5}
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="Ej: Corrección tras revisión con fuente primaria clínica"
                    data-testid="edit-row-reason-input"
                    className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3.5 py-2 text-xs text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#0071E3] focus:bg-white focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    {modalModifiedKeys.length > 0
                      ? `${modalModifiedKeys.length} ${modalModifiedKeys.length === 1 ? "variable modificada" : "variables modificadas"}`
                      : "Sin cambios respecto al valor guardado"}
                  </span>

                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingRow(null)}
                      className="rounded-full border border-black/[0.08] bg-white/80 px-4 py-2 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.12] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
                    >
                      Cancelar
                    </button>
                    {currentModalEditableIdx >= 0 && currentModalEditableIdx < editableFilteredItems.length - 1 && (
                      <button
                        type="button"
                        disabled={savingRow || editReason.trim().length < 5}
                        onClick={() => void saveModalRowEdit({ moveToNext: true })}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#0071E3]/35 bg-[#0071E3]/[0.08] px-4 py-2 text-xs font-medium text-[#0071E3] transition hover:bg-[#0071E3]/15 disabled:opacity-50 dark:border-[#0A84FF]/40 dark:bg-[#0A84FF]/15 dark:text-[#0A84FF]"
                      >
                        Guardar y siguiente
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={savingRow || editReason.trim().length < 5}
                      data-testid="save-row-edit-btn"
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF] dark:hover:bg-[#1E8EFF]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingRow ? "Guardando…" : "Guardar cambios"}
                    </button>
                  </div>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add New Row Modal (for uploaded cohorts) */}
      {addRowModalOpen && activeDs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md">
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white/88 shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#14161D]/90">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="font-heading text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Añadir registro manual · {activeDs.name}
                </h3>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  El nuevo registro se incorporará a la cohorte con trazabilidad en el historial de auditoría.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddRowModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#86868B] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveNewRow} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {activeDs.variables.map((v) => (
                    <div key={v.name} className="space-y-1">
                      <label className="block font-mono text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {v.label || v.name}
                        <span className="ml-1.5 font-sans font-normal text-[11px] text-[#86868B]">
                          ({VAR_LABEL[v.type]})
                        </span>
                      </label>
                      {v.type === "numeric" ? (
                        <input
                          type="number"
                          step="any"
                          value={addRowValues[v.name] ?? ""}
                          onChange={(e) => setAddRowValues((p) => ({ ...p, [v.name]: e.target.value }))}
                          className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 font-mono text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                        />
                      ) : v.type === "date" ? (
                        <input
                          type="date"
                          value={addRowValues[v.name] ?? ""}
                          onChange={(e) => setAddRowValues((p) => ({ ...p, [v.name]: e.target.value }))}
                          className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 font-mono text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                        />
                      ) : (
                        <input
                          type="text"
                          value={addRowValues[v.name] ?? ""}
                          onChange={(e) => setAddRowValues((p) => ({ ...p, [v.name]: e.target.value }))}
                          placeholder={v.levels.length > 0 ? `Ej: ${v.levels.slice(0, 3).join(", ")}` : ""}
                          className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 text-sm text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-black/[0.06] bg-white/80 px-6 py-4 dark:border-white/[0.08] dark:bg-[#14161D]/85">
                <button
                  type="button"
                  onClick={() => setAddRowModalOpen(false)}
                  className="rounded-full border border-black/[0.08] px-4 py-2 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.12] dark:text-[#F5F5F7]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingNewRow}
                  data-testid="confirm-add-row-btn"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {savingNewRow ? "Añadiendo…" : "Guardar nuevo registro"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Persistent Compute / Recode Variable Modal */}
      {computeModalOpen && activeDs && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-md">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-white/88 shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#14161D]/90">
            <div className="flex items-center justify-between border-b border-black/[0.06] px-6 py-4 dark:border-white/[0.08]">
              <div>
                <h3 className="font-heading text-base font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  Calcular o recodificar variable en la base
                </h3>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  Crea o reemplaza una columna persistente sobre las {allRowItems.length} filas de {activeDs.name}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComputeModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#86868B] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleMaterializeVariable} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 space-y-4 overflow-y-auto p-6 text-xs">
                <div>
                  <label className="mb-1.5 block font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Operación de transformación
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                    {(
                      [
                        { id: "arithmetic", label: "Fórmula (+ − × ÷)" },
                        { id: "bmi", label: "IMC" },
                        { id: "cut_threshold", label: "Dicotomizar" },
                        { id: "zscore", label: "Tipificar (Z)" },
                        { id: "recode", label: "Recodificar" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setComputeMode(m.id);
                          if (m.id === "bmi") {
                            setComputeVarName("imc_calc");
                            setComputeVarLabel("IMC calculado (kg/m²)");
                          } else if (m.id === "zscore") {
                            setComputeVarName(`${computeLeftVar || "var"}_z`);
                            setComputeVarLabel(`Puntuación Z de ${computeLeftVar || "variable"}`);
                          }
                        }}
                        className={cn(
                          "rounded-xl border px-2.5 py-2 text-[11px] font-medium transition-colors",
                          computeMode === m.id
                            ? "border-[#0071E3] bg-[#0071E3]/10 text-[#0071E3] dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]"
                            : "border-black/[0.08] bg-white/70 text-[#424245] dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-[#D1D1D6]"
                        )}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-[#424245] dark:text-[#D1D1D6]">
                      Nombre técnico (slug) *
                    </label>
                    <input
                      type="text"
                      required
                      value={computeVarName}
                      onChange={(e) => setComputeVarName(e.target.value.replace(/[^a-zA-Z0-9_]/g, "_"))}
                      className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 font-mono text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-[#424245] dark:text-[#D1D1D6]">
                      Etiqueta descriptiva
                    </label>
                    <input
                      type="text"
                      value={computeVarLabel}
                      onChange={(e) => setComputeVarLabel(e.target.value)}
                      className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    />
                  </div>
                </div>

                {computeMode === "arithmetic" && (
                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-5">
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Variable A</label>
                      <select
                        value={computeLeftVar}
                        onChange={(e) => setComputeLeftVar(e.target.value)}
                        className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        {activeDs.variables.map((v) => (
                          <option key={v.name} value={v.name}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Op.</label>
                      <select
                        value={computeArithOp}
                        onChange={(e) => setComputeArithOp(e.target.value as "+" | "-" | "*" | "/")}
                        className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        <option value="/">÷</option>
                        <option value="-">−</option>
                        <option value="+">+</option>
                        <option value="*">×</option>
                      </select>
                    </div>
                    <div className="col-span-5">
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Operando B</label>
                      <div className="flex gap-1">
                        <select
                          value={computeRightType}
                          onChange={(e) => setComputeRightType(e.target.value as "var" | "const")}
                          className="w-20 rounded-xl border border-black/[0.08] bg-white/80 px-2 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                        >
                          <option value="var">Var</option>
                          <option value="const">Núm</option>
                        </select>
                        {computeRightType === "var" ? (
                          <select
                            value={computeRightVar}
                            onChange={(e) => setComputeRightVar(e.target.value)}
                            className="flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-white/80 px-2 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                          >
                            {activeDs.variables.map((v) => (
                              <option key={v.name} value={v.name}>{v.name}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="number"
                            step="any"
                            value={computeRightConst}
                            onChange={(e) => setComputeRightConst(e.target.value)}
                            className="flex-1 min-w-0 rounded-xl border border-black/[0.08] bg-white/80 px-2 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {computeMode === "bmi" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Peso (kg)</label>
                      <select
                        value={computeLeftVar}
                        onChange={(e) => setComputeLeftVar(e.target.value)}
                        className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        {activeDs.variables.map((v) => (
                          <option key={v.name} value={v.name}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Talla (cm o m)</label>
                      <select
                        value={computeRightVar}
                        onChange={(e) => setComputeRightVar(e.target.value)}
                        className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        {activeDs.variables.map((v) => (
                          <option key={v.name} value={v.name}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {computeMode === "zscore" && (
                  <div>
                    <label className="mb-1 block text-[11px] text-[#6E6E73]">Variable cuantitativa origen</label>
                    <select
                      value={computeLeftVar}
                      onChange={(e) => setComputeLeftVar(e.target.value)}
                      className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    >
                      {activeDs.variables.map((v) => (
                        <option key={v.name} value={v.name}>{v.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {computeMode === "cut_threshold" && (
                  <div className="grid grid-cols-12 gap-2">
                    <select
                      value={computeLeftVar}
                      onChange={(e) => setComputeLeftVar(e.target.value)}
                      className="col-span-5 rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    >
                      {activeDs.variables.map((v) => (
                        <option key={v.name} value={v.name}>{v.name}</option>
                      ))}
                    </select>
                    <select
                      value={computeCutOp}
                      onChange={(e) => setComputeCutOp(e.target.value as ">=" | ">" | "<=" | "<" | "==")}
                      className="col-span-3 rounded-xl border border-black/[0.08] bg-white/80 px-2 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    >
                      <option value=">=">≥</option>
                      <option value=">">&gt;</option>
                      <option value="<=">≤</option>
                      <option value="<">&lt;</option>
                      <option value="==">=</option>
                    </select>
                    <input
                      type="text"
                      value={computeThreshold}
                      onChange={(e) => setComputeThreshold(e.target.value)}
                      placeholder="Umbral (ej. 65)"
                      className="col-span-4 rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 font-mono text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                    />
                  </div>
                )}

                {computeMode === "recode" && (
                  <div className="space-y-2.5">
                    <div>
                      <label className="mb-1 block text-[11px] text-[#6E6E73]">Variable origen a recodificar</label>
                      <select
                        value={computeLeftVar}
                        onChange={(e) => {
                          setComputeLeftVar(e.target.value);
                          setComputeRecodeMap({});
                        }}
                        className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-2.5 py-2 text-xs dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                      >
                        {activeDs.variables.map((v) => (
                          <option key={v.name} value={v.name}>{v.name}</option>
                        ))}
                      </select>
                    </div>
                    <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl border border-black/[0.06] bg-[#F5F5F7]/60 p-3 dark:border-white/[0.08] dark:bg-[#1C1C1E]/60">
                      {computeDistinctSourceLevels.length === 0 ? (
                        <span className="text-[11px] text-[#86868B]">Sin niveles observados.</span>
                      ) : (
                        computeDistinctSourceLevels.map((lvl) => (
                          <div key={lvl} className="flex items-center gap-2">
                            <span className="w-1/2 truncate font-mono text-[11px] text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {lvl}
                            </span>
                            <span className="text-[#86868B]">→</span>
                            <input
                              type="text"
                              value={computeRecodeMap[lvl] ?? ""}
                              onChange={(e) => setComputeRecodeMap((p) => ({ ...p, [lvl]: e.target.value }))}
                              placeholder={`Mantener (${lvl})`}
                              className="w-1/2 rounded-lg border border-black/[0.08] bg-white px-2 py-1 text-[11px] dark:border-white/[0.1] dark:bg-[#14161D] dark:text-white"
                            />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1 block font-medium text-[#424245] dark:text-[#D1D1D6]">
                    Motivo en Audit Trail
                  </label>
                  <input
                    type="text"
                    value={computeReason}
                    onChange={(e) => setComputeReason(e.target.value)}
                    placeholder="Ej: Cálculo de índice clínico derivado para análisis principal"
                    className="w-full rounded-xl border border-black/[0.08] bg-white/80 px-3 py-2 text-xs text-[#1D1D1F] focus:border-[#0071E3] focus:outline-none dark:border-white/[0.1] dark:bg-[#1C1C1E] dark:text-white"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 border-t border-black/[0.06] bg-white/80 px-6 py-4 dark:border-white/[0.08] dark:bg-[#14161D]/85">
                <button
                  type="button"
                  onClick={() => setComputeModalOpen(false)}
                  className="rounded-full border border-black/[0.08] px-4 py-2 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.12] dark:text-[#F5F5F7]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingComputed}
                  data-testid="confirm-compute-var-btn"
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] disabled:opacity-60 dark:bg-[#0A84FF]"
                >
                  <Calculator className="h-3.5 w-3.5" />
                  {savingComputed ? "Guardando…" : "Guardar variable"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
