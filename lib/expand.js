import {complete} from "./parser.js";

// Use a replacement callback once per original string. Replacement values never
// become patterns, replacement syntax or the input to another substitution.
const placeholder = /<([^<>\r\n]+)>/g;
export function substitute(text, values, remaining = Infinity) {
  return text.replace(placeholder, (whole, name) => {
    const value = values.has(name) ? values.get(name) : whole;
    remaining -= value.length;
    if (remaining < 0) throw new RangeError("Expanded specification is too large");
    return value;
  });
}

function transformStep(step, transform) {
  return {...step, template: step.text, text: transform(step.text),
    table: step.table && step.table.map(row => row.map(transform)),
    docString: step.docString && {...step.docString, mediaType: transform(step.docString.mediaType), content: transform(step.docString.content)}};
}

function references(texts) {
  const links = new Set();
  for (const text of texts) {
    const re = /\[\[([^\[\]\n]+)\]\]/g;
    let match;
    while ((match = re.exec(text))) {
      const target = match[1].split("|")[0].trim();
      if (target) links.add(target);
    }
  }
  return [...links];
}

function collect(scenario, steps) {
  const names = new Map();
  function scan(text, line) {
    for (const [, name] of text.matchAll(placeholder)) if (!names.has(name)) names.set(name, line);
  }
  scan(scenario.name, scenario.line);
  scenario.description.forEach((text, i) => scan(text, scenario.descriptionLines?.[i] ?? scenario.line));
  for (const step of steps) {
    scan(step.text, step.line);
    step.table?.forEach((row, i) => {
      for (const value of row) scan(value, step.tableLines?.[i] ?? step.line);
    });
    if (step.docString) {
      const {line, mediaType, content} = step.docString;
      scan(mediaType,line);
      content.split("\n").forEach((text, i) => scan(text, line + 1 + i));
    }
  }
  return names;
}

function scopeText(item) {
  return item ? [item.name, ...item.description] : [];
}

export function expand(document, options) {
  return complete(expansionSteps(document, options));
}

export function* expansionSteps(document, {maxScenarios = Infinity, maxSteps = Infinity, maxText = Infinity} = {}) {
  const {path} = document;
  const scenarios = [], diagnostics = document.diagnostics.slice();
  const issue = (line, code, message) => diagnostics.push({path, line, code, message});
  let stepCount = 0, size = 0, count = 0;
  for (const feature of document.features) {
    for (const scope of [feature, ...feature.rules]) {
      const rule = scope === feature ? null : scope;
      const backgrounds = [feature.background, rule && rule.background].filter(Boolean);
      const base = backgrounds.flatMap(b => b.steps);
      const context = [...scopeText(feature), ...scopeText(rule), ...backgrounds.flatMap(scopeText)];
      for (const scenario of scope.scenarios) {
        const steps = base.concat(scenario.steps);
        const names = collect(scenario, steps);
        if (scenario.outline && !scenario.examples.length) {
          issue(scenario.line, "no-examples", "Outline has no Examples");
          for (const [name, line] of names) issue(line, "undefined-placeholder", "Undefined <" + name + ">");
        }
        for (const example of scenario.outline ? scenario.examples : [null]) {
          if (++count % 64 === 0) yield;
          const columns = example && example.header || [];
          const known = new Set(columns);
          for (const [name, line] of names) {
            if (!known.has(name)) {
              const where = example ? " in Examples at line " + example.line : "";
              issue(line, "undefined-placeholder", "Undefined <" + name + ">" + where);
            }
          }
          if (example) {
            for (const name of known) {
              if (!names.has(name)) issue(example.headerLine, "unused-column", "Unused example column " + name);
            }
            if (!example.rows.length) issue(example.line, "no-rows", "Examples has no data rows");
            if (example.invalidHeader || known.size !== columns.length || columns.includes("")) continue;
          }
          const tags = [...new Set([...feature.tags, ...(rule ? rule.tags : []), ...scenario.tags,
            ...(example ? example.tags : [])])];
          const sourceText = context.concat(scopeText(example));
          const metadataSize = [...tags, ...sourceText].reduce((total, text) => total + text.length, 0);
          for (const row of example ? example.rows : [null]) {
            if (++count % 64 === 0) yield;
            if (row && row.cells.length !== columns.length) continue;
            stepCount += steps.length;
            if (scenarios.length >= maxScenarios || stepCount > maxSteps) {
              throw new RangeError("Too many expanded scenarios or steps. Split the specification.");
            }
            size += metadataSize;
            if (size > maxText) throw new RangeError("Expanded specification is too large");
            const values = new Map(columns.map((name, i) => [name, row.cells[i]]));
            const texts = sourceText.slice();
            function fill(text) {
              const output = values.size ? substitute(text, values, maxText - size) : text;
              size += output.length;
              if (size > maxText) throw new RangeError("Expanded specification is too large");
              if (output.includes("[[")) texts.push(output);
              return output;
            }
            const name = fill(scenario.name);
            const description = scenario.description.map(fill);
            const concrete = steps.map(step => transformStep(step, fill));
            scenarios.push({path, feature: feature.name, rule: rule ? rule.name : "", tags: tags.slice(),
              name, sourceName: scenario.name, line: scenario.line, rowLine: row ? row.line : null,
              example: example ? example.name : null, description, steps: concrete, links: references(texts)});
          }
        }
      }
    }
  }
  return {scenarios, diagnostics};
}

function escapeCell(value) {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\|/g, "\\|");
}

// Materialize backgrounds as ordinary steps so filtered rows can run independently.
export function toFeature(scenarios, title) {
  return complete(featureSteps(scenarios,title));
}

export function* featureSteps(scenarios, title = "Expanded scenarios") {
  let count = 0;
  const out = ["Feature: " + title];
  for (const sc of scenarios) {
    if (++count % 64 === 0) yield;
    out.push("");
    if (sc.tags.length) out.push("  " + sc.tags.join(" "));
    out.push("  Scenario: " + sc.name.replace(/[\r\n]+/g, " "));
    for (const line of sc.description) out.push("    " + line.replace(/\n/g, " "));
    for (const step of sc.steps) {
      out.push("    " + step.keyword + " " + step.text.replace(/\n/g, " "));
      if (step.table) {
        for (const row of step.table) out.push("      | " + row.map(escapeCell).join(" | ") + " |");
      }
      if (step.docString) {
        const {mediaType, content} = step.docString;
        let {delimiter} = step.docString;
        // A value inserted by Examples may itself contain the literal spelling
        // of an escape. Use the other delimiter so it stays ordinary text.
        if (content.includes(("\\" + delimiter[0]).repeat(3))) {
          delimiter = delimiter === '"""' ? "```" : '"""';
        }
        if (/[\r\n]/.test(mediaType)) throw new Error("Doc String media type must fit on one line.");
        out.push("      " + delimiter + mediaType);
        for (const line of content.split("\n")) {
          out.push("      " + line.split(delimiter).join(("\\" + delimiter[0]).repeat(3)));
        }
        out.push("      " + delimiter);
      }
    }
  }
  return out.join("\n") + "\n";
}
