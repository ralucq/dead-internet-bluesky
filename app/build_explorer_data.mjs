// Reads the 4 feature CSVs and outputs app/explorer_data.json.
// Stores only percentile summaries — no individual account data.
// Run once locally: node app/build_explorer_data.mjs
import fs from "fs";
import path from "path";

const DATA = path.join(import.meta.dirname, "../data");
const OUT  = path.join(import.meta.dirname, "explorer_data.json");

function parseCSV(file) {
  const lines = fs.readFileSync(path.join(DATA, file), "utf8").trimEnd().split("\n");
  const headers = lines[0].split(",");
  return lines.slice(1).map(line => {
    const vals = line.split(",");
    const row = {};
    headers.forEach((h, i) => { row[h] = vals[i]; });
    return row;
  });
}

const profile   = parseCSV("features_profile.csv");
const behaviour = parseCSV("features_behaviour.csv");
const graph     = parseCSV("features_graph.csv");
const content   = parseCSV("features_content.csv");

// Index by did
const byDid = {};
for (const r of profile)   byDid[r.did] = { ...r, label: +r.label };
for (const r of behaviour) if (byDid[r.did]) Object.assign(byDid[r.did], r);
for (const r of graph)     if (byDid[r.did]) Object.assign(byDid[r.did], r);
for (const r of content)   if (byDid[r.did]) Object.assign(byDid[r.did], r);

const rows = Object.values(byDid).map(r => ({ ...r, label: +r.label }));

// The 37 model signals: [signalName, rawColumn, group, label]
const SIGNALS = [
  // profile
  ["logPostsPerDay",           "postsPerDay",              "profile",   "Posts per day"],
  ["logFollowers",             "followers",                "profile",   "Followers"],
  ["logFollows",               "follows",                  "profile",   "Follows"],
  ["handleDigitShare",         "handleDigitShare",         "profile",   "Digits in handle"],
  ["hasDisplayName",           "hasDisplayName",           "profile",   "Has display name"],
  ["hasBanner",                "hasBanner",                "profile",   "Has profile banner"],
  // behaviour
  ["logItemsPerDay",           "itemsPerDay",              "behaviour", "Items posted per day"],
  ["gapCV",                    "gapCV",                    "behaviour", "Posting gap variability"],
  ["sameGapShare",             "sameGapShare",             "behaviour", "Same gap between posts"],
  ["minuteModeShare",          "minuteModeShare",          "behaviour", "Posts at same minute of hour"],
  ["secondModeShare",          "secondModeShare",          "behaviour", "Posts at same second"],
  ["repostShare",              "repostShare",              "behaviour", "Share of reposts"],
  ["replyShare",               "replyShare",               "behaviour", "Share of replies"],
  ["quoteShare",               "quoteShare",               "behaviour", "Share of quote posts"],
  ["zeroEngagementShare",      "zeroEngagementShare",      "behaviour", "Posts with no reaction"],
  ["logEngagementPerFollower", "engagementPerFollower",    "behaviour", "Reactions per follower"],
  ["templateShare",            "templateShare",            "behaviour", "Template-like posts"],
  ["meanSimilarity",           "meanSimilarity",           "behaviour", "Similarity between posts"],
  ["exactDupShare",            "exactDupShare",            "behaviour", "Exact duplicate posts"],
  ["logTextLength",            "textLength",               "behaviour", "Average text length"],
  ["languages",                "languages",                "behaviour", "Languages used"],
  ["linkShare",                "linkShare",                "behaviour", "Posts with links"],
  ["imageShare",               "imageShare",               "behaviour", "Posts with images"],
  // graph
  ["mutualOfFollowers",        "mutualOfFollowers",        "graph",     "Followers who follow each other"],
  ["followerBotShare",         "followerBotShare",         "graph",     "Followers labeled as bots"],
  ["followerEmptyShare",       "followerEmptyShare",       "graph",     "Followers with no posts"],
  ["followerNoAvatarShare",    "followerNoAvatarShare",    "graph",     "Followers without avatar"],
  ["logFollowerAge",           "followerAgeMedianDays",    "graph",     "Follower account age (days)"],
  ["followerDayModeShare",     "followerDayModeShare",     "graph",     "Followers joined same day"],
  ["followsBotShare",          "followsBotShare",          "graph",     "Follows labeled as bots"],
  ["logSampleFollowers",       "sampleFollowers",          "graph",     "Follower sample size"],
  ["followerCluster",          "followerCluster",          "graph",     "Clustering in follower network"],
  ["followerSampleBotFollowShare","followerSampleBotFollowShare","graph","Bot-heavy follower network"],
  // content
  ["ttr100",                   "ttr100",                   "content",   "Vocabulary variety"],
  ["lengthCV",                 "lengthCV",                 "content",   "Post length variability"],
  ["digitCharShare",           "digitCharShare",           "content",   "Digit share in posts"],
  ["headlineLinkShare",        "headlineLinkShare",        "content",   "Headline-style link posts"],
  ["charSimilarity",           "charSimilarity",           "content",   "Character-level similarity"],
  ["nearDupShare",             "nearDupShare",             "content",   "Near-duplicate posts"],
];

function pct(sorted, p) {
  if (!sorted.length) return null;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return +(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)).toFixed(4);
}

function stats(vals) {
  const v = vals.map(Number).filter(x => !isNaN(x) && isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mean = +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(4);
  return {
    n: v.length,
    mean,
    p5:  pct(v, 5),
    p25: pct(v, 25),
    p50: pct(v, 50),
    p75: pct(v, 75),
    p95: pct(v, 95),
  };
}

const bots = rows.filter(r => r.label === 1);
const comp = rows.filter(r => r.label === 0);

const signals = SIGNALS.map(([sig, col, group, label]) => {
  const b = stats(bots.map(r => r[col]));
  const c = stats(comp.map(r => r[col]));
  // discrimination: difference in medians relative to pooled range
  let disc = 0;
  if (b && c) {
    const allVals = [...bots, ...comp].map(r => Number(r[col])).filter(x => !isNaN(x) && isFinite(x));
    const range = Math.max(...allVals) - Math.min(...allVals);
    disc = range > 0 ? Math.abs(b.p50 - c.p50) / range : 0;
  }
  return { sig, col, group, label, bots: b, comp: c, disc: +disc.toFixed(3) };
});

const out = {
  generated: new Date().toISOString().slice(0, 10),
  nBots: bots.length,
  nComp: comp.length,
  signals,
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(`Wrote ${OUT}`);
console.log(`Bots: ${bots.length}, Comparison: ${comp.length}, Signals: ${signals.length}`);
