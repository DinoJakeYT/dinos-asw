// Whether a web address stays on this PC. No Electron here, so it can be tested on its own.
export function isLoopbackUrl(url) {
  let host;
  try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, ''); } catch { return false; }
  // the URL parser has already turned forms like 0x7f.1 into 127.0.0.1
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host);
}
