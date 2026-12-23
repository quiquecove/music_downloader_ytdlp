import { useCallback, useEffect, useRef, useState } from "react";
import type { Collection } from "./library";
import {
  TransferProgress,
  TransferSettings,
  TransferSummary,
  cancelTransfer,
  loadTransferSettings,
  saveTransferSettings,
  startTransfer,
} from "./transfer";

/** Copia al móvil: vive en App para que siga (y se vea) aunque se cambie de pestaña. */
export function useTransfer(onDone: (s: TransferSummary) => void) {
  const [settings, setSettings] = useState<TransferSettings>(loadTransferSettings);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<TransferProgress | null>(null);
  const [summary, setSummary] = useState<TransferSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => saveTransferSettings(settings), [settings]);

  const clear = useCallback(() => {
    setSummary(null);
    setError(null);
  }, []);

  async function start(library: string, collections: Collection[]) {
    if (running) return;
    clear();
    setProgress(null);
    setCancelling(false);
    setRunning(true);
    try {
      const result = await startTransfer(settings, library, collections, setProgress);
      setSummary(result);
      done.current(result);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  }

  function cancel() {
    setCancelling(true);
    cancelTransfer();
  }

  return {
    settings,
    change(fields: Partial<TransferSettings>) {
      clear(); // El resultado anterior ya no corresponde a lo que se ve.
      setSettings((s) => ({ ...s, ...fields }));
    },
    running,
    cancelling,
    progress,
    summary,
    error,
    clear,
    start,
    cancel,
  };
}

export type Transfer = ReturnType<typeof useTransfer>;
