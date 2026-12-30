// Runs dist/apps-script/Code.gs against an in-memory mock of SpreadsheetApp + a fake Claude API.
const fs = require('fs'); const vm = require('vm'); const path = require('path');
const code = fs.readFileSync(path.join(__dirname, '../dist/apps-script/Code.gs'), 'utf8');
const fw = JSON.parse(fs.readFileSync(path.join(__dirname, '../framework.json'), 'utf8'));

function Sheet(name){ this.name=name; this.data=[]; }
Sheet.prototype.getLastRow=function(){ let n=this.data.length; while(n>0 && this.data[n-1].every(v=>v===''||v==null)) n--; return n; };
Sheet.prototype.getLastColumn=function(){ return (this.data[0]||[]).filter(v=>v!==''&&v!=null).length; };
Sheet.prototype.getMaxRows=function(){ return Math.max(1000,this.data.length); };
Sheet.prototype.setFrozenRows=function(){ return this; };
Sheet.prototype.getRange=function(r,c,nr,nc){ const s=this; nr=nr||1; nc=nc||1; const rg={
  getValues(){ const out=[]; for(let i=0;i<nr;i++){ const row=[]; for(let j=0;j<nc;j++){ const v=(s.data[r-1+i]||[])[c-1+j]; row.push(v===undefined?'':v);} out.push(row);} return out; },
  setValues(v){ v.forEach((row,i)=>{ while(s.data.length<r+i) s.data.push([]); row.forEach((x,j)=>{ s.data[r-1+i][c-1+j]=x; }); }); return rg; },
  setNumberFormat(){ return rg; }, setFontWeight(){ return rg; }, setFontColor(){ return rg; }, setBackground(){ return rg; } }; return rg; };
const sheets={};
const NEW_TABS=['Assessments','Journal','Growth','Recommendations','Reviews'];
Object.keys(fw.tables).filter(t=>!NEW_TABS.includes(t)).forEach(t=>{ const s=new Sheet(t); s.data.push(fw.tables[t].filter(c=>c!=='LensStatus'&&c!=='Prefs')); sheets[t]=s; });
const ss={ getSheetByName:n=>sheets[n]||null, insertSheet:n=>(sheets[n]=new Sheet(n)), getName:()=>'mock' };

let lastBody=null, calls=0;
const ctx = {
  SpreadsheetApp:{ openById:()=>ss, getActiveSpreadsheet:()=>ss },
  LockService:{ getScriptLock:()=>({ waitLock(){}, releaseLock(){} }) },
  PropertiesService:{ getScriptProperties:()=>({ getProperty:k=>k==='ANTHROPIC_API_KEY'?'sk-test':null }) },
  UrlFetchApp:{ fetch:(url,opt)=>{ calls++; lastBody=JSON.parse(opt.payload);
    const lastUser = lastBody.messages[lastBody.messages.length-1].content;
    let text = 'What do you notice when you sit with that? Take your time.';
    if (/congruence review/.test(lastUser)) text = 'Here is the review:\n```json\n'+JSON.stringify({summary:'Mostly congruent; Tuesdays drift from your Purpose.',
      trace:[{item:'Morning writing',element:'Key Activities',tracesTo:['Strategy','Purpose'],status:'traced',note:'core'},{item:'Email triage',element:'Key Activities',tracesTo:[],status:'untraced',note:'no link'},{item:'Coaching calls',element:'Key Activities',tracesTo:['Relationships'],status:'weak',note:'loose'}],
      orphans:[{element:'Vision',text:'thriving neighborhood',note:'nothing carries it out'}],
      cards:[{layer:'Why',kind:'contemplate',title:'What would make you proud at 80?',body:'Sit with it.',tracesTo:'Purpose',action:{type:'journal',text:'What would make you proud at 80?'}},
             {layer:'Why',kind:'contemplate',title:'EXTRA WHY (should be capped)',body:'x',tracesTo:'Vision',action:{type:'journal'}},
             {layer:'How',kind:'challenge',title:'Your no-list is missing email',body:'Email eats Tuesday.',tracesTo:'Purpose',action:{type:'revise',element:'Strategy',text:'Add email triage to the no-list'}},
             {layer:'What',kind:'suggest',title:'Learn facilitation',body:'Builds on Developer.',tracesTo:'Purpose',action:{type:'learn',kind:'Skill',text:'Group facilitation'}},
             {layer:'What',kind:'community',title:'Find a writers group',body:'Fellow travelers.',tracesTo:'Relationships',action:{type:'community'},search:'writers group near me'}]})+'\n```';
    else if (/TASK FOR THE APP/.test(lastUser)) text = /Belief:/.test(lastUser) ? 'Belief: Enough is a choice I make each day.\nWhy: Because chasing more kept me from noticing what I had.' : '- I am enough, and growing.\n- People are mostly doing their best.\n- The universe rewards curiosity.';
    return { getResponseCode:()=>200, getContentText:()=>JSON.stringify({ content:[{type:'text',text}] }) }; } },
  HtmlService:{}, Logger:{ log:console.log }, console
};
vm.createContext(ctx); vm.runInContext(code, ctx);
const api = (a, args) => { const r = ctx.api(a, args); if (r && r.error) throw new Error(a+': '+r.error); return r; };
const assert = (c, m) => { if(!c) throw new Error('ASSERT: '+m); console.log('  ✓', m); };

