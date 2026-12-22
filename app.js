/*
 * HMP Hiring site.
 *
 * A static page: it signs the team in with Google through the HMP Brain (Supabase),
 * then reads and saves through a few database functions. Access is decided in the
 * database, not here: only a Google sign-in at @handymanmarketingpros.com gets data.
 * Scores and averages are worked out in the database too; this page only shows them.
 *
 * The look follows the HMP client portal: navy bar and hero, white cards, blue buttons.
 */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://ofrfuxsjaijetceldrmv.supabase.co';
  // Publishable key: safe to ship in a web page. It grants nothing without a team sign-in.
  const SUPABASE_KEY = 'sb_publishable_q2A-iZr69_rWSIzQhWR9iQ_vji2kdc-';
  const TEAM_DOMAIN = 'handymanmarketingpros.com';
  const DOC_KINDS = [
    ['interview_transcript', 'Interview transcript'],
    ['resume_text', 'Resume'],
    ['agency_intro_email', 'Agency introduction'],
    ['video_intro_transcript', 'Video introduction (transcript)'],
  ];
  const SCORE_CHOICES = ['5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1'];
  // The hiring stages, in board order, with the group that decides each one's color.
  const STAGES = [
    ['applied', 'Applied', 'ours'], ['screening', 'Screening', 'ours'], ['loom_requested', 'Video requested', 'theirs'],
    ['loom_received', 'Video received', 'ours'], ['interview', 'Interview', 'talk'], ['offer', 'Offer', 'win'],
    ['hired', 'Hired', 'win'], ['rejected', 'Rejected', 'closed'], ['withdrawn', 'Withdrawn', 'closed'],
  ];
  const CLOSED = ['rejected', 'withdrawn'];
  const stageOf = (stage) => STAGES.find((x) => x[0] === stage) || [stage, stage, 'ours'];
  const stageLabel = (stage) => stageOf(stage)[1];
  const STALE_MS = 2 * 60 * 1000;
  // Names that keep their capitals when a note's heading is shown in sentence case.
  const PROPER = ['AI', 'HMP', 'GoStaffy', 'Brad', 'Ferris', 'Gia', 'Jason', 'Coby', 'Lauren', 'Claude', 'Francisco', 'U.S.', 'CV', 'SEO', 'L10', 'Fathom', 'Zoom', 'Loom', 'Indeed', 'LinkedIn'];

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const app = document.getElementById('app');
  const state = {
    data: null,
    session: null,
    proper: new Map(),
    openAreas: new Set(),
    openNotes: new Map(),
    allNotes: false,
    docs: new Map(),
    filter: { stage: 'active', q: '', video: false },
    board: { q: '', closed: false, video: false },
    loadedAt: 0,
    onVisible: null,
    flash: '',
  };

  // ---------- small helpers
  const has = (v) => v != null && v !== '';
  const fmtScore = (v) => (v == null || v === '' || isNaN(+v)) ? '\u2014' : (+v).toFixed(1);
  const isLink = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const dateOf = (v) => { const t = v ? new Date(v) : null; return t && !isNaN(t) ? dayFormat.format(t) : ''; };
  const rowsOf = (id) => (state.data && state.data[id]) || [];
  const sameId = (id) => (x) => String(x.application_id) === String(id);
  const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : undefined);
  const isScored = (r) => +r.scorecards > 0 || has(r.ai_score);
  const isInterviewed = (r) => ['interview', 'offer', 'hired'].includes(r.stage);
  const hasVideo = (r) => isLink(r.video_url);
  const byScore = (a, b) => (has(b.our_score) ? +b.our_score : -1) - (has(a.our_score) ? +a.our_score : -1) || String(a.name).localeCompare(String(b.name));
  const candidateUrl = (id) => '#/c/' + encodeURIComponent(id);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const matches = (r, q) => !q || ((r.name || '') + ' ' + (r.location || '')).toLowerCase().includes(q);

  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function link(cls, text, href, newTab) {
    const a = node('a', cls, text);
    a.href = href;
    if (newTab) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return a;
  }

  function checkbox(text, checked, onChange) {
    const label = node('label', 'check');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = checked;
    box.onchange = () => onChange(box.checked);
    label.append(box, node('span', null, text));
    return label;
  }

  // A candidate's name as a link to their page.
  function nameLink(r, cls) {
    return link(cls ? 'name ' + cls : 'name', r.name || '\u2014', candidateUrl(r.application_id));
  }

  // The colored label for a stage.
  function badge(r) {
    const b = node('span', 'stage', r.stage_label || stageLabel(r.stage) || '\u2014');
    b.dataset.kind = stageOf(r.stage)[2];
    return b;
  }

  // The button that opens a candidate's video in a new tab, or nothing when they have none.
  function videoLink(r, label, cls) {
    if (!hasVideo(r)) return null;
    const a = link('btn vid ' + (cls || 'small'), null, r.video_url, true);
    a.draggable = false;
    a.title = 'Opens the video in a new tab';
    a.setAttribute('aria-label', 'Watch the video from ' + (r.name || 'this candidate') + ' (opens in a new tab)');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 12 12');
    icon.setAttribute('aria-hidden', 'true');
    const tri = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tri.setAttribute('d', 'M2.5 1.2v9.6L11 6z');
    icon.append(tri);
    a.append(icon, label || 'Video');
    return a;
  }

  // The short facts under a candidate's name, one per line.
  function factLines(r, withApplied) {
    const box = node('div', 'lines');
    if (r.location) box.append(node('span', null, r.location));
    if (r.experience) box.append(node('span', null, 'Experience: ' + r.experience));
    const when = withApplied ? dateOf(r.applied_at) : '';
    const via = [r.channel ? 'Through ' + r.channel : '', when ? 'applied ' + when : ''].filter(Boolean).join(', ');
    if (via) box.append(node('span', null, via.charAt(0).toUpperCase() + via.slice(1)));
    return box;
  }

  // The two headline scores as boxes. Returns nothing when there are no scores at all.
  function scoreBoxes(r) {
    if (!has(r.our_score) && !has(r.ai_score)) return null;
    const list = node('ul', 'kpis');
    [['Our score', r.our_score], ['AI score', r.ai_score]].forEach(([label, v]) => {
      const li = node('li');
      li.append(node('b', null, fmtScore(v)), node('span', null, label));
      list.append(li);
    });
    return list;
  }

  // A note's heading is stored in capitals. Show it in sentence case, keeping names as they are written.
  function sentenceCase(text) {
    const lowered = String(text).toLowerCase().replace(/[a-z\u00c0-\u00ff][a-z\u00c0-\u00ff0-9.]*/g, (w) =>
      state.proper.get(w) || (w.endsWith('.') && state.proper.has(w.slice(0, -1)) ? state.proper.get(w.slice(0, -1)) + '.' : w));
    return lowered.replace(/^([^a-z\u00c0-\u00ff]*)([a-z\u00e0-\u00ff])/i, (m, a, b) => a + b.toUpperCase());
  }

  // Turns plain notes into headings, lists and paragraphs: a line in capitals is a heading,
  // a line that starts with "- " or "1. " is a list item.
  function rich(text) {
    const box = node('div', 'rich');
    let list = null;
    String(text == null ? '' : text).split(/\r?\n/).forEach((raw) => {
      const line = raw.trim();
      if (!line) { list = null; return; }
      const item = line.match(/^(?:[-\u2022]|(\d+)[.)])\s+(.*)$/);
      if (item) {
        const tag = item[1] ? 'ol' : 'ul';
        if (!list || list.tagName.toLowerCase() !== tag) { list = node(tag); box.append(list); }
        list.append(node('li', null, item[2]));
        return;
      }
      list = null;
      const aside = line.match(/^(.*?)(\s*\(.*\))$/);
      const lead = aside ? aside[1] : line;
      if (/[A-Z]/.test(lead) && lead === lead.toUpperCase() && lead.length <= 60) {
        const head = node('h4', null, sentenceCase(lead));
        if (aside) head.append(node('span', null, aside[2]));
        box.append(head);
        return;
      }
      box.append(node('p', null, line));
    });
    return box;
  }

  // One table of scores: a row per area and, for each candidate, a column per interviewer plus one for the AI.
  // opts.names adds the candidates' names on top, opts.allNotes shows every note, opts.toggle makes areas clickable.
  function scoreMatrix(people, opts) {
    const sc = rowsOf('scorecards');
    const tot = rowsOf('score_totals');
    const ai = rowsOf('ai_scores');
    const cols = people.map((r) => {
      const id = String(r.application_id);
      const mine = sc.filter(sameId(id));
      const team = Array.from(new Set(mine.map((x) => x.interviewer))).sort((a, b) => String(a).localeCompare(String(b)));
      const aiRows = ai.filter(sameId(id));
      return { r, id, mine, team, aiRows, span: team.length + (aiRows.length ? 1 : 0) };
    }).filter((c) => c.span > 0);
    if (!cols.length) return null;
    const total = cols.reduce((n, c) => n + c.span, 0);
    const areaOrder = new Map();
    cols.forEach((c) => c.mine.concat(c.aiRows).forEach((x) => {
      const o = +x.area_order;
      if (!areaOrder.has(x.area) || o < areaOrder.get(x.area)) areaOrder.set(x.area, o);
    }));
    const areas = Array.from(areaOrder).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
    const aiClass = (c) => 'mx-ai' + (c.team.length ? '' : ' mx-first');
    const value = (x) => (has(x.score) ? node('span', 'mx-num', String(+x.score)) : node('span', 'mx-text', x.score_text || '\u2014'));

    const table = node('table', cols.length === 1 ? 'mx mx-one' : 'mx');
    const thead = node('thead');
    if (opts.names) {
      const top = node('tr');
      top.append(node('th', 'mx-label', ''));
      cols.forEach((c) => {
        const th = node('th', 'mx-person mx-first');
        th.colSpan = c.span;
        const who = node('div', 'mx-who');
        who.append(nameLink(c.r), badge(c.r));
        const vid = videoLink(c.r, 'Video');
        if (vid) who.append(vid);
        th.append(who);
        top.append(th);
      });
      thead.append(top);
    }
    const sub = node('tr');
    sub.append(node('th', 'mx-label', 'Area'));
    cols.forEach((c) => {
      c.team.forEach((who, i) => sub.append(node('th', i === 0 ? 'mx-first' : null, who)));
      if (c.aiRows.length) sub.append(node('th', aiClass(c), 'AI'));
    });
    thead.append(sub);

    const tbody = node('tbody');
    const overall = node('tr', 'mx-overall');
    overall.append(node('td', 'mx-label', 'Overall'));
    cols.forEach((c) => {
      if (c.team.length) {
        const td = node('td', 'mx-first');
        td.colSpan = c.team.length;
        td.append(node('span', 'mx-big', fmtScore(c.r.our_score)), node('span', 'mx-cap', 'Our score'));
        overall.append(td);
      }
      if (c.aiRows.length) {
        const td = node('td', aiClass(c));
        td.append(node('span', 'mx-big', fmtScore(c.r.ai_score)), node('span', 'mx-cap', 'AI score'));
        overall.append(td);
      }
    });
    tbody.append(overall);

    if (cols.some((c) => c.team.length > 1)) {
      const avg = node('tr');
      avg.append(node('td', 'mx-label', 'Each person\u2019s average'));
      cols.forEach((c) => {
        c.team.forEach((who, i) => {
          const t = tot.find((x) => String(x.application_id) === c.id && x.interviewer === who);
          const td = node('td', i === 0 ? 'mx-first' : null);
          td.append(t ? node('span', 'mx-num', fmtScore(t.avg_score)) : node('span', 'mx-text', '\u2014'));
          avg.append(td);
        });
        if (c.aiRows.length) avg.append(node('td', aiClass(c), ''));
      });
      tbody.append(avg);
    }

    areas.forEach((area) => {
      const open = !!opts.allNotes || state.openAreas.has(area);
      const tr = node('tr');
      const label = node('td', 'mx-label');
      if (opts.toggle && !opts.allNotes) {
        const b = node('button', 'mx-area');
        b.type = 'button';
        b.setAttribute('aria-expanded', open ? 'true' : 'false');
        b.append(node('span', 'mx-chev'), node('span', null, area));
        b.onclick = () => {
          if (state.openAreas.has(area)) state.openAreas.delete(area); else state.openAreas.add(area);
          opts.toggle();
        };
        label.append(b);
      } else {
        label.textContent = area;
      }
      tr.append(label);
      const groups = [];
      cols.forEach((c) => {
        const notes = [];
        const teamNums = [];
        c.team.forEach((who, i) => {
          const x = c.mine.find((y) => y.interviewer === who && y.area === area);
          const td = node('td', i === 0 ? 'mx-first' : null);
          if (x) {
            td.append(value(x));
            if (has(x.score)) teamNums.push(+x.score);
            if (x.note) notes.push({ who, note: x.note });
          } else {
            td.append(node('span', 'mx-text', '\u2014'));
          }
          tr.append(td);
        });
        if (c.aiRows.length) {
          const x = c.aiRows.find((y) => y.area === area);
          const td = node('td', aiClass(c));
          if (x) {
            const v = value(x);
            if (has(x.score) && teamNums.length && Math.abs(+x.score - mean(teamNums)) >= 2) {
              v.classList.add('mx-gap');
              v.title = 'The AI is 2 or more points away from the team here';
            }
            td.append(v);
            if (x.note) notes.push({ who: 'AI', note: x.note });
          } else {
            td.append(node('span', 'mx-text', '\u2014'));
          }
          tr.append(td);
        }
        groups.push({ c, notes });
      });
      tbody.append(tr);
      if (open) {
        const ntr = node('tr', 'mx-notes');
        const group = (g) => {
          const box = node('div', 'mx-notegroup');
          if (!g.notes.length) box.append(node('p', 'mx-text', 'No notes for this area.'));
          g.notes.forEach((n) => {
            const line = node('p');
            line.append(node('b', null, n.who + ': '), n.note);
            box.append(line);
          });
          return box;
        };
        if (cols.length === 1) {
          // One candidate: the notes run the full width of the table.
          const td = node('td', 'mx-wide');
          td.colSpan = total + 1;
          td.append(group(groups[0]));
          ntr.append(td);
        } else {
          // Several candidates: each one's notes sit under their own columns.
          ntr.append(node('td', 'mx-label', ''));
          groups.forEach((g) => {
            const td = node('td', 'mx-first');
            td.colSpan = g.c.span;
            td.append(group(g));
            ntr.append(td);
          });
        }
        tbody.append(ntr);
      }
    });
    table.append(thead, tbody);
    return table;
  }

  function matrixLegend() {
    const p = node('p', 'small-text legend');
    p.append(node('span', 'mx-num mx-gap', '2'), ' A highlighted AI score is 2 or more points away from the team\u2019s.');
    return p;
  }

  // Each interviewer's full interview notes for one candidate, then the AI's assessment, as cards.
  function interviewCards(id) {
    const head = (title, sub) => {
      const h = node('div', 'ncard-head');
      h.append(node('h3', null, title));
      if (sub) h.append(node('span', null, sub));
      return h;
    };
    const cards = rowsOf('team_notes').filter(sameId(id)).filter((x) => x.kind_label === 'Interview notes')
      .sort((a, b) => String(a.author).localeCompare(String(b.author)))
      .map((x) => {
        const card = node('article', 'ncard');
        card.append(head(x.author || 'Team', ['Interview notes', dateOf(x.noted_at)].filter(Boolean).join(', ')));
        card.append(x.details ? rich(x.details) : node('p', 'ncard-lead', x.summary || '\u2014'));
        return card;
      });
    const a = rowsOf('ai_summary').find(sameId(id));
    if (a) {
      const card = node('article', 'ncard ai');
      card.append(head('AI assessment', ['A second opinion, kept apart from the team\u2019s scores', dateOf(a.assessed_at)].filter(Boolean).join(', ')));
      if (a.summary) card.append(node('p', 'ncard-lead', a.summary));
      if (a.details) card.append(rich(a.details));
      cards.push(card);
    }
    return cards;
  }

  // Recaps and other notes for one candidate: a line each, with the full text one click away.
  function otherNotes(id) {
    return rowsOf('team_notes').filter(sameId(id))
      .filter((x) => x.kind_label !== 'Interview notes')
      .sort((a, b) => String(b.noted_at).localeCompare(String(a.noted_at)))
      .map((x) => {
        const li = node('li');
        const top = node('div', 'onote-top');
        top.append(node('span', 'label', x.kind_label || 'Note'), node('span', 'small-text', [x.author, dateOf(x.noted_at)].filter(Boolean).join(', ')));
        li.append(top, node('p', null, x.summary || '\u2014'));
        if (x.details) {
          const det = node('details', 'more');
          det.append(node('summary', null, 'Read the full note'), rich(x.details));
          li.append(det);
        }
        return li;
      });
  }

  function card(title, lede, id) {
    const s = node('section', 'card');
    if (id) s.id = id;
    if (title) {
      const head = node('div', 'card-head');
      head.append(node('h2', null, title));
      if (lede) head.append(node('p', 'muted', lede));
      s.append(head);
    }
    return s;
  }

  // ---------- page frame
  function topBar(current, wide) {
    const bar = node('header', 'bar' + (wide ? ' wide' : ''));
    const inner = node('div', 'bar-in');
    inner.append(link('brand', 'HMP Hiring', '#/'));
    if (current !== null) {
      const who = node('div', 'who');
      const email = state.session && state.session.user ? state.session.user.email : '';
      if (email) who.append(node('span', null, email));
      const out = node('button', 'who-out', 'Sign out');
      out.type = 'button';
      out.onclick = signOut;
      who.append(out);
      inner.append(who);
    }
    bar.append(inner);
    if (current !== null) {
      const nav = node('nav', 'nav');
      nav.setAttribute('aria-label', 'Pages');
      [['#/', 'Candidates', 'list'], ['#/board', 'Board', 'board'], ['#/compare', 'Compare', 'compare']].forEach(([href, label, key]) => {
        const a = link(null, label, href);
        if (key === current) a.setAttribute('aria-current', 'page');
        nav.append(a);
      });
      bar.append(nav);
    }
    return bar;
  }

  // hero: { title, lede, back: [label, href], badge, lift, slim, wide }
  function frame(current, hero, ...content) {
    const main = node('main', 'wrap' + (hero.lift ? ' lift' : '') + (hero.wide ? ' wide' : ''));
    main.id = 'main';
    main.tabIndex = -1;
    main.append(...content.filter(Boolean));

    const skip = node('a', 'skip', 'Skip to the main content');
    skip.href = location.hash || '#/';
    skip.onclick = (ev) => { ev.preventDefault(); main.focus(); };

    const top = node('div', 'hero' + (hero.lift ? '' : ' flat') + (hero.slim ? ' slim' : '') + (hero.wide ? ' wide' : ''));
    const inner = node('div', 'wrap');
    if (hero.back) inner.append(link('back', hero.back[0], hero.back[1]));
    const h1 = node('h1', null, hero.title);
    if (hero.badge) {
      const row = node('div', 'hero-title');
      row.append(h1, hero.badge);
      inner.append(row);
    } else {
      inner.append(h1);
    }
    if (hero.lede) inner.append(node('p', 'lede', hero.lede));
    top.append(inner);

    document.title = hero.title + ' | HMP Hiring';
    app.replaceChildren(skip, topBar(current, hero.wide), top, main);
    window.scrollTo(0, 0);
  }

  // A plain screen for signing in, loading and problems.
  function stateScreen(title, text, ...extra) {
    const top = node('div', 'hero');
    const inner = node('div', 'wrap');
    inner.append(node('h1', null, title));
    if (text) inner.append(node('p', 'lede', text));
    top.append(inner);
    const main = node('main', 'wrap lift');
    const kids = extra.filter(Boolean);
    if (kids.length) {
      const box = node('section', 'card state');
      box.append(...kids);
      main.append(box);
    }
    document.title = 'HMP Hiring';
    app.replaceChildren(topBar(null), top, main);
  }

  // ---------- sign-in
  function showSignIn(problem) {
    const btn = node('button', 'btn', 'Sign in with Google');
    btn.type = 'button';
    btn.onclick = async () => {
      btn.disabled = true;
      try { sessionStorage.setItem('hp-return', location.hash || ''); } catch (e) { /* private mode */ }
      const base = location.origin + location.pathname.replace(/index\.html$/, '');
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: base, queryParams: { hd: TEAM_DOMAIN, prompt: 'select_account' } },
      });
      if (error) { btn.disabled = false; showSignIn(error.message); }
    };
    const head = node('div', 'card-head');
    head.append(node('h2', null, 'Sign in to continue'), node('p', 'muted', 'Use your Handyman Marketing Pros email address, the one ending in @' + TEAM_DOMAIN + '. Only the HMP team can get in.'));
    stateScreen('HMP Hiring', 'Candidates, interview scores and notes for the team, in one place.',
      head, btn, problem ? node('p', 'status bad', 'Sign-in didn\u2019t work: ' + problem) : null);
  }

  function showNoAccess() {
    const email = state.session && state.session.user ? state.session.user.email : 'This account';
    const out = node('button', 'btn', 'Sign out and try another account');
    out.type = 'button';
    out.onclick = signOut;
    const head = node('div', 'card-head');
    head.append(node('h2', null, 'This account can\u2019t see hiring'), node('p', 'muted', email + ' isn\u2019t a Handyman Marketing Pros Google account. Sign in with the one ending in @' + TEAM_DOMAIN + '.'));
    stateScreen('HMP Hiring', null, head, out);
  }

  function showProblem(message) {
    const again = node('button', 'btn', 'Try again');
    again.type = 'button';
    again.onclick = () => load();
    const head = node('div', 'card-head');
    head.append(node('h2', null, 'The candidates didn\u2019t load'), node('p', 'muted', message || 'Something went wrong on the way to the HMP Brain.'));
    stateScreen('HMP Hiring', null, head, again);
  }

  async function signOut() {
    await sb.auth.signOut();
    state.data = null;
    state.session = null;
    showSignIn();
  }

  // ---------- data
  function prepare(data) {
    // Keep only each person's newest interview notes per candidate.
    const seen = new Set();
    data.team_notes = (data.team_notes || [])
      .slice()
      .sort((a, b) => String(b.noted_at).localeCompare(String(a.noted_at)))
      .filter((n) => {
        if (n.kind_label !== 'Interview notes') return true;
        const key = n.application_id + '|' + n.author;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    // Names to keep capitalised in note headings: the fixed list, plus everyone in the data.
    const proper = new Map(PROPER.map((w) => [w.toLowerCase(), w]));
    const learn = (text) => String(text || '').split(/[^A-Za-z\u00c0-\u00ff]+/).forEach((w) => {
      if (w.length > 1 && /^[A-Z\u00c0-\u00de]/.test(w) && !proper.has(w.toLowerCase())) proper.set(w.toLowerCase(), w);
    });
    (data.candidates || []).forEach((r) => learn(r.name));
    (data.scorecards || []).forEach((x) => learn(x.interviewer));
    data.team_notes.forEach((x) => learn(x.author));
    learn(data.me);
    state.proper = proper;
    return data;
  }

  async function load(quiet) {
    if (!quiet) stateScreen('HMP Hiring', 'Loading candidates\u2026');
    const { data, error } = await sb.rpc('hiring_site_data');
    if (error) {
      if (error.code === '42501' || /not_hmp_team|permission denied/i.test(error.message || '')) return showNoAccess();
      return showProblem(error.message);
    }
    state.data = prepare(data || {});
    state.loadedAt = Date.now();
    route();
  }

  // Reads the data again without redrawing the page. True when it worked.
  async function refresh() {
    const { data, error } = await sb.rpc('hiring_site_data');
    if (error || !data) return false;
    state.data = prepare(data);
    state.loadedAt = Date.now();
    return true;
  }

  // ---------- moving a candidate to another stage
  // Asks first, with room for a note. onMoved(true) runs once the move is saved, and again with (true, true) once fresh data is in.
  function askMove(r, stage, onMoved) {
    if (!r || !stage || r.stage === stage) return;
    const dlg = node('dialog', 'dialog');
    const form = node('form');
    form.method = 'dialog';
    form.append(node('h2', null, 'Move ' + (r.name || 'this candidate') + ' to ' + stageLabel(stage) + '?'));
    form.append(node('p', 'muted', 'Now at ' + stageLabel(r.stage) + '. The move is logged with your name. Nothing is sent to the candidate.'));
    const wrap = node('div', 'field-row');
    const label = node('label', null, CLOSED.includes(stage) ? 'Reason (optional)' : 'Note (optional)');
    label.htmlFor = 'move-note';
    const ta = node('textarea', 'field');
    ta.id = 'move-note';
    ta.rows = 3;
    ta.maxLength = 2000;
    wrap.append(label, ta);
    const status = node('p', 'status bad');
    status.setAttribute('role', 'alert');
    const actions = node('div', 'actions');
    const cancel = node('button', 'btn btn-quiet', 'Cancel');
    cancel.type = 'button';
    const go = node('button', 'btn', 'Move to ' + stageLabel(stage));
    go.type = 'submit';
    actions.append(go, cancel);
    form.append(wrap, actions, status);
    dlg.append(form);
    document.body.append(dlg);
    cancel.onclick = () => dlg.close();
    dlg.addEventListener('close', () => dlg.remove());
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      go.disabled = true;
      cancel.disabled = true;
      status.textContent = '';
      const { error } = await sb.rpc('move_hiring_stage', {
        p_application_id: Number(r.application_id),
        p_stage: stage,
        p_note: ta.value.trim() || null,
      });
      if (error) {
        go.disabled = false;
        cancel.disabled = false;
        status.textContent = 'Not moved: ' + error.message;
        return;
      }
      rowsOf('candidates').filter(sameId(r.application_id)).concat([r]).forEach((x) => { x.stage = stage; x.stage_label = stageLabel(stage); });
      dlg.close();
      if (onMoved) onMoved(true);
      refresh().then((ok) => { if (ok && onMoved) onMoved(true, true); });
    });
    dlg.showModal();
    ta.focus();
  }

  // A small menu that moves one candidate. With current, it shows the stage they are at; otherwise it reads "Move to…".
  function moveSelect(r, onMoved, current) {
    const sel = node('select', 'field move');
    sel.setAttribute('aria-label', 'Move ' + (r.name || 'candidate') + ' to another stage');
    if (!current) sel.append(new Option('Move to\u2026', ''));
    STAGES.forEach(([v, l]) => { if (current || v !== r.stage) sel.append(new Option(l, v)); });
    sel.value = current ? r.stage : '';
    sel.onchange = () => {
      const to = sel.value;
      sel.value = current ? r.stage : '';
      askMove(r, to, onMoved);
    };
    return sel;
  }

  // ---------- candidates page
  function listPage() {
    const all = rowsOf('candidates');
    const active = all.filter((r) => !CLOSED.includes(r.stage));
    const forward = all.filter((r) => isInterviewed(r) || (isScored(r) && !CLOSED.includes(r.stage))).sort(byScore);
    const roles = Array.from(new Set(all.map((r) => r.role).filter(Boolean)));
    const lede = plural(active.length, 'person is', 'people are') + ' in the running' + (roles.length === 1 ? ' for ' + roles[0] : '') +
      ', out of ' + all.length + ' who applied. ' + (forward.length ? plural(forward.length, 'is', 'are') + ' at the interview stage.' : 'No one is at the interview stage yet.');

    const fwd = card('At interview', forward.length ? 'Scores run from 1 to 5. Our score is the team\u2019s average; the AI\u2019s is kept separate.' : null);
    if (forward.length) {
      const grid = node('ul', 'people');
      forward.forEach((r) => {
        const li = node('li', 'person');
        const top = node('div', 'person-top');
        const h = node('h3');
        h.append(nameLink(r));
        top.append(h, badge(r));
        li.append(top, factLines(r));
        li.append(scoreBoxes(r) || node('p', 'note', 'Not scored yet.'));
        const acts = node('div', 'actions end');
        acts.append(link('btn small', isScored(r) ? 'Scores and notes' : 'Open and add scores', candidateUrl(r.application_id)));
        const vid = videoLink(r, 'Watch video');
        if (vid) acts.append(vid);
        li.append(acts);
        grid.append(li);
      });
      fwd.append(grid);
    } else {
      fwd.append(node('p', 'note', 'When someone is moved to Interview, they show up here with their scores.'));
    }

    const everyone = card('Everyone who applied', 'Most recent first. Pick a stage to narrow the list.');
    const chips = node('div', 'chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Show candidates at');
    const tools = node('div', 'toolbar');
    const search = node('input', 'field search');
    search.type = 'search';
    search.placeholder = 'Search name or location';
    search.setAttribute('aria-label', 'Search candidates by name or location');
    search.value = state.filter.q;
    tools.append(search, checkbox('Only people with a video', state.filter.video, (on) => { state.filter.video = on; draw(); }));
    const count = node('p', 'small-text');
    count.setAttribute('role', 'status');
    const wrap = node('div', 'scroll');
    const table = node('table', 'table');
    const thead = node('thead');
    const hr = node('tr');
    ['Candidate', 'Video', 'Location', 'Stage', 'Experience', 'Source', 'Applied', 'Our score', 'AI score'].forEach((t, i) => {
      const th = node('th', i > 6 ? 'num' : null, t);
      th.scope = 'col';
      hr.append(th);
    });
    thead.append(hr);
    const tbody = node('tbody');
    table.append(thead, tbody);
    wrap.append(table);
    everyone.append(chips, tools, count, wrap);

    const inStage = (r, key) => key === 'all' || (key === 'active' ? !CLOSED.includes(r.stage) : r.stage === key);
    function draw() {
      const f = state.filter;
      const q = f.q.trim().toLowerCase();
      const options = [['active', 'In the running']].concat(STAGES.filter(([v]) => all.some((r) => r.stage === v)).map(([v, l]) => [v, l]), [['all', 'Everyone']]);
      if (!options.some((o) => o[0] === f.stage)) f.stage = 'active';
      chips.replaceChildren(...options.map(([key, label]) => {
        const b = node('button', 'chip');
        b.type = 'button';
        b.setAttribute('aria-pressed', f.stage === key ? 'true' : 'false');
        b.append(label, node('span', 'chip-n', String(all.filter((r) => inStage(r, key)).length)));
        b.onclick = () => { f.stage = key; draw(); };
        return b;
      }));
      const rows = all.filter((r) => inStage(r, f.stage) && (!f.video || hasVideo(r)) && matches(r, q));
      const pool = all.filter((r) => inStage(r, f.stage)).length;
      count.textContent = rows.length === pool ? 'Showing ' + plural(pool, 'person', 'people') + '.' : 'Showing ' + rows.length + ' of ' + pool + '.';
      tbody.replaceChildren(...rows.map((r) => {
        const tr = node('tr');
        const cell = (cls, ...kids) => { const td = node('td', cls); td.append(...kids); return td; };
        tr.append(
          cell('cand', nameLink(r)),
          cell(null, videoLink(r, 'Watch') || node('span', 'none', '\u2014')),
          cell('nowrap', r.location || '\u2014'),
          cell(null, badge(r)),
          cell('nowrap', r.experience || '\u2014'),
          cell(null, r.channel || '\u2014'),
          cell('nowrap', dateOf(r.applied_at) || '\u2014'),
          cell(has(r.our_score) ? 'num' : 'num none', fmtScore(r.our_score)),
          cell(has(r.ai_score) ? 'num' : 'num none', fmtScore(r.ai_score))
        );
        return tr;
      }));
      if (!rows.length) {
        const tr = node('tr');
        const td = node('td', 'none', 'No one matches. Try another stage or clear the search.');
        td.colSpan = 9;
        tr.append(td);
        tbody.append(tr);
      }
    }
    search.oninput = () => { state.filter.q = search.value; draw(); };
    draw();

    frame('list', { title: 'Candidates', lede, lift: true }, fwd, everyone);
  }

  // ---------- board page
  function boardPage() {
    const tools = node('div', 'toolbar');
    const search = node('input', 'field search');
    search.type = 'search';
    search.placeholder = 'Search name or location';
    search.setAttribute('aria-label', 'Search the board by name or location');
    search.value = state.board.q;
    const status = node('span', 'status');
    status.setAttribute('role', 'status');
    tools.append(search,
      checkbox('Only people with a video', state.board.video, (on) => { state.board.video = on; draw(); }),
      checkbox('Show rejected and withdrawn cards', state.board.closed, (on) => { state.board.closed = on; draw(); }),
      status);

    const board = node('div', 'kb');
    let dragging = null;

    const cardFor = (r, redraw) => {
      const el = node('article', 'kb-card');
      el.draggable = true;
      const top = node('div', 'kb-top');
      top.append(nameLink(r));
      const vid = videoLink(r, 'Video');
      if (vid) top.append(vid);
      el.append(top, factLines(r, true));
      if (has(r.our_score) || has(r.ai_score)) {
        const s = node('p', 'kb-scores');
        if (has(r.our_score)) s.append(node('span', null, 'Our score '), node('b', null, fmtScore(r.our_score)));
        if (has(r.our_score) && has(r.ai_score)) s.append(node('span', 'sep'));
        if (has(r.ai_score)) s.append(node('span', null, 'AI '), node('b', null, fmtScore(r.ai_score)));
        el.append(s);
      }
      el.append(moveSelect(r, redraw));
      el.addEventListener('dragstart', (ev) => {
        dragging = r;
        el.classList.add('dragging');
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', String(r.application_id));
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        board.querySelectorAll('.over').forEach((c) => c.classList.remove('over'));
        setTimeout(() => { dragging = null; }, 0);
      });
      return el;
    };

    function draw() {
      const all = rowsOf('candidates');
      const q = state.board.q.trim().toLowerCase();
      const match = (r) => (!state.board.video || hasVideo(r)) && matches(r, q);
      const filtered = !!q || state.board.video;
      const redraw = (moved, fresh) => {
        if (moved && !fresh) { status.className = 'status good'; status.textContent = 'Moved.'; }
        if (moved && !(fresh && document.querySelector('dialog[open]'))) draw();
      };
      board.replaceChildren(...STAGES.map(([stage, label, kind]) => {
        const closed = CLOSED.includes(stage);
        const inStage = all.filter((r) => r.stage === stage);
        const shown = inStage.filter(match).sort((a, b) => String(b.applied_at || '').localeCompare(String(a.applied_at || '')));
        const folded = closed && !state.board.closed;
        const col = node('section', 'kb-col' + (folded || !inStage.length ? ' thin' : ''));
        col.dataset.stage = stage;
        col.dataset.kind = kind;
        col.setAttribute('aria-label', label + ', ' + plural(inStage.length, 'candidate', 'candidates'));
        const top = node('header', 'kb-head');
        top.append(node('h2', null, label), node('span', 'kb-count', filtered && !folded ? shown.length + ' of ' + inStage.length : String(inStage.length)));
        const list = node('div', 'kb-list');
        if (folded) list.append(node('p', 'kb-empty', 'Cards hidden. Drop one here to move it.'));
        else if (!shown.length) list.append(node('p', 'kb-empty', inStage.length ? 'No match.' : 'No one here.'));
        else list.append(...shown.map((r) => cardFor(r, redraw)));
        col.append(top, list);
        col.addEventListener('dragover', (ev) => {
          if (!dragging || dragging.stage === stage) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          col.classList.add('over');
        });
        col.addEventListener('dragleave', (ev) => { if (!col.contains(ev.relatedTarget)) col.classList.remove('over'); });
        col.addEventListener('drop', (ev) => {
          ev.preventDefault();
          col.classList.remove('over');
          const r = dragging;
          dragging = null;
          if (r) askMove(r, stage, redraw);
        });
        return col;
      }));
    }
    search.oninput = () => { state.board.q = search.value; draw(); };
    draw();

    // Other people move cards too: when this tab is looked at again, read the board again.
    state.onVisible = () => { refresh().then((ok) => { if (ok && !document.querySelector('dialog[open]')) draw(); }); };

    frame('board', { title: 'Board', lede: 'Drag a card to another column to move someone, or use the Move menu on the card. Every move is logged with your name.', slim: true, wide: true }, tools, board);
  }

  // ---------- compare page
  function comparePage() {
    const all = rowsOf('candidates');
    const scored = all.filter(isScored).sort(byScore);
    const waiting = all.filter((r) => isInterviewed(r) && !isScored(r));

    const scores = card('Scores, side by side', 'Select an area to see the notes behind its scores.');
    const holder = node('div', 'scroll');
    const drawMatrix = () => {
      const table = scoreMatrix(scored, { names: true, allNotes: state.allNotes, toggle: drawMatrix });
      holder.replaceChildren(table || node('p', 'note', 'No one has been scored yet. Scores show up here as soon as someone adds them on a candidate\u2019s page.'));
    };
    drawMatrix();
    scores.append(checkbox('Show the notes behind every score', state.allNotes, (on) => { state.allNotes = on; drawMatrix(); }), holder);
    if (scored.length) scores.append(matrixLegend());

    let wait = null;
    if (waiting.length) {
      wait = card('Interviewed, not scored yet', 'Open a candidate to add your scores.');
      const list = node('ul', 'rows');
      waiting.forEach((r) => {
        const li = node('li');
        li.append(nameLink(r), badge(r));
        const vid = videoLink(r, 'Video');
        if (vid) li.append(vid);
        list.append(li);
      });
      wait.append(list);
    }

    const notes = card('Interview notes', 'Each person\u2019s notes in full, next to the AI\u2019s assessment.');
    let any = false;
    scored.forEach((r) => {
      const id = String(r.application_id);
      const cards = interviewCards(id);
      if (!cards.length) return;
      any = true;
      const det = node('details', 'fold');
      det.open = state.openNotes.has(id) ? state.openNotes.get(id) : scored.length <= 2;
      det.addEventListener('toggle', () => { state.openNotes.set(id, det.open); });
      const sum = node('summary');
      sum.append(node('h3', null, r.name || '\u2014'), node('span', 'small-text', plural(cards.length, 'set of notes', 'sets of notes')));
      const grid = node('div', 'notegrid');
      grid.append(...cards);
      det.append(sum, grid);
      notes.append(det);
    });
    if (!any) notes.append(node('p', 'note', 'No interview notes yet.'));

    frame('compare', { title: 'Compare candidates', lede: 'Everyone with scores, side by side. Our score is the team\u2019s average and never includes the AI, which has its own column.', lift: true }, scores, wait, notes);
  }

  // ---------- candidate page
  function scoreForm(r) {
    const me = state.data.me || 'You';
    const mine = rowsOf('scorecards').filter((x) => String(x.application_id) === String(r.application_id) && x.interviewer === me);
    const myNotes = rowsOf('team_notes').find((n) => String(n.application_id) === String(r.application_id) && n.kind_label === 'Interview notes' && n.author === me);
    const areas = (state.data.areas || []).slice();
    mine.forEach((x) => { if (!areas.includes(x.area)) areas.push(x.area); });

    const det = node('details', 'card fold form');
    det.id = 'your-scores';
    det.open = !mine.length && isInterviewed(r);
    const sum = node('summary');
    sum.append(node('h2', null, mine.length ? 'Update your scores' : 'Add your scores'), node('span', 'small-text', 'Saved as ' + me));
    det.append(sum);
    det.append(node('p', 'muted', 'Score each area from 1 to 5, or leave it blank. Saving again replaces your earlier scores. Nobody else\u2019s are changed.'));

    const grid = node('div', 'form-grid');
    const grown = [];
    const grow = (el) => { el.style.height = 'auto'; el.style.height = (el.scrollHeight + 2) + 'px'; };
    const rows = areas.map((area, i) => {
      const prev = mine.find((x) => x.area === area);
      const id = 'sc-' + i;
      const label = node('label', null, area);
      label.htmlFor = id;
      const sel = node('select', 'field');
      sel.id = id;
      sel.append(new Option('No score', ''), ...SCORE_CHOICES.map((v) => new Option(v, v)), new Option('N/A', 'na'));
      if (prev && has(prev.score)) {
        const v = String(+prev.score);
        if (!SCORE_CHOICES.includes(v)) sel.append(new Option(v, v));
        sel.value = v;
      } else if (prev && prev.score_text) {
        sel.value = 'na';
      }
      const note = node('textarea', 'field');
      note.rows = 1;
      note.placeholder = 'Why (optional)';
      note.setAttribute('aria-label', 'Note for ' + area);
      note.maxLength = 2000;
      if (prev && prev.note) note.value = prev.note;
      note.addEventListener('input', () => grow(note));
      grown.push(note);
      grid.append(label, sel, note);
      return { area, sel, note };
    });
    det.append(grid);

    const notesWrap = node('div', 'field-row');
    const nl = node('label', null, 'Your interview notes (optional)');
    nl.htmlFor = 'sc-notes';
    const ta = node('textarea', 'field tall');
    ta.id = 'sc-notes';
    ta.maxLength = 8000;
    ta.placeholder = 'What you liked, your concerns, what you didn\u2019t get to ask. Start a line with "- " for a bullet.';
    if (myNotes && myNotes.details) ta.value = myNotes.details;
    const original = ta.value;
    notesWrap.append(nl, ta);
    det.append(notesWrap);

    const actions = node('div', 'actions');
    const save = node('button', 'btn', 'Save scores');
    save.type = 'button';
    const status = node('span', 'status');
    status.setAttribute('role', 'status');
    actions.append(save, status);
    det.append(actions);
    const growAll = () => requestAnimationFrame(() => grown.forEach(grow));
    det.addEventListener('toggle', growAll);
    growAll();

    save.onclick = async () => {
      const scores = rows.map(({ area, sel, note }) => ({
        area,
        score: sel.value && sel.value !== 'na' ? Number(sel.value) : null,
        score_text: sel.value === 'na' ? 'N/A' : null,
        note: note.value.trim() || null,
      }));
      const notesText = ta.value.trim() !== original.trim() ? ta.value.trim() : '';
      if (!scores.some((s) => s.score != null) && !notesText) {
        status.className = 'status bad';
        status.textContent = 'Give at least one score or some notes first.';
        return;
      }
      save.disabled = true;
      status.className = 'status';
      status.textContent = 'Saving\u2026';
      const { error } = await sb.rpc('save_hiring_scorecard', {
        p_application_id: Number(r.application_id),
        p_scores: scores,
        p_notes: notesText || null,
      });
      if (error) {
        save.disabled = false;
        status.className = 'status bad';
        status.textContent = 'Not saved: ' + error.message;
        return;
      }
      state.flash = 'Scores saved. Thanks, ' + me + '.';
      await load(true);
    };
    return det;
  }

  function documents(r) {
    const s = card('Documents', 'The interview transcript, the resume and anything the agency sent.', 'documents');
    const holder = node('div', 'docs');
    holder.append(node('p', 'status', 'Loading\u2026'));
    s.append(holder);
    const id = String(r.application_id);
    const show = (rows) => {
      if (!rows.length) { holder.replaceChildren(node('p', 'note', 'Nothing is saved for this candidate yet.')); return; }
      holder.replaceChildren(...rows.map((d) => {
        const det = node('details', 'fold');
        const kind = d.metadata && d.metadata.kind;
        const label = (DOC_KINDS.find((k) => k[0] === kind) || [null, 'Document'])[1];
        const sum = node('summary');
        sum.append(node('h3', null, label), node('span', 'small-text', dateOf(d.occurred_at)));
        det.append(sum);
        if (d.summary) det.append(node('p', 'muted', d.summary));
        const url = d.metadata && d.metadata.recording_url;
        if (isLink(url)) det.append(link('btn small quiet', 'Open the recording', url, true));
        det.append(node('div', 'doc-body', d.raw_text || ''));
        return det;
      }));
    };
    if (state.docs.has(id)) {
      show(state.docs.get(id));
    } else {
      sb.from('hiring_events')
        .select('event_id, summary, raw_text, occurred_at, metadata')
        .eq('application_id', Number(id))
        .order('occurred_at', { ascending: false })
        .then(({ data, error }) => {
          if (error) { holder.replaceChildren(node('p', 'status bad', 'The documents didn\u2019t load: ' + error.message)); return; }
          const kinds = DOC_KINDS.map((k) => k[0]);
          const docs = (data || []).filter((d) => d.metadata && kinds.includes(d.metadata.kind) && d.raw_text);
          state.docs.set(id, docs);
          show(docs);
        });
    }
    return s;
  }

  function candidatePage(id) {
    const r = rowsOf('candidates').find(sameId(id));
    if (!r) {
      const box = card('That candidate isn\u2019t in the list', 'The link may be old, or the candidate was removed.');
      box.append(link('btn', 'See all candidates', '#/'));
      return frame('', { title: 'Not found', lift: true }, box);
    }

    // Summary: the facts and actions on the left, the two scores on the right.
    const summary = node('section', 'card split');
    const left = node('div', 'col-3');
    const facts = node('dl', 'facts');
    const fact = (label, value) => { if (value) facts.append(node('dt', null, label), node('dd', null, value)); };
    fact('Location', r.location);
    fact('Experience', r.experience);
    fact('Came through', r.channel);
    fact('Applied', dateOf(r.applied_at));
    fact('Interview', r.interview);
    left.append(facts);
    const acts = node('div', 'actions');
    const vid = videoLink(r, 'Watch video', 'big');
    if (vid) acts.append(vid);
    if (isLink(r.resume_url)) acts.append(link('btn btn-quiet', 'Resume', r.resume_url, true));
    if (isLink(r.linkedin_url)) acts.append(link('btn btn-quiet', 'LinkedIn', r.linkedin_url, true));
    if (acts.childElementCount) left.append(acts);

    const right = node('div', 'col-2');
    right.append(scoreBoxes(r) || node('p', 'note', 'Not scored yet. Add your scores below.'));
    const stageRow = node('div', 'field-row');
    const stageStatus = node('span', 'status good');
    stageStatus.setAttribute('role', 'status');
    let stageBadge = badge(r);
    const drawStage = (moved, fresh) => {
      const fresher = badge(r);
      stageBadge.replaceWith(fresher);
      stageBadge = fresher;
      const sel = moveSelect(r, drawStage, true);
      sel.id = 'stage-select';
      const lab = node('label', null, 'Stage');
      lab.htmlFor = 'stage-select';
      stageRow.replaceChildren(lab, sel, stageStatus);
      if (moved && !fresh) stageStatus.textContent = 'Moved to ' + stageLabel(r.stage) + '.';
    };
    drawStage(false);
    right.append(stageRow);
    summary.append(left, right);

    let flash = null;
    if (state.flash) {
      flash = node('p', 'note good', state.flash);
      flash.setAttribute('role', 'status');
      state.flash = '';
    }

    const scores = card('Scores', 'Each interviewer\u2019s latest scores with the notes behind them. The AI has its own column.', 'scores');
    const matrix = scoreMatrix([r], { names: false, allNotes: true });
    if (matrix) {
      const wrap = node('div', 'scroll');
      wrap.append(matrix);
      scores.append(wrap, matrixLegend());
    } else {
      scores.append(node('p', 'note', 'No scores yet.'));
    }

    const form = scoreForm(r);

    const notes = card('Interview notes', 'Each person\u2019s notes in full, next to the AI\u2019s assessment.', 'notes');
    const cards = interviewCards(String(r.application_id));
    if (cards.length) {
      const grid = node('div', 'notegrid');
      grid.append(...cards);
      notes.append(grid);
    } else {
      notes.append(node('p', 'note', 'No interview notes yet. Add yours with your scores.'));
    }

    const others = otherNotes(String(r.application_id));
    let other = null;
    if (others.length || r.notes) {
      other = card('Other notes', 'Interviews, recaps and anything else the team logged, newest first.', 'other');
      if (others.length) {
        const list = node('ul', 'onotes');
        list.append(...others);
        other.append(list);
      }
      if (r.notes) {
        const appNotes = node('div', 'why');
        appNotes.append(node('h3', null, 'Application notes'), rich(r.notes));
        other.append(appNotes);
      }
    }

    const docs = documents(r);

    // Jump links: this page is long.
    const jump = node('nav', 'jump');
    jump.setAttribute('aria-label', 'On this page');
    [[scores, 'Scores'], [form, 'Your scores'], [notes, 'Interview notes'], [other, 'Other notes'], [docs, 'Documents']].forEach(([target, label]) => {
      if (!target) return;
      const b = node('button', 'chip', label);
      b.type = 'button';
      b.onclick = () => {
        if (target.tagName === 'DETAILS') target.open = true;
        target.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      };
      jump.append(b);
    });

    frame('', { title: r.name || 'Candidate', lede: r.role || null, back: ['\u2190 All candidates', '#/'], badge: stageBadge, lift: true },
      summary, jump, flash, scores, form, notes, other, docs);
  }

  // ---------- routing
  function route() {
    if (!state.data) return;
    const hash = location.hash || '#/';
    state.onVisible = null;
    const m = hash.match(/^#\/c\/([^/?#]+)/);
    if (m) return candidatePage(decodeURIComponent(m[1]));
    if (/^#\/compare/.test(hash)) return comparePage();
    if (/^#\/board/.test(hash)) return boardPage();
    return listPage();
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.onVisible && Date.now() - state.loadedAt > STALE_MS) state.onVisible();
  });

  async function start() {
    const params = new URLSearchParams(location.search);
    const inHash = new URLSearchParams(/error/.test(location.hash) ? location.hash.slice(1) : '');
    const problem = params.get('error_description') || inHash.get('error_description') || params.get('error');
    const { data, error } = await sb.auth.getSession();
    sb.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { state.session = null; state.data = null; showSignIn(); }
      if (session) state.session = session;
    });
    if (error || !data || !data.session) return showSignIn(problem || (error && error.message));
    state.session = data.session;
    try {
      const back = sessionStorage.getItem('hp-return');
      sessionStorage.removeItem('hp-return');
      if (back && /^#\/(c\/|compare|board)/.test(back) && !/^#\/(c\/|compare|board)/.test(location.hash)) history.replaceState(null, '', back);
    } catch (e) { /* private mode */ }
    load();
  }
  start();
})();
