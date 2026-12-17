import { collectAccount, computeSignals, scoreAccount } from "./signals.js";

// Ground truth: isBot = account carries the official bot self-label (or is confirmed automated).
// The game reveals what the model says after the user guesses.
const ACCOUNTS = [
  {
    handle: "astronomybot.bsky.social",
    isBot: true,
    revealTitle: "Declared feed bot",
    revealText: "This account carries the official bot self-label. It posts astronomy images and facts automatically on a fixed schedule. The model correctly identifies it as highly bot-like from its rigid timing, repeated templates, and total absence of replies or engagement."
  },
  {
    handle: "judgement-bot.bsky.social",
    isBot: true,
    revealTitle: "Declared AI-generated bot",
    revealText: "This account self-labels as a bot and uses a language model to generate its content. The behavioral model identifies it correctly — the posting pattern and text repetition are distinctive."
  },
  {
    handle: "bsky.app",
    isBot: false,
    revealTitle: "The official Bluesky account — run by people",
    revealText: "Despite the .app handle, this is the official account of Bluesky Social, managed by real people. It replies to users, posts about events, and varies its timing. The model correctly rates it as very human-like, because it behaves nothing like the scheduled feed bots it was trained on."
  },
  {
    handle: "thefittestdoc.bsky.social",
    isBot: false,
    revealTitle: "High model score — but not a declared bot",
    revealText: "This account scores very high on the behavioral model: strict posting schedule, almost no engagement, high text similarity. It does not carry the bot self-label. Is it a bot, a scheduling tool, or just a very disciplined person? The model cannot say — and neither can you from the outside. This ambiguity is not a flaw in the model; it reflects a real feature of the modern internet."
  },
  {
    handle: "thecleannewdeal.org",
    isBot: false,
    revealTitle: "Very suspicious — but the model scores it low",
    revealText: "The model gives this account a low score despite its unusual posting pattern. The graph signals — which look at the follower network — could not be fully computed here, leaving the model without enough data to flag it. A person might be more suspicious. This cuts both ways: algorithms miss things humans notice, and humans flag things algorithms do not. Neither is the reliable arbiter."
  },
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
  logPostsPerDay: "Posts per day",
  logFollows: "Accounts it follows",
  logFollowers: "Followers",
  zeroEngagementShare: "Posts with no reaction",
  templateShare: "Posts that start like another post",
  minuteModeShare: "Posts at same minute of hour",
  replyShare: "Share of replies",
  repostShare: "Share of reposts",
  followsBotShare: "Follows labeled as bots",
  followerBotShare: "Followers labeled as bots",
  followerSampleBotFollowShare: "Bot-heavy follower network",
  meanSimilarity: "Similarity between posts",
  exactDupShare: "Word-for-word repeated posts",
  charSimilarity: "Letter-level similarity between posts",
  logEngagementPerFollower: "Reactions per follower",
  sameGapShare: "Same waiting time between posts",
  secondModeShare: "Posts at same second of minute",
};

const BAND_LABEL = {
  "very low": "Very low", "low": "Low", "slightly low": "Slightly low",
  "unclear": "Unclear", "raised": "Raised", "high": "High", "very high": "Very high"
};

const BAND_COLORS = ["--b0", "--b0", "--b1", "--b3", "--b4", "--b5", "--b6"];

const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const $ = id => document.getElementById(id);
const fmtN = n => n >= 1e6 ? (n/1e6).toFixed(1)+"M" : n >= 1e3 ? (n/1e3).toFixed(1)+"k" : String(n || 0);

let model, gameAccounts;
let currentIdx = 0, correct = 0, total = 0, currentData = null;

async function init() {
  try {
    model = await (await fetch("model.json")).json();
  } catch {
    $("game-root").innerHTML = `<p class="gerr">Could not load the scoring model. Make sure the app is served with <code>node app/serve.mjs</code>.</p>`;
    return;
  }
  gameAccounts = shuffle(ACCOUNTS);
  showStart();
}

function showStart() {
  $("game-root").innerHTML = `
    <div class="gstart">
      <div class="gstart-label">Game</div>
      <h1 class="gstart-h">Can you spot the bot?</h1>
      <p>In 2025, telling automated accounts from real people has become genuinely hard — <strong>for humans and algorithms alike.</strong> Scheduling tools, AI-generated content, and accounts that never reply make the boundary increasingly blurry.</p>
      <p>${gameAccounts.length} real Bluesky accounts are shown one at a time. For each one, make your guess: <strong>Bot</strong> or <strong>Human</strong>. Then see how a trained behavioral model — the kind used in this thesis — does on the same question.</p>
      <p class="gmute">Each round fetches live data from Bluesky and runs the model in your browser. It takes a few seconds per account.</p>
      <button class="gbtn-primary" id="start-btn">Start</button>
    </div>`;
  $("start-btn").onclick = () => loadRound();
}

async function loadRound() {
  const account = gameAccounts[currentIdx];
  $("game-root").innerHTML = `
    <div class="gloading">
      <div class="gprogress">Account ${currentIdx + 1} of ${gameAccounts.length}</div>
      <div class="gspinner"></div>
      <p class="gmute">Loading @${esc(account.handle)}&hellip;</p>
    </div>`;

  try {
    const { profile, items, graph } = await collectAccount(account.handle);
    const signals = computeSignals(profile, items, graph);
    const res = scoreAccount(model, signals);
    currentData = { account, profile, items, res };
    showRound();
  } catch (e) {
    $("game-root").innerHTML = `
      <div class="gloading">
        <div class="gprogress">Account ${currentIdx + 1} of ${gameAccounts.length}</div>
        <p class="gerr">Could not load @${esc(account.handle)}: ${esc(e.message)}</p>
        <button class="gbtn-secondary" id="skip-btn">Skip this account</button>
      </div>`;
    $("skip-btn").onclick = advance;
  }
}

