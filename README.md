# Gherkin Specs

Turn English Gherkin into concrete scenarios, check their structure and trace requirements across a Mardo project. Runs offline in Mardo 1.2.8+.

```sh
mardo plugin install mardo.gherkin-specs
```

For a local checkout, run `mardo plugin install ./gherkin-specs` from its parent folder. The plugin uses `clipboard` for copy commands and `files` to read the project when you request a vault report. It never writes to the project.

## Try it

Save the contents of this block in a `.feature` file, or keep the `gherkin` fence in a `.md` or `.markdown` note.

```gherkin
@req-42 @api
Feature: Reserve inventory
  [[Stock policy]]

  Background:
    Given a signed-in buyer

  @v2
  Rule: Hold available stock
    Scenario Outline: Reserve <count> books
      When I reserve <count> books
      Then the response contains
        """application/json
        {"status":"<status>"}
        """

      @smoke
      Examples: In stock
        | count | status |
        | 2     | held   |

      @wip
      Examples: Insufficient stock
        | count | status  |
        | 20    | refused |
```

Run **Gherkin — Copy scenarios by tag expression…** with `@api and @v2 and not @wip`. Paste the result into a feature file to get **Reserve 2 books** with the login step, inherited tags and JSON response.

## Commands

| Command | Result |
| --- | --- |
| Inspect scenarios and lint | Search findings and expanded rows. Choose one to jump to its source line. |
| Copy expanded scenarios | Copy one runnable feature with backgrounds materialized as steps. |
| Copy scenarios by tag expression… | Filter the expanded scenarios before copying. Empty input selects all. |
| Copy JavaScript / TypeScript step definitions | Copy Cucumber.js stubs with anonymous parameters for outline values and typed DataTable or Doc String arguments in TypeScript. |
| Copy Python step definitions | Copy Behave regular-expression steps with positional captures and notes for `context.table` and `context.text`. |
| Copy traceability matrix | Copy Markdown with source paths, line numbers, feature, rule, scenario, `@req-*` tags, wiki links, step counts and findings. |
| Copy vault matrix and lint report | Scan the active project on demand, including the current buffer, and detect duplicate names across files. Click **Cancel** in the progress bar to stop. |

Tags are inherited from Feature → Rule → Scenario → Examples. The filter recognizes `not`, `and` and `or` in that precedence order. Parentheses group clauses, as in `(@smoke and not @wip) or (@api and @v2)`.

## Authoring details

- Use one Feature per file or fence. The `feature` fence label and the English headings `Business Need` and `Ability` also work. `Example` aliases `Scenario` and `Scenario Template` aliases `Scenario Outline`. Multiple Examples tables may reorder columns.
- Placeholders expand once in names, scenario descriptions, steps, Doc String content and media types, and data tables. Inserted values such as `<other>`, `$&` and `$$` stay literal. Table escapes are `\|`, `\n` and `\\`. Full-width space padding is trimmed before escape decoding. Missing columns in short rows are listed at the source line. Use a four-backtick or tilde outer fence for backtick Doc Strings.
- The linter checks missing or out-of-order Given/When/Then steps, duplicate names, unresolved placeholders, unused columns, malformed tables, misplaced step colons and UI-coupled phrasing such as “click the Buy button”. Identical static titles from one outline count as one declaration. Resolve parser errors before copying runnable scenarios.
- The matrix gathers `[[wiki links]]` from feature, rule, background, example and scenario text, including step arguments. Source links are relative to the project root. Place the resulting Markdown there for portable navigation.

Step definitions reuse the same template across example rows and backgrounds. Conjunctions inherit the previous phase. Matching ignores the keyword, so a matching Given and Then share one definition. Rename ambiguous phrases before generating stubs, especially if the same expression sometimes has a table and sometimes a Doc String. The copied files require Cucumber.js or Behave in the destination project. Implement the pending steps there.

Large documents yield between groups of lines and expanded rows. Edits and editor switches cancel pending batches. The vault scan uses saved files plus the active editor, skips hidden paths and `node_modules`, and reports unreadable or oversized files. It runs in batches of up to eight operations. Limits include 25,000 queued paths, 64 directory levels, 1 MiB per project read and 524,288 UTF-16 code units per source. Each source can expand to 5,000 cases, 30,000 steps and 2 million text units. Reports allow 2 million units within Mardo’s 4 MiB clipboard limit.

## Verification

Run from this directory with no dependency installation.

```sh
npm test
node test/bench.mjs
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
"$JSC" test/run.mjs
"$JSC" test/property.test.mjs
"$JSC" test/edge-cases.test.mjs
"$JSC" test/bench.mjs
"$JSC" --watchdog=5000 -m test/workflow-parity.test.mjs
"$JSC" --watchdog=5000 -m test/critic-torture.test.mjs
```

The property suite checks 640 seeded expressions against independent truth tables over 64 tag combinations and exercises outline round trips. The benchmark parses 100 files, expands 2,000 scenarios with 10,000 steps, filters and lints them.

The edge suite checks both Doc String delimiters, literal substitutions and precise diagnostic locations. It expands 250 in-memory files into 5,000 scenarios with 25,000 steps and verifies the resulting vault report.

MIT · Copyright (c) 2026 Floof Logic LLC
