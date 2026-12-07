/**
 * Pure aggregation for the personal report — the JavaScript port of
 * aggregate.py.
 *
 * Same contract: posts in, report out. No network, no storage, no clock, so it
 * runs unchanged in the browser, in Node for tests, or inside a worker.
 *
 * The two implementations must agree exactly. js/aggregate.test.js proves it
 * against js/fixture.json, which is produced by the Python version, so a
 * divergence fails loudly instead of silently changing someone's report.
 *
 * Two Python behaviours are replicated deliberately, because getting them
 * wrong is invisible until numbers are off by a rounding step:
 *   - round() is half-to-even, not half-up (see roundHalfEven)
 *   - median() of an even-length list is the mean of the middle two
 */

export const DAY_PT = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

/** Weekday each tag implies (Sunday = 0). */
export const TAG_DAY = {
  sundaybunday: 0,
  monochromemonday: 1,
  "penterça": 2,
  suvaquarta: 3,
  cuequinta: 4,
  fcf: 5,
};

export const TAG_ORDER = [
  "sundaybunday",
  "monochromemonday",
  "penterça",
  "suvaquarta",
  "cuequinta",
  "fcf",
];

/** Monday and Friday are each expressed by two tag names. */
export const TAG_GROUPS = {
  sundaybunday: ["sundaybunday"],
  monochromemonday: ["monochromemonday", "mcm"],
  "penterça": ["penterça"],
  suvaquarta: ["suvaquarta"],
  cuequinta: ["cuequinta"],
  fcf: ["fcf", "fatcockfriday"],
};

export const ALL_TAGS = new Set(Object.values(TAG_GROUPS).flat());

/** Variant spellings are reported, never folded — see aggregate.py. */
export const VARIANTS = {
  "pertença": "penterça",
  penterca: "penterça",
  "suva-quarta": "suvaquarta",
};

export const tagLabel = (t) => `#${t}`;

/** Media types the personal report counts: a still image or a video. */
export const MEDIA_TYPES = ["image", "video"];

export const hasMedia = (post) => MEDIA_TYPES.includes(post.embed_type);

// ── numeric helpers ─────────────────────────────────────────────────────

/** Python's round(): ties to even, on the scaled value. */
export function roundHalfEven(x, nd = 0) {
  if (!Number.isFinite(x)) return x;
  const m = Math.pow(10, nd);
  const v = x * m;
  const floor = Math.floor(v);
  const frac = v - floor;
  let r;
  if (Math.abs(frac - 0.5) < 1e-9) {
    r = floor % 2 === 0 ? floor : floor + 1;      // half to even
  } else {
    r = Math.round(v);
  }
  return nd === 0 ? r : r / m;
}

export function pct(n, d) {
  return d ? roundHalfEven((100 * n) / d, 1) : 0;
}

/** Share of the population strictly below `value`, as a percentage. */
export function percentileRank(sortedVals, value) {
  if (!sortedVals.length) return 0;
  let below = 0;
  for (const v of sortedVals) if (v < value) below += 1;
  return roundHalfEven((100 * below) / sortedVals.length, 1);
}

/** Python's statistics.median(). */
export function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Longest run of consecutive ISO weeks.
 *
 * KNOWN LIMITATION, matching the Python version: weeks are (year, week) pairs
 * compared within the same year, so a run crossing New Year is broken. Pinned
 * by test so it cannot be mistaken for correct behaviour.
 */
export function longestStreak(pairs) {
  const seen = new Map();
  for (const w of pairs) seen.set(`${w[0]}-${w[1]}`, w);
  if (!seen.size) return 0;
  const ordered = [...seen.values()].sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  let best = 1;
  let cur = 1;
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const next = ordered[i];
    if (next[0] === prev[0] && next[1] - prev[1] === 1) {
      cur += 1;
      best = Math.max(best, cur);
    } else {
      cur = 1;
    }
  }
  return best;
}

// ── normalisation ───────────────────────────────────────────────────────

export function groupsOf(tags) {
  const set = tags instanceof Set ? tags : new Set(tags || []);
  return TAG_ORDER.filter((t) => TAG_GROUPS[t].some((name) => set.has(name)));
}

/** ISO week of a Date, as [year, week]. */
export function isoWeek(d) {
  const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = date.getUTCDay() || 7;             // Monday = 1 … Sunday = 7
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);  // nearest Thursday
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  return [date.getUTCFullYear(), week];
}

/**
 * Normalise raw posts: tags as a Set, derived weekday/hour/week filled in.
 *
 * Callers only need `created_at` and `tags`, so the Python I/O layer and the
 * browser API layer cannot disagree about how a timestamp maps to a weekday.
 */
