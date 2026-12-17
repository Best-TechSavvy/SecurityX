# Switch Attack Defense Dashboard

A locally hosted, multiplayer educational cyber range. Participants join from
their own browsers and attack a **simulated** switched network (ARP poisoning,
MAC flooding, MAC spoofing, DTP abuse); an administrator monitors alerts,
inspects packets, and hardens the virtual switch with a real Cisco IOS-style
CLI and a matching Configuration GUI.

By Nick Bradley, Maddox Warren, Daniel Manetin, and Mustafa Imad.

See `Master_prompt.md` for the full specification this build follows, and
`docs/AI_DEVELOPMENT_LOG.md` for what Claude changed, fixed, and built.

## Quick start

```bash
npm install
npm start
```

The console prints the LAN URL, e.g. `http://192.168.1.42:3000`. Have
participants open that URL in a browser on the same network and join with the
room code below. Open it yourself (or on the host machine) and sign in as
administrator to monitor.

- **Room code (Normal User):** `482913`
- **Administrator:** username `admin`, password `admin123`

These are demo-only credentials from `config/config.json`. Before any
real/public use, regenerate the admin password hash:

```bash
npm run hash-admin-password -- "your-new-password"
# paste the printed scrypt:... string into config/config.json -> admin.adminPasswordHash
```

**Do not port-forward this server or expose it to the public internet.** It is
designed for a trusted classroom LAN only (see Safety boundaries below).

## Running the tests

```bash
npm test
```

28 tests cover the frame pipeline, Port Security, DAI, DTP negotiation,
attack modules, the CLI, session/room lifecycle, and a full HTTP+WebSocket
integration path (two participants + an admin over real sockets).

## Project layout

```
backend/
  server.js            HTTP routes, WebSocket upgrade, process entry point
  auth/                sessions.js (in-memory session store), credentials.js (scrypt + room code)
  rooms/                roomManager.js: join/reconnect/grace-period/removal/port-selection
  simulation/
    state.js            authoritative SimState (switches + hosts)
    engine.js            the one frame pipeline every attack and defense goes through
    devices/              Switch, Host, Interface models
    protocols/             Ethernet, ARP, ICMP, DTP message shapes
  attacks/                macSpoofing, macFlooding, arpPoisoning, dtpAbuse
  cli/                    parser.js (IOS-style CLI), configService.js (shared by CLI + GUI)
  ws/                     handlers.js (message router), participantTerminal.js, rateLimit.js, protocol.js
  monitoring/            logs.js: alerts / event log / packet capture ring buffers
  rsa/                    rsa.js: the author's encrypt.js, fixed and reused (see below)
frontend/public/        the whole web UI (static files served by Express)
config/config.json      room code, admin credentials, server + simulation tuning
docs/AI_DEVELOPMENT_LOG.md
```

## What's implemented vs. simplified

| Area | Status |
|---|---|
| Room code + per-session virtual host, reconnect-restores-same-host, 5-min disconnect grace period, admin removal invalidates restoration | **Implemented** |
| Ethernet/ARP/ICMP frame pipeline, MAC learning, aging, capacity, flooding/unicast forwarding | **Implemented** |
| MAC spoofing (Registry Editor → configured override → adapter apply cycle) | **Implemented** |
| MAC flooding with resource-limited bursts, Port Security (max/violation modes) | **Implemented** |
| ARP poisoning with observable ping redirection, Dynamic ARP Inspection + static bindings | **Implemented** |
| DTP abuse (dynamic-auto/desirable negotiation), `switchport nonegotiate` hardening | **Implemented** |
| Admin CLI (subset of IOS) and Configuration GUI, sharing one `configService` | **Implemented** |
| Security Dashboard (alerts/logs/port stats), Network tab (topology/MAC table/packet inspector) | **Implemented** |
| Participant desktop (Registry Editor, Network Connections, Terminal, Network Monitor) | **Implemented** |
| Multiple simultaneous switches, switch-to-switch trunk links, admin-created topology changes beyond one switch | **Planned** — the engine models multiple switches, but the UI and `adminConfig` surface SW1 only |
| VLAN-aware forwarding across trunked switches | **Partially simulated** — a single switch's VLANs and trunk ports work; multi-switch VLAN propagation is not built |
| DHCP Snooping as its own feature (vs. the static bindings DAI already uses) | **Planned** |
| Byte-level frame serialization / PCAP export | **Planned** — frames are structured objects by design (see Master_prompt.md §5) |
| Draggable/resizable windows in the desktop shell | **Simplified** — one app renders full-pane at a time in the content area, switched from the sidebar, instead of a full window manager |

