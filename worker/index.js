// Avvia ogni ora la raccolta di MTG Radar su GitHub Actions: il cron di GitHub salta o ritarda le esecuzioni.
// GH_TOKEN è un secret del Worker (token fine-grained di GitHub, solo repo mtg-radar, permesso Actions: read and write).
export default {
  async scheduled(event, env) {
    const r = await fetch("https://api.github.com/repos/nicolaandreini/mtg-radar/actions/workflows/collect.yml/dispatches", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GH_TOKEN}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "mtg-radar-cron",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    if (!r.ok) throw new Error(`GitHub ${r.status}: ${await r.text()}`);  // compare nei log del Worker su Cloudflare
  },
};