export function prepare(rawPosts) {
  return rawPosts.map((raw) => {
    const p = { ...raw };
    let tags = p.tags;
    if (typeof tags === "string") tags = JSON.parse(tags);
    p.tags = tags instanceof Set ? tags : new Set(tags || []);

    if (!p.week) {
      const d = new Date(p.created_at);
      p.dt = d;
      p.dow = d.getUTCDay();            // Sunday = 0, same as Python's (weekday+1)%7
      p.hour = d.getUTCHours();
      p.week = isoWeek(d);
      p._hourSource = "utc";
    } else if (Array.isArray(p.week)) {
      p.week = [p.week[0], p.week[1]];
    }
    p.weekKey = `${p.week[0]}-${p.week[1]}`;
    return p;
  });
}

// ── aggregation ─────────────────────────────────────────────────────────

export function meanAdherence(posts) {
  const on = new Map();
  const tot = new Map();
  for (const p of posts) {
    for (const r of groupsOf(p.tags)) {
      tot.set(r, (tot.get(r) || 0) + 1);
      if (p.dow === TAG_DAY[r]) on.set(r, (on.get(r) || 0) + 1);
    }
  }
  if (!tot.size) return 0;
  let sum = 0;
  for (const r of tot.keys()) sum += pct(on.get(r) || 0, tot.get(r));
  return roundHalfEven(sum / tot.size, 1);
}

/**
 * Start hour of the busiest `width`-hour window and how many posts fall in it.
 * A modal hour is useless at these volumes — see aggregate.py.
 */
export function busiestWindow(hours, width = 3) {
  if (!hours.length) return [0, 0];
  let best = [0, -1];
  for (let start = 0; start < 24; start += 1) {
    const members = new Set();
    for (let i = 0; i < width; i += 1) members.add((start + i) % 24);
    const count = hours.filter((h) => members.has(h)).length;
    // ties broken by earliest start, matching the Python key (count, -start)
    if (count > best[0]) best = [count, start];
  }
  return [best[1], best[0]];
}

export function windowLabel(startBrt, width = 3) {
  const end = (startBrt + width) % 24;
  return `${String(startBrt).padStart(2, "0")}h–${String(end).padStart(2, "0")}h`;
}

/** Unique (year, week) pairs, for longestStreak. */
export function uniqueWeeks(posts) {
  return posts.map((p) => p.week);
}

/** Counter.most_common(): descending by count, ties keep insertion order. */
export function mostCommon(map, limit) {
  const entries = [...map.entries()];
  entries.sort((a, b) => b[1] - a[1]);          // stable sort preserves ties
  return limit === Infinity ? entries : entries.slice(0, limit);
}

export function communityBaseline(rawPosts, { mediaOnly = false } = {}) {
  let posts = prepare(rawPosts);
  if (mediaOnly) posts = posts.filter(hasMedia);
  const by = new Map();
  for (const p of posts) {
    if (!by.has(p.did)) by.set(p.did, []);
    by.get(p.did).push(p);
  }
  const perAuthor = new Map();
  for (const [did, ps] of by) {
    perAuthor.set(did, {
      posts: ps.length,
      likes: ps.reduce((s, x) => s + x.like_count, 0),
      weeks: new Set(ps.map((x) => x.weekKey)).size,
      handle: ps[0].handle,
    });
  }
  const authors = [...perAuthor.values()];
  const allWeeks = new Set(posts.map((p) => p.weekKey));
  return {
    authors: perAuthor.size,
    per_author: perAuthor,
    likes_sorted: authors.map((a) => a.likes).sort((x, y) => x - y),
    posts_sorted: authors.map((a) => a.posts).sort((x, y) => x - y),
    weeks_sorted: authors.map((a) => a.weeks).sort((x, y) => x - y),
    median_likes_per_post: median(posts.map((p) => p.like_count)),
    median_posts_per_author: median(authors.map((a) => a.posts)),
    weeks_in_year: allWeeks.size,
    author_median_likes: median(authors.map((a) => a.likes)),
  };
}

// ── the report ──────────────────────────────────────────────────────────

