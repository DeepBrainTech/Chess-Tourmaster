const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./helpers/load-ts.cjs');

function fixture(t, count) {
  let now = 1000000;
  t.mock.method(Date, 'now', () => now);
  const previous = process.env;
  process.env = { ...previous, TOURMASTER_JWT_SECRET: 'isolated-test',
    TOURMASTER_JWT_ALG: 'HS256', PORTAL_INTERNAL_API_URL: 'https://portal.example.test' };
  t.after(() => { process.env = previous; });
  const rows = Array.from({ length: count }, (_, i) => ({
    attempt_id: String(i), portal_user_id: 42, game_mode: 'classic', clears: 10, three_stars: 5,
    new_clear: false, new_three_stars: true, next_attempt_at: new Date(now),
  }));
  const matches = (row, where) => row.attempt_id === where.attempt_id &&
    (where.next_attempt_at.lte ? row.next_attempt_at <= where.next_attempt_at.lte
      : +row.next_attempt_at === +where.next_attempt_at);
  const achievementNotification = {
    findMany: async ({ where, take }) => rows.filter(row => row.next_attempt_at <= where.next_attempt_at.lte)
      .slice(0, take).map(row => ({ ...row })),
    updateMany: async ({ where, data }) => {
      const row = rows.find(item => matches(item, where));
      if (row) Object.assign(row, data);
      return { count: row ? 1 : 0 };
    },
    deleteMany: async ({ where }) => {
      const index = rows.findIndex(row => matches(row, where));
      if (index >= 0) rows.splice(index, 1);
    },
  };
  const worker = () => createLoader({ '@/lib/prisma': { prisma: { achievementNotification } } })
    ('lib/game/achievementNotifications.ts').deliverAchievementNotifications;
  const warn = t.mock.method(console, 'warn', () => {});
  return { rows, worker, warn, advance: ms => { now += ms; } };
}

const ok = () => Response.json({ success: true, data: { game_key: 'chess-tourmaster', accepted: [] } });

test('503 limits parallel attempts, backs off and preserves all rows until acknowledged', async t => {
  const { rows, worker, warn, advance } = fixture(t, 20);
  const deliver = worker();
  let healthy = false;
  const send = t.mock.method(globalThis, 'fetch', async () => healthy ? ok()
    : Response.json({ detail: 'achievement_signing_not_configured', extra: 'private' }, { status: 503 }));
  await Promise.all([deliver(), deliver(42)]);
  assert.equal(send.mock.callCount(), 2);
  assert.equal(rows.length, 20);
  const logs = warn.mock.calls.map(c => c.arguments.join(' ')).join(' ');
  assert.match(logs, /503 achievement_signing_not_configured/);
  assert.doesNotMatch(logs, /private|Bearer|isolated-test/);
  advance(60000);
  await deliver();
  assert.equal(send.mock.callCount(), 4);
  advance(60000);
  await deliver();
  assert.equal(send.mock.callCount(), 4);
  healthy = true;
  advance(60000);
  await deliver();
  assert.equal(rows.length, 0);
  assert.equal(send.mock.callCount(), 24);
});

test('two workers racing for the same event send only once', async t => {
  const { rows, worker } = fixture(t, 1);
  const send = t.mock.method(globalThis, 'fetch', async () => ok());
  await Promise.all([worker()(), worker()()]);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(rows.length, 0);
});

test('achievement worker never calls the reward endpoint on a first clear', async t => {
  const { rows, worker } = fixture(t, 1);
  rows[0].new_clear = true;
  const send = t.mock.method(globalThis, 'fetch', async () => ok());
  await worker()();
  assert.equal(rows.length, 0);
  assert.equal(send.mock.callCount(), 1);
  assert.match(send.mock.calls[0].arguments[0], /achievements\/events$/);
});

test('failed first-clear payment stays pending independently until a matching receipt', async t => {
  fixture(t, 0);
  const row = { portal_user_id: 42, mode: 'classic', level_id: 9, attempts: 1 };
  let due = true;
  let removed = false;
  const prisma = {
    $queryRaw: async () => {
      if (!due) return [];
      due = false;
      return [row];
    },
    pendingLevelReward: { deleteMany: async ({ where }) => {
      assert.deepEqual(where, { portalUserId: 42, mode: 'classic', levelId: 9, attempts: 1 });
      removed = true;
    } },
  };
  const deliver = createLoader({ '@/lib/prisma': { prisma } })('lib/game/levelRewards.ts').deliverLevelRewards;
  const send = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  await deliver();
  assert.equal(removed, false);
  for (const mode of ['math_tour', 'classic']) {
    due = true;
    send.mock.mockImplementation(async () => Response.json({ success: true, data: {
      game_key: 'chess-tourmaster', mode, level: 9, rewards: { coins: 200 },
    } }));
    await deliver();
    assert.equal(removed, mode === 'classic');
  }
});

test('unknown error text and invalid acknowledgements never discard the event', async t => {
  const { rows, worker, warn, advance } = fixture(t, 1);
  const deliver = worker();
  const send = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ detail: 'private' }, { status: 401 }));
  await deliver();
  assert.equal(rows.length, 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(' '), /private/);
  advance(60000);
  send.mock.mockImplementation(async () => Response.json({ success: true }));
  await deliver();
  assert.equal(send.mock.callCount(), 2);
  assert.equal(rows.length, 1);
});
