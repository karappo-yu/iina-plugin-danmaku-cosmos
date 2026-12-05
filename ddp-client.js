// DanDanPlay HTTP client, macOS file-hash helper, and versioned disk cache I/O.

const DDP_API_BASE = 'https://api.dandanplay.net';
const DDP_LOAD_ORIGIN = { AUTO: 'auto', MANUAL: 'manual' };

function ddpParseBody(res) {
  if (!res) return null;
  for (const value of [res.text, res.data]) {
    if (value && typeof value === 'object') return value;
    if (typeof value === 'string' && value) {
      try { return JSON.parse(value); } catch (_) { /* Try the other response field. */ }
    }
  }
  return null;
}

function ddpErrStr(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  try { return JSON.stringify(err); } catch (e) { return String(err); }
}

function isDdpId(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value > 0;
}

function ddpPathHash(videoPath) {
  if (!videoPath) return '';
  let hash = 5381;
  for (let i = 0; i < videoPath.length; i++) {
    hash = ((hash << 5) + hash) + videoPath.charCodeAt(i);
    hash = hash & hash;
  }
  return (hash >>> 0).toString(36);
}

const CACHE_DIRECTORY = '@data/danmaku-cache/';
function ddpCacheFile(videoPath) {
  if (!videoPath) return null;
  // FNV-1a over UTF-16 code units. Keep the full URL in each entry for validation.
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < videoPath.length; index++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(videoPath.charCodeAt(index))) * 0x100000001b3n);
  }
  return CACHE_DIRECTORY + 'v3-' + hash.toString(36) + '.json';
}

function isDdpCacheStale(cachedAt) {
  let timestamp = Number(cachedAt);
  let age = Date.now() - timestamp;
  return !Number.isFinite(timestamp) || timestamp <= 0 || age < 0 || age >= 24 * 60 * 60 * 1000;
}

function projectMatches(matches) {
  if (!matches) return null;
  return matches.map(match => {
    const {animeTitle, episodeId, episodeTitle} = match || {};
    return {animeTitle, episodeId, episodeTitle};
  });
}

