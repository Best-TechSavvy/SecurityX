# AI Development Log

This project was built with Claude (Anthropic) as a coding assistant, across
several sessions. This log summarizes what Claude did, organized by session,
per `Master_prompt.md` §11's requirement to document AI collaboration.

## Session 1 — Review of existing code

The author supplied a partial backend (`Switch.js`, `protocol.js`,
`macSpoofing.js`, `macFlooding.js`, `arpPoisoning.js`, `dtpAbuse.js`,
`Interface.js`, `Host.js`, `engine.js`, `state.js`, `parser.js`,
`configService.js`, `handlers.js`, `rateLimit.js`, `credentials.js`,
`rsa.js`, `ethernet.js`, `arp.js`, `icmp.js`, `dtp.js`), several test files,
`Master_prompt.md`, and the author's original `encrypt.js`. Claude reviewed
all of it against the spec and reported:
- What was implemented and working (most of the simulation core, attacks,
  and CLI).
- What was missing entirely: the frontend (only an `index.html` login stub
  existed), `backend/auth/sessions.js`, and `backend/rooms/roomManager.js`
  (referenced by tests but not supplied).
- Six concrete bugs, including one that silently broke an acceptance
  criterion (see below).

## Session 2 — Full rebuild for a clean branch

The author asked Claude to complete everything, organize it into a proper
`backend/`/`frontend/`/`config/` layout, and prepare it for a fresh GitHub
branch. Claude:

1. **Reorganized** every supplied file into the layout `Master_prompt.md` §9
   suggests, fixing `require()` paths to match.
2. **Wrote the two missing backend modules** against their existing test
   files: `backend/auth/sessions.js` (token-based session store) and
   `backend/rooms/roomManager.js` (join/reconnect/5-minute grace
   period/admin-removal/port-selection, per spec §3–4).
3. **Fixed six bugs**, each kept as a comment at its fix site:
   - **ARP poisoning didn't redirect ping replies.** `_handleIcmp` answered
     any echo-request addressed to a host's IP, regardless of which MAC the
     frame was actually sent to — so acceptance criterion 6 ("ARP poisoning
     can alter traffic behavior; DAI rejects invalid traffic") was not
     actually demonstrable: poisoning a victim's cache never changed where
     its pings actually went. Fixed by checking `frame.dstMac` against the
     replying host's real MAC, and by having the reply use the *target's*
     believed MAC for the requester (its own ARP cache), not the frame's
     literal source MAC — that's what makes a poisoned host's traffic
     visibly go to the wrong place.
   - **Participants could see each other's traffic.** `broadcast()` sent
     every captured frame, alert, and log event to all connected sockets,
     participants included. Scoped it to administrator sockets only.
   - **`adminConfig` used duck-typing to call config functions** by name
     (`typeof cfg[action] === 'function'`), which also matches inherited
     properties. Replaced with an explicit allow-list of action names.
   - **`macflood` had no real ceiling on blocking work** — the rate/count
     caps allowed a single synchronous call to process up to 12,000 frames,
     which could stall the shared simulation for every other participant.
     Lowered the duration cap.
   - **The `test` npm script's glob was unquoted**, which only works by
     accident depending on the shell. Quoted it.
   - **The integration test's own WebSocket test helper had a race**: it
     resolved on the `open` event and only attached a `message` listener on
     the *next* line, so a server that answers instantly (as this one does)
     could have its `welcome`/`stateSnapshot` arrive and be silently dropped
     before the listener existed — hanging the test indefinitely. This was
     actually caught by running the test suite, not by inspection: the
     unit tests passed, but the integration test hung. Fixed by buffering
     every inbound message from socket creation, so `nextMessage()` is
     correct regardless of timing.
4. **Extended `snapshotForParticipant`** with the host's current port name
   and a list of currently-free ports, so the Network Connections app could
   offer port selection (spec §4) without leaking other participants' device
   details.
5. **Added a `monitoringSnapshot` server event** sent once on admin connect,
   carrying the alert/log/capture history that accumulated before that
   admin connected — without it, an admin who joined after some action
   would see a Security Dashboard that was blank until the next new event.
6. **Built the entire frontend** (previously just a login stub): a login
   page, a participant desktop (Registry Editor, Network Connections,
   Terminal, Network Monitor, plus an RSA demo), and an administrator
   desktop (Security Dashboard with Main/Network tabs, Switch Terminal,
   Configuration GUI) — all driven by the existing WebSocket protocol, no
   backend protocol changes needed beyond the two additions above. The
   desktop shell is a sidebar app-switcher rather than a full draggable
   window manager — see the README's implemented/simplified/planned table
   for that and other scope calls.
7. **Verified rather than assumed:** ran the full automated test suite (28
   tests, including the two-participant/admin HTTP+WebSocket integration
   test) and a separate manual end-to-end script exercising MAC spoofing,
   the admin CLI, Configuration GUI, and a live MAC-flood-triggered alert
   over real sockets, confirming the bug fixes actually changed behavior
   (e.g., the alert fix: before the broadcast-scoping fix, a second
   participant's own test socket received other participants' alerts;
   after, it didn't).
8. **Wrote the README** (setup, demo credentials, supported CLI/terminal
   commands, the RSA module's provenance and limits, safety boundaries, and
   an implemented/partially-simulated/planned table) and this log.

## What Claude did not change

- The simulation rules for MAC learning/aging/capacity, Port Security
  violation handling, DAI binding checks, and DTP negotiation states were
  already correct against the spec and are unchanged except for the ICMP
  redirection bug above.
- The RSA algorithm itself (manual p/q/e, textbook RSA, no OAEP) is
  unchanged from the author's `encrypt.js` — only its correctness bugs were
  fixed (see `backend/rsa/rsa.js`'s header comment), and it was wired into
  a small demo page rather than replaced or redesigned.
