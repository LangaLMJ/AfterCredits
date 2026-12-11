import { MOCK_TITLES } from "../mock/titles";
import Poster from "./Poster";

export default function PosterStack() {
  return (
    <div className="poster-stack">
      {MOCK_TITLES.slice(0, 3).map((title, i) => (
        <Poster key={title.id} title={title} className={`poster-stack-${i}`} />
      ))}
    </div>
  );
}
