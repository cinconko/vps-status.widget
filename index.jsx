// ─────────────────────────────────────────────────────────────────────
//  VPS status (Übersicht) — are my services up, and how far along are my projects?
//  fetch.py runs a read-only probe over ssh (see config.json). Refreshes each minute.
// ─────────────────────────────────────────────────────────────────────

export const command =
  '/usr/bin/python3 "$HOME/Library/Application Support/Übersicht/widgets/vps-status.widget/fetch.py"';

export const refreshFrequency = 60000;

export const className = `
  top: 24px;
  right: 24px;
  width: 320px;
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
const head = { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 };
const title = { fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", opacity: 0.6 };
const sub = { fontSize: 11, opacity: 0.5, marginTop: 2 };
const row = { padding: "8px 0", borderTop: "1px solid rgba(255,255,255,0.08)" };
const rowTop = { display: "flex", alignItems: "center", gap: 8 };
const name = { fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const meta = { fontSize: 11, opacity: 0.5, marginTop: 3, marginLeft: 16 };
const bar = { height: 4, borderRadius: 2, background: "rgba(255,255,255,0.12)", marginTop: 6, marginLeft: 16, overflow: "hidden" };

const STATUS = {
  running: { color: "#30d158", label: "running" },
  partial: { color: "#ffd60a", label: "partial" },
  stopped: { color: "#ff453a", label: "stopped" },
  scheduled: { color: "#64d2ff", label: "scheduled" },
  idle: { color: "#8e8e93", label: "no process" },
};

const SITE = { up: "#30d158", warn: "#ffd60a", down: "#ff453a" };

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

export const render = ({ output }) => {
  let d;
  try {
    d = JSON.parse(output);
  } catch {
    return <div style={card}>Checking VPS…</div>;
  }
  if (!d.ok) {
    return (
      <div style={card}>
        <div style={title}>VPS unreachable</div>
        <div style={{ ...sub, marginTop: 6 }}>{d.host}: {d.error}</div>
      </div>
    );
  }

  const attention = d.down.length + d.failed.length;
  const headerColor = d.allGood ? "#30d158" : "#ff453a";

  return (
    <div style={card}>
      <div style={head}>
        <div>
          <div style={title}>VPS · {d.host}</div>
          <div style={sub}>
            {d.runningServices} services running
            {d.stale ? " · stale (showing last good data)" : ""}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: headerColor }}>
          <span style={dot(headerColor)} />
          {d.allGood ? "All up" : `${attention} need attention`}
        </div>
      </div>

      {!d.allGood && (
        <div style={{ ...sub, color: "#ff453a", opacity: 0.9, marginBottom: 6 }}>
          {[...d.down.map((n) => `${n} down`), ...d.failed.map((n) => `${n} failed`)].join(" · ")}
        </div>
      )}

      {d.sites && d.sites.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ ...title, fontSize: 10, margin: "4px 0 2px" }}>Sites</div>
          {d.sites.map((s) => {
            const color = SITE[s.state];
            const certLow = s.certDays !== null && s.certDays < 14;
            return (
              <div key={s.domain} style={row}>
                <div style={rowTop}>
                  <span style={dot(color)} />
                  <span style={name}>{s.domain}</span>
                  <span style={{ fontSize: 11, color }}>
                    {s.code ? `${s.code} · ${s.ms}ms` : "unreachable"}
                  </span>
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
          })}
          <div style={{ ...title, fontSize: 10, margin: "12px 0 2px" }}>Projects</div>
        </div>
      )}

      {d.projects.map((p) => {
        const s = STATUS[p.status];
        return (
          <div key={p.path} style={row}>
            <div style={rowTop}>
              <span style={dot(s.color)} />
              <span style={name}>{p.name}{p.version ? <span style={{ fontWeight: 400, opacity: 0.5, marginLeft: 6, fontSize: 11 }}>v{p.version}</span> : null}</span>
              <span style={{ fontSize: 11, color: s.color }}>{s.label}</span>
            </div>
            <div style={meta}>
              {p.branch} · {ago(p.lastCommit)}
              {p.dirty ? ` · ${p.dirty} uncommitted` : ""}
              {p.ports.length ? ` · :${p.ports.join(", :")}` : ""}
            </div>
            {p.detected && p.detected.length > 0 && (
              <div style={meta}>{p.detected.join(" · ")}</div>
            )}
            {p.problems && p.problems.length > 0 && (
              <div style={{ ...meta, color: "#ff453a", opacity: 0.9 }}>{p.problems.join(", ")} down</div>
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
      })}

      {d.projects.length === 0 && <div style={sub}>No projects found under {d.host}.</div>}
    </div>
  );
};
