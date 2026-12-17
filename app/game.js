import { collectAccount, computeSignals, scoreAccount } from "./signals.js";

// Accounts with optional custom reveal text.
// Accounts without revealText get an auto-generated reveal from the model output.
// Failed accounts (deleted/suspended) are auto-skipped.
const ACCOUNTS = [
  // --- curated accounts with written explanations ---
  {
    handle: "astronomybot.bsky.social",
    revealTitle: "Declared feed bot",
    revealText: "This account carries the official bot self-label. It posts astronomy images and facts automatically on a fixed schedule. The behavioral signals confirm it: rigid timing, repeated templates, and total absence of replies or engagement."
  },
  {
    handle: "judgement-bot.bsky.social",
    revealTitle: "Declared AI-generated bot",
    revealText: "This account self-labels as a bot and uses a language model to generate its content. High posting volume, low engagement, and repetitive structure all flag it."
  },
  {
    handle: "bsky.app",
    revealTitle: "The official Bluesky account",
    revealText: "Despite the .app handle, this is the official account of the Bluesky Social platform. It is managed by people: it replies to users, posts about events, and varies its timing. It behaves nothing like a scheduled feed bot — which is why the algorithm rates it as very human-like."
  },
  {
    handle: "thefittestdoc.bsky.social",
    revealTitle: "High algorithm score — but is it really a bot?",
    revealText: "The algorithm scores this very high: strict posting schedule, almost no engagement, high text similarity between posts. But it does not carry the bot self-label. Is it a bot, a scheduling tool, or just a very disciplined person? The algorithm cannot say — and neither can you from the outside. This ambiguity is not a flaw in the model; it reflects a real feature of the modern internet."
  },
  {
    handle: "thecleannewdeal.org",
    revealTitle: "Unusual pattern — but the algorithm scores it low",
    revealText: "Despite an unusual posting pattern, the algorithm gives this account a low score. The graph signals — which look at the follower network — could not be fully computed here, leaving the model without enough data to flag it. A person might be more suspicious. This cuts both ways: algorithms miss things humans notice, and humans flag things algorithms do not. Neither is the reliable arbiter."
  },

  // --- additional accounts from the analyzed dataset (auto-generated reveal) ---
  // Declared bots — obvious ones (high score, recognisable names)
  { handle: "garfieldscreens.bsky.social" },        // score 99.9 — Garfield screenshots
  { handle: "rejectedplates.bsky.social" },          // score 99.9 — rejected license plates
  { handle: "dwarffortressbugs.bsky.social" },       // score 99.9 — game bug tracker
  { handle: "retrocomps.bsky.social" },              // score 99.9 — retro computing
  { handle: "wmassweatherbot.bsky.social" },         // score 99.9 — weather
  { handle: "hacker-news-jp.bsky.social" },          // score 99.9 — HN Japan
  { handle: "catmemehourly.bsky.social" },           // score 98.4 — hourly cat memes
  { handle: "pkmnframes.bsky.social" },              // score 99.8 — Pokémon frames
  { handle: "marioframes.bsky.social" },             // score 100  — Mario frames
  { handle: "fivefoldquotes.bsky.social" },          // score 99.9 — quotes
  { handle: "bruinsnhlbot.bsky.social" },            // score 98.6 — NHL sports
  { handle: "worldcupscorigami.bsky.social" },       // score 95.8 — sports data
  { handle: "random-d.uk" },                         // score 100  — random images
  { handle: "notphillies.bsky.social" },             // score 99.3 — baseball scores
  { handle: "everylot.det.city" },                   // score 99.7 — Detroit city lots
  { handle: "yuzuruhourly.bsky.social" },            // score 99.7 — hourly posts

  // Declared bots — surprising: low score, look human
  { handle: "forecastix.bsky.social" },              // score  1.8 — weather bot, looks very human
  { handle: "icymilaw.org" },                        // score  3.8 — legal links bot, looks human
  { handle: "donaldbarthelme.bsky.social" },         // score 16.0 — literary bot, looks human
  { handle: "skycle.app" },                          // score  0.8 — declared bot, extremely human-looking
  { handle: "feed-discovery.bsky.social" },          // score  2.8 — declared bot, looks human
  { handle: "dumsterfirefella.bsky.social" },        // score  7.6 — declared bot, looks human
  { handle: "govbotelections.bsky.social" },         // score 20.3 — election bot, looks human
  { handle: "art.keo.computer" },                    // score 20.9 — art bot, looks human

  // Comparison accounts — humans with varying algorithm scores
  { handle: "algorithmbot.bsky.social" },            // score 74.3 — "bot" in name, not a declared bot
  { handle: "labeler.bot-tan.com" },                 // score 66.4 — bot-sounding, comparison account
  { handle: "precedential.bsky.social" },            // score 75.2 — looks bot-like
  { handle: "gammonnews.bsky.social" },              // score 64.5 — mid score
  { handle: "thesociophi.bsky.social" },             // score 44.2 — mid score
  { handle: "epochle.bsky.social" },                 // score 56.3 — mid score
  { handle: "severalroosters.bsky.social" },         // score  0.2 — clearly human
  { handle: "lockelamora.bsky.social" },             // score  0.2 — clearly human
];

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const SIG_LABELS = {
  logPostsPerDay:              "posts per day",
  logFollows:                  "accounts it follows",
  logFollowers:                "followers",
  handleDigitShare:            "digits in handle",
  hasDisplayName:              "has a display name",
  hasBanner:                   "has a profile banner",
  logItemsPerDay:              "items posted per day",
  gapCV:                       "variability in posting gaps",
  sameGapShare:                "same waiting time between posts",
  minuteModeShare:             "posts at same minute of hour",
  secondModeShare:             "posts at same second of minute",
  repostShare:                 "share of reposts",
  replyShare:                  "share of replies",
  quoteShare:                  "share of quote posts",
  zeroEngagementShare:         "posts with no reaction",
  logEngagementPerFollower:    "reactions per follower",
  templateShare:               "posts that start like another post",
  meanSimilarity:              "similarity between posts",
  exactDupShare:               "word-for-word repeated posts",
  logTextLength:               "average text length",
  languages:                   "number of languages used",
  linkShare:                   "share of posts with links",
  imageShare:                  "share of posts with images",
  mutualOfFollowers:           "followers that follow each other",
  followerBotShare:            "followers labeled as bots",
  followerEmptyShare:          "followers with no posts",
  followerNoAvatarShare:       "followers without an avatar",
  logFollowerAge:              "age of follower accounts",
  followerDayModeShare:        "followers who joined on the same day",
  followsBotShare:             "follows labeled as bots",
  logSampleFollowers:          "follower sample size",
  followerCluster:             "clustering in follower network",
  followerSampleBotFollowShare:"bot-heavy follower network",
  ttr100:                      "vocabulary variety",
  lengthCV:                    "variability in post length",
  digitCharShare:              "share of digits in posts",
  headlineLinkShare:           "posts that look like news headlines",
  charSimilarity:              "letter-level similarity between posts",
  nearDupShare:                "near-duplicate posts",
};

