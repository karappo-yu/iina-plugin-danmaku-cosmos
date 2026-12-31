// Shared by the IINA preferences WebView and the JavaScriptCore player.
const DdpSources = (() => {
  function rows(saved, assignId) {
    if (!Array.isArray(saved)) return [{id: 'official', official: true, enabled: true}];
    // Reserve explicit IDs first, including those on later and disabled rows.
    const reserved = new Set(saved.map(row => row?.id));
    const used = new Set();
    let hasOfficial = false;
    const result = [];
    for (const [index, row] of saved.entries()) {
      if (!row || typeof row !== 'object') continue;
      const enabled = row.enabled === true;
      if (row.official === true) {
        if (!hasOfficial) result.push({id: 'official', official: true, enabled});
        hasOfficial = true;
      } else {
        let id = row.id;
        if (typeof id !== 'string' || !/^(legacy|custom)-[a-z0-9-]+$/.test(id) || used.has(id)) {
          // Until preferences are opened, both runtimes must derive the same
          // unique legacy reference. The first explicit occurrence wins.
          const base = 'legacy-' + index;
          id = base;
          let suffix = 0;
          while (reserved.has(id) || used.has(id)) id = base + '-' + (++suffix);
          if (assignId) id = assignId(id, reserved, used);
        }
        used.add(id);
        result.push({id, enabled, useHash: row.useHash === true, name: typeof row.name === 'string' ? row.name : '',
          url: typeof row.url === 'string' ? row.url : ''});
      }
    }
    if (!hasOfficial) result.push({id: 'official', official: true, enabled: false});
    return result;
  }

  function isIPv6(host) {
    const halves = host.slice(1, -1).split('::');
    if (halves.length > 2) return false;
    const groups = halves.flatMap(half => half ? half.split(':') : []);
    if (groups.some(group => !/^[a-f0-9]{1,4}$/.test(group))) return false;
    return halves.length === 2 ? groups.length < 8 : groups.length === 8;
  }

  // JavaScriptCore has no browser URL constructor. An invalid address must
  // never resolve to the official API, even if all other rows are disabled.
  function normalizeUrl(value) {
    if (typeof value !== 'string') return '';
    const parts = /^(https?):\/\/([a-z0-9.-]+|\[[a-f0-9:]+\])(?::(\d{1,5}))?(\/[^\s?#\\"]*)?$/i.exec(value.trim());
    if (!parts || (parts[3] && (Number(parts[3]) < 1 || Number(parts[3]) > 65535))) return '';
    const host = parts[2].toLowerCase();
    if (host.startsWith('[')) {
      if (!isIPv6(host)) return '';
    } else if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return '';
    const protocol = parts[1].toLowerCase();
    const port = Number(parts[3]);
    const defaultPort = protocol === 'https' ? 443 : 80;
    const path = (parts[4] || '').replace(/\/+$/, '').replace(/(?:\/api\/v2)+$/i, '');
    if (/%(?![0-9a-f]{2})|[\x00-\x1f\x7f]/i.test(path) || /(^|\/)(?:\.|%2e){1,2}(\/|$)/i.test(path)) return '';
    return protocol + '://' + host + (port && port !== defaultPort ? ':' + port : '') + path;
  }

  function enabledRows(saved, customLabel) {
    const sources = [];
    let number = 0;
    for (const row of rows(saved)) {
      if (!row.official) number++;
      if (!row.enabled) continue;
      const baseUrl = row.official ? null : normalizeUrl(row.url);
      if (baseUrl === '') continue;
      const name = row.official ? 'DanDanPlay' : row.name.trim() || customLabel + ' ' + number;
      sources.push({id: row.id, baseUrl, name});
    }
    return sources;
  }

  // Queries spanning all servers use the first enabled row's label.
  function uniqueEndpoints(sources) {
    const seen = new Set();
    return sources.filter(source => {
      if (seen.has(source.baseUrl)) return false;
      seen.add(source.baseUrl);
      return true;
    });
  }

  // Resolve by row ID first. When two enabled rows share a URL, the earlier
  // step wins for this method only. Keep both row references editable.
  function stepOwners(steps, sources) {
    const owners = {hash: new Map(), filename: new Map()};
    for (const step of steps) {
      if (step.kind === 'local') continue;
      const used = owners[step.kind];
      for (const {id, baseUrl} of sources) {
        if ((step.source === 'all' || step.source === id) && !used.has(baseUrl)) used.set(baseUrl, step);
      }
    }
    return owners;
  }

  // A missing array means the pre-list preferences are still in use. An
  // explicit empty array is intentional and must survive every reload.
  function loadOrder(saved, servers, autoNetwork, picker) {
    if (!Array.isArray(saved)) {
      const steps = [];
      if (autoNetwork === true) {
        for (const row of rows(servers)) {
          if (row.enabled && (row.official || row.useHash)) steps.push({kind: 'hash', source: row.id});
        }
        if (picker === true) steps.push({kind: 'filename', source: 'all'});
      }
      steps.push({kind: 'local'});
      return steps;
    }
    const steps = [];
    const seen = new Set();
    for (const step of saved) {
      if (!step) continue;
      const {kind, source} = step;
      const network = kind === 'filename' || (kind === 'hash' && source !== 'all');
      if (kind !== 'local' && (!network || typeof source !== 'string')) continue;
      const key = kind === 'local' ? kind : kind + ':' + source;
      if (seen.has(key)) continue;
      seen.add(key);
      steps.push(kind === 'local' ? {kind} : {kind, source});
    }
    return steps;
  }

  return {rows, normalizeUrl, enabledRows, uniqueEndpoints, stepOwners, loadOrder};
})();

if (typeof module !== 'undefined') module.exports = DdpSources;
