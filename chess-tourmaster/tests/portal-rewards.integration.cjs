// Run via Main_Page/backend/api/tests/game_rewards_stack.py with a disposable database.
const assert = require('node:assert/strict');
const http = require('node:http');
const next = require('next/server');
const { PrismaClient } = require('@prisma/client');
const { createLoader } = require('./helpers/load-ts.cjs');

async function main() {
  const { DATABASE_URL, PORTAL_INTERNAL_API_URL, TEST_GAME_TOKEN, PORT } = process.env;
  assert.match(DATABASE_URL, /^postgresql:\/\/postgres:[a-f0-9]+@127\.0\.0\.1:\d+\/knightours_test$/);
  assert.match(PORTAL_INTERNAL_API_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.ok(TEST_GAME_TOKEN);
  const prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } });
  const callbacks = [];
  const load = createLoader({
    '@/lib/prisma': { prisma },
    'next/server': { ...next, after: callback => callbacks.push(callback) },
  });
  const { getFixedLevelConfig } = load('lib/game/levelCatalog.ts');
  const start = load('app/api/game/attempt/route.ts').POST;
  const save = load('app/api/progress/save/route.ts').POST;
  const stats = load('app/api/levels/stats/route.ts').GET;
  const base = 'http://127.0.0.1:' + PORT;
  async function post(handler, path, body) {
    const res = await handler(new next.NextRequest(base + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + TEST_GAME_TOKEN, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }));
    const result = await res.json();
    assert.equal(res.status, 200, path + ' ' + res.status + ' ' + result.code);
    for (const callback of callbacks.splice(0)) await callback();
    return result.data;
  }

  const progress = load('app/api/progress/load/route.ts').GET;
  for (const mode of ['classic', 'math_tour']) {
    const response = await progress(new next.NextRequest(base + '/api/progress/load?game_mode=' + mode,
      { headers: { authorization: 'Bearer ' + TEST_GAME_TOKEN } }));
    const { data } = await response.json();
    assert.deepEqual([data.hint_count, data.undo_count], [3, 2]);
  }
  for (const game_mode of ['classic', 'math_tour']) {
    for (let level = 1; level <= 10; level++) {
      const { attempt_id } = await post(start, '/api/game/attempt', { action: 'start', level, game_mode });
      const body = { attempt_id, moves: getFixedLevelConfig(level, game_mode).solution };
      for (let submission = 0; submission < 2; submission++) {
        const result = await post(save, '/api/progress/save', body);
        assert.equal(result.hint_count, 3);
        assert.equal(result.undo_count, 2);
        assert.equal(result.stars, 3, game_mode + ' level ' + level);
      }
    }
  }
  assert.equal(await prisma.achievementNotification.count(), 0);
  assert.equal(await prisma.pendingLevelReward.count(), 0);
  load('lib/game/levelRewards.ts').startLevelRewardRetry();
  console.log('Knightours: 20 clears, 20 retries, inventory unchanged at 3 hints and 2 undos');
  // Expose the real stats handler while the portal checks signed readback.
  http.createServer(async (req, res) => {
    if (req.url === '/ready') return res.end('ok');
    const response = await stats(new next.NextRequest(base + req.url, { headers: req.headers }));
    res.writeHead(response.status, { 'content-type': 'application/json' });
    res.end(await response.text());
  }).listen(Number(PORT), '127.0.0.1');
}

main().catch(error => {
  console.error(error instanceof assert.AssertionError ? error.message : error.name + ' at ' + error.stack.split('\n').find(line => line.includes(__filename)));
  process.exit(1);
});
