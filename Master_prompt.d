# Switch Attack Defense Dashboard — Master Project Specification

> **For Claude or another coding AI.** This is the authoritative product vision and technical requirements, not a demand to generate the entire codebase in one response. Use the repository and attached project files as the source of truth for existing implementation. Keep responses concise to conserve tokens. Ask questions only when an unresolved decision would materially change implementation.

## 1. Objective and assignment

Build a locally hosted, multiplayer, web-based **Switch Attack Defense Dashboard**, a purpose-built educational cyber range. Real participants connect from their own browsers to a shared **simulated** network. Participants control virtual computers and perform realistic offensive procedures; an administrator investigates indicators, reviews synthetic alerts, and hardens virtual switches. The assignment's minimum interactive requirement is to review alerts and select mitigations for **ARP poisoning, MAC flooding, MAC spoofing, and DTP abuse**. Unit connection: **attack indicators and switch hardening**.

The goal is not a multiple-choice dashboard or scripted animation. Network effects must emerge from simulated protocol behavior and current configurations. The learning goal is to understand **what changed, why it changed, and what the switch did in response**, not simply to copy commands from a lab sheet.

### Core principles
1. **Network realism:** Frame processing, forwarding, learning, protocol state, and defenses produce outcomes from actual simulation rules.
2. **Procedural realism:** Offensive and defensive workflows resemble authentic Windows/network tools and Cisco-style switch administration, without emulating an entire OS or physical Cisco device.
3. **Observability:** Users can inspect configuration, effective device state, frames, tables, logs, and consequences; avoid automatic “attack successful” shortcuts.
4. **Modularity:** New attacks, protocols, defenses, devices, and virtual desktop applications can be added without rebuilding unrelated systems.
5. **Pragmatism:** Student-sized, reliable, comprehensible, testable implementation; no unnecessary infrastructure or decorative features without functional behavior.

## 2. Deployment, security boundaries, and real-time behavior

- A local host computer runs the web server, authoritative backend, and custom simulation engine. Other computers on an authorized LAN connect via browser. The **physical host is the server**, while `SW1` is a **virtual switch inside the engine**, not a physical switch.
- Public GitHub repository with setup instructions and demo access details. Do not publish real secrets or live credentials. No dependence on actual Cisco switches, real attack traffic, Linux containers per user, or real OS shell access.
- Shared state updates in real time using WebSockets or a suitable server-push mechanism. **1 simulated second = 1 real second**. No pause, fast-forward, or single-step requirement.
- Backend is authoritative for identity, topology, configuration, traffic, and permissions. Browser clients send validated intentions, not authoritative state changes.
- Multiple participants can attack simultaneously; architecture should allow **multiple active attack activities per participant**, even though the classroom demo will show one attack at a time.
- High-volume traffic should be processed efficiently, with bounded resources and aggregated dashboard updates; do not render or broadcast every frame by default. Important alerts should be timely. Retain bounded packet captures for inspection.
- All attacks remain **inside the simulated network**. Simulated terminals interpret supported commands; they never execute arbitrary host shell commands. Apply server-side authorization, input validation, session protection, resource quotas, and rate limiting. Do not expose the demonstration server directly to the public internet.

## 3. Authentication, room access, and sessions

- **Administrator:** signs in with configured demo admin credentials; may monitor, manage topology, configure switches, and inspect global network activity.
- **Participant:** joins using a **six-digit room access code** defined by the hosting computer. This is a **shared room code**, not a per-person password or identity. Each joining browser receives its own authenticated/authorized session and virtual computer. The room code must not grant administrator privileges.
- The author already has **`encrypt.js` implementing RSA** and a JSON credential file from a previous project. **Inspect these actual files before integrating; preserve and reuse the existing RSA feature where feasible.** Do not invent their format or silently replace them. RSA is an intentional educational/portfolio feature, **not a substitute for HTTPS, password hashing, secure cookies, or proper authorization**. Distinguish encryption, signing, hashing, and transport protection; explain any necessary security changes concisely. Public repository must not contain private keys or recoverable production secrets. A public demo credential, if included, must be explicitly marked demo-only.
- Sessions must be independent even when participants use the same room code. Refresh/reconnect should restore the same assigned device when the session remains valid.
- **Temporary persistence:** disconnected participant's virtual computer remains offline for a configurable grace period (default **five minutes**), preserving its identity, configuration, and virtual connection. Stop/suspend its active attacks while offline. Restore on valid reconnection; remove after expiry. Administrator-initiated removal invalidates restoration of that device.

