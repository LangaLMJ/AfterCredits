/** Required by TMDB's terms on any page that shows their data. */
export default function TmdbAttribution() {
  return (
    <footer className="footer tmdb-attribution">
      <div className="container muted">
        This product uses the TMDB API but is not endorsed or certified by TMDB.
      </div>
    </footer>
  );
}
