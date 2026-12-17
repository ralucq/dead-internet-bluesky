import { collectAccount, computeSignals, scoreAccount } from "./signals.js";

// Try to load a key baked in by serve.mjs (local dev) or the Pages deployment workflow.
let BAKED_KEY = "";
try { ({ ANTHROPIC_KEY: BAKED_KEY } = await import("./config.js")); } catch {}

// Plain-language name, how to show a value, and how to undo the logarithm used by the model.
const pct = (x) => `${Math.round(100 * x)}%`;
const num = (x) => (x >= 100 ? Math.round(x).toLocaleString("en") : x >= 10 ? x.toFixed(0) : x.toFixed(1));
const yn = (x) => (x >= 0.5 ? "yes" : "no");
const L = {
  logPostsPerDay: ["Posts per day since the account was created", (x) => num(Math.exp(x)) ],
  logFollowers: ["Followers", (x) => num(Math.expm1(x))],
  logFollows: ["Accounts it follows", (x) => num(Math.expm1(x))],
  handleDigitShare: ["Digits in the handle", pct],
  hasDisplayName: ["Has a display name", yn],
  hasBanner: ["Has a banner image", yn],
  logItemsPerDay: ["Recent posts, replies and reposts per day", (x) => num(Math.exp(x))],
  gapCV: ["Irregular timing (0 = like a clock)", (x) => x.toFixed(2)],
  sameGapShare: ["Waiting times between posts that are the same", pct],
  minuteModeShare: ["Posts made in the same minute of the hour", pct],
  secondModeShare: ["Posts made in the same second of the minute", pct],
  repostShare: ["Share of items that are reposts", pct],
  replyShare: ["Share of posts that are replies", pct],
  quoteShare: ["Share of posts that quote another post", pct],
  zeroEngagementShare: ["Posts nobody reacted to", pct],
  logEngagementPerFollower: ["Reactions per post compared with followers", (x) => (Math.expm1(x) / 100).toFixed(3)],
  templateShare: ["Posts that start like another post", pct],
  meanSimilarity: ["Similarity between posts (word pairs)", (x) => x.toFixed(2)],
  exactDupShare: ["Posts repeated word for word", pct],
  logTextLength: ["Average post length in characters", (x) => num(Math.expm1(x))],
  languages: ["Languages used", (x) => String(Math.round(x))],
  linkShare: ["Posts with a link", pct],
  imageShare: ["Posts with an image or video", pct],
  mutualOfFollowers: ["Followers that it follows back", pct],
  followerBotShare: ["Followers labelled as bots", pct],
  followerEmptyShare: ["Followers with an empty profile", pct],
  followerNoAvatarShare: ["Followers without a picture", pct],
  logFollowerAge: ["Typical age of followers' accounts in days", (x) => num(Math.expm1(x))],
  followerDayModeShare: ["Followers who joined on the same day", pct],
  followsBotShare: ["Accounts it follows that are labelled bots", pct],
  followerCluster: ["Followers who follow each other (bot-farm clustering)", (x) => pct(x)],
  followerSampleBotFollowShare: ["Bots in the networks of its followers", pct],
  logSampleFollowers: ["Followers found (up to 100)", (x) => num(Math.expm1(x))],
  ttr100: ["Word variety", (x) => x.toFixed(2)],
  lengthCV: ["Variation in post length", (x) => x.toFixed(2)],
  digitCharShare: ["Digits in the text", pct],
  headlineLinkShare: ["Short posts with a link", pct],
  charSimilarity: ["Similarity between posts (letters)", (x) => x.toFixed(2)],
  nearDupShare: ["Posts with a near-copy among its own posts", pct],
};

