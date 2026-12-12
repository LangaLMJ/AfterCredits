export type TitleKind = "movie" | "series" | "anime";

export interface Title {
  id: string;
  name: string;
  kind: TitleKind;
  year: number | null;
  genres: string[];
  /** Real poster image (from TMDB), when there is one. */
  posterUrl?: string;
  /** CSS gradient shown when there's no poster image. */
  posterGradient: string;
}

export const KIND_LABEL: Record<TitleKind, string> = { movie: "Movie", series: "Series", anime: "Anime" };

export type WatchStatus = "watching" | "finished" | "dropped";
export type Opinion = "liked" | "disliked";
export type LogSource = "onboarding" | "manual";

export interface WatchEntry {
  title: Title;
  status: WatchStatus;
  /** 1–10, only once the user has rated it. */
  rating?: number;
  /** For series/anime: episodes watched out of total. */
  progress?: { watched: number; total: number };
  /** Quick thumbs-up/down, e.g. from onboarding picks. */
  opinion?: Opinion;
  source?: LogSource;
}

export interface Recommendation {
  title: Title;
  reason: string;
}

export interface UpcomingRelease {
  title: Title;
  releaseDate: string; // ISO date
  whereToWatch: string;
}

const t = (
  id: string,
  name: string,
  kind: TitleKind,
  year: number,
  genres: string[],
  from: string,
  to: string,
): Title => ({ id, name, kind, year, genres, posterGradient: `linear-gradient(160deg, ${from}, ${to})` });

export const MOCK_TITLES: Title[] = [
  t("1", "Neon Harbor", "movie", 2024, ["Sci-fi", "Thriller"], "#ff7a59", "#7b2ff7"),
  t("2", "The Quiet Season", "series", 2023, ["Drama"], "#36d1dc", "#5b86e5"),
  t("3", "Skyward Blade", "anime", 2025, ["Action", "Fantasy"], "#f7971e", "#ffd200"),
  t("4", "Paper Lanterns", "movie", 2022, ["Romance", "Drama"], "#ee9ca7", "#ffdde1"),
  t("5", "Static Signal", "series", 2024, ["Mystery", "Sci-fi"], "#0f2027", "#2c5364"),
  t("6", "Moonlit Bakery", "anime", 2023, ["Slice of life", "Comedy"], "#c471f5", "#fa71cd"),
  t("7", "Last Train North", "movie", 2021, ["Thriller"], "#232526", "#414345"),
  t("8", "Iron Petals", "anime", 2024, ["Mecha", "Drama"], "#11998e", "#38ef7d"),
  t("9", "Saltwater Kings", "series", 2025, ["Crime", "Drama"], "#1e3c72", "#2a5298"),
  t("10", "Echo Valley", "movie", 2025, ["Horror", "Mystery"], "#3a1c71", "#d76d77"),
  t("11", "Starfall Academy", "anime", 2026, ["Fantasy", "Adventure"], "#4568dc", "#b06ab3"),
  t("12", "The Long Table", "series", 2026, ["Comedy", "Drama"], "#f12711", "#f5af19"),
];

/** How many logged titles we need before showing recommendations. */
export const MIN_LOGGED_FOR_RECS = 5;

const byId = (id: string) => MOCK_TITLES.find((title) => title.id === id)!;

export const MOCK_RECOMMENDATIONS: Recommendation[] = [
  { title: byId("10"), reason: "You rated Neon Harbor 9/10 and tend to finish twisty mysteries." },
  { title: byId("8"), reason: "Because you're hooked on Skyward Blade and like character-driven drama." },
  { title: byId("9"), reason: "You finished The Quiet Season. This one has the same slow-burn pacing." },
];

export const MOCK_UPCOMING: UpcomingRelease[] = [
  { title: byId("11"), releaseDate: "2027-01-09", whereToWatch: "Crunchyroll" },
  { title: byId("12"), releaseDate: "2027-02-14", whereToWatch: "Netflix" },
];
