import {definitions} from "./lib/stubs.js";
import {compileTags} from "./lib/tags.js";
import {featureSteps} from "./lib/expand.js";
import {lint, createMatrix, counts} from "./lib/report.js";
import {createScan, matrixLimit, specSteps} from "./lib/vault.js";

function relativePath(info) {
  const path = info.path || "";
  const prefix = info.root && info.root.replace(/\/$/, "") + "/";
  if (prefix && path.startsWith(prefix)) return path.slice(prefix.length);
  return path.split("/").pop() || "current.md";
}

function choicesFor(result) {
  const issues = lint(result);
  const choices = issues.map(item => ({
    title: item.message, detail: `Line ${item.line} · ${item.code}`, data: {line: item.line}
  }));
  for (const sc of result.scenarios) {
    const line = sc.rowLine || sc.line;
    choices.push({title: sc.name || "Unnamed scenario", detail: `Line ${line} · ${sc.steps.length} steps · ${sc.tags.join(" ")}`,
      data: {line}});
  }
  return {choices, placeholder: counts(result.scenarios.length, issues.length) + " · jump to line"};
}

function* prepare(command, text, path) {
  const result = yield* specSteps(text, path);
  if (!result.scenarios.length && !result.diagnostics.length) return {notice:"No Gherkin scenarios found"};
  if (command === "matrix") {
    const report = createMatrix(matrixLimit);
    yield* report.addSteps(result);
    return {text:report.finish(), title:"Traceability matrix"};
  }
  const inspect = command === "inspect" || result.diagnostics.some(d => d.code !== "unused-column");
  if (["javascript","typescript","python"].includes(command) && !inspect)
    return {text:definitions(result.scenarios,command), title:"Step definitions"};
  if (command === "expand" && !inspect)
    return {text:yield* featureSteps(result.scenarios), title:"Expanded feature"};
  const picker = inspect ? {mode:"filter", ...choicesFor(result)} :
    {mode:"prompt", placeholder:"(@smoke and not @wip) or @api"};
  return {inspect, result, picker};
}

function* filtered(result, query) {
  const matches = compileTags(query || "");
  const subset = result.scenarios.filter(sc => matches(sc.tags));
  if (!subset.length) return {notice:"No matching scenarios"};
  return {text:yield* featureSteps(subset),
    title:subset.length === 1 ? "1 matching scenario" : subset.length + " matching scenarios"};
}

export function onLoad({mardo, doc}) {
  let scene = [], revision = 0, pending = null, scan = null, job = null;
  const info = () => mardo.editorInfo({editor: doc.id});
  function isCurrent(state) {
    const current = info();
    return current && !current.capped && current.focused !== false &&
      current.window === state.window && current.root === state.root && current.path === state.path;
  }
  function reset() {
    revision++;
    scene = [];
    pending = scan = job = null;
    return revision;
  }
  function notice(text) {
    const current = info();
    scene = current ? [{id: "spec-" + revision, kind: "text", at: {window: current.window, place: "modal"}, text}] : [];
  }
  function problem(error, turn) {
    if (revision === turn) {
      scan = job = null;
      notice(error.code === "cap_exceeded" ? "Report exceeds the Mardo size limit" : error.message);
    }
  }
  async function copy(text, title, turn, state) {
    if (revision !== turn || !isCurrent(state) || doc.version !== state.version) return;
    const ok = await mardo.clipboard({mode:"write", text});
    if (turn === revision && isCurrent(state) && doc.version === state.version)
      notice(ok ? title + " copied" : "Clipboard write declined");
  }
  async function advance(turn) {
    const state = job;
    if (!isCurrent(state) || doc.version !== state.version) return reset();
    try {
      const until = Date.now() + 5;
      do {
        const step = state.steps.next();
        if (!step.done) continue;
        job = null;
        scene = [];
        const value = step.value;
        if (value.notice) return notice(value.notice);
        if (value.picker) {
          pending = {...state, result:value.result, inspect:value.inspect};
          scene = [{id:"query-" + turn, kind:"picker", at:{window:state.window}, ...value.picker}];
          return;
        }
        return await copy(value.text,value.title,turn,state);
      } while (Date.now() < until);
      state.id = "spec-batch-" + turn + "-" + (++state.index);
      scene = [{id:state.id, kind:"alarm", at:{scope:"session"}, time:Date.now()+1}];
    } catch (error) { problem(error,turn); }
  }
  async function runBatch(turn) {
    const active = scan;
    if (!active) return;
    try {
      const state = await active.task.batch(() => turn === revision && isCurrent(active) && doc.version === active.version);
      if (turn !== revision) return;
      const current = info();
      if (!isCurrent(active) || doc.version !== active.version) {
        reset();
        if (isCurrent(active)) notice("Source changed. Run the vault command again.");
        return;
      }
      if (state.done) {
        scan = null;
        return await copy(active.task.finish(), "Vault report", turn, active);
      }
      active.id = "batch-" + turn + "-" + (++active.index);
      scene = [{id: active.id, kind: "alarm", at: {scope: "session"}, time: Date.now() + 10},
        {id: "progress-" + turn, kind: "text", at: {window: current.window, place: "top-right"},
          text: `Gherkin · ${state.count} files · Cancel`, click: {cancel: true}}];
    } catch (error) { problem(error, turn); }
  }
  async function command({command, editor, window}) {
    if (editor && doc.id !== editor) return;
    const turn = reset();
    try {
      const current = info();
      if (!current || current.capped || current.focused === false || (window && window !== current.window)) return;
      if (doc.length > 524288) return notice("Open a specification up to 512 Ki UTF-16 units");
      const state = {version:doc.version, path:current.path, window:current.window, root:current.root, index:0};
      const path = relativePath(current);
      const text = doc.readText({all: true});
      if (command === "vault") {
        const project = current.root && mardo.project({root: current.root});
        if (!project) return notice("Open a project folder to scan its specifications");
        const active = current.path ? {path, text} : null;
        scan = {...state, task:createScan(project, active)};
        return await runBatch(turn);
      }
      job = {...state, steps:prepare(command,text,path)};
      return await advance(turn);
    } catch (error) { problem(error, turn); }
  }
  async function pick({id, data, cancelled, query}) {
    if (!pending || !scene.length || id !== scene[0].id) return;
    const state = pending, turn = reset();
    if (cancelled || !isCurrent(state)) return;
    try {
      if (doc.version !== state.version) return notice("Specification changed. Run the command again.");
      if (state.inspect) {
        if (data) doc.select({range: doc.lineAt({line: data.line - 1}).range, align: "center"});
        return;
      }
      job = {...state, steps:filtered(state.result,query)};
      return await advance(turn);
    } catch (error) { problem(error, turn); }
  }
  return {
    on: {command, pick,
      alarm({id}) {
        if (job && job.id === id) return advance(revision);
        if (scan && scan.id === id) return runBatch(revision);
      },
      dismiss({id}) { if (scene.length && scene[0].id === id) reset(); },
      click({id}) { if (scan && id === "progress-" + revision) reset(); }
    },
    onRender() { return scene; },
    onUnload() { reset(); }
  };
}