// Signal groupings for the per-category breakdown.
const CAT = {
  "Profile":      ["logFollowers","logFollows","handleDigitShare","hasDisplayName","hasBanner"],
  "Timing":       ["logPostsPerDay","logItemsPerDay","gapCV","sameGapShare","minuteModeShare","secondModeShare"],
  "Content":      ["repostShare","replyShare","quoteShare","zeroEngagementShare","logEngagementPerFollower","templateShare","meanSimilarity","exactDupShare","logTextLength","languages","linkShare","imageShare","ttr100","lengthCV","digitCharShare","headlineLinkShare","charSimilarity","nearDupShare"],
  "Social graph": ["mutualOfFollowers","followerBotShare","followerEmptyShare","followerNoAvatarShare","logFollowerAge","followerDayModeShare","followsBotShare","followerCluster","followerSampleBotFollowShare","logSampleFollowers"],
};

const BAND_TEXT = {
  "very low": ["No sign of scheduled automation", "Its posting rhythm, repetition and connections look like the ordinary accounts of the study. This does NOT show that a real person runs it."],
  "low": ["Little sign of scheduled automation", "Mostly like the ordinary accounts of the study. This does NOT show that a real person runs it."],
  "slightly low": ["Slightly more like ordinary accounts", "A mixed picture that leans towards ordinary accounts. This does NOT show that a real person runs it."],
  "unclear": ["Unclear", "The account shares traits with both groups. The measurements do not decide."],
  "raised": ["Some sign of automation", "More like the declared bots than the ordinary accounts, but not decisive."],
  "high": ["Strong sign of automation", "It looks much like the declared bots of the study."],
  "very high": ["Very strong sign of automation", "It looks like the declared bots of the study in almost every measurement."],
};
const COLORS = ["--b0", "--b1", "--b2", "--b3", "--b4", "--b5", "--b6"];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

let model;
try { model = await (await fetch("model.json")).json(); } catch { $("out").innerHTML = '<div class="card err">The model file (model.json) could not be loaded.</div>'; }
if (_autoHandle && model) $("f").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));

function breakdown(res) {
  const bySignal = Object.fromEntries(res.parts.map((p) => [p.signal, p]));
  return Object.entries(CAT).map(([cat, signals]) => {
    const parts = signals.map((s) => bySignal[s]).filter(Boolean);
    const net = parts.filter((p) => !p.marker).reduce((s, p) => s + p.contribution, 0);
    // Map net contribution (capped ±3) to a band index 0–6, same scale as the main score.
    const idx = Math.min(6, Math.max(0, Math.round((net + 3) / 6 * 6)));
    const isBot = idx >= 4, isOrd = idx <= 2;
    const labelText = isBot ? "Bot-like" : isOrd ? "Ordinary" : "Mixed";
    const labelCls  = isBot ? "lbl-bot" : isOrd ? "lbl-ord" : "lbl-mix";
    const catScale = `<div class="cat-scale" aria-hidden="true"><div class="cat-marker" style="left:${(idx/6*100).toFixed(1)}%"></div></div>`;
    return `<div class="cat-card">
      <div class="cat-head">
        <span class="cat-name">${esc(cat)}</span>
        <span class="cat-lbl ${labelCls}">${labelText}</span>
      </div>
      ${catScale}
    </div>`;
  }).join("");
}

