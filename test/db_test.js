// Checks supabase/schema.sql in a real Postgres engine: own-rows isolation, the sign-up switch, account deletion, grants and the snapshot.
'use strict';
const fs = require('fs');
const path = require('path');
const { freshDb, asUser } = require('./pg_stub');

const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); console.log('  ✓', m); };
async function fails(p) { try { await p; return null; } catch (e) { return e.message; } }

(async () => {
  console.log('Database');
  const db = await freshDb();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8'));
  ok(true, 'schema runs, and runs again without errors');

  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  await db.query(`insert into auth.users (id, email) values ($1, 'nate@example.com'), ($2, 'friend@example.com')`, [A, B]);
  ok(true, 'anyone can sign up while sign-up is open');
  await db.exec(`update public.signup_settings set invite_only = true`);
  const C = '33333333-3333-4333-8333-333333333333';
  let e = await fails(db.query(`insert into auth.users (id, email) values ($1, 'stranger@example.com')`, [C]));
  ok(e && /not taking new sign-ups/.test(e), 'with invite_only on, sign-up without an invite is refused');
  await db.exec(`insert into public.invites (email) values ('Stranger@Example.com')`);
  await db.query(`insert into auth.users (id, email) values ($1, 'stranger@example.com')`, [C]);
  ok(true, 'with invite_only on, invited emails can still sign up (case-insensitive)');
  await db.exec(`update public.signup_settings set invite_only = false`);
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'schema.sql'), 'utf8'));
  ok(!(await db.query(`select invite_only from public.signup_settings`)).rows[0].invite_only, 're-running the schema keeps the sign-up setting as it is');

  await asUser(db, A, (tx) => tx.query(`insert into public.profiles (name) values ('Nate')`));
  const own = await asUser(db, A, (tx) => tx.query(`select user_id from public.profiles`));
  ok(own.rows.length === 1 && own.rows[0].user_id === A, 'a new row defaults to the signed-in user');
  e = await fails(asUser(db, A, (tx) => tx.query(`insert into public.journal_entries (entry_id, user_id, entry) values (gen_random_uuid(), $1, 'x')`, [B])));
  ok(e && /row-level security/.test(e), "nobody can write a row into someone else's design");

  await asUser(db, B, (tx) => tx.query(`insert into public.journal_entries (entry_id, entry) values (gen_random_uuid(), 'private thoughts')`));
  await asUser(db, B, (tx) => tx.query(`insert into public.messages (message_id, context, role, content) values (gen_random_uuid(), 'explore:Money', 'user', 'hi')`));
  const seen = await asUser(db, A, (tx) => tx.query(`select count(*)::int n from public.journal_entries`));
  ok(seen.rows[0].n === 0, "one person cannot read another's journal");
  const upd = await asUser(db, A, (tx) => tx.query(`update public.journal_entries set entry = 'gotcha' returning *`));
  ok(upd.rows.length === 0, "one person cannot change another's rows");

  e = await fails(asUser(db, null, (tx) => tx.query(`select * from public.profiles`)));
  ok(e && /permission denied/.test(e), 'anonymous visitors cannot read any table');
  e = await fails(asUser(db, A, (tx) => tx.query(`select * from public.invites`)));
  ok(e && /permission denied/.test(e), 'signed-in people cannot read the invite list');
  e = await fails(asUser(db, A, (tx) => tx.query(`delete from public.profiles`)));
  ok(e && /permission denied/.test(e), 'rows cannot be deleted through the app');

  await asUser(db, A, (tx) => tx.query(`insert into public.messages (message_id, context, role, content) values (gen_random_uuid(), 'explore:Money', 'user', 'first'), (gen_random_uuid(), 'explore:Money', 'assistant', 'second'), (gen_random_uuid(), 'element:Vision', 'user', 'other')`));
  const snap = (await asUser(db, A, (tx) => tx.query(`select public.my_snapshot('explore:Money') s`))).rows[0].s;
  ok(snap.profiles.length === 1 && snap.journal_entries.length === 0, "the snapshot holds only the caller's rows");
  const here = snap.messages.filter((m) => m.context === 'explore:Money');
  ok(here.length === 2 && here[0].content === 'first' && here[1].content === 'second', 'the snapshot holds the whole conversation asked for, in order');
  ok(snap.messages.some((m) => m.context === 'element:Vision' && m.content === 'other'), 'and the latest words from other conversations, so Maia remembers across them');
  await asUser(db, A, (tx) => tx.query(`insert into public.messages (message_id, context, role, content) select gen_random_uuid(), 'element:Purpose', 'user', 'old ' || g from generate_series(1, 40) g`));
  await asUser(db, A, (tx) => tx.query(`insert into public.messages (message_id, context, role, content) values (gen_random_uuid(), 'element:Purpose', 'user', '[note] app text')`));
  const snap2 = (await asUser(db, A, (tx) => tx.query(`select public.my_snapshot('explore:Money') s`))).rows[0].s;
  const others = snap2.messages.filter((m) => m.context !== 'explore:Money');
  ok(others.length === 24 && others[others.length - 1].content === 'old 40' && !others.some((m) => /^\[note\]/.test(m.content)), 'from other conversations: only the latest 24, without the app\'s notes');
  ok(!('seq' in snap.messages[0]) && !('inserted_at' in snap.messages[0]), 'internal columns stay out of the snapshot');
  e = await fails(asUser(db, null, (tx) => tx.query(`select public.my_snapshot('')`)));
  ok(e && /permission denied/.test(e), 'anonymous visitors cannot call the snapshot');

  e = await fails(asUser(db, null, (tx) => tx.query(`select public.delete_my_account()`)));
  ok(e && /permission denied/.test(e), 'anonymous visitors cannot call account deletion');
  e = await fails(asUser(db, A, (tx) => tx.query(`select * from public.signup_settings`)));
  ok(e && /permission denied/.test(e), 'signed-in people cannot read or change the sign-up setting');
  await asUser(db, B, (tx) => tx.query(`select public.delete_my_account()`));
  const gone = await db.query(`select count(*)::int n from public.journal_entries`);
  const left = await db.query(`select id from auth.users order by email`);
  ok(gone.rows[0].n === 0, "deleting your account from the app deletes your design");
  ok(left.rows.length === 2 && !left.rows.some((r) => r.id === B), 'deleting your account removes only your own sign-in');
  const keep = (await asUser(db, A, (tx) => tx.query(`select count(*)::int n from public.profiles`))).rows[0].n;
  ok(keep === 1, "someone else's design is untouched");
  console.log('database checks passed');
})().catch((e) => { console.error(e.message); process.exit(1); });
