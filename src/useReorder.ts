import { DragEvent, useState } from "react";

/** Reordenar una lista arrastrando sus filas. */
export function useReorder(onMove: (from: number, to: number) => void) {
  const [from, setFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const reset = () => {
    setFrom(null);
    setOver(null);
  };

  return {
    /** Clases de la fila `i` mientras se arrastra. */
    className: (i: number) =>
      from === i ? "dragging" : from != null && over === i ? (from < i ? "drop-after" : "drop-before") : "",
    /** Propiedades que hacen que la fila `i` se pueda arrastrar. */
    row: (i: number) => ({
      draggable: true,
      onDragStart(e: DragEvent) {
        setFrom(i);
        e.dataTransfer.effectAllowed = "move";
        // Firefox/WebKitGTK necesitan algún dato para empezar a arrastrar.
        e.dataTransfer.setData("application/x-queue-index", String(i));
      },
      onDragOver(e: DragEvent) {
        if (from == null) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setOver(i);
      },
      onDrop(e: DragEvent) {
        if (from == null) return;
        e.preventDefault();
        e.stopPropagation();
        onMove(from, i);
        reset();
      },
      onDragEnd: reset,
    }),
  };
}
