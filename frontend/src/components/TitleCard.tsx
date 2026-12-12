import type { ReactNode } from "react";
import { KIND_LABEL, type Title } from "../mock/titles";
import Poster from "./Poster";

interface TitleCardProps {
  title: Title;
  /** Small badge shown on top of the poster, e.g. a status. */
  badge?: ReactNode;
  /** Extra content under the title name: progress, rating, reason, etc. */
  children?: ReactNode;
}

export default function TitleCard({ title, badge, children }: TitleCardProps) {
  return (
    <article className="title-card">
      <div className="title-card-poster">
        <Poster title={title} />
        {badge && <div className="title-card-badge">{badge}</div>}
      </div>
      <div className="title-card-body">
        <h3 className="title-card-name">{title.name}</h3>
        <p className="title-card-meta">
          {[KIND_LABEL[title.kind], title.year, title.genres.slice(0, 2).join(", ")].filter(Boolean).join(" · ")}
        </p>
        {children}
      </div>
    </article>
  );
}