function showRound() {
  const { account, profile, items } = currentData;
  const ownPosts = items.filter(i => !i.isRepost && (i.record?.text || i.text)).slice(0, 3);

  const postsHtml = ownPosts.length
    ? ownPosts.map(p => {
        const t = (p.record?.text || p.text || "").trim();
        return `<div class="gpost">${esc(t.slice(0, 260))}${t.length > 260 ? "&hellip;" : ""}</div>`;
      }).join("")
    : `<div class="gmute" style="font-size:.88rem">No recent text posts to show.</div>`;

  const bio = (profile.description || "").trim();

  $("game-root").innerHTML = `
    <div class="ground">
      <div class="gprogress">Account ${currentIdx + 1} of ${gameAccounts.length}</div>
      <div class="gcard">
        <div class="gprofile">
          ${profile.avatar ? `<img class="gavatar" src="${esc(profile.avatar)}" alt="avatar">` : `<div class="gavatar gavatar-empty"></div>`}
          <div class="gidentity">
            <div class="gname">${esc(profile.displayName || profile.handle)}</div>
            <div class="ghandle">@${esc(profile.handle)}</div>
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

  $("btn-bot").onclick   = () => revealRound(true);
  $("btn-human").onclick = () => revealRound(false);
}

function revealRound(guessedBot) {
  const { account, res } = currentData;
  const userCorrect = guessedBot === account.isBot;
  if (userCorrect) correct++;
  total++;

  const k = Math.max(0, Math.min(6, model.bands.indexOf(res.band)));
  const pct = ((k / 6) * 100).toFixed(1);
  const color = BAND_COLORS[k] || "--b3";
  const bandName = res.band?.name || "";
  const bandLabel = BAND_LABEL[bandName] || bandName;
  const sb = Math.round(100 * res.band.bots / model.trainedOn.bots);
  const sc = Math.round(100 * res.band.comparison / model.trainedOn.comparison);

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

  const isLast = currentIdx >= gameAccounts.length - 1;
  const feedbackCls = userCorrect ? "gfeedback-ok" : "gfeedback-no";
  const feedbackMsg = userCorrect
    ? (account.isBot ? "&#x2713; Correct &mdash; it is a declared bot." : "&#x2713; Correct &mdash; it is not a declared bot.")
    : (account.isBot ? "&#x2717; It is actually a declared bot." : "&#x2717; It is not a declared bot &mdash; but see the model score below.");

  $("game-root").innerHTML = `
    <div class="greveal">
      <div class="gprogress">Account ${currentIdx + 1} of ${gameAccounts.length} &nbsp;&middot;&nbsp; ${correct} / ${total} correct so far</div>
      <div class="${feedbackCls}">${feedbackMsg}</div>
      <div class="greveal-title">${esc(account.revealTitle)}</div>
      <div class="greveal-text">${esc(account.revealText)}</div>
      <div class="greveal-score">Model score: <strong>${res.score.toFixed(0)} / 100</strong> &mdash; ${esc(bandLabel)}</div>
      <div class="gscale"><div class="gscale-marker" style="left:${pct}%;--c:var(${color})"></div></div>
      <div class="gmute" style="font-size:.82rem;margin:3px 0 16px">${sb} of 100 declared bots and ${sc} of 100 ordinary accounts in the study fell in this band.</div>
      <div class="gsigs-label">Top contributing signals</div>
      <div class="gsigs">${sigsHtml || "<span class='gmute'>Not enough data.</span>"}</div>
      <button class="gbtn-primary" id="next-btn">${isLast ? "See my results" : "Next account &rarr;"}</button>
    </div>`;

  $("next-btn").onclick = isLast ? showEnd : advance;
}

function advance() {
  currentIdx++;
  if (currentIdx < gameAccounts.length) loadRound();
  else showEnd();
}

function showEnd() {
  const pct = total > 0 ? Math.round(100 * correct / total) : 0;
  const verdict = pct >= 80
    ? "Good instincts — but notice which ones were ambiguous. Even a model trained on thousands of accounts gets some of these wrong."
    : pct >= 60
    ? "Some easy, some hard — that split is the point. The boundary between automated and human-driven accounts is genuinely blurry in 2025."
    : "These cases are intentionally hard. A model with AUC 0.983 still gets some wrong, and so do people. That is what this thesis is about.";

  $("game-root").innerHTML = `
    <div class="gend">
      <h2>Your results</h2>
      <div class="gend-score">${correct} / ${total}</div>
      <div class="gend-pct">${pct}% correct</div>
      <div class="gend-verdict">${esc(verdict)}</div>
      <p class="gmute">The behavioral model scores accounts by posting patterns, timing, text repetition and social connections &mdash; not by what they say or who they claim to be. It finds clearly scheduled feed bots reliably. But scheduling tools, AI-written content, and inconsistent human behaviour all blur the line. <strong>Neither the algorithm nor people can reliably tell.</strong> That difficulty is the core argument of this thesis.</p>
      <div class="gend-buttons">
        <button class="gbtn-primary" id="replay-btn">Play again</button>
        <a class="gbtn-secondary" href="checker.html">Try the Bot Checker</a>
      </div>
    </div>`;

  $("replay-btn").onclick = () => {
    gameAccounts = shuffle(ACCOUNTS);
    currentIdx = 0; correct = 0; total = 0;
    showStart();
  };
}

init();
