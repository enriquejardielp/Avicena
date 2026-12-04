import { CalendarCheck, Check, RotateCcw, X } from "lucide-react";
import { validateCrfFieldValue } from "../../../shared/crfLogic.ts";
import type { FormField } from "../../lib/types.ts";
import { cn } from "../../lib/utils.ts";

interface FieldInputProps {
  field: FormField;
  value: unknown;
  onChange: (val: unknown) => void;
  disabled?: boolean;
  aiFilled?: boolean;
  error?: string | null;
  modified?: boolean;
  previousValue?: unknown;
  onResetValue?: () => void;
}

function formatPrevDisplay(val: unknown): string {
  if (val === null || val === undefined || val === "") return "vacío";
  if (Array.isArray(val)) return val.length ? val.join(", ") : "vacío";
  return String(val);
}

export function FieldInput({
  field,
  value,
  onChange,
  disabled,
  aiFilled,
  error,
  modified,
  previousValue,
  onResetValue,
}: FieldInputProps) {
  const liveRangeError = validateCrfFieldValue(field, value);
  const effectiveError = error ?? liveRangeError;

  const isEmpty =
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);

  const numericVal =
    field.type === "number" && !isEmpty
      ? typeof value === "number"
        ? value
        : Number(String(value).replace(",", "."))
      : null;
  const isInRange =
    field.type === "number" &&
    numericVal !== null &&
    Number.isFinite(numericVal) &&
    !liveRangeError &&
    (field.min !== null || field.max !== null);

  const baseInputClass = cn(
    "w-full rounded-xl border px-3.5 py-2.5 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition focus:outline-none focus:ring-4 disabled:opacity-60 dark:text-[#F5F5F7] dark:placeholder:text-[#6E6E73]",
    effectiveError
      ? "border-rose-400/80 bg-rose-50/60 focus:border-rose-500 focus:ring-rose-500/15 dark:border-rose-500/50 dark:bg-rose-950/20 dark:focus:border-rose-400"
      : aiFilled
        ? "border-[#0071E3]/60 bg-white/85 ring-2 ring-[#0071E3]/10 focus:border-[#0071E3] focus:bg-white focus:ring-[#0071E3]/15 dark:border-[#0A84FF]/60 dark:bg-white/[0.08]"
        : modified
          ? "border-[#0071E3]/45 bg-white/80 focus:border-[#0071E3] focus:bg-white focus:ring-[#0071E3]/15 dark:border-[#0A84FF]/45 dark:bg-white/[0.07]"
          : "border-black/[0.08] bg-white/65 focus:border-[#0071E3] focus:bg-white focus:ring-[#0071E3]/10 dark:border-white/[0.1] dark:bg-white/[0.05] dark:focus:border-[#0A84FF] dark:focus:bg-[#1C1C1E] dark:focus:ring-[#0A84FF]/15"
  );

  const selectedChecks: string[] = Array.isArray(value)
    ? value.map(String)
    : typeof value === "string" && value
      ? value.split(",").map((s) => s.trim()).filter(Boolean)
      : [];

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div
      id={`crf-field-wrap-${field.name}`}
      className={cn(
        "space-y-1.5 rounded-2xl transition-colors",
        effectiveError
          ? "bg-rose-50/45 p-3 ring-1 ring-rose-300/60 dark:bg-rose-500/[0.06] dark:ring-rose-500/30"
          : aiFilled
            ? "bg-[#0071E3]/[0.05] p-3 ring-1 ring-[#0071E3]/25 dark:bg-[#0A84FF]/[0.08] dark:ring-[#0A84FF]/30"
            : modified
              ? "bg-[#0071E3]/[0.04] p-3 ring-1 ring-[#0071E3]/20 dark:bg-[#0A84FF]/[0.07] dark:ring-[#0A84FF]/25"
              : ""
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <label
            htmlFor={`field-input-${field.name}`}
            className="text-sm font-medium text-[#1D1D1F] dark:text-[#F5F5F7]"
          >
            {field.label}
            {field.required && !field.calculated && <span className="ml-1 text-rose-600 dark:text-rose-400">*</span>}
          </label>
          {field.calculated && (
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              · Calculado automáticamente
            </span>
          )}
          {aiFilled && (
            <span className="text-[11px] font-medium text-[#0071E3] dark:text-[#0A84FF]">
              · Autocompletado · Revisar
            </span>
          )}
          {field.type === "checkbox" && selectedChecks.length > 0 && (
            <span className="font-mono text-[11px] tabular-nums text-[#6E6E73] dark:text-[#98989D]">
              · {selectedChecks.length} {selectedChecks.length === 1 ? "marcada" : "marcadas"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {modified && (
            <span className="text-[11px] text-[#0071E3] dark:text-[#0A84FF]">
              Antes: <strong className="font-mono">{formatPrevDisplay(previousValue)}</strong>
            </span>
          )}
          {modified && onResetValue && !disabled && (
            <button
              type="button"
              onClick={onResetValue}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#6E6E73] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.1] dark:hover:text-white"
              title="Restaurar valor original"
            >
              <RotateCcw className="h-3 w-3" />
              Revertir
            </button>
          )}
          {!field.required && !field.calculated && !isEmpty && !disabled && (field.type === "radio" || field.type === "yesno" || field.type === "date") && (
            <button
              type="button"
              onClick={() => onChange("")}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#86868B] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:hover:bg-white/[0.1] dark:hover:text-white"
              title="Vaciar este campo"
            >
              <X className="h-3 w-3" />
              Limpiar
            </button>
          )}
          {field.unit && field.type !== "number" && (
            <span className="font-mono text-xs text-[#6E6E73] dark:text-[#98989D]">{field.unit}</span>
          )}
        </div>
      </div>

      {field.type === "text" && (
        <input
          id={`field-input-${field.name}`}
          type="text"
          value={value === null || value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={baseInputClass}
          data-testid={`field-${field.name}`}
        />
      )}

      {field.type === "textarea" && (
        <textarea
          id={`field-input-${field.name}`}
          rows={3}
          value={value === null || value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={baseInputClass}
          data-testid={`field-${field.name}`}
        />
      )}

      {field.type === "number" && (
        <div className="relative">
          <input
            id={`field-input-${field.name}`}
            type="number"
            step="any"
            min={field.min ?? undefined}
            max={field.max ?? undefined}
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(e) => onChange(e.target.value === "" ? "" : e.target.value)}
            disabled={disabled || Boolean(field.calculated)}
            readOnly={Boolean(field.calculated)}
            placeholder={field.calculated ? "Se calcula automáticamente…" : undefined}
            className={cn(baseInputClass, "font-mono tabular-nums", field.unit && "pr-16")}
            data-testid={`field-${field.name}`}
          />
          {field.unit && (
            <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-mono text-xs text-[#6E6E73] dark:text-[#98989D]">
              {field.unit}
            </span>
          )}
        </div>
      )}

      {field.type === "date" && (
        <div className="flex items-center gap-2">
          <input
            id={`field-input-${field.name}`}
            type="date"
            value={value === null || value === undefined ? "" : String(value)}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            className={cn(baseInputClass, "font-mono")}
            data-testid={`field-${field.name}`}
          />
          {!disabled && String(value ?? "") !== todayIso && (
            <button
              type="button"
              onClick={() => onChange(todayIso)}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-black/[0.08] bg-white/70 px-3 py-2.5 text-xs font-medium text-[#1D1D1F] transition-colors hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
              title="Rellenar con la fecha de hoy"
            >
              <CalendarCheck className="h-3.5 w-3.5 text-[#0071E3] dark:text-[#0A84FF]" />
              Hoy
            </button>
          )}
        </div>
      )}

      {field.type === "select" && (
        <select
          id={`field-input-${field.name}`}
          value={value === null || value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          className={baseInputClass}
          data-testid={`field-${field.name}`}
        >
          <option value="">Selecciona una opción…</option>
          {field.choices.map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>
      )}

      {field.type === "radio" && (
        <div className="flex flex-wrap gap-2 pt-0.5" role="radiogroup" data-testid={`field-${field.name}`}>
          {field.choices.map((ch) => {
            const active = String(value ?? "") === ch;
            return (
              <button
                key={ch}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => onChange(ch)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-sm font-medium transition-all whitespace-nowrap",
                  active
                    ? "border-[#0071E3] bg-[#0071E3]/10 text-[#0071E3] shadow-2xs dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]"
                    : "border-black/[0.08] bg-white/65 text-[#1D1D1F] hover:bg-white/95 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#E5E5EA] dark:hover:bg-white/[0.1]"
                )}
              >
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                {ch}
              </button>
            );
          })}
        </div>
      )}

      {field.type === "yesno" && (
        <div className="grid grid-cols-2 gap-2 pt-0.5 sm:max-w-xs" role="radiogroup" data-testid={`field-${field.name}`}>
          {[
            { label: "Sí (1)", val: 1 },
            { label: "No (0)", val: 0 },
          ].map((opt) => {
            const active = value === opt.val || String(value) === String(opt.val);
            return (
              <button
                key={opt.val}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => onChange(opt.val)}
                className={cn(
                  "inline-flex items-center justify-center gap-1.5 rounded-xl border px-4 py-2 text-sm font-medium transition-all whitespace-nowrap",
                  active
                    ? "border-[#0071E3] bg-[#0071E3]/10 text-[#0071E3] shadow-2xs dark:border-[#0A84FF] dark:bg-[#0A84FF]/20 dark:text-[#0A84FF]"
                    : "border-black/[0.08] bg-white/65 text-[#1D1D1F] hover:bg-white/95 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#E5E5EA] dark:hover:bg-white/[0.1]"
                )}
              >
                {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                {opt.label}
              </button>
            );
          })}
        </div>
      )}

      {field.type === "checkbox" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 pt-0.5" data-testid={`field-${field.name}`}>
          {field.choices.map((ch) => {
            const checked = selectedChecks.includes(ch);
            return (
              <label
                key={ch}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm transition-all",
                  checked
                    ? "border-[#0071E3]/50 bg-[#0071E3]/[0.08] text-[#1D1D1F] dark:border-[#0A84FF]/60 dark:bg-[#0A84FF]/[0.15] dark:text-white"
                    : "border-black/[0.06] bg-white/60 text-[#424245] hover:bg-white/90 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#D1D1D6] dark:hover:bg-white/[0.08]"
                )}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => {
                    const next = checked ? selectedChecks.filter((s) => s !== ch) : [...selectedChecks, ch];
                    onChange(next);
                  }}
                  className="h-4 w-4 rounded border-black/20 text-[#0071E3] focus:ring-[#0071E3] dark:border-white/20 dark:text-[#0A84FF]"
                />
                <span>{ch}</span>
              </label>
            );
          })}
        </div>
      )}

      {effectiveError ? (
        <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{effectiveError}</p>
      ) : (
        (field.help || (field.type === "number" && (field.min !== null || field.max !== null))) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73] dark:text-[#98989D]">
            <span>
              {field.help ||
                `Rango clínico válido: ${field.min !== null ? field.min : "−∞"} a ${field.max !== null ? field.max : "+∞"}${field.unit ? ` ${field.unit}` : ""}`}
            </span>
            {isInRange && (
              <span className="font-medium text-emerald-700 dark:text-emerald-400">En rango</span>
            )}
          </div>
        )
      )}
    </div>
  );
}
