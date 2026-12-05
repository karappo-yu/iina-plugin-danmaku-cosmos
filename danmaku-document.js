// Source text exists only at this I/O boundary. The IR retains native rendering
// metadata (especially date/premium) as well as normalized filtering fields.
const entities = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
const dateIndexes = new WeakMap();
const simplifiedByConverter = new WeakMap();

function decodeXmlText(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, function (entity, key) {
    key = key.toLowerCase();
    if (key[0] !== '#') return entities[key];
    const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : entity;
  });
}

function decodeXmlContent(text) {
  text = text.replace(/\r\n?/g, '\n');
  if (!text.includes('<')) return decodeXmlText(text);
  return text.split(/(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)/g).map(function (part) {
    if (part.startsWith('<!--') || part.startsWith('<?')) return '';
    return part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeXmlText(part);
  }).join('');
}

function getCommentPosition(commands) {
  for (let i = 0; i < Math.min(commands.length, 64); i++) {
    const command = commands[i].toLowerCase();
    if (command === 'ue' || command === 'shita' || command === 'naka') return command;
  }
  return 'naka';
}

function emptyDateInfo() {
  return {totalCount: 0, firstDay: null, lastDay: null, dayCounts: [], undatedCount: 0};
}

function postedAtSeconds(value) {
  if (typeof value !== 'string' || !value) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) value += 'T00:00:00+09:00';
  else if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) value += '+09:00';
  const time = Date.parse(value);
  return isFinite(time) ? Math.floor(time / 1000) : 0;
}

function skipXmlDoctype(text, offset) {
  let quote = '', subset = 0;
  for (let i = offset + 9; i < text.length; i++) {
    let char = text[i];
    if (quote) { if (char === quote) quote = ''; continue; }
    let close = text.slice(i, i + 4) === '<!--' ? '-->' : text.slice(i, i + 2) === '<?' ? '?>' : null;
    if (close) {
      let end = text.indexOf(close, i + 2);
      if (end < 0) break;
      i = end + close.length - 1;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '[') subset++;
    else if (char === ']') subset--;
    else if (char === '>' && subset === 0) return i + 1;
  }
  throw new Error('Invalid XML declaration');
}

// Inspect only the prolog and first root tag. Comment bodies and CDATA can
// contain literal XML-looking text and must never participate in detection.
function detectXmlSource(text) {
  let offset = 0;
  while (offset < text.length) {
    while (offset < text.length && /\s|\uFEFF/.test(text.charAt(offset))) offset++;
    let end;
    if (text.slice(offset, offset + 2) === '<?') {
      end = text.indexOf('?>', offset + 2);
      if (end < 0) break;
      offset = end + 2;
    } else if (text.slice(offset, offset + 4) === '<!--') {
      end = text.indexOf('-->', offset + 4);
      if (end < 0) break;
      offset = end + 3;
    } else if (text.slice(offset, offset + 9) === '<!DOCTYPE' && /\s/.test(text[offset + 9] || '')) {
      offset = skipXmlDoctype(text, offset);
    } else {
      // Eight characters cover the longest supported root and its delimiter.
      let root = /^<(packet|chat|i|d)(?=[\s/>])/.exec(text.slice(offset, offset + 8));
      if (root) return {offset: offset, sourceType: root[1] === 'packet' || root[1] === 'chat' ? 'nico-xml' : 'bilibili-xml'};
      break;
    }
  }
  throw new Error('Unsupported danmaku source');
}

function xmlTagEnd(source, start) {
  let quote = '';
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (char === '<') break;
    if (quote) { if (char === quote) quote = ''; }
    else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i;
  }
  return -1;
}

