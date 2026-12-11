// VPS status for Übersicht: are my servers and sites up?
// fetch.py checks everything in config.json and prints the document this renders
// (shape: CLAUDE.md). Per group: problems first, then all sites, then one line per server.

export const command =
  '/usr/bin/python3 "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget/fetch.py" 2>&1';

export const refreshFrequency = 60000;

export const className = `
  top: 24px;
  right: 24px;
  width: 320px;
  max-height: calc(100vh - 48px);
  overflow-y: auto;
  border-radius: 14px;
  font-family: -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif;
  color: #f5f5f7;
`;

// ── tokens ───────────────────────────────────────────────────────────
const RED = "#ff453a";
const GREEN = "#30d158";
const YELLOW = "#ffd60a";
const BLUE = "#64d2ff";
const GREY = "#8e8e93";
const LINE = "1px solid rgba(255,255,255,0.08)";
const CERT_SOON_DAYS = 14;

const STATUS = {
  running: { color: GREEN, label: "běží" },
  partial: { color: YELLOW, label: "částečně" },
  stopped: { color: RED, label: "stojí" },
  scheduled: { color: BLUE, label: "plánovaný" },
  idle: { color: GREY, label: "bez procesu" },
};
const SITE = { up: GREEN, warn: YELLOW, down: RED };

// ── styles ───────────────────────────────────────────────────────────
const card = {
  background: "rgba(28,28,30,0.72)",
  backdropFilter: "blur(20px)",
  WebkitBackdropFilter: "blur(20px)",
  borderRadius: 14,
  padding: 14,
  boxShadow: "0 8px 30px rgba(0,0,0,0.3)",
  boxSizing: "border-box",
};
const head = { display: "flex", alignItems: "center", justifyContent: "space-between" };
const title = { fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", opacity: 0.6 };
const label = { fontSize: 10, fontWeight: 600, letterSpacing: 0.4, textTransform: "uppercase", opacity: 0.4, width: 58, flexShrink: 0, paddingTop: 1 };
const serverLabel = { ...label, fontSize: 11, fontWeight: 700, letterSpacing: 0, textTransform: "none", opacity: 0.75 };
const row = { padding: "7px 0", borderTop: LINE };
const rowTop = { display: "flex", alignItems: "center", gap: 8 };
const name = { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const state = { fontSize: 11 };
const meta = { fontSize: 11, opacity: 0.5, marginTop: 3, marginLeft: 16 };
const line = { display: "flex", alignItems: "flex-start", gap: 6, padding: "6px 0", borderTop: LINE };
const chips = { display: "flex", flexWrap: "wrap", gap: "3px 10px", flex: 1, minWidth: 0 };
const chip = { display: "flex", alignItems: "center", gap: 5, fontSize: 11, opacity: 0.8, whiteSpace: "nowrap" };

const dot = (color) => ({ width: 8, height: 8, borderRadius: 4, background: color, flexShrink: 0, boxShadow: `0 0 6px ${color}` });
const smallDot = (color) => ({ ...dot(color), width: 6, height: 6, borderRadius: 3, boxShadow: "none" });

// ── helpers ──────────────────────────────────────────────────────────
const ago = (epoch) => {
  if (!epoch) return "bez commitů";
  const secs = Date.now() / 1000 - epoch;
  if (secs < 3600) return `před ${Math.max(1, Math.floor(secs / 60))} min`;
  if (secs < 86400) return `před ${Math.floor(secs / 3600)} h`;
  return `před ${Math.floor(secs / 86400)} d`;
};
const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);
const bareDomain = (domain) => domain.replace(/^www\./, "");
const certSoon = (s) => s.certDays !== null && s.certDays < CERT_SOON_DAYS;
const siteOk = (s) => s.state === "up";
const projectOk = (p) => p.status !== "stopped" && p.status !== "partial";

// ── rows for things that need attention ──────────────────────────────
const SiteRow = ({ s }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(SITE[s.state])} />
      <span style={name}>{bareDomain(s.domain)}</span>
      <span style={{ ...state, color: SITE[s.state] }}>{s.code ? `${s.code} · ${s.ms} ms` : "nedostupný"}</span>
    </div>
    <div style={{ ...meta, ...(certSoon(s) ? { color: YELLOW, opacity: 1 } : {}) }}>
      {[s.certDays !== null && `cert ${s.certDays} d`, s.where, s.projects.length > 0 && `→ ${s.projects.join(", ")}`, s.error]
        .filter(Boolean).join(" · ")}
    </div>
  </div>
);

const ProjectRow = ({ p }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(STATUS[p.status].color)} />
      <span style={name}>
        {p.name}
        <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6, fontSize: 11 }}>{p.where}</span>
      </span>
      <span style={{ ...state, color: STATUS[p.status].color }}>{STATUS[p.status].label}</span>
    </div>
    {p.problems.length > 0 && <div style={{ ...meta, color: RED, opacity: 0.9 }}>{p.problems.join(", ")} neběží</div>}
    <div style={meta}>
      {[p.detected.join(" · "), p.ports.length > 0 && `:${p.ports.join(", :")}`, ago(p.lastCommit)].filter(Boolean).join(" · ")}
    </div>
  </div>
);

