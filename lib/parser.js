const heading = /^(Feature|Business Need|Ability|Rule|Background|Scenario Outline|Scenario Template|Scenario|Example|Examples|Scenarios)\s*:\s*(\S.*|)$/;
const stepStart = /^(Given|When|Then|And|But|\*)(?:\s+(\S.*)|$)/;
const stringStart = /^("""|```)(.*)$/;

// Gherkin tables only assign special meaning to three escapes. In particular,
// a doubled backslash before a pipe leaves the pipe free to end the cell.
export function tableCells(line) {
  const src = line.trim();
  const cells = [];
  let start = 1;
  for (let i = 1; i < src.length; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === "|") {
      // Trim source padding before decoding. An escaped leading or trailing
      // newline is cell content, and full-width spaces can be table padding.
      cells.push(src.slice(start,i).trim().replace(/\\([n|\\])/g, (_, c) => c === "n" ? "\n" : c));
      start = i + 1;
    }
  }
  return {cells, closed: start === src.length && cells.length > 0};
}

// Synchronous library callers and the editor share the same incremental parser.
export function complete(steps) {
  let step;
  do { step = steps.next(); } while (!step.done);
  return step.value;
}

function* blocks(lines, markdown, issue) {
  if (!markdown) return [[0, lines.length]];
  const spans = [];
  let fence = null, doc = "", afterStep = false, yaml = false;
  for (let i = 0; i < lines.length; i++) {
    if (i && i % 512 === 0) yield;
    const raw = lines[i], text = raw.trim();
    if (!i && /^---[ \t]*$/.test(raw)) { yaml = true; continue; }
    if (yaml) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(raw)) yaml = false;
      continue;
    }
    if (!fence) {
      const start = /^ {0,3}(`{3,}|~{3,})/.exec(raw);
      if (start) {
        const info = raw.slice(start[0].length).trimStart();
        if (start[1][0] === "`" && info.includes("`")) continue;
        fence = {begin: i + 1, mark: start[1], wanted: /^(?:gherkin|feature)(?:\s|$)/i.test(info)};
        doc = "";
        afterStep = false;
      }
      continue;
    }
    if (doc) {
      if (text === doc) doc = "";
      continue;
    }
    // Markdown permits a longer closing fence and up to three leading spaces.
    // A deeper, indented backtick argument still belongs to the preceding step.
    const closes = text.startsWith(fence.mark) && /^ {0,3}(?:`+|~+)[ \t]*$/.test(raw);
    if (fence.wanted && afterStep && stringStart.test(text) && !closes) {
      doc = text.slice(0, 3);
      afterStep = false;
      continue;
    }
    if (closes) {
      if (fence.wanted) spans.push([fence.begin, i]);
      fence = null;
    } else if (text && text[0] !== "#") afterStep = stepStart.test(text);
  }
  if (fence && fence.wanted) {
    issue(fence.begin, "unclosed-fence", "Close the Gherkin fence");
    spans.push([fence.begin, lines.length]);
  }
  return spans;
}

function* parseBlock(lines, start, end, result, issue) {
  let feature = null, rule = null, scenario = null, examples = null, step = null, describing = null;
  let tags = [], tagLine = 0;
  function rejectTags() {
    if (tags.length) issue(tagLine, "tags", "Tags must precede a feature, rule, scenario or examples");
    tags = [];
  }
  for (let i = start; i < end; i++) {
    if (i && i % 256 === 0) yield;
    const line = i + 1, raw = lines[i], text = raw.trim();
    if (!text) continue;
    if (text[0] === "#") {
      if (/^#\s*language\s*:/.test(text) && !/^#\s*language\s*:\s*en\s*$/i.test(text)) {
        issue(line, "language", "Only English Gherkin keywords are supported");
      }
      result.comments.push({line, text: text.slice(1).trim()});
      continue;
    }
    if (text[0] === "@") {
      if (!tags.length) tagLine = line;
      for (const tag of text.split(/\s+/)) {
        if (!/^@[^@\s]+$/.test(tag)) issue(line, "tag", "Malformed tag " + tag);
        else tags.push(tag);
      }
      continue;
    }
    const header = heading.exec(text);
    if (header) {
      const [, keyword, name] = header;
      const item = {keyword, name, tags: [...new Set(tags)], line, description: [], descriptionLines: []};
      if (keyword === "Background") rejectTags();
      tags = [];
      describing = item;
      step = null;
      if (["Feature","Business Need","Ability"].includes(keyword)) {
        if (feature) issue(line, "feature", "Use one feature per file or fence");
        feature = {...item, rules: [], scenarios: [], background: null};
        result.features.push(feature);
        rule = scenario = examples = null;
      } else if (!feature) {
        issue(line, "feature", keyword + " requires a Feature");
      } else if (keyword === "Rule") {
        rule = {...item, scenarios: [], background: null};
        feature.rules.push(rule);
        scenario = examples = null;
      } else if (keyword === "Examples" || keyword === "Scenarios") {
        if (!scenario || !scenario.outline) {
          issue(line, "examples", "Examples require a Scenario Outline");
          examples = null;
        } else {
          examples = {...item, header: null, rows: []};
          scenario.examples.push(examples);
        }
      } else {
        const owner = rule || feature;
        examples = null;
        scenario = {...item, steps: [], examples: [], outline: /Outline|Template/.test(keyword)};
        if (keyword === "Background") {
          if (owner.background || owner.scenarios.length || (owner === feature && feature.rules.length)) {
            issue(line, "background", "A single Background must precede the scenarios in its scope");
          }
          if (!owner.background) owner.background = scenario;
        } else owner.scenarios.push(scenario);
      }
      continue;
    }
    rejectTags();
    const colon = /^(Given|When|Then|And|But|\*)[ \t]*:/.exec(text);
    if (colon) {
      issue(line, "step-colon", "Remove the colon after " + colon[1] + " so the runner recognizes this step.");
      step = describing = null;
      continue;
    }
    const match = stepStart.exec(text);
    if (match) {
      describing = null;
      if (!scenario || examples) {
        issue(line, "step", "Put the step in a scenario or background");
        step = null;
        continue;
      }
      step = {keyword: match[1], text: match[2] || "", line, table: null, docString: null};
      scenario.steps.push(step);
      if (!step.text) issue(line, "empty-step", "Step text is empty");
      continue;
    }
    if (text[0] === "|") {
      describing = null;
      const {cells, closed} = tableCells(raw);
      if (!closed) issue(line, "table", "A table row must end with an unescaped pipe");
      if (examples) {
        if (!examples.header) {
          examples.header = cells;
          examples.headerLine = line;
          if (!closed) examples.invalidHeader = true;
          if (cells.some(c => !c) || new Set(cells).size !== cells.length) {
            issue(line, "header", "Example column names must be unique and nonempty");
          }
        } else if (closed) {
          if (cells.length !== examples.header.length) {
            const missing = examples.header.slice(cells.length, cells.length+4);
            const detail = missing.length ? " · missing " + missing.join(", ") : " · extra cells";
            issue(line, "width", "Example row width differs from header" + detail);
          }
          examples.rows.push({line, cells});
        }
      } else if (step && !step.docString) {
        if (!step.table) { step.table = []; step.tableLines = []; }
        if (step.table.length && step.table[0].length !== cells.length) issue(line, "width", "Step table rows have different widths");
        step.table.push(cells);
        step.tableLines.push(line);
      } else issue(line, "table", "Attach a data table to a step or Examples");
      continue;
    }
    const str = stringStart.exec(text);
    if (str) {
      describing = null;
      const delimiter = str[1], indent = raw.length - raw.trimStart().length, body = [];
      // Decode either spelling once. A literal preceding backslash must not
      // turn the decoded delimiter into a second escape.
      const escaped = delimiter === '"""' ? /\\"\\"\\"|\\"""/g : /\\`\\`\\`|\\```/g;
      while (++i < end && lines[i].trim() !== delimiter) {
        const content = lines[i], leading = content.length - content.trimStart().length;
        body.push(content.slice(Math.min(indent, leading)).replace(escaped, delimiter));
      }
      if (i === end) issue(line, "doc-string", "Unclosed Doc String");
      if (step && !step.table && !step.docString) {
        step.docString = {line, delimiter, mediaType: str[2].trim(), content: body.join("\n")};
      } else issue(line, "doc-string", "A step accepts only one argument");
      continue;
    }
    if (describing) {
      describing.description.push(text);
      describing.descriptionLines.push(line);
    } else issue(line, "syntax", "Unexpected text " + text.slice(0, 80));
  }
  rejectTags();
  if (!feature) issue(start < end ? start + 1 : start, "feature", "Missing Feature heading");
}

export function parseGherkin(text, options) {
  return complete(parseSteps(text, options));
}

export function* parseSteps(text, {path = "", markdown = /\.(md|markdown)$/i.test(path)} = {}) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
  const result = {path, features: [], diagnostics: [], comments: []};
  const issue = (line, code, message) => result.diagnostics.push({path, line, code, message});
  const spans = yield* blocks(lines, markdown, issue);
  for (const [start, end] of spans) yield* parseBlock(lines, start, end, result, issue);
  return result;
}
