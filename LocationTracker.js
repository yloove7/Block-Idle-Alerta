class LocationTracker {
  constructor(engine) {
    this.engine = engine;
  }

  getTopLocations(limit = 2) {
    const entries = Object.entries(this.engine?.location?.timeByLocationMs || {});
    return entries.sort((a, b) => b[1] - a[1]).slice(0, limit);
  }
}
