// ─────────────────────────────────────────────────────────────────────
//  VPS status (Übersicht) — are my servers and sites up?
//  fetch.py probes every server in config.json over ssh (read-only), in parallel.
//  Per group: problems first (full rows), then all sites, then one line per server.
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

// ── tokens ───────────────────────────────────────────────────────────
const RED = "#ff453a";
const GREEN = "#30d158";
const YELLOW = "#ffd60a";
const BLUE = "#64d2ff";
const GREY = "#8e8e93";
const LINE = "1px solid rgba(255,255,255,0.08)";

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
const sub = { fontSize: 11, opacity: 0.5, marginTop: 2 };
const row = { padding: "7px 0", borderTop: LINE };
const rowTop = { display: "flex", alignItems: "center", gap: 8 };
const name = { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const meta = { fontSize: 11, opacity: 0.5, marginTop: 3, marginLeft: 16 };
const line = { display: "flex", alignItems: "flex-start", gap: 6, padding: "6px 0", borderTop: LINE };
const chips = { display: "flex", flexWrap: "wrap", gap: "3px 10px", flex: 1, minWidth: 0 };
const chip = { display: "flex", alignItems: "center", gap: 5, fontSize: 11, opacity: 0.8, whiteSpace: "nowrap" };

const dot = (color) => ({
  width: 8, height: 8, borderRadius: 4, background: color, flexShrink: 0,
  boxShadow: `0 0 6px ${color}`,
});
const smallDot = (color) => ({ ...dot(color), width: 6, height: 6, borderRadius: 3, boxShadow: "none" });

// ── helpers ──────────────────────────────────────────────────────────
const ago = (epoch) => {
  if (!epoch) return "bez commitů";
  const s = Date.now() / 1000 - epoch;
  if (s < 3600) return `před ${Math.max(1, Math.floor(s / 60))} min`;
  if (s < 86400) return `před ${Math.floor(s / 3600)} h`;
  return `před ${Math.floor(s / 86400)} d`;
};
const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

const serverOk = (srv) => srv.ok && srv.allGood && !srv.stale;
const siteOk = (s) => s.state === "up";
const projOk = (p) => !["stopped", "partial"].includes(p.status) && !(p.problems && p.problems.length);
const bareDomain = (d) => d.replace(/^www\./, "");

// ── rows for things that need attention ──────────────────────────────
const SiteRow = ({ s, where }) => {
  const color = SITE[s.state];
  const certLow = s.certDays !== null && s.certDays < 14;
  const bits = [
    s.certDays !== null ? `cert ${s.certDays} d` : null,
    where,
    s.projects && s.projects.length ? `→ ${s.projects.join(", ")}` : null,
    s.error,
  ].filter(Boolean);
  return (
    <div style={row}>
      <div style={rowTop}>
        <span style={dot(color)} />
        <span style={name}>{bareDomain(s.domain)}</span>
        <span style={{ fontSize: 11, color }}>{s.code ? `${s.code} · ${s.ms} ms` : "nedostupný"}</span>
      </div>
      <div style={{ ...meta, color: certLow ? YELLOW : undefined, opacity: certLow ? 1 : 0.5 }}>{bits.join(" · ")}</div>
    </div>
  );
};

const ProjectRow = ({ p, where }) => {
  const st = STATUS[p.status];
  return (
    <div style={row}>
      <div style={rowTop}>
        <span style={dot(st.color)} />
        <span style={name}>
          {p.name}
          <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6, fontSize: 11 }}>{where}</span>
        </span>
        <span style={{ fontSize: 11, color: st.color }}>{st.label}</span>
      </div>
      {p.problems && p.problems.length > 0 && (
        <div style={{ ...meta, color: RED, opacity: 0.9 }}>{p.problems.join(", ")} neběží</div>
      )}
      <div style={meta}>
        {[p.detected && p.detected.join(" · "), p.ports.length ? `:${p.ports.join(", :")}` : null, ago(p.lastCommit)]
          .filter(Boolean).join(" · ")}
      </div>
    </div>
  );
};