## 4. Virtual network and ownership

- Initial topology: **one virtual switch, `SW1`**. Normal-user virtual computers appear **only when actual participants join**. Administrator cannot create fictitious participant hosts, but can add/remove virtual switches, inspect ports, remove devices, and change connections.
- Each participant controls **one assigned virtual computer** with its own device ID, simulated network interface(s), random valid MAC address, IP address, ARP cache, adapter configuration, and connection state.
- The project document specifies that normal users can **choose a switch port** for their connection. Implement safe selection among permitted, available ports; reject conflicts and unauthorized changes. If needed, allow initial automatic assignment with later controlled selection.
- Administrator can move hosts between switches and modify connections; future topology supports switch-to-switch links and VLANs with meaningful forwarding behavior.
- **Device ownership is separate from network identity.** A participant cannot take over another participant's virtual host, but can spoof MAC addresses and protocol fields in traffic originating from their own assigned virtual ingress connection. The switch always knows the true ingress port, regardless of spoofed source addresses.
- MAC table entries must have appropriate learning, movement, capacity, aging, and forwarding semantics. A virtual host remaining offline does not imply its MAC entry remains indefinitely learned.

## 5. Custom simulation engine

Use a **custom, server-side network simulation engine** rather than running physical switch commands or allocating a real Linux environment to each participant.

### Device models
- **Hosts:** interfaces, IP/MAC identity, configured versus effective adapter MAC, ARP caches, interface enabled/disabled state, outgoing/incoming traffic, session ownership.
- **Switches:** ports, access/trunk state, VLAN membership, MAC/CAM table, source learning, destination forwarding/flooding, aging, capacity, security settings, counters, violations, and relevant DTP state.
- **Topology:** links, port ownership, host-to-switch and switch-to-switch connectivity, and authoritative device state.

### Protocol scope
- Ethernet frames and switching; ARP requests/replies and host cache updates; enough IPv4/ICMP behavior for meaningful `ping` and connectivity testing; relevant DTP negotiation and VLAN/trunk behavior; DHCP Snooping/binding concepts where necessary to support Dynamic ARP Inspection.
- Prefer structured, protocol-aware frame objects initially. Actual byte serialization and PCAP export are optional later decisions, not prerequisites.
- A configuration change must affect **subsequent traffic processing**, not merely dismiss a dashboard alert.

## 6. Purpose-built virtual desktops

Each participant sees a small interactive virtual desktop inside the website. It should feel like using relevant tools on a real system, without reproducing an entire Windows or Linux desktop. Applications should be modular and share authoritative backend models.

### Participant desktop
- **Registry Editor (Windows-inspired):** relevant adapter registry hierarchy and editable `NetworkAddress` override, not thousands of unrelated keys. Match the meaningful Windows procedure and note that real hardware/driver support varies.
- **Network Connections / Adapter Properties:** view and manage virtual Ethernet adapters, inspect configured and effective MAC, enable/disable adapter, apply supported settings.
- **Terminal:** Linux-/network-tool-like supported commands, including diagnostics and attack utilities, with authentic syntax where practical. No need to duplicate a separate Command Prompt merely for appearance.
- **Network Monitor:** participant-visible interface, traffic, and connection information; no unauthorized access to other participants' private state.

### Administrator desktop
Three primary applications:
1. **Security Dashboard** with **Main tab** (security alerts, event logs, port statistics) and **Network tab** (live topology, switch status, packet inspector, MAC address table).
2. **Terminal** with relevant authentic **Cisco IOS-style CLI** modes, prompts, commands, validation, and `show` output.
3. **Configuration GUI** for per-switch/per-port security and connectivity settings.

CLI and GUI must invoke the **same configuration services** and immediately reflect one another's changes. The desktop shell should allow new apps to be registered without rewriting the shell.

## 7. Offensive procedures and defensive behavior

All attacks originate at the participant's **actual assigned virtual ingress port**, even if frame source MAC/IP/protocol fields are forged. Do not make attack success a scripted result.

