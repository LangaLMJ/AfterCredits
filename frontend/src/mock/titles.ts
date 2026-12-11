export type TitleKind = "movie" | "series" | "anime";

export interface Title {
  id: string;
  name: string;
  kind: TitleKind;
  year: number;
  genres: string[];
  /** CSS gradient used as a placeholder until real poster images exist. */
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

  // Well-known titles used by onboarding so people can pick things they've actually watched.
  t("r1", "Inception", "movie", 2010, ["Sci-fi", "Thriller"], "#141e30", "#243b55"),
  t("r2", "Parasite", "movie", 2019, ["Thriller", "Drama"], "#3e5151", "#decba4"),
  t("r3", "The Dark Knight", "movie", 2008, ["Action", "Crime"], "#000000", "#434343"),
  t("r4", "Everything Everywhere All at Once", "movie", 2022, ["Sci-fi", "Comedy"], "#fc466b", "#3f5efb"),
  t("r5", "Get Out", "movie", 2017, ["Horror", "Mystery"], "#4b134f", "#c94b4b"),
  t("r6", "Interstellar", "movie", 2014, ["Sci-fi", "Drama"], "#0f0c29", "#302b63"),
  t("r7", "Mad Max: Fury Road", "movie", 2015, ["Action"], "#f46b45", "#eea849"),
  t("r8", "Death Note", "movie", 2017, ["Thriller", "Fantasy"], "#200122", "#6f0000"),
  t("r9", "Breaking Bad", "series", 2008, ["Crime", "Drama"], "#134e5e", "#71b280"),
  t("r10", "Stranger Things", "series", 2016, ["Sci-fi", "Horror"], "#870000", "#190a05"),
  t("r11", "The Office", "series", 2005, ["Comedy"], "#606c88", "#3f4c6b"),
  t("r12", "Succession", "series", 2018, ["Drama"], "#2c3e50", "#bdc3c7"),
  t("r13", "The Last of Us", "series", 2023, ["Drama", "Horror"], "#56ab2f", "#a8e063"),
  t("r14", "Dark", "series", 2017, ["Mystery", "Sci-fi"], "#232526", "#3a6073"),
  t("r15", "Severance", "series", 2022, ["Mystery", "Thriller"], "#005c97", "#363795"),
  t("r16", "Death Note", "anime", 2006, ["Thriller", "Mystery"], "#16222a", "#3a6073"),
  t("r17", "Attack on Titan", "anime", 2013, ["Action", "Drama"], "#603813", "#b29f94"),
  t("r18", "Fullmetal Alchemist: Brotherhood", "anime", 2009, ["Adventure", "Fantasy"], "#c31432", "#240b36"),
  t("r19", "Demon Slayer", "anime", 2019, ["Action", "Fantasy"], "#e65c00", "#f9d423"),
  t("r20", "Jujutsu Kaisen", "anime", 2020, ["Action", "Supernatural"], "#1a2a6c", "#b21f1f"),
  t("r21", "Cowboy Bebop", "anime", 1998, ["Sci-fi", "Action"], "#ff512f", "#dd2476"),
  t("r22", "Frieren: Beyond Journey's End", "anime", 2023, ["Fantasy", "Adventure"], "#8e9eab", "#eef2f3"),
  t("r23", "Spy x Family", "anime", 2022, ["Comedy", "Action"], "#ff9a9e", "#fecfef"),
];

/** Titles shown in the onboarding grid before the user searches. */
export const ONBOARDING_TITLE_IDS = Array.from({ length: 23 }, (_, i) => `r${i + 1}`);

/** How many logged titles we need before showing recommendations. */
export const MIN_LOGGED_FOR_RECS = 5;

const byId = (id: string) => MOCK_TITLES.find((title) => title.id === id)!;

export const MOCK_WATCH_LOG: WatchEntry[] = [
  { title: byId("5"), status: "watching", progress: { watched: 6, total: 10 } },
  { title: byId("3"), status: "watching", progress: { watched: 14, total: 24 } },
  { title: byId("1"), status: "finished", rating: 9 },
  { title: byId("2"), status: "finished", rating: 8 },
  { title: byId("6"), status: "finished", rating: 7 },
  { title: byId("4"), status: "finished", rating: 6 },
  { title: byId("7"), status: "dropped", rating: 4 },
];

export const MOCK_RECOMMENDATIONS: Recommendation[] = [
  { title: byId("10"), reason: "You rated Neon Harbor 9/10 and tend to finish twisty mysteries." },
  { title: byId("8"), reason: "Because you're hooked on Skyward Blade and like character-driven drama." },
  { title: byId("9"), reason: "You finished The Quiet Season. This one has the same slow-burn pacing." },
];

export const MOCK_UPCOMING: UpcomingRelease[] = [
  { title: byId("11"), releaseDate: "2027-01-09", whereToWatch: "Crunchyroll" },
  { title: byId("12"), releaseDate: "2027-02-14", whereToWatch: "Netflix" },
];