export function personalReport(handle, rawPosts, base, profile = null,
                               feedsample = null, { mediaOnly = true } = {}) {
  const all = prepare(rawPosts);
  // The personal report counts only posts carrying an image or a video. The
  // caller must supply a base built the same way, or the percentile standings
  // would compare media posts against everyone's.
  const posts = mediaOnly ? all.filter(hasMedia) : all;
  const want = String(handle).toLowerCase();
  const mine = posts.filter((p) => String(p.handle || "").toLowerCase() === want);

  const profileContext = profile
    ? {
        display_name: profile.displayName ?? null,
        followers: profile.followersCount ?? null,
        following: profile.followsCount ?? null,
        account_created: (profile.createdAt || "").slice(0, 10),
        posts_on_account: profile.postsCount ?? null,
        note: "Contexto da conta inteira.",
      }
    : null;

  if (!mine.length) {
    return {
      handle,
      did: null,
      empty: true,
      scope_note: mediaOnly
        ? "Nenhum post com mídia e as tags do calendário em 2026."
        : "Nenhum post com as tags do calendário em 2026.",
      known_limitation:
        "A consulta usa o idioma declarado pelo cliente e não alcança tudo o " +
        "que o índice reporta por tag, então uma ausência aqui não prova que a " +
        "pessoa nunca postou nessas tags.",
      profile_context: profileContext,
      feed_context: feedsample,
    };
  }

  const did = mine[0].did;
  const n = mine.length;
  const likes = mine.reduce((s, p) => s + p.like_count, 0);
  const replies = mine.reduce((s, p) => s + p.reply_count, 0);
  const reposts = mine.reduce((s, p) => s + p.repost_count, 0);

  const perTag = new Map();
  for (const p of mine) for (const t of groupsOf(p.tags)) perTag.set(t, (perTag.get(t) || 0) + 1);

  let onDay = 0;
  let instances = 0;
  for (const p of mine) {
    for (const t of groupsOf(p.tags)) {
      instances += 1;
      if (p.dow === TAG_DAY[t]) onDay += 1;
    }
  }

  const rankLikes = percentileRank(base.likes_sorted, likes);
  const weeksMine = new Set(mine.map((p) => p.weekKey));
  const rankPosts = percentileRank(base.posts_sorted, n);
  const rankWeeks = percentileRank(base.weeks_sorted, weeksMine.size);

  const best = mine.reduce((a, b) => (b.like_count > a.like_count ? b : a));
  const chatty = mine.reduce((a, b) => (b.reply_count > a.reply_count ? b : a));

  // peak hour: count occurrences, keep first-seen order for tie-breaks
  const hourCounts = new Map();
  for (const p of mine) hourCounts.set(p.hour, (hourCounts.get(p.hour) || 0) + 1);
  let peakHour = 0;
  let peakCount = -1;
  for (const [h, c] of hourCounts) if (c > peakCount) { peakHour = h; peakCount = c; }

  const media = new Map();
  for (const p of mine) media.set(p.embed_type, (media.get(p.embed_type) || 0) + 1);

  const cotags = new Map();
  for (const p of mine) for (const t of p.tags) if (!ALL_TAGS.has(t)) cotags.set(t, (cotags.get(t) || 0) + 1);

  const variants = new Map();
  for (const p of mine) {
    let raw = p.tags;
    if (p.tags_json) { try { raw = new Set(JSON.parse(p.tags_json)); } catch { raw = p.tags; } }
    for (const v of raw) if (VARIANTS[v]) variants.set(v, (variants.get(v) || 0) + 1);
  }

  const byMonth = new Map();
  for (const p of mine) {
    const m = String(p.created_at).slice(0, 7);
    byMonth.set(m, (byMonth.get(m) || 0) + 1);
  }

  const hoursBrt = mine.map((p) => (p.hour - 3 + 24) % 24);
  const byTagWindows = TAG_ORDER.filter((t) => (perTag.get(t) || 0) > 0).map((t) => {
    const hs = mine.filter((p) => groupsOf(p.tags).includes(t)).map((p) => (p.hour - 3 + 24) % 24);
    const [start, count] = busiestWindow(hs);
    return { tag: t, window: windowLabel(start), in_window: count, posts: hs.length };
  });

  const withMedia = mine.filter((p) => p.embed_type === "image" || p.embed_type === "video").length;
  const withPicture = mine.filter((p) => p.embed_type === "image" || p.embed_type === "gallery").length;
  const answered = mine.filter((p) => p.reply_count > 0);
  const withReplyCount = posts.filter((p) => p.reply_count > 0);

  const mediaMix = {};
  for (const [k, v] of mostCommon(media, Infinity)) mediaMix[k] = pct(v, n);

  const sortedBy = (key) => [...perTag.entries()].sort((a, b) => b[1] - a[1])[0];

  return {
    handle: mine[0].handle,
    did,
    scope_note: mediaOnly
      ? "Conta apenas posts com foto ou vídeo que carregam as tags do calendário."
      : "Conta apenas posts que carregam as tags do calendário.",
    media_only: mediaOnly,
    known_limitation:
      "A consulta usa o idioma declarado pelo cliente, então posts marcados " +
      "com outro idioma podem ficar de fora.",
    profile_context: profileContext,
    feed_context: feedsample,
    overview: {
      tagged_posts: n,
      likes_received: likes,
      replies_received: replies,
      reposts_received: reposts,
      avg_likes_per_post: roundHalfEven(likes / n, 1),
      first: mine.map((p) => p.created_at).sort()[0].slice(0, 10),
      last: mine.map((p) => p.created_at).sort().at(-1).slice(0, 10),
    },
    standing: {
      percentile_by_likes: rankLikes,
      percentile_by_posts: rankPosts,
      percentile_by_weeks: rankWeeks,
      top_pct_by_likes: roundHalfEven(100 - rankLikes, 1),
      top_pct_by_posts: roundHalfEven(100 - rankPosts, 1),
      top_pct_by_weeks: roundHalfEven(100 - rankWeeks, 1),
      likes_multiple: base.median_likes_per_post
        ? roundHalfEven(likes / n / base.median_likes_per_post, 1) : null,
      authors_total: base.authors,
      community_median_likes_per_author: base.author_median_likes,
      community_median_likes_per_post: base.median_likes_per_post,
      your_likes_multiple_of_median: base.author_median_likes
        ? roundHalfEven(likes / base.author_median_likes, 1) : null,
    },
    tags: {
      by_tag: Object.fromEntries(TAG_ORDER.map((t) => [t, perTag.get(t) || 0])),
      tags_used: TAG_ORDER.filter((t) => perTag.get(t)).length,
      signature: perTag.size ? sortedBy()[0] : null,
      adherence: instances ? pct(onDay, instances) : 0,
      on_own_day: onDay,
      tag_instances: instances,
      variant_spellings: Object.fromEntries(variants),
    },
    devotion: {
      weeks_active: weeksMine.size,
      weeks_in_year: base.weeks_in_year,
      weeks_share: pct(weeksMine.size, base.weeks_in_year),
      longest_streak: longestStreak(uniqueWeeks(mine)),
      // Python takes weeks_sorted[len // 2] here, i.e. the upper median of an
      // even-length list -- not statistics.median(). Must match exactly.
      community_median_weeks: base.weeks_sorted.length
        ? base.weeks_sorted[Math.floor(base.weeks_sorted.length / 2)] : 0,
      by_month: Object.fromEntries([...byMonth.entries()].sort()),
      busiest_month: [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null,
    },
    best_post: {
      uri: best.uri, likes: best.like_count, replies: best.reply_count,
      reposts: best.repost_count, date: best.created_at.slice(0, 10),
      text: (best.text || "").slice(0, 160),
    },
    most_discussed: {
      uri: chatty.uri, likes: chatty.like_count, replies: chatty.reply_count,
      date: chatty.created_at.slice(0, 10), text: (chatty.text || "").slice(0, 160),
    },
    rhythm: {
      by_tag: byTagWindows,
      peak_hour_utc: `${String(peakHour).padStart(2, "0")}:00`,
      peak_hour_brt: `${String((peakHour - 3 + 24) % 24).padStart(2, "0")}:00`,
      peak_hour_share: pct(peakCount, n),
      by_day: Object.fromEntries(
        DAY_PT.map((d, i) => [d, mine.filter((p) => p.dow === i).length]),
      ),
    },
    replies: {
      tagged_posts: n,
      posts_with_reply: answered.length,
      coverage: pct(answered.length, n),
      given_reply_mean: answered.length
        ? roundHalfEven(answered.reduce((s, p) => s + p.reply_count, 0) / answered.length, 2)
        : 0,
      // In the browser `posts` is only the visitor's own, so a community figure
      // must come from the shipped baseline. Fall back to the post set for the
      // server-side path, where `posts` really is the whole population.
      community_coverage: base.community_reply_coverage
        ?? pct(withReplyCount.length, posts.length),
      community_given_reply_mean: base.community_given_reply_mean
        ?? (withReplyCount.length
            ? roundHalfEven(
                withReplyCount.reduce((s, p) => s + p.reply_count, 0)
                / withReplyCount.length, 2)
            : 0),
    },
    community: {
      mean_adherence: base.mean_adherence ?? meanAdherence(posts),
      with_picture_share: pct(posts.filter((p) => p.has_picture).length, posts.length),
    },
    media: {
      mix: mediaMix,
      with_picture_share: pct(withPicture, n),
      with_media_share: pct(withMedia, n),
      community_with_picture_share: pct(
        posts.filter((p) => p.has_picture).length, posts.length),
      community_with_media_share: base.community_with_media_share
        ?? pct(posts.filter((p) => ["image", "video"].includes(p.embed_type)).length,
               posts.length),
    },
    cotags: { top: mostCommon(cotags, 10) },
  };
}