### A. MAC spoofing
- Primary educational workflow: open simulated Registry Editor, navigate to relevant Ethernet adapter values, edit `NetworkAddress` to a valid target MAC, then disable/re-enable the virtual adapter in Network Connections to apply it. Configured override and effective MAC are distinct states.
- Subsequent transmitted Ethernet frames use the effective MAC. Switch learning may move an existing MAC to the attacker's port, cause MAC flapping, disrupt delivery, or trigger security violations depending on configuration.
- Administrator investigates MAC table movement, port data, and captured frames; can configure appropriate Port Security and authorized bindings. Do not claim Port Security universally defeats perfect identity spoofing.

### B. MAC flooding
- Attacker uses a realistic simulated terminal networking utility to generate many Ethernet frames with varying forged source MAC addresses. Expose sensible rate/target/interface parameters and enforce resource limits.
- Engine actually applies source learning, MAC table capacity, aging, forwarding/flooding rules, and port security on ingress. Track learning rate, table utilization, drops, unknown-unicast behavior, and violations.
- Administrator diagnoses through port statistics, MAC table, alerts, and packet inspector, then configures **Port Security** (enablement, maximum secure MACs, authorized/learned entries, relevant violation modes). Violation modes must have defined, consistent semantics.

### C. ARP poisoning
- Attacker constructs forged ARP messages through a purpose-built tool or realistic terminal utility and sends them as simulated traffic from their host.
- Engine models ARP request/reply fields, host cache updates, conflicting IP-to-MAC mappings, and observable effects on connectivity/traffic routing.
- Administrator inspects ARP traffic and configures **Dynamic ARP Inspection** with appropriate trusted/untrusted ports and valid bindings. Model the relationship to DHCP Snooping or static ARP ACLs where needed. Do not pretend DAI works without its prerequisites.

### D. DTP abuse
- Attacker uses a simulated DTP-capable utility to craft/send relevant negotiation messages from their virtual port.
- Engine models relevant dynamic/desirable/auto/access/trunk configurations, DTP negotiation, VLAN/trunk effects, and when an unauthorized trunk can or cannot form.
- Administrator inspects trunk state and traffic, sets appropriate static access mode, and disables negotiation (Cisco-style `switchport nonegotiate` where applicable).

### Defensive CLI examples (illustrative target behavior)
```text
Switch> enable
Switch# configure terminal
Switch(config)# interface fa0/3
Switch(config-if)# switchport mode access
Switch(config-if)# switchport port-security
Switch(config-if)# switchport port-security maximum 2
Switch(config-if)# switchport port-security violation restrict
Switch(config-if)# end
Switch# show port-security interface fa0/3
Switch# show mac address-table
```
These commands must be parsed and validated by the simulator, **not** sent to a real Cisco switch. Implement the relevant subset accurately rather than claiming full IOS support.

## 8. Monitoring and investigation

- **Main dashboard:** actionable synthetic alerts derived from actual observed simulated conditions; timestamped event logs; per-port traffic, errors, drops, MAC learning rates, and violations.
- **Network dashboard:** live topology, switch/port status, MAC address tables, and detailed packet inspection.
- **Wireshark-inspired packet inspector:** bounded captured frames with timestamps, ingress switch/port, Ethernet src/dst MAC, EtherType, and decoded ARP/DTP fields. Filters by protocol, MAC, switch, and port; expandable details. Capture is from **simulated traffic only**, not physical network interfaces.
- High-rate frames can be summarized for rendering while preserving meaningful forwarding and security outcomes. Keep important event logs bounded and avoid alert storms.
- Alerts should provide indicators and evidence, **not automatically reveal the attack type or offer a one-click 'correct answer'**. Administrator should investigate and harden switches through realistic tools.

## 9. Suggested extensible architecture

Prefer a **modular monolith**: one local backend, one authoritative simulation state, separate modules and clear interfaces. The exact framework, language, storage, and development workflow are for Claude to select based on the actual repository, available tools, and project complexity. Avoid unnecessary microservices, elaborate plugin frameworks, and premature abstractions.

Suggested layout (adapt as appropriate):

