import type { Title } from "../mock/titles";

interface PosterProps {
  title: Title;
  className?: string;
}

export default function Poster({ title, className }: PosterProps) {
  return (
    <div
      className={className ? `poster ${className}` : "poster"}
      style={{ background: title.posterGradient }}
      role="img"
      aria-label={`${title.name} (${title.year})`}
    >
      <span className="poster-kind">{title.kind}</span>
      <span className="poster-name">{title.name}</span>
    </div>
  );
}
