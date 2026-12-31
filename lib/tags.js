// Preserve whether a parenthesis was escaped so @tag\(v2\) is one atom.
function tokenize(text) {
  const tokens = [];
  let word = "";
  function flush() {
    if (word) tokens.push(word);
    word = "";
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      const next = text[++i];
      if (!next || !/[()\\\s]/.test(next)) throw new SyntaxError("Invalid escape at character " + i);
      word += next;
    } else if (/\s/.test(c)) flush();
    else if (c === "(" || c === ")") { flush(); tokens.push(c); }
    else word += c;
  }
  flush();
  return tokens;
}

export function compileTags(expression) {
  const tokens = tokenize(expression);
  if (!tokens.length) return () => true;
  let cursor = 0;
  function accept(value) {
    if (tokens[cursor] !== value) return false;
    cursor++;
    return true;
  }
  function unary(depth) {
    if (depth > 128) throw new SyntaxError("Tag expression is too deeply nested");
    if (accept("not")) {
      const child = unary(depth + 1);
      return tags => !child(tags);
    }
    if (accept("(")) {
      const group = or(depth + 1);
      if (!accept(")")) throw new SyntaxError("Expected ) at token " + (cursor + 1));
      return group;
    }
    const value = tokens[cursor++];
    if (!value || value[0] !== "@" || value.length < 2) throw new SyntaxError("Expected a tag at token " + cursor);
    return tags => tags.has(value);
  }
  function and(depth) {
    const children = [unary(depth)];
    while (accept("and")) children.push(unary(depth));
    return children.length === 1 ? children[0] : tags => children.every(test => test(tags));
  }
  function or(depth) {
    const children = [and(depth)];
    while (accept("or")) children.push(and(depth));
    return children.length === 1 ? children[0] : tags => children.some(test => test(tags));
  }
  const match = or(0);
  if (cursor < tokens.length) throw new SyntaxError("Unexpected token " + tokens[cursor]);
  return tags => match(tags instanceof Set ? tags : new Set(tags));
}