function render(profile, items, graph, res) {
  const band = res.band, k = model.bands.indexOf(band), [title, text] = BAND_TEXT[band.name] ?? [band.name, ""];
  const sb = Math.round((100 * band.bots) / model.trainedOn.bots), sc = Math.round((100 * band.comparison) / model.trainedOn.comparison);
  const selfBot = (profile.labels ?? []).some((l) => l.val === "bot" && l.src === profile.did);
  const notes = [];
  if (selfBot) notes.push("This account carries the <b>bot</b> label that its owner set. The score does not use that label, so it works as an independent check.");
  if (items.length < 20) notes.push(`Only ${items.length} recent items were found, so most behaviour measurements are missing and the result is weak.`);
  else if (res.missing.length > 8) notes.push(`${res.missing.length} of ${model.signals.length} measurements could not be made for this account (for example because of few followers or few posts), so the result is less reliable.`);
  const lowBand = k <= 2;
  notes.push(lowBand
    ? "<b>Important:</b> this measures scheduled, repetitive, one-way posting, the way declared feed bots behave. It cannot see fake-person or AI-run accounts that post and interact like people (for example accounts with stolen or generated photos). A low result does not mean the account is a real person."
    : "The score compares this account with declared bots (mostly scheduled feed accounts). It cannot see AI-driven accounts that behave like people.");
  const avatarUrl = profile.avatar ? encodeURIComponent(profile.avatar) : null;
  const moreChecks = avatarUrl ? `
    <div class="more-checks">
      <div class="more-checks-title">More things you can check</div>
      <div class="check-row">
        <span class="check-row-label">Reverse image search</span>
        <div class="check-links">
          <a href="https://lens.google.com/uploadbyurl?url=${avatarUrl}" target="_blank" rel="noopener">Google Lens</a>
          <a href="https://tineye.com/search?url=${avatarUrl}" target="_blank" rel="noopener">TinEye</a>
          <a href="https://yandex.com/images/search?source=collections&url=${avatarUrl}" target="_blank" rel="noopener">Yandex</a>
        </div>
      </div>
    </div>` : "";

  $("out").innerHTML = `<div class="card">
    <div class="card-col">
      <div class="who"><img src="${profile.avatar ? esc(profile.avatar) : ""}" alt=""><div><b>${esc(profile.displayName || profile.handle)}</b><span>@${esc(profile.handle)}</span></div></div>
      <div class="verdict" style="--c:var(${COLORS[k]})"><div class="big">${esc(title)}</div><div>${esc(text)}</div></div>
      <div class="scale" aria-hidden="true"><div class="scale-marker" style="left:${(k/6*100).toFixed(1)}%"></div></div>
      <div class="mute">Score ${res.score.toFixed(0)} of 100 &middot; band &ldquo;${esc(band.name)}&rdquo;. In the study, ${sb} of 100 declared bots and ${sc} of 100 ordinary accounts fell in this band (evidence ratio ${band.ratio.toFixed(band.ratio >= 10 ? 0 : 1)}).</div>
      ${notes.map((n) => `<div class="note">${n}</div>`).join("")}
      ${moreChecks}
    </div>
    <div class="card-col card-col-right">
      <div class="breakdown-title">Signal breakdown</div>
      <div class="breakdown">${breakdown(res)}</div>
      <div class="card-ai" id="ai-out"></div>
    </div>
  </div>`;
}

function normalize(input) {
  let h = input.trim().replace(/^@/, "").replace(/^https?:\/\/bsky\.app\/profile\//, "").replace(/\/.*$/, "");
  if (h && !h.startsWith("did:") && !h.includes(".")) h += ".bsky.social";
  return h;
}

document.addEventListener("click", (e) => {
  const link = e.target.closest("a[data-copy]");
  if (!link) return;
  const url = link.dataset.copy;
  navigator.clipboard?.writeText(url).then(() => {
    const orig = link.textContent;
    link.textContent = "URL copied!";
    setTimeout(() => { link.textContent = orig; }, 1800);
  }).catch(() => {});
});

const _autoHandle = new URLSearchParams(location.search).get("handle");
if (_autoHandle) { $("h").value = _autoHandle; }

$("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!model) return;
  const actor = normalize($("h").value);
  if (!actor) return;
  $("go").disabled = true;
  $("out").innerHTML = '<div class="card mute">Reading the account&hellip;</div>';
  try {
    const { profile, items, graph } = await collectAccount(actor);
    render(profile, items, graph, scoreAccount(model, computeSignals(profile, items, graph)));
    renderAISection(computeAITextSignals(items));
  } catch (err) {
    const msg = err.message === "rate" ? "Bluesky is asking for a pause (too many requests). Try again in a minute."
      : err.message === "network" ? "Could not reach Bluesky. Check your connection."
      : err.status === 400 || err.status === 404 ? "No public account with that handle was found. Check the spelling." : "Bluesky could not give the data for this account.";
    $("out").innerHTML = `<div class="card err">${msg}</div>`;
  } finally { $("go").disabled = false; }
});

