'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  validatePublicProfileUrl,
  fetchPublicProfile,
  MAX_PROFILE_HTML_BYTES
} = require('../profile-security');

test('accepts canonical HTTPS profile hosts only', () => {
  assert.equal(
    validatePublicProfileUrl('https://www.linkedin.com/in/example', 'linkedin').hostname,
    'www.linkedin.com'
  );
  assert.equal(
    validatePublicProfileUrl('https://www.instagram.com/example', 'instagram').hostname,
    'www.instagram.com'
  );
});

test('rejects suffix-domain spoofing and non-approved hosts', () => {
  assert.equal(validatePublicProfileUrl('https://evil-linkedin.com/in/example', 'linkedin'), null);
  assert.equal(validatePublicProfileUrl('https://notlinkedin.com/in/example', 'linkedin'), null);
  assert.equal(validatePublicProfileUrl('https://instagram.com.attacker.test/example', 'instagram'), null);
  assert.equal(validatePublicProfileUrl('https://127.0.0.1/example', 'linkedin'), null);
});

test('rejects HTTP, credentials, ports and unsupported providers', () => {
  assert.equal(validatePublicProfileUrl('http://www.linkedin.com/in/example', 'linkedin'), null);
  assert.equal(validatePublicProfileUrl('https://user@www.linkedin.com/in/example', 'linkedin'), null);
  assert.equal(validatePublicProfileUrl('https://www.linkedin.com:8443/in/example', 'linkedin'), null);
  assert.equal(validatePublicProfileUrl('https://www.linkedin.com/in/example', 'other'), null);
});

test('rejects overlong URL input', () => {
  assert.equal(validatePublicProfileUrl('https://www.linkedin.com/' + 'a'.repeat(2100), 'linkedin'), null);
});

test('uses redirect:error, a timeout, and an HTML accept header', async () => {
  let receivedOptions;
  const fakeFetch = async (_url, options) => {
    receivedOptions = options;
    return new Response('<title>Example</title>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' }
    });
  };

  const html = await fetchPublicProfile(
    validatePublicProfileUrl('https://www.linkedin.com/in/example', 'linkedin'),
    fakeFetch
  );

  assert.equal(html, '<title>Example</title>');
  assert.equal(receivedOptions.redirect, 'error');
  assert.ok(receivedOptions.signal instanceof AbortSignal);
  assert.equal(receivedOptions.headers.Accept, 'text/html');
});

test('rejects non-HTML profile responses', async () => {
  const fakeFetch = async () => new Response('{"ok":true}', {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });

  await assert.rejects(
    fetchPublicProfile(
      validatePublicProfileUrl('https://www.instagram.com/example', 'instagram'),
      fakeFetch
    ),
    /did not return HTML/
  );
});

test('rejects profile bodies larger than the configured limit', async () => {
  const fakeFetch = async () => new Response('x'.repeat(MAX_PROFILE_HTML_BYTES + 1), {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });

  await assert.rejects(
    fetchPublicProfile(
      validatePublicProfileUrl('https://www.linkedin.com/in/example', 'linkedin'),
      fakeFetch
    ),
    /exceeds the allowed size/
  );
});

test('does not follow a redirect to a loopback service', async (t) => {
  let internalHits = 0;
  const internalServer = http.createServer((_req, res) => {
    internalHits += 1;
    res.end('synthetic internal-only test data');
  });
  await new Promise(resolve => internalServer.listen(0, '127.0.0.1', resolve));
  t.after(() => internalServer.close());

  const internalPort = internalServer.address().port;
  const redirectServer = http.createServer((_req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${internalPort}/private-test` });
    res.end();
  });
  await new Promise(resolve => redirectServer.listen(0, '127.0.0.1', resolve));
  t.after(() => redirectServer.close());

  const redirectPort = redirectServer.address().port;
  await assert.rejects(
    fetchPublicProfile(new URL(`http://127.0.0.1:${redirectPort}/redirect`)),
    /redirect|fetch/i
  );
  assert.equal(internalHits, 0);
});
