// ─────────────────────────────────────────────────────────────────────
//  VPS status (Übersicht) — are my servers up, and how far along are my projects?
//  fetch.py probes every server in config.json over ssh (read-only), in parallel.
// ─────────────────────────────────────────────────────────────────────

export const command =
  '/usr/bin/python3 "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget/fetch.py"';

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
const section = { fontSize: 10, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", opacity: 0.45, margin: "10px 0 2px" };
const sub = { fontSize: 11, opacity: 0.5, marginTop: 2 };
const row = { padding: "8px 0", borderTop: "1px solid rgba(255,255,255,0.08)" };
const rowTop = { display: "flex", alignItems: "center", gap: 8 };
const name = { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const meta = { fontSize: 11, opacity: 0.5, marginTop: 3, marginLeft: 16 };
const bar = { height: 4, borderRadius: 2, background: "rgba(255,255,255,0.12)", marginTop: 6, marginLeft: 16, overflow: "hidden" };
const server = { marginTop: 14, paddingTop: 12, borderTop: "1px solid rgba(255,255,255,0.16)" };
const RED = "#ff453a";
const GREEN = "#30d158";

const STATUS = {
  running: { color: GREEN, label: "running" },
  partial: { color: "#ffd60a", label: "partial" },
  stopped: { color: RED, label: "stopped" },
  scheduled: { color: "#64d2ff", label: "scheduled" },
  idle: { color: "#8e8e93", label: "no process" },
};

const SITE = { up: GREEN, warn: "#ffd60a", down: RED };

const dot = (color) => ({
  width: 8, height: 8, borderRadius: 4, background: color, flexShrink: 0,
  boxShadow: `0 0 6px ${color}`,
});

const ago = (epoch) => {
  if (!epoch) return "no commits";
  const s = Date.now() / 1000 - epoch;
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const issues = (srv) => {
  if (!srv.ok) return [`unreachable`];
  return [...srv.down.map((n) => `${n} down`), ...srv.failed.map((n) => `${n} failed`)];
};

const Site = ({ s }) => {
  const color = SITE[s.state];
  const certLow = s.certDays !== null && s.certDays < 14;
  return (
    <div style={row}>
      <div style={rowTop}>
        <span style={dot(color)} />
        <span style={name}>{s.domain}</span>
        <span style={{ fontSize: 11, color }}>{s.code ? `${s.code} · ${s.ms}ms` : "unreachable"}</span>
      </div>
      <div style={meta}>
        {s.certDays !== null && (
          <span style={certLow ? { color: "#ffd60a", opacity: 1 } : null}>cert {s.certDays}d</span>
        )}
        {s.certDays !== null && s.projects.length ? " · " : ""}
        {s.projects.length ? `→ ${s.projects.join(", ")}` : ""}
        {s.error ? ` ${s.error}` : ""}
      </div>
    </div>
  );
};

const Project = ({ p }) => {
  const s = STATUS[p.status];
  return (
    <div style={row}>
      <div style={rowTop}>
        <span style={dot(s.color)} />
        <span style={name}>
          {p.name}
          {p.version ? <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6, fontSize: 11 }}>v{p.version}</span> : null}
        </span>
        <span style={{ fontSize: 11, color: s.color }}>{s.label}</span>
      </div>
      <div style={meta}>
        {p.branch} · {ago(p.lastCommit)}
        {p.dirty ? ` · ${p.dirty} uncommitted` : ""}
        {p.ports.length ? ` · :${p.ports.join(", :")}` : ""}
      </div>
      {p.detected && p.detected.length > 0 && <div style={meta}>{p.detected.join(" · ")}</div>}
      {p.problems && p.problems.length > 0 && (
        <div style={{ ...meta, color: RED, opacity: 0.9 }}>{p.problems.join(", ")} down</div>
      )}
      {p.progress !== null && (
        <>
          <div style={bar}>
            <div style={{ width: `${p.progress}%`, height: "100%", background: "#0a84ff" }} />
          </div>
          <div style={meta}>{p.done}/{p.done + p.todo} done · {p.progress}%</div>
        </>
      )}
    </div>
  );
};

const chipRow = { display: "flex", flexWrap: "wrap", gap: "4px 10px", marginTop: 5, marginLeft: 16 };
const chip = { display: "flex", alignItems: "center", gap: 5, fontSize: 11, opacity: 0.75, whiteSpace: "nowrap" };
const smallDot = (color) => ({ ...dot(color), width: 6, height: 6, borderRadius: 3, boxShadow: "none" });

const Chips = ({ items }) =>
  items.length ? (
    <div style={chipRow}>
      {items.map((it) => (
        <span key={it.key} style={chip} title={it.title}>
          <span style={smallDot(it.color)} />
          {it.label}
        </span>
      ))}
    </div>
  ) : null;

const siteOk = (s) => s.state === "up";
const projOk = (p) => !["stopped", "partial"].includes(p.status) && !(p.problems && p.problems.length);
const siteChip = (s) => ({ key: s.url || s.domain, label: s.domain, color: SITE[s.state], title: `${s.code} · ${s.ms}ms` });
const projChip = (p) => ({ key: p.path, label: p.name, color: STATUS[p.status].color, title: STATUS[p.status].label });

const Server = ({ srv, first }) => {
  const problems = issues(srv);
  const good = srv.ok && srv.allGood && !srv.stale;
  const color = !srv.ok ? RED : good ? GREEN : srv.stale ? "#ffd60a" : RED;
  const sites = srv.sites || [];
  const projects = srv.projects || [];
  const badSites = sites.filter((s) => !siteOk(s));
  const badProjects = projects.filter((p) => !projOk(p));
  return (
    <div style={first ? { marginTop: 10 } : { marginTop: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
      <div style={head}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span style={dot(color)} />
          <span style={{ ...name, fontSize: 13 }}>{srv.name}</span>
        </div>
        <span style={{ fontSize: 11, color }}>
          {!srv.ok ? "nedostupný" : srv.stale ? "stará data" : good ? `${srv.runningServices} služeb` : `${problems.length} problémy`}
        </span>
      </div>
      {(srv.error || (!good && problems.length > 0)) && (
        <div style={{ ...sub, color: srv.ok ? RED : undefined, marginLeft: 16, marginBottom: 6 }}>
          {srv.ok && !srv.stale ? problems.join(" · ") : srv.error}
        </div>
      )}
      {badSites.map((s) => <Site key={s.domain} s={s} />)}
      {badProjects.map((p) => <Project key={p.path} p={p} />)}
      <Chips items={[...sites.filter(siteOk).map(siteChip), ...projects.filter(projOk).map(projChip)]} />
    </div>
  );
};

const groupOk = (g) => g.allGood;

const Group = ({ g, first }) => {
  const servers = g.servers || [];
  const sites = g.sites || [];
  const color = g.allGood ? GREEN : RED;
  const bad = servers.filter((srv) => !(srv.ok && srv.allGood && !srv.stale)).length
    + sites.filter((s) => s.state === "down").length;
  return (
    <div style={first ? { marginTop: 10 } : { marginTop: 16 }}>
      {g.name && (
        <div style={{ ...head, paddingBottom: 6, borderBottom: `2px solid ${color}55` }}>
          <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.3 }}>{g.name}</span>
          <span style={{ fontSize: 11, color }}>{g.allGood ? "vše běží" : `${bad} problém${bad === 1 ? "" : bad < 5 ? "y" : "ů"}`}</span>
        </div>
      )}
      {servers.map((srv, i) => <Server key={srv.key || srv.name} srv={srv} first={i === 0} />)}
      {sites.length > 0 && (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
          <div style={{ ...sub, marginTop: 0, marginLeft: 16 }}>weby bez SSH</div>
          {sites.filter((s) => !siteOk(s)).map((s) => <Site key={s.url} s={s} />)}
          <Chips items={sites.filter(siteOk).map(siteChip)} />
        </div>
      )}
    </div>
  );
};

export const render = ({ output }) => {
  let d;
  try {
    d = JSON.parse(output);
  } catch {
    return <div style={card}>Kontroluji servery…</div>;
  }
  // older fetch.py output had a flat "servers" list
  const groups = d.groups || [{ name: "", servers: d.servers || [], sites: [], allGood: d.allGood }];
  const total = groups.reduce((n, g) => n + (g.servers || []).length, 0);
  const attention = groups.filter((g) => !groupOk(g)).length;
  const headerColor = d.allGood ? GREEN : RED;

  return (
    <div style={card}>
      <div style={head}>
        <div style={title}>Servery · {total}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: headerColor }}>
          <span style={dot(headerColor)} />
          {d.allGood ? "Vše běží" : `${attention} ${attention === 1 ? "skupina potřebuje" : "skupiny potřebují"} pozornost`}
        </div>
      </div>
      {groups.map((g, i) => <Group key={g.name || i} g={g} first={i === 0} />)}
    </div>
  );
};