// ---- AI text signals ----

function computeAITextSignals(items) {
  const eligible = items
    .filter(p => p.k === "post" && typeof p.x === "string" && p.x.length >= 80)
    .sort((a, b) => b.x.length - a.x.length)
    .slice(0, 5);
  if (!eligible.length) return { postsAnalyzed: 0, postTexts: [], signals: null };
  const postTexts = eligible.map(p => p.x);
  const TRANS = /\b(furthermore|moreover|additionally|in conclusion|it is worth noting|it's worth noting|it's important to|to summarize|let's explore|it's crucial to|first and foremost|last but not least)\b/i;
  const VOCAB = /\b(delve|delves|delved|delving|nuanced|multifaceted|holistic|robust|comprehensive|leverage|leveraging|leveraged|foster|fostering|pivotal|tapestry|realm|embark|underscores|underscore)\b/i;
  const BAIT  = /\b(what do you think|let me know|share your thoughts|drop a comment|feel free to|i'?d love to hear|thoughts\?)\b/i;
  const META  = /\b(in this post|let me explain|today i'?(?:ll| will)|here'?s a breakdown|in this thread|this post (?:will|is about))\b/i;
  function uniformSentenceLength(text) {
    const sents = text.split(/[.!?]+/).map(s => s.trim()).filter(s => s.length > 10);
    if (sents.length < 3) return 0;
    const lens = sents.map(s => s.length);
    const m = lens.reduce((a, b) => a + b, 0) / lens.length;
    if (!m) return 0;
    const cv = Math.sqrt(lens.reduce((a, b) => a + (b - m) ** 2, 0) / lens.length) / m;
    return cv < 0.25 ? 1 : 0;
  }
  const perPost = postTexts.map(t => ({
    formulaic_transitions:   TRANS.test(t) ? 1 : 0,
    ai_vocabulary:           VOCAB.test(t) ? 1 : 0,
    engagement_bait:         BAIT.test(t) ? 1 : 0,
    meta_commentary:         META.test(t) ? 1 : 0,
    uniform_sentence_length: uniformSentenceLength(t),
  }));
  const avg = k => perPost.reduce((s, p) => s + p[k], 0) / perPost.length;
  return {
    postsAnalyzed: postTexts.length,
    postTexts,
    signals: {
      formulaic_transitions:   avg("formulaic_transitions"),
      ai_vocabulary:           avg("ai_vocabulary"),
      engagement_bait:         avg("engagement_bait"),
      meta_commentary:         avg("meta_commentary"),
      uniform_sentence_length: avg("uniform_sentence_length"),
    },
  };
}

const AI_LABELS = {
  formulaic_transitions:   "Formulaic transitions",
  ai_vocabulary:           "AI-characteristic vocabulary",
  engagement_bait:         "Engagement bait at end",
  meta_commentary:         "Meta-commentary on the post",
  uniform_sentence_length: "Uniformly long sentences",
  no_informal_markers:     "Formal style, no personal details",
  essay_structure:         "Essay structure in a social post",
  both_sides_framing:      "“Both sides” framing, no opinion",
};
const AI_RULE = ["formulaic_transitions","ai_vocabulary","engagement_bait","meta_commentary","uniform_sentence_length"];
const AI_LLM  = ["no_informal_markers","essay_structure","both_sides_framing"];
const AI_ALL  = [...AI_RULE, ...AI_LLM];

function aiSigRow(sigKey, val) {
  const cls  = val < 0 ? "ai-dot-na" : val >= 0.5 ? "ai-dot-warn" : val >= 0.2 ? "ai-dot-mid" : "ai-dot-ok";
  const note = val < 0 ? ` <span class="ai-sig-na">not yet checked</span>`
             : val >= 0.2 ? ` <span class="ai-sig-flag">detected</span>` : "";
  return `<div class="ai-sig-row" id="ai-sig-${sigKey}"><span class="ai-dot ${cls}"></span><span>${esc(AI_LABELS[sigKey])}${note}</span></div>`;
}

function renderAISection(aiResult) {
  const el = $("ai-out");
  if (!el) return;
  const { postsAnalyzed, postTexts, signals } = aiResult;
  if (!postsAnalyzed) {
    el.innerHTML = `<p class="mute" style="margin:0;font-size:.9rem">No posts long enough for AI text analysis (at least one post of 80+ characters is needed).</p>`;
    return;
  }
  let storedKey = "";
  try { storedKey = localStorage.getItem("anthropic_key") ?? ""; } catch {}
  const keyInput = BAKED_KEY
    ? `<button id="ai-run-btn" style="margin-top:4px">Run AI analysis</button>`
    : `<p class="mute" style="margin:0 0 8px;font-size:.85rem">The 3 bottom signals need an LLM to judge. Enter your Anthropic API key to run the full analysis. The key is sent only to Anthropic&rsquo;s API and stored only in this browser.</p>
       <div class="ai-key-row">
         <input type="password" id="ai-key" placeholder="sk-ant-…" value="${esc(storedKey)}" autocomplete="off" spellcheck="false">
         <button id="ai-run-btn">Run AI analysis</button>
       </div>`;
  el.innerHTML = `
    <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:4px">
      <div class="breakdown-title" style="margin:0">AI Text Signals</div>
      <span class="mute" style="font-size:.82rem">${postsAnalyzed} post${postsAnalyzed !== 1 ? "s" : ""} sampled</span>
    </div>
    <div class="ai-sigs">
      ${AI_RULE.map(k => aiSigRow(k, signals[k] ?? 0)).join("")}
      ${AI_LLM.map(k => aiSigRow(k, -1)).join("")}
    </div>
    <div class="ai-llm-section">
      ${keyInput}
      <div id="ai-status"></div>
    </div>`;
  $("ai-run-btn").addEventListener("click", () => runAIAnalysis(postTexts));
}

async function runAIAnalysis(postTexts) {
  const apiKey = BAKED_KEY || ($("ai-key")?.value ?? "").trim();
  if (!apiKey) {
    $("ai-status").innerHTML = `<p class="err" style="margin:4px 0 0;font-size:.88rem">Enter an API key first.</p>`;
    return;
  }
  try { localStorage.setItem("anthropic_key", apiKey); } catch {}
  $("ai-run-btn").disabled = true;
  $("ai-status").innerHTML = `<p class="mute" style="margin:4px 0 0;font-size:.88rem">Analyzing&hellip;</p>`;
  try {
    const postScores = await callAIAnalysis(apiKey, postTexts);
    const scored = postScores.filter(s => !s.skip);
    if (!scored.length) {
      $("ai-status").innerHTML = `<p class="mute" style="margin:4px 0 0;font-size:.88rem">All sampled posts were non-English and were skipped.</p>`;
      $("ai-run-btn").disabled = false;
      return;
    }
    const avg = k => scored.reduce((s, p) => s + (p.signals?.[k] ?? 0), 0) / scored.length;
    for (const k of AI_ALL) {
      const row = $(`ai-sig-${k}`);
      if (row) row.outerHTML = aiSigRow(k, avg(k));
    }
    const prob   = scored.reduce((s, p) => s + (p.ai_probability ?? 0), 0) / scored.length;
    const pct    = (prob / 10 * 100).toFixed(1);
    const verdict = prob >= 7 ? "Likely AI-generated" : prob >= 4 ? "Ambiguous" : "Likely human-written";
    $("ai-status").innerHTML = `<div style="margin-top:12px">
      <div style="font-size:.88rem;font-weight:600">${esc(verdict)} &mdash; ${prob.toFixed(1)}&thinsp;/&thinsp;10</div>
      <div class="ai-prob-bar"><div class="ai-prob-marker" style="left:${pct}%"></div></div>
      <p class="mute" style="margin:2px 0 0;font-size:.8rem">0&thinsp;=&thinsp;clearly human, 10&thinsp;=&thinsp;clearly AI-generated. Averaged across ${scored.length} post${scored.length !== 1 ? "s" : ""}.</p>
    </div>`;
  } catch (e) {
    $("ai-status").innerHTML = `<p class="err" style="margin:4px 0 0;font-size:.88rem">${esc(e.message)}</p>`;
    $("ai-run-btn").disabled = false;
  }
}

async function callAIAnalysis(apiKey, postTexts) {
  const blocks = postTexts.map((t, i) => `POST ${i + 1}:\n---\n${t}\n---`).join("\n\n");
  const prompt = `Analyze each of the following ${postTexts.length} social media post(s) for signs of AI generation.

Return ONLY a JSON array — one object per post, in the same order:
{"skip":false,"language":"en","signals":{"formulaic_transitions":0,"ai_vocabulary":0,"engagement_bait":0,"no_informal_markers":0,"essay_structure":0,"meta_commentary":0,"both_sides_framing":0,"uniform_sentence_length":0},"ai_probability":2}

Rules:
- If not English: "skip":true, "language":"XX", all signals 0, ai_probability 0
- Each signal: 0 (absent) or 1 (present)
- ai_probability: integer 0–10

Signals:
1. formulaic_transitions: furthermore/moreover/additionally/in conclusion/it is worth noting/to summarize
2. ai_vocabulary: delve/nuanced/multifaceted/holistic/comprehensive/leverage/foster/pivotal/tapestry
3. engagement_bait: ends with "what do you think?" / "let me know" / "share your thoughts"
4. no_informal_markers: no typos, contractions, slang or personal anecdotes — too formal for social media
5. essay_structure: intro/body/conclusion structure inappropriate for a casual social post
6. meta_commentary: "In this post..." / "Let me explain..." / "Today I'll discuss..."
7. both_sides_framing: "both sides" framing with no personal opinion expressed
8. uniform_sentence_length: all sentences roughly same length, no short punchy phrases

${blocks}`;
  let r;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key":                                    apiKey,
        "anthropic-version":                            "2023-06-01",
        "anthropic-dangerous-direct-browser-access":    "true",
        "content-type":                                 "application/json",
      },
      body: JSON.stringify({
        model:         "claude-haiku-5-5",
        max_tokens:    1024,
        thinking:      { type: "disabled" },
        output_config: { effort: "medium" },
        messages:      [{ role: "user", content: prompt }],
      }),
    });
  } catch {
    throw new Error("Could not reach Anthropic’s API. If you see a CORS error in the browser console, the app needs to be served over a proxy.");
  }
  if (r.status === 401) throw new Error("Invalid API key. Check it and try again.");
  if (r.status === 429) throw new Error("Rate limited. Wait a moment and try again.");
  if (!r.ok) {
    let detail = "";
    try { detail = (await r.json()).error?.message ?? ""; } catch {}
    throw new Error(`API error ${r.status}${detail ? ": " + detail : ""}.`);
  }
  const data = await r.json();
  if (data.stop_reason === "refusal") throw new Error("The model declined to analyze this content.");
  const text = data.content?.find(b => b.type === "text")?.text ?? "";
  let parsed;
  try { parsed = JSON.parse(text.trim()); }
  catch {
    const m = text.match(/\[[\s\S]*\]/);
    if (!m) throw new Error("Could not parse the model response. Try again.");
    parsed = JSON.parse(m[0]);
  }
  if (!Array.isArray(parsed)) throw new Error("Unexpected response format. Try again.");
  return parsed;
}
