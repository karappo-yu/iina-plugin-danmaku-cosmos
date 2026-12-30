// DanDanPlay HTTP client, macOS file-hash helper, and versioned disk cache I/O.

const DDP_API_BASE = 'https://api.dandanplay.net';
const DDP_LOAD_ORIGIN = { AUTO: 'auto', MANUAL: 'manual' };

// IINA runs the plugin in JavaScriptCore without the browser URL constructor.
// null selects the official API. An empty custom URL must never fall back to it.
function customBaseUrl(preferences) {
  if (!preferences || preferences.get('dandanplaySource') !== 'custom') return null;
  const value = preferences.get('dandanplayCustomBaseUrl');
  if (typeof value !== 'string') return '';
  const parts = /^(https?):\/\/([a-z0-9.-]+)(?::(\d{1,5}))?(\/[^\s?#\\"]*)?$/i.exec(value.trim());
  if (!parts || (parts[3] && (Number(parts[3]) < 1 || Number(parts[3]) > 65535))) return '';
  const host = parts[2].toLowerCase();
  if (host.split('.').some(label => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return '';
  const path = (parts[4] || '').replace(/\/+$/, '').replace(/\/api\/v2$/, '');
  if (/%(?![0-9a-f]{2})|[\x00-\x1f\x7f]/i.test(path) || /(^|\/)(?:\.|%2e){1,2}(\/|$)/i.test(path)) return '';
  return parts[1].toLowerCase() + '://' + host + (parts[3] ? ':' + parts[3] : '') + path;
}

function ddpParseBody(res) {
  if (!res) return null;
  let text = res.text;
  if (typeof text === 'string' && text.length > 0) {
    try { return JSON.parse(text); } catch (e) {}
  }
  if (res.data !== undefined && res.data !== null && typeof res.data === 'object') {
    return res.data;
  }
  if (typeof res.data === 'string' && res.data.length > 0) {
    try { return JSON.parse(res.data); } catch (e) {}
  }
  return null;
}

function ddpErrStr(err) {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return err;
  if (err.message) return err.message;
  try { return JSON.stringify(err); } catch (e) { return String(err); }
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

// Keep existing official cache names. Never put the server's token path in a filename.
function sourcePrefix(baseUrl) {
  return baseUrl ? 'custom-' + ddpPathHash(baseUrl) + '-' : '';
}

function ddpCacheFile(videoPath, baseUrl) {
  if (!videoPath || baseUrl === '') return null;
  return '@data/danmaku-cache/' + sourcePrefix(baseUrl) + ddpPathHash(videoPath) + '.json';
}

function isDdpCacheStale(cachedAt) {
  let timestamp = Number(cachedAt);
  let age = Date.now() - timestamp;
  return !Number.isFinite(timestamp) || timestamp <= 0 || age < 0 || age >= 24 * 60 * 60 * 1000;
}

function projectMatches(matches) {
  if (!matches) return null;
  let result = new Array(matches.length);
  for (let i = 0; i < matches.length; i++) {
    let match = matches[i] || {};
    result[i] = {
      animeTitle: match.animeTitle,
      episodeId: match.episodeId,
      episodeTitle: match.episodeTitle
    };
  }
  return result;
}

function createDdpClient(deps) {
  let appId = deps.appId;
  let appSecret = deps.appSecret;
  let http = deps.http;
  let utils = deps.utils;
  let file = deps.file;
  let log = deps.console;
  let parseDanmakuSource = deps.parseDanmakuSource;
  let t = deps.t;

  let ddpCacheDirPromise = null;
  let cacheWriteQueue = Promise.resolve();

  function getCustomBaseUrl() {
    return customBaseUrl(deps.preferences);
  }

  function episodePath(episodeId) {
    return 'dandanplay://' + sourcePrefix(getCustomBaseUrl()) + episodeId;
  }

  function request(method, path, queryParams, body) {
    const baseUrl = getCustomBaseUrl();
    if (baseUrl === '') return Promise.reject(new Error(t('ddp_invalid_source')));
    const url = (baseUrl === null ? DDP_API_BASE : baseUrl) + path;
    let options = {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'DanmakuCosmos/IINA'
      }
    };
    if (baseUrl === null) {
      options.headers['X-AppId'] = appId;
      options.headers['X-AppSecret'] = appSecret;
    }
    if (queryParams && typeof queryParams === 'object') {
      let strParams = {};
      for (let key in queryParams) {
        if (Object.prototype.hasOwnProperty.call(queryParams, key)) {
          strParams[key] = String(queryParams[key]);
        }
      }
      options.params = strParams;
    }
    if (body) {
      options.data = body;
      options.headers['Content-Type'] = 'application/json';
    }
    // IINA may throw synchronously for disallowed hosts and include the entire
    // URL in the exception. Keep custom server errors out of logs and WebViews.
    try {
      const response = method === 'GET' ? http.get(url, options) : http.post(url, options);
      if (baseUrl === null) return response;
      if (!response) return Promise.reject(new Error(t('ddp_source_unavailable')));
      return response.catch(function (error) {
        if (error && error.statusCode >= 400) throw new Error(httpError(error));
        throw new Error(t('ddp_source_unavailable'));
      });
    } catch (error) {
      return Promise.reject(baseUrl === null ? error : new Error(t('ddp_source_unavailable')));
    }
  }

  // DDP matches the first 16 MiB's MD5 and the full file size. Use an async
  // subprocess with macOS base tools; pipefail requires bash rather than sh.
  function calcFileHash(filePath) {
    if (!filePath) return Promise.resolve(null);
    let script = 'set -e\n'
      + 'set -o pipefail\n'
      + 'f="$1"\n'
      + 'test -r "$f"\n'
      + 'h=$(dd if="$f" bs=1m count=16 2>/dev/null | /sbin/md5 -q)\n'
      + 'sz=$(stat -f %z "$f")\n'
      + 'printf "%s %s\\n" "$h" "$sz"';
    try {
      return utils.exec('/bin/bash', ['-c', script, 'ddp-hash', filePath]).then(function (result) {
        if (!result || result.status !== 0 || !result.stdout) return null;
        let parts = result.stdout.trim().split(/\s+/);
        if (parts.length >= 2 && /^[0-9a-f]{32}$/.test(parts[0])) {
          return { hash: parts[0], fileSize: parseInt(parts[1], 10) || 0 };
        }
        return null;
      }).catch(function () {
        return null;
      });
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function matchVideo(fileName, filePath, isCurrent) {
    let nameWithoutExt = fileName.replace(/\.[^.]+$/, '');
    return calcFileHash(filePath).then(function (hashInfo) {
      if (isCurrent && !isCurrent()) return null;
      if (hashInfo) {
        return request('POST', '/api/v2/match', null, {
          fileName: nameWithoutExt,
          fileHash: hashInfo.hash,
          fileSize: hashInfo.fileSize,
          videoDuration: 0,
          matchMode: 'hashAndFileName'
        });
      }
      return request('POST', '/api/v2/match', null, {
        fileName: nameWithoutExt,
        fileHash: '00000000000000000000000000000000',
        fileSize: 0,
        videoDuration: 0,
        matchMode: 'fileNameOnly'
      });
    });
  }

  function searchAnime(keyword) {
    return request('GET', '/api/v2/search/anime', { keyword: keyword });
  }

  function getComments(episodeId) {
    const params = {
      withRelated: 'true',
      chConvert: '0' // OpenCC is the sole conversion policy.
    };
    if (getCustomBaseUrl() !== null) params.format = 'json';
    return request('GET', '/api/v2/comment/' + episodeId, params);
  }

  function getBangumi(bangumiId) {
    return request('GET', '/api/v2/bangumi/' + bangumiId);
  }

  function httpError(res, data) {
    let base = getCustomBaseUrl() === null && data && typeof data.errorMessage === 'string' && data.errorMessage
      ? data.errorMessage : t('ddp_api_error');
    if (res && typeof res.statusCode === 'number' && (res.statusCode < 200 || res.statusCode >= 300)) {
      return base + ' (' + res.statusCode + ')';
    }
    return base;
  }

  function convertComments(comments) {
    return parseDanmakuSource(comments, '', 'dandanplay');
  }

  function ensureCacheDir() {
    if (ddpCacheDirPromise) return ddpCacheDirPromise;
    try {
      let cacheDir = utils.resolvePath('@data/danmaku-cache/');
      if (!cacheDir) return Promise.resolve(null);
      if (file.exists(cacheDir)) return Promise.resolve(cacheDir);
      // IINA has no file.mkdir API. Await mkdir before the first cache write.
      ddpCacheDirPromise = utils.exec('/bin/mkdir', ['-p', cacheDir]).then(function (result) {
        return result && result.status === 0 ? cacheDir : null;
      }).catch(function (error) {
        log.log('[ddp] cache directory error: ' + error);
        return null;
      }).then(function (dir) {
        ddpCacheDirPromise = null;
        return dir;
      });
      return ddpCacheDirPromise;
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function saveVideoCache(videoPath, episodeId, animeTitle, episodeTitle, comments, cachedAt) {
    const cacheFile = ddpCacheFile(videoPath, getCustomBaseUrl());
    if (!cacheFile || !episodeId) return Promise.resolve(false);
    let content = JSON.stringify({
      videoPath: videoPath,
      episodeId: episodeId,
      animeTitle: animeTitle || '',
      episodeTitle: episodeTitle || '',
      cachedAt: cachedAt === undefined ? Date.now() : cachedAt,
      schemaVersion: 2,
      comments: comments && comments.sourceType ? comments.comments : comments || []
    });
    cacheWriteQueue = cacheWriteQueue.then(ensureCacheDir).then(function (dir) {
      if (!dir) return false;
      if (file.write(cacheFile, content) === false) throw new Error('Cache write failed');
      return true;
    }).catch(function (e) {
      log.log('[ddp] saveVideoCache error: ' + e);
      return false;
    });
    return cacheWriteQueue;
  }

  function readVideoCache(videoPath) {
    if (!videoPath) return null;
    try {
      let f = ddpCacheFile(videoPath, getCustomBaseUrl());
      if (!f || !file.exists(f)) return null;
      let content = file.read(f);
      if (!content) return null;
      let data = JSON.parse(content);
      if (!data || !data.episodeId || !Array.isArray(data.comments)) return null;
      if (data.videoPath && data.videoPath !== videoPath) return null;
      data.stale = isDdpCacheStale(data.cachedAt);
      data.document = parseDanmakuSource(data.comments, '', 'dandanplay');
      data.comments = data.document.comments;
      return data;
    } catch (e) {
      log.log('[ddp] readVideoCache error: ' + e);
      return null;
    }
  }

  return {
    getCustomBaseUrl: getCustomBaseUrl,
    episodePath: episodePath,
    matchVideo: matchVideo,
    searchAnime: searchAnime,
    getComments: getComments,
    getBangumi: getBangumi,
    httpError: httpError,
    convertComments: convertComments,
    saveVideoCache: saveVideoCache,
    readVideoCache: readVideoCache
  };
}

module.exports = {
  DDP_LOAD_ORIGIN: DDP_LOAD_ORIGIN,
  ddpParseBody: ddpParseBody,
  ddpErrStr: ddpErrStr,
  ddpCacheFile: ddpCacheFile,
  isDdpCacheStale: isDdpCacheStale,
  projectMatches: projectMatches,
  createDdpClient: createDdpClient
};