```text
switch-attack-defense-dashboard/
  README.md
  MASTER_PROMPT.md
  frontend/
    desktop/                 # desktop shell, windows, application registry
    apps/
      attacker/
        registry-editor/
        network-connections/
        terminal/
        network-monitor/
      admin/
        security-dashboard/
        switch-terminal/
        configuration-gui/
        packet-inspector/
    components/              # shared UI components
    client/                  # API, realtime synchronization, session state
  backend/
    server/                  # HTTP, realtime transport, authorization
    auth/                    # admin login, room codes, sessions, RSA integration
    simulation/
      core/                  # clock, events, frame pipeline, shared state
      devices/               # hosts, switches, interfaces
      topology/              # links and port connections
      protocols/             # Ethernet, ARP, IP/ICMP, DTP, DHCP if needed
      forwarding/            # MAC learning, VLANs, forwarding
    attacks/                 # attack tool modules using shared frame pipeline
      mac-flooding/
      mac-spoofing/
      arp-poisoning/
      dtp-abuse/
    defenses/                # Port Security, DAI, DHCP Snooping, DTP controls
    cli/                     # command grammars and configuration modes
    monitoring/              # indicators, alerts, logs, counters, capture
  tests/                     # protocol, permissions, integration, multiplayer
  docs/                      # architecture, command support, AI usage log
```

**Integration contracts:**
- Desktop apps call authorized backend services; they do not own separate copies of network truth.
- CLI and GUI use the same configuration operations.
- Attack tools produce simulated frames or host configuration changes through shared interfaces; they do not bypass switch processing.
- Defenses participate in the common frame pipeline; they are not cosmetic alert-dismissal handlers.
- Monitoring observes engine events and packet records, rather than inventing outcomes.
- New modules should register through simple, stable interfaces; expanding protocol capabilities may require targeted engine changes.

## 10. Correctness and acceptance criteria

The product is not complete because a button works or a UI looks convincing. Verify at least:

1. Two participants join with the same six-digit room code and receive separate hosts/sessions; administrator sees both.
2. Refresh/reconnect restores the same host; temporary disconnect and five-minute expiry behave correctly; admin removal prevents restoration.
3. Frame exchange between hosts results in correct ingress, source learning, destination forwarding/flooding, and observable connectivity.
4. Registry MAC override remains a configured value until the supported apply operation; outgoing frames then use the new effective MAC; switch tables respond accordingly.
5. MAC flooding changes the real simulated MAC table; Port Security limits learning and records correct violations.
6. ARP poisoning can alter vulnerable simulated host ARP state and traffic behavior; correctly configured DAI rejects invalid ARP traffic.
7. DTP abuse forms a trunk only under applicable negotiation configurations; hardening prevents unintended negotiation.
8. CLI and GUI changes are synchronized and enforced on subsequent traffic.
9. Alerts, counters, logs, and packet inspector agree with the same underlying simulated events.
10. Concurrent participants/attacks cannot bypass permissions or exhaust unbounded CPU/memory; simulation remains responsive.
11. No simulated attack reaches the real LAN; no browser user can execute arbitrary host commands.
12. Automated tests cover key protocol rules, security policy decisions, sessions, and cross-interface consistency.

## 11. Documentation and AI collaboration

- Keep a public-repository-ready README with prerequisites, LAN setup, demo accounts/room-code configuration, supported commands, known limitations, and safety boundaries.
- Document which behavior is **implemented**, **partially simulated**, or **planned**. Do not overstate realism or testing.
- Maintain concise architecture notes and an AI-assistance/development log suitable for the assignment requirement to use coding AI.
- The author will supply existing `encrypt.js`, JSON credential data, and any existing code. **Inspect them before making integration assumptions.** Preserve working components unless a change is justified.
- **Claude chooses the implementation process, tools, frameworks, testing strategy, and order of work.** Do not follow a rigid prescribed phase plan merely because it appears in earlier conversations. Prefer coherent, testable increments and use the resources actually available.
- Because the author uses a **free, token-limited Claude plan**, keep responses focused: avoid repeating this specification, minimize boilerplate, use concise change summaries, and ask only essential clarifying questions. Do not sacrifice correctness or silently omit requirements to save tokens.

## 12. First interaction with Claude

Review this specification alongside the actual repository and provided existing files. Identify only **material contradictions, missing prerequisites, or decisions that block implementation**; otherwise make reasonable choices and briefly explain them. Recommend an architecture and technology stack compatible with local multiplayer hosting and a student-maintainable codebase. **Do not generate the whole application immediately unless explicitly requested.** Once the author asks to build, use your judgment to implement and test an appropriate coherent increment while preserving this specification.
