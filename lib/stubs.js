// Cucumber ignores the keyword when matching step text. Keep one definition
// per expression across inherited backgrounds, examples, and conjunctions.
function expression(text, python) {
  const parameters = [];
  const literal = s => python ? s.replace(/[\\^$.*+?()[\]{}|]/g,"\\$&") : s.replace(/[\\{(/]/g,"\\$&");
  let pattern = "", start = 0;
  for (const match of text.matchAll(/<([^<>\r\n]+)>/g)) {
    pattern += literal(text.slice(start,match.index));
    pattern += python ? "(.*?)" : "{}";
    parameters.push("arg"+(parameters.length+1));
    start = match.index + match[0].length;
  }
  return {pattern:pattern+literal(text.slice(start)),parameters};
}

function quoted(value) {
  return JSON.stringify(value).replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");
}

export function definitions(scenarios, target) {
  const python = target === "python", ts = target === "typescript";
  const definitions = new Map(), imports = new Set();
  const visited = new Set();
  for (const sc of scenarios) {
    let phase = "Given";
    for (const step of sc.steps) {
      if (["Given","When","Then"].includes(step.keyword)) phase = step.keyword;
      if (visited.has(step.line)) continue;
      visited.add(step.line);
      const {pattern,parameters} = expression(step.template ?? step.text,python);
      const extra = step.table ? "table" : step.docString ? "docString" : "";
      const prior = definitions.get(pattern);
      if (prior) {
        if (!python && prior.extra !== extra)
          throw new Error("Different arguments for the same step at lines "+prior.line+" and "+step.line+".");
        continue;
      }
      imports.add(phase);
      definitions.set(pattern,{phase,parameters,extra,line:step.line});
    }
  }
  if (!definitions.size) throw new Error("Add steps before generating definitions.");
  const lines = [];
  for (const [pattern,{phase,parameters,extra,line}] of definitions) {
    if (python) {
      const args = ["context",...parameters].join(", ");
      lines.push("@step("+quoted(pattern)+")", "def step_line_"+line+"("+args+"):");
      if (extra) lines.push("    # Read context."+(extra==="table" ? "table" : "text")+" here.");
      lines.push('    raise NotImplementedError("Implement this step")',"");
    } else {
      const args = parameters.map(name=>name+(ts ? ": string" : ""));
      if (extra === "table" && ts) imports.add("type DataTable");
      if (extra) args.push(extra+(ts ? extra === "table" ? ": DataTable" : ": string" : ""));
      lines.push(phase+"("+quoted(pattern)+", function ("+args.join(", ")+") {",'  return "pending";',"});","");
    }
  }
  const preamble = python ? 'from behave import step, use_step_matcher\n\nuse_step_matcher("re")\n\n' :
    'import { '+[...imports].join(", ")+' } from "@cucumber/cucumber";\n\n';
  return preamble + lines.join("\n");
}
