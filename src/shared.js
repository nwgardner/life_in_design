/* Life in Design · shared engine (runs in Apps Script and in the browser) */
var LID = (function () {
  var FW = /*@@FRAMEWORK@@*/null;
  var RELEASES = /*@@RELEASES@@*/[];
  var ELEMENTS = FW.elements;
  var STEPS = [{ key: 'exploration', name: 'Core Beliefs Exploration', layer: 'Why', order: 0 }]
    .concat(ELEMENTS.map(function (e) { return { key: e.element, name: e.element, layer: e.layer, order: e.order, el: e }; }));

  function uid() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }
  function now() { return new Date().toISOString(); }
  function truthy(v) { return v === true || v === 'true' || v === 'TRUE'; }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
  function elementDef(name) { return ELEMENTS.filter(function (e) { return e.element === name; })[0]; }
  function areaDef(name) { return FW.areas.filter(function (a) { return a.area === name; })[0]; }
  /* An area renamed in the framework keeps its old rows: they are read under the new name. */
  function normArea(name) { var a = FW.areas.filter(function (x) { return x.was && x.was === name; })[0]; return a ? a.area : name; }
  function time(iso) { var t = new Date(iso).getTime(); return isNaN(t) ? 0 : t; }
  function mine(d, table, userId) { return d.rows(table).filter(function (r) { return r.UserID === userId; }); }
  function need(v, what) { if (v === undefined || v === null || String(v).trim() === '') throw new Error(what + ' is required.'); return v; }

  /* ---------- reads ---------- */
  function getState(d, a) {
    var userId = need(a.userId, 'userId');
    var user = mine(d, 'Users', userId)[0];
    if (!user) throw new Error('No design found for that key.');
    var commitments = mine(d, 'Commitments', userId);
    mine(d, 'BeliefExploration', userId).concat(mine(d, 'ChosenBeliefs', userId)).forEach(function (r) { r.Area = normArea(r.Area); });
    return {
      user: user,
      design: mine(d, 'DesignRecord', userId),
      history: mine(d, 'ElementHistory', userId),
      exploration: mine(d, 'BeliefExploration', userId),
      chosen: mine(d, 'ChosenBeliefs', userId),
      parked: mine(d, 'ParkedProblems', userId),
      commitments: commitments.slice(-30),
      assessments: mine(d, 'Assessments', userId),
      journal: mine(d, 'Journal', userId).filter(function (j) { return j.Entry; }).slice(-60),
      growth: mine(d, 'Growth', userId).filter(function (g) { return g.Title; }),
      recs: mine(d, 'Recommendations', userId).slice(-80),
      reviews: mine(d, 'Reviews', userId),
      goals: mine(d, 'Goals', userId).filter(function (g) { return g.Status !== 'Removed'; }),
      experiences: mine(d, 'LifeExperiences', userId).filter(function (x) { return x.Status !== 'Removed'; }),
      visits: mine(d, 'Sessions', userId).map(function (s) { return s.StartedAt; }).slice(-400),
      decisions: mine(d, 'Decisions', userId).filter(function (x) { return x.Status !== 'Removed'; }),
      insights: mine(d, 'Insights', userId).filter(function (x) { return x.Status !== 'Removed' && x.Text; })
    };
  }

  function getMessages(d, a) {
    var rows = mine(d, 'Messages', a.userId).filter(function (m) { return m.Context === a.context; });
    return a.limit ? rows.slice(-a.limit) : rows;
  }

  /* ---------- progress & exploration state (pure) ---------- */
  function latestChosen(state, area) {
    var rows = state.chosen.filter(function (c) { return c.Area === area; });
    return rows[rows.length - 1] || null;
  }
  function chosenByArea(state) {
    var out = {}; state.chosen.forEach(function (c) { out[c.Area] = c; }); return out;
  }
  function designMap(state) {
    var m = {}; state.design.forEach(function (r) { m[r.Element] = r; }); return m;
  }
  function progress(state) {
    var dm = designMap(state);
    var hasChosen = state.chosen.length > 0;
    var steps = STEPS.map(function (s) {
      var row = dm[s.key];
      return {
        key: s.key, name: s.name, layer: s.layer, order: s.order, el: s.el,
        done: s.key === 'exploration' ? hasChosen : !!(row && String(row.Statement).trim()),
        status: row ? row.Status : '', version: row ? Number(row.Version) || 0 : 0, statement: row ? row.Statement : ''
      };
    });
    // Any element can be designed at any time; the hierarchy shows in the order and in the coach's guidance.
    steps.forEach(function (s) { s.unlocked = true; });
    var entry = entryOf(state);
    var byKey = {}; steps.forEach(function (s) { byKey[s.key] = s; });
    var next = null;
    PATHS[entry || 'why'].some(function (k) { if (!byKey[k].done) { next = byKey[k]; return true; } return false; });
    var allDrafted = steps.slice(1).every(function (s) { return s.done; });
    var whatOpen = entry === 'what' || steps.some(function (s) { return s.layer === 'What' && s.done; });
    return { steps: steps, next: next, allDrafted: allDrafted, whatOpen: whatOpen, entry: entry };
  }
  /* The default path through the framework from each way in. The coach adapts it to the person. */
  var WHY_PATH = ['exploration', 'Core Beliefs', 'Vision', 'Purpose'];
  var HOW_PATH = ['Governing Principles', 'Strategy', 'Relationships'];
  var WHAT_PATH = ['Resources', 'Key Activities', 'Methods'];
  var PATHS = {
    why: WHY_PATH.concat(HOW_PATH, ['Key Activities', 'Resources', 'Methods']),
    how: HOW_PATH.concat(WHY_PATH, ['Key Activities', 'Resources', 'Methods']),
    what: WHAT_PATH.concat(HOW_PATH, WHY_PATH),
    // A decision with a clock on it: the elements that sharpen a choice most come first.
    decide: ['Core Beliefs', 'Purpose', 'Governing Principles', 'Strategy', 'exploration', 'Vision', 'Relationships', 'Key Activities', 'Resources', 'Methods']
  };
  var ENTRIES = { why: 'the foundation (the Core Beliefs Exploration)', how: 'the How', what: 'the What and their Inputs', decide: 'a decision in front of them (the shorter route: the elements that most sharpen the choice first)' };
  /* Where the person chose to begin. Older designs that began with the Exploration count as the foundation. */
  function entryOf(state) {
    var e = getPrefs(state.user).entry;
    if (ENTRIES[e]) return e;
    if (state.exploration.length || state.chosen.length) return 'why';
    var first = state.design[0];
    if (first) { var el = elementDef(first.Element); if (el) return el.layer.toLowerCase(); }
    return '';
  }
  function partOfDay(d) { var h = (d || new Date()).getHours(); return h < 5 ? 'evening' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; }
  /* What's new for this person: releases since they joined that they haven't been shown,
     and the new things they haven't clicked into yet. People who joined after a release meet it as part of the app. */
  function whatsNew(state, releases) {
    var list = releases || RELEASES, u = state.user || {}, prefs = getPrefs(u);
    var joined = Date.parse(u.CreatedAt);
    var theirs = list.filter(function (r) { return isNaN(joined) || joined < Date.parse(r.since); });
    var unseen = theirs.filter(function (r) { return !prefs.seenRelease || r.id > prefs.seenRelease; });
    var items = [];
    theirs.forEach(function (r) { r.items.forEach(function (it) { if (prefs.explored.indexOf(it.key) < 0) items.push(Object.assign({ release: r.id }, it)); }); });
    return { latest: list.length ? list[list.length - 1].id : '', unseen: unseen, items: items };
  }
  /* Which conversation the Design page holds right now. */
  function homeContext(state) {
    var p = progress(state);
    var prefs = getPrefs(state.user);
    var cb = chosenByArea(state);
    var focus = String((state.user && state.user.CurrentFocus) || '').match(/^Exploration · (.+)$/);
    if (focus && !cb[focus[1]]) return 'explore:' + focus[1];
    // A step the person chose on the Design page.
    if (/^element:/.test(prefs.focus) && elementDef(prefs.focus.slice(8))) return prefs.focus;
    if (prefs.focus === 'exploration') return 'begin';
    if (p.allDrafted) return 'checkin';
    if (!p.entry) return 'start';
    if (p.entry === 'decide') {
      var dec = openDecisions(state)[0];
      if (dec && !dec.CardAt && !p.steps.some(function (s) { return s.key !== 'exploration' && s.done; })) return 'decide:' + dec.DecisionID;
    }
    for (var i = state.exploration.length - 1; i >= 0; i--) {
      var area = state.exploration[i].Area;
      if (!cb[area]) return 'explore:' + area;
    }
    if (!p.next || p.next.key === 'exploration') return 'begin';
    if (p.next.key === 'Core Beliefs' && Object.keys(cb).length < 3) return 'begin';
    return 'element:' + p.next.key;
  }
  function areaState(state, area) {
    area = normArea(area);
    var rows = state.exploration.filter(function (r) { return r.Area === area; });
    var lenses = FW.lenses.map(function (l) {
      var r = rows.filter(function (x) { return Number(x.LensOrder) === l.order; })[0];
      var response = r ? String(r.Response || '') : '';
      var skipped = r ? (truthy(r.Skipped) || r.LensStatus === 'Skipped') : false;
      var explored = r ? r.LensStatus === 'Explored' : false;
      return { order: l.order, lens: l.lens, kind: l.kind, questions: l.questions, alt: l.alt, response: response, skipped: skipped, explored: explored, covered: explored || skipped };
    });
    var current = lenses.filter(function (l) { return !l.covered; })[0] || null;
    var started = rows.length > 0;
    return {
      area: area, lenses: lenses, current: current, started: started, last: lenses.filter(function (l) { return !l.covered; }).length === 1,
      complete: !current, coveredCount: lenses.filter(function (l) { return l.covered; }).length,
      chosen: latestChosen(state, area), isCustom: rows.some(function (r) { return truthy(r.IsCustomArea); }) || !areaDef(area)
    };
  }
  function allAreas(state) {
    var names = FW.areas.map(function (a) { return a.area; });
    state.exploration.concat(state.chosen).forEach(function (r) { if (names.indexOf(r.Area) < 0) names.push(r.Area); });
    return names;
  }

  /* ---------- writes ---------- */
  function createUser(d, a) {
    if (!truthy(a.is18)) throw new Error('This coach is designed for adults aged 18 and over.');
    var u = {
      UserID: a.newUserId || uid(), Name: need(a.name, 'Name').trim(), Email: (a.email || '').trim(), CreatedAt: now(), LastActiveAt: now(),
      Stage: 'design', CurrentFocus: 'Core Beliefs Exploration', WhatBroughtYou: a.whatBrought || '', HopedChange: a.hopedChange || '',
      Is18OrOlder: 'TRUE', PlainStyle: truthy(a.plain) ? 'TRUE' : 'FALSE'
    };
    d.insert('Users', u);
    if (a.pressing && String(a.pressing).trim()) parkProblem(d, { userId: u.UserID, description: a.pressing, deadline: a.deadline });
    return u;
  }
  function updateUser(d, a) {
    var allowed = ['Name', 'Email', 'Stage', 'CurrentFocus', 'PlainStyle', 'WhatBroughtYou', 'HopedChange'];
    var patch = { LastActiveAt: now() };
    Object.keys(a.patch || {}).forEach(function (k) { if (allowed.indexOf(k) >= 0) patch[k] = a.patch[k]; });
    d.update('Users', function (r) { return r.UserID === a.userId; }, patch);
    return mine(d, 'Users', a.userId)[0];
  }
  function addMessage(d, userId, sessionId, context, role, content) {
    var m = { MessageID: uid(), UserID: userId, SessionID: sessionId || '', Timestamp: now(), Context: context, Role: role, Content: content };
    d.insert('Messages', m); return m;
  }
  function note(d, a, text) { return addMessage(d, a.userId, a.sessionId, a.context, 'user', '[note] ' + text); }

  function saveElement(d, a) {
    var el = elementDef(need(a.element, 'Element'));
    if (!el) throw new Error('Unknown element: ' + a.element);
    var statement = need(a.statement, 'Statement');
    var status = a.status === 'Approved' ? 'Approved' : 'Draft';
    var state = getState(d, a);
    var cur = designMap(state)[el.element];
    var version = cur ? (Number(cur.Version) || 0) + 1 : 1;
    var ts = now();
    var noteText = a.changeNote || (cur ? '' : 'First draft');
    if (cur) {
      d.update('DesignRecord', function (r) { return r.UserID === a.userId && r.Element === el.element; },
        { Statement: statement, Status: status, Version: String(version), UpdatedAt: ts });
    } else {
      d.insert('DesignRecord', { UserID: a.userId, Layer: el.layer, Element: el.element, ElementOrder: String(el.order), Statement: statement, Status: status, Version: String(version), UpdatedAt: ts });
    }
    d.insert('ElementHistory', { HistoryID: uid(), UserID: a.userId, Element: el.element, Version: String(version), Statement: statement, Status: status, ChangedAt: ts, ChangeNote: noteText });
    note(d, { userId: a.userId, sessionId: a.sessionId, context: 'element:' + el.element },
      'The person saved ' + el.element + ' v' + version + ' as ' + status + (noteText ? ' (' + noteText + ')' : '') + ': "' + statement + '"');
    updateUser(d, { userId: a.userId, patch: { CurrentFocus: el.element } });
    // A step chosen on the Design page is finished once saved; the Design page then suggests where to go next.
    if (getPrefs(mine(d, 'Users', a.userId)[0]).focus === 'element:' + el.element) savePrefs(d, { userId: a.userId, prefs: { focus: '' }, silent: true });
    return getState(d, a);
  }

  function lensRow(d, userId, area, order) {
    return d.rows('BeliefExploration').filter(function (r) { return r.UserID === userId && r.Area === area && Number(r.LensOrder) === order; })[0];
  }
  function writeLens(d, a) {
    var lens = FW.lenses.filter(function (l) { return l.order === a.lensOrder; })[0];
    var row = lensRow(d, a.userId, a.area, a.lensOrder);
    var isCustom = areaDef(a.area) ? 'FALSE' : 'TRUE';
    if (row) {
      var patch = { UpdatedAt: now() };
      if (a.append) patch.Response = (row.Response ? row.Response + '\n\n' : '') + a.append;
      if (a.response !== undefined) patch.Response = a.response;
      if (a.skipped !== undefined) patch.Skipped = a.skipped ? 'TRUE' : 'FALSE';
      if (a.status) patch.LensStatus = a.status;
      d.update('BeliefExploration', function (r) { return r.EntryID === row.EntryID; }, patch);
    } else {
      d.insert('BeliefExploration', {
        EntryID: uid(), UserID: a.userId, Area: a.area, IsCustomArea: isCustom, LensOrder: String(lens.order), Lens: lens.lens,
        Response: a.append || a.response || '', Skipped: a.skipped ? 'TRUE' : 'FALSE', UpdatedAt: now(), LensStatus: a.status || 'Open'
      });
    }
  }
  function startArea(d, a) {
    var area = normArea(need(a.area, 'Area').trim());
    var st = areaState(getState(d, a), area);
    var ctx = 'explore:' + area;
    if (!getMessages(d, { userId: a.userId, context: ctx }).length) {
      var first = st.current || st.lenses[0];
      note(d, { userId: a.userId, sessionId: a.sessionId, context: ctx },
        'Area: ' + area + '. Lens ' + first.order + ' of 7 · ' + first.lens + '.');
    }
    updateUser(d, { userId: a.userId, patch: { CurrentFocus: 'Exploration · ' + area } });
    return { context: ctx };
  }
  function advanceLens(d, a) {
    var state = getState(d, a);
    var st = areaState(state, a.area);
    if (!st.current) throw new Error('Every lens in this area is already explored.');
    if (a.skip) writeLens(d, { userId: a.userId, area: a.area, lensOrder: st.current.order, skipped: true, status: 'Skipped' });
    else if (!st.current.response.trim()) throw new Error('Share something on this lens first, or skip it.');
    else writeLens(d, { userId: a.userId, area: a.area, lensOrder: st.current.order, skipped: false, status: 'Explored' });
    var after = areaState(getState(d, a), a.area);
    var ctx = 'explore:' + a.area;
    var text = (a.skip ? 'The person chose to skip the ' + st.current.lens + ' lens. ' : 'The person is ready to move on from the ' + st.current.lens + ' lens. ') +
      (after.current ? 'Now: lens ' + after.current.order + ' of 7 · ' + after.current.lens + '.' : 'All seven lenses are explored. Time to close the area with a choice.');
    note(d, { userId: a.userId, sessionId: a.sessionId, context: ctx }, text);
    return getState(d, a);
  }
  /* A skipped lens is never closed for good: the person can return to it whenever they're ready. */
  function reopenLens(d, a) {
    var area = need(a.area, 'Area');
    var st = areaState(getState(d, a), area);
    var lens = st.lenses.filter(function (l) { return l.order === Number(a.lensOrder); })[0];
    if (!lens) throw new Error('Unknown lens.');
    if (!lens.skipped) throw new Error('That lens is already open to you.');
    writeLens(d, { userId: a.userId, area: area, lensOrder: lens.order, skipped: false, status: 'Open' });
    note(d, { userId: a.userId, sessionId: a.sessionId, context: 'explore:' + area },
      'The person returned to the ' + lens.lens + ' lens, which was skipped earlier. Now: lens ' + lens.order + ' of 7 · ' + lens.lens + '.');
    updateUser(d, { userId: a.userId, patch: { CurrentFocus: 'Exploration · ' + area } });
    return getState(d, a);
  }
  /* Later areas can be lighter: the person picks the lenses that matter here and lets the rest go. */
  function chooseLenses(d, a) {
    var area = normArea(need(a.area, 'Area'));
    var keep = [].concat(a.keep || []).map(Number);
    if (!keep.length) throw new Error('Choose at least one lens.');
    var st = areaState(getState(d, a), area);
    var dropped = st.lenses.filter(function (l) { return !l.covered && keep.indexOf(l.order) < 0; });
    dropped.forEach(function (l) { writeLens(d, { userId: a.userId, area: area, lensOrder: l.order, skipped: true, status: 'Skipped' }); });
    var after = areaState(getState(d, a), area);
    note(d, { userId: a.userId, sessionId: a.sessionId, context: 'explore:' + area },
      'The person chose the lenses that matter for this area: ' + st.lenses.filter(function (l) { return keep.indexOf(l.order) >= 0; }).map(function (l) { return l.lens; }).join(', ') + '.' +
      (after.current ? ' Now: lens ' + after.current.order + ' of 7 · ' + after.current.lens + '.' : ''));
    return getState(d, a);
  }
  /* Sentences the person pins while exploring: what they inherited, what they're keeping, what they're setting down. */
  var INSIGHT_KINDS = { inherited: 'Inherited', keeping: 'Keeping', setting: 'Setting down' };
  function pinInsight(d, a) {
    var kind = INSIGHT_KINDS[a.kind] ? a.kind : 'keeping';
    var text = str(need(a.text, 'Text'), 400);
    d.insert('Insights', { InsightID: uid(), UserID: a.userId, Area: normArea(str(a.area, 80)), Kind: kind, Text: text, Source: str(a.source, 80), Status: 'Pinned', CreatedAt: now() });
    return getState(d, a);
  }
  function unpinInsight(d, a) {
    d.update('Insights', function (r) { return r.InsightID === a.insightId && r.UserID === a.userId; }, { Status: 'Removed' });
    return getState(d, a);
  }
  function saveChosenBelief(d, a) {
    var row = { ChoiceID: uid(), UserID: a.userId, Area: normArea(need(a.area, 'Area')), ChosenBelief: need(a.belief, 'Belief'), Why: a.why || '', ApprovedAt: now() };
    d.insert('ChosenBeliefs', row);
    note(d, { userId: a.userId, sessionId: a.sessionId, context: 'explore:' + a.area },
      'The person closed this area and saved their chosen belief: "' + row.ChosenBelief + '"' + (row.Why ? ' Why: "' + row.Why + '"' : ''));
    return getState(d, a);
  }
  function dateOnly(v) { v = String(v || '').trim().slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) ? v : ''; }
  function parkProblem(d, a) {
    d.insert('ParkedProblems', { ProblemID: uid(), UserID: a.userId, Description: need(a.description, 'Description').trim(), ParkedAt: now(), Status: 'Parked', ResolvedAt: '', ResolutionNote: '', Deadline: dateOnly(a.deadline) });
    return a.returnState ? getState(d, a) : true;
  }
  function updateProblem(d, a) {
    var patch = {};
    if (a.status) patch.Status = a.status;
    if (a.deadline !== undefined) patch.Deadline = dateOnly(a.deadline);
    if (a.status === 'Resolved') patch.ResolvedAt = now();
    if (a.note !== undefined) patch.ResolutionNote = a.note;
    if (!Object.keys(patch).length) return getState(d, a);
    d.update('ParkedProblems', function (r) { return r.ProblemID === a.problemId && r.UserID === a.userId; }, patch);
    return getState(d, a);
  }
  /* ---------- decisions: options weighed against the design, never decided for the person ---------- */
  function openDecisions(state) { return (state.decisions || []).filter(function (x) { return x.Status === 'Open'; }); }
  function daysLeft(date, nowMs) { var t = time(date + 'T23:59:59'); return t ? Math.ceil((t - (nowMs || Date.now())) / 86400000) : null; }
  function cleanOptions(list) { return [].concat(list || []).map(function (o) { return str(o, 160); }).filter(Boolean).filter(function (o, i, all) { return all.indexOf(o) === i; }).slice(0, 5); }
  function saveDecision(d, a) {
    var title = str(a.title, 200);
    var problem = a.problemId ? mine(d, 'ParkedProblems', a.userId).filter(function (p) { return p.ProblemID === a.problemId; })[0] : null;
    var existing = a.decisionId ? mine(d, 'Decisions', a.userId).filter(function (x) { return x.DecisionID === a.decisionId; })[0] : null;
    if (a.decisionId && !existing) throw new Error('That decision is no longer here.');
    if (!title && existing) title = existing.Title;
    if (!title && problem) title = str(problem.Description, 200);
    if (!title) throw new Error('Name the decision.');
    var deadline = a.deadline !== undefined ? dateOnly(a.deadline) : existing ? existing.Deadline : problem ? problem.Deadline : '';
    var row = { Title: title, Options: JSON.stringify(cleanOptions(a.options !== undefined ? a.options : existing ? parseJSON(existing.Options, []) : [])), Deadline: deadline, UpdatedAt: now() };
    var id;
    if (existing) { id = existing.DecisionID; d.update('Decisions', function (x) { return x.DecisionID === id; }, row); }
    else {
      id = uid();
      d.insert('Decisions', Object.assign({ DecisionID: id, UserID: a.userId, ProblemID: problem ? problem.ProblemID : '', Card: '', CardAt: '', Status: 'Open', Choice: '', Reflection: '', CreatedAt: now() }, row));
      if (problem && problem.Status === 'Parked') d.update('ParkedProblems', function (p) { return p.ProblemID === problem.ProblemID; }, { Status: 'Revisited' });
      note(d, { userId: a.userId, sessionId: a.sessionId, context: 'decide:' + id }, 'The person opened a decision to weigh against their design: "' + title + '".');
    }
    return { state: getState(d, a), decisionId: id };
  }
  function updateDecision(d, a) {
    var dec = mine(d, 'Decisions', a.userId).filter(function (x) { return x.DecisionID === a.decisionId; })[0];
    if (!dec) throw new Error('That decision is no longer here.');
    var was = dec.Status, chosen = dec.Choice;
    var status = ['Open', 'Decided', 'Let go', 'Removed'].indexOf(a.status) >= 0 ? a.status : dec.Status;
    var patch = { Status: status, UpdatedAt: now() };
    if (a.choice !== undefined) patch.Choice = str(a.choice, 300);
    if (a.reflection !== undefined) patch.Reflection = str(a.reflection, 2000);
    d.update('Decisions', function (x) { return x.DecisionID === dec.DecisionID; }, patch);
    if (status !== was && status !== 'Open') {
      note(d, { userId: a.userId, sessionId: a.sessionId, context: 'decide:' + dec.DecisionID },
        status === 'Decided' ? 'The person decided: "' + (patch.Choice || chosen) + '"' + (patch.Reflection ? ' Why: "' + patch.Reflection + '"' : '') : 'The person let this decision go.');
      if (dec.ProblemID) d.update('ParkedProblems', function (p) { return p.ProblemID === dec.ProblemID && p.UserID === a.userId; }, { Status: 'Resolved', ResolvedAt: now(), ResolutionNote: status === 'Decided' ? 'Decided: ' + (patch.Choice || chosen) : 'Let go' });
    }
    return getState(d, a);
  }
  function addCommitment(d, a) {
    d.insert('Commitments', { CommitmentID: uid(), UserID: a.userId, SessionID: a.sessionId || '', Focus: a.focus || '', Commitment: need(a.text, 'Commitment').trim(), Status: 'Open', CreatedAt: now(), CompletedAt: '', Reflection: '' });
    if (a.context) note(d, a, 'The person ended the session committing to: "' + a.text.trim() + '"');
    if (a.sessionId) d.update('Sessions', function (r) { return r.SessionID === a.sessionId; }, { EndedAt: now(), Focus: a.focus || '', Summary: 'Committed: ' + a.text.trim() });
    return getState(d, a);
  }
  function updateCommitment(d, a) {
    var patch = { Status: a.status };
    if (a.status !== 'Open') patch.CompletedAt = now();
    if (a.reflection !== undefined) patch.Reflection = a.reflection;
    d.update('Commitments', function (r) { return r.CommitmentID === a.commitmentId && r.UserID === a.userId; }, patch);
    return getState(d, a);
  }
  function startSession(d, a) {
    var s = { SessionID: uid(), UserID: need(a.userId, 'userId'), StartedAt: now(), EndedAt: '', Focus: '', Summary: '' };
    d.insert('Sessions', s);
    d.update('Users', function (r) { return r.UserID === a.userId; }, { LastActiveAt: now() });
    return s;
  }

  /* ---------- the coach's context ---------- */
  function lensPrompt(l) { return 'Lens ' + l.order + ' of 7 · ' + l.lens + ' (' + l.kind.toLowerCase() + '). Explore: ' + l.questions + (l.alt ? ' Care note: ' + l.alt : ''); }

  function focusBlock(state, ctx) {
    var p = progress(state);
    var parts = [];
    if (ctx.indexOf('explore:') === 0) {
      var area = ctx.slice(8);
      var st = areaState(state, area);
      var def = areaDef(area);
      var firstEver = state.exploration.filter(function (r) { return r.Area !== area; }).length === 0 && state.chosen.length === 0 && !state.premiseHeard;
      var later = state.chosen.some(function (c) { return c.Area !== area; });
      parts.push('FOCUS: the Core Beliefs Exploration, area "' + area + '"' + (def ? '' : ' (an area the person named themselves)') + '.');
      if (def && def.weight === 'Tender') parts.push('This is a tender area. Slow down, check in, and make skipping easy.');
      if (area === 'God') parts.push('Every answer is welcome here, including none, doubt and searching. Explore origins and coherence; never evaluate the belief itself.');
      if (firstEver) parts.push('This is the person\'s first area. Briefly share the premise of the exploration in your own words before the first lens.');
      st.lenses.forEach(function (l) {
        if (l.skipped) parts.push('- ' + l.lens + ': skipped by choice.');
        else if (l.response) parts.push('- ' + l.lens + ' (their words so far): ' + clip(l.response, 700));
      });
      if (st.current) {
        parts.push('CURRENT ' + lensPrompt(st.current));
        if (st.lenses.some(function (l) { return l.order > st.current.order && l.covered; })) parts.push('They skipped this lens earlier and have chosen to come back to it. Welcome that lightly, without asking why they skipped it, and begin gently. After it, the app returns them to where they were.');
        parts.push('Stay with this lens only, one focused question at a time. The app records the person\'s replies under this lens. ' + (later
          ? 'This is not their first area, so keep it light: after one substantive answer, reflect it back in a sentence and offer a choice: go deeper here, or continue to the next lens.'
          : 'After a substantive answer and at most one follow-up, reflect the lens back in a sentence and offer a choice: go deeper, or continue.') +
          ' When it feels explored, invite them to tap "' + (st.last ? 'Finish this lens' : 'Next lens') + '" (or "Skip this lens" if it is hard). Do not move to the next lens yourself.');
      } else {
        parts.push('All seven lenses are explored. Reflect the patterns you notice (echoes, contrasts, inherited beliefs that shrink them) as observations, then invite the person to close the area: one sentence on what they now choose to believe about ' + area + ' and why. They save it with the "Close this area" button, which saves only what they approve.');
      }
      if (st.chosen) parts.push('They already closed this area once with: "' + st.chosen.ChosenBelief + '". They may be revisiting it.');
      var pins = (state.insights || []).filter(function (x) { return x.Area === area; });
      if (pins.length) parts.push('Sentences they pinned in this area (their own words, sorted by them): ' + pins.map(function (x) { return INSIGHT_KINDS[x.Kind] + ': "' + clip(x.Text, 200) + '"'; }).join('; ') + '. Build on these; they matter to the person.');
      parts.push('The person can pin a sentence of their own as inherited, keeping or setting down; the app shows these beside the conversation. When they say something that sounds like one of those, you may invite them to pin it.');
    } else if (ctx.indexOf('element:') === 0) {
      var name = ctx.slice(8);
      var e = elementDef(name);
      var step = p.steps.filter(function (s) { return s.key === name; })[0];
      parts.push('FOCUS: designing ' + e.layer + ' · ' + e.element + '. In one line: ' + e.oneLine + '.');
      parts.push('Defining question: ' + e.definingQuestion);
      parts.push('A strong draft: ' + e.strongDraft);
      parts.push(step.statement ? 'Their current statement (v' + step.version + ', ' + step.status + '): "' + step.statement + '"' : 'Nothing saved yet for this element.');
      if (name === 'Core Beliefs' && state.chosen.length) parts.push('Synthesize from the chosen beliefs of the Exploration: look across them for themes about self, others and the universe, and help the person distill 3–7 Core Belief statements in their own words.');
      if (name === 'Core Beliefs' && !state.chosen.length) parts.push('They have not explored any area of belief yet' + (p.entry === 'decide' ? ', because they chose the shorter route for a decision in front of them' : '') + '. Draw out a provisional first set directly: ask what they hold as true about themselves, others and the world, one question at a time, using what is alive for them' + (p.entry === 'decide' ? ' (the decision is a good lens: which beliefs make the choice hard?)' : '') + '. Say lightly that the Core Beliefs Exploration can deepen these later.');
      if (name === 'Core Beliefs') {
        var cbRow = designMap(state)[name];
        var freshB = state.chosen.filter(function (c) { return !cbRow || time(c.ApprovedAt) > time(cbRow.UpdatedAt); });
        if (cbRow && freshB.length) parts.push('New chosen beliefs since their last Core Beliefs version: ' + freshB.map(function (c) { return c.Area + ': "' + c.ChosenBelief + '"'; }).join('; ') + '. Offer to fold them in: does each one fit an existing statement, sharpen one, or call for a new one?');
        var keepers = (state.insights || []).filter(function (x) { return x.Kind === 'keeping'; }).slice(-8);
        if (keepers.length) parts.push('Sentences they pinned as keeping while exploring: ' + keepers.map(function (x) { return '"' + clip(x.Text, 160) + '"'; }).join('; ') + '.');
      }
      var rip = ripples(state)[name];
      if (rip) parts.push('Since this version was saved, they revised ' + rip.join(' and ') + ', which this element rests on. Help them check whether ' + name + ' still rests on it: name what still holds and what may need to change. If it all still holds, they can tap "Still holds" beneath the conversation.');
      var since = step.statement ? inputsSince(state, (designMap(state)[name] || {}).UpdatedAt) : [];
      if (since.length) parts.push('New in their Inputs since this version: ' + since.join('; ') + '. Where one bears on ' + name + ', ask about it and gently suggest whether it calls for iterating the statement.');
      if (name === 'Resources') parts.push('Draw on their strengths and personality results and their learning & skills log (below, if any) to help them take an immodest, honest inventory. Results are self-reported lenses, not verdicts.');
      if (name === 'Resources' && p.entry === 'what' && !step.statement) parts.push('They chose to begin with what is tangible, and this is their first element. Start with what they already have: strengths, skills, knowledge, assets, access, results from any strengths or personality tests they have taken. As things surface, invite them to record them in Inputs (strengths and personality tests, the learning and skills log, goals, life experiences) so the coach can draw on them; the app shows an "Open Inputs" button beneath this conversation. Keep it light, concrete and immodest.');
      if ((name === 'Vision' || name === 'Purpose') && state.goals.some(function (g) { return g.Horizon === 'long' || g.Horizon === 'life'; })) parts.push('Their long-term and life-long goals (below) hold vivid imaginings of the future and of who they hope to become: rich material here. Ask what those imaginings reveal, rather than copying them in.');
      if ((name === 'Strategy' || name === 'Key Activities') && (state.goals.length || state.experiences.length)) parts.push('Their goals and life experiences (below) show where they want their time and energy to go. Test them against the Purpose and help them name the trade-offs, including what to say no to.');
      var gapsBelow = p.steps.filter(function (s) { return s.key !== 'exploration' && !s.done && LAYERS.indexOf(s.layer) < LAYERS.indexOf(e.layer); }).map(function (s) { return s.name; });
      if (gapsBelow.length) parts.push('The layers beneath this one still have gaps (' + gapsBelow.join(', ') + '). The person chose to work here first, and that is welcome: work this element fully. Treat what they make as provisional, to be tested against the foundation once it exists, and say so lightly, never as a barrier. Listen for what their answers imply about the deeper layers (a rule they live by reveals a belief; a cherished activity hints at a purpose) and name it as an invitation to go deeper when it seems alive for them.');
      parts.push('When a draft is captured, suggest where to go next from what they have said, organically, following their energy; draw them steadily toward the elements still missing, and toward the foundation. ' + (p.next && p.next.key !== name ? 'The app\'s default next suggestion is ' + p.next.name + ', but follow the person. ' : '') + 'They choose their next step on the Design page.');
      if (name === 'Relationships' || name === 'Methods' || name === 'Key Activities') parts.push('Where their test results illuminate this element (how they give and receive care, how they take action, which work energizes or drains them), bring them in as observations to test against their experience.');
      var dmRow = designMap(state)[name];
      var pending = state.recs.filter(function (r) { return r.Status === 'Accepted' && r.ActionType === 'revise' && r.ActionElement === name && (!dmRow || r.RespondedAt > dmRow.UpdatedAt); });
      if (pending.length) parts.push('Guidance the person accepted from a congruence review, to work into this element now (it is a new input; start from what they accepted, and remember it is saved only when they capture and approve a new version): ' +
        pending.map(function (r) { return '"' + r.ActionText.replace(' ⟨Skill⟩', '') + '"' + (r.UserNote === 'Adapted' ? ' (adapted in their own words)' : '') + ' — from the card "' + r.Title + ': ' + clip(r.Body, 300) + '", serving their ' + (r.TracesTo || 'Why'); }).join('; '));
      if (e.layer === 'What') {
        var open = state.parked.filter(function (x) { return x.Status !== 'Resolved'; });
        if (open.length) parts.push('Bring back the pressing problems and decisions listed above when it fits, and weigh them against the design they have built.');
      }
      parts.push('When the person has material for a draft, invite them to tap "Capture a draft": the app proposes wording from their own words for them to edit and approve. Never say you have saved anything yourself.');
    } else if (ctx === 'begin') {
      var cbA = Object.keys(chosenByArea(state));
      var heard = state.premiseHeard;
      var built = p.steps.filter(function (s) { return s.key !== 'exploration' && s.done; }).map(function (s) { return s.name; });
      parts.push('FOCUS: the Design page, where the person begins and continues the Core Beliefs Exploration. Beneath this conversation the app shows the suggested areas as stones to tap, a field to name an area of their own, and' + (cbA.length ? ' a "Move on to Core Beliefs" button.' : ' nothing else yet.'));
      if (built.length && !cbA.length) parts.push('They arrive at the foundation after designing ' + built.join(', ') + '. Connect the two lightly: what they have built above will be tested against what they find here.');
      if (!cbA.length && !heard) {
        parts.push('This is the beginning of the Exploration' + (built.length ? '' : ', the deepest way into their design, which they chose') + '. Share the premise of the Exploration in your own words: very little in life is logically and verifiably certain, so most of what we hold as true is strongly held belief, acted on in faith; most people never ask why they believe what they believe, yet beliefs are the root of experience and largely decide what seems possible. Invite them to be as honest with themselves as they can bear. Explain that it unfolds over several sessions at their pace, one area at a time, each seen through seven lenses (father figure, mother figure, an admired figure, society, then their own belief, what they carry forward, and belief versus verifiable truth).');
        parts.push('Then ask which area they would like to begin with. A lighter area (Success in Life, Career, Money) is a gentle first step before heavier ones, and they may name any area that shapes their life. Keep this opening to a few short paragraphs.');
      } else if (!cbA.length) {
        parts.push('They have heard the premise. Help them choose a first area: ask what pulls at them, suggest a lighter one (Success in Life, Career, Money) if they are unsure, and remind them they can name their own.');
      } else {
        parts.push('Areas closed so far: ' + cbA.join(', ') + '. Reflect briefly on any theme you notice across their chosen beliefs, as an observation. Depth over coverage: a few areas (three or more is a good guide) let real patterns show before they distill Core Beliefs, but they decide. Ask which area they would like to explore next, or whether they feel ready to move on to Core Beliefs.');
      }
      parts.push('To start an area they tap its stone, or name it in the field or in chat; the conversation then moves into that area. Do not begin the first lens here.');
    } else if (ctx.indexOf('today:') === 0) {
      var mo = momentum(state);
      var where = homeContext(state);
      parts.push('FOCUS: the Design page, at the start of today\'s visit. The app has just greeted them: "Good ' + partOfDay() + ', ' + state.user.Name + '. What part of your design would you like to work on today?" Help them choose one focus for today. Listen for what is alive for them and connect it to a place in their design: an element, an area of the Exploration, their Inputs, a check-in or a congruence review. Draw on their Inputs when it helps (a goal coming due, a journal theme, a result that bears on it). Keep it light and brief: a sentence or two of framing, not the work itself.');
      parts.push('Where they left off: ' + (where.indexOf('element:') === 0 ? where.slice(8) : where.indexOf('explore:') === 0 ? 'the ' + where.slice(8) + ' area of the Exploration' : where === 'begin' ? 'the Core Beliefs Exploration' : where === 'checkin' ? 'living with a complete v1 design' : 'not begun') + '. Their v1 design is ' + scoreV1(state).pct + '% complete.');
      var decs = openDecisions(state);
      if (decs.length) parts.push('Decisions in front of them: ' + decs.map(function (x) { var dl = x.Deadline ? daysLeft(x.Deadline) : null; return '"' + clip(x.Title, 120) + '" (decide:' + x.DecisionID + (dl !== null ? ', ' + (dl >= 0 ? dl + ' days left' : 'deadline passed') : '') + ')'; }).join('; ') + '. If it is pressing for them, offer to weigh it against their design.');
      if (mo) parts.push('Their design has held still for ' + mo.days + ' days. If they seem unsure, offer one or two easy, concrete first steps, never a lecture. Easy steps the app suggests: ' + mo.steps.map(function (x) { return x.label; }).join('; ') + '.');
      parts.push('When they have chosen, or you can name a clear fit, end your reply with one line in exactly this form, and nothing after it: [[open:TARGET]] where TARGET is one of: element:<one of the nine element names>, explore:<an area of the Exploration>, begin (choose an area of the Exploration), decide:<a decision id from the list above>, checkin, iterate (a congruence review), inputs:tests, inputs:goals, inputs:experiences, inputs:journal or inputs:growth. The app turns that line into a button for them to tap; never mention the brackets or the button. At most two such lines in a reply. Do not begin the element\'s questions here: the conversation continues there.');
    } else if (ctx === 'start') {
      var parkedNow = state.parked.filter(function (x) { return x.Status !== 'Resolved'; }).length;
      parts.push('FOCUS: the Design page, at the very start of their design. The person has just read the app\'s short guide to the framework. Welcome them warmly by name, briefly, in your own words, with the invitation "Consider yourself an iterative design."');
      if (parkedNow) parts.push('They named something pressing when they signed up (listed above). Acknowledge it warmly in one sentence: it is held safely, and they can weigh it against their design whenever they like; a fourth card offers a shorter route that starts from it. Offer no fixes for it here.');
      parts.push('Then invite them to choose where to begin. Beneath this conversation the app shows ' + (parkedNow ? 'four' : 'three') + ' ways in as cards to tap: (1) lighter, more tangible reflections at the What layer and their Inputs: the strengths, resources, goals and experiences they already have; (2) the How layer: the principles they live by, where their time and energy go, and who walks with them; (3) the deeper, more challenging excavation of the Core Beliefs Exploration at the foundation' + (parkedNow ? '; (4) starting from the decision in front of them: a shorter route that drafts the elements that most sharpen a choice first (Core Beliefs, Purpose, Governing Principles), useful when there is a deadline' : '') + '. All of them lead through the whole framework, and the foundation holds everything up, so they will reach it whichever way they come in. Ask what feels right today. If they answer in chat, reflect it and point them to the matching card. Do not begin the work of any layer here. Keep this to a few short paragraphs.');
    } else if (ctx === 'iterate') {
      parts.push(iterateFocus(state));
    } else if (ctx === 'alignment') {
      parts.push('FOCUS: the Alignment check. A first draft of all nine elements exists. Review the stack together, top-down and bottom-up, one break at a time: an activity that serves no strategy, a Governing Principle with no root in the Why, a goal that does not advance the Purpose, a part of the foundation with nothing built on it. Name each break plainly and kindly and ask what the person makes of it. Changes are saved by revisiting the element.');
    } else if (ctx === 'checkin') {
      parts.push('FOCUS: Living with the design. A short check-in: what did they do, what did they learn, what will they change? Use their design as the lens for any decision they bring. Ask about their open commitments.' +
        (state.sameSitting ? ' They were working on their design moments ago, so do not ask about their week: ask what they want to carry from what they just did.' : ''));
    } else if (ctx.indexOf('decide:') === 0) {
      parts.push(decideFocus(state, ctx.slice(7)));
    } else if (ctx === 'remodel') {
      parts.push('FOCUS: a Remodel. Life has shifted or the design no longer fits. Name this as normal and good: deconstructing and rebuilding is part of the framework. Revisit from the top (the Why), asking what still holds and what has changed. Changes are saved by revisiting each element.');
    }
    return parts.join('\n');
  }

  function contextBlock(state, ctx) {
    var u = state.user;
    var p = progress(state);
    var L = [];
    L.push('# Live context from the app (private; use it, do not recite it)');
    L.push('Today: ' + new Date().toDateString() + '.');
    L.push('Person: ' + u.Name + '.' + (truthy(u.PlainStyle) ? ' They asked for plain, simple language: keep the play light and the clarity high.' : ''));
    if (u.WhatBroughtYou) L.push('What brought them here: "' + clip(u.WhatBroughtYou, 600) + '"');
    if (u.HopedChange) L.push('What they hope will be different: "' + clip(u.HopedChange, 600) + '"');
    L.push('Journey (the framework\'s hierarchy, foundation first; ✓ = has a first draft): ' + p.steps.map(function (s) { return (s.done ? '✓ ' : '· ') + s.name; }).join(' | '));
    L.push('Way in: ' + (p.entry ? 'they chose to begin at ' + ENTRIES[p.entry] : 'not chosen yet') + '.' + (p.next && !p.allDrafted ? ' The app\'s default suggestion for what comes next: ' + p.next.name + '.' : ''));
    L.push('## Their design record');
    ['Why', 'How', 'What'].forEach(function (layer) {
      p.steps.filter(function (s) { return s.layer === layer && s.key !== 'exploration'; }).forEach(function (s) {
        L.push('- ' + layer + ' · ' + s.name + ': ' + (s.statement ? '"' + clip(s.statement, 900) + '" (v' + s.version + ', ' + s.status + ')' : '(gap)'));
      });
    });
    var cb = chosenByArea(state);
    var areas = Object.keys(cb);
    if (areas.length) {
      L.push('## Chosen beliefs from the Exploration');
      areas.forEach(function (a) { L.push('- ' + a + ': "' + cb[a].ChosenBelief + '"' + (cb[a].Why ? ' — why: "' + clip(cb[a].Why, 300) + '"' : '')); });
    }
    var parked = state.parked.filter(function (x) { return x.Status !== 'Resolved'; });
    if (parked.length) {
      L.push('## Pressing problems they named (held, not forgotten: they can weigh any of them against their design in the decision workspace at any time; offer no generic tips or quick fixes)');
      parked.forEach(function (x) { var dl = x.Deadline ? daysLeft(x.Deadline) : null; L.push('- ' + clip(x.Description, 300) + (x.Deadline ? ' (to decide by ' + x.Deadline + (dl !== null ? ', ' + (dl >= 0 ? dl + ' days from today' : 'already passed') : '') + ')' : '')); });
    }
    var decs = (state.decisions || []).filter(function (x) { return x.Status !== 'Removed'; }).slice(-4);
    if (decs.length) {
      L.push('## Decisions they are weighing against the design');
      decs.forEach(function (x) { L.push('- "' + clip(x.Title, 160) + '" · ' + x.Status + (x.Deadline ? ' · by ' + x.Deadline : '') + (parseJSON(x.Options, []).length ? ' · options: ' + parseJSON(x.Options, []).join(' / ') : '') + (x.Choice ? ' · chose: ' + clip(x.Choice, 160) : '')); });
    }
    var openC = state.commitments.filter(function (c) { return c.Status === 'Open'; }).slice(-3);
    if (openC.length) {
      L.push('## Open commitments');
      openC.forEach(function (c) { L.push('- ' + clip(c.Commitment, 200) + ' (from ' + String(c.CreatedAt).slice(0, 10) + ')'); });
    }
    var learned = state.commitments.filter(function (c) { return c.Status !== 'Open' && c.Reflection; }).slice(-3);
    if (learned.length) {
      L.push('## Small steps they closed, and what they learned (their words; it feeds the design)');
      learned.forEach(function (c) { L.push('- ' + clip(c.Commitment, 140) + ' · ' + c.Status + ' · learned: "' + clip(c.Reflection, 260) + '"'); });
    }
    var rips = ripples(state);
    if (Object.keys(rips).length) L.push('Elements to check against a revised foundation: ' + Object.keys(rips).map(function (k) { return k + ' (rests on the revised ' + rips[k].join(', ') + ')'; }).join('; ') + '.');
    var bb = badgeBoard(state);
    L.push('Design v1: ' + bb.score.pct + '% complete' + (bb.score.complete ? ' (v1 is complete; the work now is iteration, awareness, expansion and congruence)' : '') + '. Badges earned: ' + bb.earned + ' of ' + bb.total + '. If a milestone comes up naturally, celebrate it warmly and specifically; never make the work about points.');
    var inp = inputsBlock(state);
    if (inp) L.push(inp);
    var talk = state.recentTalk || [];
    if (talk.length) {
      L.push('## From their recent conversations in other parts of the app (most recent last; they said these things, so treat them as known)');
      talk.forEach(function (m) { L.push('- ' + m.when + ' · ' + m.where + ' · ' + m.who + ': ' + clip(m.text, m.who === 'Them' ? 320 : 200)); });
    }
    L.push('Memory: you see the design record, these recent excerpts and this conversation, not every word ever said. Never tell the person they did not say something, never say you cannot see an earlier session, and never take back something they told you. If something they mention is not here, accept it warmly and ask them to say a little more.');
    L.push('');
    L.push(focusBlock(state, ctx));
    L.push('');
    L.push('Messages that begin with "[note]" are written by the app, not the person: they mark lens changes and saves. Never quote them back, and never attribute their wording to the person.');
    L.push('Format: plain conversational text, short paragraphs, no headings. Light emphasis with *italics* is fine.');
    return L.join('\n');
  }

  function toModelMessages(history, sit) {
    sit = sit || {};
    var out = [];
    history.forEach(function (m) {
      var role = m.Role === 'assistant' ? 'assistant' : 'user';
      var content = String(m.Content || '');
      if (out.length && out[out.length - 1].role === role) out[out.length - 1].content += '\n\n' + content;
      else out.push({ role: role, content: content });
    });
    var opening = sit.same ? '[note] The person moved here' + (sit.from ? ' from ' + sit.from : '') + ' in the same sitting. No welcome or greeting: begin the work with one focused question.' : '[note] The person opened this session.';
    if (!out.length) out.push({ role: 'user', content: opening });
    else if (out[0].role !== 'user') out.unshift({ role: 'user', content: '[note] The person opened this session.' });
    if (out[out.length - 1].role !== 'user') out.push({ role: 'user', content: sit.same
      ? '[note] The person came back to this conversation within the same sitting. Do not welcome them back or ask what has changed since last time: pick up the thread with one focused question.'
      : '[note] The person has returned to this conversation after a while. Reconnect briefly: recall where you left off and ask what has changed.' });
    return out;
  }

  /* Prepare one coaching turn. mode: 'chat' (with message), 'open' (no message), 'draft' (propose wording). */
  var SITTING_MS = 2 * 3600 * 1000;
  /* Whether the person has been working on their design within the last couple of hours, and where. */
  function sitting(d, userId, ctx) {
    var msgs = mine(d, 'Messages', userId), last = null;
    msgs.forEach(function (m) { if (!last || time(m.Timestamp) > time(last.Timestamp)) last = m; });
    var t = last ? time(last.Timestamp) : 0;
    return { same: !!t && Date.now() - t < SITTING_MS, from: last && last.Context !== ctx ? ctxLabel(last.Context) : '' };
  }
  function coachPrepare(d, a) {
    var ctx = need(a.context, 'context');
    var state = getState(d, a);
    var mode = a.mode || 'chat';
    if (mode === 'review') return reviewPrepare(d, a);
    if (ctx.indexOf('decide:') === 0 && !mine(d, 'Decisions', a.userId).some(function (x) { return x.DecisionID === ctx.slice(7); })) throw new Error('That decision is no longer here.');
    var sit = sitting(d, a.userId, ctx);
    state.sameSitting = sit.same;
    // Heard the premise of the Exploration already? Read it from the work itself, so it never repeats.
    state.premiseHeard = getPrefs(state.user).premiseHeard || state.exploration.length > 0 || state.chosen.length > 0 ||
      mine(d, 'Messages', a.userId).some(function (m) { return m.Role === 'assistant' && (m.Context === 'begin' || m.Context.indexOf('explore:') === 0); });
    if (mode === 'step') {
      var talk = getMessages(d, { userId: a.userId, context: ctx, limit: 16 });
      var sm = toModelMessages(talk.concat([{ Role: 'user', Content: '[note] The person tapped "End session".' }]));
      sm[sm.length - 1].content += '\n\nTASK FOR THE APP (not a chat reply): The person is ending this session and will name one small, specific step to take or reflect on before next time. If, in this conversation, they named or agreed to such a step, state it in one short sentence in their own words, starting with a verb, with no preamble or quotes. If no step was named or agreed, reply with exactly: NONE';
      return { system: contextBlock(state, ctx), messages: sm, mode: 'step', context: ctx };
    }
    if (ctx === 'iterate' && !progress(state).allDrafted) throw new Error('Iteration begins once all nine elements have a first draft.');
    if (ctx.indexOf('element:') === 0 && !elementDef(ctx.slice(8))) throw new Error('Unknown element: ' + ctx.slice(8));
    if (mode === 'chat') {
      var msg = need(a.message, 'Message');
      // A message sent again after a dropped connection may already be saved: don't keep it twice.
      var prior = getMessages(d, { userId: a.userId, context: ctx }).slice(-1)[0];
      var already = prior && prior.Role === 'user' && prior.Content === msg && Date.now() - new Date(prior.Timestamp).getTime() < 30 * 60 * 1000;
      if (already) mode = 'open';
    }
    if (mode === 'chat') {
      if (ctx.indexOf('explore:') === 0) {
        var st = areaState(state, ctx.slice(8));
        if (st.current) writeLens(d, { userId: a.userId, area: st.area, lensOrder: st.current.order, append: msg });
        state = getState(d, a);
      }
      addMessage(d, a.userId, a.sessionId, ctx, 'user', msg);
    }
    var history = getMessages(d, { userId: a.userId, context: ctx, limit: 40 });
    var messages = toModelMessages(history, sit);
    if (mode === 'card') {
      if (ctx.indexOf('decide:') !== 0) throw new Error('A decision card belongs to a decision.');
      messages[messages.length - 1].content += '\n\n' + cardTask(state, ctx.slice(7));
    }
    if (mode === 'draft') {
      var task;
      if (ctx.indexOf('explore:') === 0) {
        var areaPins = (state.insights || []).filter(function (x) { return x.Area === ctx.slice(8); });
        task = (areaPins.length ? 'They pinned these sentences while exploring: ' + areaPins.map(function (x) { return INSIGHT_KINDS[x.Kind] + ': "' + x.Text + '"'; }).join('; ') + '. ' : '') + 'TASK FOR THE APP (not a chat reply): From this conversation, propose the one-sentence belief the person seems to be choosing about "' + ctx.slice(8) + '", and the reason they gave, using their own words as much as possible. Reply with exactly two lines:\nBelief: <one sentence>\nWhy: <one sentence>\nIf they have not yet said enough to do this honestly, reply with exactly: NOT_ENOUGH';
      } else {
        var e = elementDef(ctx.slice(8));
        task = 'TASK FOR THE APP (not a chat reply): Propose a draft of ' + e.element + ' for the person to edit, built from their own words in this conversation and their design record. Aim for: ' + e.strongDraft + ' Keep their phrasing; do not add beliefs, values or goals they did not express. Output only the draft text, with no preamble, quotes or commentary. Use short lines or "- " bullets if the element has several statements. If they have not yet said enough to draft honestly, reply with exactly: NOT_ENOUGH';
      }
      messages[messages.length - 1].content += '\n\n' + task;
    }
    state.recentTalk = recentTalk(d, a.userId, ctx);
    return { system: contextBlock(state, ctx), messages: messages, mode: mode, context: ctx };
  }
  /* ---------- memory across conversations: the person's recent words in other threads ---------- */
  function ctxLabel(ctx) {
    if (ctx.indexOf('explore:') === 0) return 'Exploring ' + ctx.slice(8);
    if (ctx.indexOf('element:') === 0) return ctx.slice(8);
    if (ctx.indexOf('today:') === 0) return 'the Design page';
    if (ctx.indexOf('decide:') === 0) return 'a decision';
    return { begin: 'the Exploration', start: 'choosing a way in', checkin: 'a check-in', alignment: 'the alignment check', remodel: 'a remodel', iterate: 'iteration' }[ctx] || ctx;
  }
  function recentTalk(d, userId, ctx) {
    var rows = mine(d, 'Messages', userId).filter(function (m) { return m.Context !== ctx && !/^\[note\]/.test(String(m.Content || '')); });
    return rows.slice(-24).map(function (m) { return { who: m.Role === 'assistant' ? 'Maia' : 'Them', where: ctxLabel(m.Context), when: String(m.Timestamp || '').slice(0, 10), text: m.Content }; });
  }

  /* ---------- the decision workspace ---------- */
  function decisionById(state, id) { return (state.decisions || []).filter(function (x) { return x.DecisionID === id; })[0]; }
  var SHARPENS = ['Core Beliefs', 'Purpose', 'Governing Principles', 'Strategy'];
  function decideFocus(state, id) {
    var dec = decisionById(state, id);
    if (!dec) return 'FOCUS: a decision that is no longer here.';
    var p = progress(state), opts = parseJSON(dec.Options, []), dl = dec.Deadline ? daysLeft(dec.Deadline) : null;
    var missing = SHARPENS.filter(function (k) { var s0 = p.steps.filter(function (x) { return x.key === k; })[0]; return !s0.done; });
    var L = [];
    L.push('FOCUS: the decision workspace, for a decision in front of the person: "' + dec.Title + '".' +
      (opts.length ? ' Options they named: ' + opts.join(' / ') + '.' : ' They have not named the options yet: begin by asking what the real options are (there are often more than two).') +
      (dec.Deadline ? ' To decide by ' + dec.Deadline + (dl !== null ? ' (' + (dl >= 0 ? dl + ' days from today' : 'the date has passed') + ')' : '') + '.' : ''));
    if (dec.Status !== 'Open') L.push('This decision is ' + dec.Status.toLowerCase() + (dec.Choice ? ': they chose "' + dec.Choice + '"' : '') + '. Help them live with it and learn from it, and notice what it teaches about their design.');
    L.push('Your role: help them weigh each option against the design they have so far. Never recommend, rank or choose an option, and never hint at which you would pick. For each option, explore fit (where it serves elements they have drafted, in their own words), tension (where it pulls against them) and unknowns (phrased as questions they could answer). Offer a small experiment that would teach them something before they decide: a conversation, a trial day, a number to check.');
    L.push('A good exercise when it fits: picture an ordinary Tuesday evening a year from now on each path. Where are they, with whom, how do they feel at 9pm? Then ask which sounds more like the person they described in their design.');
    L.push('Use the decision as an opening, not only a problem: nudge them, lightly and more than once over the conversation, to consider how each option aligns strategically with their Purpose' + (p.steps.filter(function (x) { return x.key === 'Purpose'; })[0].done ? '' : ' (not yet drafted: use what they say matters most, and invite them to draft it)') + ' and which path would make their design more congruent: Why, How and What sounding together. If the decision reveals something about the design itself (a belief, a principle, a trade-off), name it and invite them to carry it into that element.');
    if (missing.length) L.push('Elements that would sharpen this choice are not drafted yet: ' + missing.join(', ') + '. Say once, lightly, that this weighing is provisional until they exist.' +
      (dl !== null && dl <= 60 ? ' The deadline is close, so offer the shorter route: draft these first, in this order, explaining in a sentence how each one would sharpen this particular choice.' : ' Invite them to draft them when it feels right.') +
      ' To offer one, ' + "end your reply with one line in exactly this form, and nothing after it: [[open:element:NAME]] with NAME one of " + missing.join(', ') + '. The app turns that line into a button; never mention the brackets or the button. At most two such lines.');
    L.push('When they have explored the options, invite them to tap "Update the decision card": the app saves fit, tension, unknowns and an experiment for each option as a card they can revisit and revise. When they are ready, they record their choice with "I\'ve decided". Never say you have saved anything yourself.');
    if (dec.Card) {
      var c = parseJSON(dec.Card, {});
      L.push('Their current decision card (' + String(dec.CardAt).slice(0, 10) + '): ' + (c.options || []).map(function (o) { return o.option + ': fit ' + (o.fit || []).map(function (f) { return f.note; }).join('; ') + ' | tension ' + (o.tensions || []).map(function (f) { return f.note; }).join('; ') + ' | unknowns ' + (o.unknowns || []).join('; '); }).join(' || '));
    }
    return L.join('\n');
  }
  function cardTask(state, id) {
    var dec = decisionById(state, id);
    return 'TASK FOR THE APP (not a chat reply): Write the decision card for "' + (dec ? dec.Title : '') + '" from this conversation and their design record. Never recommend, rank or favor an option. For each option the person is weighing (use their names for them), give: "fit" (where it serves an element of their design, with the element name and a short note in their words), "tensions" (where it pulls against an element), "unknowns" (questions they could answer to learn more) and "experiment" (one small way to learn something before deciding). Add "question": the one question that would most help them choose, and "provisional": one sentence on what is provisional because parts of the design are not drafted yet (empty if nothing is). Use the element names exactly. Reply with only one JSON object, no prose: ' +
      '{"options": [{"option": "...", "fit": [{"element": "Purpose", "note": "..."}], "tensions": [{"element": "Strategy", "note": "..."}], "unknowns": ["...?"], "experiment": "..."}], "question": "...?", "provisional": ""}. Keep notes to a short clause. If they have not named or explored any options yet, reply with exactly: NOT_ENOUGH';
  }
  function cardRecord(d, a, prepared, text) {
    if (/^NOT_ENOUGH/.test(text)) return { notEnough: true };
    var j;
    try { j = extractJSON(text); } catch (e) { throw Object.assign(new Error('The decision card came back in an unexpected shape. Try again.'), { code: 'bad_shape' }); }
    var names = ELEMENTS.map(function (e) { return e.element; });
    var note1 = function (f) { return { element: names.indexOf(f && f.element) >= 0 ? f.element : '', note: clip(f && (f.note || f.text) || f, 200) }; };
    var card = {
      options: (j.options || []).slice(0, 5).map(function (o) {
        return { option: clip(o.option || o.name, 120), fit: (o.fit || []).slice(0, 4).map(note1), tensions: (o.tensions || o.tension || []).slice(0, 4).map(note1),
          unknowns: (o.unknowns || []).slice(0, 4).map(function (u) { return clip(u, 200); }), experiment: clip(o.experiment, 240) };
      }).filter(function (o) { return o.option; }),
      question: clip(j.question, 240), provisional: clip(j.provisional, 300)
    };
    if (!card.options.length) throw Object.assign(new Error('The decision card came back in an unexpected shape. Try again.'), { code: 'bad_shape' });
    var id = prepared.context.slice(7);
    var dec = mine(d, 'Decisions', a.userId).filter(function (x) { return x.DecisionID === id; })[0];
    var opts = parseJSON(dec.Options, []);
    card.options.forEach(function (o) { if (opts.indexOf(o.option) < 0 && opts.length < 5) opts.push(o.option); });
    d.update('Decisions', function (x) { return x.DecisionID === id; }, { Card: JSON.stringify(card), CardAt: now(), Options: JSON.stringify(opts), UpdatedAt: now() });
    note(d, { userId: a.userId, sessionId: a.sessionId, context: prepared.context }, 'The app updated the decision card from this conversation.');
    return { card: card, state: getState(d, a) };
  }

  /* ---------- ripples: an element built on something since revised ---------- */
  function restsOn(e, f) { var le = LAYERS.indexOf(e.layer), lf = LAYERS.indexOf(f.layer); return lf < le || (lf === le && e.layer === 'Why' && f.order < e.order); }
  function ripples(state) {
    var dm = designMap(state), ok = getPrefs(state.user).ripplesOk, out = {};
    ELEMENTS.forEach(function (e) {
      var row = dm[e.element]; if (!row || !String(row.Statement).trim()) return;
      var checked = Math.max(time(row.UpdatedAt), time(ok[e.element]));
      var changed = ELEMENTS.filter(function (f) { var fr = dm[f.element]; return restsOn(e, f) && fr && Number(fr.Version) > 1 && time(fr.UpdatedAt) > checked; });
      if (changed.length) out[e.element] = changed.map(function (f) { return f.element; });
    });
    return out;
  }
  function checkRipple(d, a) {
    var e = elementDef(need(a.element, 'Element'));
    if (!e) throw new Error('Unknown element: ' + a.element);
    var rip = ripples(getState(d, a))[e.element] || [];
    note(d, { userId: a.userId, sessionId: a.sessionId, context: 'element:' + e.element }, 'The person wants to check ' + e.element + ' against the revised ' + (rip.join(' and ') || 'foundation') + '.');
    return { context: 'element:' + e.element };
  }
  /* What arrived in the person's Inputs after a moment (an element's last version). */
  function inputsSince(state, iso) {
    var t = time(iso), out = [];
    if (!t) return out;
    state.assessments.forEach(function (r) { if (r.Summary && time(r.UpdatedAt) > t) { var td = testDef(r.Test); out.push((td ? td.name : r.Test) + ' results: ' + clip(r.Summary, 140)); } });
    (state.goals || []).forEach(function (g) { if (time(g.CreatedAt) > t) out.push('a goal: "' + clip(g.Title, 100) + '"'); else if (g.Status === 'Done' && time(g.UpdatedAt) > t) out.push('a goal accomplished: "' + clip(g.Title, 100) + '"'); });
    (state.experiences || []).forEach(function (x) { if (time(x.CreatedAt) > t) out.push('a life experience: "' + clip(x.Title, 100) + '"'); });
    state.growth.forEach(function (g) { if (time(g.CreatedAt) > t) out.push(g.Kind.toLowerCase() + ': "' + clip(g.Title, 100) + '"'); });
    state.journal.forEach(function (j) { if (truthy(j.CoachCanRead) && time(j.CreatedAt) > t) out.push('a journal entry: "' + clip(j.Entry, 120) + '"'); });
    return out.slice(-6);
  }

  /* A draft looks unfinished when it ran out of room, or ends on a heading or a dangling clause ("Saying no to:"). */
  function looksUnfinished(text) {
    var lines = String(text || '').trim().split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var last = lines[lines.length - 1] || '';
    return /[:;,–—-]$/.test(last) || /^(and|or|but|to|the|a|of|with|for)$/i.test(last.split(/\s+/).pop() || '');
  }
  function coachRecord(d, a, prepared, text, meta) {
    text = String(text || '').trim();
    meta = meta || {};
    if (prepared.mode === 'review') return reviewRecord(d, a, text);
    if (prepared.mode === 'card') return cardRecord(d, a, prepared, text);
    if (prepared.mode === 'step') {
      var step = text.replace(/^step:\s*/i, '').replace(/^["“]|["”]$/g, '').trim();
      return { step: /^NONE\b/i.test(step) ? '' : step.slice(0, 300) };
    }
    if (prepared.mode === 'draft') {
      if (/^NOT_ENOUGH/.test(text)) return { draft: null, notEnough: true };
      if (prepared.context.indexOf('explore:') === 0) {
        var b = (text.match(/Belief:\s*(.+)/i) || [])[1] || text;
        var w = (text.match(/Why:\s*(.+)/i) || [])[1] || '';
        return { draft: { belief: b.trim(), why: w.trim() }, unfinished: !!meta.cut || !w.trim() && /Why:/i.test(text) };
      }
      return { draft: text, unfinished: !!meta.cut || looksUnfinished(text) };
    }
    if (!text) throw Object.assign(new Error('Maia could not answer just now. Try again.'), { status: 503 });
    var m = addMessage(d, a.userId, a.sessionId, prepared.context, 'assistant', text);
    if ((prepared.context === 'begin' || prepared.context.indexOf('explore:') === 0) && text) {
      var u = mine(d, 'Users', a.userId)[0];
      if (u && !getPrefs(u).premiseHeard) savePrefs(d, { userId: a.userId, prefs: { premiseHeard: true }, silent: true });
    }
    return { reply: m };
  }

  /* =====================================================================
     Phase A · supplementary inputs, iteration loop, nudges
     ===================================================================== */
  var TESTS = FW.tests;
  function testDef(key) { return TESTS.filter(function (t) { return t.key === key; })[0]; }
  function parseJSON(s, fallback) { try { return s ? JSON.parse(s) : fallback; } catch (e) { return fallback; } }

  /* ---------- preferences ---------- */
  var NUDGE_TYPES = [
    { key: 'reflection', label: 'Reflection prompts', hint: 'A nudge to journal when it has been a while.' },
    { key: 'recommendations', label: 'Guidance waiting', hint: 'When a review has left cards for you to accept or decline.' },
    { key: 'review', label: 'Review reminders', hint: 'A congruence review every two weeks, and a deeper look at your Why each quarter.' },
    { key: 'commitments', label: 'Small steps', hint: 'A check on steps you committed to more than a week ago.' },
    { key: 'inputs', label: 'Inputs', hint: 'Suggestions to add strengths results or log what you are learning.' },
    { key: 'momentum', label: 'Easy ways back in', hint: 'When your design has held still for a while, Maia suggests a few small steps.' }
  ];
  function getPrefs(user) {
    var p = parseJSON(user && user.Prefs, {}) || {};
    var types = {};
    NUDGE_TYPES.forEach(function (t) { types[t.key] = !(p.types && p.types[t.key] === false); });
    return { nudges: p.nudges !== false, email: p.email !== false, types: types, lastEmailAt: p.lastEmailAt || '',
      guideSeen: p.guideSeen === true, premiseHeard: p.premiseHeard === true, focus: p.focus || '', entry: p.entry || '',
      seenRelease: p.seenRelease || '', explored: Array.isArray(p.explored) ? p.explored : [],
      badges: p.badges && typeof p.badges === 'object' && !Array.isArray(p.badges) ? p.badges : {},
      aiConsent: typeof p.aiConsent === 'string' ? p.aiConsent : '',
      ripplesOk: p.ripplesOk && typeof p.ripplesOk === 'object' && !Array.isArray(p.ripplesOk) ? p.ripplesOk : {},
      v1Seen: p.v1Seen === true };
  }
  function savePrefs(d, a) {
    var cur = getPrefs(mine(d, 'Users', a.userId)[0]);
    var next = a.prefs || {};
    var merged = {
      nudges: next.nudges !== undefined ? !!next.nudges : cur.nudges,
      email: next.email !== undefined ? !!next.email : cur.email,
      types: Object.assign({}, cur.types, next.types || {}),
      lastEmailAt: next.lastEmailAt !== undefined ? next.lastEmailAt : cur.lastEmailAt,
      guideSeen: next.guideSeen !== undefined ? !!next.guideSeen : cur.guideSeen,
      premiseHeard: next.premiseHeard !== undefined ? !!next.premiseHeard : cur.premiseHeard,
      focus: next.focus !== undefined ? String(next.focus || '') : cur.focus,
      entry: next.entry !== undefined ? (ENTRIES[next.entry] ? next.entry : '') : cur.entry,
      seenRelease: next.seenRelease !== undefined ? String(next.seenRelease || '').slice(0, 40) : cur.seenRelease,
      explored: cur.explored.concat([].concat(next.explore || []).map(function (k) { return String(k).slice(0, 60); })
        .filter(function (k, i, all) { return k && cur.explored.indexOf(k) < 0 && all.indexOf(k) === i; })).slice(-100),
      // Badges, once earned, stay earned, with the day they were first noticed.
      badges: (function () { var b = Object.assign({}, cur.badges); [].concat(next.award || []).forEach(function (k) { k = String(k).slice(0, 40); if (BADGE_KEYS[k] && !b[k]) b[k] = now().slice(0, 10); }); return b; })(),
      // Permission to send what the person shares to the AI provider: the moment it was given, or '' once withdrawn.
      aiConsent: next.aiConsent !== undefined ? (next.aiConsent ? (cur.aiConsent || now()) : '') : cur.aiConsent,
      // "Still holds": an element checked against a revised foundation counts as checked from now.
      ripplesOk: (function () { var r = Object.assign({}, cur.ripplesOk); if (next.rippleOk && elementDef(next.rippleOk)) r[next.rippleOk] = now(); return r; })(),
      v1Seen: next.v1Seen !== undefined ? !!next.v1Seen : cur.v1Seen
    };
    var patch = { Prefs: JSON.stringify(merged) };
    if (next.focus) patch.CurrentFocus = /^element:/.test(next.focus) ? next.focus.slice(8) : 'Core Beliefs Exploration';
    d.update('Users', function (r) { return r.UserID === a.userId; }, patch);
    return a.silent ? merged : getState(d, a);
  }

  /* ---------- assessments ---------- */
  function summarizeAssessment(key, v) {
    var t = testDef(key); if (!t || !v) return '';
    function groupOf(field, name) { var o = (field.options || []).filter(function (x) { return x.v === name; })[0]; return o ? (o.g || o.code || '') : ''; }
    switch (key) {
      case 'clifton': case 'via': {
        var f = t.fields[0], list = v[f.key] || [];
        if (!list.length) return '';
        var top = list.slice(0, 5);
        var counts = {}; top.forEach(function (n) { var g = groupOf(f, n); counts[g] = (counts[g] || 0) + 1; });
        var lead = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; })[0];
        return (key === 'via' ? 'Signature strengths: ' : 'Top 5: ') + top.join(', ') + (lead && counts[lead] > 1 ? ' (mostly ' + lead + ')' : '') + (list.length > 5 ? ' · ' + list.length + ' ranked' : '');
      }
      case 'mbti': {
        var pairs = v.pairs || {}; var letters = t.fields[0].pairs.map(function (p, i) { return (pairs[i] && pairs[i].pick) || '?'; }).join('');
        if (letters.indexOf('?') >= 0) return '';
        var pct = t.fields[0].pairs.map(function (p, i) { return pairs[i] && pairs[i].pct ? pairs[i].pick + ' ' + pairs[i].pct + '%' : ''; }).filter(Boolean);
        return letters + (v.identity ? '-' + v.identity : '') + (pct.length ? ' (' + pct.join(', ') + ')' : '');
      }
      case 'enneagram': {
        if (!v.type) return '';
        var nm = (t.fields[0].options.filter(function (o) { return o.v === v.type; })[0] || {}).label || v.type;
        return 'Type ' + nm.replace(/^\d · /, v.type + ' · ') + (v.wing ? ', wing ' + v.type + 'w' + v.wing : '') + (v.instinct ? ', ' + v.instinct + ' instinct' : '') + (v.tritype ? ', tritype ' + v.tritype : '');
      }
      case 'bigfive': case 'kolbe': case 'love': {
        var f2 = t.fields[0], sc = v[f2.key] || {};
        var items = f2.items.filter(function (n) { return sc[n] !== undefined && sc[n] !== ''; });
        if (!items.length) return '';
        if (key === 'love') { items.sort(function (a, b) { return Number(sc[b]) - Number(sc[a]); }); return 'Primary: ' + items[0] + ' · ' + items.map(function (n) { return n + ' ' + sc[n]; }).join(', '); }
        return items.map(function (n) { return n + ' ' + sc[n]; }).join(', ');
      }
      case 'disc': {
        if (!v.primary) return '';
        var sc2 = v.scores || {}; var s = Object.keys(sc2).filter(function (k) { return sc2[k] !== ''; }).map(function (k) { return k.charAt(0) + ' ' + sc2[k]; });
        return 'Style ' + v.primary + (v.secondary ? v.secondary : '') + (s.length ? ' (' + s.join(', ') + ')' : '');
      }
      case 'genius': {
        var b = v.buckets || {}; function of(k) { return t.fields[0].items.filter(function (n) { return b[n] === k; }); }
        if (!of('genius').length) return '';
        return 'Genius: ' + of('genius').join(' & ') + ' · Competency: ' + of('competency').join(' & ') + ' · Frustration: ' + of('frustration').join(' & ');
      }
      case 'holland': {
        var c = v.code || []; if (!c.length) return '';
        return c.map(function (n) { return groupOf(t.fields[0], n); }).join('') + ' · ' + c.join(', ');
      }
    }
    return '';
  }
  function validateAssessment(key, v) {
    var t = testDef(key); if (!t) throw new Error('Unknown test.');
    t.fields.forEach(function (f) {
      var val = v[f.key];
      if (f.type === 'rank') {
        var n = (val || []).length;
        if (n < f.min) throw new Error(f.min === f.max ? 'Add exactly ' + f.min + ' for ' + t.name + '.' : 'Add at least ' + f.min + ' for ' + t.name + '.');
        if (n > f.max) throw new Error('Too many entries for ' + t.name + '.');
      }
      if (f.type === 'pairs' && t.fields[0].pairs.some(function (p, i) { return !(val && val[i] && val[i].pick); })) throw new Error('Choose one letter in each pair.');
      if (f.type === 'select' && !f.optional && !val) throw new Error('Choose your ' + f.label.toLowerCase() + '.');
      if (f.type === 'scores' && !f.optional) {
        var missing = f.items.filter(function (n) { return !val || val[n] === undefined || val[n] === ''; });
        if (missing.length) throw new Error('Add a score for ' + missing.join(', ') + '.');
      }
      if (f.type === 'buckets') {
        f.buckets.forEach(function (bk) {
          var n2 = f.items.filter(function (it) { return val && val[it] === bk.v; }).length;
          if (n2 !== bk.count) throw new Error('Place exactly ' + bk.count + ' in ' + bk.label + '.');
        });
      }
    });
  }
  function saveAssessment(d, a) {
    var t = testDef(need(a.test, 'Test'));
    var values = a.values || {};
    validateAssessment(t.key, values);
    var summary = summarizeAssessment(t.key, values);
    var row = { Test: t.key, TakenOn: a.takenOn || '', Results: JSON.stringify(values), Summary: summary, Notes: a.notes || '', UpdatedAt: now() };
    var existing = mine(d, 'Assessments', a.userId).filter(function (r) { return r.Test === t.key; })[0];
    if (existing) d.update('Assessments', function (r) { return r.AssessmentID === existing.AssessmentID; }, row);
    else d.insert('Assessments', Object.assign({ AssessmentID: uid(), UserID: a.userId }, row));
    return getState(d, a);
  }
  function clearAssessment(d, a) {
    d.update('Assessments', function (r) { return r.UserID === a.userId && r.Test === a.test; }, { Results: '', Summary: '', Notes: '', TakenOn: '', UpdatedAt: now() });
    return getState(d, a);
  }

  /* ---------- journal & growth ---------- */
  function addJournal(d, a) {
    d.insert('Journal', { EntryID: uid(), UserID: a.userId, CreatedAt: now(), Prompt: a.prompt || '', Entry: need(a.entry, 'Entry').trim(), CoachCanRead: a.coachCanRead === false ? 'FALSE' : 'TRUE', Tag: a.tag || '' });
    return getState(d, a);
  }
  function updateJournal(d, a) {
    var patch = {};
    if (a.coachCanRead !== undefined) patch.CoachCanRead = a.coachCanRead ? 'TRUE' : 'FALSE';
    if (a.erase) { patch.Entry = ''; patch.Prompt = ''; patch.CoachCanRead = 'FALSE'; }
    d.update('Journal', function (r) { return r.EntryID === a.entryId && r.UserID === a.userId; }, patch);
    return getState(d, a);
  }
  function addGrowth(d, a) {
    var kind = a.kind === 'Skill' ? 'Skill' : 'Knowledge';
    d.insert('Growth', { ItemID: uid(), UserID: a.userId, Kind: kind, Title: need(a.title, 'Title').trim(), Detail: a.detail || '', Source: a.source || '',
      Status: a.status === 'Planned' ? 'Planned' : 'Acquired', AcquiredOn: a.status === 'Planned' ? '' : (a.acquiredOn || now().slice(0, 10)), LinkedElement: a.linkedElement || '', CreatedAt: now() });
    return a.silent ? true : getState(d, a);
  }
  function updateGrowth(d, a) {
    var patch = {};
    if (a.status) { patch.Status = a.status; patch.AcquiredOn = a.status === 'Acquired' ? now().slice(0, 10) : ''; }
    if (a.erase) patch.Title = '';
    d.update('Growth', function (r) { return r.ItemID === a.itemId && r.UserID === a.userId; }, patch);
    return getState(d, a);
  }

  /* ---------- goals & life experiences ---------- */
  var HORIZONS = { short: 'Short-term (30–90 days)', mid: 'Mid-term (90–360 days)', long: 'Long-term (1–5 years)', life: 'Life-long' };
  function str(v, max) { return String(v == null ? '' : v).trim().slice(0, max || 4000); }
  function cleanDetails(h, v) {
    v = v || {};
    if (h === 'short') return { specific: str(v.specific), measurable: str(v.measurable), achievable: str(v.achievable), relevant: str(v.relevant), timeBound: str(v.timeBound, 10) };
    if (h === 'mid') return { keyResults: (v.keyResults || []).map(function (k) { return { text: str(k.text, 300), progress: Math.max(0, Math.min(100, Number(k.progress) || 0)) }; }).filter(function (k) { return k.text; }).slice(0, 6), by: str(v.by, 10) };
    if (h === 'long') return { when: str(v.when, 40), picture: str(v.picture, 8000), truths: (v.truths || []).map(function (t) { return str(t, 300); }).filter(Boolean).slice(0, 12) };
    return { place: str(v.place, 200), become: str(v.become), character: str(v.character), companions: str(v.companions), experiences: str(v.experiences), approach: str(v.approach) };
  }
  /* A quick goal: a name and a date; the horizon follows from how far away the date is. */
  function quickHorizon(date) { var dl = daysLeft(date); return dl === null ? 'short' : dl <= 90 ? 'short' : dl <= 360 ? 'mid' : dl <= 5 * 366 ? 'long' : 'life'; }
  function saveGoal(d, a) {
    if (truthy(a.quick)) {
      var qd = dateOnly(a.date);
      a.horizon = qd ? quickHorizon(qd) : 'short';
      a.details = a.horizon === 'short' ? { timeBound: qd } : a.horizon === 'mid' ? { by: qd, keyResults: [] } : a.horizon === 'long' ? { when: qd.slice(0, 4), truths: [] } : { become: '' };
    }
    var h = a.horizon;
    if (!HORIZONS[h]) throw new Error('Choose a goal horizon.');
    var details = cleanDetails(h, a.details);
    var title = str(a.title, 200) || (h === 'long' ? 'My life ' + (details.when || 'in a few years') : h === 'life' ? 'Who I hope to become' : '');
    if (!title) throw new Error(h === 'mid' ? 'Name the objective.' : 'Name the goal.');
    var done = truthy(a.done);
    var row = { Horizon: h, Title: title, Details: JSON.stringify(details), Impediments: str(a.impediments), Actions: str(a.actions),
      Status: done ? 'Done' : 'Open', CompletedOn: done ? (str(a.completedOn, 10) || now().slice(0, 10)) : '', Learned: str(a.learned),
      LinkedElement: elementDef(a.linkedElement) ? a.linkedElement : '', UpdatedAt: now() };
    var exists = a.goalId && mine(d, 'Goals', a.userId).some(function (g) { return g.GoalID === a.goalId; });
    if (exists) d.update('Goals', function (g) { return g.GoalID === a.goalId && g.UserID === a.userId; }, row);
    else d.insert('Goals', Object.assign({ GoalID: uid(), UserID: a.userId, CreatedAt: now() }, row));
    return getState(d, a);
  }
  function removeGoal(d, a) {
    d.update('Goals', function (g) { return g.GoalID === a.goalId && g.UserID === a.userId; }, { Status: 'Removed', UpdatedAt: now() });
    return getState(d, a);
  }
  var EXPERIENCE_KINDS = ['Adventure', 'Travel', 'Nature', 'Creative', 'Learning', 'People', 'Service', 'Body', 'Other'];
  function saveExperience(d, a) {
    var title = str(need(a.title, 'Title'), 200);
    var past = truthy(a.past);
    var done = past || truthy(a.done);
    var row = { Title: title, Description: str(a.description), Category: EXPERIENCE_KINDS.indexOf(a.category) >= 0 ? a.category : '', TargetWhen: str(a.targetWhen, 60),
      Impediments: str(a.impediments), Actions: str(a.actions), Status: done ? 'Done' : 'Open', CompletedOn: done ? (str(a.completedOn, 10) || (past ? '' : now().slice(0, 10))) : '',
      Learned: str(a.learned), UpdatedAt: now() };
    if (past) row.TargetWhen = 'past';
    var exists = a.experienceId && mine(d, 'LifeExperiences', a.userId).some(function (x) { return x.ExperienceID === a.experienceId; });
    if (exists) d.update('LifeExperiences', function (x) { return x.ExperienceID === a.experienceId && x.UserID === a.userId; }, row);
    else d.insert('LifeExperiences', Object.assign({ ExperienceID: uid(), UserID: a.userId, CreatedAt: now() }, row));
    return getState(d, a);
  }
  function removeExperience(d, a) {
    d.update('LifeExperiences', function (x) { return x.ExperienceID === a.experienceId && x.UserID === a.userId; }, { Status: 'Removed', UpdatedAt: now() });
    return getState(d, a);
  }
  function goalLine(g) {
    var v = parseJSON(g.Details, {}), bits = [];
    if (g.Horizon === 'short') { if (v.measurable) bits.push('measured by ' + clip(v.measurable, 140)); if (v.timeBound) bits.push('by ' + v.timeBound); if (v.relevant) bits.push('why it matters: ' + clip(v.relevant, 160)); }
    if (g.Horizon === 'mid') { (v.keyResults || []).forEach(function (k) { bits.push('KR "' + clip(k.text, 100) + '" ' + k.progress + '%'); }); if (v.by) bits.push('by ' + v.by); }
    if (g.Horizon === 'long') { if (v.picture) bits.push('pictures: ' + clip(v.picture, 360)); if ((v.truths || []).length) bits.push('true then: ' + v.truths.map(function (t) { return clip(t, 90); }).join('; ')); }
    if (g.Horizon === 'life') ['become', 'character', 'companions', 'experiences', 'approach'].forEach(function (k) { if (v[k]) bits.push(k + ': ' + clip(v[k], 200)); });
    if (g.LinkedElement) bits.push('serves ' + g.LinkedElement);
    if (g.Impediments) bits.push('in the way: ' + clip(g.Impediments, 160));
    if (g.Actions) bits.push('their plan: ' + clip(g.Actions, 160));
    return '- ' + HORIZONS[g.Horizon] + ' · ' + clip(g.Title, 120) + (bits.length ? ' — ' + bits.join('; ') : '');
  }

  /* ---------- congruence review ---------- */
  var LAYERS = ['Why', 'How', 'What'];
  var KINDS = { Why: ['contemplate'], How: ['challenge'], What: ['suggest', 'community'] };
  var CAPS = { Why: 1, How: 2, What: 3 };
  var ACTIONS_OK = ['revise', 'journal', 'learn', 'community', 'none'];

  function latestReview(state) { return state.reviews[state.reviews.length - 1] || null; }

  function reviewPrepare(d, a) {
    var state = getState(d, a);
    if (!progress(state).allDrafted) throw new Error('Iteration begins once all nine elements have a first draft.');
    var declined = state.recs.filter(function (r) { return r.Status === 'Declined'; }).slice(-6);
    var open = state.recs.filter(function (r) { return r.Status === 'New'; });
    var task = [
      'TASK FOR THE APP (not a chat reply): run a congruence review of this person\'s Life Design as an objective evaluator. Be provocative, challenging and guiding, and kind. Ground every point in their own words from the design record and inputs above.',
      '',
      '1. TRACE. For each distinct item in Key Activities, Methods and Resources (up to 10 items, their wording, shortened), say which How and Why elements it serves. status: "traced" (clearly serves Strategy/Principles and through them the Purpose), "weak" (a loose or assumed link) or "untraced" (no visible link to the How or Why).',
      '2. ORPHANS. Up to 3 parts of the Why or How that nothing above them carries out (a vision part with no strategy, a principle no activity expresses).',
      '3. CARDS. Up to 6 guidance cards, honoring the depth gradient:',
      '   - Why: at most 1, kind "contemplate". A question that provokes contemplation and elevates the Why. Never propose a belief, vision or purpose for them. action.type "journal" with the question as action.text.',
      '   - How: at most 2, kind "challenge". Is the What accomplishing the Why through the How? Name the gap and its implication plainly. action.type "revise" with action.element a How or What element, action.text a short description of what to reconsider (not wording for them).',
      '   - What: at most 3, kind "suggest" or "community". Concrete Whats drawing on their strengths and resources, new learning, and skills to attain; or, for "community", a kind of group to look for that fits the design (action.type "community", plus "search": a short web search phrase such as "crossfit gym near me"). For learning, use action.type "learn" with action.kind "Knowledge" or "Skill" and action.text the thing to learn. For a change to their week, action.type "revise" with action.element "Key Activities".',
      '   - Every card: "tracesTo" names the Why or How element it serves. Do not repeat guidance that is still open or that they declined (listed below) unless the evidence has clearly changed.',
      '4. SUMMARY. Two or three sentences: an honest overall read of their congruence and the single most important tension.',
      '',
      open.length ? 'Still open from earlier reviews: ' + open.map(function (r) { return '"' + clip(r.Title, 80) + '"'; }).join('; ') : '',
      declined.length ? 'Declined earlier: ' + declined.map(function (r) { return '"' + clip(r.Title, 80) + '"' + (r.UserNote ? ' (their reason: ' + clip(r.UserNote, 120) + ')' : ''); }).join('; ') : '',
      '',
      'Reply with only one JSON object, no prose before or after, in this shape:',
      '{"summary": "...", "trace": [{"item": "...", "element": "Key Activities", "tracesTo": ["Strategy", "Purpose"], "status": "traced", "note": "one short clause"}], "orphans": [{"element": "Vision", "text": "...", "note": "..."}], "cards": [{"layer": "How", "kind": "challenge", "title": "short, specific", "body": "two or three sentences in the coach voice", "tracesTo": "Purpose", "action": {"type": "revise", "element": "Strategy", "text": "...", "kind": ""}, "search": ""}]}',
      'Keep it compact: notes are a few words, card bodies two sentences at most. Use the element names exactly. Valid JSON only: double quotes, no trailing commas, no comments.'
    ].filter(function (x) { return x !== null; }).join('\n');
    return { system: contextBlock(state, 'iterate'), messages: [{ role: 'user', content: task }], mode: 'review', context: 'iterate' };
  }

  function badShape() { return Object.assign(new Error('The review came back in an unexpected shape. Try again.'), { code: 'bad_shape' }); }
  /* Close a JSON object that was cut off partway: drop the unfinished value, then close every open string, array
     and object. Returns null when nothing usable is left. */
  function repairJSON(t) {
    var stack = [], inStr = false, esc = false, lastSafe = -1;
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
      else if (c === '}' || c === ']') { stack.pop(); lastSafe = i; }
      else if (c === ',') lastSafe = i - 1;
    }
    for (var cut = lastSafe; cut > 0; cut--) {
      var head = t.slice(0, cut + 1).replace(/,\s*$/, ''), open = [], s2 = false, e2 = false;
      for (var k = 0; k < head.length; k++) {
        var ch = head[k];
        if (s2) { if (e2) e2 = false; else if (ch === '\\') e2 = true; else if (ch === '"') s2 = false; continue; }
        if (ch === '"') s2 = true; else if (ch === '{') open.push('}'); else if (ch === '[') open.push(']'); else if (ch === '}' || ch === ']') open.pop();
      }
      if (s2) continue;
      try { return JSON.parse(head.replace(/[,:]\s*$/, '') + open.reverse().join('')); } catch (e) { /* step back further */ }
    }
    return null;
  }
  function extractJSON(text) {
    text = String(text || '');
    var fence = text.match(/```(?:json)?\s*([\s\S]*?)(```|$)/);
    if (fence) text = fence[1];
    var s = text.indexOf('{');
    if (s < 0) throw badShape();
    var body = text.slice(s), e = body.lastIndexOf('}');
    if (e > 0) { try { return JSON.parse(body.slice(0, e + 1)); } catch (err) { /* repair below */ } }
    var fixed = repairJSON(body);
    if (!fixed || typeof fixed !== 'object') throw badShape();
    return fixed;
  }

  function reviewRecord(d, a, text) {
    var j;
    try { j = extractJSON(text); } catch (err) { throw badShape(); }
    // Keep whatever came through whole; only a review with nothing usable in it is asked for again.
    if (!j || (!(j.trace || []).length && !(j.cards || []).length && !j.summary)) throw badShape();
    var elementNames = ELEMENTS.map(function (e) { return e.element; });
    var trace = (j.trace || []).slice(0, 12).map(function (t) {
      return { item: clip(t.item, 160), element: elementNames.indexOf(t.element) >= 0 ? t.element : 'Key Activities',
        tracesTo: (Array.isArray(t.tracesTo) ? t.tracesTo : [t.tracesTo]).filter(Boolean).map(String).slice(0, 4),
        status: ['traced', 'weak', 'untraced'].indexOf(t.status) >= 0 ? t.status : 'weak', note: clip(t.note, 200) };
    });
    var orphans = (j.orphans || []).slice(0, 3).map(function (o) { return { element: String(o.element || ''), text: clip(o.text, 200), note: clip(o.note, 200) }; });
    var traced = trace.filter(function (t) { return t.status === 'traced'; }).length;
    var review = { ReviewID: uid(), UserID: a.userId, CreatedAt: now(), Summary: clip(j.summary, 900), TraceJSON: JSON.stringify({ trace: trace, orphans: orphans }), Traced: String(traced), Total: String(trace.length) };
    d.insert('Reviews', review);
    var counts = { Why: 0, How: 0, What: 0 };
    (j.cards || []).forEach(function (c) {
      var layer = LAYERS.indexOf(c.layer) >= 0 ? c.layer : null;
      if (!layer || counts[layer] >= CAPS[layer]) return;
      var kind = KINDS[layer].indexOf(c.kind) >= 0 ? c.kind : KINDS[layer][0];
      var act = c.action || {};
      var type = ACTIONS_OK.indexOf(act.type) >= 0 ? act.type : 'none';
      if (layer === 'Why') type = 'journal';
      if (kind === 'community') type = 'community';
      var el = elementNames.indexOf(act.element) >= 0 ? act.element : (type === 'revise' ? (layer === 'How' ? 'Strategy' : 'Key Activities') : '');
      if (type === 'revise' && elementDef(el) && elementDef(el).layer === 'Why') el = 'Strategy';
      counts[layer]++;
      d.insert('Recommendations', {
        RecID: uid(), UserID: a.userId, ReviewID: review.ReviewID, CreatedAt: now(), Layer: layer, Kind: kind,
        Title: clip(c.title, 140), Body: clip(c.body, 700), TracesTo: clip(c.tracesTo, 80), ActionType: type,
        ActionElement: el, ActionText: clip(act.text || (type === 'journal' ? c.title : ''), 400) + (type === 'learn' && act.kind === 'Skill' ? ' ⟨Skill⟩' : ''),
        SearchQuery: clip(c.search || '', 80), Status: 'New', RespondedAt: '', UserNote: ''
      });
    });
    updateUser(d, { userId: a.userId, patch: { Stage: 'living', CurrentFocus: 'Iteration' } });
    return { review: review };
  }

  function respondRec(d, a) {
    var rec = mine(d, 'Recommendations', a.userId).filter(function (r) { return r.RecID === a.recId; })[0];
    if (!rec) throw new Error('That card is no longer here.');
    var status = a.status === 'Declined' ? 'Declined' : 'Accepted';
    var text = a.actionText !== undefined && String(a.actionText).trim() ? String(a.actionText).trim() : rec.ActionText;
    var adapted = status === 'Accepted' && a.actionText !== undefined && text !== rec.ActionText;
    d.update('Recommendations', function (r) { return r.RecID === rec.RecID; },
      { Status: status, RespondedAt: now(), UserNote: a.note || (adapted ? 'Adapted' : ''), ActionText: text });
    var result = { state: null, next: null };
    if (status === 'Accepted') {
      var clean = text.replace(' ⟨Skill⟩', '');
      if (rec.ActionType === 'revise' && rec.ActionElement) {
        note(d, { userId: a.userId, sessionId: a.sessionId, context: 'element:' + rec.ActionElement },
          'The person accepted guidance to work into ' + rec.ActionElement + ': "' + clean + '"');
        result.next = { open: 'element:' + rec.ActionElement };
      } else if (rec.ActionType === 'journal') {
        result.next = { journal: clean };
      } else if (rec.ActionType === 'learn') {
        addGrowth(d, { userId: a.userId, kind: /⟨Skill⟩/.test(text) ? 'Skill' : 'Knowledge', title: clean, status: 'Planned', source: 'Congruence review', linkedElement: rec.TracesTo, silent: true });
        result.next = { growth: true };
      }
    }
    result.state = getState(d, a);
    return result;
  }

  /* ---------- nudges (pure) ---------- */
  /* ---------- the v1 score: how much of the first full design exists ---------- */
  function scoreV1(state) {
    var p = progress(state);
    var areas = Object.keys(chosenByArea(state)).length;
    var drafted = p.steps.filter(function (s) { return s.key !== 'exploration' && s.done; });
    var approved = drafted.filter(function (s) { return s.status === 'Approved'; }).length;
    // Exploration up to 10: a closed area is worth a third of it, and every lens explored on the way counts a little.
    var cb = chosenByArea(state);
    var lensWork = state.exploration.filter(function (r) { return !cb[r.Area] && r.LensStatus === 'Explored'; }).length;
    var explore = Math.min(10, Math.min(areas, 3) / 3 * 10 + lensWork * 0.5 + Math.min((state.insights || []).length, 6) * 0.25);
    // Each element: 9 for a draft and 1 more once approved. Version one is laid with nine drafts on a chosen belief: that is 100%.
    var pts = explore + drafted.length * 9 + approved;
    var complete = drafted.length === 9 && areas > 0;
    return { pct: complete ? 100 : Math.min(99, Math.round(pts)), areas: areas, drafted: drafted.length, approved: approved, complete: complete, lenses: lensWork };
  }

  /* ---------- badges: six paths, each in three tiers ---------- */
  var TIERS = ['Pebble', 'Stone', 'Cairn'];
  function isoWeek(t) { var d = new Date(t); if (isNaN(d)) return ''; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); var day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day); var y = d.getUTCFullYear(); return y + '-' + Math.ceil(((d - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7); }
  function facts(state) {
    var sc = scoreV1(state);
    var revisions = state.history.filter(function (h) { return Number(h.Version) > 1; });
    var revisedEls = {}; revisions.forEach(function (h) { revisedEls[h.Element] = 1; });
    var lr = latestReview(state);
    var weeks = {};
    (state.visits || []).concat(state.history.map(function (h) { return h.ChangedAt; }), state.journal.map(function (j) { return j.CreatedAt; })).forEach(function (t) { var w = isoWeek(t); if (w) weeks[w] = 1; });
    var goals = state.goals || [], exps = state.experiences || [];
    return {
      score: sc.pct, complete: sc.complete, areas: sc.areas,
      revisions: revisions.length, revisedElements: Object.keys(revisedEls).length,
      reviews: state.reviews.length, ratio: lr && Number(lr.Total) ? Number(lr.Traced) / Number(lr.Total) : 0,
      accepted: state.recs.filter(function (r) { return r.Status === 'Accepted'; }).length,
      tests: state.assessments.filter(function (r) { return r.Summary; }).length,
      journal: state.journal.filter(function (j) { return j.Entry; }).length,
      planted: goals.length + exps.length + state.growth.length,
      fulfilled: goals.filter(function (g) { return g.Status === 'Done'; }).length + exps.filter(function (x) { return x.Status === 'Done'; }).length,
      acquired: state.growth.filter(function (g) { return g.Status === 'Acquired'; }).length,
      lifeReflection: goals.some(function (g) { return g.Horizon === 'life' && parseJSON(g.Details, {}).become; }) ? 1 : 0,
      weeks: Object.keys(weeks).length
    };
  }
  // Each tier lists what it asks for: [fact, at least, how to say it].
  var BADGES = [
    { key: 'first', name: 'The First Design', blurb: 'Laying the first full version of your design, stone by stone.', tiers: [
      { key: 'first-stone', name: 'First Stone', needs: [['score', 1, 'Choose a belief or draft any element']] },
      { key: 'halfway-up', name: 'Halfway Up', needs: [['score', 50, 'Reach 50% of your v1 design']] },
      { key: 'version-one', name: 'Version One', needs: [['complete', 1, 'Draft all nine elements, on a foundation of at least one chosen belief']] }] },
    { key: 'living', name: 'The Living Design', blurb: 'Returning to the design and letting it change as you do.', tiers: [
      { key: 'second-draft', name: 'Second Draft', needs: [['revisions', 1, 'Revise any element']] },
      { key: 'remodeler', name: 'Remodeler', needs: [['revisions', 5, 'Make five revisions'], ['revisedElements', 3, 'across three elements']] },
      { key: 'never-finished', name: 'Never Finished', needs: [['revisions', 15, 'Make fifteen revisions'], ['reviews', 3, 'and run three congruence reviews']] }] },
    { key: 'awareness', name: 'Awareness', blurb: 'Seeing where your beliefs came from, and who you are becoming.', tiers: [
      { key: 'looking-in', name: 'Looking In', needs: [['areas', 1, 'Close one area of the Exploration']] },
      { key: 'deep-well', name: 'Deep Well', needs: [['areas', 3, 'Close three areas'], ['tests', 1, 'add a strengths or personality result'], ['journal', 5, 'and write five journal entries']] },
      { key: 'still-water', name: 'Still Water', needs: [['areas', 6, 'Close six areas'], ['tests', 3, 'add three results'], ['journal', 20, 'and write twenty journal entries']] }] },
    { key: 'expansion', name: 'Expansion', blurb: 'Growing past the edges: goals reached, experiences lived, skills gained.', tiers: [
      { key: 'first-sprout', name: 'First Sprout', needs: [['planted', 1, 'Add a goal, a life experience or something you\'re learning']] },
      { key: 'branching-out', name: 'Branching Out', needs: [['fulfilled', 1, 'Accomplish a goal or live an experience'], ['acquired', 3, 'and gain three skills or pieces of knowledge']] },
      { key: 'canopy', name: 'Canopy', needs: [['fulfilled', 5, 'Accomplish or live five'], ['acquired', 8, 'gain eight'], ['lifeReflection', 1, 'and write your life-long reflection']] }] },
    { key: 'congruence', name: 'Congruence', blurb: 'Why, How and What, sounding together.', tiers: [
      { key: 'first-reflection', name: 'First Reflection', needs: [['reviews', 1, 'Run a congruence review']] },
      { key: 'in-tune', name: 'In Tune', needs: [['accepted', 3, 'Take on three pieces of guidance'], ['ratio', 0.6, 'and trace 60% of your What to its Why']] },
      { key: 'whole-chord', name: 'Whole Chord', needs: [['reviews', 3, 'Run three reviews'], ['ratio', 0.85, 'and trace 85% of your What to its Why']] }] },
    { key: 'rhythm', name: 'Rhythm', blurb: 'Coming back to the practice, week after week.', tiers: [
      { key: 'returning', name: 'Returning', needs: [['weeks', 2, 'Spend time with your design in two different weeks']] },
      { key: 'steady', name: 'Steady', needs: [['weeks', 6, 'in six weeks']] },
      { key: 'tidal', name: 'Tidal', needs: [['weeks', 12, 'in twelve weeks']] }] }
  ];
  var BADGE_KEYS = {}; BADGES.forEach(function (c) { c.tiers.forEach(function (t) { BADGE_KEYS[t.key] = 1; }); });
  function badgeBoard(state) {
    var f = facts(state), kept = getPrefs(state.user).badges;
    var cats = BADGES.map(function (c) {
      var tiers = c.tiers.map(function (t, i) {
        var needs = t.needs.map(function (n) { var have = Number(f[n[0]]) || 0; return { fact: n[0], have: have, need: n[1], label: n[2], met: have >= n[1] }; });
        var met = needs.every(function (n) { return n.met; });
        return { key: t.key, name: t.name, tier: TIERS[i], level: i + 1, needs: needs, met: met, earned: met || !!kept[t.key], on: kept[t.key] || '' };
      });
      var level = 0; tiers.forEach(function (t) { if (t.earned && t.level === level + 1) level = t.level; });
      return { key: c.key, name: c.name, blurb: c.blurb, tiers: tiers, level: level, next: tiers[level] || null };
    });
    var fresh = []; cats.forEach(function (c) { c.tiers.forEach(function (t) { if (t.met && !kept[t.key]) fresh.push(t.key); }); });
    return { score: scoreV1(state), facts: f, categories: cats, fresh: fresh,
      earned: cats.reduce(function (n, c) { return n + c.tiers.filter(function (t) { return t.earned; }).length; }, 0), total: BADGES.length * 3 };
  }

  /* ---------- momentum: when the design has held still, a few easy ways back in ---------- */
  function latestTime(list) { var m = 0; list.forEach(function (t) { var v = new Date(t).getTime(); if (!isNaN(v) && v > m) m = v; }); return m; }
  function momentum(state, nowMs) {
    nowMs = nowMs || Date.now();
    var prefs = getPrefs(state.user);
    if (!prefs.nudges || !prefs.types.momentum) return null;
    var p = progress(state), sc = scoreV1(state);
    var joined = new Date(state.user.CreatedAt).getTime();
    var v1Moves = latestTime(state.history.map(function (h) { return h.ChangedAt; }).concat(state.chosen.map(function (c) { return c.ApprovedAt; }), state.exploration.map(function (r) { return r.UpdatedAt; })));
    var kind, last, days;
    if (!p.allDrafted) {
      if (!v1Moves) { days = isNaN(joined) ? 0 : (nowMs - joined) / 86400000; if (days < 2) return null; kind = 'not-started'; }
      else { days = (nowMs - v1Moves) / 86400000; if (days < 7) return null; kind = 'stalled'; }
    } else {
      last = latestTime(state.history.map(function (h) { return h.ChangedAt; }).concat(state.reviews.map(function (r) { return r.CreatedAt; }), state.recs.map(function (r) { return r.RespondedAt; })));
      days = (nowMs - last) / 86400000; if (days < 21) return null; kind = 'iteration';
    }
    var steps = [];
    var nx = p.next;
    if (kind !== 'iteration' && nx) steps.push(nx.key === 'exploration'
      ? { label: 'Explore one area of belief, one lens at a time', go: 'begin', time: 'about 10 minutes' }
      : { label: 'Answer one question about your ' + nx.name, go: 'element:' + nx.key, time: 'about 5 minutes' });
    if (kind === 'iteration') {
      var lr = latestReview(state);
      if (!lr || daysSince(lr.CreatedAt, nowMs) > 30) steps.push({ label: 'Run a congruence review and see what has drifted', go: 'iterate', time: 'about 5 minutes' });
      var byEl = {}; state.design.forEach(function (r) { byEl[r.Element] = r.UpdatedAt; });
      var oldest = ELEMENTS.slice().sort(function (a, b) { return new Date(byEl[a.element] || 0) - new Date(byEl[b.element] || 0); })[0];
      steps.push({ label: 'Reread your ' + oldest.element + '. Does it still hold?', go: 'element:' + oldest.element, time: 'about 5 minutes' });
    }
    var openC = state.commitments.filter(function (c) { return c.Status === 'Open'; }).slice(-1)[0];
    if (openC) steps.push({ label: 'Close the loop on "' + clip(openC.Commitment, 60) + '"', go: 'journey', time: 'a minute' });
    if (!state.assessments.some(function (r) { return r.Summary; })) steps.push({ label: 'Add a strengths or personality result you already have', go: 'inputs:tests', time: 'a few minutes' });
    else if (!(state.goals || []).some(function (g) { return g.Status === 'Open'; })) steps.push({ label: 'Set one goal for the next 30 to 90 days', go: 'inputs:goals', time: 'a few minutes' });
    steps.push({ label: 'Write one honest line in your journal', go: 'inputs:journal', time: 'a minute' });
    var say = kind === 'not-started' ? 'Every design begins with a single stone. Here are a few easy ways to set the first one:'
      : kind === 'stalled' ? 'It\'s been ' + Math.floor(days) + ' days since your design last moved, and that\'s all right. A few small ways back in:'
      : 'Your design has held still for ' + Math.floor(days) + ' days. A living design likes a little tending. A few light ways to stir it:';
    return { kind: kind, days: Math.floor(days), say: say, steps: steps.slice(0, 3), score: sc.pct };
  }

  function daysSince(iso, nowMs) { var t = new Date(iso).getTime(); return isNaN(t) ? 9999 : (nowMs - t) / 86400000; }
  function computeNudges(state, nowMs) {
    nowMs = nowMs || Date.now();
    var prefs = getPrefs(state.user);
    if (!prefs.nudges) return [];
    var p = progress(state), out = [];
    var on = function (k) { return prefs.types[k]; };
    var lastJournal = state.journal[state.journal.length - 1];
    var age = daysSince(state.user.CreatedAt, nowMs);
    if (on('recommendations')) {
      var open = state.recs.filter(function (r) { return r.Status === 'New'; });
      if (open.length) out.push({ type: 'recommendations', text: open.length + ' piece' + (open.length === 1 ? '' : 's') + ' of guidance waiting for your yes, no or own version.', action: 'iterate', cta: 'Review guidance' });
    }
    if (on('review') && p.allDrafted) {
      var lr = latestReview(state);
      if (!lr) out.push({ type: 'review', text: 'Your v1 design is complete. Time for its first congruence review.', action: 'iterate', cta: 'Run a review' });
      else if (daysSince(lr.CreatedAt, nowMs) > 14) out.push({ type: 'review', text: 'It has been ' + Math.floor(daysSince(lr.CreatedAt, nowMs)) + ' days since your last congruence review.', action: 'iterate', cta: 'Run a review' });
      var whyTimes = state.history.filter(function (h) { var e = elementDef(h.Element); return e && e.layer === 'Why'; }).map(function (h) { return new Date(h.ChangedAt).getTime(); });
      var lastWhy = whyTimes.length ? Math.max.apply(null, whyTimes) : 0;
      if (lastWhy && (nowMs - lastWhy) / 86400000 > 90) out.push({ type: 'review', text: 'A season has passed since your Why last changed. Does it still hold?', action: 'design', cta: 'Revisit your Why' });
    }
    if (on('reflection') && age > 2 && (!lastJournal || daysSince(lastJournal.CreatedAt, nowMs) > 7)) {
      out.push({ type: 'reflection', text: lastJournal ? 'A week since your last journal entry. A few lines is plenty.' : 'Try the journal: a few honest lines between sessions give Maia more to work with.', action: 'journal', cta: 'Write' });
    }
    if (on('commitments')) {
      var stale = state.commitments.filter(function (c) { return c.Status === 'Open' && daysSince(c.CreatedAt, nowMs) > 7; });
      if (stale.length) out.push({ type: 'commitments', text: 'Did you get to "' + clip(stale[0].Commitment, 70) + '"?', action: 'journey', cta: 'Update' });
    }
    if (on('inputs')) {
      var have = state.assessments.filter(function (r) { return r.Summary; }).length;
      if (p.whatOpen && !have) out.push({ type: 'inputs', text: 'Your design has reached the What. Strengths results will sharpen Resources and Maia\'s suggestions.', action: 'tests', cta: 'Add results' });
      else if (p.allDrafted && !state.growth.length) out.push({ type: 'inputs', text: 'Log something you\'ve learned or a skill you\'re building. It feeds Resources and future suggestions.', action: 'growth', cta: 'Log it' });
    }
    return out;
  }

  /* ---------- context for the coach ---------- */
  function inputsBlock(state) {
    var L = [];
    var tests = state.assessments.filter(function (r) { return r.Summary; });
    var growth = state.growth.filter(function (g) { return g.Title; });
    var journal = state.journal.filter(function (j) { return j.Entry && truthy(j.CoachCanRead); }).slice(-3);
    var accepted = state.recs.filter(function (r) { return r.Status === 'Accepted'; }).slice(-6);
    var declined = state.recs.filter(function (r) { return r.Status === 'Declined'; }).slice(-4);
    var lr = latestReview(state);
    var goals = (state.goals || []), exps = (state.experiences || []);
    if (!(tests.length || growth.length || journal.length || accepted.length || declined.length || lr || goals.length || exps.length)) return '';
    L.push('## Their Inputs (aids to guidance; the framework stays at the core. Never let a test result define the person; their own words lead.)');
    L.push('Coach with these actively. When one bears on the moment, name it specifically (a result, a goal and its obstacle, an experience they hope for, a journal theme, a skill) and ask how it connects. Notice where an input and the design pull against each other, and where an input is evidence for something they have not yet said. Weave them in; do not list them back.');
    if (tests.length) { L.push('Strengths & personality results (self-reported):'); tests.forEach(function (r) { var t = testDef(r.Test); L.push('- ' + (t ? t.name : r.Test) + ': ' + r.Summary + (r.Notes ? ' — their note: "' + clip(r.Notes, 160) + '"' : '')); }); }
    if (growth.length) { L.push('Learning & skills log:'); growth.slice(-10).forEach(function (g) { L.push('- ' + g.Kind + (g.Status === 'Planned' ? ' (planned)' : '') + ': ' + clip(g.Title, 120) + (g.Detail ? ' — ' + clip(g.Detail, 160) : '')); }); }
    var openG = goals.filter(function (g) { return g.Status === 'Open'; }), doneG = goals.filter(function (g) { return g.Status === 'Done'; });
    if (openG.length) { L.push('Goals they hold (their own words):'); openG.slice(-12).forEach(function (g) { L.push(goalLine(g)); }); }
    if (doneG.length) { L.push('Goals they accomplished:'); doneG.slice(-5).forEach(function (g) { L.push('- ' + clip(g.Title, 120) + ' (' + g.CompletedOn + ')' + (g.Learned ? ' — what they learned: "' + clip(g.Learned, 240) + '"' : '')); }); }
    var openX = exps.filter(function (x) { return x.Status === 'Open'; }), doneX = exps.filter(function (x) { return x.Status === 'Done'; });
    if (openX.length) { L.push('Life experiences they hope to have:'); openX.slice(-12).forEach(function (x) { L.push('- ' + clip(x.Title, 120) + (x.TargetWhen ? ' (' + clip(x.TargetWhen, 40) + ')' : '') + (x.Description ? ' — ' + clip(x.Description, 160) : '') + (x.Impediments ? '; in the way: ' + clip(x.Impediments, 120) : '')); }); }
    if (doneX.length) { L.push('Life experiences they have lived:'); doneX.slice(-6).forEach(function (x) { L.push('- ' + clip(x.Title, 120) + (x.Learned ? ' — what they learned: "' + clip(x.Learned, 240) + '"' : '')); }); }
    if (journal.length) { L.push('Recent journal entries they chose to share with you (refer to them gently; never quote at length):'); journal.forEach(function (j) { L.push('- ' + String(j.CreatedAt).slice(0, 10) + (j.Prompt ? ' [prompt: ' + clip(j.Prompt, 100) + ']' : '') + ': ' + clip(j.Entry, 500)); }); }
    if (accepted.length) { L.push('Guidance they accepted (now part of their inputs):'); accepted.forEach(function (r) { L.push('- ' + r.Layer + ' · ' + clip(r.Title, 100) + (r.ActionText ? ': ' + clip(r.ActionText.replace(' ⟨Skill⟩', ''), 160) : '') + (r.UserNote === 'Adapted' ? ' (adapted in their words)' : '')); }); }
    if (declined.length) { L.push('Guidance they declined:'); declined.forEach(function (r) { L.push('- ' + clip(r.Title, 100) + (r.UserNote ? ' — reason: ' + clip(r.UserNote, 140) : '')); }); }
    if (lr) L.push('Latest congruence review (' + String(lr.CreatedAt).slice(0, 10) + '): ' + lr.Traced + ' of ' + lr.Total + ' What items trace clearly to the How and Why. ' + clip(lr.Summary, 400));
    return L.join('\n');
  }

  function iterateFocus(state) {
    var open = state.recs.filter(function (r) { return r.Status === 'New'; });
    return [
      'FOCUS: Life Design Iteration. The person has formulated a v1 design; the work now is continual iteration toward greater congruence of Why, How and What.',
      'Act as an objective evaluator of congruence: provocative, challenging and guiding, never shaming. Honor the depth gradient: the Why changes rarely and deeply (provoke contemplation with questions; never supply beliefs), the How a little more often (challenge whether the What is accomplishing the Why through the How), the What lightest and most often (concrete suggestions from their strengths, resources, learning and skills, and communities that fit).',
      'Name the implications of drifting from the current design plainly, and let the person decide whether to change the design or the drift. Guidance they accept becomes a new input: they work it into the element, and it is saved only when they approve a new version.',
      open.length ? 'Cards still open: ' + open.map(function (r) { return r.Layer + ' · "' + clip(r.Title, 90) + '"'; }).join('; ') : ''
    ].filter(Boolean).join('\n');
  }

  var WRITES = { createUser: 1, updateUser: 1, saveElement: 1, startArea: 1, advanceLens: 1, reopenLens: 1, saveChosenBelief: 1, parkProblem: 1, updateProblem: 1, addCommitment: 1, updateCommitment: 1, startSession: 1,
    savePrefs: 1, saveAssessment: 1, clearAssessment: 1, addJournal: 1, updateJournal: 1, addGrowth: 1, updateGrowth: 1, respondRec: 1,
    saveGoal: 1, removeGoal: 1, saveExperience: 1, removeExperience: 1,
    chooseLenses: 1, pinInsight: 1, unpinInsight: 1, saveDecision: 1, updateDecision: 1, checkRipple: 1 };
  var ACTIONS = {
    getState: getState, getMessages: getMessages, createUser: createUser, updateUser: updateUser, saveElement: saveElement,
    startArea: startArea, advanceLens: advanceLens, reopenLens: reopenLens, saveChosenBelief: saveChosenBelief, parkProblem: parkProblem,
    updateProblem: updateProblem, addCommitment: addCommitment, updateCommitment: updateCommitment, startSession: startSession,
    savePrefs: savePrefs, saveAssessment: saveAssessment, clearAssessment: clearAssessment, addJournal: addJournal, updateJournal: updateJournal,
    addGrowth: addGrowth, updateGrowth: updateGrowth, respondRec: respondRec,
    saveGoal: saveGoal, removeGoal: removeGoal, saveExperience: saveExperience, removeExperience: removeExperience,
    chooseLenses: chooseLenses, pinInsight: pinInsight, unpinInsight: unpinInsight, saveDecision: saveDecision, updateDecision: updateDecision, checkRipple: checkRipple
  };

  return {
    FW: FW, STEPS: STEPS, ELEMENTS: ELEMENTS, ACTIONS: ACTIONS, WRITES: WRITES,
    uid: uid, now: now, truthy: truthy, elementDef: elementDef, areaDef: areaDef,
    progress: progress, areaState: areaState, allAreas: allAreas, chosenByArea: chosenByArea, designMap: designMap,
    coachPrepare: coachPrepare, coachRecord: coachRecord, contextBlock: contextBlock,
    TESTS: TESTS, testDef: testDef, summarizeAssessment: summarizeAssessment, validateAssessment: validateAssessment, parseJSON: parseJSON,
    NUDGE_TYPES: NUDGE_TYPES, getPrefs: getPrefs, computeNudges: computeNudges, latestReview: latestReview, homeContext: homeContext, whatsNew: whatsNew, RELEASES: RELEASES,
    scoreV1: scoreV1, badgeBoard: badgeBoard, BADGES: BADGES, TIERS: TIERS, momentum: momentum, partOfDay: partOfDay,
    HORIZONS: HORIZONS, EXPERIENCE_KINDS: EXPERIENCE_KINDS, PATHS: PATHS,
    ripples: ripples, openDecisions: openDecisions, daysLeft: daysLeft, INSIGHT_KINDS: INSIGHT_KINDS, normArea: normArea, ENTRIES: ENTRIES
  };
})();
