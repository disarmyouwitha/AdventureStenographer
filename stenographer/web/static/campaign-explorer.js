async function readJson(path, signal) {
  const response = await fetch(path, {signal});
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

function campaignRecords(world) {
  const introduced = id => world.provenance[id]?.introduced_in_session;
  const current = new Set(world.statements.map(record => record.id));
  const replacements = new Map(world.history.filter(record => record.supersedes)
    .map(record => [record.supersedes, record]));
  return {
    entities: world.entities.map(entity => ({
      id: entity.id, n: entity.name, t: entity.type, a: entity.aliases,
      s: introduced(entity.id), evidence: entity.evidence,
    })),
    statements: world.history.filter(record => record.type && ['add', 'correct'].includes(record.op))
      .map(record => ({
        i: record.id, k: record.type === 'event' ? 'e' : record.type === 'relationship' ? 'r' : 'c',
        s: introduced(record.id), su: record.support, x: record.text, evidence: record.evidence,
        a: record.subject_id, b: record.object_id, p: record.predicate, et: record.event_type,
        pt: record.participants?.filter(part => part.entity_id).map(part => [part.entity_id, part.role]),
        sp: record.supersedes, sd: !current.has(record.id), replacement: replacements.get(record.id),
      })),
  };
}

function evidencePanel(citations, sessions, sources, signal) {
  const details = document.createElement('details');
  details.className = 'evidence';
  const summary = document.createElement('summary');
  summary.textContent = `Transcript evidence · ${citations.length}`;
  details.append(summary);
  details.addEventListener('toggle', async () => {
    if (!details.open) return;
    const list = document.createElement('ol');
    const loaded = await Promise.all(citations.map(async cite => {
      const item = document.createElement('li');
      const session = sessions.get(cite.session_id);
      const label = session?.session_number ? `Session ${session.session_number}` : 'Transcript';
      if (!sources.has(cite.session_id)) {
        const request = readJson('/api/sessions/' + encodeURIComponent(cite.session_id), signal)
          .then(source => ({
            run: source.run_id, lines: new Map(source.segments.map(line => [line.id, line])),
          })).catch(() => {
            sources.delete(cite.session_id);
            return null;
          });
        sources.set(cite.session_id, request);
      }
      const source = await sources.get(cite.session_id);
      const line = source?.run === cite.run_id && source.lines.get(cite.segment_id);
      if (!line) {
        item.textContent = `${label} · Cited transcript line unavailable`;
        return item;
      }
      const time = new Date(line.start_ms).toISOString().slice(11, 23);
      const link = document.createElement('a');
      link.href = '/#' + new URLSearchParams({
        session: cite.session_id, run: cite.run_id, line: cite.segment_id, seek: '1',
      });
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = `${label} · ${time}`;
      const quote = document.createElement('blockquote');
      quote.textContent = line.text;
      item.append(link, quote);
      return item;
    }));
    list.append(...loaded);
    details.querySelector('ol')?.remove();
    details.append(list);
  });
  return details;
}

async function startExplorer(root, catalog, signal, requestedMap = null) {
  const $ = selector => root.querySelector(selector);
  const controls = ['#tabs', '#q', '.range'].map($);
  for (const control of controls) control.hidden = true;
  const status = document.createElement('p');
  status.className = 'pad';
  status.setAttribute('role', 'status');
  status.textContent = 'Loading approved campaign records…';
  $('#stage').replaceChildren(status);
  $('#detail').replaceChildren();
  $('#detail').classList.remove('open');
  $('#q').value = '';

  const [world, atlas] = await Promise.all([
    readJson('/api/campaign/world', signal),
    readJson('/api/campaign/maps', signal).catch(() => ({maps: []})),
  ]);
  const maps = new Map((Array.isArray(atlas.maps) ? atlas.maps : [])
    .filter(map => map && /^[a-z0-9-]{1,80}$/.test(map.id) && Array.isArray(map.pins))
    .map(map => [map.id, map]));
  if (signal.aborted) return;
  const DATA = campaignRecords(world);
  const sessions = new Map(catalog.map(session => [session.id, session]));
  const sources = new Map();
  if (!DATA.entities.length && !DATA.statements.length && !maps.size) {
    status.textContent = 'Approved campaign records will appear here after review.';
    return;
  }
  for (const control of controls) control.hidden = false;

  /* ================= model ================= */
  const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const css=v=>getComputedStyle(root).getPropertyValue(v).trim();
  const TYPES=['player','character','creature','faction','location','item','other'];
  const SUPPORT=['observed','reported','inferred','unresolved','speculative'];
  const tcol=t=>css('--t-'+(TYPES.includes(t)?t:'other'));
  const ENT=new Map(DATA.entities.map(e=>[e.id,e]));
  const HISTORY = DATA.statements.sort((a, b) => a.s - b.s);
  const ST = HISTORY.filter(statement => !statement.sd);
  const SESS=[...new Set(HISTORY.map(s=>s.s).concat(DATA.entities.map(e=>e.s)).filter(Boolean))].sort((a,b)=>a-b);
  const MAXS=SESS.at(-1) ?? 1,MINS=SESS[0] ?? 1;
  const ids=s=>{const r=[];if(s.a)r.push(s.a);if(s.b)r.push(s.b);if(s.pt)s.pt.forEach(p=>r.push(p[0]));return r};
  const BYENT=new Map();
  HISTORY.forEach(s=>new Set(ids(s)).forEach(i=>{(BYENT.get(i)||BYENT.set(i,[]).get(i)).push(s)}));
  const nm=id=>ENT.get(id)?.n??id.replace(/^(character|location|item|creature|faction|other|player)-/,'').replace(/-/g,' ');
  const STBY=new Map(HISTORY.map(s=>[s.i,s]));

  const linkedMap = maps.has(requestedMap);
  const st={tab:linkedMap || !SESS.length ? 'maps' : 'overview',map:linkedMap ? requestedMap : maps.keys().next().value,mapPin:null,mapFocus:null,from:MINS,to:MAXS,q:'',sel:null,focusS:null,types:new Set(TYPES),evType:'',support:new Set(SUPPORT)};
  let act=new Map(); // entity activity in range
  const inR=s=>s>=st.from&&s<=st.to;
  function recompute(){act=new Map();ST.forEach(s=>{if(!inR(s.s))return;ids(s).forEach(i=>act.set(i,(act.get(i)||0)+1))})}
  let searchPattern = null;
  const qm = (...fields) => !searchPattern || fields.some(field => searchPattern.test(field ?? ''));
  const entQ = entity => qm(entity.n, ...entity.a);

  function setSearch(query) {
    const quoted = query.match(/^(?:"([^"]*)"|“([^”]*)”)$/);
    const term = (quoted?.[1] ?? quoted?.[2] ?? query).trim();
    st.q = term;
    if (!term) {
      searchPattern = null;
      return;
    }
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const word = '[\\p{L}\\p{M}\\p{N}_]';
    const pattern = quoted ? `(?<!${word})${literal}(?!${word})` : literal;
    searchPattern = new RegExp(`(${pattern})`, 'iu');
  }

  function hl(text) {
    const value = String(text ?? '');
    if (!searchPattern) return esc(value);
    return value.split(searchPattern).map((part, index) =>
      index % 2 ? `<mark>${esc(part)}</mark>` : esc(part)).join('');
  }
  const chip=(id,extra='')=>{const e=ENT.get(id);return `<span class="chip" data-ent="${esc(id)}"><i class="dot" data-color="t-${e?.t || "other"}"></i>${esc(nm(id))}${extra}</span>`};
  const sess=n=>'S'+n;
  const kind=s=>s.k==='e'?'event':s.k==='r'?'relationship':'claim';

  /* ================= shell ================= */
  const TABS=[['overview','Overview'],['timeline','Timeline'],['presence','Presence'],['graph','Relationship graph'],['entities','Entities'],['events','Events'],['places','Places'],...(maps.size ? [['maps','Maps']] : []),['items','Item tracker'],['claims','Claims & mysteries']];
  function shell(){
    $('#tabs').innerHTML=TABS.map(([k,l])=>`<button data-k="${k}" aria-pressed="${st.tab===k}" class="${st.tab===k?'on':''}">${l}</button>`).join('');
    $('#q').hidden=st.tab==='maps';
    $('.range').hidden=st.tab==='maps';
    $('#rf').textContent=st.from;$('#rt').textContent=st.to;$('#from').value=st.from;$('#to').value=st.to;
  }
  $('#tabs').onclick=e=>{const b=e.target.closest('button');if(b){if(b.dataset.k==='maps')stopPlay();st.tab=b.dataset.k;shell();render()}};
  for(const id of['from','to']){const el=$('#'+id);el.min=MINS;el.max=MAXS;
    el.oninput=()=>{st.from=+$('#from').value;st.to=+$('#to').value;if(st.from>st.to){if(id==='from')st.to=st.from;else st.from=st.to}shell();rangeChanged()}}
  $('#all').onclick=()=>{stopPlay();st.from=MINS;st.to=MAXS;shell();rangeChanged()};
  let timer=null;
  function stopPlay(){clearInterval(timer);timer=null;$('#play').textContent='▶ Play'}
  $('#play').onclick=()=>{if(timer){stopPlay();return}
    st.from=MINS;st.to=MINS;$('#play').textContent='⏸ Pause';shell();rangeChanged();
    timer=setInterval(()=>{if(st.to>=MAXS){stopPlay();return}st.to++;shell();rangeChanged()},900)};
  let rt=0;function rangeChanged(){recompute();clearTimeout(rt);rt=setTimeout(render,30)}
  $('#q').oninput = event => {
    setSearch(event.target.value.trim());
    resultLimits.clear();
    clearTimeout(rt);
    rt = setTimeout(render, 120);
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (st.sel || st.mapPin)) {
      st.sel = null;
      st.mapPin = null;
      detail();
    }
    if (event.key === '/' && st.tab !== 'maps' && !document.activeElement.matches('input, textarea, select, [contenteditable]')) {
      event.preventDefault();
      $('#q').focus();
    }
  }, {signal});
  root.addEventListener('click', e=>{if(e.target.closest('.evidence'))return;const c=e.target.closest('[data-ent]');if(c){select(c.dataset.ent)}const s=e.target.closest('[data-st]');if(s&&!e.target.closest('[data-ent]')){selectSt(s.dataset.st)}
    const g=e.target.closest('[data-goto]');if(g){st.tab=g.dataset.goto;shell();render()}}, {signal});
  const tip=$('#tip');
  root.addEventListener('mousemove',e=>{const t=e.target.closest('[data-tip]');if(t){tip.textContent=t.dataset.tip;tip.style.display='block';tip.style.left=Math.min(innerWidth-270,e.clientX+12)+'px';tip.style.top=(e.clientY+14)+'px'}else tip.style.display='none'}, {signal});
  root.addEventListener('mouseleave', () => { tip.style.display = 'none'; }, {signal});


  function select(id,focusS=null){st.mapPin=null;st.sel={k:'e',id};st.focusS=focusS;detail();
    if(st.tab==='graph'){if(!GS||!GS.has(id))render()} // selection on a visible node just restyles; no relayout
    else if(st.tab==='entities')render(true)}
  function selectSt(id){if(!STBY.has(id))return;st.sel={k:'s',id};detail();root.querySelectorAll('.ev.sel,.row.sel').forEach(x=>x.classList.remove('sel'));root.querySelectorAll(`[data-st="${CSS.escape(id)}"]`).forEach(x=>x.classList.add('sel'))}

  function render(keepScroll){
    stopGraph();
    const el=$('#stage'),sc=el.scrollTop;
    el.innerHTML='';el.onclick=null;
    ({overview:vOverview,timeline:vTimeline,presence:vPresence,graph:vGraph,entities:vEntities,events:vEvents,places:vPlaces,maps:vMaps,items:vItems,claims:vClaims})[st.tab](el);
    if(keepScroll)el.scrollTop=sc;
    detail();
  }

  /* ================= detail panel ================= */
  function stmtHtml(s,focus){
    const who=s.k==='r'?`${chip(s.a)} <span class="arrow">${esc(s.p?.replace(/_/g,' '))} →</span> ${chip(s.b)}<br>`:'';
    const parts=s.pt?`<div>${s.pt.map(([i,r])=>chip(i,`<span class="muted">${esc(r)}</span>`)).join('')}</div>`:'';
    return `<div class="claim ${focus?'focus':''} ${s.sd?'sd':''}" data-st="${esc(s.i)}"><div class="muted meta-small">${sess(s.s)} · ${s.et?esc(s.et.replace(/_/g,' '))+' · ':''}<span class="sup-${s.su}">${esc(s.su)}</span>${s.sp?' · corrects an earlier claim':''}${s.sd?' · superseded':''}</div>${who}${esc(s.x)}${parts}<div data-evidence="${esc(s.i)}"></div></div>`;
  }
  function spark(eid){
    const c={};(BYENT.get(eid)||[]).forEach(s=>c[s.s]=(c[s.s]||0)+1);
    const mx=Math.max(1,...Object.values(c)),W=380,bw=W/(MAXS-MINS+1);
    return `<svg viewBox="0 0 ${W} 44" width="100%">${SESS.map(n=>{const v=c[n]||0,h=v/mx*34;return `<rect x="${(n-MINS)*bw+.5}" y="${38-h}" width="${bw-1}" height="${Math.max(v?2:0,h)}" fill="${inR(n)?'var(--accent)':'var(--line)'}" data-tip="Session ${n}: ${v} statements"/>`}).join('')}<line x1="0" x2="${W}" y1="38.5" y2="38.5" stroke="var(--line)"/><text x="0" y="48">S${MINS}</text><text x="${W}" y="48" text-anchor="end">S${MAXS}</text></svg>`;
  }
  function showDetail(html, entry = null, replacement = null) {
    const panel = $('#detail');
    panel.classList.toggle('open', Boolean(entry));
    panel.innerHTML = (entry ? '<button class="btn" id="detail-close" type="button" aria-label="Close details">×</button>' : '') + html;
    $('#detail-close')?.addEventListener('click', () => {
      st.sel = null;
      st.mapPin = null;
      detail();
    });
    for (const container of panel.querySelectorAll('[data-evidence]')) {
      const citations = STBY.get(container.dataset.evidence)?.evidence;
      if (citations?.length) container.append(evidencePanel(citations, sessions, sources, signal));
    }
    if (entry && !entry.k && entry.evidence.length) {
      $('#entity-evidence').append(evidencePanel(entry.evidence, sessions, sources, signal));
    }
    if (replacement?.evidence.length) {
      const section = document.createElement('section');
      const heading = document.createElement('h4');
      heading.textContent = replacement.op === 'retract' ? 'Retracted' : 'Corrected later';
      const explanation = document.createElement('p');
      explanation.textContent = replacement.text;
      section.append(heading, explanation, evidencePanel(replacement.evidence, sessions, sources, signal));
      panel.append(section);
    }
  }

  function detail(){
    const d=$('#detail'),sel=st.sel;
    if (!sel && st.tab === 'maps') {
      const pin = st.mapPin;
      if (pin) showDetail(`<h2>${esc(pin.title)}</h2><p class="muted">${esc(pin.note || 'Marked on the DM’s original map.')}</p>`, {});
      else showDetail('<p class="hint">Choose a marked place to explore it.</p>');
      return;
    }
    if(!sel){showDetail(`<div class="hint">Click any character, place, item, event or claim to see its full dossier here — activity over time, relationships, events and every recorded claim.</div>`);return}
    if(sel.k==='s'){const s=STBY.get(sel.id);showDetail(`<h2>${esc(kind(s)[0].toUpperCase()+kind(s).slice(1))}</h2>${stmtHtml(s)}<h4>Involves</h4>${[...new Set(ids(s))].map(i=>chip(i)).join('')}`+(s.sp?`<h4>Replaces</h4>${STBY.get(s.sp)?stmtHtml(STBY.get(s.sp)):'<span class="muted">earlier claim</span>'}`:''),s,s.replacement);return}
    const e=ENT.get(sel.id);if(!e){showDetail('');return}
    const all=BYENT.get(e.id)||[];
    const rels=all.filter(s=>s.k==='r'&&!s.sd),evs=all.filter(s=>s.k==='e'),claims=all.filter(s=>s.k==='c'&&s.a===e.id);
    let h=`<h2><i class="dot" data-color="t-${e.t}"></i> ${esc(e.n)}</h2><span class="badge" data-color="t-${e.t}">${esc(e.t)}</span><span class="muted">introduced in S${e.s} · ${all.length} statements</span>`;
    if(e.a.length)h+=`<div class="muted gap-above">Also known as: ${e.a.map(esc).join(', ')}</div>`;
    const matchingMaps = [...maps.values()].filter(map =>
      map.entity === e.id || map.pins.some(pin => pin.entity === e.id));
    if (matchingMaps.length) {
      h += `<div class="atlas-dossier-links">${matchingMaps.map(map =>
        `<button type="button" class="btn" data-show-map="${esc(map.id)}">Show on map <span class="muted">· ${esc(map.title)}</span></button>`
      ).join('')}</div>`;
    }
    h+='<div id="entity-evidence"></div>';
    h+=`<h4>Activity by session (highlight = selected range)</h4>${spark(e.id)}`;
    // relationships
    if(rels.length){h+=`<h4>Relationships</h4>`+rels.sort((a,b)=>a.s-b.s).map(s=>{const out=s.a===e.id;return `<div class="relation-row ${inR(s.s)?'':'dim'}" data-st="${esc(s.i)}"><span class="muted">${sess(s.s)}</span> ${out?'':chip(s.a)+' '}<span class="arrow">${out?'':'→ '}${esc(s.p.replace(/_/g,' '))}${out?' →':' → this'}</span> ${out?chip(s.b):''}</div>`}).join('')}
    // players / characters
    const co={};evs.forEach(s=>s.pt.forEach(([i])=>{if(i!==e.id)co[i]=(co[i]||0)+1}));
    const top=Object.entries(co).sort((a,b)=>b[1]-a[1]).slice(0,14);
    if(top.length)h+=`<h4>Most often in events with</h4>`+top.map(([i,c])=>chip(i,`<span class="muted">${c}</span>`)).join('');
    if(e.t==='item'){const j=itemJourney(e.id);if(j.length)h+=`<h4>Item journey</h4><div>${j.map(x=>`<div class="compact-row"><span class="muted">${sess(x.s)}</span> ${x.g?chip(x.g)+'<span class="arrow">→</span>':''}${x.r?chip(x.r):'<span class="muted">?</span>'}</div>`).join('')}</div>`}
    if(e.t==='location'){const kids=ST.filter(s=>s.p==='located_in'&&s.b===e.id),par=ST.filter(s=>s.p==='located_in'&&s.a===e.id);
      if(par.length)h+=`<h4>Located in</h4>${[...new Set(par.map(s=>s.b))].map(i=>chip(i)).join('')}`;
      if(kids.length)h+=`<h4>Contains</h4>${[...new Set(kids.map(s=>s.a))].map(i=>chip(i)).join('')}`}
    if(evs.length)h+=`<h4>Events (${evs.length})</h4>`+evs.sort((a,b)=>a.s-b.s).slice(0,60).map(s=>stmtHtml(s,s.s===st.focusS)).join('')+(evs.length>60?`<div class="muted">+${evs.length-60} more — see the Events tab</div>`:'');
    if(claims.length)h+=`<h4>Claims (${claims.length})</h4>`+claims.sort((a,b)=>a.s-b.s).map(s=>stmtHtml(s,s.s===st.focusS)).join('');
    showDetail(h,e);
    d.querySelectorAll('[data-show-map]').forEach(button => {
      button.onclick = () => openMap(button.dataset.showMap, true);
    });
    if(st.focusS)d.querySelector('.claim.focus')?.scrollIntoView({block:'center'});
  }
  function itemJourney(id){
    return ST.filter(s=>s.et==='item_transfer'&&s.pt.some(p=>p[0]===id&&p[1]==='item')).sort((a,b)=>a.s-b.s).map(s=>({s:s.s,g:s.pt.find(p=>p[1]==='giver')?.[0],r:s.pt.find(p=>p[1]==='recipient')?.[0]}));
  }
  const typeBar=()=>`<span class="legend">${TYPES.map(t=>`<label data-t="${t}" class="${st.types.has(t)?'':'off'}"><i class="dot" data-color="t-${t}"></i>${t}</label>`).join('')}</span>`;
  function wireTypes(el,cb){el.querySelectorAll('.legend label[data-t]').forEach(l=>l.onclick=()=>{const t=l.dataset.t;st.types.has(t)?st.types.delete(t):st.types.add(t);cb()})}

  /* ================= overview ================= */
  const OVERVIEW_CATEGORIES = new Map([
    ['all', 'All'], ['character', 'Characters'], ['item', 'Items'], ['location', 'Locations'],
    ['faction', 'Factions'], ['creature', 'Creatures'], ['player', 'Players'], ['other', 'Other'],
    ['e', 'Events'], ['r', 'Relationships'], ['c', 'Claims'],
  ]);
  const RESULT_PAGE_SIZE = 15;
  let overviewCategory = 'all';
  const resultLimits = new Map();

  function overviewMatches() {
    const entityType = TYPES.includes(overviewCategory);
    const statementType = !entityType && overviewCategory !== 'all';
    const entities = statementType ? [] : DATA.entities.filter(entity =>
      (!entityType || entity.t === overviewCategory) &&
      (inR(entity.s) || act.has(entity.id)) &&
      entQ(entity)
    ).sort((a, b) => a.n.localeCompare(b.n));
    const entityIds = new Set(entities.map(entity => entity.id));
    const statements = ST.filter(statement => {
      if (statementType && statement.k !== overviewCategory) return false;
      const participants = [...new Set(ids(statement))].map(id => ENT.get(id));
      if (entityType) return participants.some(entity => entityIds.has(entity.id));
      return qm(statement.x, statement.et?.replaceAll('_', ' '), statement.p?.replaceAll('_', ' '),
        ...participants.flatMap(entity => [entity.n, ...entity.a]));
    });
    return {entities, statements};
  }

  function overviewResults(entities, statements) {
    const count = entities.length + statements.length;
    const group = (id, title, records, row) => {
      if (!records.length) return '';
      const limit = resultLimits.get(id) ?? RESULT_PAGE_SIZE;
      const items = records.slice(0, limit).map(row).join('');
      return `<section aria-labelledby="overview-${id}-title">
        <h3 id="overview-${id}-title">${title}</h3>
        <div class="overview-result-list" data-result-list="${id}">${items}</div>
        ${records.length > limit ? `<button type="button" class="btn" data-more-results="${id}">Show more ${title.toLowerCase()}</button>` : ''}
      </section>`;
    };
    return `<div class="card overview-results">
      <p class="muted" role="status">${count ? `${count.toLocaleString()} ${count === 1 ? 'result' : 'results'}` : 'No matches in the selected session range.'}</p>
      ${group('entities', 'Entities', entities, entity => `<button type="button" class="overview-result" data-ent="${esc(entity.id)}">
        <span class="muted">${esc(entity.t)} · Introduced in Session ${entity.s}</span>
        <strong>${hl(entity.n)}</strong>
        ${entity.a.length ? `<span class="muted">Also known as ${hl(entity.a.join(', '))}</span>` : ''}
      </button>`)}
      ${group('findings', 'Findings', statements, statement => {
        const participants = [...new Set(ids(statement))].map(nm).join(', ');
        return `<button type="button" class="overview-result" data-st="${esc(statement.i)}">
          <span class="muted">Session ${statement.s} · ${kind(statement)} · ${esc(statement.su)}</span>
          <span>${hl(statement.x)}</span>
          ${participants ? `<span class="muted">${hl(participants)}</span>` : ''}
        </button>`;
      })}
    </div>`;
  }

  function vOverview(el){
    const filtered = Boolean(st.q || overviewCategory !== 'all');
    const {entities, statements} = filtered ? overviewMatches() : {entities: DATA.entities, statements: ST};
    const inS = statements.filter(statement => inR(statement.s));
    const newE = entities.filter(entity => inR(entity.s));
    const sup={};inS.forEach(s=>sup[s.su]=(sup[s.su]||0)+1);
    const byT={};newE.forEach(e=>byT[e.t]=(byT[e.t]||0)+1);
    const per={};SESS.forEach(n=>per[n]={c:0,e:0,r:0,n:0});statements.forEach(s=>per[s.s] && per[s.s][s.k]++);entities.forEach(e=>{if(per[e.s])per[e.s].n++});
    const mx=Math.max(1,...SESS.map(n=>per[n].c+per[n].e+per[n].r)),W=900,H=190,bw=W/(MAXS-MINS+1);
    const col={c:'var(--accent)',e:'var(--t-item)',r:'var(--t-location)'};
    const bars=SESS.map(n=>{let y=H-22,o='';const x=(n-MINS)*bw;for(const k of['c','e','r']){const h=per[n][k]/mx*(H-34);y-=h;o+=`<rect x="${x+1}" y="${y}" width="${bw-2}" height="${h}" fill="${col[k]}" opacity="${inR(n)?1:.25}"/>`}
      return `<g data-tip="Session ${n}: ${per[n].c} claims, ${per[n].e} events, ${per[n].r} relationships, ${per[n].n} new entities">${o}<rect x="${x}" y="0" width="${bw}" height="${H}" fill="transparent" class="sb clickable" data-n="${n}"/>${n%5===0||n===MINS?`<text x="${x+bw/2}" y="${H-8}" text-anchor="middle">${n}</text>`:''}</g>`}).join('');
    const topE=[...act.entries()].map(([i,c])=>[ENT.get(i),c]).filter(x=>x[0]).sort((a,b)=>b[1]-a[1]).slice(0,18);
    const mxe=topE[0]?.[1]||1;
    const evT={};inS.filter(s=>s.k==='e').forEach(s=>evT[s.et]=(evT[s.et]||0)+1);
    const evTop=Object.entries(evT).sort((a,b)=>b[1]-a[1]).slice(0,12),mxv=evTop[0]?.[1]||1;
    const bar=(label,v,m,color)=>`<div class="meter-row"><span class="meter-label">${label}</span><progress max="${Math.max(m, 1)}" value="${v}" aria-label="Count" data-color="${color}"></progress><span class="muted align-right">${v}</span></div>`;
    el.innerHTML=`<div class="pad">
    <nav class="overview-categories" aria-label="Campaign categories">${[...OVERVIEW_CATEGORIES].map(([key, label]) =>
      `<button type="button" class="btn" data-category="${key}" aria-pressed="${overviewCategory === key}">${label}</button>`
    ).join('')}</nav>
    <div class="card"><h3>${filtered ? 'Matching activity by session' : 'Knowledge recorded per session'} <span class="legend chart-legend plain-heading"><span><i class="dot" data-color="accent"></i> claims</span><span><i class="dot" data-color="t-item"></i> events</span><span><i class="dot" data-color="t-location"></i> relationships</span></span> <span class="plain-heading">— click a bar to focus that session</span></h3><svg viewBox="0 0 ${W} ${H}" width="100%">${bars}</svg></div>
    ${filtered ? overviewResults(entities, TYPES.includes(overviewCategory) ? [] : [...inS].reverse()) : ''}
    ${filtered ? '' : `<div class="two">
     <div class="card"><h3>Most active entities in range</h3>${topE.map(([e,c])=>bar(`<span class="chip no-margin" data-ent="${esc(e.id)}"><i class="dot" data-color="t-${e.t}"></i>${esc(e.n)}</span>`,c,mxe,`t-${e.t}`)).join('')}</div>
     <div class="card"><h3>Event types</h3>${evTop.map(([t,c])=>bar(esc(t.replace(/_/g,' ')),c,mxv,'t-item')).join('')}</div>
     <div class="card"><h3>How well-supported is it?</h3>${SUPPORT.map(k=>bar(`<span class="sup-${k}">${k}</span>`,sup[k]||0,Math.max(...Object.values(sup),1),`s-${k}`)).join('')}<div class="muted support-legend"><b>observed</b> seen/heard directly · <b>reported</b> told by someone · <b>inferred</b> deduced · <b>unresolved/speculative</b> open questions.</div></div>
     <div class="card"><h3>New entities by type</h3>${TYPES.filter(t=>byT[t]).map(t=>bar(t,byT[t],Math.max(...Object.values(byT)),`t-${t}`)).join('')}</div>
    </div>`}</div>`;
    el.querySelector('.overview-categories').addEventListener('click', event => {
      const category = event.target.closest('button')?.dataset.category;
      if (!category || category === overviewCategory) return;
      overviewCategory = category;
      resultLimits.clear();
      render();
      el.querySelector(`[data-category="${category}"]`).focus();
    });
    el.querySelectorAll('[data-more-results]').forEach(button => {
      button.addEventListener('click', () => {
        const group = button.dataset.moreResults;
        const limit = resultLimits.get(group) ?? RESULT_PAGE_SIZE;
        resultLimits.set(group, limit + RESULT_PAGE_SIZE);
        render(true);
        el.querySelector(`[data-result-list="${group}"]`).children[limit]?.focus();
      });
    });
    el.querySelectorAll('.sb').forEach(r=>r.onclick=()=>{st.from=st.to=+r.dataset.n;shell();rangeChanged()});
  }

  /* ================= timeline ================= */
  function vTimeline(el){
    const types=[...new Set(ST.filter(s=>s.k==='e').map(s=>s.et))].sort();
    const selE=st.sel?.k==='e'?st.sel.id:null;
    el.innerHTML=`<div class="bar"><label>Event type <select id="et"><option value="">all</option>${types.map(t=>`<option ${st.evType===t?'selected':''} value="${esc(t)}">${esc(t.replace(/_/g,' '))}</option>`).join('')}</select></label>
    <label><input type="checkbox" id="onlysel" ${st.onlySel?'checked':''} ${selE?'':'disabled'}> only <b>${selE?esc(nm(selE)):'selected entity'}</b></label><span class="muted">Approved events by source session. Narrow the range up top, or press ▶ Play.</span></div><div id="tlb"></div>`;
    $('#et').onchange=e=>{st.evType=e.target.value;render()};$('#onlysel').onchange=e=>{st.onlySel=e.target.checked;render()};
    let h='';
    for(const n of SESS.filter(inR)){
      const ev=ST.filter(s=>s.s===n&&s.k==='e'&&(!st.evType||s.et===st.evType)&&(!st.onlySel||!selE||ids(s).includes(selE))&&qm(s.x,...s.pt.map(p=>nm(p[0]))));
      const born=DATA.entities.filter(e=>e.s===n&&e.t!=='other'&&e.t!=='player');
      if(!ev.length&&(st.evType||st.q||st.onlySel))continue;
      h+=`<section class="sess" id="s${n}"><h2>Session ${n}<small>${ev.length} events · ${born.length} new entities</small></h2>`;
      if(born.length&&!st.evType&&!st.q)h+=`<div class="timeline-new"><span class="muted">New: </span>${born.slice(0,30).map(e=>chip(e.id)).join('')}${born.length>30?`<span class="muted"> +${born.length-30}</span>`:''}</div>`;
      h+=ev.map(s=>`<div class="ev ${st.sel?.id===s.i?'sel':''}" data-st="${esc(s.i)}"><span class="et">${esc(s.et.replace(/_/g,' '))}</span>${hl(s.x)}<div>${s.pt.map(([i,r])=>chip(i,`<span class="muted">${esc(r)}</span>`)).join('')}</div></div>`).join('');
      h+='</section>';
    }
    $('#tlb').innerHTML=h||'<div class="pad hint">No events match.</div>';
  }

  /* ================= presence heat-map ================= */
  function vPresence(el){
    st.pN??=60;st.pSort??='first';st.pType??='character';
    el.innerHTML=`<div class="bar"><label>Show <select id="pt">${TYPES.map(t=>`<option ${st.pType===t?'selected':''}>${t}</option>`).join('')}</select></label><label>Top <input type="range" id="pn" min="10" max="120" value="${st.pN}"><b>${st.pN}</b></label><label>Sort <select id="ps"><option value="first" ${st.pSort==='first'?'selected':''}>first appearance</option><option value="act" ${st.pSort==='act'?'selected':''}>most active</option></select></label><span class="muted">Each cell is how much is recorded about an entity in a session. Click a cell to read it.</span></div><div id="ph" class="pad"></div>`;
    $('#pt').onchange=e=>{st.pType=e.target.value;render()};$('#pn').oninput=e=>{st.pN=+e.target.value;render()};$('#ps').onchange=e=>{st.pSort=e.target.value;render()};
    let list=DATA.entities.filter(e=>e.t===st.pType&&(act.get(e.id)||0)>0&&entQ(e));
    list.sort((a,b)=>(act.get(b.id)||0)-(act.get(a.id)||0));list=list.slice(0,st.pN);
    if(st.pSort==='first')list.sort((a,b)=>a.s-b.s||(act.get(b.id)||0)-(act.get(a.id)||0));
    const cols=SESS.filter(inR),cw=Math.max(8,Math.min(22,Math.floor(780/cols.length))),LW=170,rh=17;
    const cnt=new Map();list.forEach(e=>{const m={};(BYENT.get(e.id)||[]).forEach(s=>m[s.s]=(m[s.s]||0)+1);cnt.set(e.id,m)});
    const mx=Math.max(1,...list.flatMap(e=>cols.map(n=>cnt.get(e.id)[n]||0)));
    const c=tcol(st.pType);
    let svg=`<svg width="${LW+cols.length*cw+10}" height="${list.length*rh+30}">`;
    cols.forEach((n,i)=>{if(cols.length<=40||n%5===0)svg+=`<text x="${LW+i*cw+cw/2}" y="10" text-anchor="middle">${n}</text>`});
    list.forEach((e,r)=>{const y=20+r*rh;svg+=`<text x="${LW-6}" y="${y+12}" text-anchor="end" class="chart-label" data-ent="${esc(e.id)}">${esc(e.n.length>26?e.n.slice(0,25)+'…':e.n)}</text>`;
      cols.forEach((n,i)=>{const v=cnt.get(e.id)[n]||0;svg+=`<rect x="${LW+i*cw}" y="${y}" width="${cw-1}" height="${rh-1}" rx="2" fill="${v?c:'var(--line)'}" opacity="${v?.2+.8*v/mx:.35}" class="clickable pc" data-e="${esc(e.id)}" data-n="${n}" data-tip="${esc(e.n)} · Session ${n}: ${v} statements"/>`})});
    $('#ph').innerHTML=list.length?svg+'</svg>':'<span class="hint">Nothing to show for these filters.</span>';
    el.querySelectorAll('.pc').forEach(r=>r.onclick=()=>select(r.dataset.e,+r.dataset.n));
  }

  /* ================= relationship graph ================= */
  let raf=0,GS=null;function stopGraph(){cancelAnimationFrame(raf);GS=null}
  const POS=new Map(); // entity id -> {x,y,fixed}
  function vGraph(el){
    st.gN??=60;st.gRel??=true;st.gEv??=false;st.gLoc??=false;
    el.innerHTML=`<div id="gtools"><div class="bar graph-bar"><span class="legend" id="gl"></span></div><div class="bar graph-bar"><label>Nodes <input type="range" id="gn" min="10" max="300" value="${st.gN}"><b>${st.gN}</b></label>
     <label><input type="checkbox" id="gr" ${st.gRel?'checked':''}> relationships</label><label><input type="checkbox" id="ge" ${st.gEv?'checked':''}> shared events</label><label><input type="checkbox" id="gp" ${st.gLoc?'checked':''}> “located in”</label>
     <button class="btn" id="gfit">Fit</button><button class="btn" id="gre" title="Forget positions and lay out again">Re-layout</button><button class="btn" id="gun" title="Release all pinned nodes">Unpin all</button>
     <span class="muted">drag = move &amp; pin · double-click = unpin · scroll = zoom · click = dossier</span></div></div><div id="gwrap"><canvas id="gc"></canvas></div>`;
    $('#gl').innerHTML=TYPES.map(t=>`<label data-t="${t}" class="${st.types.has(t)?'':'off'}"><i class="dot" data-color="t-${t}"></i>${t}</label>`).join('');
    wireTypes(el,render);
    $('#gn').oninput=e=>{st.gN=+e.target.value;e.target.nextElementSibling.textContent=st.gN;clearTimeout(rt);rt=setTimeout(render,120)};
    for(const[k,id]of[['gRel','gr'],['gEv','ge'],['gLoc','gp']])$('#'+id).onchange=e=>{st[k]=e.target.checked;render()};
    const cv=$('#gc'),wrap=$('#gwrap');wrap.style.top=$('#gtools').offsetHeight+'px';
    const W=wrap.clientWidth,H=wrap.clientHeight,dpr=devicePixelRatio||1;cv.width=W*dpr;cv.height=H*dpr;const g=cv.getContext('2d');

    /* --- choose nodes --- */
    let cand=DATA.entities.filter(e=>st.types.has(e.t)&&(act.get(e.id)||0)>0&&entQ(e));
    cand.sort((a,b)=>(act.get(b.id)||0)-(act.get(a.id)||0));
    const nodes=cand.slice(0,st.gN);
    const sel0=st.sel?.k==='e'?st.sel.id:null;
    if(sel0&&ENT.get(sel0)&&act.get(sel0)){ // always include the selection and its direct neighbours
      const have=new Set(nodes.map(n=>n.id));let extra=0;
      for(const id of [sel0,...(BYENT.get(sel0)||[]).filter(s=>inR(s.s)).flatMap(ids)]){
        if(have.has(id)||!ENT.get(id)||!act.get(id)||(id!==sel0&&(extra>=30||!st.types.has(ENT.get(id).t))))continue;
        have.add(id);nodes.push(ENT.get(id));if(id!==sel0)extra++}}
    const ix=new Map(nodes.map((n,i)=>[n.id,i]));
    let fresh=0;
    const N=nodes.map(e=>{let p=POS.get(e.id);if(!p){fresh++;const a=Math.random()*6.283,r=40+Math.random()*180;p={x:Math.cos(a)*r,y:Math.sin(a)*r};POS.set(e.id,p)}
      return{e,p,vx:0,vy:0,r:5+Math.sqrt(act.get(e.id)||1)*1.5}});

    /* --- edges (a→b direction kept for relationships) --- */
    const em=new Map();
    const addE=(a,b,w,label)=>{if(a===b||!ix.has(a)||!ix.has(b))return;const k=a<b?a+'|'+b:b+'|'+a;let x=em.get(k);
      if(!x){x={a:ix.get(a),b:ix.get(b),w:0,labels:new Map()};em.set(k,x)}x.w+=w;
      if(label){const dir=ix.get(a)===x.a?1:-1;const cur=x.labels.get(label)||{n:0,dir};cur.n++;x.labels.set(label,cur)}};
    ST.forEach(s=>{if(!inR(s.s))return;
      if(s.k==='r'){if(s.p==='located_in'?st.gLoc:st.gRel)addE(s.a,s.b,1,s.p.replace(/_/g,' '))}
      else if(s.k==='e'&&st.gEv){const p=[...new Set(s.pt.map(x=>x[0]))].filter(i=>ix.has(i));if(p.length<=6)for(let i=0;i<p.length;i++)for(let j=i+1;j<p.length;j++)addE(p[i],p[j],.5)}});
    const E=[...em.values()];

    /* --- physics: runs hot only for new nodes, never restarts on click --- */
    let alpha=fresh?1:.05,hover=null,drag=null,pan=null,moved=false,view={x:W/2,y:H/2,k:.9};
    const step=()=>{
      for(let i=0;i<N.length;i++){const a=N[i];for(let j=i+1;j<N.length;j++){const b=N[j];let dx=a.p.x-b.p.x,dy=a.p.y-b.p.y,d2=dx*dx+dy*dy+.1;if(d2<160000){const d=Math.sqrt(d2),f=2600/d2*alpha;dx/=d;dy/=d;a.vx+=dx*f;a.vy+=dy*f;b.vx-=dx*f;b.vy-=dy*f}}a.vx-=a.p.x*.003*alpha;a.vy-=a.p.y*.003*alpha}
      E.forEach(x=>{const a=N[x.a],b=N[x.b],dx=b.p.x-a.p.x,dy=b.p.y-a.p.y,d=Math.sqrt(dx*dx+dy*dy)||1,L=120+a.r+b.r,f=(d-L)*.012*Math.min(1.6,.6+x.w*.4)*alpha;a.vx+=dx/d*f;a.vy+=dy/d*f;b.vx-=dx/d*f;b.vy-=dy/d*f});
      N.forEach(n=>{if(n.p.fixed||n===drag){n.vx=n.vy=0;return}n.vx*=.6;n.vy*=.6;n.p.x+=n.vx;n.p.y+=n.vy});
      alpha*=.97;if(alpha<.004)alpha=0};
    if(fresh)for(let i=0;i<300;i++)step();
    const fit=()=>{if(!N.length)return;let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;N.forEach(n=>{x0=Math.min(x0,n.p.x-n.r-40);x1=Math.max(x1,n.p.x+n.r+40);y0=Math.min(y0,n.p.y-n.r-20);y1=Math.max(y1,n.p.y+n.r+30)});
      const k=Math.min(2,Math.min(W/(x1-x0),H/(y1-y0)));view={k,x:W/2-k*(x0+x1)/2,y:H/2-k*(y0+y1)/2}};
    fit();
    $('#gfit').onclick=fit;
    $('#gre').onclick=()=>{N.forEach(n=>POS.delete(n.e.id));render()};
    $('#gun').onclick=()=>{N.forEach(n=>delete n.p.fixed);alpha=.5};

    /* --- drawing --- */
    const ink=css('--ink'),mute=css('--mute'),acc=css('--accent'),panel=css('--panel');
    const label=(txt,x,y,color,size,bg=true)=>{g.font=size+'px system-ui';const w=g.measureText(txt).width;
      if(bg){g.globalAlpha=.88;g.fillStyle=panel;g.fillRect(x-w/2-2,y-size*.5-1,w+4,size+3);g.globalAlpha=1}
      g.fillStyle=color;g.fillText(txt,x,y+size*.35)};
    const draw=()=>{
      step();
      const sel=st.sel?.k==='e'&&ix.has(st.sel.id)?ix.get(st.sel.id):-1;
      const nb=new Set();if(sel>=0){nb.add(sel);E.forEach(x=>{if(x.a===sel)nb.add(x.b);if(x.b===sel)nb.add(x.a)})}
      const hv=hover?N.indexOf(hover):-1;
      const qs=st.q?new Set(N.map((n,i)=>entQ(n.e)?i:-1).filter(i=>i>=0)):null;
      g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,W,H);g.translate(view.x,view.y);g.scale(view.k,view.k);
      g.textAlign='center';g.textBaseline='alphabetic';
      const fs=Math.max(11,12/view.k); // keep text a constant on-screen size
      const lines=[];
      E.forEach(x=>{const a=N[x.a],b=N[x.b],rel=x.labels.size>0,on=sel>=0&&(x.a===sel||x.b===sel),dimE=sel>=0&&!on;
        g.globalAlpha=dimE?.07:on?1:rel?.6:.2;g.strokeStyle=rel?acc:mute;g.lineWidth=(on?2.2:1.2)/Math.min(1,view.k+.3)*Math.min(2.5,.8+x.w*.25);g.setLineDash(rel?[]:[4,3]);
        g.beginPath();g.moveTo(a.p.x,a.p.y);g.lineTo(b.p.x,b.p.y);g.stroke();
        if(rel&&!dimE){ // arrowheads for direction
          const dx=b.p.x-a.p.x,dy=b.p.y-a.p.y,d=Math.hypot(dx,dy)||1,ux=dx/d,uy=dy/d;
          [...x.labels.values()].some(v=>v.dir===1)&&arrow(g,b.p.x-ux*(b.r+2),b.p.y-uy*(b.r+2),ux,uy,fs*.8,acc);
          [...x.labels.values()].some(v=>v.dir===-1)&&arrow(g,a.p.x+ux*(a.r+2),a.p.y+uy*(a.r+2),-ux,-uy,fs*.8,acc)}
        if(rel&&!dimE)lines.push(x)});
      g.setLineDash([]);g.globalAlpha=1;
      // nodes
      N.forEach((n,i)=>{const dim=(sel>=0&&!nb.has(i))||(qs&&!qs.has(i));g.globalAlpha=dim?.15:1;
        g.beginPath();if(n.e.t==='location'||n.e.t==='item'){g.rect(n.p.x-n.r*.85,n.p.y-n.r*.85,n.r*1.7,n.r*1.7)}else g.arc(n.p.x,n.p.y,n.r,0,6.283);
        g.fillStyle=tcol(n.e.t);g.fill();if(i===sel||n===hover){g.lineWidth=2.5/view.k;g.strokeStyle=ink;g.stroke()}
        if(n.p.fixed){g.fillStyle=ink;g.beginPath();g.arc(n.p.x,n.p.y,2/Math.min(1,view.k+.4),0,6.283);g.fill()}});
      g.globalAlpha=1;
      // node names, then relationship labels on top so they stay readable
      N.forEach((n,i)=>{const dim=(sel>=0&&!nb.has(i))||(qs&&!qs.has(i));if(dim&&n!==hover)return;
        label(n.e.n,n.p.x,n.p.y+n.r+fs*.9,ink,fs,true)});
      lines.forEach(x=>{const a=N[x.a],b=N[x.b];const txt=[...x.labels.entries()].map(([k,v])=>(v.dir===1?'':'← ')+k+(v.dir===1?' →':'')).join(' · ');
        label(txt,(a.p.x+b.p.x)/2,(a.p.y+b.p.y)/2,acc,fs,true)});
      raf=requestAnimationFrame(draw)};
    function arrow(g,x,y,ux,uy,s,c){g.fillStyle=c;g.beginPath();g.moveTo(x,y);g.lineTo(x-ux*s*1.3-uy*s*.55,y-uy*s*1.3+ux*s*.55);g.lineTo(x-ux*s*1.3+uy*s*.55,y-uy*s*1.3-ux*s*.55);g.closePath();g.fill()}

    /* --- interaction --- */
    const toW=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left-view.x)/view.k,(e.clientY-r.top-view.y)/view.k]};
    const pick=e=>{const[x,y]=toW(e);let b=null,bd=1e9;N.forEach(n=>{const d=Math.hypot(n.p.x-x,n.p.y-y);if(d<n.r+5&&d<bd){bd=d;b=n}});return b};
    cv.onmousedown=e=>{moved=false;const n=pick(e);if(n)drag=n;else pan={x:e.clientX-view.x,y:e.clientY-view.y}};
    cv.onmousemove=e=>{
      if(drag){const[x,y]=toW(e);if(Math.hypot(x-drag.p.x,y-drag.p.y)>1)moved=true;if(moved){drag.p.x=x;drag.p.y=y;drag.p.fixed=true;alpha=Math.max(alpha,.04)}}
      else if(pan){view.x=e.clientX-pan.x;view.y=e.clientY-pan.y;moved=true}
      else{hover=pick(e);cv.style.cursor=hover?'pointer':'grab';if(hover){tip.textContent=`${hover.e.n} · ${hover.e.t} · ${act.get(hover.e.id)||0} statements`;tip.style.display='block';tip.style.left=e.clientX+12+'px';tip.style.top=e.clientY+14+'px'}else tip.style.display='none'}};
    cv.onmouseup=()=>{drag=null;pan=null};cv.onmouseleave=()=>{drag=null;pan=null;hover=null;tip.style.display='none'};
    cv.ondblclick=e=>{const n=pick(e);if(n){delete n.p.fixed;alpha=Math.max(alpha,.2)}};
    cv.onclick=e=>{if(moved)return;const n=pick(e);if(n)select(n.e.id);else{st.sel=null;detail()}};
    cv.onwheel=e=>{e.preventDefault();const r=cv.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top,k=Math.min(5,Math.max(.15,view.k*(e.deltaY<0?1.12:.89)));view.x=mx-(mx-view.x)*k/view.k;view.y=my-(my-view.y)*k/view.k;view.k=k};
    GS={has:id=>ix.has(id)};
    draw();
  }

  /* ================= entities ================= */
  function vEntities(el){
    el.innerHTML=`<div class="bar">${typeBar()}<label>Sort <select id="es"><option value="act">most active</option><option value="first" ${st.eSort==='first'?'selected':''}>first seen</option><option value="name" ${st.eSort==='name'?'selected':''}>name</option></select></label></div><div id="el"></div>`;
    wireTypes(el,render);$('#es').onchange=e=>{st.eSort=e.target.value;render()};
    let L=DATA.entities.filter(e=>st.types.has(e.t)&&entQ(e)&&(inR(e.s)||act.has(e.id)));
    L.sort(st.eSort==='first'?(a,b)=>a.s-b.s:st.eSort==='name'?(a,b)=>a.n.localeCompare(b.n):(a,b)=>(act.get(b.id)||0)-(act.get(a.id)||0));
    const shown=L.slice(0,500);
    $('#el').innerHTML=shown.map(e=>{const first=(BYENT.get(e.id)||[]).find(s=>s.k==='c'&&!s.sd&&s.a===e.id);return `<div class="row ${st.sel?.id===e.id?'sel':''}" data-ent="${esc(e.id)}"><div class="meta"><i class="dot" data-color="t-${e.t}"></i> ${e.t} · introduced in S${e.s} · ${act.get(e.id)||0} statements in range</div><b>${hl(e.n)}</b>${e.a.length?` <span class="muted">aka ${hl(e.a.join(', '))}</span>`:''}${first?`<div class="muted body-small">${esc(first.x.slice(0,170))}${first.x.length>170?'…':''}</div>`:''}</div>`}).join('')+(L.length>500?`<div class="pad muted">Showing the first 500 of ${L.length} — refine with search or type filters.</div>`:'')||'<div class="pad hint">No entities match.</div>';
  }

  /* ================= events table ================= */
  function vEvents(el){
    const types=[...new Set(ST.filter(s=>s.k==='e').map(s=>s.et))].sort();
    el.innerHTML=`<div class="bar"><label>Type <select id="et"><option value="">all</option>${types.map(t=>`<option ${st.evType===t?'selected':''} value="${esc(t)}">${esc(t.replace(/_/g,' '))}</option>`).join('')}</select></label><span class="muted" id="ecount"></span></div><div id="eb"></div>`;
    $('#et').onchange=e=>{st.evType=e.target.value;render()};
    const L=ST.filter(s=>s.k==='e'&&inR(s.s)&&(!st.evType||s.et===st.evType)&&qm(s.x,s.et,...s.pt.map(p=>nm(p[0]))));
    $('#ecount').textContent=L.length+' events';
    $('#eb').innerHTML=L.slice(0,600).map(s=>`<div class="row ${st.sel?.id===s.i?'sel':''}" data-st="${esc(s.i)}"><div class="meta">S${s.s} · <b>${esc(s.et.replace(/_/g,' '))}</b> · <span class="sup-${s.su}">${s.su}</span></div>${hl(s.x)}<div>${s.pt.map(([i,r])=>chip(i,`<span class="muted">${esc(r)}</span>`)).join('')}</div></div>`).join('')+(L.length>600?`<div class="pad muted">Showing 600 of ${L.length}.</div>`:'');
  }

  function openMap(id, keepPlace = false) {
    if (!maps.has(id)) return;
    stopPlay();
    st.tab = 'maps';
    st.map = id;
    st.mapPin = null;
    st.mapFocus = keepPlace ? st.sel?.id : null;
    st.sel = null;
    shell();
    render();
    const marker = $('#stage .atlas-pin[data-highlight]');
    (marker || $('#atlas-map'))?.focus({preventScroll: true});
    marker?.scrollIntoView({block: 'nearest', inline: 'nearest'});
  }

  function vMaps(el) {
    const map = maps.get(st.map);
    if (!map) return;
    const children = [...maps.values()].filter(entry => entry.parent === map.id);
    const links = [...new Set([map.parent, ...(map.related || []), ...children.map(child => child.id)])]
      .map(id => maps.get(id)).filter(Boolean);
    const numbered = (pin, i, marker) => `<button type="button" class="${marker ? 'atlas-pin' : 'btn'}"
        data-map-pin="${i}"${st.mapFocus && pin.entity === st.mapFocus ? ' data-highlight' : ''} aria-label="${esc(pin.title)}">${marker ? i + 1 : `${i + 1}. ${esc(pin.title)}`}</button>`;
    el.innerHTML = `<div class="atlas pad">
      <div class="atlas-toolbar">
        <label for="atlas-map">Map</label>
        <select id="atlas-map">${[...maps.values()].map(item =>
          `<option value="${esc(item.id)}"${item === map ? ' selected' : ''}>${esc(item.title)}</option>`).join('')}</select>
        <div class="atlas-zoom">
          <button class="btn" data-map-zoom="out" aria-label="Zoom out" type="button">−</button>
          <button class="btn" data-map-zoom="reset" type="button">Fit</button>
          <button class="btn" data-map-zoom="in" aria-label="Zoom in" type="button">+</button>
        </div>
      </div>
      <h2>${esc(map.title)}</h2>
      ${map.note ? `<p class="muted">${esc(map.note)}</p>` : ''}
      <div class="atlas-viewport" tabindex="0" role="region" aria-label="${esc(map.title)} interactive map">
        <div class="atlas-sheet">
          <img src="/api/campaign/maps/${encodeURIComponent(map.id)}.jpg" draggable="false" alt="${esc(map.title)}, drawn by the DM">
          ${map.pins.map((pin, i) => numbered(pin, i, true)).join('')}
        </div>
      </div>
      ${map.pins.length ? `<div class="atlas-legend" aria-label="Marked places">${map.pins.map((pin, i) => numbered(pin, i, false)).join('')}</div>` : ''}
      ${links.length ? `<div class="atlas-legend" aria-label="Related maps">${links.map(entry =>
        `<button type="button" class="btn" data-open-map="${esc(entry.id)}">${esc(entry.title)}</button>`).join('')}</div>` : ''}
      ${ENT.has(map.entity) ? `<button class="btn" type="button" data-map-location>Location dossier</button>` : ''}
    </div>`;
    el.querySelector('#atlas-map').onchange = event => openMap(event.target.value);
    el.querySelectorAll('[data-open-map]').forEach(button => {
      button.onclick = () => openMap(button.dataset.openMap);
    });
    const location = el.querySelector('[data-map-location]');
    if (location) location.onclick = () => select(map.entity);
    const viewport = el.querySelector('.atlas-viewport');
    const sheet = el.querySelector('.atlas-sheet');
    const image = sheet.querySelector('img');
    const rotation = [-90, 90, 180].includes(map.rotation) ? map.rotation : 0;
    if (rotation) sheet.dataset.rotation = rotation;
    if (Math.abs(rotation) === 90) {
      const fitRotatedImage = () => {
        if (!image.naturalWidth) return;
        sheet.style.aspectRatio = `${image.naturalHeight} / ${image.naturalWidth}`;
        sheet.style.setProperty('--atlas-image-ratio', image.naturalWidth / image.naturalHeight);
      };
      image.addEventListener('load', fitRotatedImage, {once: true});
      fitRotatedImage();
    }
    for (const marker of sheet.querySelectorAll('[data-map-pin]')) {
      const {x, y} = map.pins[Number(marker.dataset.mapPin)];
      const coordinates = {0: [x, y], '-90': [y, 1 - x], 90: [1 - y, x], 180: [1 - x, 1 - y]};
      const [left, top] = coordinates[rotation];
      marker.style.left = `${left * 100}%`;
      marker.style.top = `${top * 100}%`;
    }
    el.querySelectorAll('[data-map-pin]').forEach(button => {
      button.onclick = () => {
        const pin = map.pins[Number(button.dataset.mapPin)];
        if (pin.map && maps.has(pin.map)) openMap(pin.map);
        else if (ENT.has(pin.entity)) select(pin.entity);
        else {
          st.sel = null;
          st.mapPin = pin;
          detail();
        }
      };
    });

    let scale = 1;
    const zoomIn = el.querySelector('[data-map-zoom="in"]');
    const zoomOut = el.querySelector('[data-map-zoom="out"]');
    const fit = el.querySelector('[data-map-zoom="reset"]');
    const zoom = (value, x, y) => {
      const next = Math.max(1, Math.min(4, value));
      const ratio = next / scale;
      sheet.style.width = `${next * 100}%`;
      viewport.scrollLeft = (viewport.scrollLeft + x) * ratio - x;
      viewport.scrollTop = (viewport.scrollTop + y) * ratio - y;
      scale = next;
      zoomOut.disabled = fit.disabled = scale === 1;
      zoomIn.disabled = scale === 4;
    };
    const centeredZoom = value => zoom(value, viewport.clientWidth / 2, viewport.clientHeight / 2);
    zoomIn.onclick = () => centeredZoom(scale * 1.4);
    zoomOut.onclick = () => centeredZoom(scale / 1.4);
    fit.onclick = () => centeredZoom(1);
    centeredZoom(1);
    const distance = ([a, b]) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    let previousDistance = null;
    viewport.addEventListener('touchstart', event => {
      if (event.touches.length === 2) previousDistance = distance(event.touches);
    }, {passive: true});
    viewport.addEventListener('touchmove', event => {
      if (!previousDistance || event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const bounds = viewport.getBoundingClientRect();
      const [a, b] = event.touches;
      const current = distance(event.touches);
      zoom(scale * current / previousDistance,
        (a.clientX + b.clientX) / 2 - bounds.left, (a.clientY + b.clientY) / 2 - bounds.top);
      previousDistance = current;
    }, {passive: false});
    for (const name of ['touchend', 'touchcancel']) {
      viewport.addEventListener(name, () => { previousDistance = null; }, {passive: true});
    }
  }

  /* ================= places tree ================= */
  function vPlaces(el){
    const kids=new Map(),par=new Map();
    ST.forEach(s=>{if(s.p==='located_in'&&inR(s.s)&&s.a!==s.b){(kids.get(s.b)||kids.set(s.b,new Set()).get(s.b)).add(s.a);(par.get(s.a)||par.set(s.a,new Set()).get(s.a)).add(s.b)}});
    const memo=new Map();
    const roots=[...kids.keys()].filter(i=>!par.has(i)).sort((a,b)=>desc(b)-desc(a));
    function desc(i,seen=new Set()){if(memo.has(i))return memo.get(i);if(seen.has(i))return 0;seen.add(i);let n=0;(kids.get(i)||[]).forEach(c=>n+=1+desc(c,seen));memo.set(i,n);return n}
    const sub=(i,path)=>{if(path.has(i))return'';const k=[...(kids.get(i)||[])].sort((a,b)=>desc(b)-desc(a));const e=ENT.get(i);
      const label=`<span class="chip" data-ent="${esc(i)}"><i class="dot" data-color="t-${e?.t || "other"}"></i>${hl(nm(i))}</span>${k.length?`<span class="muted"> ${desc(i)} inside</span>`:''}`;
      if(!k.length)return `<div class="leaf">${label}</div>`;
      const np=new Set(path).add(i);return `<details ${path.size<1?'open':''}><summary>${label}</summary>${k.map(c=>sub(c,np)).join('')}</details>`};
    const R=roots.filter(i=>!st.q||[i,...deepKids(i)].some(x=>qm(nm(x))));
    function deepKids(i,seen=new Set()){if(seen.has(i))return[];seen.add(i);return[...(kids.get(i)||[])].flatMap(c=>[c,...deepKids(c,seen)])}
    el.innerHTML=`<div class="pad"><div class="muted space-below">Built from “located in” relationships: how places, items and creatures nest inside one another. ${R.length} top-level locations in this session range.</div>${R.map(i=>sub(i,new Set())).join('')||'<span class="hint">No location data in range.</span>'}</div>`;
  }

  /* ================= item tracker ================= */
  function vItems(el){
    const by=new Map();
    ST.forEach(s=>{if(s.et==='item_transfer'&&inR(s.s))s.pt.filter(p=>p[1]==='item').forEach(([i])=>{(by.get(i)||by.set(i,[]).get(i)).push(s)})});
    const L=[...by.entries()].filter(([i])=>qm(nm(i))||by.get(i).some(s=>qm(...s.pt.map(p=>nm(p[0]))))).sort((a,b)=>b[1].length-a[1].length);
    el.innerHTML=`<div class="pad"><div class="muted space-below">Who held what, and when. Built from item-transfer events (${L.length} items with a recorded hand-off in this range).</div>${L.map(([i,ss])=>{ss.sort((a,b)=>a.s-b.s);
      const chain=ss.map(s=>({s:s.s,g:s.pt.find(p=>p[1]==='giver')?.[0],r:s.pt.find(p=>p[1]==='recipient')?.[0],id:s.i}));
      let h=`<div class="card space-below"><div class="gap-below">${chip(i)} <span class="muted">${ss.length} transfer${ss.length>1?'s':''}</span></div><div class="chain">`;
      chain.forEach((c,k)=>{if(k===0&&c.g)h+=chip(c.g)+`<span class="arrow">→</span>`;else if(k>0&&c.g&&c.g!==chain[k-1].r)h+=`<span class="arrow">(…)</span>${chip(c.g)}<span class="arrow">→</span>`;
        h+=(c.r?chip(c.r):'<span class="muted">?</span>')+`<span class="muted small" data-st="${esc(c.id)}"> S${c.s}</span>`+(k<chain.length-1?'<span class="arrow">→</span>':'')});
      return h+'</div></div>'}).join('')||'<span class="hint">No item transfers in range.</span>'}</div>`;
  }

  /* ================= claims ================= */
  function vClaims(el){
    el.innerHTML=`<div class="bar"><span class="legend">${SUPPORT.map(k=>`<label data-k="${k}" class="${st.support.has(k)?'':'off'}"><i class="dot" data-color="s-${k}"></i>${k}</label>`).join('')}</span><label><input type="checkbox" id="cc" ${st.corr?'checked':''}> only corrections</label><span class="muted" id="cn"></span></div><div id="cb"></div>`;
    el.querySelectorAll('.legend label[data-k]').forEach(l=>l.onclick=()=>{const k=l.dataset.k;st.support.has(k)?st.support.delete(k):st.support.add(k);render()});
    $('#cc').onchange=e=>{st.corr=e.target.checked;render()};
    const L=HISTORY.filter(s=>s.k==='c'&&inR(s.s)&&st.support.has(s.su)&&(!st.corr||s.sp)&&qm(s.x,nm(s.a)));
    $('#cn').textContent=`${L.length} claims`;
    $('#cb').innerHTML=L.slice(0,500).map(s=>`<div class="row ${st.sel?.id===s.i?'sel':''}" data-st="${esc(s.i)}"><div class="meta">S${s.s} · <span class="sup-${s.su}">${s.su}</span>${s.sp?' · correction':''}${s.sd?' · superseded':''} · ${chip(s.a)}</div>${hl(s.x)}</div>`).join('')+(L.length>500?`<div class="pad muted">Showing 500 of ${L.length}.</div>`:'')||'<div class="pad hint">No claims match.</div>';
  }

  shell();
  recompute();
  render();

  const resize = new ResizeObserver(() => {
    if (!root.hidden && st.tab === 'graph') render(true);
  });
  resize.observe($('#stage'));
  signal.addEventListener('abort', () => {
    resize.disconnect();
    clearTimeout(rt);
    stopPlay();
    stopGraph();
    tip.style.display = 'none';
  }, {once: true});
}
