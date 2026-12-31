import {complete} from "./parser.js";

function location(item) {
  return (item.path || "Current document") + ":" + (item.rowLine || item.line);
}

export function lint(result, seen = new Map()) {
  const issues = result.diagnostics.slice();
  const checked = new Set(), uiLines = new Set();
  for (const sc of result.scenarios) {
    const definition = sc.path + "\n" + sc.line;
    const name = sc.name.trim();
    function issue(code, message, line = sc.line) {
      issues.push({path: sc.path, line, code, message});
    }
    // An outline without a parameter in its title legitimately repeats for each row.
    const first = seen.get(name);
    if (!name) {
      issue("name", "Missing scenario name", sc.rowLine || sc.line);
    } else if (first && (first.definition !== definition || /<[^<>]+>/.test(sc.sourceName))) {
      issue("duplicate", "Duplicate scenario “" + name + "” · first at " + first.where, sc.rowLine || sc.line);
    } else if (!first) seen.set(name, {definition, where: location(sc)});
    if (checked.has(definition)) continue;
    checked.add(definition);
    const phases = ["Given", "When", "Then"];
    const found = new Set();
    let previous = -1;
    for (const step of sc.steps) {
      const action = /\b(?:clicks?|double[- ]clicks?|taps?|press(?:es)?|hover(?:s)? over|selects? from)\b/i.exec(step.text);
      if (action && !uiLines.has(step.line) &&
          /\b(?:button|link|checkbox|dropdown|menu|tab|icon|field)\b/i.test(step.text.slice(action.index + action[0].length))) {
        uiLines.add(step.line);
        issue("ui-coupled","Describe the user’s intent instead of a specific UI control.",step.line);
      }
      const index = phases.indexOf(step.keyword);
      if (index < 0) {
        if (previous === -1 && step.keyword !== "*") issue("conjunction", "No preceding step for " + step.keyword, step.line);
        continue;
      }
      if (index < previous && !(previous === 2 && index === 1)) {
        issue("order", step.keyword + " follows " + phases[previous], step.line);
      }
      previous = index;
      found.add(step.keyword);
    }
    for (const phase of phases) if (!found.has(phase)) issue("missing-" + phase.toLowerCase(), "Missing " + phase + " step");
  }
  return issues;
}

export function counts(scenarios, findings) {
  return scenarios + (scenarios === 1 ? " scenario" : " scenarios") + " · " +
    findings + (findings === 1 ? " finding" : " findings");
}

function cell(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/([\\|`*_[\]])/g, "\\$1").replace(/[\r\n]+/g, " ");
}

function source(sc) {
  if (!sc.path) return "Line " + (sc.rowLine || sc.line);
  const path = sc.path.split("/").map(s => encodeURIComponent(s).replace(/\(/g, "%28").replace(/\)/g, "%29")).join("/");
  return "[" + cell(location(sc)) + "](./" + path + "#L" + (sc.rowLine || sc.line) + ")";
}

// Keep only finished Markdown and the index of names between vault reads.
export function createMatrix(limit = Infinity) {
  const seen = new Map(), rows = [], notes = [];
  let size = 0;
  function append(list, text) {
    size += text.length + 1;
    if (size > limit) throw new RangeError("Matrix is too large. Use a smaller project or a document report.");
    list.push(text);
  }
  function warn(issue) {
    append(notes, "- " + cell(location(issue)) + " · " + cell(issue.code) + " — " + cell(issue.message));
  }
  function add(result) { complete(addSteps(result)); }
  function* addSteps(result) {
    let count = 0;
    for (const sc of result.scenarios) {
      if (++count % 64 === 0) yield;
      const reqs = sc.tags.filter(tag => /^@req-.+/i.test(tag));
      const links = sc.links.map(link => "[[" + link.replace(/\|/g, "\\|").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;") + "]]");
      const fields = [source(sc), [sc.feature, sc.rule].filter(Boolean).map(cell).join(" / "),
        cell(sc.name), reqs.map(cell).join(", ") || "—", links.join(", ") || "—",
        sc.tags.map(cell).join(" ") || "—", String(sc.steps.length)];
      append(rows, "| " + fields.join(" | ") + " |");
    }
    for (const item of lint(result, seen)) warn(item);
  }
  function finish() {
    return ["# Traceability matrix", "", counts(rows.length, notes.length), "",
      "| Source | Feature / Rule | Scenario | Requirements | Wiki links | Tags | Steps |",
      "| --- | --- | --- | --- | --- | --- | ---: |", ...rows, "", "## Lint", "",
      ...(notes.length ? notes : ["No findings."]), ""].join("\n");
  }
  return {add, addSteps, warn, finish};
}

export function traceabilityMatrix(results) {
  const matrix = createMatrix();
  for (const result of results) matrix.add(result);
  return matrix.finish();
}
