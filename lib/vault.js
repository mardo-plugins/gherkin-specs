import {parseSteps, complete} from "./parser.js";
import {expansionSteps} from "./expand.js";
import {createMatrix} from "./report.js";

export const limits = {maxScenarios: 5000, maxSteps: 30000, maxText: 2000000};
export const matrixLimit = 2000000;

export function readSpec(text, path) {
  return complete(specSteps(text,path));
}

export function* specSteps(text, path) {
  if (text.length > 524288) throw new RangeError("Specification exceeds 512 Ki UTF-16 units");
  const parsed = yield* parseSteps(text, {path});
  return yield* expansionSteps(parsed, limits);
}

// A scan is created only by an explicit command. Returning between batches lets
// Mardo schedule the next alarm in a new turn and keeps pending operations at one.
export function createScan(project, active) {
  const matrix = createMatrix(matrixLimit);
  const queue = [{path: "", dir: true}], visited = new Set();
  let index = 0, count = 0, pending;
  function* addFile(text, path, live = false) {
    let result;
    try { result = yield* specSteps(text,path); }
    catch (error) {
      if (live) throw error;
      skipped(path,error.code || error.message);
      return;
    }
    yield* matrix.addSteps(result);
    count++;
  }
  if (active && active.path) {
    visited.add(active.path);
    pending = addFile(active.text, active.path, true);
  }
  function skipped(path, message) {
    matrix.warn({path: path || "Vault", line: 1, code: "skipped", message});
  }
  async function batch(alive) {
    const start = Date.now();
    let listed = false;
    let op = 0;
    while (alive() && (pending || (index < queue.length && op < 8))) {
      if (pending) {
        if (pending.next().done) pending = null;
        if (Date.now() - start >= 6) break;
        continue;
      }
      op++;
      // Each directory can exhaust the 10,000-entry event budget on its own.
      if (listed && queue[index].dir) break;
      const entry = queue[index++];
      const path = entry.path;
      if (visited.has(path)) continue;
      visited.add(path);
      if (entry.dir) {
        listed = true;
        let children;
        try { children = await project.list({dir: path}); }
        catch (error) { skipped(path, error.code || error.message); continue; }
        if (!alive()) break;
        if (!children) { skipped(path, "Cannot list directory"); continue; }
        children.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
        for (const item of children) {
          if (item.name.startsWith(".") || item.name === "node_modules" || /[/\\]/.test(item.name)) continue;
          if (!item.dir && !/\.(feature|md|markdown)$/i.test(item.name)) continue;
          if (queue.length >= 25000 || path.split("/").length > 64) {
            throw new RangeError("Vault is too large. Open a smaller project.");
          }
          queue.push({path: path ? path + "/" + item.name : item.name, dir: item.dir, size: item.size});
        }
      } else {
        try {
          if (entry.size > 1048576) throw new RangeError("Larger than Mardo’s 1 MiB project read limit");
          const text = await project.read({path, range: "all"});
          if (text === null) throw new Error("Cannot read text");
          if (!alive()) break;
          pending = addFile(text,path);
        } catch (error) {
          skipped(path, error.code || error.message);
          continue;
        }
      }
      if (Date.now() - start >= 6) break;
    }
    return {done: !pending && index === queue.length, count, remaining: queue.length - index};
  }
  return {batch, finish: matrix.finish};
}
