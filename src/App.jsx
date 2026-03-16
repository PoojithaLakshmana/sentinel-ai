import { useState, useEffect, useRef } from "react";
import * as d3 from "d3";
import { Shield, Upload, Github, Send, CheckCircle, RefreshCw, ChevronRight, Cpu, Download } from "lucide-react";
import { callClaude, safeJSON, s } from "./api.js";
import {
  CODE_EXTS, readFileText, fetchGitHub,
  buildContext, buildPatchedContext,
  cleanVuln, cleanFix, cleanTest,
} from "./files.js";

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&family=Orbitron:wght@400;600;800;900&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#050810;--s1:#0d1117;--s2:#161b22;--br:#21262d;
  --acc:#00ff88;--acc2:#00cc6a;--cy:#58a6ff;--wa:#ff9f43;
  --cr:#ff3366;--lo:#06d6a0;
  --tx:#e6edf3;--mu:#8b949e;--di:#484f58;
  --mono:'JetBrains Mono',monospace;--disp:'Orbitron',monospace;
}
body{background:var(--bg);color:var(--tx);font-family:var(--mono)}
::-webkit-scrollbar{width:4px;height:4px}
::-webkit-scrollbar-track{background:var(--s1)}
::-webkit-scrollbar-thumb{background:var(--br);border-radius:2px}
::-webkit-scrollbar-thumb:hover{background:var(--acc)}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes fadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
@keyframes slideIn{from{opacity:0;transform:translateX(-6px)}to{opacity:1;transform:translateX(0)}}
@keyframes scanline{0%{top:-2px}100%{top:100%}}
@keyframes bpulse{0%,100%{border-color:var(--acc)}50%{border-color:var(--acc2)}}
.fu{animation:fadeUp .3s ease forwards}
.si{animation:slideIn .25s ease forwards}
.scanning::after{content:'';position:fixed;left:0;right:0;height:2px;background:linear-gradient(90deg,transparent,var(--acc),transparent);animation:scanline 2.5s linear infinite;pointer-events:none;z-index:9999;opacity:.4}
input,textarea{font-family:var(--mono)}
textarea:focus,input:focus{outline:none}
button:active{transform:scale(.97)}
`;

function Spinner({ size, color }) {
  const sz = size || 14;
  const c = color || "var(--acc)";
  return (
    <div style={{ width: sz, height: sz, border: "2px solid " + c + "28", borderTopColor: c, borderRadius: "50%", animation: "spin .7s linear infinite", flexShrink: 0 }} />
  );
}

function Badge({ sev }) {
  const colorMap = { critical: "#ff3366", high: "#ff6b35", medium: "#ffd166", low: "#06d6a0", info: "#58a6ff", exploitable: "#ff3366", blocked: "#06d6a0", partial: "#ffd166" };
  const label = s(sev).toLowerCase();
  const c = colorMap[label] || "#58a6ff";
  return (
    <span style={{ padding: "2px 8px", borderRadius: 3, fontSize: 9, fontWeight: 700, background: c + "1a", color: c, border: "1px solid " + c + "35", fontFamily: "var(--disp)", letterSpacing: ".07em", textTransform: "uppercase", whiteSpace: "nowrap" }}>
      {s(sev)}
    </span>
  );
}

function PipelineBar({ current, done }) {
  const steps = [
    { k: "ingest", lbl: "INGEST", ico: "📥" },
    { k: "analyze", lbl: "SCAN", ico: "🔍" },
    { k: "graph", lbl: "MAP", ico: "🕸️" },
    { k: "remediate", lbl: "FIX", ico: "🔧" },
    { k: "pentest", lbl: "PENTEST", ico: "🎯" },
    { k: "sanity", lbl: "VERIFY", ico: "✅" },
    { k: "report", lbl: "REPORT", ico: "📊" },
  ];
  return (
    <div style={{ display: "flex", alignItems: "center", padding: "8px 16px", background: "var(--s1)", borderBottom: "1px solid var(--br)", gap: 0, overflowX: "auto", flexShrink: 0 }}>
      {steps.map((step, i) => {
        const isDone = done.includes(step.k);
        const isCur = current === step.k;
        const col = isCur ? "var(--acc)" : isDone ? "#00cc6a" : "var(--di)";
        return (
          <div key={step.k} style={{ display: "flex", alignItems: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 5, padding: "4px 9px", borderRadius: 5, border: "1px solid " + (isCur ? "var(--acc)" : isDone ? "#00cc6a40" : "var(--br)"), background: isCur ? "rgba(0,255,136,.07)" : isDone ? "rgba(0,204,106,.04)" : "transparent", color: col, whiteSpace: "nowrap", animation: isCur ? "bpulse 2s ease infinite" : "none", transition: "all .4s" }}>
              {isCur ? <Spinner size={10} /> : <span style={{ fontSize: 11 }}>{step.ico}</span>}
              <span style={{ fontFamily: "var(--disp)", fontSize: 7.5, letterSpacing: ".1em" }}>{step.lbl}</span>
            </div>
            {i < steps.length - 1 && <div style={{ width: 12, height: 1, background: isDone ? "#00cc6a40" : "var(--br)", flexShrink: 0 }} />}
          </div>
        );
      })}
    </div>
  );
}

function KnowledgeGraph({ analysis }) {
  const svgRef = useRef(null);
  useEffect(() => {
    if (!analysis || !svgRef.current) return;
    const el = svgRef.current;
    const W = el.clientWidth || 700;
    const H = el.clientHeight || 420;
    const svg = d3.select(el);
    svg.selectAll("*").remove();

    const nodes = [];
    const links = [];
    const nm = {};

    function addNode(id, label, type, color) {
      if (!nm[id]) {
        const n = { id: id, label: s(label), type: type, color: color };
        nm[id] = n;
        nodes.push(n);
      }
      return nm[id];
    }

    const sevColor = { critical: "#ff3366", high: "#ff6b35", medium: "#ffd166", low: "#06d6a0", info: "#58a6ff" };
    const vulnList = analysis.vulnerabilities || [];
    const maxIdx = vulnList.length - 1;

    // Pass 1: all nodes
    const fileSeen = new Set();
    for (const v of vulnList) { if (v.file) fileSeen.add(v.file); }
    fileSeen.forEach(f => addNode("f:" + f, f.split("/").pop(), "file", "#58a6ff"));

    const owaSeen = new Set();
    for (const v of vulnList) { if (v.owasp_category) owaSeen.add(v.owasp_category); }
    owaSeen.forEach(o => addNode("o:" + o, o, "owasp", "#a78bfa"));

    vulnList.forEach((v, i) => {
      const c = sevColor[s(v.severity).toLowerCase()] || "#58a6ff";
      addNode("v:" + i, v.type || ("Vuln " + i), "vuln", c);
    });

    // Pass 2: links only between existing nodes
    vulnList.forEach((v, i) => {
      if (v.file && nm["f:" + v.file]) links.push({ source: "f:" + v.file, target: "v:" + i, t: "has" });
      if (v.owasp_category && nm["o:" + v.owasp_category]) links.push({ source: "v:" + i, target: "o:" + v.owasp_category, t: "is" });
    });

    for (const corr of (analysis.correlations || [])) {
      if (!corr.vuln_ids || corr.vuln_ids.length < 2) continue;
      const a = Number(corr.vuln_ids[0]);
      const b = Number(corr.vuln_ids[1]);
      if (!isNaN(a) && !isNaN(b) && a >= 0 && b >= 0 && a <= maxIdx && b <= maxIdx && nm["v:" + a] && nm["v:" + b]) {
        links.push({ source: "v:" + a, target: "v:" + b, t: "corr" });
      }
    }

    if (nodes.length === 0) return;

    const g = svg.append("g");
    svg.call(d3.zoom().scaleExtent([.2, 4]).on("zoom", e => g.attr("transform", e.transform)));

    const sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id(d => d.id).distance(80).strength(.5))
      .force("charge", d3.forceManyBody().strength(-180))
      .force("center", d3.forceCenter(W / 2, H / 2))
      .force("collision", d3.forceCollide(30));

    const ls = g.append("g").selectAll("line").data(links).enter().append("line")
      .attr("stroke", d => d.t === "corr" ? "#ff336650" : d.t === "is" ? "#a78bfa35" : "#21262d")
      .attr("stroke-width", d => d.t === "corr" ? 1.5 : 1)
      .attr("stroke-dasharray", d => d.t === "corr" ? "4,3" : "none");

    const ns = g.append("g").selectAll("g").data(nodes).enter().append("g").attr("cursor", "pointer")
      .call(d3.drag()
        .on("start", (e, d) => { if (!e.active) sim.alphaTarget(.3).restart(); d.fx = d.x; d.fy = d.y; })
        .on("drag", (e, d) => { d.fx = e.x; d.fy = e.y; })
        .on("end", (e, d) => { if (!e.active) sim.alphaTarget(0); d.fx = null; d.fy = null; }));

    const getR = d => d.type === "owasp" ? 22 : d.type === "file" ? 12 : 15;
    ns.append("circle").attr("r", getR).attr("fill", d => d.color + "14").attr("stroke", d => d.color).attr("stroke-width", 1.5);
    ns.append("text").text(d => d.type === "file" ? "📄" : d.type === "owasp" ? "🛡️" : "⚡")
      .attr("text-anchor", "middle").attr("dominant-baseline", "central").attr("font-size", d => d.type === "owasp" ? 13 : 10);
    ns.append("text").text(d => d.label.length > 14 ? d.label.slice(0, 12) + ".." : d.label)
      .attr("text-anchor", "middle").attr("dy", d => getR(d) + 11)
      .attr("fill", "#6b7280").attr("font-size", 8).attr("font-family", "JetBrains Mono,monospace");

    sim.on("tick", () => {
      ls.attr("x1", d => d.source.x).attr("y1", d => d.source.y).attr("x2", d => d.target.x).attr("y2", d => d.target.y);
      ns.attr("transform", d => "translate(" + d.x + "," + d.y + ")");
    });

    return () => sim.stop();
  }, [analysis]);

  return (
    <div style={{ width: "100%", height: "100%", background: "var(--bg)", borderRadius: 8, border: "1px solid var(--br)", overflow: "hidden", position: "relative" }}>
      <div style={{ position: "absolute", top: 10, left: 12, display: "flex", gap: 14, zIndex: 10, flexWrap: "wrap" }}>
        {[["#58a6ff","File"],["#ff3366","Vuln"],["#a78bfa","OWASP"],["dashed","Correlation"]].map(([c,l]) => (
          <div key={l} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 9, color: "var(--mu)" }}>
            {c === "dashed"
              ? <div style={{ width: 14, height: 1, borderTop: "2px dashed #ff336650" }} />
              : <div style={{ width: 8, height: 8, borderRadius: "50%", background: c, opacity: .8 }} />}
            {l}
          </div>
        ))}
      </div>
      <div style={{ position: "absolute", bottom: 10, right: 12, fontSize: 9, color: "var(--di)" }}>Drag · Scroll to zoom</div>
      <svg ref={svgRef} width="100%" height="100%" />
    </div>
  );
}

function VulnCard({ v, selected, onClick }) {
  const colorMap = { critical: "#ff3366", high: "#ff6b35", medium: "#ffd166", low: "#06d6a0", info: "#58a6ff" };
  const c = colorMap[s(v.severity).toLowerCase()] || "#58a6ff";
  return (
    <div onClick={onClick} className="si" style={{ padding: "12px 14px", marginBottom: 8, borderRadius: 8, border: "1px solid " + (selected ? c : "var(--br)"), background: selected ? c + "08" : "var(--s1)", cursor: "pointer", transition: "all .2s" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 5, flexWrap: "wrap" }}>
            <Badge sev={v.severity} />
            {v.owasp_category ? <span style={{ fontSize: 9, color: "var(--mu)", background: "var(--s2)", padding: "2px 7px", borderRadius: 3 }}>{s(v.owasp_category)}</span> : null}
            {v.cwe ? <span style={{ fontSize: 9, color: "#a78bfa", background: "rgba(167,139,250,.08)", padding: "2px 7px", borderRadius: 3 }}>{s(v.cwe)}</span> : null}
          </div>
          <div style={{ fontSize: 12, color: "var(--tx)", fontWeight: 600, marginBottom: 3 }}>{s(v.type)}</div>
          <div style={{ fontSize: 11, color: "var(--mu)", lineHeight: 1.65 }}>{s(v.description)}</div>
          {v.file ? <div style={{ fontSize: 10, color: "var(--cy)", marginTop: 5, opacity: .8 }}>📄 {s(v.file)}{v.line ? ":" + s(v.line) : ""}</div> : null}
        </div>
        <ChevronRight size={13} color="var(--di)" style={{ marginTop: 2, transform: selected ? "rotate(90deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
      </div>
      {selected ? (
        <div style={{ marginTop: 12, animation: "fadeUp .2s ease" }}>
          {v.code_snippet ? (
            <div style={{ marginBottom: 9 }}>
              <div style={{ fontSize: 9, color: "var(--mu)", marginBottom: 5, letterSpacing: ".05em" }}>VULNERABLE CODE</div>
              <pre style={{ fontSize: 10, color: c, background: "var(--bg)", padding: 10, borderRadius: 6, border: "1px solid " + c + "20", overflowX: "auto", lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{s(v.code_snippet)}</pre>
            </div>
          ) : null}
          {v.impact ? (
            <div style={{ padding: "8px 12px", background: c + "08", borderRadius: 6, border: "1px solid " + c + "18", fontSize: 11, color: "var(--mu)", lineHeight: 1.6 }}>
              <span style={{ color: c, fontWeight: 600 }}>Impact: </span>{s(v.impact)}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PentestCard({ t, selected, onClick }) {
  const resColor = { exploitable: "#ff3366", blocked: "#06d6a0", partial: "#ffd166" };
  const c = resColor[s(t.result).toLowerCase()] || "#58a6ff";
  return (
    <div onClick={onClick} className="si" style={{ padding: "12px 14px", marginBottom: 8, borderRadius: 8, border: "1px solid " + (selected ? c : "var(--br)"), background: selected ? c + "08" : "var(--s1)", cursor: "pointer", transition: "all .2s" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 5, flexWrap: "wrap" }}>
            <Badge sev={t.result} />
            <Badge sev={t.severity} />
            {t.category ? <span style={{ fontSize: 9, color: "var(--mu)", background: "var(--s2)", padding: "2px 7px", borderRadius: 3 }}>{s(t.category)}</span> : null}
          </div>
          <div style={{ fontSize: 12, color: "var(--tx)", fontWeight: 600, marginBottom: 3 }}>{s(t.attack_name)}</div>
          <div style={{ fontSize: 11, color: "var(--mu)", lineHeight: 1.65 }}>{s(t.description)}</div>
          {t.target_file ? <div style={{ fontSize: 10, color: "var(--cy)", marginTop: 5, opacity: .8 }}>🎯 {s(t.target_file)}</div> : null}
        </div>
        <ChevronRight size={13} color="var(--di)" style={{ marginTop: 2, transform: selected ? "rotate(90deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
      </div>
      {selected ? (
        <div style={{ marginTop: 12, animation: "fadeUp .2s ease", display: "flex", flexDirection: "column", gap: 8 }}>
          {t.payload ? (
            <div>
              <div style={{ fontSize: 9, color: "var(--mu)", marginBottom: 5, letterSpacing: ".05em" }}>PAYLOAD USED</div>
              <pre style={{ fontSize: 10, color: "#ffd166", background: "rgba(255,209,102,.04)", padding: 10, borderRadius: 6, border: "1px solid rgba(255,209,102,.15)", overflowX: "auto", lineHeight: 1.65, whiteSpace: "pre-wrap" }}>{s(t.payload)}</pre>
            </div>
          ) : null}
          {t.evidence ? <div style={{ padding: "8px 12px", background: c + "08", borderRadius: 6, border: "1px solid " + c + "18", fontSize: 11, color: "var(--mu)", lineHeight: 1.6 }}><span style={{ color: c, fontWeight: 600 }}>Evidence: </span>{s(t.evidence)}</div> : null}
          {t.recommendation ? <div style={{ fontSize: 11, color: "var(--lo)", lineHeight: 1.6 }}>💡 {s(t.recommendation)}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  const [stage, setStage] = useState("welcome");
  const [done, setDone] = useState([]);
  const [files, setFiles] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [remediation, setRemediation] = useState(null);
  const [pentest, setPentest] = useState(null);
  const [sanity, setSanity] = useState(null);
  const [selVuln, setSelVuln] = useState(null);
  const [selPT, setSelPT] = useState(null);
  const [tab, setTab] = useState("vulns");
  const [msgs, setMsgs] = useState([{
    role: "assistant",
    content: "👋 I'm Sentinel — your AI security analyst.\n\nUpload files, a folder, or a GitHub URL:\n\n🔍 OWASP Top 10 scan\n💉 SQL Injection, XSS, CSRF, SSRF\n🔑 Hardcoded secrets detection\n🕸️ Threat knowledge graph\n🔧 Auto-remediation with code diffs\n🎯 Pentest runs on PATCHED code to verify fixes held\n✅ Sanity cross-check + security grade\n\nWhat would you like to analyze?"
  }]);
  const [input, setInput] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [ghUrl, setGhUrl] = useState("");
  const [status, setStatus] = useState("");
  const msgsEnd = useRef(null);
  const dropRef = useRef(null);

  useEffect(() => { msgsEnd.current && msgsEnd.current.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  const push = (role, content) => setMsgs(p => [...p, { role, content: s(content) }]);
  const markDone = k => setDone(p => Array.from(new Set([...p, k])));

  const runPipeline = async (fileList) => {
    if (!fileList.length) return;
    const ctx = buildContext(fileList);

    // 1. SCAN
    setStage("analyzing"); setStatus("Scanning for vulnerabilities…");
    push("assistant", "🔍 Scanning " + fileList.length + " files…\nOWASP Top 10 · SQL Injection · XSS · CSRF · SSRF · Path Traversal · Hardcoded Secrets · Auth Flaws");

    const aRaw = await callClaude(
      [{ role: "user", content: "Analyze this codebase for security vulnerabilities. Return ONLY raw JSON starting with { (no markdown, no backticks).\n\nFORMAT:\n{\"summary\":{\"total_files\":" + fileList.length + ",\"total_vulns\":0,\"risk_score\":0,\"languages\":[],\"frameworks\":[]},\"vulnerabilities\":[{\"id\":0,\"type\":\"string\",\"severity\":\"critical|high|medium|low|info\",\"owasp_category\":\"string\",\"file\":\"string\",\"line\":0,\"description\":\"string\",\"code_snippet\":\"string\",\"impact\":\"string\",\"cwe\":\"string\"}],\"correlations\":[{\"vuln_ids\":[0,1],\"relationship\":\"string\",\"combined_risk\":\"string\"}],\"cooccurrences\":[{\"pattern\":\"string\",\"files\":[],\"count\":0}],\"attack_vectors\":[\"string\"]}\n\nCODE:\n" + ctx }],
      "You are an expert security researcher. Find ALL vulnerabilities. Output ONLY raw JSON starting with {."
    ).catch(e => { throw new Error("Scan failed: " + e.message); });

    const aResult = safeJSON(aRaw);
    if (!aResult || !Array.isArray(aResult.vulnerabilities)) throw new Error("Could not parse scan results. Please try again.");

    aResult.vulnerabilities = aResult.vulnerabilities.map(cleanVuln);
    aResult.correlations = (aResult.correlations || []);
    aResult.cooccurrences = (aResult.cooccurrences || []);

    setAnalysis(aResult);
    markDone("ingest"); markDone("analyze");

    const crit = aResult.vulnerabilities.filter(v => v.severity === "critical").length;
    const high = aResult.vulnerabilities.filter(v => v.severity === "high").length;
    push("assistant", "⚡ Scan complete!\n\n📊 Risk Score: " + s(aResult.summary && aResult.summary.risk_score) + "/100\n🔴 Critical: " + crit + "  🟠 High: " + high + "  📝 Total: " + aResult.vulnerabilities.length + "\n\n🕸️ Building threat knowledge graph…");
    setTab("graph");

    // 2. GRAPH
    setStage("graphing"); setStatus("Building knowledge graph…");
    await new Promise(r => setTimeout(r, 1600));
    markDone("graph");
    setTab("vulns");

    // 3. REMEDIATE original code
    setStage("remediating"); setStatus("Generating fixes…");
    push("assistant", "🔧 Remediating " + aResult.vulnerabilities.length + " findings — generating before/after diffs…");

    const topVulns = aResult.vulnerabilities.slice(0, 12);
    let fixResult = { fixes: [], global_recommendations: [] };

    try {
      const fRaw = await callClaude(
        [{ role: "user", content: "Fix these security vulnerabilities. Return ONLY raw JSON starting with {.\n\nFORMAT:\n{\"fixes\":[{\"vuln_id\":0,\"vuln_type\":\"string\",\"file\":\"string\",\"severity\":\"string\",\"original_code\":\"string\",\"fixed_code\":\"string\",\"explanation\":\"string\",\"additional_steps\":\"string\"}],\"global_recommendations\":[\"string\"]}\n\nCODE:\n" + ctx.slice(0, 6000) + "\n\nVULNERABILITIES:\n" + JSON.stringify(topVulns) }],
        "You are a senior security engineer. Output ONLY raw JSON starting with {. No markdown."
      );
      const parsed = safeJSON(fRaw);
      if (parsed && Array.isArray(parsed.fixes) && parsed.fixes.length > 0) {
        parsed.fixes = parsed.fixes.map(cleanFix);
        parsed.global_recommendations = (parsed.global_recommendations || []).map(s);
        fixResult = parsed;
      } else {
        // Retry simplified
        const fRaw2 = await callClaude(
          [{ role: "user", content: "Give security fixes as JSON only starting with {.\n{\"fixes\":[{\"vuln_id\":0,\"vuln_type\":\"\",\"file\":\"\",\"severity\":\"\",\"original_code\":\"\",\"fixed_code\":\"\",\"explanation\":\"\",\"additional_steps\":\"\"}],\"global_recommendations\":[\"\"]}\n\nFix these: " + topVulns.map(v => v.type + " in " + v.file + ": " + v.description).join("; ") }],
          "Output raw JSON only starting with {."
        );
        const p2 = safeJSON(fRaw2);
        if (p2 && Array.isArray(p2.fixes) && p2.fixes.length > 0) {
          p2.fixes = p2.fixes.map(cleanFix);
          p2.global_recommendations = (p2.global_recommendations || []).map(s);
          fixResult = p2;
        }
      }
    } catch (e) {
      push("assistant", "⚠️ Remediation error: " + s(e.message));
    }

    setRemediation(fixResult);
    markDone("remediate");
    push("assistant", "✅ Remediation done! " + fixResult.fixes.length + " code fixes generated.\n\n🎯 Now pentesting the PATCHED code to verify fixes held and catch regressions…");

    // 4. PENTEST on patched code
    setStage("pentesting"); setStatus("Pentesting patched code…");
    const patchedCtx = buildPatchedContext(fileList, fixResult.fixes);

    let ptResult = { tests: [], summary: "", exploitable: 0, blocked: 0, partial: 0 };
    try {
      const ptRaw = await callClaude(
        [{ role: "user", content: "You are a penetration tester verifying security fixes. This is the PATCHED codebase. Test if vulnerabilities were truly resolved and look for regressions or new issues introduced by patches.\n\nTEST CATEGORIES:\n1. Authentication Bypass\n2. SQL/NoSQL Injection\n3. XSS (reflected, stored, DOM)\n4. IDOR / Broken Access Control\n5. SSRF\n6. Command Injection\n7. Path Traversal\n8. Business Logic Flaws\n9. Hardcoded Secrets\n10. Patch Regressions\n\nReturn ONLY raw JSON starting with {:\n{\"summary\":\"string\",\"exploitable\":0,\"blocked\":0,\"partial\":0,\"tests\":[{\"id\":1,\"category\":\"string\",\"attack_name\":\"string\",\"target_file\":\"string\",\"payload\":\"string\",\"result\":\"exploitable|blocked|partial\",\"severity\":\"critical|high|medium|low\",\"description\":\"string\",\"evidence\":\"string\",\"recommendation\":\"string\"}]}\n\nPATCHED CODE:\n" + patchedCtx }],
        "You are a senior penetration tester. Test the PATCHED code. Be specific about what was fixed vs what remains. Output ONLY raw JSON starting with {."
      );
      const pt = safeJSON(ptRaw);
      if (pt && Array.isArray(pt.tests)) {
        pt.tests = pt.tests.map(cleanTest);
        pt.summary = s(pt.summary);
        pt.exploitable = Number(pt.exploitable) || pt.tests.filter(t => t.result === "exploitable").length;
        pt.blocked = Number(pt.blocked) || pt.tests.filter(t => t.result === "blocked").length;
        pt.partial = Number(pt.partial) || pt.tests.filter(t => t.result === "partial").length;
        ptResult = pt;
      }
    } catch (e) {
      push("assistant", "⚠️ Pentest error: " + s(e.message));
    }

    setPentest(ptResult);
    markDone("pentest");
    push("assistant", "🎯 Pentest complete on patched code!\n\n🔴 Still Exploitable: " + ptResult.exploitable + "  🟡 Partial: " + ptResult.partial + "  🟢 Blocked: " + ptResult.blocked + "\n\n" + ptResult.summary + "\n\nRunning final sanity verification…");

    // 5. SANITY cross-validation
    setStage("sanity"); setStatus("Verifying results…");

    const snRaw = await callClaude(
      [{ role: "user", content: "Cross-validate this security audit and produce a final report. Return ONLY raw JSON starting with {.\n\nFORMAT:\n{\"passed\":true,\"score_before\":0,\"score_after\":0,\"reduction_percentage\":0,\"verified_fixes\":[{\"vuln_id\":0,\"status\":\"fixed|partial|needs_review\",\"note\":\"string\"}],\"remaining_concerns\":[\"string\"],\"new_issues_introduced\":[\"string\"],\"overall_assessment\":\"string\",\"grade\":\"A|B|C|D|F\"}\n\nDATA:\n- Original vulnerabilities: " + aResult.vulnerabilities.length + " (critical: " + crit + ", high: " + high + ")\n- Fixes applied: " + fixResult.fixes.length + "\n- Pentest on patched code: " + ptResult.exploitable + " still exploitable, " + ptResult.blocked + " blocked, " + ptResult.partial + " partial\n- Sample fixes: " + JSON.stringify(fixResult.fixes.slice(0, 4)) + "\n- Pentest results: " + JSON.stringify(ptResult.tests.slice(0, 5)) }],
      "You are a CISO-level security auditor. The grade reflects what the pentest found on patched code. Be realistic. Output ONLY raw JSON starting with {."
    ).catch(() => null);

    let sResult = safeJSON(snRaw);
    if (!sResult) {
      const riskBefore = Number(aResult.summary && aResult.summary.risk_score) || 70;
      const riskAfter = Math.max(5, Math.round((ptResult.exploitable / Math.max(aResult.vulnerabilities.length, 1)) * riskBefore));
      sResult = {
        passed: ptResult.exploitable === 0,
        score_before: riskBefore,
        score_after: riskAfter,
        reduction_percentage: Math.round(((riskBefore - riskAfter) / Math.max(riskBefore, 1)) * 100),
        verified_fixes: [],
        remaining_concerns: ptResult.tests.filter(t => t.result === "exploitable").map(t => s(t.description)),
        new_issues_introduced: [],
        overall_assessment: fixResult.fixes.length + " fixes applied. " + ptResult.exploitable + " vulnerabilities remain exploitable after patching.",
        grade: ptResult.exploitable === 0 ? "A" : ptResult.exploitable <= 2 ? "B" : ptResult.exploitable <= 5 ? "C" : "D",
      };
    }

    // Coerce all fields
    sResult.score_before = Number(sResult.score_before) || 0;
    sResult.score_after = Number(sResult.score_after) || 0;
    sResult.reduction_percentage = Number(sResult.reduction_percentage) || 0;
    sResult.overall_assessment = s(sResult.overall_assessment);
    sResult.grade = s(sResult.grade) || "C";
    sResult.remaining_concerns = (Array.isArray(sResult.remaining_concerns) ? sResult.remaining_concerns : []).map(s);
    sResult.new_issues_introduced = (Array.isArray(sResult.new_issues_introduced) ? sResult.new_issues_introduced : []).map(s);
    sResult.verified_fixes = (Array.isArray(sResult.verified_fixes) ? sResult.verified_fixes : []).map(f => ({
      vuln_id: Number(f.vuln_id) || 0,
      status: s(f.status),
      note: s(f.note),
    }));

    setSanity(sResult);
    markDone("sanity"); markDone("report");
    setStage("complete"); setStatus("Audit complete!");
    setTab("report");
    push("assistant", "🎉 Full audit complete!\n\n🏆 Security Grade: " + sResult.grade + "\n📉 Risk: " + sResult.score_before + " → " + sResult.score_after + " (−" + sResult.reduction_percentage + "%)\n\n" + sResult.overall_assessment + "\n\nSee the Report tab for the full summary!");
  };

  const startPipeline = async (fList) => {
    try { await runPipeline(fList); }
    catch (err) { push("assistant", "❌ " + s(err.message) + "\n\nPlease try again."); setStage(files.length ? "complete" : "welcome"); }
  };

  const handleFiles = async (fl) => {
    setStage("uploading"); setStatus("Reading files…");
    const filtered = Array.from(fl).filter(f => CODE_EXTS.some(e => f.name.endsWith(e)));
    if (!filtered.length) { push("assistant", "⚠️ No supported code files found."); setStage("welcome"); return; }
    const read = await Promise.all(filtered.slice(0, 40).map(readFileText));
    setFiles(read); markDone("ingest");
    const hasFolders = read.some(f => f.path.includes("/"));
    const folderName = hasFolders ? read[0].path.split("/")[0] : null;
    push("assistant", "📂 Loaded " + read.length + " files" + (folderName ? " from `" + folderName + "/`" : "") + ":\n" + read.map(f => f.path).slice(0, 8).join("\n") + (read.length > 8 ? "\n…+" + (read.length - 8) + " more" : ""));
    setTimeout(() => startPipeline(read), 300);
  };

  const handleGH = async () => {
    if (!ghUrl.trim()) return;
    setStage("uploading"); setStatus("Fetching repo…");
    push("user", "Analyze: " + ghUrl);
    try {
      const { files: rf, repoName } = await fetchGitHub(ghUrl);
      setFiles(rf); setGhUrl("");
      push("assistant", "📦 Fetched " + rf.length + " files from `" + repoName + "`");
      setTimeout(() => startPipeline(rf), 300);
    } catch (e) { push("assistant", "❌ " + s(e.message)); setStage("welcome"); }
  };

  const handleChat = async () => {
    if (!input.trim() || chatBusy) return;
    const m = input.trim(); setInput(""); push("user", m); setChatBusy(true);
    const ctx2 = analysis
      ? "Security context: risk " + s(analysis.summary && analysis.summary.risk_score) + "/100, " + analysis.vulnerabilities.length + " vulns. Pentest: " + s(pentest && pentest.exploitable) + " still exploitable after patching."
      : "";
    const resp = await callClaude(
      [...msgs.slice(-8).map(m2 => ({ role: m2.role, content: s(m2.content) })), { role: "user", content: m }],
      "You are Sentinel, an expert AI security analyst. Be concise and technical. " + ctx2
    ).catch(() => "Sorry, an error occurred. Please try again.");
    push("assistant", resp); setChatBusy(false);
  };

  useEffect(() => {
    const el = dropRef.current; if (!el) return;
    const pd = e => e.preventDefault();
    const dp = e => { e.preventDefault(); if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); };
    el.addEventListener("dragover", pd); el.addEventListener("drop", dp);
    return () => { el.removeEventListener("dragover", pd); el.removeEventListener("drop", dp); };
  });

  const isRunning = ["uploading","analyzing","graphing","remediating","pentesting","sanity"].includes(stage);
  const pipeStage = { uploading:"ingest", analyzing:"analyze", graphing:"graph", remediating:"remediate", pentesting:"pentest", sanity:"sanity", complete:"report" }[stage] || "ingest";
  const vulns = (analysis && analysis.vulnerabilities) || [];
  const ptTests = (pentest && pentest.tests) || [];
  const counts = {
    critical: vulns.filter(v => v.severity === "critical").length,
    high: vulns.filter(v => v.severity === "high").length,
    medium: vulns.filter(v => v.severity === "medium").length,
    low: vulns.filter(v => v.severity === "low").length,
  };

  const downloadPatched = async () => {
    try {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      const fixes = (remediation && remediation.fixes) || [];

      // Build patch map: filename → fixed code
      const patchMap = {};
      for (const fix of fixes) {
        if (fix.file && fix.fixed_code) {
          patchMap[fix.file] = fix.fixed_code;
          // also index by just the basename in case paths differ
          const base = fix.file.split("/").pop();
          if (base) patchMap[base] = fix.fixed_code;
        }
      }

      // Add patched folder
      const folder = zip.folder("sentinel-patched");
      for (const f of files) {
        const base = f.name;
        const patched = patchMap[f.path] || patchMap[f.name] || patchMap[base];
        // Force UTF-8 string content
        const content = String(patched || f.content || "");
        folder.file(f.path || f.name, content, { binary: false });
      }

      // Add audit report
      const grade = sanity ? String(sanity.grade) : "N/A";
      const scoreBefore = sanity ? String(sanity.score_before) : "?";
      const scoreAfter = sanity ? String(sanity.score_after) : "?";
      const reduction = sanity ? String(sanity.reduction_percentage) : "0";
      const assessment = sanity ? String(sanity.overall_assessment) : "";
      const remaining = ((sanity && sanity.remaining_concerns) || []).map(c => `- ⚠️ ${String(c)}`).join("\n");
      const newIssues = ((sanity && sanity.new_issues_introduced) || []).map(c => `- 🔴 ${String(c)}`).join("\n");
      const fixList = fixes.map(f =>
        `### ${String(f.vuln_type)} — ${String(f.file)} (${String(f.severity)})\n**Fix:** ${String(f.explanation)}\n\n\`\`\`\n// BEFORE\n${String(f.original_code)}\n\n// AFTER\n${String(f.fixed_code)}\n\`\`\``
      ).join("\n\n---\n\n");

      const report = `# 🛡️ Sentinel Security Audit Report

**Grade:** ${grade}
**Risk Score:** ${scoreBefore} → ${scoreAfter} (−${reduction}%)
**Files Scanned:** ${files.length}
**Vulnerabilities Found:** ${vulns.length}
**Fixes Applied:** ${fixes.length}
**Still Exploitable After Patching:** ${pentest ? String(pentest.exploitable) : 0}
**Generated:** ${new Date().toLocaleString()}

---

## Summary

${assessment}

---

## Fixes Applied

${fixList || "No fixes recorded."}

---

## Remaining Concerns

${remaining || "None."}

---

## New Issues Introduced by Patches

${newIssues || "None."}
`;

      folder.file("SENTINEL_REPORT.md", report, { binary: false });

      // Generate zip as base64 then convert — avoids Blob corruption on Windows
      const base64 = await zip.generateAsync({ type: "base64", compression: "DEFLATE" });
      const byteChars = atob(base64);
      const byteArr = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
      const blob = new Blob([byteArr], { type: "application/zip" });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "sentinel-patched.zip";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err) {
      alert("Download failed: " + err.message);
    }
  };

  const resetAll = () => {
    setStage("welcome"); setAnalysis(null); setRemediation(null); setPentest(null); setSanity(null);
    setFiles([]); setDone([]); setSelVuln(null); setSelPT(null); setTab("vulns");
  };

  const gradeColor = { A: "#06d6a0", B: "#58a6ff", C: "#ffd166", D: "#ff9f43", F: "#ff3366" };

  return (
    <>
      <style>{CSS}</style>
      {isRunning ? <div className="scanning" /> : null}
      <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg)", overflow: "hidden" }}>

        {/* HEADER */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 18px", background: "var(--s1)", borderBottom: "1px solid var(--br)", flexShrink: 0, gap: 8 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <div style={{ position: "relative" }}>
              <Shield size={19} color="var(--acc)" />
              {isRunning ? <div style={{ position: "absolute", inset: -3, border: "1px solid var(--acc)", borderRadius: "50%", animation: "pulse 1.5s ease infinite" }} /> : null}
            </div>
            <span style={{ fontFamily: "var(--disp)", fontSize: 13, color: "var(--acc)", letterSpacing: ".18em" }}>SENTINEL</span>
            <span style={{ fontSize: 8, color: "var(--di)" }}>AI SECURITY AGENT</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "3px 8px", borderRadius: 20, border: "1px solid rgba(88,166,255,.2)", background: "rgba(88,166,255,.04)", fontSize: 8, color: "rgba(88,166,255,.7)" }}>
              <Cpu size={8} color="#58a6ff" /> claude-sonnet-4-20250514
            </div>
            {isRunning ? <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--acc)" }}><Spinner size={11} />{status}</div> : null}
            {stage === "complete" && sanity ? <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "#06d6a0" }}><CheckCircle size={13} />Grade: <strong style={{ fontFamily: "var(--disp)", fontSize: 13, color: gradeColor[sanity.grade] || "#58a6ff" }}>{sanity.grade}</strong></div> : null}
            {files.length > 0 ? <span style={{ fontSize: 9, color: "var(--di)" }}>{files.length} files</span> : null}
          </div>
        </div>

        {stage !== "welcome" ? <PipelineBar current={pipeStage} done={done} /> : null}

        {/* BODY */}
        <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>

          {/* LEFT pane */}
          {stage !== "welcome" ? (
            <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", borderRight: "1px solid var(--br)" }}>

              {analysis ? (
                <div style={{ display: "flex", padding: "0 12px", background: "var(--s1)", borderBottom: "1px solid var(--br)", flexShrink: 0, overflowX: "auto" }}>
                  {[
                    { k: "vulns", lbl: "Vulnerabilities", ico: "🛡️", count: vulns.length },
                    { k: "graph", lbl: "Threat Map", ico: "🕸️", count: null },
                    { k: "remediate", lbl: "Fixes", ico: "🔧", count: remediation ? remediation.fixes.length : null },
                    { k: "pentest", lbl: "Pentest", ico: "🎯", count: ptTests.length },
                    { k: "report", lbl: "Report", ico: "📊", count: null },
                  ].map(t => (
                    <button key={t.k} onClick={() => setTab(t.k)} style={{ padding: "9px 11px", background: "none", border: "none", borderBottom: "2px solid " + (tab === t.k ? "var(--acc)" : "transparent"), color: tab === t.k ? "var(--acc)" : "var(--mu)", fontSize: 10, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", gap: 5, transition: "all .2s", whiteSpace: "nowrap" }}>
                      {t.ico} {t.lbl}{t.count != null ? " (" + t.count + ")" : ""}
                    </button>
                  ))}
                </div>
              ) : null}

              <div style={{ flex: 1, overflow: "auto", padding: 14 }}>

                {isRunning && !analysis ? (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 22 }}>
                    <div style={{ position: "relative", width: 68, height: 68 }}>
                      <div style={{ position: "absolute", inset: 0, border: "2px solid var(--acc)", borderRadius: "50%", borderTopColor: "transparent", animation: "spin 1s linear infinite" }} />
                      <div style={{ position: "absolute", inset: 8, border: "2px solid #ff336650", borderRadius: "50%", borderBottomColor: "transparent", animation: "spin .65s linear infinite reverse" }} />
                      <div style={{ position: "absolute", inset: 16, border: "1px solid #58a6ff35", borderRadius: "50%", borderLeftColor: "transparent", animation: "spin 1.5s linear infinite" }} />
                      <Shield size={20} color="var(--acc)" style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%,-50%)" }} />
                    </div>
                    <div style={{ textAlign: "center" }}>
                      <div style={{ color: "var(--acc)", fontFamily: "var(--disp)", fontSize: 10, letterSpacing: ".12em", marginBottom: 7 }}>{status}</div>
                      <div style={{ color: "var(--mu)", fontSize: 10, lineHeight: 2 }}>OWASP Top 10 · SQL Injection · XSS · CSRF<br />SSRF · Secrets · Auth Flaws · Path Traversal</div>
                    </div>
                  </div>
                ) : null}

                {/* VULNS TAB */}
                {tab === "vulns" && analysis ? (
                  <div className="fu">
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 16 }}>
                      {[["critical","#ff3366"],["high","#ff6b35"],["medium","#ffd166"],["low","#06d6a0"]].map(([sv, c]) => (
                        <div key={sv} style={{ padding: "10px 8px", background: "var(--s1)", borderRadius: 8, border: "1px solid " + c + "20", textAlign: "center" }}>
                          <div style={{ fontSize: 22, fontWeight: 800, color: c, fontFamily: "var(--disp)", lineHeight: 1 }}>{counts[sv]}</div>
                          <div style={{ fontSize: 8, color: "var(--mu)", marginTop: 4, letterSpacing: ".1em", textTransform: "uppercase" }}>{sv}</div>
                        </div>
                      ))}
                    </div>
                    {analysis.cooccurrences && analysis.cooccurrences.length > 0 ? (
                      <div style={{ padding: "9px 13px", marginBottom: 12, background: "rgba(88,166,255,.04)", border: "1px solid rgba(88,166,255,.12)", borderRadius: 7 }}>
                        <div style={{ fontSize: 8, color: "var(--cy)", fontFamily: "var(--disp)", letterSpacing: ".08em", marginBottom: 5 }}>CO-OCCURRENCE PATTERNS</div>
                        {analysis.cooccurrences.slice(0, 3).map((co, i) => (
                          <div key={i} style={{ fontSize: 10, color: "var(--mu)", marginBottom: 2 }}>• {s(co.pattern)} <span style={{ color: "var(--cy)" }}>({s(co.count)}x)</span></div>
                        ))}
                      </div>
                    ) : null}
                    {vulns.map((v, i) => <VulnCard key={i} v={v} selected={selVuln === i} onClick={() => setSelVuln(selVuln === i ? null : i)} />)}
                  </div>
                ) : null}

                {/* GRAPH TAB */}
                {tab === "graph" && analysis ? (
                  <div className="fu" style={{ height: "calc(100vh - 200px)" }}>
                    <div style={{ fontSize: 10, color: "var(--mu)", marginBottom: 8 }}>
                      {s(analysis.correlations ? analysis.correlations.length : 0)} correlations · {s(new Set(vulns.map(v => v.owasp_category).filter(Boolean)).size)} OWASP categories · {s(new Set(vulns.map(v => v.file).filter(Boolean)).size)} files
                    </div>
                    <div style={{ height: "calc(100% - 28px)" }}><KnowledgeGraph analysis={analysis} /></div>
                  </div>
                ) : null}

                {/* FIXES TAB */}
                {tab === "remediate" ? (
                  <div className="fu">
                    {!remediation ? (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 180, color: "var(--di)", gap: 8 }}>
                        {isRunning ? <><Spinner /><span>Generating fixes…</span></> : "Waiting for remediation."}
                      </div>
                    ) : (
                      <>
                        {remediation.global_recommendations && remediation.global_recommendations.length > 0 ? (
                          <div style={{ padding: "10px 14px", marginBottom: 14, background: "rgba(88,166,255,.04)", border: "1px solid rgba(88,166,255,.15)", borderRadius: 7 }}>
                            <div style={{ fontSize: 8, color: "var(--cy)", fontFamily: "var(--disp)", letterSpacing: ".08em", marginBottom: 7 }}>GLOBAL RECOMMENDATIONS</div>
                            {remediation.global_recommendations.map((r, i) => <div key={i} style={{ fontSize: 10, color: "var(--mu)", marginBottom: 3, paddingLeft: 10, borderLeft: "2px solid rgba(88,166,255,.25)" }}>• {s(r)}</div>)}
                          </div>
                        ) : null}
                        {remediation.fixes.map((fix, i) => (
                          <div key={i} className="si" style={{ marginBottom: 16, padding: 14, background: "var(--s1)", borderRadius: 9, border: "1px solid var(--br)" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, flexWrap: "wrap", gap: 6 }}>
                              <div style={{ display: "flex", alignItems: "center", gap: 7 }}><Badge sev={fix.severity} /><span style={{ fontSize: 11, color: "var(--tx)", fontWeight: 600 }}>{s(fix.vuln_type)}</span></div>
                              <span style={{ fontSize: 9, color: "var(--cy)" }}>{s(fix.file)}</span>
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 9 }}>
                              <div>
                                <div style={{ fontSize: 8, color: "#ff336870", fontFamily: "var(--disp)", marginBottom: 4 }}>⚠ BEFORE</div>
                                <pre style={{ fontSize: 9, color: "#ff8080", background: "#ff33660a", padding: 9, borderRadius: 5, border: "1px solid #ff336615", overflowX: "auto", lineHeight: 1.65, whiteSpace: "pre-wrap", minHeight: 52 }}>{s(fix.original_code) || "// see description"}</pre>
                              </div>
                              <div>
                                <div style={{ fontSize: 8, color: "#06d6a070", fontFamily: "var(--disp)", marginBottom: 4 }}>✓ AFTER</div>
                                <pre style={{ fontSize: 9, color: "#06d6a0", background: "#06d6a00a", padding: 9, borderRadius: 5, border: "1px solid #06d6a015", overflowX: "auto", lineHeight: 1.65, whiteSpace: "pre-wrap", minHeight: 52 }}>{s(fix.fixed_code) || "// see description"}</pre>
                              </div>
                            </div>
                            <div style={{ fontSize: 10, color: "var(--mu)", lineHeight: 1.65, paddingTop: 8, borderTop: "1px solid var(--br)" }}>
                              💡 {s(fix.explanation)}
                              {fix.additional_steps ? <div style={{ marginTop: 4, color: "var(--cy)", fontSize: 9 }}>📝 {s(fix.additional_steps)}</div> : null}
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                ) : null}

                {/* PENTEST TAB */}
                {tab === "pentest" ? (
                  <div className="fu">
                    {!pentest ? (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 180, color: "var(--di)", gap: 8 }}>
                        {isRunning ? <><Spinner /><span>Pentesting patched code…</span></> : "Pentest not yet run."}
                      </div>
                    ) : (
                      <>
                        <div style={{ padding: "10px 14px", marginBottom: 14, background: "rgba(255,51,102,.04)", border: "1px solid rgba(255,51,102,.12)", borderRadius: 7 }}>
                          <div style={{ fontSize: 8, color: "var(--cy)", fontFamily: "var(--disp)", letterSpacing: ".08em", marginBottom: 6 }}>PENTEST RAN ON PATCHED CODE — verifying fixes + checking regressions</div>
                          <div style={{ display: "flex", gap: 20, marginBottom: 6 }}>
                            {[["🔴 Still Exploitable", pentest.exploitable, "#ff3366"],["🟡 Partial", pentest.partial, "#ffd166"],["🟢 Blocked", pentest.blocked, "#06d6a0"]].map(([label, val, c]) => (
                              <div key={label}><div style={{ fontSize: 9, color: "var(--mu)" }}>{label}</div><div style={{ fontSize: 20, color: c, fontFamily: "var(--disp)", fontWeight: 700 }}>{s(val)}</div></div>
                            ))}
                          </div>
                          {pentest.summary ? <div style={{ fontSize: 10, color: "var(--mu)", lineHeight: 1.6 }}>{s(pentest.summary)}</div> : null}
                        </div>
                        {ptTests.map((t, i) => <PentestCard key={i} t={t} selected={selPT === i} onClick={() => setSelPT(selPT === i ? null : i)} />)}
                      </>
                    )}
                  </div>
                ) : null}

                {/* REPORT TAB */}
                {tab === "report" ? (
                  <div className="fu">
                    {!sanity ? (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 180, color: "var(--di)", gap: 8 }}>
                        {isRunning ? <><Spinner /><span>Generating report…</span></> : "Complete the audit to see the report."}
                      </div>
                    ) : (
                      <>
                        <div style={{ display: "grid", gridTemplateColumns: "90px 1fr", gap: 16, marginBottom: 16, padding: 18, background: "var(--s1)", borderRadius: 10, border: "1px solid var(--br)" }}>
                          <div style={{ textAlign: "center", borderRight: "1px solid var(--br)", paddingRight: 16 }}>
                            <div style={{ fontFamily: "var(--disp)", fontSize: 48, fontWeight: 900, lineHeight: 1, color: gradeColor[sanity.grade] || "#58a6ff" }}>{sanity.grade}</div>
                            <div style={{ fontSize: 8, color: "var(--mu)", marginTop: 3, lineHeight: 1.5 }}>SECURITY<br />GRADE</div>
                          </div>
                          <div>
                            <div style={{ fontSize: 11, color: "var(--tx)", marginBottom: 12, lineHeight: 1.7 }}>{s(sanity.overall_assessment)}</div>
                            <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
                              {[["Risk Before", sanity.score_before, "#ff3366"],["Risk After", sanity.score_after, "#06d6a0"],["Reduction", sanity.reduction_percentage + "%", "var(--acc)"]].map(([label, val, c]) => (
                                <div key={label}><div style={{ fontSize: 9, color: "var(--mu)" }}>{label}</div><div style={{ fontSize: 20, color: c, fontFamily: "var(--disp)", fontWeight: 700 }}>{s(val)}</div></div>
                              ))}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 8, marginBottom: 16 }}>
                          {[["Vulns Found", vulns.length, "var(--cr)"],["Fixes Applied", remediation ? remediation.fixes.length : 0, "var(--acc)"],["Still Exploitable", s(pentest && pentest.exploitable), "#ff6b35"],["Files Scanned", files.length, "var(--cy)"]].map(([label, val, c]) => (
                            <div key={label} style={{ padding: "12px 8px", background: "var(--s1)", borderRadius: 8, border: "1px solid var(--br)", textAlign: "center" }}>
                              <div style={{ fontSize: 22, fontWeight: 800, color: c, fontFamily: "var(--disp)" }}>{s(val)}</div>
                              <div style={{ fontSize: 8, color: "var(--mu)", marginTop: 3 }}>{label}</div>
                            </div>
                          ))}
                        </div>

                        {sanity.verified_fixes && sanity.verified_fixes.length > 0 ? (
                          <div style={{ marginBottom: 12 }}>
                            <div style={{ fontSize: 9, color: "var(--mu)", marginBottom: 6, fontFamily: "var(--disp)", letterSpacing: ".08em" }}>FIX VERIFICATION</div>
                            {sanity.verified_fixes.map((f, i) => (
                              <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 11px", marginBottom: 4, background: "var(--s1)", borderRadius: 5, border: "1px solid var(--br)", fontSize: 10 }}>
                                <span style={{ color: "var(--mu)" }}>Fix #{s(f.vuln_id)} — {s(f.note)}</span>
                                <span style={{ color: f.status === "fixed" ? "#06d6a0" : f.status === "partial" ? "#ffd166" : "#ff9f43", fontSize: 9 }}>
                                  {f.status === "fixed" ? "✅ Fixed" : f.status === "partial" ? "⚠️ Partial" : "🔍 Review"}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {sanity.remaining_concerns && sanity.remaining_concerns.length > 0 ? (
                          <div style={{ padding: "10px 13px", background: "rgba(255,160,67,.04)", border: "1px solid rgba(255,160,67,.18)", borderRadius: 7, marginBottom: 10 }}>
                            <div style={{ fontSize: 8, color: "var(--wa)", fontFamily: "var(--disp)", letterSpacing: ".08em", marginBottom: 6 }}>REMAINING CONCERNS</div>
                            {sanity.remaining_concerns.map((c, i) => <div key={i} style={{ fontSize: 10, color: "var(--mu)", marginBottom: 3 }}>⚠️ {s(c)}</div>)}
                          </div>
                        ) : null}

                        {sanity.new_issues_introduced && sanity.new_issues_introduced.length > 0 ? (
                          <div style={{ padding: "10px 13px", background: "rgba(255,51,102,.04)", border: "1px solid rgba(255,51,102,.18)", borderRadius: 7 }}>
                            <div style={{ fontSize: 8, color: "var(--cr)", fontFamily: "var(--disp)", letterSpacing: ".08em", marginBottom: 6 }}>NEW ISSUES INTRODUCED BY PATCHES</div>
                            {sanity.new_issues_introduced.map((c, i) => <div key={i} style={{ fontSize: 10, color: "var(--mu)", marginBottom: 3 }}>🔴 {s(c)}</div>)}
                          </div>
                        ) : null}

                        {/* ── DOWNLOAD BUTTON ── */}
                        <div style={{ marginTop: 20, paddingTop: 16, borderTop: "1px solid var(--br)" }}>
                          <button onClick={downloadPatched} style={{ width: "100%", padding: "14px", background: "linear-gradient(135deg, rgba(0,255,136,.12), rgba(0,255,136,.06))", border: "1px solid rgba(0,255,136,.35)", borderRadius: 10, color: "var(--acc)", fontSize: 12, fontWeight: 700, cursor: "pointer", fontFamily: "var(--disp)", letterSpacing: ".1em", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, transition: "all .2s" }}
                            onMouseOver={e => { e.currentTarget.style.background = "linear-gradient(135deg, rgba(0,255,136,.2), rgba(0,255,136,.1))"; e.currentTarget.style.borderColor = "var(--acc)"; }}
                            onMouseOut={e => { e.currentTarget.style.background = "linear-gradient(135deg, rgba(0,255,136,.12), rgba(0,255,136,.06))"; e.currentTarget.style.borderColor = "rgba(0,255,136,.35)"; }}>
                            <Download size={16} />
                            DOWNLOAD PATCHED FILES
                          </button>
                          <div style={{ textAlign: "center", fontSize: 9, color: "var(--di)", marginTop: 7 }}>
                            ZIP includes all your files with fixes applied + SENTINEL_REPORT.md
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : null}

              </div>
            </div>
          ) : null}

          {/* RIGHT: chat pane */}
          <div style={{ width: stage === "welcome" ? "100%" : 340, display: "flex", flexDirection: "column", overflow: "hidden", flexShrink: 0 }}>

            {stage === "welcome" ? (
              <div style={{ padding: "32px 20px 16px", maxWidth: 520, margin: "0 auto", width: "100%" }}>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 18 }}>
                  <div style={{ position: "relative", width: 66, height: 66 }}>
                    <div style={{ position: "absolute", inset: 0, border: "1.5px solid var(--acc)", borderRadius: "50%", opacity: .2, animation: "pulse 2.5s ease infinite" }} />
                    <div style={{ position: "absolute", inset: 4, border: "1px solid rgba(0,255,136,.12)", borderRadius: "50%", animation: "pulse 2s ease infinite .3s" }} />
                    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}><Shield size={26} color="var(--acc)" /></div>
                  </div>
                </div>
                <h1 style={{ fontFamily: "var(--disp)", fontSize: 18, color: "var(--acc)", letterSpacing: ".2em", textAlign: "center", marginBottom: 5 }}>SENTINEL</h1>
                <p style={{ fontSize: 9, color: "var(--mu)", textAlign: "center", marginBottom: 26, letterSpacing: ".05em" }}>SCAN → FIX → PENTEST PATCHED CODE → VERIFY</p>

                <div ref={dropRef} style={{ padding: "20px", border: "2px dashed var(--br)", borderRadius: 10, background: "var(--s1)", textAlign: "center", marginBottom: 8, transition: "all .2s" }}
                  onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor = "var(--acc)"; }}
                  onDragLeave={e => { e.currentTarget.style.borderColor = "var(--br)"; }}>
                  <Upload size={20} color="var(--mu)" style={{ display: "block", margin: "0 auto 7px" }} />
                  <div style={{ fontSize: 11, color: "var(--mu)", marginBottom: 3 }}>Drag & drop files or folders here</div>
                  <div style={{ fontSize: 9, color: "var(--di)" }}>JS · TS · Python · Java · PHP · Go · Ruby · SQL · YAML · and more</div>
                </div>

                <div style={{ display: "flex", gap: 7, marginBottom: 12 }}>
                  <label style={{ flex: 1, padding: "7px 10px", background: "var(--s2)", border: "1px solid var(--br)", borderRadius: 7, color: "var(--mu)", fontSize: 10, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", justifyContent: "center", gap: 5, transition: "all .2s" }}
                    onMouseOver={e => { e.currentTarget.style.borderColor = "var(--acc)"; e.currentTarget.style.color = "var(--acc)"; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = "var(--br)"; e.currentTarget.style.color = "var(--mu)"; }}>
                    <Upload size={11} /> Select Files
                    <input type="file" multiple style={{ display: "none" }} onChange={e => e.target.files && e.target.files.length && handleFiles(e.target.files)} />
                  </label>
                  <label style={{ flex: 1, padding: "7px 10px", background: "var(--s2)", border: "1px solid var(--br)", borderRadius: 7, color: "var(--mu)", fontSize: 10, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", justifyContent: "center", gap: 5, transition: "all .2s" }}
                    onMouseOver={e => { e.currentTarget.style.borderColor = "var(--cy)"; e.currentTarget.style.color = "var(--cy)"; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = "var(--br)"; e.currentTarget.style.color = "var(--mu)"; }}>
                    📁 Select Folder
                    <input type="file" webkitdirectory="" mozdirectory="" directory="" style={{ display: "none" }} onChange={e => e.target.files && e.target.files.length && handleFiles(e.target.files)} />
                  </label>
                </div>

                <div style={{ display: "flex", gap: 7, marginBottom: 16 }}>
                  <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 7, padding: "8px 11px", background: "var(--s1)", border: "1px solid var(--br)", borderRadius: 7 }}
                    onFocusCapture={e => e.currentTarget.style.borderColor = "var(--acc)"}
                    onBlurCapture={e => e.currentTarget.style.borderColor = "var(--br)"}>
                    <Github size={12} color="var(--mu)" />
                    <input value={ghUrl} onChange={e => setGhUrl(e.target.value)} onKeyDown={e => e.key === "Enter" && handleGH()}
                      placeholder="github.com/owner/repo  or  owner/repo"
                      style={{ flex: 1, background: "none", border: "none", color: "var(--tx)", fontSize: 10 }} />
                  </div>
                  <button onClick={handleGH} disabled={!ghUrl.trim()} style={{ padding: "8px 16px", background: ghUrl.trim() ? "var(--acc)" : "var(--s2)", border: "none", borderRadius: 7, color: ghUrl.trim() ? "#000" : "var(--di)", fontSize: 10, fontWeight: 700, cursor: ghUrl.trim() ? "pointer" : "default", fontFamily: "var(--mono)", transition: "all .2s" }}>
                    SCAN
                  </button>
                </div>
              </div>
            ) : null}

            {stage !== "welcome" ? (
              <div style={{ padding: "9px 12px", background: "var(--s1)", borderBottom: "1px solid var(--br)", flexShrink: 0 }}>
                <div style={{ fontSize: 8, color: "var(--di)", fontFamily: "var(--disp)", letterSpacing: ".1em", marginBottom: 6 }}>CHAT ASSISTANT</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <label style={{ flex: 1, padding: "5px 8px", background: "var(--s2)", border: "1px solid var(--br)", borderRadius: 5, color: "var(--mu)", fontSize: 9, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                    <Upload size={9} /> Files <input type="file" multiple style={{ display: "none" }} onChange={e => e.target.files && e.target.files.length && handleFiles(e.target.files)} />
                  </label>
                  <label style={{ flex: 1, padding: "5px 8px", background: "var(--s2)", border: "1px solid var(--br)", borderRadius: 5, color: "var(--mu)", fontSize: 9, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                    📁 Folder <input type="file" webkitdirectory="" mozdirectory="" directory="" style={{ display: "none" }} onChange={e => e.target.files && e.target.files.length && handleFiles(e.target.files)} />
                  </label>
                  {stage === "complete" ? (
                    <button onClick={resetAll} style={{ flex: 1, padding: "5px 8px", background: "rgba(0,255,136,.06)", border: "1px solid rgba(0,255,136,.18)", borderRadius: 5, color: "var(--acc)", fontSize: 9, cursor: "pointer", fontFamily: "var(--mono)", display: "flex", alignItems: "center", justifyContent: "center", gap: 4 }}>
                      <RefreshCw size={9} /> New
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div style={{ flex: 1, overflow: "auto", padding: "10px 10px 4px", display: "flex", flexDirection: "column", gap: 8 }}>
              {msgs.map((m, i) => (
                <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: m.role === "user" ? "flex-end" : "flex-start" }}>
                  {m.role === "assistant" ? <div style={{ fontSize: 7, color: "var(--acc)", fontFamily: "var(--disp)", letterSpacing: ".12em", marginBottom: 3, paddingLeft: 2 }}>SENTINEL</div> : null}
                  <div style={{ maxWidth: "90%", padding: "9px 12px", borderRadius: m.role === "user" ? "10px 10px 2px 10px" : "2px 10px 10px 10px", background: m.role === "user" ? "rgba(0,255,136,.07)" : "var(--s1)", border: "1px solid " + (m.role === "user" ? "rgba(0,255,136,.15)" : "var(--br)"), fontSize: 10, lineHeight: 1.75, color: "var(--tx)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    {s(m.content)}
                  </div>
                </div>
              ))}
              {chatBusy ? <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10, color: "var(--mu)", paddingLeft: 3 }}><Spinner size={10} /> Thinking…</div> : null}
              <div ref={msgsEnd} />
            </div>

            <div style={{ padding: "9px 10px", borderTop: "1px solid var(--br)", background: "var(--s1)", flexShrink: 0 }}>
              <div style={{ display: "flex", gap: 7, alignItems: "flex-end" }}>
                <textarea value={input} onChange={e => setInput(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleChat(); } }}
                  placeholder="Ask about vulns, CVEs, OWASP, pentest results…"
                  rows={1} style={{ flex: 1, padding: "7px 10px", background: "var(--s2)", border: "1px solid var(--br)", borderRadius: 7, color: "var(--tx)", fontSize: 10, resize: "none", lineHeight: 1.5, maxHeight: 76, overflowY: "auto", transition: "border-color .2s" }}
                  onFocus={e => e.target.style.borderColor = "var(--acc)"}
                  onBlur={e => e.target.style.borderColor = "var(--br)"} />
                <button onClick={handleChat} disabled={!input.trim() || chatBusy} style={{ padding: "7px 10px", background: "var(--acc)", border: "none", borderRadius: 7, cursor: input.trim() && !chatBusy ? "pointer" : "default", opacity: input.trim() && !chatBusy ? 1 : .3, transition: "all .2s", display: "flex", alignItems: "center" }}>
                  <Send size={13} color="#000" />
                </button>
              </div>
              <div style={{ fontSize: 7, color: "var(--di)", marginTop: 3 }}>⏎ Send · ⇧⏎ New line</div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
