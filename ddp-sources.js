// Shared by the IINA preferences WebView and the JavaScriptCore player.
const DdpSources = (() => {
  function rows(saved) {
    if (!Array.isArray(saved)) return [{official: true, enabled: true}];
    let hasOfficial = false;
    const result = [];
    for (const row of saved) {
      if (!row || typeof row !== 'object') continue;
      const enabled = row.enabled === true;
      if (row.official === true) {
        if (!hasOfficial) result.push({official: true, enabled});
        hasOfficial = true;
      } else {
        result.push({enabled, useHash: row.useHash === true, name: typeof row.name === 'string' ? row.name : '',
          url: typeof row.url === 'string' ? row.url : ''});
      }
    }
    if (!hasOfficial) result.push({official: true, enabled: false});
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
      sources.push({baseUrl, name, useHash: row.official === true || row.useHash});
    }
    // A blank row while editing must not interfere with other lookups.
    return sources.length > 1 ? sources.filter(source => source.baseUrl !== '') : sources;
  }

  return {rows, normalizeUrl, enabled};
})();

if (typeof module !== 'undefined') module.exports = DdpSources;
