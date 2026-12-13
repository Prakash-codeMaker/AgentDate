'use strict';

const ALLOWED_PROFILE_HOSTS = Object.freeze({
  linkedin: new Set(['linkedin.com', 'www.linkedin.com']),
  instagram: new Set(['instagram.com', 'www.instagram.com'])
});

const MAX_PROFILE_URL_LENGTH = 2048;
const MAX_PROFILE_HTML_BYTES = 1024 * 1024;
const PROFILE_FETCH_TIMEOUT_MS = 8000;

function validatePublicProfileUrl(value, platform) {
  const allowedHosts = ALLOWED_PROFILE_HOSTS[platform];
  if (!allowedHosts || typeof value !== 'string') return null;

  const candidate = value.trim();
  if (!candidate || candidate.length > MAX_PROFILE_URL_LENGTH) return null;

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  // Only canonical HTTPS profile hosts are accepted. Exact host matching
  // prevents suffix tricks such as "evil-linkedin.com".
  if (url.protocol !== 'https:') return null;
  if (!allowedHosts.has(url.hostname.toLowerCase())) return null;

  // User-info and non-standard ports are unnecessary for public profile URLs.
  if (url.username || url.password || url.port) return null;

  url.hash = '';
  return url;
}

async function readBodyWithLimit(response, maxBytes = MAX_PROFILE_HTML_BYTES) {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error('Profile response exceeds the allowed size');
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString('utf8');
}

async function fetchPublicProfile(url, fetchImpl = globalThis.fetch) {
  if (!(url instanceof URL)) {
    throw new TypeError('A validated profile URL is required');
  }

  const response = await fetchImpl(url.toString(), {
    // Never follow an attacker-controlled redirect to an internal destination.
    redirect: 'error',
    signal: AbortSignal.timeout(PROFILE_FETCH_TIMEOUT_MS),
    headers: {
      'User-Agent': 'Mozilla/5.0 AgentDate public-profile reader',
      'Accept-Language': 'en-US,en;q=0.9',
      'Accept': 'text/html'
    }
  });

  if (!response.ok) {
    throw new Error(\`Profile returned \${response.status}\`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!/^text\/html(?:\s*;|$)/i.test(contentType)) {
    throw new Error('Profile endpoint did not return HTML');
  }

  return readBodyWithLimit(response);
}

module.exports = {
  ALLOWED_PROFILE_HOSTS,
  MAX_PROFILE_HTML_BYTES,
  PROFILE_FETCH_TIMEOUT_MS,
  validatePublicProfileUrl,
  fetchPublicProfile
};
