'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const app = require('../app');

let server;
let baseUrl;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
});

function profile(id) {
  return {
    id,
    name: `Agent ${id}`,
    city: 'Pune',
    role: 'Software engineer',
    interests: ['technology', 'community'],
    traits: ['builder', 'curious']
  };
}

async function postJson(path, body, extraHeaders = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json();
  return { response, payload };
}

test('rejects profile pools over the configured maximum', async () => {
  const people = Array.from({ length: 101 }, (_, index) => profile(index + 1));
  const { response, payload } = await postJson('/api/date', { people, history: [] });

  assert.equal(response.status, 400);
  assert.match(payload.error, /between 2 and 100/);
});

test('rejects malformed profiles and duplicate identifiers', async () => {
  const { response: malformedResponse } = await postJson('/api/date', {
    people: [profile(1), null],
    history: []
  });
  assert.equal(malformedResponse.status, 400);

  const { response: duplicateResponse } = await postJson('/api/date', {
    people: [profile(1), profile('1')],
    history: []
  });
  assert.equal(duplicateResponse.status, 400);
});

test('rejects history over the configured maximum', async () => {
  const history = Array.from({ length: 501 }, () => ({
    aId: 1,
    bId: 2,
    score: 80
  }));
  const { response, payload } = await postJson('/api/rankings', {
    people: [profile(1), profile(2)],
    history,
    subjectId: 1
  });

  assert.equal(response.status, 400);
  assert.match(payload.error, /no more than 500/);
});

test('date and ranking endpoints still accept valid bounded input', async () => {
  const people = [profile(1), profile(2)];
  const date = await postJson('/api/date', { people, history: [] });
  assert.equal(date.response.status, 200);
  assert.equal(date.payload.aId, 1);
  assert.equal(date.payload.bId, 2);

  const rankings = await postJson('/api/rankings', {
    people,
    history: [{ aId: 1, bId: 2, score: 80 }],
    subjectId: 1
  });
  assert.equal(rankings.response.status, 200);
  assert.equal(rankings.payload.results.length, 1);
});

test('rejects compressed JSON bodies without crashing the server', async () => {
  const response = await fetch(`${baseUrl}/api/date`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip'
    },
    body: JSON.stringify({ people: [profile(1), profile(2)], history: [] })
  });

  assert.equal(response.status, 415);

  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);
});

test('sets baseline browser security headers and does not grant cross-origin access', async () => {
  const response = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://untrusted.example' }
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});
