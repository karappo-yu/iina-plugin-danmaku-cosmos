// Shared by the IINA preferences WebView and the JavaScriptCore player.
const DdpSources = (() => {
  function rows(saved) {
    if (!Array.isArray(saved)) return [{id: 'official', official: true, enabled: true}];
    let hasOfficial = false;
    const result = [];
    for (const [index, row] of saved.entries()) {
      if (!row || typeof row !== 'object') continue;
      const enabled = row.enabled === true;
      if (row.official === true) {
        if (!hasOfficial) result.push({id: 'official', official: true, enabled});
        hasOfficial = true;
      } else {
        // Freeze the identities of legacy rows on the first settings edit. Never
        // copy a URL (which can include a token) into the load order.
        const id = typeof row.id === 'string' && /^(legacy|custom)-[a-z0-9-]+$/.test(row.id)
          ? row.id : 'legacy-' + index;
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

  function enabled(saved, customLabel) {
    const sources = [];
    const seen = new Set();
    let number = 0;
    for (const row of rows(saved)) {
      if (!row.official) number++;
      if (!row.enabled) continue;
      const baseUrl = row.official ? null : normalizeUrl(row.url);
      if (seen.has(baseUrl)) continue;
      seen.add(baseUrl);
      const name = row.official ? 'DanDanPlay' : row.name.trim() || customLabel + ' ' + number;
      sources.push({id: row.id, baseUrl, name});
    }
    // A blank row while editing must not interfere with other lookups.
    return sources.length > 1 ? sources.filter(source => source.baseUrl !== '') : sources;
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
    for (const step of saved) {
      if (!step) continue;
      const {kind, source} = step;
      if (kind === 'local') steps.push({kind});
      else if (typeof source === 'string' && (kind === 'filename' || (kind === 'hash' && source !== 'all'))) {
        steps.push({kind, source});
      }
    }
    return steps;
  }

  return {rows, normalizeUrl, enabled, loadOrder};
})();

if (typeof module !== 'undefined') module.exports = DdpSources;
