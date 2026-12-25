import type { Track } from "../library";
import type { OwnPlaylists } from "../useOwnPlaylists";
import { Icon } from "./Icon";

export function FavoriteButton({ track, own, size = 16 }: { track: Track; own: OwnPlaylists; size?: number }) {
  const on = own.isFavorite(track);
  return (
    <button
      type="button"
      className={`icon-btn favorite ${on ? "on" : ""}`}
      aria-pressed={on}
      title={on ? "Quitar de Favoritas" : "Añadir a Favoritas"}
      onClick={() => own.toggleFavorite(track)}
    >
      <Icon name={on ? "heart" : "heartOutline"} size={size} />
    </button>
  );
}