const BAND_LABEL = {
  "very low": "Very low", "low": "Low", "slightly low": "Slightly low",
  "unclear": "Unclear", "raised": "Raised", "high": "High", "very high": "Very high"
};

const BAND_COLORS = ["--b0", "--b0", "--b1", "--b3", "--b4", "--b5", "--b6"];

const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const $ = id => document.getElementById(id);
const fmtN = n => n >= 1e6 ? (n/1e6).toFixed(1)+"M" : n >= 1e3 ? (n/1e3).toFixed(1)+"k" : String(n || 0);

let model;
let pool = shuffle(ACCOUNTS);
let lastHandle = null;

async function init() {
  try {
    model = await (await fetch("model.json")).json();
  } catch {
    $("game-root").innerHTML = `<p class="gerr">Could not load the scoring model. Make sure the app is served with <code>node app/serve.mjs</code>.</p>`;
    return;
  }
  showStart();
}

function showStart() {
  $("game-root").innerHTML = `
    <div class="gstart">
      <div class="gstart-label">Game</div>
      <h1 class="gstart-h">Can you spot the bot?</h1>
      <p>In 2025, telling automated accounts from real people has become genuinely hard &mdash; <strong>for humans and algorithms alike.</strong> Scheduling tools, AI-generated content, and accounts that never reply make the boundary increasingly blurry.</p>
      <p>One real Bluesky account is shown at random. Make your guess: <strong>Bot</strong> or <strong>Human</strong>. Then see how the trained behavioral model &mdash; the kind used in this thesis &mdash; responds to the same question.</p>
      <p class="gmute">The app fetches live data from Bluesky and runs the model in your browser. It takes a few seconds to load.</p>
      <button class="gbtn-primary" id="start-btn">Start</button>
    </div>`;
  $("start-btn").onclick = () => loadRound();
}

function pickAccount() {
  if (pool.length === 0) pool = shuffle(ACCOUNTS);
  if (pool[0].handle === lastHandle && pool.length > 1) pool.push(pool.shift());
  return pool.shift();
}