function* readXmlComments(source, tag) {
  const tokens = new RegExp('<!--|<!\\[CDATA\\[|<\\?|<(/?)' + tag + '(?=[\\s/>])', 'g');
  const closingTail = /\s*>/y;
  const attributes = /(?:^|\s)([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g;
  const sectionEnds = {'<!--': '-->', '<![CDATA[': ']]>', '<?': '?>'};
  let start = -1, attrs, token;
  while ((token = tokens.exec(source)) !== null) {
    if (token[1] === undefined) {
      const close = sectionEnds[token[0]];
      const end = source.indexOf(close, tokens.lastIndex);
      if (end < 0) return;
      tokens.lastIndex = end + close.length;
    } else if (token[1] === '/') {
      closingTail.lastIndex = tokens.lastIndex;
      if (!closingTail.test(source)) continue;
      tokens.lastIndex = closingTail.lastIndex;
      if (start >= 0 && attrs.deleted !== '1') yield [attrs, decodeXmlContent(source.slice(start, token.index))];
      start = -1;
    } else {
      const end = xmlTagEnd(source, tokens.lastIndex);
      if (end < 0) continue;
      const rawAttrs = source.slice(tokens.lastIndex, end);
      tokens.lastIndex = end + 1;
      if (/\/\s*$/.test(rawAttrs)) continue;
      // A new row also lets us recover from an earlier unclosed row.
      attrs = Object.create(null);
      let attr;
      while ((attr = attributes.exec(rawAttrs)) !== null) attrs[attr[1]] = decodeXmlText(attr[3]);
      start = end + 1;
    }
  }
}

function parseDanmakuSource(rawContent, path, sourceHint) {
  let source = rawContent;
  let sourceType = sourceHint;
  if (typeof source === 'string') {
    const text = source.trim();
    if (text[0] === '[' || text[0] === '{') source = JSON.parse(text);
    else {
      const xml = detectXmlSource(text);
      sourceType = xml.sourceType;
      source = text.slice(xml.offset);
    }
  }
  if (source && source.source === 'dandanplay') { sourceType = 'dandanplay'; source = source.comments; }
  if (typeof source !== 'string' && !Array.isArray(source)) throw new Error('Invalid danmaku source');
  if (!sourceType || sourceType === 'nico-json') {
    if (source.some(function (entry) { return entry && Array.isArray(entry.comments); })) {
      sourceType = 'nico-json-v1';
    } else if (!source.length || source.some(function (entry) {
      return entry && [entry.chat, entry.thread, entry.ping, entry.chat_result, entry.global_num_res, entry.leaf]
        .some(function (record) { return record && typeof record === 'object' && !Array.isArray(record); });
    })) {
      sourceType = 'nico-json-legacy';
    } else {
      throw new Error('Unsupported danmaku source');
    }
  }
  const comments = [], byDay = new Map(), always = [], dateInfo = emptyDateInfo();
  let durationSec = null, ordinal = 0;
  function add(value) {
    const id = ordinal++;
    if (typeof value.text !== 'string' || !value.text) return;
    const time = value.vpos;
    const vpos = typeof time === 'number' || (typeof time === 'string' && time.trim()) ? Math.round(time) : NaN;
    if (!Number.isSafeInteger(vpos)) return;
    const commands = (Array.isArray(value.commands) ? value.commands : String(value.commands || '').split(/\s+/)).filter(function (c) { return typeof c === 'string' && c.length > 0; });
    if (value.isOwner && value.text[0] === '/' && commands.indexOf('invisible') === -1) commands.push('invisible');
    const dateSec = Number.isSafeInteger(Math.floor(value.dateSec)) && value.dateSec > 0 ? Math.floor(value.dateSec) : 0;
    const rawPostedSec = value.postedDateSec !== undefined ? value.postedDateSec : dateSec;
    const postedSec = Number.isSafeInteger(Math.floor(rawPostedSec)) && rawPostedSec > 0 ? Math.floor(rawPostedSec) : 0;
    const tzOffset = value.dayTzOffsetSec !== undefined ? value.dayTzOffsetSec : 32400;
    const rawDay = value.dated && postedSec > 0 ? Math.floor((postedSec + tzOffset) / 86400) : null;
    // Keep days within 1970-01-01..9999-12-31 so sidebar formatFilterDay() never throws RangeError.
    const day = rawDay !== null && rawDay >= 0 && rawDay <= 2932896 ? rawDay : null;
    const order = Number(value.densityOrder);
    const number = Number(value.no);
    const comment = {
      id, vpos, text: value.text,
      pos: getCommentPosition(commands), commands: Object.freeze(commands), userId: String(value.userId == null ? '' : value.userId),
      no: Number.isFinite(number) ? number : 0, day: day, nicoru: Number(value.nicoru) || 0,
      isOwner: !!value.isOwner, isEasy: !!value.isEasy,
      dateSec: dateSec, dateUsec: Math.max(0, Math.min(999999, Math.floor(Number(value.dateUsec)) || 0)),
      premium: value.premium !== false, isMyPost: !!value.isMyPost,
      densityOrder: Number.isFinite(order) && order > 0 ? value.densityOrder : null,
    };
    comments.push(Object.freeze(comment));
    if (value.dated && !comment.isOwner && !comment.isEasy) {
      dateInfo.totalCount++;
      if (day === null) dateInfo.undatedCount++;
    }
    if (day === null || comment.isOwner || comment.isEasy) always.push(comment);
    else {
      let bucket = byDay.get(day);
      if (!bucket) byDay.set(day, bucket = []);
      bucket.push(comment);
    }
  }
  if (sourceType === 'nico-json-v1') {
    source.forEach(function (thread) {
      if (!thread || !Array.isArray(thread.comments)) return;
      if (durationSec === null && thread.fork === 'main' && Number.isFinite(thread.duration) && thread.duration > 0) durationSec = thread.duration;
      thread.comments.forEach(function (c) {
        if (!c || c.deleted === 1) return;
        add({vpos: typeof c.vposMs === 'number' ? Math.floor(c.vposMs / 10) : NaN, text: c.body,
          commands: c.commands, userId: c.userId, no: c.no, densityOrder: c.no, nicoru: c.nicoruCount,
          dateSec: postedAtSeconds(c.postedAt), dated: true, isOwner: thread.fork === 'owner', isEasy: thread.fork === 'easy',
          premium: !!c.isPremium, isMyPost: c.isMyPost});
      });
    });
  } else if (sourceType === 'nico-json-legacy') {
    source.forEach(function (entry) {
      const c = entry && entry.chat;
      if (!c || Array.isArray(c) || c.deleted === 1) return;
      add({vpos: c.vpos, text: c.content, commands: c.mail, userId: c.user_id, no: c.no, densityOrder: c.no,
        nicoru: c.nicoru, dateSec: Number(c.date), dateUsec: c.date_usec, dated: true, isOwner: !c.user_id, premium: c.premium === 1});
    });
  } else if (sourceType === 'dandanplay') {
    source.forEach(function (c) {
      if (!c) return;
      if (typeof c.p === 'string') {
        const p = c.p.split(','), time = Number(p[0]), mode = Number(p[1]), color = Number(p[2]);
        if (!p[0].trim() || !Number.isFinite(time) || !Number.isInteger(mode) || mode < 1 || mode > 6 || !Number.isFinite(color)) return;
        add({vpos: time * 100, text: c.m, commands: [mode === 4 ? 'shita' : mode === 5 ? 'ue' : 'naka', '#' + ((color >>> 0) & 0xFFFFFF).toString(16).padStart(6, '0')], userId: p[3], dateSec: 1767196800});
      } else if (c.vpos !== undefined && c.commands) {
        // Versioned IR disk cache. Revalidate once, at the read boundary.
        add(Object.assign({}, c));
      } else {
        // Read compatibility for existing DDP caches/exports.
        add({vpos: c.t, text: c.text, commands: c._commands, userId: c._userId, no: c._no, isOwner: c._isOwner, dateSec: c._dateSec || 1767196800});
      }
    });
  } else {
    const nico = sourceType === 'nico-xml';
    if (typeof source !== 'string') throw new Error('Unsupported danmaku source');
    for (const [attrs, text] of readXmlComments(source, nico ? 'chat' : 'd')) {
      if (nico) {
        add({vpos: attrs.vpos && attrs.vpos.trim() ? Number(attrs.vpos) : NaN, text: text, commands: attrs.mail, userId: attrs.user_id,
          no: Number(attrs.no), densityOrder: Number(attrs.no), dateSec: Number(attrs.date), dateUsec: Number(attrs.date_usec), dated: true,
          nicoru: Number(attrs.nicoru), isOwner: attrs.fork === '1' || attrs.fork === 'owner', premium: attrs.premium === '1'});
      } else {
        const p = (attrs.p || '').split(','), time = Number(p[0]), mode = Number(p[1]), size = Number(p[2]);
        if (!p[0].trim() || !Number.isInteger(mode) || mode < 1 || mode > 6) continue;
        // The engine supports only global reversal, so mode 6 uses scrolling layout.
        const commands = [mode === 4 ? 'shita' : mode === 5 ? 'ue' : 'naka'];
        if (size >= 36) commands.push('big'); else if (size > 0 && size <= 15) commands.push('small');
        const color = Number.isFinite(Number(p[3])) ? (Number(p[3]) >>> 0) & 0xFFFFFF : 0xFFFFFF;
        commands.push('#' + color.toString(16).padStart(6, '0'));
        // Keep dateSec synthetic (2026) so niconicomments always renders Bilibili in HTML5 mode,
        // while using valid p[4] Unix-second timestamps (2000-01-01..9999-12-31, UTC+8) for date slicing.
        const rawTs = Number(p[4]);
        const floorTs = Math.floor(rawTs);
        const postedDateSec = Number.isSafeInteger(floorTs) && floorTs >= 946684800 && Math.floor((floorTs + 28800) / 86400) <= 2932896 ? floorTs : 0;
        add({vpos: time * 100, text: text, commands: commands, userId: p[6], no: Number(p[7]),
          densityOrder: rawTs, dateSec: 1767196800, postedDateSec: postedDateSec, dayTzOffsetSec: 28800, dated: true});
      }
    }
  }
  dateInfo.dayCounts = Array.from(byDay, function ([day, bucket]) { return Object.freeze([day, bucket.length]); }).sort(function (a, b) { return a[0] - b[0]; });
  if (dateInfo.dayCounts.length) {
    dateInfo.firstDay = dateInfo.dayCounts[0][0];
    dateInfo.lastDay = dateInfo.dayCounts[dateInfo.dayCounts.length - 1][0];
    dateIndexes.set(comments, {byDay, always});
  }
  Object.freeze(dateInfo.dayCounts);
  return Object.freeze({path: path || '', sourceType: sourceType, durationSec: durationSec, dateInfo: Object.freeze(dateInfo), comments: Object.freeze(comments)});
}

function dateBoundary(days, day, after) {
  let lo = 0, hi = days.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (days[mid][0] < day || (after && days[mid][0] === day)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function selectDateRange(doc, start, end) {
  const comments = doc.comments;
  if (start == null || end == null) return comments;
  const days = doc.dateInfo.dayCounts;
  if (days.length === 0 || (start <= days[0][0] && end >= days[days.length - 1][0])) return comments;
  const {always, byDay} = dateIndexes.get(comments);
  if (!(start <= end)) return always;
  const first = dateBoundary(days, start, false), last = dateBoundary(days, end, true);
  if (first >= last) return always;
  if (first + 1 === last && always.length === 0) return byDay.get(days[first][0]);

  let size = always.length;
  for (let i = first; i < last; i++) size += days[i][1];
  // Broad slices are cheaper to scan than to sort back into source order.
  if (size > comments.length / 8) {
    return comments.filter(c => c.day === null || c.isOwner || c.isEasy || (c.day >= start && c.day <= end));
  }
  const selected = always.slice();
  for (let i = first; i < last; i++) {
    for (const comment of byDay.get(days[i][0])) selected.push(comment);
  }
  return selected.sort((a, b) => a.id - b.id);
}

function selectDensity(comments, density) {
  if (!(density > 0)) return comments;
  density = Math.max(1, Math.floor(density));
  const windows = new Map(), keep = new Set();
  comments.forEach(function (c) {
    if (c.isOwner || c.isEasy || c.nicoru >= 3) { keep.add(c); return; }
    const win = Math.floor(c.vpos / 6000);
    if (!windows.has(win)) windows.set(win, []);
    windows.get(win).push(c);
  });
  windows.forEach(function (group) {
    if (group.length <= density) group.forEach(function (c) { keep.add(c); });
    else if (group.every(function (c) { return c.densityOrder !== null; })) {
      group.sort(function (a, b) { return b.densityOrder - a.densityOrder || a.id - b.id; });
      group.slice(0, density).forEach(function (c) { keep.add(c); });
    } else {
      for (let i = 0; i < density; i++) keep.add(group[Math.floor(i * group.length / density)]);
    }
  });
  return comments.filter(function (c) { return keep.has(c); });
}

function canSimplifySource(sourceType) {
  return sourceType === 'bilibili-xml' || sourceType === 'dandanplay';
}

const suffixColors = ['#ff8080', '#80d8ff', '#ffd580', '#b9f6a5', '#d5a6ff', '#ffb3da'];

function projectDanmaku(doc, settings) {
  settings = settings || {};
  const simplify = settings.forceSimplified && canSimplifySource(doc.sourceType) && settings.simplify;
  let simplified;
  if (typeof simplify === 'function') {
    simplified = simplifiedByConverter.get(simplify);
    if (!simplified) simplifiedByConverter.set(simplify, simplified = new WeakMap());
  }
  const sliced = selectDateRange(doc, settings.startDay, settings.endDay);
  const kept = selectDensity(sliced, settings.density);
  const window = settings.dedupeWindow;
  const hosts = window > 0 ? new Map() : null;
  const ordered = hosts ? kept.slice().sort((a, b) => a.vpos - b.vpos || a.id - b.id) : kept;
  const users = new Map(), formatted = [], items = [], merged = [];
  for (const c of ordered) {
    let text = c.text;
    if (simplified && !(c.isOwner && /^[/@＠]/.test(text))) {
      if (!simplified.has(c)) simplified.set(c, simplify(text));
      text = simplified.get(c);
    }
    const blocked = !c.isOwner && !!(settings.isBlocked && settings.isBlocked(text, c.pos));
    const item = {id: c.id, t: c.vpos, text, blocked, _owner: c.isOwner};
    let host;
    if (hosts && !c.isOwner) {
      let bucket = hosts.get(text);
      if (!bucket) hosts.set(text, bucket = new Map());
      const key = c.pos + ':' + blocked;
      const previous = bucket.get(key);
      if (previous && c.vpos - previous.item.t <= window) {
        if (++previous.count === 2) merged.push(previous);
        // Fixed comments stay individual on screen and grow as duplicates arrive.
        if (c.pos === 'naka' || blocked) continue;
      } else {
        host = {item, count: 1, overlay: null};
        bucket.set(key, host);
        items.push(item);
      }
    } else items.push(item);
    if (blocked) continue;
    if (!users.has(c.userId)) users.set(c.userId, users.size);
    const overlay = {id: c.id, no: c.no, vpos: c.vpos, content: text, date: c.dateSec, date_usec: c.dateUsec,
      owner: c.isOwner, premium: c.premium, mail: c.commands.slice(), user_id: users.get(c.userId), layer: -1, is_my_post: c.isMyPost,
      comboSuffix: undefined, comboSuffixColor: undefined};
    formatted.push(overlay);
    if (host && c.pos === 'naka') host.overlay = overlay;
  }
  for (const {item, count, overlay} of merged) {
    const suffix = 'x' + count;
    item.text += suffix;
    if (overlay) {
      overlay.content = item.text;
      overlay.comboSuffix = suffix;
      overlay.comboSuffixColor = suffixColors[item.id % suffixColors.length];
    }
  }
  if (!hosts) items.sort((a, b) => a.t - b.t || a.id - b.id);
  return {formatted, items, totalCount: doc.comments.length, sourceTotalCount: sliced.length, filteredCount: kept.length};
}

module.exports = {parseDanmakuSource: parseDanmakuSource, projectDanmaku: projectDanmaku,
  emptyDateInfo, canSimplifySource, dateBoundary};
