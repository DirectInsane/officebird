// Authentication-Results (RFC 8601) parsing: did the receiving server reject the sender?

function tokenize(value) {
  const segments = [[]];
  let token = "";
  let depth = 0;
  let quoted = false;
  const endToken = () => {
    if (token) {
      segments.at(-1).push(token);
      token = "";
    }
  };
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quoted) {
      if (ch === "\\" && i + 1 < value.length) {
        token += value[++i];
      } else if (ch === '"') {
        quoted = false;
      } else {
        token += ch;
      }
    } else if (depth > 0) {
      if (ch === "\\") {
        i++;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === "(") {
      endToken();
      depth = 1;
    } else if (ch === ";") {
      endToken();
      segments.push([]);
    } else if (/\s/.test(ch)) {
      endToken();
    } else {
      token += ch;
    }
  }
  endToken();
  return segments;
}

// Several headers arrive one per line, topmost first; the topmost is the last server's.
// Some servers leave out their name (authserv-id) and start with the first result.
export function parseAuthResults(raw) {
  if (typeof raw !== "string" || !raw) {
    return null;
  }
  const [head, ...rest] = tokenize(raw.split(/\r?\n/)[0]);
  const segments = head[0]?.includes("=") ? [head, ...rest] : rest;
  const results = [];
  for (const [methodToken, ...propTokens] of segments) {
    const eq = methodToken?.indexOf("=") ?? -1;
    if (eq <= 0) {
      continue;
    }
    const props = {};
    for (const token of propTokens) {
      const i = token.indexOf("=");
      if (i > 0) {
        props[token.slice(0, i).toLowerCase()] = token.slice(i + 1);
      }
    }
    results.push({
      method: methodToken.slice(0, eq).toLowerCase(),
      result: methodToken.slice(eq + 1).toLowerCase(),
      props,
    });
  }
  return results;
}

// SPF and DKIM results alone don't count as failed: forwarding breaks them.
export function evaluateAuth(raw) {
  const results = parseAuthResults(raw) ?? [];
  const of = method => results.filter(r => r.method === method);
  const dmarc = of("dmarc");
  // compauth is Microsoft's overall verdict.
  const failed = [...dmarc, ...of("compauth")].some(r => r.result === "fail");
  return { failed, dmarcPass: dmarc.length > 0 && dmarc.every(r => r.result === "pass") };
}