async function loadRound(skipHandles = new Set()) {
  if (skipHandles.size >= ACCOUNTS.length) {
    // All accounts failed — give up gracefully
    $("game-root").innerHTML = `
      <div class="gloading">
        <p class="gerr">Could not reach any accounts right now. Check your connection.</p>
        <button class="gbtn-secondary" id="retry-btn">Try again</button>
      </div>`;
    $("retry-btn").onclick = () => loadRound();
    return;
  }

  const account = pickAccount();
  if (skipHandles.has(account.handle)) {
    return loadRound(skipHandles);
  }

  $("game-root").innerHTML = `
    <div class="gloading">
      <div class="gspinner"></div>
      <p class="gmute">Loading&hellip;</p>
    </div>`;

  try {
    const { profile, items, graph } = await collectAccount(account.handle);
    const signals = computeSignals(profile, items, graph);
    const res = scoreAccount(model, signals);
    lastHandle = account.handle;
    showRound({ account, profile, items, res });
  } catch {
    // Account unavailable — silently skip to the next one
    skipHandles.add(account.handle);
    loadRound(skipHandles);
  }
}

function showRound({ account, profile, items, res }) {
  const ownPosts = items.filter(i => !i.isRepost && (i.record?.text || i.text)).slice(0, 3);

  const postsHtml = ownPosts.length
    ? ownPosts.map(p => {
        const t = (p.record?.text || p.text || "").trim();
        return `<div class="gpost">${esc(t.slice(0, 260))}${t.length > 260 ? "&hellip;" : ""}</div>`;
      }).join("")
    : `<div class="gmute" style="font-size:.88rem">No recent text posts to show. <a href="https://bsky.app/profile/${esc(account.handle)}" target="_blank" rel="noopener">View on Bluesky &rarr;</a></div>`;

  const bio = (profile.description || "").trim();
  const bskyUrl = `https://bsky.app/profile/${esc(account.handle)}`;

  $("game-root").innerHTML = `
    <div class="ground">
      <div class="gcard">
        <div class="gprofile">
          ${profile.avatar ? `<img class="gavatar" src="${esc(profile.avatar)}" alt="avatar">` : `<div class="gavatar gavatar-empty"></div>`}
          <div class="gidentity">
            <div class="gname">${esc(profile.displayName || profile.handle)}</div>
            <a class="ghandle" href="${bskyUrl}" target="_blank" rel="noopener">@${esc(profile.handle)}</a>
          </div>
        </div>
        ${bio ? `<div class="gbio">${esc(bio.slice(0, 200))}${bio.length > 200 ? "&hellip;" : ""}</div>` : ""}
        <div class="gstats">
          <span>${fmtN(profile.postsCount)} posts</span>
          <span>${fmtN(profile.followersCount)} followers</span>
          <span>${fmtN(profile.followsCount)} following</span>
        </div>
        <div class="gpost-label">Recent posts</div>
        ${postsHtml}
      </div>
      <div class="gquestion">Is this a bot or a real person?</div>
      <div class="gbtns">
        <button class="gbtn-bot" id="btn-bot">&#x1F916; Bot</button>
        <button class="gbtn-human" id="btn-human">&#x1F9D1; Human</button>
      </div>
    </div>`;

  window._currentRound = { account, profile, items, res };
  $("btn-bot").onclick   = () => revealRound(true);
  $("btn-human").onclick = () => revealRound(false);
}

function autoRevealText(res, profile) {
  const score = res.score.toFixed(0);
  const bandName = res.band?.name || "";
  const topBot = [...res.parts].filter(p => !p.marker && p.contribution > 0)
    .sort((a, b) => b.contribution - a.contribution).slice(0, 2)
    .map(p => SIG_LABELS[p.signal] || p.signal);
  const topHuman = [...res.parts].filter(p => !p.marker && p.contribution < 0)
    .sort((a, b) => a.contribution - b.contribution).slice(0, 2)
    .map(p => SIG_LABELS[p.signal] || p.signal);

  if (["high", "very high", "raised"].includes(bandName)) {
    const signals = topBot.length ? ` The main signals driving it up: ${topBot.join(", ")}.` : "";
    return `The model scores this account ${score}/100 — in the upper range.${signals} Whether this reflects genuine automation or just very scheduled, repetitive behaviour, the algorithm reads it the same way.`;
  }
  if (["very low", "low", "slightly low"].includes(bandName)) {
    const signals = topHuman.length ? ` The signals pulling it toward human-like: ${topHuman.join(", ")}.` : "";
    return `The model scores this account ${score}/100 — in the lower range, more similar to ordinary accounts than to declared bots.${signals}`;
  }
  // unclear
  const botSig = topBot[0] ? ` Bot-direction: ${topBot[0]}.` : "";
  const humSig = topHuman[0] ? ` Human-direction: ${topHuman[0]}.` : "";
  return `The model scores this account ${score}/100 — in the ambiguous middle. The signals pull in both directions.${botSig}${humSig} This is exactly the range where neither the algorithm nor a person can say with confidence.`;
}

