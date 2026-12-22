// Who may connect for phone access, and what a phone may ask the AIs to do.
// No Electron here, so it can be tested on its own.
const PERMISSIONS = ['ask', 'edits', 'always', 'full', 'readonly'];

// localAddress: the address of this PC that was connected to. This PC itself (which includes a tunnel
// running here) and Tailscale are encrypted; the home network isn't, so it has to be allowed.
export function connectionAllowed(localAddress, homeNetwork) {
  const a = String(localAddress || '').toLowerCase().replace(/^::ffff:/, '');
  if (a === '::1') return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (m && (+m[1] === 127 || (+m[1] === 100 && +m[2] >= 64 && +m[2] <= 127))) return true;
  return homeNetwork === true;
}

// Drops connections that aren't allowed. homeNetwork: () => whether it's allowed right now.
export function guardServer(server, homeNetwork) {
  server.on('connection', socket => {
    if (!connectionAllowed(socket.localAddress, homeNetwork())) socket.destroy();
  });
}

// The permission for a message sent from a phone: never full access.
export function phonePermission(requested, current, fallback) {
  const p = [requested, current, fallback].find(v => PERMISSIONS.includes(v)) || 'ask';
  return p === 'full' ? 'always' : p;
}