const ServerRow = ({ srv }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(srv.ok ? YELLOW : RED)} />
      <span style={name}>{srv.name}</span>
      <span style={{ ...state, color: srv.ok ? YELLOW : RED }}>{srv.ok ? "stará data" : "nedostupný"}</span>
    </div>
    <div style={meta}>{srv.error}</div>
  </div>
);

const FailedUnitsRow = ({ srv }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(RED)} />
      <span style={name}>{srv.failed.join(", ")}</span>
      <span style={{ ...state, color: RED }}>selhalo</span>
    </div>
    <div style={meta}>systemd · {srv.name}</div>
  </div>
);

// ── compact line for things that are fine ────────────────────────────
const Chips = ({ items }) => (
  <div style={chips}>
    {items.map((it) => (
      <span key={it.key} style={chip} title={it.hint}>
        <span style={smallDot(it.color)} />
        {it.text}
      </span>
    ))}
  </div>
);

// ── one group (e.g. Moje / Klienti) ──────────────────────────────────
const Group = ({ g, first }) => {
  const reachable = g.servers.filter((srv) => srv.ok);
  const sites = [
    ...reachable.flatMap((srv) => srv.sites.map((s) => ({ ...s, where: srv.name }))),
    ...g.sites.map((s) => ({ ...s, where: "mimo server" })),
  ].sort((a, b) => bareDomain(a.domain).localeCompare(bareDomain(b.domain)));

  const problems = [
    ...g.servers.filter((srv) => !srv.ok || srv.stale).map((srv) => <ServerRow key={`srv-${srv.key}`} srv={srv} />),
    ...reachable.filter((srv) => srv.failed.length > 0).map((srv) => <FailedUnitsRow key={`unit-${srv.key}`} srv={srv} />),
    ...sites.filter((s) => !siteOk(s)).map((s) => <SiteRow key={`site-${s.url}`} s={s} />),
    ...reachable.flatMap((srv) =>
      srv.projects.filter((p) => !projectOk(p)).map((p) => <ProjectRow key={`p-${srv.key}-${p.path}`} p={{ ...p, where: srv.name }} />)),
  ];
  // red: something is down; yellow: only warnings (4xx, cert soon); green: nothing to see
  const color = !g.allGood ? RED : problems.length > 0 ? YELLOW : GREEN;

  return (
    <div style={{ marginTop: first ? 12 : 18 }}>
      {g.name && (
        <div style={{ ...head, paddingBottom: 5, borderBottom: `2px solid ${color}55` }}>
          <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.3 }}>{g.name}</span>
          <span style={{ ...state, color }}>
            {problems.length > 0 ? `${problems.length} ${plural(problems.length, "problém", "problémy", "problémů")}` : "vše běží"}
          </span>
        </div>
      )}

      {problems}

      {sites.some(siteOk) && (
        <div style={line}>
          <span style={label}>Weby</span>
          <Chips items={sites.filter(siteOk).map((s) => ({
            key: s.url,
            text: bareDomain(s.domain),
            color: certSoon(s) ? YELLOW : GREEN,
            hint: [`${s.code} · ${s.ms} ms`, s.where, s.certDays !== null && `cert ${s.certDays} d`].filter(Boolean).join(" · "),
          }))} />
        </div>
      )}

      {reachable.filter((srv) => !srv.stale).map((srv) => (
        <div key={srv.key} style={line}>
          <span style={serverLabel} title={`${srv.runningServices} ${plural(srv.runningServices, "služba běží", "služby běží", "služeb běží")}`}>
            {srv.name}
          </span>
          <Chips items={srv.projects.filter(projectOk).map((p) => ({
            key: p.path, text: p.name, color: STATUS[p.status].color, hint: `${STATUS[p.status].label} · ${ago(p.lastCommit)}`,
          }))} />
        </div>
      ))}
    </div>
  );
};

// ── widget ───────────────────────────────────────────────────────────
const Message = ({ color, heading, text }) => (
  <div style={card}>
    <div style={{ ...title, color, opacity: 1 }}>{heading}</div>
    {text && <div style={{ ...meta, marginLeft: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{text}</div>}
  </div>
);

export const render = ({ output }) => {
  if (!output) return <Message heading="Kontroluji servery…" />;
  let d;
  try {
    d = JSON.parse(output);
  } catch {
    // fetch.py crashed: show the end of its traceback instead of hiding it
    return <Message color={RED} heading="fetch.py spadl" text={output.trim().split("\n").slice(-3).join("\n")} />;
  }
  if (d.error) return <Message color={RED} heading="Chyba konfigurace" text={d.error} />;

  const total = d.groups.reduce((n, g) => n + g.servers.length, 0);
  const bad = d.groups.filter((g) => !g.allGood).length;
  const color = d.allGood ? GREEN : RED;

  return (
    <div style={card}>
      <div style={head}>
        <div style={title}>Servery · {total}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color }}>
          <span style={dot(color)} />
          {d.allGood ? "Vše běží" : `${bad} ${plural(bad, "skupina potřebuje", "skupiny potřebují", "skupin potřebuje")} pozornost`}
        </div>
      </div>
      {d.groups.map((g, i) => <Group key={g.name || i} g={g} first={i === 0} />)}
    </div>
  );
};