function autoRevealTitle(res, profile) {
  const score = res.score;
  const labels = profile.labels || [];
  const isLabeledBot = labels.some(l => l.val === "!no-unauthenticated" || l.val === "bot");
  if (score >= 70) return isLabeledBot ? "High score — declared bot" : "High score — bot-like behaviour";
  if (score >= 50) return "Raised score — above the midpoint";
  if (score >= 30) return "Ambiguous — signals point both ways";
  return isLabeledBot ? "Low score — declared bot the model missed" : "Low score — looks like a person";
}

function revealRound(guessedBot) {
  const { account, profile, res } = window._currentRound;

  const k = Math.max(0, Math.min(6, model.bands.indexOf(res.band)));
  const pct = ((k / 6) * 100).toFixed(1);
  const color = BAND_COLORS[k] || "--b3";
  const bandName = res.band?.name || "";
  const bandLabel = BAND_LABEL[bandName] || bandName;
  const sb = Math.round(100 * res.band.bots / model.trainedOn.bots);
  const sc = Math.round(100 * res.band.comparison / model.trainedOn.comparison);

  const modelUnclear = bandName === "unclear";
  const modelSaysBot = res.score >= 50;

  let feedbackCls, feedbackMsg;
  if (modelUnclear) {
    feedbackCls = "gfeedback-mid";
    feedbackMsg = "The algorithm is uncertain on this one &mdash; the signals are mixed.";
  } else if (guessedBot === modelSaysBot) {
    feedbackCls = "gfeedback-ok";
    feedbackMsg = modelSaysBot
      ? "The algorithm agrees: this account looks like a bot."
      : "The algorithm agrees: this account looks more like a person.";
  } else {
    feedbackCls = "gfeedback-no";
    feedbackMsg = modelSaysBot
      ? "The algorithm disagrees: it thinks this account looks like a bot."
      : "The algorithm disagrees: it thinks this account looks more like a person.";
  }

  const revealTitle = account.revealTitle || autoRevealTitle(res, profile);
  const revealText  = account.revealText  || autoRevealText(res, profile);

  const topParts = [...res.parts]
    .filter(p => !p.marker)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    .slice(0, 4);

  const sigsHtml = topParts.map(p => {
    const label = SIG_LABELS[p.signal] || p.signal.replace(/([A-Z])/g, " $1").toLowerCase().trim();
    const cls = p.contribution > 0 ? "gsig-bot" : "gsig-human";
    const arrow = p.contribution > 0 ? "&#x2191; bot" : "&#x2193; human";
    return `<div class="gsig ${cls}"><span class="gsig-dir">${arrow}:</span> ${esc(label)}</div>`;
  }).join("");

  const bskyUrl = `https://bsky.app/profile/${esc(account.handle)}`;
  const checkerUrl = `checker.html?handle=${encodeURIComponent(account.handle)}`;

  $("game-root").innerHTML = `
    <div class="greveal">
      <div class="${feedbackCls}">${feedbackMsg}</div>
      <div class="greveal-title">${esc(revealTitle)}</div>
      <div class="greveal-text">${esc(revealText)}</div>
      <div class="greveal-score">Model score: <strong>${res.score.toFixed(0)} / 100</strong> &mdash; ${esc(bandLabel)}</div>
      <div class="gscale"><div class="gscale-marker" style="left:${pct}%;--c:var(${color})"></div></div>
      <div class="gmute" style="font-size:.82rem;margin:3px 0 16px">${sb} of 100 declared bots and ${sc} of 100 ordinary accounts in the study fell in this band.</div>
      <div class="gsigs-label">Top contributing signals</div>
      <div class="gsigs">${sigsHtml || "<span class='gmute'>Not enough data.</span>"}</div>
      <div class="greveal-links">
        <a class="glink-btn" href="${bskyUrl}" target="_blank" rel="noopener">View profile on Bluesky &rarr;</a>
        <a class="glink-btn" href="${checkerUrl}">Full analysis in Bot Checker &rarr;</a>
      </div>
      <button class="gbtn-primary" id="next-btn">Try another account</button>
    </div>`;

  $("next-btn").onclick = () => loadRound();
}

init();