function createDdpClient({appId, appSecret, http, utils, file, console: log, parseDanmakuSource, t}) {
  let cacheWriteQueue = Promise.resolve();

  async function request(method, path, queryParams, body) {
    let url = DDP_API_BASE + path;
    let options = {
      headers: {
        'X-AppId': appId,
        'X-AppSecret': appSecret,
        'Accept': 'application/json',
        'User-Agent': 'DanmakuCosmos/IINA'
      }
    };
    if (queryParams && typeof queryParams === 'object') {
      options.params = Object.fromEntries(Object.entries(queryParams).map(([key, value]) => [key, String(value)]));
    }
    if (body) {
      options.data = body;
      options.headers['Content-Type'] = 'application/json';
    }
    if (method === 'GET') return http.get(url, options);
    return http.post(url, options);
  }

  // DDP matches the first 16 MiB's MD5 and the full file size. Use an async
  // subprocess with macOS base tools; pipefail requires bash rather than sh.
  async function calcFileHash(filePath) {
    if (!filePath) return null;
    let script = 'set -e\n'
      + 'set -o pipefail\n'
      + 'f="$1"\n'
      + 'test -f "$f" && test -r "$f"\n'
      + 'h=$(dd if="$f" bs=1m count=16 2>/dev/null | /sbin/md5 -q)\n'
      + 'sz=$(stat -f %z "$f")\n'
      + 'printf "%s %s\\n" "$h" "$sz"';
    try {
      const result = await utils.exec('/bin/bash', ['-c', script, 'ddp-hash', filePath]);
      if (result?.status !== 0 || typeof result.stdout !== 'string') return null;
      const [hash, size] = result.stdout.trim().split(/\s+/);
      const fileSize = Number(size);
      return /^[0-9a-f]{32}$/.test(hash) && Number.isSafeInteger(fileSize) && fileSize >= 0 ? {hash, fileSize} : null;
    } catch (_) { return null; }
  }

  async function matchVideo(fileName, filePath, isCurrent) {
    const hashInfo = await calcFileHash(filePath);
    if (isCurrent && !isCurrent()) return null;
    return request('POST', '/api/v2/match', null, {
      fileName: fileName.replace(/\.[^.]+$/, '') || fileName,
      fileHash: hashInfo ? hashInfo.hash : '00000000000000000000000000000000',
      fileSize: hashInfo ? hashInfo.fileSize : 0,
      videoDuration: 0,
      matchMode: hashInfo ? 'hashAndFileName' : 'fileNameOnly'
    });
  }

  function searchAnime(keyword) {
    return request('GET', '/api/v2/search/anime', { keyword: keyword });
  }

  function getComments(episodeId) {
    return request('GET', '/api/v2/comment/' + episodeId, {
      withRelated: 'true',
      chConvert: '0' // OpenCC is the sole conversion policy.
    });
  }

  function getBangumi(bangumiId) {
    return request('GET', '/api/v2/bangumi/' + bangumiId);
  }

  function httpError(res, data) {
    let base = data && typeof data.errorMessage === 'string' && data.errorMessage
      ? data.errorMessage : t('ddp_api_error');
    if (res && typeof res.statusCode === 'number' && (res.statusCode < 200 || res.statusCode >= 300)) {
      return base + ' (' + res.statusCode + ')';
    }
    return base;
  }

  function convertComments(comments) {
    return parseDanmakuSource(comments, '', 'dandanplay');
  }

  function saveVideoCache(videoPath, episodeId, animeTitle, episodeTitle, comments, cachedAt = Date.now(), fileSize) {
    if (!videoPath || !isDdpId(episodeId)) return Promise.resolve(false);
    const content = JSON.stringify({videoPath, episodeId, cachedAt, fileSize, schemaVersion: 2,
      animeTitle: animeTitle || '', episodeTitle: episodeTitle || '',
      comments: comments?.sourceType ? comments.comments : comments || [],
    });
    cacheWriteQueue = cacheWriteQueue.then(async () => {
      const directory = utils.resolvePath(CACHE_DIRECTORY);
      if (!directory) return false;
      // Writes share a queue and IINA atomically replaces @data files.
      if (!file.exists(directory) && (await utils.exec('/bin/mkdir', ['-p', directory]))?.status !== 0) return false;
      if (file.write(ddpCacheFile(videoPath), content) === false) throw new Error('Cache write failed');
      return true;
    }).catch(error => {
      log.log('[ddp] saveVideoCache error: ' + error);
      return false;
    });
    return cacheWriteQueue;
  }

  function readCacheEntry(path, videoPath, legacy) {
    try {
      if (!file.exists(path)) return null;
      let content = file.read(path);
      if (!content) return null;
      let data = JSON.parse(content);
      if (!data || !isDdpId(data.episodeId) || !Array.isArray(data.comments)) return null;
      if (data.videoPath !== videoPath && (!legacy || data.videoPath != null)) return null;
      data.stale = isDdpCacheStale(data.cachedAt);
      data.document = parseDanmakuSource(data.comments, '', 'dandanplay');
      data.comments = data.document.comments;
      return data;
    } catch (e) {
      log.log('[ddp] readVideoCache error: ' + e);
      return null;
    }
  }

  function readVideoCache(videoPath) {
    if (!videoPath) return null;
    return readCacheEntry(ddpCacheFile(videoPath), videoPath, false) ||
      readCacheEntry(CACHE_DIRECTORY + ddpPathHash(videoPath) + '.json', videoPath, true);
  }

  return {matchVideo, searchAnime, getComments, getBangumi, httpError, convertComments, saveVideoCache, readVideoCache};
}

module.exports = {DDP_LOAD_ORIGIN, ddpParseBody, ddpErrStr, ddpCacheFile, isDdpId, isDdpCacheStale, projectMatches, createDdpClient};
