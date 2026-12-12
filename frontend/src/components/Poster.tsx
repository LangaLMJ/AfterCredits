import { useState } from "react";
import type { Title } from "../mock/titles";

interface PosterProps {
  title: Title;
  className?: string;
}

export default function Poster({ title, className }: PosterProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const classes = className ? `poster ${className}` : "poster";
  const label = title.year ? `${title.name} (${title.year})` : title.name;

  if (title.posterUrl && !imageFailed) {
    return (
      <div className={`${classes} poster-image`}>
        <img src={title.posterUrl} alt={`Poster for ${label}`} loading="lazy" onError={() => setImageFailed(true)} />
      </div>
    );
  }

  // No image (or it failed to load): fall back to the gradient placeholder.
  return (
    <div className={classes} style={{ background: title.posterGradient }} role="img" aria-label={label}>
      <span className="poster-kind">{title.kind}</span>
      <span className="poster-name">{title.name}</span>
    </div>
  );
}
