import { useState } from "react";

/** Miniatura cuadrada (recortada al centro, como la portada que se incrusta). */
export function Thumb({ src, size }: { src?: string | null; size: number }) {
  const [failed, setFailed] = useState<string | null>(null);
  const style = { width: size, height: size };
  if (!src || failed === src) return <span className="thumb placeholder" style={style} aria-hidden="true" />;
  return (
    <img
      className="thumb"
      style={style}
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}
