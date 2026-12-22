/*
 * HMP Hiring site.
 *
 * A static page: it signs the team in with Google through the HMP Brain (Supabase),
 * then reads and saves through three database functions. Access is decided in the
 * database, not here: only a Google sign-in at @handymanmarketingpros.com gets data.
 * Scores and averages are worked out in the database too; this page only shows them.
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
    ['video_intro_transcript', 'Video introduction'],
  ];
  const SCORE_CHOICES = ['5', '4.5', '4', '3.5', '3', '2.5', '2', '1.5', '1'];
  // The hiring stages, in board order. The last two are the closed ones.
  const STAGES = [
    ['applied', 'Applied'], ['screening', 'Screening'], ['loom_requested', 'Video requested'], ['loom_received', 'Video received'],
    ['interview', 'Interview'], ['offer', 'Offer'], ['hired', 'Hired'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn'],
  ];
  const CLOSED = ['rejected', 'withdrawn'];
  const stageLabel = (stage) => (STAGES.find((x) => x[0] === stage) || [stage, stage])[1];
  const STALE_MS = 2 * 60 * 1000;

  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const app = document.getElementById('app');
  const state = {
    data: null,
    session: null,
    openAreas: new Set(),
    openNotes: new Map(),
    allNotes: false,
    docs: new Map(),
    filter: { stage: '', q: '', rejected: false, video: false },
    board: { q: '', closed: false, video: false },
    loadedAt: 0,
    onVisible: null,
    flash: '',
  };

  // ---------- small helpers
  const has = (v) => v != null && v !== '';
  const fmtScore = (v) => (v == null || v === '' || isNaN(+v)) ? '—' : (+v).toFixed(1);
  const enc = (v) => encodeURIComponent(String(v));
  const isLink = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
  const fmtApplied = (d) => dayFormat.format(d);
  const dateOf = (v) => { const t = v ? new Date(v) : null; return t && !isNaN(t) ? fmtApplied(t) : ''; };
  const rowsOf = (id) => (state.data && state.data[id]) || [];
  const sameId = (id) => (x) => String(x.application_id) === String(id);
  const mark = (n) => n;
  const hpState = state;
  const d3 = { mean: (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : undefined) };
  const isScored = (r) => +r.scorecards > 0 || has(r.ai_score);
  const isInterviewed = (r) => ['interview', 'offer', 'hired'].includes(r.stage);
  const byScore = (a, b) => (has(b.our_score) ? +b.our_score : -1) - (has(a.our_score) ? +a.our_score : -1) || String(a.name).localeCompare(String(b.name));
  const candidateUrl = (id) => '#/c/' + encodeURIComponent(id);

  // The button that opens a candidate's video in a new tab, or nothing when they have none.
  function videoLink(r, label, big) {
    if (!isLink(r.video_url)) return null;
    const a = document.createElement('a');
    a.className = big ? 'vid vid-big' : 'vid';
    a.href = r.video_url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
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
  const hasVideo = (r) => isLink(r.video_url);

  // A candidate's name as a link to their page.
  function nameButton(r, cls) {
    const a = node('a', cls ? 'hp-namebtn ' + cls : 'hp-namebtn', r.name || '—');
    a.href = candidateUrl(r.application_id);
    return a;
  }

  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Turns plain notes into headings, lists and paragraphs: a line in capitals is a heading,
  // a line that starts with "- " or "1. " is a list item.
  function rich(text) {
    const box = node('div', 'hp-rich');
    let list = null;
    String(text == null ? '' : text).split(/\r?\n/).forEach((raw) => {
      const line = raw.trim();
      if (!line) { list = null; return; }
      const item = line.match(/^(?:[-•]|(\d+)[.)])\s+(.*)$/);
      if (item) {
        const tag = item[1] ? 'ol' : 'ul';
        if (!list || list.tagName.toLowerCase() !== tag) { list = node(tag, 'hp-rich-list'); box.append(list); }
        list.append(node('li', null, item[2]));
        return;
      }
      list = null;
      const aside = line.match(/^(.*?)(\s*\(.*\))$/);
      const lead = aside ? aside[1] : line;
      if (/[A-Z]/.test(lead) && lead === lead.toUpperCase() && lead.length <= 60) {
        const head = node('div', 'hp-rich-head', lead);
        if (aside) head.append(node('span', 'hp-rich-aside', aside[2]));
        box.append(head);
        return;
      }
      box.append(node('p', 'hp-rich-p', line));
    });
    return box;
  }

  // A candidate's links as buttons, the video first.
  function links(r) {
    const box = node('div', 'hp-links');
    const vid = videoLink(r, 'Watch video', true);
    if (vid) box.append(vid);
    [['Resume', r.resume_url], ['LinkedIn', r.linkedin_url]].forEach(([label, url]) => {
      if (!isLink(url)) return;
      const a = node('a', 'hp-link', label);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      box.append(a);
    });
    return box;
  }

  function badge(r) {
    const b = node('span', 'hp-badge', r.stage_label || r.stage || '—');
    b.dataset.stage = r.stage || '';
    return b;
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
      return {r, id, mine, team, aiRows, span: team.length + (aiRows.length ? 1 : 0)};
    }).filter((c) => c.span > 0);
    if (!cols.length) return null;
    const total = cols.reduce((n, c) => n + c.span, 0);
    const areaOrder = new Map();
    cols.forEach((c) => c.mine.concat(c.aiRows).forEach((x) => {
      const o = +x.area_order;
      if (!areaOrder.has(x.area) || o < areaOrder.get(x.area)) areaOrder.set(x.area, o);
    }));
    const areas = Array.from(areaOrder).sort((a, b) => a[1] - b[1]).map((a) => a[0]);
    const aiClass = (c) => 'hp-mx-ai' + (c.team.length ? '' : ' hp-mx-first');
    const value = (x, source, where) => (has(x.score)
      ? mark(node('span', 'hp-mx-num', String(+x.score)), source, 'score', where)
      : mark(node('span', 'hp-mx-text', x.score_text || '—'), source, 'score_text', where));

    const table = node('table', 'hp-mx');
    const thead = node('thead');
    if (opts.names) {
      const top = node('tr');
      top.append(node('th', 'hp-mx-label', ''));
      cols.forEach((c) => {
        const th = node('th', 'hp-mx-person hp-mx-first');
        th.colSpan = c.span;
        th.append(nameButton(c.r), badge(c.r));
        const vid = videoLink(c.r, 'Video');
        if (vid) th.append(vid);
        top.append(th);
      });
      thead.append(top);
    }
    const sub = node('tr');
    sub.append(node('th', 'hp-mx-label', 'Area'));
    cols.forEach((c) => {
      c.team.forEach((who, i) => sub.append(node('th', i === 0 ? 'hp-mx-first' : null, who)));
      if (c.aiRows.length) sub.append(node('th', aiClass(c), 'AI'));
    });
    thead.append(sub);

    const tbody = node('tbody');
    const overall = node('tr');
    overall.append(node('td', 'hp-mx-label', 'Overall'));
    cols.forEach((c) => {
      if (c.team.length) {
        const td = node('td', 'hp-mx-first');
        td.colSpan = c.team.length;
        td.append(mark(node('span', 'hp-mx-big', fmtScore(c.r.our_score)), 'candidates', 'our_score', 'application_id=' + enc(c.id)), node('span', 'hp-mx-cap', 'Our score'));
        overall.append(td);
      }
      if (c.aiRows.length) {
        const td = node('td', aiClass(c));
        td.append(mark(node('span', 'hp-mx-big', fmtScore(c.r.ai_score)), 'candidates', 'ai_score', 'application_id=' + enc(c.id)), node('span', 'hp-mx-cap', 'AI score'));
        overall.append(td);
      }
    });
    tbody.append(overall);

    if (cols.some((c) => c.team.length > 1)) {
      const avg = node('tr');
      avg.append(node('td', 'hp-mx-label', "Each person's average"));
      cols.forEach((c) => {
        c.team.forEach((who, i) => {
          const t = tot.find((x) => String(x.application_id) === c.id && x.interviewer === who);
          const td = node('td', i === 0 ? 'hp-mx-first' : null);
          td.append(t ? mark(node('span', 'hp-mx-num', fmtScore(t.avg_score)), 'score_totals', 'avg_score', 'application_id=' + enc(c.id) + '&interviewer=' + enc(who)) : node('span', 'hp-mx-text', '—'));
          avg.append(td);
        });
        if (c.aiRows.length) avg.append(node('td', aiClass(c), ''));
      });
      tbody.append(avg);
    }

    areas.forEach((area) => {
      const open = !!opts.allNotes || hpState.openAreas.has(area);
      const tr = node('tr');
      const label = node('td', 'hp-mx-label');
      if (opts.toggle && !opts.allNotes) {
        const b = node('button', 'hp-mx-areabtn');
        b.type = 'button';
        b.setAttribute('aria-expanded', open ? 'true' : 'false');
        b.append(node('span', 'hp-mx-chev', open ? '▾' : '▸'), node('span', null, area));
        b.onclick = () => {
          if (hpState.openAreas.has(area)) hpState.openAreas.delete(area); else hpState.openAreas.add(area);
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
          const td = node('td', i === 0 ? 'hp-mx-first' : null);
          const where = 'application_id=' + enc(c.id) + '&interviewer=' + enc(who) + '&area=' + enc(area);
          if (x) {
            td.append(value(x, 'scorecards', where));
            if (has(x.score)) teamNums.push(+x.score);
            if (x.note) notes.push({who: who, note: x.note, source: 'scorecards', where: where});
          } else {
            td.append(node('span', 'hp-mx-text', '—'));
          }
          tr.append(td);
        });
        if (c.aiRows.length) {
          const x = c.aiRows.find((y) => y.area === area);
          const td = node('td', aiClass(c));
          const where = 'application_id=' + enc(c.id) + '&area=' + enc(area);
          if (x) {
            const v = value(x, 'ai_scores', where);
            if (has(x.score) && teamNums.length && Math.abs(+x.score - d3.mean(teamNums)) >= 2) v.classList.add('hp-mx-gap');
            td.append(v);
            if (x.note) notes.push({who: 'AI', note: x.note, source: 'ai_scores', where: where});
          } else {
            td.append(node('span', 'hp-mx-text', '—'));
          }
          tr.append(td);
        }
        groups.push({c: c, notes: notes});
      });
      tbody.append(tr);
      if (open) {
        const ntr = node('tr', 'hp-mx-notes');
        const group = (g) => {
          const box = node('div', 'hp-mx-notegroup');
          if (!g.notes.length) box.append(node('p', 'hp-mx-note hp-mx-text', 'No notes for this area.'));
          g.notes.forEach((n) => {
            const line = node('p', 'hp-mx-note');
            line.append(node('b', null, n.who + ': '), mark(node('span', null, n.note), n.source, 'note', n.where));
            box.append(line);
          });
          return box;
        };
        if (cols.length === 1) {
          // One candidate: the notes run the full width of the table.
          const td = node('td', 'hp-mx-wide');
          td.colSpan = total + 1;
          td.append(group(groups[0]));
          ntr.append(td);
        } else {
          // Several candidates: each one's notes sit under their own columns.
          ntr.append(node('td', 'hp-mx-label', ''));
          groups.forEach((g) => {
            const td = node('td', 'hp-mx-first');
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

  // Each interviewer's full interview notes for one candidate, then the AI's assessment, as cards.
  function interviewCards(id) {
    const cards = rowsOf('team_notes').filter(sameId(id)).filter((x) => x.kind_label === 'Interview notes')
      .sort((a, b) => String(a.author).localeCompare(String(b.author)))
      .map((x) => {
        const card = node('div', 'hp-ncard');
        const head = node('div', 'hp-ncard-head', x.author || 'Team');
        head.append(node('span', null, ' · ' + ['Interview notes', dateOf(x.noted_at)].filter(Boolean).join(' · ')));
        const where = 'event_id=' + x.event_id;
        card.append(head, x.details ? mark(rich(x.details), 'team_notes', 'details', where) : mark(node('p', 'hp-ncard-lead', x.summary || '—'), 'team_notes', 'summary', where));
        return card;
      });
    const a = rowsOf('ai_summary').find(sameId(id));
    if (a) {
      const card = node('div', 'hp-ncard hp-ncard-ai');
      const head = node('div', 'hp-ncard-head', 'AI assessment');
      const when = dateOf(a.assessed_at);
      if (when) head.append(node('span', null, ' · ' + when));
      const where = 'application_id=' + enc(id);
      card.append(head);
      if (a.summary) card.append(mark(node('p', 'hp-ncard-lead', a.summary), 'ai_summary', 'summary', where));
      if (a.details) card.append(mark(rich(a.details), 'ai_summary', 'details', where));
      cards.push(card);
    }
    return cards;
  }

  // Recaps and other notes for one candidate: a line each, with the full text one click away.
  function otherNotes(id, withInterviews) {
    return rowsOf('team_notes').filter(sameId(id))
      .filter((x) => x.kind_label !== 'Interview notes' && (withInterviews || x.kind_label !== 'Interview'))
      .sort((a, b) => String(b.noted_at).localeCompare(String(a.noted_at)))
      .map((x) => {
        const box = node('div', 'hp-note');
        const where = 'event_id=' + x.event_id;
        box.append(node('div', 'hp-note-head', [x.kind_label, x.author, dateOf(x.noted_at)].filter(Boolean).join(' · ')));
        box.append(mark(node('p', 'hp-note-summary', x.summary || '—'), 'team_notes', 'summary', where));
        if (x.details) {
          const det = node('details');
          det.append(node('summary', null, 'Read the full note'), mark(rich(x.details), 'team_notes', 'details', where));
          box.append(det);
        }
        return box;
      });
  }


  function section(title, lede) {
    const s = node('section', 'hp-card');
    if (title) s.append(node('h2', 'hp-h2', title));
    if (lede) s.append(node('p', 'hp-muted', lede));
    return s;
  }

  function scoreLine(r) {
    if (!has(r.our_score) && !has(r.ai_score)) return null;
    const line = node('p', 'hp-person-line');
    if (has(r.our_score)) line.append('Our score ', node('b', 'hp-score', fmtScore(r.our_score)));
    if (has(r.our_score) && has(r.ai_score)) line.append(' · ');
    if (has(r.ai_score)) line.append('AI score ', node('b', 'hp-score', fmtScore(r.ai_score)));
    return line;
  }

  // ---------- page frame
  function frame(current, ...content) {
    const top = node('header', 'site-top');
    const inner = node('div', current === 'board' ? 'site-top-in site-wide' : 'site-top-in');
    const brand = node('a', 'site-brand', 'HMP ');
    brand.href = '#/';
    brand.append(node('span', null, 'Hiring'));
    const nav = node('nav', 'site-nav');
    nav.setAttribute('aria-label', 'Pages');
    [['#/', 'Candidates', 'list'], ['#/board', 'Board', 'board'], ['#/compare', 'Compare', 'compare']].forEach(([href, label, key]) => {
      const a = node('a', null, label);
      a.href = href;
      if (key === current) a.setAttribute('aria-current', 'page');
      nav.append(a);
    });
    const user = node('div', 'site-user');
    const email = state.session && state.session.user ? state.session.user.email : '';
    if (email) user.append(node('span', null, email));
    const out = node('button', null, 'Sign out');
    out.type = 'button';
    out.onclick = signOut;
    user.append(out);
    inner.append(brand, nav, user);
    top.append(inner);
    const main = node('main', current === 'board' ? 'site-main site-wide' : 'site-main');
    main.append(...content.filter(Boolean));
    app.replaceChildren(top, main);
    window.scrollTo(0, 0);
  }

  function centered(...content) {
    const wrap = node('div', 'center');
    const box = node('div', 'signin');
    box.append(...content.filter(Boolean));
    wrap.append(box);
    app.replaceChildren(wrap);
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
    centered(
      node('h1', null, 'HMP Hiring'),
      node('p', null, 'Candidates, interview scores and notes for the team. Use your Handyman Marketing Pros Google account.'),
      btn,
      problem ? node('p', 'err', problem) : null
    );
  }

  function showNoAccess() {
    const email = state.session && state.session.user ? state.session.user.email : 'This account';
    const out = node('button', 'btn', 'Sign out and try another account');
    out.type = 'button';
    out.onclick = signOut;
    centered(
      node('h1', null, 'No access'),
      node('p', null, email + ' can\u2019t see hiring. Sign in with your @' + TEAM_DOMAIN + ' Google account.'),
      out
    );
  }

  function showProblem(message) {
    const again = node('button', 'btn', 'Try again');
    again.type = 'button';
    again.onclick = () => load();
    centered(node('h1', null, 'Couldn\u2019t load'), node('p', null, message || 'Something went wrong.'), again);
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
    return data;
  }

  async function load(quiet) {
    if (!quiet) centered(node('p', 'status', 'Loading candidates\u2026'));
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
    const dlg = node('dialog', 'move-dialog');
    const form = node('form');
    form.method = 'dialog';
    form.append(node('h2', 'hp-h2', 'Move ' + (r.name || 'this candidate') + ' to ' + stageLabel(stage) + '?'));
    form.append(node('p', 'hp-muted', 'Now at ' + stageLabel(r.stage) + '. The move is logged with your name. Nothing is sent to the candidate.'));
    const wrap = node('div', 'form-notes');
    const label = node('label', null, CLOSED.includes(stage) ? 'Reason (optional)' : 'Note (optional)');
    label.htmlFor = 'move-note';
    const ta = node('textarea');
    ta.id = 'move-note';
    ta.rows = 3;
    ta.maxLength = 2000;
    wrap.append(label, ta);
    const status = node('span', 'status bad');
    status.setAttribute('role', 'alert');
    const actions = node('div', 'form-actions');
    const cancel = node('button', 'btn btn-quiet', 'Cancel');
    cancel.type = 'button';
    const go = node('button', 'btn', 'Move to ' + stageLabel(stage));
    go.type = 'submit';
    actions.append(go, cancel, status);
    form.append(wrap, actions);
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

  // A small menu that moves one candidate. With labelled, it shows the current stage; otherwise it reads "Move to…".
  function moveSelect(r, onMoved, labelled) {
    const sel = node('select', 'hp-select move-select');
    sel.setAttribute('aria-label', 'Move ' + (r.name || 'candidate') + ' to another stage');
    if (!labelled) sel.append(new Option('Move to\u2026', ''));
    STAGES.forEach(([v, l]) => { if (labelled || v !== r.stage) sel.append(new Option(l, v)); });
    sel.value = labelled ? r.stage : '';
    sel.onchange = () => {
      const to = sel.value;
      sel.value = labelled ? r.stage : '';
      askMove(r, to, onMoved);
    };
    return sel;
  }

  // ---------- board page
  function boardPage() {
    const head = node('div');
    head.append(node('h1', 'page-title', 'Board'));
    head.append(node('p', 'page-lede', 'Every candidate by stage. Drag a card to another column to move someone, or use the Move menu on the card. Each move is logged with your name.'));

    const controls = node('div', 'hp-controls');
    const search = node('input', 'hp-search');
    search.type = 'search';
    search.placeholder = 'Search name or location';
    search.setAttribute('aria-label', 'Search the board by name or location');
    search.value = state.board.q;
    const closedLabel = node('label', 'hp-check');
    const closedBox = node('input');
    closedBox.type = 'checkbox';
    closedBox.checked = state.board.closed;
    closedLabel.append(closedBox, ' Show rejected and withdrawn cards');
    const vidLabel = node('label', 'hp-check');
    const vidBox = node('input');
    vidBox.type = 'checkbox';
    vidBox.checked = state.board.video;
    vidLabel.append(vidBox, ' Only people with a video');
    const status = node('span', 'status');
    status.setAttribute('role', 'status');
    controls.append(search, vidLabel, closedLabel, status);

    const board = node('div', 'kb');
    let dragging = null;

    const card = (r, redraw) => {
      const el = node('article', 'kb-card');
      el.draggable = true;
      const topRow = node('div', 'kb-top');
      topRow.append(nameButton(r, 'kb-name'));
      const vid = videoLink(r, 'Video');
      if (vid) topRow.append(vid);
      el.append(topRow);
      const facts = [r.location, r.experience].filter(Boolean).join(' \u00b7 ');
      if (facts) el.append(node('p', 'kb-facts', facts));
      const when = dateOf(r.applied_at);
      const src = [r.channel, when ? 'applied ' + when : ''].filter(Boolean).join(' \u00b7 ');
      if (src) el.append(node('p', 'kb-facts', src));
      const sl = scoreLine(r);
      if (sl) { sl.className = 'kb-scores'; el.append(sl); }
      el.append(moveSelect(r, redraw));
      el.addEventListener('dragstart', (ev) => {
        dragging = r;
        el.classList.add('kb-dragging');
        ev.dataTransfer.effectAllowed = 'move';
        ev.dataTransfer.setData('text/plain', String(r.application_id));
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('kb-dragging');
        board.querySelectorAll('.kb-over').forEach((c) => c.classList.remove('kb-over'));
        setTimeout(() => { dragging = null; }, 0);
      });
      return el;
    };

    const draw = () => {
      const all = rowsOf('candidates');
      const q = state.board.q.trim().toLowerCase();
      const match = (r) => (!state.board.video || hasVideo(r)) && (!q || ((r.name || '') + ' ' + (r.location || '')).toLowerCase().includes(q));
      const filtered = !!q || state.board.video;
      const redraw = (moved, fresh) => {
        if (moved && !fresh) { status.className = 'status good'; status.textContent = 'Moved.'; }
        if (moved && !(fresh && document.querySelector('dialog[open]'))) draw();
      };
      board.replaceChildren(...STAGES.map(([stage, label]) => {
        const closed = CLOSED.includes(stage);
        const inStage = all.filter((r) => r.stage === stage);
        const shown = inStage.filter(match).sort((a, b) => String(b.applied_at || '').localeCompare(String(a.applied_at || '')));
        const folded = closed && !state.board.closed;
        const col = node('section', 'kb-col' + (closed ? ' kb-closed' : '') + (folded || !inStage.length ? ' kb-thin' : ''));
        col.dataset.stage = stage;
        col.setAttribute('aria-label', label + ', ' + inStage.length + (inStage.length === 1 ? ' candidate' : ' candidates'));
        const top = node('header', 'kb-head');
        top.append(node('h2', 'kb-title', label), node('span', 'kb-count', filtered && !folded ? shown.length + ' of ' + inStage.length : String(inStage.length)));
        const list = node('div', 'kb-list');
        if (folded) list.append(node('p', 'kb-empty', 'Cards hidden. Drop one here to move it.'));
        else if (!shown.length) list.append(node('p', 'kb-empty', inStage.length ? 'No match.' : 'No one here.'));
        else list.append(...shown.map((r) => card(r, redraw)));
        col.append(top, list);
        col.addEventListener('dragover', (ev) => {
          if (!dragging || dragging.stage === stage) return;
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          col.classList.add('kb-over');
        });
        col.addEventListener('dragleave', (ev) => { if (!col.contains(ev.relatedTarget)) col.classList.remove('kb-over'); });
        col.addEventListener('drop', (ev) => {
          ev.preventDefault();
          col.classList.remove('kb-over');
          const r = dragging;
          dragging = null;
          if (r) askMove(r, stage, redraw);
        });
        return col;
      }));
    };
    search.oninput = () => { state.board.q = search.value; draw(); };
    closedBox.onchange = () => { state.board.closed = closedBox.checked; draw(); };
    vidBox.onchange = () => { state.board.video = vidBox.checked; draw(); };
    draw();

    // Other people move cards too: when this tab is looked at again, read the board again.
    state.onVisible = () => { refresh().then((ok) => { if (ok && !document.querySelector('dialog[open]')) draw(); }); };

    frame('board', head, controls, board);
  }

  // ---------- candidates page
  function listPage() {
    const all = rowsOf('candidates');
    const active = all.filter((r) => !['rejected', 'withdrawn'].includes(r.stage));
    const forward = all.filter((r) => isInterviewed(r) || isScored(r)).sort(byScore);
    const roles = Array.from(new Set(all.map((r) => r.role).filter(Boolean)));

    const head = node('div');
    head.append(node('h1', 'page-title', 'Candidates'));
    head.append(node('p', 'page-lede',
      all.length + ' people have applied' + (roles.length === 1 ? ' for ' + roles[0] : '') + '. ' +
      active.length + ' are still in the running and ' + all.filter(isInterviewed).length + ' are at the interview stage or later.'));

    const fwd = section('Interviewing', 'Everyone at the interview stage or later, or with any scores. Open a candidate to see scores and notes or add your own.');
    if (forward.length) {
      const grid = node('div', 'hp-people');
      forward.forEach((r) => {
        const card = node('div', 'hp-person');
        const top = node('div', 'hp-person-head');
        top.append(nameButton(r, 'hp-person-name'), badge(r));
        card.append(top);
        card.append(node('p', 'hp-muted', [r.location, r.experience, r.channel].filter(Boolean).join(' · ')));
        const sl = scoreLine(r);
        card.append(sl || node('p', 'hp-person-line hp-cmp-none', 'Not scored yet'));
        const open = node('a', 'hp-morebtn', 'Scores and notes');
        open.href = candidateUrl(r.application_id);
        const acts = node('div', 'card-actions');
        acts.append(open);
        const vid = videoLink(r, 'Watch video');
        if (vid) acts.append(vid);
        card.append(acts);
        grid.append(card);
      });
      fwd.append(grid);
    } else {
      fwd.append(node('p', 'hp-muted', 'No one has reached the interview stage yet.'));
    }

    const everyone = section('Everyone', 'Most recent first.');
    const controls = node('div', 'hp-controls');
    const stageSel = node('select', 'hp-select');
    stageSel.setAttribute('aria-label', 'Stage');
    const stages = Array.from(new Map(all.map((r) => [r.stage, r.stage_label])));
    stageSel.append(new Option('All stages', ''), ...stages.map(([v, l]) => new Option(l + ' (' + all.filter((r) => r.stage === v).length + ')', v)));
    stageSel.value = state.filter.stage;
    const search = node('input', 'hp-search');
    search.type = 'search';
    search.placeholder = 'Search name or location';
    search.setAttribute('aria-label', 'Search candidates by name or location');
    search.value = state.filter.q;
    const rejLabel = node('label', 'hp-check');
    const rej = node('input');
    rej.type = 'checkbox';
    rej.checked = state.filter.rejected;
    rejLabel.append(rej, ' Include rejected and withdrawn');
    const vidLabel = node('label', 'hp-check');
    const vidBox = node('input');
    vidBox.type = 'checkbox';
    vidBox.checked = state.filter.video;
    vidLabel.append(vidBox, ' Only people with a video');
    controls.append(stageSel, search, vidLabel, rejLabel);
    const count = node('p', 'hp-muted');
    const wrap = node('div', 'hp-scroll');
    const table = node('table', 'hp-table');
    const thead = node('thead');
    const hr = node('tr');
    ['Candidate', 'Video', 'Location', 'Stage', 'Experience', 'Heard via', 'Applied', 'Our score', 'AI score'].forEach((h) => hr.append(node('th', null, h)));
    thead.append(hr);
    const tbody = node('tbody');
    table.append(thead, tbody);
    wrap.append(table);
    everyone.append(controls, count, wrap);

    const draw = () => {
      const f = state.filter;
      const q = f.q.trim().toLowerCase();
      const rows = all.filter((r) =>
        (f.stage ? r.stage === f.stage : (f.rejected || !['rejected', 'withdrawn'].includes(r.stage))) &&
        (!f.video || hasVideo(r)) &&
        (!q || ((r.name || '') + ' ' + (r.location || '')).toLowerCase().includes(q)));
      count.textContent = rows.length === all.length ? 'Showing all ' + all.length + '.' : 'Showing ' + rows.length + ' of ' + all.length + '.';
      tbody.replaceChildren(...rows.map((r) => {
        const tr = node('tr');
        const nameCell = node('td');
        nameCell.append(nameButton(r));
        const stageCell = node('td');
        stageCell.append(badge(r));
        const vidCell = node('td');
        vidCell.append(videoLink(r, 'Watch') || node('span', 'hp-cmp-none', '\u2014'));
        const when = r.applied_at ? new Date(r.applied_at) : null;
        tr.append(
          nameCell,
          vidCell,
          node('td', null, r.location || '—'),
          stageCell,
          node('td', 'hp-nowrap', r.experience || '—'),
          node('td', null, r.channel || '—'),
          node('td', 'hp-nowrap', when && !isNaN(when) ? fmtApplied(when) : '—'),
          node('td', 'hp-numcell', fmtScore(r.our_score)),
          node('td', 'hp-numcell', fmtScore(r.ai_score))
        );
        return tr;
      }));
      if (!rows.length) {
        const tr = node('tr');
        const td = node('td', 'hp-muted', 'No candidates match.');
        td.colSpan = 9;
        tr.append(td);
        tbody.append(tr);
      }
    };
    stageSel.onchange = () => { state.filter.stage = stageSel.value; draw(); };
    search.oninput = () => { state.filter.q = search.value; draw(); };
    rej.onchange = () => { state.filter.rejected = rej.checked; draw(); };
    vidBox.onchange = () => { state.filter.video = vidBox.checked; draw(); };
    draw();

    frame('list', head, fwd, everyone);
  }

  // ---------- compare page
  function comparePage() {
    const all = rowsOf('candidates');
    const scored = all.filter(isScored).sort(byScore);
    const waiting = all.filter((r) => isInterviewed(r) && !isScored(r));

    const head = node('div');
    head.append(node('h1', 'page-title', 'Compare candidates'));
    head.append(node('p', 'page-lede', 'Scores run from 1 to 5. Our score is the team\u2019s average and never includes the AI, which has its own column.'));

    const scores = section('Scores, side by side', 'Click an area to see the notes behind its scores.');
    const holder = node('div', 'hp-scroll hp-cmp');
    const toggle = node('label', 'hp-check');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = state.allNotes;
    toggle.append(box, ' Show the notes behind every score');
    const controls = node('div', 'hp-controls');
    controls.append(toggle);
    const drawMatrix = () => {
      const table = scoreMatrix(scored, { names: true, allNotes: state.allNotes, toggle: drawMatrix });
      holder.replaceChildren(table || node('p', 'hp-muted', 'No one has been scored yet.'));
    };
    box.onchange = () => { state.allNotes = box.checked; drawMatrix(); };
    drawMatrix();
    scores.append(controls, holder);
    const legend = node('p', 'hp-muted');
    legend.append(node('span', 'hp-legend'), 'An orange AI score is 2 or more points away from the team\u2019s.');
    scores.append(legend);

    let wait = null;
    if (waiting.length) {
      wait = section('Interviewed, not scored yet');
      const list = node('div', 'hp-waiting');
      waiting.forEach((r) => {
        const item = node('div', 'hp-waiting-item');
        item.append(nameButton(r), badge(r));
        const vid = videoLink(r, 'Video');
        if (vid) item.append(vid);
        list.append(item);
      });
      wait.append(list);
    }

    const notes = section('Interview notes', 'Each person\u2019s notes in full, next to the AI\u2019s assessment.');
    let any = false;
    scored.forEach((r) => {
      const id = String(r.application_id);
      const cards = interviewCards(id);
      if (!cards.length) return;
      any = true;
      const det = node('details', 'hp-cn');
      det.open = state.openNotes.has(id) ? state.openNotes.get(id) : scored.length <= 2;
      det.addEventListener('toggle', () => { state.openNotes.set(id, det.open); });
      const sum = node('summary', null, r.name || '—');
      sum.append(node('span', null, ' · ' + (cards.length === 1 ? '1 set of notes' : cards.length + ' sets of notes')));
      const grid = node('div', 'hp-notegrid');
      grid.append(...cards);
      det.append(sum, grid);
      notes.append(det);
    });
    if (!any) notes.append(node('p', 'hp-muted', 'No interview notes yet.'));

    frame('compare', head, scores, wait, notes);
  }

  // ---------- candidate page
  function scoreForm(r) {
    const me = state.data.me || 'You';
    const mine = rowsOf('scorecards').filter((x) => String(x.application_id) === String(r.application_id) && x.interviewer === me);
    const myNotes = rowsOf('team_notes').find((n) => String(n.application_id) === String(r.application_id) && n.kind_label === 'Interview notes' && n.author === me);
    const areas = (state.data.areas || []).slice();
    mine.forEach((x) => { if (!areas.includes(x.area)) areas.push(x.area); });

    const det = node('details', 'hp-card scoreform');
    det.open = !mine.length && isInterviewed(r);
    det.append(node('summary', null, mine.length ? 'Update your scores (' + me + ')' : 'Add your scores (' + me + ')'));
    det.append(node('p', 'hp-muted', 'Score each area from 1 to 5, or leave it blank. Saving again replaces your earlier scores; other people\u2019s are never changed.'));

    const grid = node('div', 'form-grid');
    const grown = [];
    const grow = (el) => { el.style.height = 'auto'; el.style.height = (el.scrollHeight + 2) + 'px'; };
    const rows = areas.map((area, i) => {
      const prev = mine.find((x) => x.area === area);
      const id = 'sc-' + i;
      const label = node('label', null, area);
      label.htmlFor = id;
      const sel = node('select');
      sel.id = id;
      sel.append(new Option('No score', ''), ...SCORE_CHOICES.map((v) => new Option(v, v)), new Option('N/A', 'na'));
      if (prev && has(prev.score)) {
        const v = String(+prev.score);
        if (!SCORE_CHOICES.includes(v)) sel.append(new Option(v, v));
        sel.value = v;
      } else if (prev && prev.score_text) {
        sel.value = 'na';
      }
      const note = node('textarea');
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

    const notesWrap = node('div', 'form-notes');
    const nl = node('label', null, 'Your interview notes (optional)');
    nl.htmlFor = 'sc-notes';
    const ta = node('textarea');
    ta.id = 'sc-notes';
    ta.maxLength = 8000;
    ta.placeholder = 'What you liked, your concerns, what you didn\u2019t get to ask. Start a line with "- " for a bullet.';
    if (myNotes && myNotes.details) ta.value = myNotes.details;
    const original = ta.value;
    notesWrap.append(nl, ta);
    det.append(notesWrap);

    const actions = node('div', 'form-actions');
    const save = node('button', 'btn', 'Save');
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
      state.flash = 'Saved. Thanks, ' + me + '.';
      await load(true);
    };
    return det;
  }

  function documents(r) {
    const s = section('Documents', 'The interview transcript, resume and anything the agency sent.');
    s.classList.add('docs');
    const holder = node('div');
    holder.append(node('p', 'status', 'Loading\u2026'));
    s.append(holder);
    const id = String(r.application_id);
    const show = (rows) => {
      if (!rows.length) { holder.replaceChildren(node('p', 'hp-muted', 'Nothing saved for this candidate yet.')); return; }
      holder.replaceChildren(...rows.map((d) => {
        const det = node('details');
        const kind = d.metadata && d.metadata.kind;
        const label = (DOC_KINDS.find((k) => k[0] === kind) || [null, 'Document'])[1];
        det.append(node('summary', null, label + (d.occurred_at ? ' · ' + dateOf(d.occurred_at) : '')));
        if (d.summary) det.append(node('p', 'hp-muted', d.summary));
        const url = d.metadata && d.metadata.recording_url;
        if (isLink(url)) {
          const a = node('a', null, 'Open the recording');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          const p = node('p', 'hp-person-line');
          p.append(a);
          det.append(p);
        }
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
          if (error) { holder.replaceChildren(node('p', 'status bad', 'Couldn\u2019t load the documents: ' + error.message)); return; }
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
      const back = node('a', 'back', '\u2190 All candidates');
      back.href = '#/';
      return frame('', back, node('p', 'status', 'That candidate isn\u2019t in the list.'));
    }
    const back = node('a', 'back', '\u2190 All candidates');
    back.href = '#/';

    const head = node('section', 'hp-card');
    const top = node('div', 'hp-person-head');
    let stageBadge = badge(r);
    top.append(node('h1', 'page-title', r.name || '—'), stageBadge);
    head.append(top);
    head.append(node('p', 'page-lede', [r.role, r.location, r.channel, r.experience].filter(Boolean).join(' · ')));
    const stageRow = node('div', 'stage-row');
    const stageStatus = node('span', 'status good');
    stageStatus.setAttribute('role', 'status');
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
    head.append(stageRow);
    const l = links(r);
    if (l.childElementCount) { const p = node('div', 'hp-person-line'); p.append(l); head.append(p); }
    if (r.interview) head.append(node('p', 'hp-muted', r.interview));
    const two = node('div', 'hp-twoscores');
    [['Our score', r.our_score, 'Average of every 1 to 5 score the team gave'], ['AI score', r.ai_score, 'Claude\u2019s average, counted separately']].forEach(([label, v, help]) => {
      const t = node('div');
      t.append(node('div', 'hp-tile-label', label), node('div', 'hp-our-num', fmtScore(v)), node('p', 'hp-muted', help));
      two.append(t);
    });
    head.append(two);

    let flash = null;
    if (state.flash) {
      flash = node('p', 'status good', state.flash);
      flash.setAttribute('role', 'status');
      state.flash = '';
    }

    const scores = section('Scores', 'Each interviewer\u2019s latest scorecard with the notes behind it. The AI has its own column.');
    const matrix = scoreMatrix([r], { names: false, allNotes: true });
    if (matrix) {
      const wrap = node('div', 'hp-scroll');
      wrap.append(matrix);
      const legend = node('p', 'hp-muted');
      legend.append(node('span', 'hp-legend'), 'An orange AI score is 2 or more points away from the team\u2019s.');
      scores.append(wrap, legend);
    } else {
      scores.append(node('p', 'hp-muted', 'No scores yet.'));
    }

    const notes = section('Interview notes', 'Each person\u2019s notes in full, next to the AI\u2019s assessment.');
    const cards = interviewCards(String(r.application_id));
    if (cards.length) {
      const grid = node('div', 'hp-notegrid');
      grid.append(...cards);
      notes.append(grid);
    } else {
      notes.append(node('p', 'hp-muted', 'No interview notes yet.'));
    }

    const others = otherNotes(String(r.application_id), true);
    let other = null;
    if (others.length || r.notes) {
      other = section('Other notes', 'Interviews, recaps and anything else the team logged, newest first.');
      if (others.length) {
        const list = node('div', 'hp-notes');
        list.append(...others);
        other.append(list);
      }
      if (r.notes) {
        other.append(node('h3', 'hp-h3', 'Application notes'));
        other.append(rich(r.notes));
      }
    }

    frame('', back, head, flash, scores, scoreForm(r), notes, other, documents(r));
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