const ServerDownRow = ({ srv }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(srv.ok ? YELLOW : RED)} />
      <span style={name}>{srv.name}</span>
      <span style={{ fontSize: 11, color: srv.ok ? YELLOW : RED }}>{srv.ok ? "stará data" : "nedostupný"}</span>
    </div>
    <div style={meta}>{srv.error}</div>
  </div>
);

const FailedUnitsRow = ({ srv }) => (
  <div style={row}>
    <div style={rowTop}>
      <span style={dot(RED)} />
      <span style={name}>{srv.failed.join(", ")}</span>
      <span style={{ fontSize: 11, color: RED }}>selhalo</span>
    </div>
    <div style={meta}>systemd · {srv.name}</div>
  </div>
);

// ── compact lines for things that are fine ───────────────────────────
const Chips = ({ items }) => (
  <div style={chips}>
    {items.map((it) => (
      <span key={it.key} style={chip} title={it.title}>
        <span style={smallDot(it.color)} />
        {it.label}
      </span>
    ))}
  </div>
);

// ── one group (e.g. Moje / Klienti) ──────────────────────────────────
const Group = ({ g, first }) => {
  const servers = g.servers || [];
  const live = servers.filter((srv) => srv.ok);

  // every site in the group, wherever it's hosted
  const sites = [
    ...live.flatMap((srv) => (srv.sites || []).map((s) => ({ ...s, where: srv.name }))),
    ...(g.sites || []).map((s) => ({ ...s, where: "mimo server" })),
  ].sort((a, b) => bareDomain(a.domain).localeCompare(bareDomain(b.domain)));

  const problems = [
    ...servers.filter((srv) => !srv.ok || srv.stale).map((srv) => <ServerDownRow key={`srv-${srv.key}`} srv={srv} />),
    ...live.filter((srv) => srv.failed && srv.failed.length).map((srv) => <FailedUnitsRow key={`unit-${srv.key}`} srv={srv} />),
    ...sites.filter((s) => !siteOk(s)).map((s) => <SiteRow key={`site-${s.url || s.domain}`} s={s} where={s.where} />),
    ...live.flatMap((srv) =>
      (srv.projects || []).filter((p) => !projOk(p)).map((p) => <ProjectRow key={`p-${srv.key}-${p.path}`} p={p} where={srv.name} />)),
  ];

  const okSites = sites.filter(siteOk);
  const color = g.allGood ? GREEN : RED;

  return (
    <div style={{ marginTop: first ? 12 : 18 }}>
      {g.name && (
        <div style={{ ...head, paddingBottom: 5, borderBottom: `2px solid ${color}55` }}>
          <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: 0.3 }}>{g.name}</span>
          <span style={{ fontSize: 11, color }}>
            {problems.length ? `${problems.length} ${plural(problems.length, "problém", "problémy", "problémů")}` : "vše běží"}
          </span>
        </div>
      )}

      {problems}

      {okSites.length > 0 && (
        <div style={line}>
          <span style={label}>Weby</span>
          <Chips items={okSites.map((s) => ({
            key: s.url || s.domain,
            label: bareDomain(s.domain),
            color: s.certDays !== null && s.certDays < 14 ? YELLOW : GREEN,
            title: `${s.code} · ${s.ms} ms · ${s.where}${s.certDays !== null ? ` · cert ${s.certDays} d` : ""}`,
          }))} />
        </div>
      )}

      {live.filter((srv) => !srv.stale).map((srv) => (
        <div key={srv.key || srv.name} style={line}>
          <span style={{ ...label, opacity: 0.75, textTransform: "none", letterSpacing: 0, fontSize: 11, fontWeight: 700 }} title={`${srv.runningServices} ${plural(srv.runningServices, "služba", "služby", "služeb")} běží`}>
            {srv.name}
          </span>
          <Chips items={(srv.projects || []).filter(projOk).map((p) => ({
            key: p.path, label: p.name, color: STATUS[p.status].color, title: STATUS[p.status].label,
          }))} />
        </div>
      ))}
    </div>
  );
};

// ── widget ───────────────────────────────────────────────────────────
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
  const bad = groups.filter((g) => !g.allGood).length;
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
      {groups.map((g, i) => <Group key={g.name || i} g={g} first={i === 0} />)}
    </div>
  );
};