## Supported participant terminal commands

```
help
ipconfig
arp -a
ping <ip>
macflood [rate] [count]
arpspoof <target-ip> <spoof-ip>
dtpflood [desirable|auto|trunk]
```

## Supported admin CLI (subset)

```
enable
configure terminal
interface fa0/<n>
  switchport mode access|trunk
  switchport access vlan <n>
  switchport nonegotiate / no switchport nonegotiate
  switchport port-security
  switchport port-security maximum <n>
  switchport port-security violation shutdown|restrict|protect
  ip arp inspection trust / no ip arp inspection trust
  no shutdown                      (clears err-disabled)
ip arp inspection vlan <n> / no ip arp inspection vlan <n>
ip arp inspection static-binding <ip> <mac> vlan <n> interface <name>
clear mac address-table
show mac address-table
show port-security interface <name>
show interfaces status
show ip arp inspection
show running-config
```

This is an intentionally partial IOS emulator covering this assignment's
defenses — not a general Cisco CLI.

## RSA encryption (educational, not for authentication)

The author's original `encrypt.js` is preserved as an algorithm — same manual
p/q/e workflow — in `backend/rsa/rsa.js`, with five correctness bugs fixed
(see the file header: BigInt precision, a blockSize-zero infinite loop,
non-Latin1 text corruption, dropped leading zero bytes, and fragile padding).
It's exposed as a demo at **RSA Encryption** in the participant desktop and
through `POST /api/rsa`. It is intentionally small-key, OAEP-less textbook RSA
and must never be used to protect real secrets — real authentication uses
HTTPS/transport security plus scrypt-hashed passwords
(`backend/auth/credentials.js`), which is a separate mechanism entirely.

## Safety boundaries

- All attacks run inside the simulation engine; the simulated terminal only
  ever calls into `engine.processFrame` — it never executes a real shell
  command and never touches the physical NIC or LAN.
- The server binds to `0.0.0.0` so classmates on the same LAN can reach it,
  but it has no business being reachable from the public internet: don't
  port-forward it, and run it only on a network you trust.
- Sessions are HttpOnly, `SameSite=Strict` cookies; room-code and admin logins
  are both rate-limited; WebSocket messages are rate-limited per session.
- The demo admin password and room code in `config/config.json` are marked
  `demoOnly` — replace them before anything beyond a classroom demo.

## Known bugs fixed during this build (see docs/AI_DEVELOPMENT_LOG.md for detail)

1. ARP poisoning didn't actually redirect ping replies — the ICMP handler
   answered by IP alone, ignoring the frame's destination MAC, so DAI had
   nothing real to defend against. Fixed in `simulation/engine.js`.
2. The WebSocket broadcast sent every participant's traffic/alerts to every
   connected socket, including other participants. Now scoped to admins only.
3. `adminConfig` dispatched to `configService` by `typeof fn === 'function'`,
   which also matches inherited properties. Replaced with an explicit
   allow-list in `ws/handlers.js`.
4. `macflood` had no event-loop-safety cap on burst size (up to 12,000 frames
   per call). Lowered the resource limit so a worst-case burst can't stall
   the simulation for other participants.
5. The integration test's own WebSocket helper had a message-buffering race
   (a message sent the instant a socket opens could arrive before the test's
   listener was attached, hanging the test). Fixed by buffering from socket
   creation.