// 1. under-18 is refused
assert(ctx.api('createUser',{ name:'Kid', is18:false }).error, 'under-18 createUser is refused');
// 2. onboarding with a pressing problem
const u = api('createUser',{ name:'Nate', whatBrought:'Feeling scattered', hopedChange:'More intention', pressing:'Should I take the new role?', is18:true });
const userId = u.UserID; const s = api('startSession',{ userId }); const sessionId = s.SessionID;
let st = api('getState',{ userId });
assert(st.parked.length===1 && st.parked[0].Status==='Parked', 'pressing problem parked on onboarding');
// 3. a new design begins by choosing a way in
assert(ctx.LID.homeContext(st)==='start', 'a new design opens the Design page on choosing where to begin');
api('coach',{ userId, sessionId, context:'start', mode:'open' });
let sys1 = lastBody.system[1].text;
assert(/four ways in/.test(sys1) && /shorter route/.test(sys1) && /iterative design/.test(sys1) && /named something pressing/.test(sys1) && /Way in: not chosen yet/.test(sys1), 'the opening welcomes them, holds the pressing problem and offers four ways in, one starting from the decision');
assert(!ctx.LID.getPrefs(api('getState',{ userId }).user).premiseHeard, 'the welcome does not count as sharing the Exploration premise');
api('savePrefs',{ userId, prefs:{ entry:'why' } });
st = api('getState',{ userId });
assert(ctx.LID.homeContext(st)==='begin' && ctx.LID.progress(st).entry==='why', 'choosing the foundation opens the Exploration on the Design page');
api('coach',{ userId, sessionId, context:'begin', mode:'open' });
assert(/beginning of the Exploration, the deepest way/.test(lastBody.system[1].text) && /Success in Life, Career, Money/.test(lastBody.system[1].text), 'the Exploration opens with the premise and gentle first areas');
st = api('getState',{ userId });
assert(ctx.LID.getPrefs(st.user).premiseHeard && !ctx.LID.getPrefs(st.user).guideSeen, 'hearing the premise is remembered; the guide is still unseen');
api('savePrefs',{ userId, prefs:{ guideSeen:true } });
let pf = ctx.LID.getPrefs(api('getState',{ userId }).user);
assert(pf.guideSeen && pf.premiseHeard && pf.nudges, 'saving one preference keeps the others');
api('coach',{ userId, sessionId, context:'begin', mode:'open' });
assert(/heard the premise/.test(lastBody.system[1].text), 'the premise is not repeated on return');
// 4. exploration: open area, coach opens, answer, lens capture
api('startArea',{ userId, sessionId, area:'Money' });
assert(ctx.LID.homeContext(api('getState',{ userId }))==='explore:Money', 'the Design page follows the area just opened');
let r = api('coach',{ userId, sessionId, context:'explore:Money', mode:'open' });
assert(r.reply && r.reply.Role==='assistant', 'coach opens the Money area');
assert(/CURRENT Lens 1 of 7 · Father figure/.test(lastBody.system[1].text), 'context names the current lens (Father figure)');
assert(!/first area/.test(lastBody.system[1].text), 'the first area does not repeat the premise already shared');
assert(lastBody.system[0].cache_control && /Life in Design Coach/.test(lastBody.system[0].text), 'full guide sent as cached system block');
assert(/Should I take the new role/.test(lastBody.system[1].text), 'parked problem is in the coach context');
api('coach',{ userId, sessionId, context:'explore:Money', mode:'chat', message:'My dad saw money as security; never spend.' });
st = api('getState',{ userId });
assert(st.exploration.find(x=>x.Area==='Money' && x.LensOrder==='1').Response.includes('security'), 'reply captured under lens 1');
const adv=ctx.api('advanceLens',{ userId, sessionId, area:'Money' }); console.log(adv&&adv.error); assert(!adv.error, 'advance from lens 1');
api('advanceLens',{ userId, sessionId, area:'Money', skip:true }); // skip mother
for (let i=3;i<=7;i++){ api('coach',{ userId, sessionId, context:'explore:Money', mode:'chat', message:'Answer for lens '+i }); api('advanceLens',{ userId, sessionId, area:'Money' }); }
st = api('getState',{ userId });
const rows = st.exploration.filter(x=>x.Area==='Money');
assert(rows.length===7, 'seven lens rows for Money');
assert(rows.find(x=>x.LensOrder==='2').Skipped==='TRUE', 'mother lens recorded as skipped');
// A skipped lens can be taken up again later.
let as = ctx.LID.areaState(st, 'Money');
assert(as.complete && !as.current, 'with every lens explored or skipped, the area is ready to close');
st = api('reopenLens',{ userId, sessionId, area:'Money', lensOrder:2 });
as = ctx.LID.areaState(st, 'Money');
assert(as.current && as.current.order===2 && !as.complete && !as.lenses[1].skipped, 'returning to the skipped mother lens makes it the current lens again');
assert(/returned to the Mother figure lens/.test(api('getMessages',{ userId, context:'explore:Money' }).slice(-1)[0].Content), 'the conversation notes the return');
api('coach',{ userId, sessionId, context:'explore:Money', mode:'open' });
assert(/CURRENT Lens 2 of 7/.test(lastBody.system[1].text) && /skipped this lens earlier and have chosen to come back/.test(lastBody.system[1].text), 'Maia is told the person came back to a skipped lens');
assert(ctx.api('reopenLens',{ userId, sessionId, area:'Money', lensOrder:3 }).error, 'only a skipped lens can be reopened');
api('coach',{ userId, sessionId, context:'explore:Money', mode:'chat', message:'My mother kept a jar of coins for hard times.' });
st = api('advanceLens',{ userId, sessionId, area:'Money' });
as = ctx.LID.areaState(st, 'Money');
assert(as.complete && as.lenses[1].explored && /jar of coins/.test(as.lenses[1].response), 'once explored, the lens counts and the area is ready to close again');
r = api('coach',{ userId, sessionId, context:'explore:Money', mode:'open' });
assert(/All seven lenses are explored/.test(lastBody.system[1].text), 'coach told to invite closing the area');
r = api('coach',{ userId, sessionId, context:'explore:Money', mode:'draft' });
assert(r.draft && r.draft.belief.startsWith('Enough'), 'draft of chosen belief parsed');
api('saveChosenBelief',{ userId, sessionId, area:'Money', belief:r.draft.belief, why:r.draft.why });
st = api('getState',{ userId });
assert(ctx.LID.homeContext(st)==='begin', 'after one area the Design page invites the next');
api('coach',{ userId, sessionId, context:'begin', mode:'open' });
assert(/Areas closed so far: Money/.test(lastBody.system[1].text) && /Move on to Core Beliefs/.test(lastBody.system[1].text), 'the coach reflects closed areas and offers moving on');
api('savePrefs',{ userId, prefs:{ focus:'element:Core Beliefs' } });
assert(ctx.LID.homeContext(api('getState',{ userId }))==='element:Core Beliefs', 'choosing to move on opens Core Beliefs on the Design page');
// 5. Core Beliefs unlocked, capture + versioning
r = api('coach',{ userId, sessionId, context:'element:Core Beliefs', mode:'open' });
assert(/Synthesize from the chosen beliefs/.test(lastBody.system[1].text) && /Enough is a choice/.test(lastBody.system[1].text), 'Core Beliefs context carries chosen beliefs');
r = api('coach',{ userId, sessionId, context:'element:Core Beliefs', mode:'draft' });
assert(typeof r.draft==='string' && r.draft.includes('enough'), 'element draft returned for approval (not saved)');
st = api('getState',{ userId }); assert(st.design.length===0, 'nothing saved before approval');
api('saveElement',{ userId, sessionId, element:'Core Beliefs', statement:r.draft, status:'Draft' });
api('saveElement',{ userId, sessionId, element:'Core Beliefs', statement:r.draft+'\n- Love is a practice.', status:'Approved', changeNote:'Added love' });
st = api('getState',{ userId });
const cbRow = st.design.find(x=>x.Element==='Core Beliefs');
assert(cbRow.Version==='2' && cbRow.Status==='Approved', 'Core Beliefs at v2 Approved');
assert(st.history.filter(h=>h.Element==='Core Beliefs').length===2, 'both versions kept in ElementHistory');
assert(st.history[1].ChangeNote==='Added love', 'change note stored');
// 6. walk the rest of the stack
['Vision','Purpose','Governing Principles','Strategy','Relationships','Key Activities','Resources','Methods'].forEach(e=>api('saveElement',{ userId, sessionId, element:e, statement:e+' draft', status:'Draft' }));
r = api('coach',{ userId, sessionId, context:'element:Key Activities', mode:'chat', message:'My week is chaos.' });
assert(/weigh them against the design they have built/.test(lastBody.system[1].text) && /decision workspace at any time/.test(lastBody.system[1].text), 'pressing problems can be weighed against the design, and the What layer brings them back');
r = api('coach',{ userId, sessionId, context:'alignment', mode:'open' });
assert(/Alignment check/.test(lastBody.system[1].text), 'alignment context');
// 7. commitments, problems, sessions
api('addCommitment',{ userId, sessionId, text:'Write my no-list', focus:'Strategy', context:'element:Strategy' });
st = api('getState',{ userId });
const c = st.commitments[0]; assert(c.Status==='Open', 'commitment open');
api('updateCommitment',{ userId, commitmentId:c.CommitmentID, status:'Done' });
api('updateProblem',{ userId, problemId:st.parked[0].ProblemID, status:'Resolved' });
st = api('getState',{ userId });
assert(st.commitments[0].Status==='Done' && st.parked[0].Status==='Resolved', 'commitment done & problem resolved');
assert(sheets.Sessions.data[1][3] !== '', 'session end recorded');
// 8. model message shape
const msgs = lastBody.messages; let ok = msgs[0].role==='user' && msgs[msgs.length-1].role==='user';
for (let i=1;i<msgs.length;i++) if (msgs[i].role===msgs[i-1].role) ok=false;
assert(ok, 'messages alternate and start/end with user');
assert(!JSON.stringify(api('getState',{ userId })).includes('Watts'), 'client payload never carries the voice note');
assert(sheets.BeliefExploration.data[0].includes('LensStatus'), 'missing LensStatus column added to existing sheet');

