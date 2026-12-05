// Local danmaku discovery and episode-number matching heuristics.

function filePathFromUrl(url) {
  const match = typeof url === 'string' && /^file:\/\/(?:localhost)?(\/[^?#]*)/i.exec(url);
  if (!match) return null;
  try {
    const path = decodeURIComponent(match[1]);
    return path.includes('\0') ? null : path;
  } catch (_) { return match[1]; }
}

function extractNumberFromName(name) {
  let match;
  // High-certainty explicit markers take precedence over bare heuristics
  // (avoids false positives like H.264, x265, 10bit, 2nd Season).
  match = name.match(/S\d{1,2}E(\d{1,3})(?!\d|p\b|bit\b)/i);
  if (match) return parseInt(match[1], 10);
  // Numbered episode suffixes take precedence over volume/season numbers.
  let suffix = /(\d{1,3})\s*(?:話|话|集)/g;
  while ((match = suffix.exec(name)) !== null) {
    let prefix = name.slice(0, match.index);
    // Skip labels for the series' total episode count.
    if (/\d$/.test(prefix) || /(?:全|共)\s*$/.test(prefix)) continue;
    return parseInt(match[1], 10);
  }
  // Require full episode suffixes above to exclude season labels;
  // English episode markers must start a token.
  match = name.match(/(?:^|[^a-z])(?:Episode|Ep\.?)\s*(\d{1,3})(?!\d|p\b|bit\b)/i);
  if (match) return parseInt(match[1], 10);
  // Bracketed episode numbers may carry a release revision suffix ([01v2]).
  match = name.match(/\[\d{1,3}(?:v\d)?\]/gi);
  if (match) {
    match = match[match.length - 1].match(/\[(\d{1,3})/);
    if (match) return parseInt(match[1], 10);
  }
  // In fansub names such as "Title 100 - 07", use the last episode after a
  // spaced dash, excluding technical suffixes like " - 10-bit" and " - 2.0 AAC".
  let dashMatches = name.match(/\s[-\u2013\u2014]\s*\d{1,3}(?:v\d)?(?!\d|p\b|-?bit\b|\.\d)(?=$|[\s.\[\]()_\-])/gi);
  if (dashMatches) {
    match = dashMatches[dashMatches.length - 1].match(/(\d{1,3})(?:v\d)?$/i);
    if (match) return parseInt(match[1], 10);
  }
  // Volume/disc numbers are a fallback after explicit and bracketed episodes.
  match = name.match(/(?:^|[^a-z])Vol\.?\s*(\d{1,3})(?!\d|p\b|bit\b)/i);
  if (match) return parseInt(match[1], 10);
  match = name.match(/(?:^|[_\-.\s])(\d{1,3})(?:_|\-|\.|\s|$)/);
  if (match) return parseInt(match[1], 10);
  match = name.match(/(?:^|[\[\]_\-.\s])(1?\d)(?:_|\.|\s|$)/i);
  if (match) return parseInt(match[1], 10);
  return null;
}

function stem(filename) {
  return filename.slice(filename.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
}

function explicitSeason(name) {
  const tagged = /(?:^|[^a-z0-9])s(\d{1,2})e\d{1,3}/i.exec(name);
  return tagged ? Number(tagged[1]) : null;
}

function findDanmakuByEpisode(videoUrl, fileApi) {
  let path = filePathFromUrl(videoUrl);
  if (!path) return { xmlFiles: [], jsonFiles: [] };

  let videoDir = path.slice(0, path.lastIndexOf('/'));
  let videoBaseName = stem(path).normalize('NFC');
  let videoEpNum = extractNumberFromName(videoBaseName);
  let videoSeason = explicitSeason(videoBaseName);

  let searchDirs = [videoDir];
  let altDirNames = ['弹幕', 'Comments', 'コメント'];
  for (let i = 0; i < altDirNames.length; i++) {
    let altDir = videoDir + '/' + altDirNames[i];
    try { if (fileApi.exists(altDir)) searchDirs.push(altDir); }
    catch (_) { /* An unavailable subfolder should not hide sibling sources. */ }
  }

  const groups = {xml: [[], [], []], json: [[], [], []]};
  const seenPaths = new Set();

  for (let d = 0; d < searchDirs.length; d++) {
    let dir = searchDirs[d];
    let items;
    try { items = fileApi.list(dir || '/', { includeSubDir: false }); } catch (e) { continue; }
    if (!items) continue;

    for (let j = 0; j < items.length; j++) {
      let item = items[j];
      if (!item || item.isDir || typeof item.filename !== 'string') continue;
      let fname = item.filename;
      if (fname.charAt(0) === '.' || fname.includes('/')) continue;
      const extStart = fname.lastIndexOf('.');
      const ext = fname.slice(extStart + 1).toLowerCase();
      if (extStart < 0 || (ext !== 'json' && ext !== 'xml')) continue;

      let filePath = dir + '/' + fname;
      if (seenPaths.has(filePath)) continue;
      seenPaths.add(filePath);

      let relativePath = filePath;
      if (filePath.startsWith(videoDir + "/")) relativePath = filePath.substring(videoDir.length + 1);

      let fileBaseName = fname.replace(/\.[^.]+$/, '');
      let normalizedBaseName = fileBaseName.normalize('NFC');
      let isExactMatch = normalizedBaseName === videoBaseName;
      let isPrefixMatch = !isExactMatch && normalizedBaseName.startsWith(videoBaseName);
      if (/\d$/.test(videoBaseName) && /^\d/.test(normalizedBaseName.slice(videoBaseName.length))) isPrefixMatch = false;
      const rank = isExactMatch ? 0 : isPrefixMatch ? 1 : 2;
      if (rank === 2) {
        const season = explicitSeason(fileBaseName);
        if (videoEpNum === null || extractNumberFromName(fileBaseName) !== videoEpNum ||
            (videoSeason !== null && season !== null && season !== videoSeason)) continue;
      }
      groups[ext][rank].push({
        filename: fname,
        path: filePath,
        relativePath: relativePath,
        type: ext.toUpperCase(),
        _matchRank: rank * 4 + (d === 0 ? 0 : 2) + (ext === 'json' ? 0 : 1)
      });
    }
  }

  return {xmlFiles: groups.xml.flat(), jsonFiles: groups.json.flat()};
}

module.exports = {
  filePathFromUrl: filePathFromUrl,
  extractNumberFromName: extractNumberFromName,
  findDanmakuByEpisode: findDanmakuByEpisode
};
