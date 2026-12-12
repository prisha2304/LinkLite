const dns = require('dns').promises;
const net = require('net');

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  '0.0.0.0',
  '127.0.0.1',
  '::1',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254'
]);

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 Loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 Link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 Private
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 Private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 Benchmarking
  if (a >= 224) return true; // Multicast & Reserved (224.0.0.0/4+)

  return false;
}

function isPrivateIPv6(ip) {
  const normalized = ip.toLowerCase().split('%')[0];

  if (normalized === '::' || normalized === '::1') return true;

  // IPv4-mapped IPv6 (::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    if (net.isIPv4(v4)) return isPrivateIPv4(v4);
  }

  // Unique local addresses (fc00::/7 -> fc.. or fd..)
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;

  // Link-local (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;

  // Multicast (ff00::/8)
  if (normalized.startsWith('ff')) return true;

  return false;
}

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

/**
 * Validates that a target URL is a safe public HTTP/HTTPS URL and does not
 * resolve to localhost, private IP ranges, or internal metadata endpoints.
 */
async function assertSafePublicUrl(targetUrl) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('Invalid destination URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    const err = new Error('Access to localhost or internal network addresses is blocked for security.');
    err.isSsrf = true;
    throw err;
  }

  // Direct IP literal check
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      const err = new Error('Access to private or reserved IP ranges is blocked for security.');
      err.isSsrf = true;
      throw err;
    }
    return parsed;
  }

  // DNS resolution check against SSRF
  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve destination host (${hostname}).`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for host (${hostname}).`);
  }

  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      const err = new Error('Destination resolves to a private or restricted IP address.');
      err.isSsrf = true;
      throw err;
    }
  }

  return parsed;
}

module.exports = {
  assertSafePublicUrl,
  isBlockedIp
};
