import Avatar from "./Avatar";
import type { SearchEntity } from "../lib/api";
import { AVATAR_COLORS } from "../lib/avatar";
import { ENTITY_LABEL } from "../lib/search";

interface SearchHeaderProps {
  entity: SearchEntity;
  /** Titles found, before filtering. */
  count: number;
  /** TMDB has more than we load. */
  capped: boolean;
}

/** Who or what a /search?person=… page is about. */
export default function SearchHeader({ entity, count, capped }: SearchHeaderProps) {
  // For a person, their role; "Studio" etc. for the rest.
  const what = (entity.kind === "person" && entity.detail) || ENTITY_LABEL[entity.kind];
  const titles = `${count} ${count === 1 ? "title" : "titles"}`;
  return (
    <header className="entity-header">
      {entity.kind === "person" && (
        <Avatar
          size="lg"
          name={entity.name}
          url={entity.imageUrl}
          color={AVATAR_COLORS[entity.id % AVATAR_COLORS.length].value}
          alt=""
        />
      )}
      {entity.kind === "company" && entity.imageUrl && (
        <span className="entity-logo">
          <img src={entity.imageUrl} alt="" />
        </span>
      )}
      <div>
        <h1 className="dash-title">{entity.name}</h1>
        <p className="muted">{what} · {capped ? `Top ${titles}` : titles}</p>
      </div>
    </header>
  );
}
