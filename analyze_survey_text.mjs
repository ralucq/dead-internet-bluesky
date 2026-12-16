// analyze_survey_text.mjs
// For each account in data/survey.json, picks up to 5 of their longest posts
// (>= 80 chars, not reposts), sends them in one Claude Haiku 5.5 API call, and
// scores 8 AI-text signals per post. Stores per-signal scores (averaged across
// posts) and an aggregate AI-probability for each account.
//
// Reads:  data/survey.json
//         data/posts.json
// Writes: data/survey_ai_text.json
//
// Requires ANTHROPIC_API_KEY in .env
//
// Usage:
//   node analyze_survey_text.mjs
//   node analyze_survey_text.mjs --limit=10    (test on first 10 accounts)
//   node analyze_survey_text.mjs --resume      (continue a previous run)

import { readFileSync, writeFileSync, existsSync } from 'fs';

const flag   = k => process.argv.find(a => a.startsWith(`--${k}=`))?.split('=')[1];
const RESUME = process.argv.includes('--resume');
const OUT    = 'data/survey_ai_text.json';

// ── .env parser ───────────────────────────────────────────────────────────────
function loadEnv() {
  if (!existsSync('.env')) return {};
  const env = {};
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return env;
}
const { ANTHROPIC_API_KEY } = loadEnv();
if (!ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY not found in .env — add it and retry.');
  process.exit(1);
}

// ── data ──────────────────────────────────────────────────────────────────────
const survey = JSON.parse(readFileSync('data/survey.json', 'utf8'));
const posts  = existsSync('data/posts.json')
  ? JSON.parse(readFileSync('data/posts.json', 'utf8'))
  : {};
const LIMIT     = flag('limit') ? parseInt(flag('limit')) : survey.length;
const MAX_POSTS = 5;   // per account
const MIN_LEN   = 80;  // characters

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── signals ───────────────────────────────────────────────────────────────────
const SIGNALS = [
  'formulaic_transitions',
  'ai_vocabulary',
  'engagement_bait',
  'no_informal_markers',
  'essay_structure',
  'meta_commentary',
  'both_sides_framing',
  'uniform_sentence_length',
];

const SIGNAL_DEFS = `Signal definitions (each scored 0 = absent, 1 = present):
1. formulaic_transitions — overused AI transitions in the text (furthermore, moreover,
   additionally, in conclusion, it is worth noting, it's important to, to summarize,
   let's explore, it's crucial to)
2. ai_vocabulary — AI-characteristic words used in a way that suggests AI authorship
   (delve, nuanced, multifaceted, holistic, robust, comprehensive, leverage, foster,
   pivotal, tapestry, realm, embark, underscore, navigate)
3. engagement_bait — ends with a generic engagement prompt ("What do you think?",
   "Let me know", "Share your thoughts", "Drop a comment", "Feel free to", "I'd love
   to hear")
4. no_informal_markers — unnaturally formal: no typos, contractions, slang, personal
   anecdotes, specific names/dates/places; too clean and generic for casual social media
5. essay_structure — has an explicit intro / body / conclusion structure inappropriate
   for a social media post (reads like a mini-article)
6. meta_commentary — explicitly refers to its own structure ("In this post...", "Let me
   explain...", "Today I'll discuss...", "In this thread...", "Here's a breakdown of...")
7. both_sides_framing — presents "both sides" or "on the one hand / on the other hand"
   framing while avoiding any personal position or opinion
8. uniform_sentence_length — all sentences are roughly the same length with no natural
   variation (no short punchy phrases mixed with longer ones)`;

// ── prompt ────────────────────────────────────────────────────────────────────
function buildPrompt(postTexts) {
  const blocks = postTexts
    .map((t, i) => `POST ${i + 1}:\n---\n${t}\n---`)
    .join('\n\n');

  return `You are an AI-text detector. Analyze each of the following ${postTexts.length} social media post(s) for signs of AI generation.

${SIGNAL_DEFS}

Return ONLY a JSON array — one object per post, in the same order. Each object must have exactly this structure:
{
  "skip": false,
  "language": "en",
  "signals": {
    "formulaic_transitions": 0,
    "ai_vocabulary": 0,
    "engagement_bait": 0,
    "no_informal_markers": 0,
    "essay_structure": 0,
    "meta_commentary": 0,
    "both_sides_framing": 0,
    "uniform_sentence_length": 0
  },
  "ai_probability": 2
}

Rules:
- If the post is not in English, set "skip": true and "language" to the ISO 639-1 code;
  leave all signals 0 and ai_probability 0.
- Each signal: 0 (absent) or 1 (present).
- ai_probability: integer 0–10 (0 = clearly human, 10 = clearly AI-generated).
- Short posts (under ~60 words) may lack enough signal for uniform_sentence_length or
  essay_structure — score those 0 when genuinely uncertain.

${blocks}`;
}

// ── API call ──────────────────────────────────────────────────────────────────
async function scoreAccount(postTexts, retries = 4) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method:  'POST',
        headers: {
          'x-api-key':         ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
          'content-type':      'application/json',
        },
        body: JSON.stringify({
          model:         'claude-haiku-5-5',
          max_tokens:    1024,
          thinking:      { type: 'disabled' },
          output_config: { effort: 'medium' },
          messages:      [{ role: 'user', content: buildPrompt(postTexts) }],
        }),
      });

      if (r.status === 429) {
        const wait = (parseInt(r.headers.get('retry-after') ?? '30') + 1) * 1000;
        process.stdout.write(`\n  rate-limited, waiting ${Math.round(wait / 1000)}s…`);
        await sleep(wait);
        continue;
      }
      if (!r.ok) {
        const body = await r.text();
        throw new Error(`HTTP ${r.status}: ${body.slice(0, 300)}`);
      }

      const data = await r.json();
      const text = data.content?.find(b => b.type === 'text')?.text ?? '';

      // Try parsing the whole response first; fall back to extracting the array.
      let parsed;
      try {
        parsed = JSON.parse(text.trim());
      } catch {
        const m = text.match(/\[[\s\S]*\]/);
        if (!m) throw new Error(`No JSON array in response: ${text.slice(0, 200)}`);
        parsed = JSON.parse(m[0]);
      }
      return parsed;

    } catch (e) {
      if (i === retries - 1) throw e;
      await sleep(1500 * (i + 1));
    }
  }
}

