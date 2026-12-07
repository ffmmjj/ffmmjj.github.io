/**
 * Render the personal report as a deck, in the browser.
 *
 * Builds the same slides and class names as slideshow_personal.py, but from a
 * report object produced by js/aggregate.js?v=b8f96eca. The stylesheet is js/deck.css?v=a36492ac,
 * emitted from deckkit.CSS, so both decks keep one visual language.
 *
 * The Python renderer remains the reference for the server-side artifact; this
 * one exists because the browser has no Python.
 */

import { DAY_PT, TAG_ORDER } from "./aggregate.js?v=b8f96eca";

const HUE = {
  sundaybunday: "198",
  monochromemonday: "240",
  "penterça": "268",
  suvaquarta: "152",
  cuequinta: "32",
  fcf: "350",
};

const MEDIA_PT = {
  image: "imagem", video: "vídeo", gallery: "galeria",
  external: "link externo", record: "citação", none: "sem mídia",
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** pt-BR numbering, matching render_personal.fmt. */
function fmt(n) {
  if (typeof n !== "number") return esc(n);
  if (Number.isInteger(n)) return n.toLocaleString("pt-BR");
  const s = n.toFixed(1);
  return s.endsWith(".0") ? Math.round(n).toLocaleString("pt-BR")
                          : s.replace(".", ",");
}
const pctf = (n) => `${String(Number(n).toFixed(1)).replace(/\.0$/, "").replace(".", ",")}%`;
const dec1 = (n) => Number(n).toFixed(1).replace(".", ",");
const bskyUrl = (uri) => {
  const p = String(uri).split("/");
  return `https://bsky.app/profile/${p[2]}/post/${p[4]}`;
};

const stat = (label, value, sub = "") => `
  <div class="stat"><div class="sv">${esc(value)}</div>
  <div class="sl">${esc(label)}</div>
  ${sub ? `<div class="ss">${esc(sub)}</div>` : ""}</div>`;

const slide = (inner, i) =>
  `<section class="slide" data-i="${i}" aria-hidden="true">${inner}</section>`;

// ── components ──────────────────────────────────────────────────────────

function tagBars(byTag) {
  const peak = Math.max(...TAG_ORDER.map((t) => byTag[t] || 0), 1);
  const rows = TAG_ORDER.map((t) => {
    const n = byTag[t] || 0;
    const hue = HUE[t] || "213";
    return `<div class="brow" style="opacity:${n ? 1 : 0.4}">
      <div class="blab" style="--h:${hue}">#${esc(t)}</div>
      <div class="btrack"><div class="bfill" style="--w:${n ? (n / peak) * 100 : 0}%;
        background:hsl(${hue} 70% 55% / .85)"></div></div>
      <div class="bval">${n}<span>${n ? "posts" : "nunca"}</span></div></div>`;
  }).join("");
  return `<div class="bars" style="width:min(720px,90vw);margin:0 auto">${rows}</div>`;
}

function dayGrid(byDay) {
  const vals = DAY_PT.map((d) => byDay[d] || 0);
  const peak = Math.max(...vals, 1);
  const cells = DAY_PT.map((d, i) => `<div class="dcell" style="--a:${vals[i] / peak}"
    title="${esc(d)}: ${vals[i]}"><b>${vals[i] || ""}</b>
    <em>${esc(d.slice(0, 3))}</em></div>`).join("");
  return `<div class="dgrid">${cells}</div>`;
}

function monthBars(byMonth) {
  const entries = Object.entries(byMonth || {}).sort();
  if (!entries.length) return '<p class="note">sem dados mensais</p>';
  const peak = Math.max(...entries.map(([, v]) => v), 1);
  const cells = entries.map(([m, v]) => `<div class="mcell">
    <div class="mbar" style="--h:${Math.max(4, (v / peak) * 100)}%"><span>${v}</span></div>
    <em>${esc(m.slice(5))}</em></div>`).join("");
  return `<div class="mgrid">${cells}</div>`;
}

// ── the deck ────────────────────────────────────────────────────────────

export function renderPersonalDeck(report) {
  // The empty report has no overview/tags/rhythm, so this check must come
  // before anything dereferences them.
  if (report.empty) {
    return [slide(`
      <div class="pad center">
        <div class="kick">Bluesky · 2026 · retrospectiva 🚫 pessoal</div>
        <h1>Nenhum post<br><em>com essas tags</em></h1>
        <div class="sub2">@${esc(report.handle)}</div>
        <p class="sub" style="max-width:56ch;margin:18px auto 0;text-align:center">
        Não encontramos posts seus com foto ou vídeo e as tags do calendário
        em 2026.</p>
        <p class="note" style="max-width:54ch;margin:22px auto 0;text-align:center">
        ${esc(report.known_limitation || "")}</p>
      </div>`, 0)];
  }

  const { overview: o, standing: st, tags: r, devotion: dev,
          rhythm: rh, media: md, replies: rep } = report;
  const pc = report.profile_context || {};
  const byTag = r.by_tag || {};
  const sig = r.signature;
  const sigN = sig ? (byTag[sig] || 0) : 0;
  const unused = TAG_ORDER.filter((t) => !byTag[t]);
  const slides = [];
  let i = 0;

  slides.push(slide(`
    <div class="pad center">
      <div class="kick">Bluesky · 2026 · retrospectiva 🚫 pessoal</div>
      <h1>O ano de<br><em>@${esc(String(report.handle).split(".")[0])}</em></h1>
      <div class="sub2">${esc(pc.display_name || report.handle)}</div>
      <div class="range" style="margin-top:10px">${fmt(o.tagged_posts)} posts com tag
      e mídia · ${esc(o.first)} → ${esc(o.last)}</div>
    </div>`, i++));

  slides.push(slide(`
    <div class="pad">
      <div class="kick">01 · onde você está</div>
      <h2>Entre ${fmt(st.authors_total)} autores</h2>
      <p class="sub">Comparação com todos que postaram nas tags do calendário em 2026.</p>
      <div class="tiles" style="margin-top:0">
        ${stat("por likes", `top ${pctf(st.top_pct_by_likes)}`, `${fmt(o.likes_received)} likes`)}
        ${stat("por nº de posts", `top ${pctf(st.top_pct_by_posts)}`, `${o.tagged_posts} posts`)}
        ${stat("por semanas", `top ${pctf(st.top_pct_by_weeks)}`, `${dev.weeks_active} semanas`)}
      </div>
      <p class="note">A mediana da comunidade é de
      ${fmt(st.community_median_likes_per_post)} likes por post. Você fez
      <b>${fmt(o.avg_likes_per_post)}</b>${st.likes_multiple
        ? ` &mdash; <b>${dec1(st.likes_multiple)}×</b> a mediana` : ""}.</p>
    </div>`, i++));

  if (sig) {
    const day = {
      sundaybunday: "domingo", monochromemonday: "segunda", "penterça": "terça",
      suvaquarta: "quarta", cuequinta: "quinta", fcf: "sexta",
    }[sig];
    slides.push(slide(`
      <div class="pad sig">
        <div class="eyebrow">sua tag mais frequente</div>
        <div class="tag" style="--h:${HUE[sig]}">#${esc(sig)}</div>
        <div class="facts">
          <div class="fact"><b>${sigN}</b><span>posts</span></div>
          <div class="fact"><b>${pctf((100 * sigN) / Math.max(1, o.tagged_posts))}</b>
            <span>dos seus posts</span></div>
          <div class="fact"><b>${esc(day)}</b><span>o dia da tag</span></div>
        </div>
        <p class="note">Você usou ${r.tags_used} das seis tags do calendário
        &mdash; e ${esc(sig)} foi a que mais apareceu.</p>
      </div>`, i++));
  }

  slides.push(slide(`
    <div class="pad">
      <div class="kick">${String(i).padStart(2, "0")} · suas tags</div>
      <h2>Como você se distribui</h2>
      <p class="sub">Posts por tag ao longo do ano.</p>
      ${tagBars(byTag)}
      ${unused.length ? `<p class="note">Você nunca usou ${unused
        .map((t) => `<code>#${esc(t)}</code>`).join(" nem ")}.</p>` : ""}
    </div>`, i++));

  slides.push(slide(`
    <div class="pad center">
      <div class="kick">${String(i).padStart(2, "0")} · aderência ao calendário</div>
      <h2>Quando você posta</h2>
      <p class="sub" style="text-align:center">Distribuição dos seus posts pelos dias
      da semana. A comunidade acerta o dia da própria tag em
      ${pctf(report.community.mean_adherence)}.</p>
      ${dayGrid(rh.by_day)}
      <p class="note">Sua taxa: <b>${pctf(r.adherence)}</b>
      (${r.on_own_day} de ${r.tag_instances} marcações no dia da própria tag).</p>
    </div>`, i++));

  slides.push(slide(`
    <div class="pad center">
      <div class="kick">${String(i).padStart(2, "0")} · participação</div>
      <h2>${pctf(dev.weeks_share)} do ano</h2>
      <p class="sub" style="text-align:center">Meses em que você apareceu. A comunidade
      tem mediana de ${fmt(dev.community_median_weeks)} semanas ativas.</p>
      ${monthBars(dev.by_month)}
      <p class="note">${dev.weeks_active} de ${dev.weeks_in_year} semanas ·
      maior sequência: <b>${dev.longest_streak}</b> ·
      mês mais ativo: <b>${esc((dev.busiest_month || "").slice(0, 7))}</b></p>
    </div>`, i++));

  slides.push(slide(`
    <div class="pad">
      <div class="kick">${String(i).padStart(2, "0")} · seus dois posts</div>
      <h2>O que mais rendeu</h2>
      <p class="sub">Mais curtido, e mais comentado.</p>
      <div class="post" style="margin-bottom:12px">
        <div class="txt">${esc(report.best_post.text || "(sem texto)")}</div>
        <div class="meta"><b>${fmt(report.best_post.likes)}</b> likes ·
        ${fmt(report.best_post.replies)} respostas · ${esc(report.best_post.date)}</div>
        <a href="${bskyUrl(report.best_post.uri)}" target="_blank" rel="noreferrer">ver no Bluesky →</a>
      </div>
      <div class="post">
        <div class="txt">${esc(report.most_discussed.text || "(sem texto)")}</div>
        <div class="meta"><b>${fmt(report.most_discussed.replies)}</b> respostas ·
        ${fmt(report.most_discussed.likes)} likes · ${esc(report.most_discussed.date)}</div>
        <a href="${bskyUrl(report.most_discussed.uri)}" target="_blank" rel="noreferrer">ver no Bluesky →</a>
      </div>
      <p class="note">${pctf(rep.coverage)} dos seus posts receberam alguma resposta
      &mdash; a comunidade fica em ${pctf(rep.community_coverage)}. Quando recebem,
      a média é de <b>${dec1(rep.given_reply_mean)}</b> respostas, contra
      ${dec1(rep.community_given_reply_mean)} da comunidade.</p>
    </div>`, i++));

  const mix = Object.entries(md.mix || {})
    .map(([k, v]) => `${MEDIA_PT[k] || k} ${pctf(v)}`).join(", ");
  const windows = (rh.by_tag || []).map((w) => `
    <div class="trow" style="--h:${HUE[w.tag] || 213}">
      <span class="tname">#${esc(w.tag)}</span>
      <span class="twin">${esc(w.window)}</span>
      <span class="tcnt">${w.in_window} de ${w.posts}</span></div>`).join("");

  slides.push(slide(`
    <div class="pad center">
      <div class="kick">${String(i).padStart(2, "0")} · horário e formato</div>
      <h2>Seu pico é às ${esc(rh.peak_hour_brt)}</h2>
      <p class="sub" style="text-align:center">Horário de Brasília &mdash;
      ${pctf(rh.peak_hour_share)} dos seus posts caem nessa hora.</p>
      <div class="tiles" style="margin-top:0">
        ${stat("com mídia", pctf(md.with_media_share), `comunidade: ${pctf(md.community_with_media_share)}`)}
        ${stat("com resposta", pctf(rep.coverage), `comunidade: ${pctf(rep.community_coverage)}`)}
        ${stat("respostas quando há", dec1(rep.given_reply_mean), `comunidade: ${dec1(rep.community_given_reply_mean)}`)}
      </div>
      <p class="note">Mídia: ${esc(mix)}.</p>
      ${windows ? `<div class="twins">${windows}</div>` : ""}
    </div>`, i++));

  slides.push(slide(`
    <div class="pad center">
      <h1 class="end">Fim 🍑 🥵</h1>
    </div>`, i++));

  return slides;
}

/** Mount a deck into #deck and wire the shared navigation script. */
export function mountDeck(slides, { title } = {}) {
  const deck = document.getElementById("deck");
  deck.innerHTML = slides.join("");
  const dots = document.getElementById("dots");
  dots.innerHTML = slides.map((_, i) =>
    `<button class="dot" data-goto="${i}" aria-label="slide ${i + 1}"></button>`).join("");
  if (title) document.title = title;
  // deck.js?v=25c83705 is a classic IIFE that reads the DOM on load
  const s = document.createElement("script");
  s.src = "./js/deck.js?v=25c83705";
  document.body.appendChild(s);
}