console.log('\nPhase A');
assert(NEW_TABS.every(t=>sheets[t] && sheets[t].data[0][0]), 'new tabs created in an existing Sheet');
assert(sheets.Users.data[0].includes('Prefs'), 'Prefs column added to Users');
// assessments
assert(ctx.api('saveAssessment',{ userId, test:'clifton', values:{ top:['Learner','Strategic'] } }).error, 'CliftonStrengths needs at least 5');
api('saveAssessment',{ userId, test:'clifton', values:{ top:['Learner','Strategic','Ideation','Relator','Achiever'] }, takenOn:'2025-01-10' });
api('saveAssessment',{ userId, test:'mbti', values:{ pairs:[{pick:'I',pct:'62'},{pick:'N'},{pick:'F'},{pick:'J'}], identity:'A' } });
assert(ctx.api('saveAssessment',{ userId, test:'genius', values:{ buckets:{Wonder:'genius',Invention:'genius',Discernment:'genius'} } }).error, 'Working Genius enforces 2/2/2');
api('saveAssessment',{ userId, test:'genius', values:{ buckets:{Wonder:'genius',Invention:'genius',Discernment:'competency',Galvanizing:'competency',Enablement:'frustration',Tenacity:'frustration'} } });
api('saveAssessment',{ userId, test:'holland', values:{ code:['Social','Artistic','Investigative'] } });
api('saveAssessment',{ userId, test:'love', values:{ scores:{'Words of Affirmation':4,'Quality Time':9,'Receiving Gifts':1,'Acts of Service':8,'Physical Touch':8} } });
api('saveAssessment',{ userId, test:'clifton', values:{ top:['Learner','Strategic','Ideation','Relator','Achiever','Input'] } });
st = api('getState',{ userId });
const sum = k => st.assessments.find(a=>a.Test===k).Summary;
assert(st.assessments.filter(a=>a.Test==='clifton').length===1, 'saving a test again updates it in place');
assert(sum('clifton')==='Top 5: Learner, Strategic, Ideation, Relator, Achiever (mostly Strategic Thinking) · 6 ranked', 'Clifton summary: '+sum('clifton'));
assert(sum('mbti')==='INFJ-A (I 62%)', 'MBTI summary: '+sum('mbti'));
assert(sum('holland').startsWith('SAI'), 'Holland code: '+sum('holland'));
assert(sum('love').startsWith('Primary: Quality Time'), 'Love languages: '+sum('love'));
assert(/Genius: Wonder & Invention/.test(sum('genius')), 'Working Genius: '+sum('genius'));
// journal + growth
api('addJournal',{ userId, entry:'Tuesdays feel stolen by email.', prompt:'Where did your time go?' });
api('addJournal',{ userId, entry:'PRIVATE: not for the coach', coachCanRead:false });
api('addGrowth',{ userId, kind:'Skill', title:'Public speaking', detail:'Toastmasters', status:'Acquired' });
r = api('coach',{ userId, sessionId, context:'element:Resources', mode:'open' });
const sys = lastBody.system[1].text;
assert(/Learner, Strategic/.test(sys) && /INFJ-A/.test(sys), 'coach context carries test results');
assert(/Tuesdays feel stolen/.test(sys) && !/PRIVATE/.test(sys), 'coach sees shared journal entries only');
assert(/Public speaking/.test(sys), 'coach sees the growth log');
assert(/immodest, honest inventory/.test(sys), 'Resources focus uses strengths');
st = api('getState',{ userId });
const priv = st.journal.find(j=>/PRIVATE/.test(j.Entry));
api('updateJournal',{ userId, entryId:priv.EntryID, erase:true });
st = api('getState',{ userId });
assert(st.journal.length===1 && !JSON.stringify(sheets.Journal.data).includes('PRIVATE'), 'erasing a journal entry removes its text from the Sheet');
// review
const rv = api('coach',{ userId, sessionId, context:'iterate', mode:'review' });
assert(lastBody.max_tokens===8000, 'review uses the larger budget');
assert(rv.review && rv.review.Traced==='1' && rv.review.Total==='3', 'review stored with trace score 1/3');
st = api('getState',{ userId });
const recs = st.recs;
assert(recs.length===4, 'cards capped by depth gradient (Why ≤1): '+recs.length);
assert(recs.find(x=>x.Kind==='community').SearchQuery==='writers group near me', 'community card keeps its search phrase');
// accept revise -> note in element context
const howCard = recs.find(x=>x.Layer==='How');
const res = api('respondRec',{ userId, sessionId, recId:howCard.RecID, status:'Accepted', actionText:'Put email in a 30-minute window' });
assert(res.next && res.next.open==='element:Strategy', 'accepting a How card opens Strategy');
const notes = api('getMessages',{ userId, context:'element:Strategy' });
assert(/accepted guidance to work into Strategy: "Put email in a 30-minute window"/.test(notes[notes.length-1].Content), 'accepted guidance is noted in Strategy');
api('coach',{ userId, sessionId, context:'element:Strategy', mode:'open' });
assert(/accepted from a congruence review.*30-minute window.*adapted in their own words/.test(lastBody.system[1].text), 'accepted guidance becomes a new input in the Strategy coaching context');
// accept learn -> growth planned
api('respondRec',{ userId, sessionId, recId:recs.find(x=>x.ActionType==='learn').RecID, status:'Accepted' });
st = api('getState',{ userId });
assert(st.growth.some(g=>g.Title==='Group facilitation' && g.Status==='Planned' && g.Kind==='Skill'), 'accepting a learning card adds a planned skill');
// decline with reason
api('respondRec',{ userId, sessionId, recId:recs.find(x=>x.Kind==='community').RecID, status:'Declined', note:'Already in one' });
r = api('coach',{ userId, sessionId, context:'iterate', mode:'open' });
assert(/Already in one/.test(lastBody.system[1].text) && /30-minute window/.test(lastBody.system[1].text), 'accepted and declined guidance both feed the next conversation');
assert(/objective evaluator of congruence/.test(lastBody.system[1].text), 'iterate focus sets the evaluator role');
assert(ctx.LID.homeContext(api('getState',{ userId }))==='checkin', 'with all nine drafted, the Design page holds the check-in');
// what's new after an update, for people who were here before it
{
  const rel = [{ id:'2026-01-01', since:'2026-01-01T00:00:00Z', title:'Old', items:[{ key:'old', title:'Old', view:'you' }] },
               { id:'2026-11-11', since:'2026-11-11T19:00:00Z', title:'New rooms', items:[{ key:'goals', title:'Goals', view:'inputs', tab:'goals' }, { key:'open-path', title:'Path', view:'home', spot:'path' }] }];
  const before = { user:{ CreatedAt:'2026-10-02T09:00:00.000Z', Prefs:'' } };
  let wn = ctx.LID.whatsNew(before, rel);
  assert(wn.latest==='2026-11-11' && wn.unseen.map(r=>r.id).join()==='2026-11-11' && wn.items.map(i=>i.key).join()==='goals,open-path', 'someone who joined before an update is shown it, and only what came after they joined');
  const after = { user:{ CreatedAt:'2026-11-12T09:00:00.000Z', Prefs:'' } };
  assert(ctx.LID.whatsNew(after, rel).unseen.length===0 && ctx.LID.whatsNew(after, rel).items.length===0, 'someone who joined after it meets it as part of the app: no window, no marks');
  const v = api('createUser',{ name:'Vic', is18:true }).UserID;
  api('savePrefs',{ userId:v, prefs:{ seenRelease:'2026-11-11', explore:'goals' } });
  api('savePrefs',{ userId:v, prefs:{ explore:['goals','open-path'] } });
  const vp = ctx.LID.getPrefs(api('getState',{ userId:v }).user);
  assert(vp.seenRelease==='2026-11-11' && vp.explored.join()==='goals,open-path' && vp.nudges, 'the window is remembered once seen; visited things are remembered once each, without touching other settings');
  wn = ctx.LID.whatsNew({ user:Object.assign({}, before.user, { Prefs: JSON.stringify({ seenRelease:'2026-11-11', explored:['goals'] }) }) }, rel);
  assert(wn.unseen.length===0 && wn.items.map(i=>i.key).join()==='open-path', 'after the window, marks stay on what has not been visited yet');
  assert(ctx.LID.RELEASES.length>=1 && ctx.LID.RELEASES.every(r => r.items.every(i => i.key && i.view && i.title && i.body)), 'the shipped release notes are complete');
}
// Maia: the Today conversation, momentum, the v1 score and badges
{
  const day = 86400000, NOW = Date.parse('2026-11-23T16:00:00Z');
  const m = api('createUser',{ name:'Mo', is18:true }).UserID;
  api('savePrefs',{ userId:m, prefs:{ entry:'how' } });
  let ms = api('getState',{ userId:m });
  ms.user.CreatedAt = new Date(NOW - 10*day).toISOString();
  let mo = ctx.LID.momentum(ms, NOW);
  assert(mo && mo.kind==='not-started' && mo.steps.length===3 && mo.steps[0].go==='element:Governing Principles' && mo.steps.some(x => x.go==='inputs:tests'), 'with no progress after joining, Maia offers three easy, concrete steps, starting where they chose to begin');
  ms.user.CreatedAt = new Date(NOW - 1*day).toISOString();
  assert(ctx.LID.momentum(ms, NOW)===null, 'no nudge in the first days');
  api('saveElement',{ userId:m, element:'Governing Principles', statement:'I say the hard thing early', status:'Draft' });
  ms = api('getState',{ userId:m });
  assert(ctx.LID.momentum(ms, Date.now())===null && ctx.LID.momentum(ms, Date.now() + 9*day).kind==='stalled', 'recent progress keeps Maia quiet; a week and more of stillness brings a gentle nudge');
  api('savePrefs',{ userId:m, prefs:{ types:{ momentum:false } } });
  assert(ctx.LID.momentum(api('getState',{ userId:m }), Date.now() + 9*day)===null, 'the nudge can be turned off like the others');
  api('coach',{ userId:m, context:'today:20261123160000', mode:'chat', message:'Not sure where to start today' });
  const tsys = lastBody.system[1].text;
  assert(/What part of your design would you like to work on today\?/.test(tsys) && /\[\[open:TARGET\]\]/.test(tsys) && /Where they left off: Strategy/.test(tsys) && /Badges earned/.test(tsys), 'the Today conversation helps choose a focus, knows where they left off, and can hand off with a button');
  assert(/Maia/.test(lastBody.system[0].text), 'the coach knows its name is Maia');
  api('saveGoal',{ userId:m, horizon:'short', title:'Ship the essay', details:{ timeBound:'2027-01-15' }, impediments:'Perfectionism' });
  api('coach',{ userId:m, context:'element:Strategy', mode:'open' });
  assert(/Coach with these actively/.test(lastBody.system[1].text) && /Ship the essay/.test(lastBody.system[1].text) && /in the way: Perfectionism/.test(lastBody.system[1].text), 'Maia coaches with their Inputs actively, obstacles included');
  // score and badges
  let bb = ctx.LID.badgeBoard(api('getState',{ userId:m }));
  assert(bb.score.pct===9 && bb.score.drafted===1 && !bb.score.complete && bb.total===18 && bb.categories.length===6, 'the v1 score counts a drafted element as 9 of 100');
  assert(bb.fresh.indexOf('first-stone')>=0 && bb.categories[0].level===1 && bb.categories[0].next.key==='halfway-up', 'a first element earns First Stone, and the next stone is named');
  api('savePrefs',{ userId:m, prefs:{ award:['first-stone','not-a-badge'] } });
  const kept = ctx.LID.getPrefs(api('getState',{ userId:m }).user).badges;
  assert(kept['first-stone'] && !kept['not-a-badge'] && ctx.LID.badgeBoard(api('getState',{ userId:m })).fresh.indexOf('first-stone')<0, 'earned badges are kept with their day; unknown ones are refused');
  ['Core Beliefs','Vision','Purpose','Strategy','Relationships','Key Activities','Resources','Methods'].forEach(e => api('saveElement',{ userId:m, element:e, statement:e+' v1', status:'Approved' }));
  api('saveElement',{ userId:m, element:'Vision', statement:'Vision v2', status:'Approved', changeNote:'Bigger' });
  bb = ctx.LID.badgeBoard(api('getState',{ userId:m }));
  assert(bb.score.pct===89 && !bb.score.complete && bb.categories[0].level===2, 'nine elements without a chosen belief are not yet version one');
  assert(bb.categories[1].tiers[0].earned, 'a revision earns Second Draft');
  const ok3 = ctx.LID.badgeBoard(Object.assign({}, api('getState',{ userId:m }), { chosen:[{ Area:'Money', ChosenBelief:'Enough' }] }));
  assert(ok3.score.complete && ok3.score.pct===100 && ok3.categories[0].level===3, 'with a chosen belief beneath it, version one is complete, and the score says 100%');
}
// other ways in: the What and the How
{
  const w = api('createUser',{ name:'Wren', is18:true }).UserID;
  api('savePrefs',{ userId:w, prefs:{ entry:'what' } });
  let ws = api('getState',{ userId:w });
  assert(ctx.LID.homeContext(ws)==='element:Resources' && ctx.LID.progress(ws).whatOpen, 'beginning with the tangible opens Resources, and the What has arrived');
  api('coach',{ userId:w, context:'element:Resources', mode:'open' });
  const rs = lastBody.system[1].text;
  assert(/begin with what is tangible/.test(rs) && /Open Inputs/.test(rs) && /still have gaps \(Core Beliefs, Vision, Purpose, Governing Principles, Strategy, Relationships\)/.test(rs) && /provisional/.test(rs), 'the coach starts from what they already have, invites Inputs, and holds the draft as provisional');
  api('saveElement',{ userId:w, element:'Resources', statement:'Writing, listening, a quiet garage', status:'Draft' });
  api('saveElement',{ userId:w, element:'Vision', statement:'Neighbours who know each other', status:'Draft' });
  ws = api('getState',{ userId:w });
  assert(ctx.LID.progress(ws).next.key==='Key Activities' && ws.design.length===2, 'any element can be saved in any order; the suggestion follows the way in');
  api('savePrefs',{ userId:w, prefs:{ focus:'element:Governing Principles' } });
  ws = api('getState',{ userId:w });
  assert(ctx.LID.homeContext(ws)==='element:Governing Principles' && ws.user.CurrentFocus==='Governing Principles', 'a step chosen on the Design page takes the conversation there');
  api('saveElement',{ userId:w, element:'Governing Principles', statement:'I say the hard thing early', status:'Draft' });
  ws = api('getState',{ userId:w });
  assert(ctx.LID.getPrefs(ws.user).focus==='' && ctx.LID.homeContext(ws)==='element:Key Activities', 'once saved, the chosen step gives way to the next suggestion');

  const h = api('createUser',{ name:'Hal', is18:true }).UserID;
  api('savePrefs',{ userId:h, prefs:{ entry:'how' } });
  assert(ctx.LID.homeContext(api('getState',{ userId:h }))==='element:Governing Principles', 'beginning with the How opens Governing Principles');
  ['Governing Principles','Strategy','Relationships'].forEach(e => api('saveElement',{ userId:h, element:e, statement:e+' v1', status:'Draft' }));
  assert(ctx.LID.homeContext(api('getState',{ userId:h }))==='begin', 'after the How, the path leads down to the foundation');
  api('coach',{ userId:h, context:'begin', mode:'open' });
  assert(/after designing Governing Principles, Strategy, Relationships/.test(lastBody.system[1].text), 'arriving at the foundation later, the coach connects it to what was built');
}
// goals and life experiences
{
  const g = api('createUser',{ name:'Gia', is18:true }).UserID;
  let gs = api('saveGoal',{ userId:g, horizon:'short', title:'Run a 10k', details:{ specific:'Run 10k without stopping', measurable:'Race time', achievable:'Three runs a week', relevant:'Energy for my family', timeBound:'2027-01-31' }, impediments:'Dark mornings', actions:'Lay out shoes the night before', linkedElement:'Key Activities' });
  const goal = gs.goals[0];
  assert(goal.Horizon==='short' && JSON.parse(goal.Details).timeBound==='2027-01-31' && goal.LinkedElement==='Key Activities' && goal.Status==='Open', 'a SMART goal is saved with its five parts, obstacles and plan');
  gs = api('saveGoal',{ userId:g, goalId:goal.GoalID, horizon:'short', title:'Run a 10k', details:JSON.parse(goal.Details), done:true, learned:'Consistency beats intensity' });
  assert(gs.goals.length===1 && gs.goals[0].Status==='Done' && /^\d{4}-\d{2}-\d{2}$/.test(gs.goals[0].CompletedOn) && gs.goals[0].Learned==='Consistency beats intensity', 'completing a goal records the date and what was learned');
  gs = api('saveGoal',{ userId:g, horizon:'mid', title:'Launch the studio', details:{ keyResults:[{ text:'10 paying clients', progress:140 }, { text:'', progress:5 }], by:'2027-09-01' } });
  const okr = JSON.parse(gs.goals[1].Details);
  assert(okr.keyResults.length===1 && okr.keyResults[0].progress===100, 'an OKR keeps its key results, with progress held between 0 and 100');
  gs = api('saveGoal',{ userId:g, horizon:'life', details:{ place:'An empty beach at sunset', become:'Someone unhurried and kind' } });
  assert(gs.goals[2].Title==='Who I hope to become', 'a life-long reflection needs no title');
  assert(ctx.api('saveGoal',{ userId:g, horizon:'mid', title:'' }).error && ctx.api('saveGoal',{ userId:g, horizon:'decade', title:'x' }).error, 'an OKR needs its objective, and the horizon must be one of the four');
  gs = api('saveExperience',{ userId:g, title:'See the northern lights', category:'Nature', targetWhen:'Before I turn 50', impediments:'Cost', actions:'Save a little each month' });
  const xp = gs.experiences[0];
  gs = api('saveExperience',{ userId:g, experienceId:xp.ExperienceID, title:xp.Title, category:'Nature', done:true, completedOn:'2027-02-10', learned:'Awe needs patience' });
  assert(gs.experiences.length===1 && gs.experiences[0].CompletedOn==='2027-02-10' && gs.experiences[0].Learned==='Awe needs patience', 'a life experience is ledgered and fulfilled with what was learned');
  api('coach',{ userId:g, context:'element:Strategy', mode:'open' });
  const gsys = lastBody.system[1].text;
  assert(/Goals they hold/.test(gsys) && /Launch the studio/.test(gsys) && /Goals they accomplished:\n- Run a 10k/.test(gsys) && /Life experiences they have lived:\n- See the northern lights — what they learned: "Awe needs patience"/.test(gsys) && /show where they want their time and energy to go/.test(gsys), 'the coach sees goals and experiences, and brings them into Strategy');
  gs = api('removeGoal',{ userId:g, goalId:goal.GoalID });
  gs = api('removeExperience',{ userId:g, experienceId:xp.ExperienceID });
  assert(gs.goals.length===2 && gs.experiences.length===0, 'removed goals and experiences leave the lists');
}
// nudges
const NOW = Date.now() + 20*86400000;
let ng = ctx.LID.computeNudges(api('getState',{ userId }), NOW);
assert(ng.some(n=>n.type==='recommendations') && ng.some(n=>n.type==='review'), 'nudges: guidance waiting + review due after 14 days');
api('savePrefs',{ userId, prefs:{ types:{ review:false } } });
ng = ctx.LID.computeNudges(api('getState',{ userId }), NOW);
assert(!ng.some(n=>n.type==='review') && ng.length>0, 'a nudge type can be turned off');
api('savePrefs',{ userId, prefs:{ nudges:false } });
assert(ctx.LID.computeNudges(api('getState',{ userId }), NOW).length===0, 'all nudges can be turned off');
api('savePrefs',{ userId, prefs:{ nudges:true } });
// weekly email
let mails=[]; ctx.MailApp={ sendEmail:o=>mails.push(o) }; ctx.ScriptApp={ getService:()=>({ getUrl:()=>'https://script.google.com/x' }) };
api('updateUser',{ userId, patch:{ Email:'nate@example.com' } });
ctx.sendWeeklyNudges();
assert(mails.length===1 && /What would make you proud at 80/.test(mails[0].htmlBody), 'weekly email sent with the open Why question');
ctx.sendWeeklyNudges();
assert(mails.length===1, 'no second email within the same week');
api('savePrefs',{ userId, prefs:{ email:false, lastEmailAt:'' } }); ctx.sendWeeklyNudges();
assert(mails.length===1, 'email nudges can be turned off');
console.log('\nSheet rows:', Object.keys(sheets).map(t=>t+'='+(sheets[t].getLastRow()-1)).join(' '));
console.log('Claude calls:', calls);