// ── helpers ───────────────────────────────────────────────────────────────────
function pickPosts(did) {
  return (posts[did] ?? [])
    .filter(p => p.k === 'post' && typeof p.x === 'string' && p.x.length >= MIN_LEN)
    .sort((a, b) => b.x.length - a.x.length)
    .slice(0, MAX_POSTS)
    .map(p => p.x);
}

function aggregate(postScores) {
  const scored = postScores.filter(s => !s.skip);
  if (!scored.length) return null;
  const signals = {};
  for (const sig of SIGNALS) {
    const avg = scored.reduce((s, p) => s + (p.signals?.[sig] ?? 0), 0) / scored.length;
    signals[sig] = Math.round(avg * 100) / 100;
  }
  const avgProb = scored.reduce((s, p) => s + (p.ai_probability ?? 0), 0) / scored.length;
  return { signals, avg_ai_probability: Math.round(avgProb * 10) / 10, scored_posts: scored.length };
}

// ── main loop ─────────────────────────────────────────────────────────────────
const existing = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : [];
const done     = new Set(existing.map(r => r.did));
const accounts = survey.slice(0, LIMIT);
const todo     = accounts.filter(a => !done.has(a.did));

console.log(`Accounts to analyze: ${accounts.length}  (${done.size} already done, ${todo.length} remaining)\n`);

const results  = [...existing];
let errors     = 0;
let noEligible = 0;

for (let i = 0; i < todo.length; i++) {
  const a         = todo[i];
  const postTexts = pickPosts(a.did);

  if (!postTexts.length) {
    noEligible++;
    results.push({
      did: a.did, handle: a.handle, isBotLabeled: a.isBotLabeled,
      posts_sampled: 0, posts_scored: 0, posts_skipped_language: 0,
      avg_ai_probability: null, signals: null, post_scores: [],
      note: 'no_eligible_posts',
    });
    continue;
  }

  try {
    const postScores  = await scoreAccount(postTexts);
    await sleep(250);
    const agg         = aggregate(postScores);
    const skippedLang = postScores.filter(s => s.skip).length;

    results.push({
      did:                    a.did,
      handle:                 a.handle,
      isBotLabeled:           a.isBotLabeled,
      posts_sampled:          postTexts.length,
      posts_scored:           agg?.scored_posts ?? 0,
      posts_skipped_language: skippedLang,
      avg_ai_probability:     agg?.avg_ai_probability ?? null,
      signals:                agg?.signals ?? null,
      // per-post detail — text preview only (privacy), not the full post
      post_scores: postScores.map((s, idx) => ({
        length:  postTexts[idx].length,
        preview: postTexts[idx].slice(0, 60) + (postTexts[idx].length > 60 ? '…' : ''),
        ...s,
      })),
    });
  } catch (e) {
    errors++;
    console.error(`\n  error for ${a.handle}: ${e.message}`);
    results.push({
      did: a.did, handle: a.handle, isBotLabeled: a.isBotLabeled,
      posts_sampled: postTexts.length, posts_scored: 0, posts_skipped_language: 0,
      avg_ai_probability: null, signals: null, post_scores: [],
      note: 'api_error',
    });
  }

  if ((i + 1) % 25 === 0) {
    process.stdout.write(`\r  ${done.size + i + 1}/${accounts.length} processed`);
    writeFileSync(OUT, JSON.stringify(results, null, 2));
  }
}

writeFileSync(OUT, JSON.stringify(results, null, 2));

// ── summary ───────────────────────────────────────────────────────────────────
const scored = results.filter(r => r.avg_ai_probability !== null);
const highAI = scored.filter(r => r.avg_ai_probability >= 7).length;
const midAI  = scored.filter(r => r.avg_ai_probability >= 4 && r.avg_ai_probability < 7).length;
const lowAI  = scored.filter(r => r.avg_ai_probability < 4).length;

console.log('\n\nDone.');
console.log(`  ${scored.length} accounts analyzed → ${OUT}`);
console.log(`  ${noEligible} had no eligible posts (< ${MIN_LEN} chars or reposts only)`);
console.log(`  ${errors} API errors`);
console.log('');
console.log('  AI probability distribution:');
console.log(`    7–10 (likely AI):    ${highAI}  (${(100 * highAI / scored.length).toFixed(1)}%)`);
console.log(`    4–6  (ambiguous):    ${midAI}  (${(100 * midAI  / scored.length).toFixed(1)}%)`);
console.log(`    0–3  (likely human): ${lowAI}  (${(100 * lowAI  / scored.length).toFixed(1)}%)`);
console.log('');
console.log('  Signal prevalence (% of scored accounts with signal >= 0.2 avg):');
for (const sig of SIGNALS) {
  const count = scored.filter(r => (r.signals?.[sig] ?? 0) >= 0.2).length;
  console.log(`    ${sig.padEnd(28)} ${String(count).padStart(4)}  (${(100 * count / scored.length).toFixed(1)}%)`);
}
