import { useEffect, useRef, useState } from "react";
import { Clock, LogOut, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../lib/AuthContext.tsx";

const DEFAULT_IDLE_TIMEOUT_MS = 20 * 60 * 1000; // 20 minutes clinical EDC standard
const WARNING_WINDOW_MS = 60 * 1000; // 60-second countdown prompt before auto-logout

export function IdleSessionGuard({ timeoutMs = DEFAULT_IDLE_TIMEOUT_MS }: { timeoutMs?: number }) {
  const { user, signOutUser } = useAuth();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const signingOutRef = useRef<boolean>(false);

  useEffect(() => {
    if (!user) {
      setSecondsLeft(null);
      return;
    }

    lastActivityRef.current = Date.now();
    signingOutRef.current = false;

    const markActivity = () => {
      // Only silently reset when warning modal is not already open
      if (Date.now() - lastActivityRef.current < timeoutMs - WARNING_WINDOW_MS) {
        lastActivityRef.current = Date.now();
      }
    };

    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "scroll", "touchstart"];
    for (const ev of events) {
      window.addEventListener(ev, markActivity, { passive: true });
    }

    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= timeoutMs) {
        if (!signingOutRef.current) {
          signingOutRef.current = true;
          setSecondsLeft(null);
          toast.info("Sesión cerrada automáticamente tras 20 minutos de inactividad clínica.");
          void signOutUser();
        }
        return;
      }
      if (idleMs >= timeoutMs - WARNING_WINDOW_MS) {
        setSecondsLeft(Math.max(1, Math.ceil((timeoutMs - idleMs) / 1000)));
      } else {
        setSecondsLeft(null);
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
      for (const ev of events) {
        window.removeEventListener(ev, markActivity);
      }
    };
  }, [user, timeoutMs, signOutUser]);

  if (!user || secondsLeft === null) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      data-testid="idle-session-modal"
    >
      <div className="w-full max-w-md rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl dark:border-white/[0.12] dark:bg-[#141416]">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div>
            <h2 className="font-heading text-base font-semibold text-[#1D1D1F] dark:text-white">
              Cierre automático por inactividad
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
              Para proteger la privacidad clínica ante sesiones desatendidas, tu sesión se cerrará en{" "}
              <strong className="font-mono text-[#1D1D1F] dark:text-white">{secondsLeft} s</strong>.
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => {
              signingOutRef.current = true;
              setSecondsLeft(null);
              void signOutUser();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.1] bg-white px-4 py-2 text-xs font-medium text-[#1D1D1F] hover:bg-[#F5F5F7] dark:border-white/[0.12] dark:bg-[#1C1C1E] dark:text-[#F5F5F7]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Cerrar sesión ahora
          </button>
          <button
            type="button"
            onClick={() => {
              lastActivityRef.current = Date.now();
              setSecondsLeft(null);
            }}
            data-testid="keep-session-btn"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0071E3] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] dark:bg-[#0A84FF]"
          >
            <Clock className="h-3.5 w-3.5" />
            Continuar trabajando
          </button>
        </div>
      </div>
    </div>
  );
}
