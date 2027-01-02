// As sent on 28 Dec 2026, evening (on trial): the schedule site's early-morning games on the right day (MORNING). Before it,
// 28 Dec 3.50 pm (out to everyone): TimStreams copies of 46 more sport channels (TIM_COPY); 27 Dec 2026 (out to
// everyone 28 Dec): TimStreams' backup copies (only on an app with app.bytes), Other Sports and Surfing, and backup copies as
// links on games; 25 Dec 2026 (4.30 pm): StreamFree's accented addresses, one-name games.
// The site readers sent out to the apps (app/src/main/java/tv/grandstand/app/sources/SiteScript.kt runs this; tools/push.py
// sends it). Each site can have:
//   schedule(now)  its games: {id, sport, home, away, competition, start, end (seconds since 1970), refs: [{source, url}]}
//   links(url)     a game page's links: {name, quality, url}
//   resolve(url)   where a link's video is: {url, headers}
// A site, or any of the three, left out of here is read by the app's built-in reader, which also takes over when one of
// these throws or finds nothing. app.fail('why') is a plain no: the page is as expected and it isn't on.
// app.* is all there is to work with (ScriptRun's HELPERS); pages are numbers. Patterns given to app.* run in the app as
// Java's regular expressions: flags i and s only, and { } need a backslash outside [ ]. app.scan leaves out the whole match
// (m[0]) unless asked for it, and a page's text should stay out there: the engine has 12 MB for everything.

const VS = /\s+vs?\.?\s+/i;
const unique = (list, by) => { const seen = new Set(); return list.filter(x => { const k = by ? by(x) : x; return !seen.has(k) && seen.add(k); }); };
const capital = w => w.charAt(0).toUpperCase() + w.slice(1);
const spaced = slug => slug.split('-').map(capital).join(' ');
const query = o => Object.keys(o).map(k => k + '=' + encodeURIComponent(o[k])).join('&');
const HOUR = 3600;

sites.BUFFSTREAMS = (() => {
  const BASE = 'https://mybuffstreams.plus';
  const EMBED = 'https://gooz.aapmains.net/new-stream-embed/';
  const NOT_A_FIGHT = /weigh[- ]?ins?|press conference|preview|media day|face[- ]?offs?|countdown/i;
  function fightNights(now) {
    const lists = [['/mmastreams2', 'MMA'], ['/boxingstreams2', 'BOXING']];
    const found = lists.map(() => []);
    app.each(lists.map(l => BASE + l[0]), '', (p, i) => {
      // href=".../title-game/ufc/ufc-333-…"> <div> UFC 333: Volkanovski vs. Evloev - 10:00 AM ET </div>, or since about
      // 19 Dec 2026 a table: href=".../title-game/boxing/devin-haney-vs-liam-paro-…">Devin Haney vs Liam Paro</a></td>
      for (const m of app.scan(p, /href="(https?:\/\/[^"]+\/title-game\/([^\/"]+)\/[^"]+)"[^>]*>\s*(?:<div>\s*)?([^<]+?)\s*<\/(?:div|a)>/)) {
        const title = app.clean(app.unescape(m[3]).replace(/\s*-\s*\d{1,2}:\d{2}\s*[AP]M(\s+[A-Z]{2,4})?$/i, ''));
        if (title && !NOT_A_FIGHT.test(title)) found[i].push({ url: m[1], category: m[2], title, sport: lists[i][1] });
      }
    });
    const items = unique([].concat(...found), i => i.url);
    // The listing only gives a US clock time; the event page has the exact start
    const times = {};
    app.each(items.map(i => i.url), BASE + '/', (p, i) => { times[i] = app.find(p, /countDownDate\s*=\s*(\d{9,11})/); });
    return items.map((it, i) => {
      const t = times[i];
      if (!t) return null;
      // "UFC 333: Volkanovski vs. Evloev", "Canelo Alvarez vs Christian Mbilli", "Cage Warriors 200: Dublin"
      const colon = it.title.indexOf(': ');
      const event = colon > 0 ? it.title.slice(0, colon).trim() : null;
      const rest = colon > 0 ? it.title.slice(colon + 2).trim() : it.title;
      const vs = rest.split(VS);
      const fighters = vs.length === 2 && vs.every(v => v.trim());
      const start = Number(t[1]);
      const hours = it.category === 'ufc' || it.sport === 'BOXING' ? 9 : 6;
      return {
        id: 'buffstreams:' + it.url.split('/title-game/')[1], sport: it.sport,
        home: fighters ? vs[0].trim() : it.title, away: fighters ? vs[1].trim() : null,
        competition: (fighters && event) || (it.sport === 'MMA' ? 'MMA' : 'Boxing'),
        start, end: start + hours * 3600, refs: [{ source: 'BUFFSTREAMS', url: it.url }],
      };
    }).filter(Boolean);
  }

  // The main leagues off its front page (14 Dec 2026), by the name in the address: the sport, what it's called here, hours it runs.
  // Not college basketball or friendlies: dozens a day that nobody else lists
  const LEAGUES = {
    'nfl': ['NFL', 'NFL', 4], 'nba': ['BASKETBALL', 'NBA', 3], 'nhl': ['ICE_HOCKEY', 'NHL', 3], 'mlb': ['BASEBALL', 'MLB', 4],
    'premier-league': ['FOOTBALL', 'Premier League', 2.3], 'laliga': ['FOOTBALL', 'La Liga', 2.3], 'serie-a': ['FOOTBALL', 'Serie A', 2.3],
    'bundesliga': ['FOOTBALL', 'Bundesliga', 2.3], 'ligue-1': ['FOOTBALL', 'Ligue 1', 2.3], 'champions-league': ['FOOTBALL', 'Champions League', 2.6],
    'uefa-champions-league': ['FOOTBALL', 'Champions League', 2.6], 'europa-league': ['FOOTBALL', 'Europa League', 2.6],
    'uefa-europa-league': ['FOOTBALL', 'Europa League', 2.6], 'fa-cup': ['FOOTBALL', 'FA Cup', 3], 'efl-cup': ['FOOTBALL', 'Carabao Cup', 3],
    'championship': ['FOOTBALL', 'Championship', 2.3],
  };
  // The new front page's address has both teams' whole names ("boston-celtics-portland-trail-blazers") and its text their short
  // ones ("Celtics vs Trail Blazers"): each whole name is the stretch of the address that ends in its short one, or for
  // football starts with it. The short ones where neither works out ("Wolves")
  function wholeNames(slug, a, b) {
    const w = slug.split('-');
    const key = t => t.toLowerCase().replace(/[^a-z0-9 ]+/g, '').split(' ').filter(Boolean).join('-');
    const ends = (part, name) => name && (part === name || part.endsWith('-' + name));
    // Football's short names start the whole one ("Tottenham" of tottenham-hotspur) or shorten its words ("Man City" of
    // manchester-city): tried only when the endings find nothing, so the American names come out as they did
    const starts = (part, name) => { const p = part.split('-'), n = name.split('-'); return !!name && n.length <= p.length && n.every((x, i) => p[i].startsWith(x)); };
    for (const fits of [ends, (part, name) => ends(part, name) || starts(part, name)]) {
      for (let i = 1; i < w.length; i++) {
        const left = w.slice(0, i).join('-'), right = w.slice(i).join('-');
        if (fits(left, key(a)) && fits(right, key(b))) return [spaced(left), spaced(right)];
        if (fits(left, key(b)) && fits(right, key(a))) return [spaced(right), spaced(left)];
      }
    }
    return [a, b];
  }

  // The front page has a game's start (UTC) until it begins, then only its score: the start is remembered from before, or it's
  // on the game's own page
  function leagueGames(now) {
    let known = {};
    try { known = JSON.parse(app.kept('buffStarts') || '{}'); } catch (e) { /* asked again */ }
    const games = [];
    // Its football is on a page of its own: by 30 Dec 2026 the front page had only the American sports, and no Premier
    // League game had a BuffStreams link (the user, on Everton v Man City: "Buffstreams ain't showing"). Same table on both
    app.each([BASE + '/', BASE + '/soccer-live-streams'], '', p => {
      const times = app.scan(p, /datetime="(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/);
      const items = app.scan(p, /class="competition"\s+title="Buffstreams ([^"]+)"\s+href="(https?:\/\/[^"\/]+\/([^"\/]+)\/[^"]+\/(\d+))"/);
      items.forEach((m, i) => {
        const league = LEAGUES[m[3]];
        const teams = app.unescape(m[1]).split(VS);
        if (!league || teams.length !== 2 || !teams.every(t => t.trim())) return;
        // Its time is the one between it and the next game
        const next = i + 1 < items.length ? items[i + 1].index : Infinity;
        const t = times.find(x => x.index > m.index && x.index < next);
        const start = t ? Date.UTC(+t[1], t[2] - 1, +t[3], +t[4], +t[5]) / 1000 : known[m[4]] || 0;
        games.push({ id: m[4], url: m[2], league, home: teams[0].trim(), away: teams[1].trim(), start });
      });
      // Since about 19 Dec 2026 the front page is a table instead (24 Dec: no BuffStreams link on any NBA game since):
      // <a class="tv4-match" href=".../nba/boston-celtics-portland-trail-blazers/1694143">Celtics vs Trail Blazers</a>, and no
      // start on it at all ("45 minutes from now", "In Progress"): that's on the game's own page, asked once and remembered
      for (const m of app.scan(p, /class="tv4-match"\s+href="(https?:\/\/[^"\/]+\/([^"\/]+)\/([^"\/]+)\/(\d+))"[^>]*>\s*([^<]+?)\s*<\/a>/)) {
        const league = LEAGUES[m[2]];
        const short = app.unescape(m[5]).split(VS);
        if (!league || short.length !== 2 || !short.every(t => t.trim())) continue;
        const [home, away] = wholeNames(m[3], short[0].trim(), short[1].trim());
        games.push({ id: m[4], url: m[1], league, home, away, start: known[m[4]] || 0 });
      }
    });
    const list = unique(games, g => g.id);
    const ask = list.filter(g => !g.start);
    app.each(ask.map(g => g.url), BASE + '/', (p, i) => { ask[i].start = Number((app.find(p, /countDownDate\s*=\s*(\d{9,11})/) || [])[1]) || 0; });
    const ready = list.filter(g => g.start);
    app.keep('buffStarts', JSON.stringify(Object.fromEntries(ready.map(g => [g.id, g.start]))));
    return ready.filter(g => g.start < now + 2 * 86400).map(g => {
      const [sport, competition, hours] = g.league;
      const end = g.start + Math.round(hours * HOUR);
      return { id: 'buffstreams:' + g.id, sport, home: g.home, away: g.away, competition, start: g.start, end, refs: [{ source: 'BUFFSTREAMS', url: g.url }] };
    }).filter(g => !stale(g.end, now));
  }
  return {
    schedule(now) {
      const fights = fightNights(now);
      // (the fights still come if the front page ever changes)
      try { return fights.concat(leagueGames(now)); } catch (e) { return fights; }
    },
    names: wholeNames,                                                      // (for the tests)

    links(url) {
      const p = app.fetch(url, BASE + '/');
      const embed = (app.find(p, /src="(https?:\/\/[^"]+\/new-stream-embed\/)\d+/) || [])[1] || EMBED;
      let ids = [...new Set(app.scan(p, /changeStream\((\d+)\)">\s*([^<]*?)\s*</).map(m => m[1]))];
      // With only one server there are no server buttons, just the player itself
      if (!ids.length) ids = app.scan(p, /src="https?:\/\/[^"]+\/new-stream-embed\/(\d+)/).slice(0, 1).map(m => m[1]);
      return ids.map((id, i) => ({ name: 'BuffStreams ' + (i + 1), quality: 'HD', url: embed + id }));
    },

    // The player page names its playlist in base64 (window.atob('…')); older ones in plain text
    resolve(url) {
      const p = app.fetch(url, BASE + '/');
      const coded = app.find(p, /atob\('([A-Za-z0-9+\/=]+)'\)/);
      let video = coded && app.base64(coded[1]);
      if (!video || !video.startsWith('http')) video = (app.find(p, /https?:\/\/[^"'\s]+\.m3u8[^"'\s]*/) || [])[0];
      if (!video) return null;
      const origin = app.origin(url);
      return { url: video, headers: { Referer: origin + '/', Origin: origin, Accept: '*/*' } };
    },
  };
})();

// ---- the box network: rugbybox.me, mmabox.me, cricwatch.io and the sister sites, one template and one player between them ----

const LANGUAGES = {
  uk: '', gb: '', england: '', 'united-kingdom': '', usa: '', us: '', 'united-states': '', australia: '', canada: '', ireland: '',
  spain: 'Spanish', mexico: 'Spanish', argentina: 'Spanish', portugal: 'Portuguese', brazil: 'Portuguese', germany: 'German',
  italy: 'Italian', france: 'French', japan: 'Japanese',
};

// A site's listing pages read into entries {page, href, category, title, start}, then [game] makes a game of each (or null)
function boxSchedule(sitesToRead, now) {
  const lists = [];
  for (const s of sitesToRead) for (const path of s.pages) lists.push({ s, path, entries: [] });
  app.each(lists.map(l => l.s.base + l.path), '', (p, n) => {
    const l = lists[n];
    if (l.s.onPage) l.s.onPage(l.path, p);
    const read = re => app.scan(p, re);
    // On the newer sites the first pattern catches only a stray link or two (and runs on across several items), so whichever
    // reads more wins; on a tie the newer one, as the first can run from a link with no time into the next item
    const classic = read(/<a href="(\/[^"]+-stream)"[^>]*>.*?<h2[^>]*>(.*?)<\/h2>.*?<time content="([^"]+)"/s);
    const any = read(/<a href="(\/[^"]+)" onclick="event\.stopPropagation\(\)">(?:(?!<\/a>).)*?<h2[^>]*>((?:(?!<\/h2>).)*)<\/h2>(?:(?!<a href=).)*?<time content="([^"]+)"/s);
    l.entries = (any.length && any.length >= classic.length ? any : classic).map(m => {
      const at = /(Z|[+-]\d\d:?\d\d)$/i.test(m[3]) ? Date.parse(m[3]) / 1000 : NaN;
      const title = app.clean(app.unescape(m[2].replace(/<[^>]+>/g, '')));
      if (!at || !title) return null;
      let start = at;
      // rugbybox keeps an old date with the right kick-off time: rolled on to its next occurrence
      const floor = now - 6 * HOUR;
      if (l.s.staleDates && start < floor) start += (Math.floor((floor - start) / 86400) + 1) * 86400;
      return { s: l.s, page: l.path, href: m[1], category: m[1].replace(/^\/+|\/+$/g, '').split('/')[0], title, start };
    }).filter(Boolean);
  });
  const all = [];
  for (const l of lists) all.push(...l.entries);
  return unique(all, e => e.s.base + e.href + ' ' + e.start).map(e => e.s.game(e)).filter(Boolean);
}

// A match page's streams: English HD first, then English SD, then other languages. Each button is a page with one player
function boxLinks(site, url, extra) {
  const p = app.fetch(url, site.base + '/');
  const at = app.where(p);
  const link = (name, hd, u) => ({ name, quality: hd ? 'HD' : '', url: u });
  const own = app.find(p, BOX_PLAYER) ? [link(site.name, true, url)] : [];
  const button = (path, inner, n) => {
    const flag = (inner.match(/flag-([a-z-]+)/) || [])[1];
    const lang = flag === undefined ? '' : flag in LANGUAGES ? LANGUAGES[flag] : spaced(flag);
    return { ...link(site.name + ' ' + n + (lang ? ' (' + lang + ')' : ''), />\s*HD\s*</.test(inner), app.resolve(url, path)), foreign: !!lang };
  };
  let buttons = app.scan(p, /<button[^>]*data-openuri="(\/[^"]+\/(?:stream|link)-(\d+))"[^>]*>(.*?)<\/button>/s).map(m => button(m[1], m[3], m[2]));
  // The newer sister sites number theirs in other places in the path ("|BTN_URL|" is an ad slot)
  if (!buttons.length) buttons = app.scan(p, /<button[^>]*data-openuri="(\/[^"|]+)"[^>]*>(.*?)<\/button>/s)
    .map((m, i) => button(m[1], m[2], (m[2].match(/Link\s*(\d+)/) || [])[1] || i + 1));
  buttons = unique(buttons, b => b.url);
  if (!own.length && !buttons.length) {
    // The page as it should be, with nothing on it yet
    if (app.has(p, 'siteConfig')) app.fail('no links yet');
    return [];
  }
  const hdFirst = l => [...l.filter(b => b.quality), ...l.filter(b => !b.quality)];
  return unique([...own, ...hdFirst(buttons.filter(b => !b.foreign)), ...(extra || []), ...hdFirst(buttons.filter(b => b.foreign))], b => b.url)
    .slice(0, 10).map(({ foreign, ...l }) => l);
}

// The player: embed.min.js, embedv2.min.js (23 Nov 2026), embedv4 (27 Nov 2026)
const BOX_PLAYER = /<script[^>]*embed(?:v\d+)?\.min\.js[^>]*>/;

function boxVideo(url) {
  // The sites move domains and redirect; the player only answers pages on the one the site is on now
  let page = app.fetch(url, app.origin(url) + '/');
  const origin = app.origin(app.where(page));
  let tag = app.find(page, BOX_PLAYER);
  if (!tag && !/\/(?:stream|link)-\d+\/?$/.test(url)) {
    const subs = unique(app.scan(page, /data-openuri="(\/[^"]+\/(?:stream|link)-\d+)"|href=["'](\/[^"']+\/(?:stream|link)-\d+)["']/).map(m => m[1] || m[2]));
    for (const s of subs) {
      let p;
      try { p = app.fetch(origin + s, app.where(page)); } catch (e) { continue; }
      tag = app.find(p, BOX_PLAYER);
      if (tag) { page = p; break; }
    }
  }
  if (!tag) app.fail('Stream not live yet');
  const pageUrl = app.where(page);

  const data = {};
  for (const m of tag[0].matchAll(/data-([a-z-]+)="([^"]*)"/g)) data[m[1]] = m[2];
  const cfg = app.json(page, /siteConfig\s*=\s*/);
  if (!cfg) throw new Error('player config missing');
  if (!data.pldm) throw new Error('player host missing');
  const gc = data.gc || 'sports';
  const said = k => cfg[k] === undefined || cfg[k] === null ? '' : String(cfg[k]);
  const values = { pid: data.pid || '', vimg: data.play || '', player: data.player || 'jw', csrf: said('csrf'), csrf_ip: said('csrf_ip'), expires: said('sec_expires'), sec_hash: said('sec_hash') };
  const version = Number((tag[0].match(/embedv(\d+)/) || [0, 1])[1]);
  // The player host, then the backups the site lists
  const hosts = unique([data.pldm, ...(data['fallback-domains'] || '').split(',')].map(h => h.trim()).filter(Boolean));
  let playerUrl, player, failure;
  for (const host of hosts) {
    try {
      if (version >= 3) {
        playerUrl = 'https://' + host + '/vimpl/' + gc;
        player = app.open({ url: playerUrl, referer: pageUrl, headers: { Origin: origin }, form: { payload: app.encode64(JSON.stringify(values)) } });
      } else {
        const { vimg, pid, ...rest } = values;
        playerUrl = 'https://' + host + '/' + (version === 2 ? 'vimpl' : 'sd0embed') + '/' + gc + '?' + query({ pid, [version === 2 ? 'vimg' : 'v']: vimg, ...rest });
        player = app.fetch(playerUrl, pageUrl);
      }
      failure = null;
      break;
    } catch (e) { failure = e; }
  }
  if (failure) throw failure;
  if (app.find(player, /<title>[^<]*offline/i)) app.fail('Stream offline');

  const a = boxAuth(player, playerUrl);
  const playerOrigin = app.origin(playerUrl);
  const server = a.server.replace(/\/+$/, '');
  const token = JSON.parse(app.text(app.open({
    url: server + (server.includes('?') ? '&' : '?') + query({ scode: a.scode, stream: a.stream, expires: a.expires, u_id: a.device, session_id: a.session, host_id: a.host }),
    referer: playerUrl, headers: { Accept: 'application/json', 'X-CSRF-Auth': a.csrf, Origin: playerOrigin },
  })));
  if (!token.device_id) throw new Error('token refused');
  const [base, q] = a.source.split('?');
  const video = base + '?' + [...(q || '').split('&').filter(x => x && x.split('=')[0] !== 'u_id'), 'u_id=' + encodeURIComponent(token.device_id)].join('&');
  return { url: video, headers: { Referer: playerUrl, Origin: playerOrigin, Accept: '*/*' } };
}

// What the token server needs, out of the player page: one object of named fields, of two kinds so far
function boxAuth(player, playerUrl) {
  const whole = s => (/^(https?:)?\//.test(s) ? s : app.base64(s));
  const sec = app.json(player, /SecKeyPlayerConfig\["[^"]*"\]\s*=\s*/);
  if (sec) {
    const need = k => { const v = sec[k]; if (v === undefined || v === null || v === '') throw new Error('player changed (' + k + ')'); return String(v); };
    return {
      source: app.resolve(playerUrl, whole(need('urlSource'))), server: whole(need('secTokenUrl')), csrf: app.base64(need('csrf_token')), scode: need('sCode'),
      stream: need('strUnqId'), expires: need('expireTs'), device: need('device_id'), session: need('session_id'), host: sec.edgeHostId || 's-c1',
    };
  }
  const js = app.parts(player, /<script[^>]*>(.*?)<\/script>/s, 'scode')[0];
  if (js === undefined) {
    // A copy-protected service's encrypted feed, not a restream: the app doesn't play those
    if ((app.has(player, 'PLAYER_CONFIG') && app.has(player, 'keySystem')) || (app.has(player, 'STUDY_CONFIG') && app.has(player, '"drm"'))) app.fail('encrypted stream (not supported)');
    throw new Error('player changed (script)');
  }
  if (!app.find(js, /[{,]mediaSource:/)) throw new Error('an older player'); // the app's own reader knows those
  const field = k => { const m = app.find(js, '[{,]' + k + ':(?:"((?:[^"\\\\]|\\\\.)*)"|(\\d+))'); return m && (m[1] || m[2]).replace(/\\\//g, '/'); };
  const need = k => { const v = field(k); if (!v) throw new Error('player changed (' + k + ')'); return v; };
  const decoded = (k, how) => (field(how) === 'plain' ? need(k) : app.base64(need(k)));
  const raw = (app.find(js, /[{,]mediaSource:\[([\d,\s]+)\]/) || [])[1] || need('mediaSource');
  const text = /^\d+(\s*,\s*\d+)+$/.test(raw) ? String.fromCharCode(...raw.split(',').map(Number)) : raw;
  return {
    source: /^(http|\/\/)/.test(text) ? app.resolve(playerUrl, text) : app.base64(text), server: decoded('authEndpoint', 'authEndpointEncoding'),
    csrf: decoded('csrfToken', 'csrfEncoding'), scode: need('scode'), stream: need('stream'), expires: need('expires'), device: need('deviceId'),
    session: need('sessionId'), host: field('edgeHostId') || 's-c1',
  };
}

const boxGame = (e, source, g) => ({ start: e.start, end: e.start + g.hours * HOUR, refs: [{ source, url: e.s.base + e.href }], ...g });

// rugbybox.me: league and union. Its own league-/union- prefixes are unreliable, so known competitions decide the code first
const RUGBYBOX = (() => {
  const COMPETITIONS = {
    nrc: 'Bunnings NPC', npc: 'Bunnings NPC', 'french-top-14': 'Top 14', 'top-14': 'Top 14', nrl: 'NRL', nrlw: 'NRLW', 'super-rugby': 'Super Rugby',
    premiership: 'Premiership', urc: 'URC', 'champions-cup': 'Champions Cup', 'challenge-cup': 'Challenge Cup', 'six-nations': 'Six Nations',
    'rugby-championship': 'Rugby Championship', 'pro-d2': 'Pro D2', 'european-cup': 'Champions Cup', 'super-league': 'Super League',
    'world-cup': 'World Cup', internationals: 'International',
  };
  const LEAGUE = ['nrl', 'nrlw', 'world-cup', 'origin', 'state-of-origin', 'pacific-championships'];
  const UNION = ['european-cup', 'champions-cup', 'challenge-cup', 'super-league', 'nrc', 'npc', 'french-top-14', 'top-14', 'pro-d2', 'premiership',
    'urc', 'super-rugby', 'six-nations', 'rugby-championship', 'currie-cup', 'internationals'];
  return {
    base: 'https://rugbybox.me', name: 'RugbyBox', pages: ['/rugby-league-streams', '/rugby-union-streams'], staleDates: true,
    game(e) {
      const [home, away] = app.teams(e.title, true);
      if (!home) return null;
      const cat = e.category.replace(/^union-/, '').replace(/^league-/, '');
      const union = LEAGUE.includes(cat) ? false : UNION.includes(cat) ? true : /^union-/.test(e.category) ? true : /^league-/.test(e.category) ? false : e.page.includes('union');
      return boxGame(e, 'RUGBYBOX', {
        id: 'rugbybox:' + e.href, sport: union ? 'RUGBY_UNION' : 'RUGBY_LEAGUE', home, away, hours: 2,
        competition: app.label(e.title) || COMPETITIONS[cat] || cat.split('-').map(w => (w.length <= 3 ? w.toUpperCase() : capital(w))).join(' '),
      });
    },
  };
})();

// mmabox.me: UFC, other MMA, boxing, WWE
const MMABOX = (() => {
  const SPORTS = { ufc: 'MMA', mma: 'MMA', bellator: 'MMA', bkfc: 'MMA', boxing: 'BOXING', wwe: 'WRESTLING' };
  const NOT_A_FIGHT = /weigh[- ]?ins?|press conference|preview show|media day|face[- ]?offs?|countdown|open workouts?|embedded/i;
  // Long all-caps words to title case ("GLORY" -> "Glory"); UFC, BKFC, ONE stay
  const tidy = s => s.split(' ').map(w => (w.length >= 5 && w === w.toUpperCase() ? capital(w.toLowerCase()) : w)).join(' ');
  const promotion = s => tidy(s.replace(/\s+\d.*$/, '') || s);
  return {
    base: 'https://mmabox.me', name: 'MMABox', pages: ['/mma-streams', '/ufc-streams', '/boxing-streams', '/wwe-streams'],
    onPage(path, p) {
      // The always-on UFC page ("UFC Events | UFC Fight Night | UFC PPV"), a backup on UFC events, and WWE's PPV one: no times on them
      const ufc = app.find(p, /<a href="(\/ufc\/[^"]+-stream)"[^>]*>(?:(?!<\/a>).)*?<h2[^>]*>[^<]*\|[^<]*<\/h2>/s);
      if (ufc) app.keep('ufcChannel', this.base + ufc[1]);
      if (path === '/wwe-streams') {
        const ppv = app.scan(p, /<a href="(\/wwe\/[^"]+-stream)"[^>]*>(?:(?!<\/a>).)*?<h2[^>]*>([^<]*)<\/h2>(?:(?!<\/a>).)*?<\/a>/s, true)
          .find(m => !m[0].includes('<time') && m[1].includes('ppv'));
        app.keep('wwePpv', ppv ? this.base + ppv[1] : '');
      }
    },
    game(e) {
      const sport = SPORTS[e.category];
      if (!sport) return null;
      if (e.title.includes(' | ')) { if (e.category === 'ufc') app.keep('ufcChannel', this.base + e.href); return null; }
      if (NOT_A_FIGHT.test(e.title)) return null;
      // "UFC Fight Night: Joaquin Buckley vs Mike Malott", "Glory 110: Prelims", "Cage Warriors 211"
      let rest = e.title, card = null, event = null;
      const c = rest.match(/^(.*?):\s*(early prelims|prelims|preliminary card|main card|undercard)$/i);
      if (c) { rest = c[1].trim(); card = c[2].split(' ').map(w => capital(w.toLowerCase())).join(' '); }
      const colon = rest.indexOf(': ');
      if (colon > 0 && VS.test(rest.slice(colon + 2))) { event = rest.slice(0, colon).trim(); rest = rest.slice(colon + 2).trim(); }
      const vs = rest.split(VS);
      const fighters = vs.length === 2 && vs.every(v => v.trim());
      // Numbered UFC cards keep their number: they're the big nights
      const by = event !== null ? (/^UFC \d+$/.test(event) ? event : promotion(event)) : fighters ? (sport === 'MMA' ? 'MMA' : sport === 'BOXING' ? 'Boxing' : 'Wrestling') : promotion(rest);
      return boxGame(e, 'MMABOX', {
        id: 'mmabox:' + e.href, sport, home: fighters ? vs[0].trim() : [tidy(rest), card].filter(Boolean).join(' '), away: fighters ? vs[1].trim() : null,
        competition: sport === 'WRESTLING' ? 'WWE' : [by, fighters && card].filter(Boolean).join(' · '),
        // A whole UFC night or big boxing card runs 7 hours or more; the app takes it down when the last fight's over
        hours: card ? 3 : e.category === 'ufc' || sport === 'BOXING' ? 9 : sport === 'WRESTLING' ? 3 : 6,
      });
    },
  };
})();

// cricwatch.io: a Test is listed once a day under one page, each day a game. Finals are "TBC vs TBC" until the teams are known
const CRICWATCH = {
  base: 'https://cricwatch.io', name: 'CricWatch', pages: ['/all-matches-streams'],
  game(e) {
    if (/\bTBC\b/.test(e.title)) return null;
    const [home, away] = app.teams(e.title, true);
    if (!home) return null;
    const format = { 'test-match': 'Test', 'odi-match': 'ODI', t20: 'T20' }[e.category] || spaced(e.category);
    return boxGame(e, 'CRICWATCH', { id: 'cricwatch:' + e.href + '@' + e.start, sport: 'CRICKET', home, away, competition: format, hours: format === 'T20' ? 4 : 8 });
  },
};

// The rest: backup links for games the other sites list, nothing of their own. The .me names redirect to wherever each lives now
const sister = (base, name, pages, sport, teamSport, hours) => ({
  base, name, pages,
  game(e) {
    if (e.title.includes(' | ')) return null;
    const colon = e.title.indexOf(': ');
    const named = colon > 0 && /\svs?\.?\s/i.test(e.title.slice(colon));
    const [home, away] = app.teams(named ? e.title.slice(colon + 2) : e.title, teamSport);
    if (!home || (teamSport && !away)) return null;
    return boxGame(e, 'BOXNET', { id: 'box:' + base + e.href, sport, home, away, competition: named ? e.title.slice(0, colon) : spaced(e.category), hours });
  },
});
const SISTERS = [
  sister('https://soccerbox.me', 'SoccerBox', ['/football-streams'], 'FOOTBALL', true, 2),
  sister('https://nhlbox.me', 'NHLBox', ['/nhl-streams', '/hockey-streams'], 'ICE_HOCKEY', true, 3),
  sister('https://mlbbox.me', 'MLBBox', ['/mlb-streams', '/baseball-streams'], 'BASEBALL', true, 4),
  sister('https://motogpstream.me', 'MotoGPStream', ['/motorsports-streams'], 'MOTORSPORT', false, 3),
  sister('https://golfstreams.me', 'GolfStreams', ['/live-golf-streams'], 'GOLF', false, 6),
  sister('https://dartsstreams.me', 'DartsStreams', ['/live-darts-streams'], 'DARTS', false, 5),
  sister('https://tennisonline.im', 'TennisOnline', ['/tennis-fixtures-online-stream'], 'TENNIS', false, 3),
  sister('https://nbabox.me', 'NBABox', ['/watch-nba-online', '/watch-nbl-online', '/watch-wnba-online', '/watch-euroleague-online'], 'BASKETBALL', true, 3),
  sister('https://nflbox.me', 'NFLBox', ['/football/nfl-2026', '/football/nfl-2027'], 'NFL', true, 4),
  sister('https://f1live.me', 'F1Live', ['/formula-1/tv-schedule', '/motor-racing/tv-schedule'], 'MOTORSPORT', false, 3),
];

sites.RUGBYBOX = { schedule: now => boxSchedule([RUGBYBOX], now), links: url => boxLinks(RUGBYBOX, url), resolve: boxVideo };
sites.CRICWATCH = { schedule: now => boxSchedule([CRICWATCH], now), links: url => boxLinks(CRICWATCH, url), resolve: boxVideo };
sites.MMABOX = {
  schedule: now => boxSchedule([MMABOX], now),
  links(url) {
    const channel = app.kept('ufcChannel');
    const ufc = url.startsWith(MMABOX.base + '/ufc/ufc-') && channel && channel !== url;
    return boxLinks(MMABOX, url, ufc ? [{ name: 'UFC channel', quality: '', url: channel }] : []);
  },
  resolve: boxVideo,
};
// ---- FSL's own player (wideiptv.top, 22 Dec 2026): its page has the stream's address in plain text, good for five minutes (the app
// asks a "Backup" link for its address again every three and a half). Not a site with games: these are sent as one more copy of a
// Live TV channel, `push.py channel "DADDYLIVE:Sky Sport 1 NZ" copy=https://wideiptv.top/player/SkyNZ1 source=BOXNET` ----
const WIDE = 'https://wideiptv.top';
function wideVideo(url) {
  const slug = url.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop();
  const p = app.fetch(url, WIDE + '/FSL.php?stream=' + slug);
  const m = app.find(p, /streamUrl:\s*"([^"]+)"/);
  app.drop(p);
  if (!m) throw new Error('no address in the FSL player page');
  return { url: m[1].replace(/\\\//g, '/'), headers: { Referer: WIDE + '/', Origin: WIDE } };
}

// ---- TimStreams (timst.* / epiembeds.online and the sisters). The player page carries the stream behind one <meta name="tk">:
// the page's key is the last path segment of a blob at tims-001.servehttp.com/p/<tk>, which the player XORs apart byte by
// byte into the signed m3u8. The old formats (an obfuscated byte array, eval(atob(...))) are the app's reader's business, not
// this; when they re-scramble, this is the only part that changes. ----
const TIM_BLOB = 'https://tims-001.servehttp.com';
function timLink(pageUrl) {
  const p = app.fetch(pageUrl, app.origin(pageUrl) + '/');
  const tk = (app.find(p, /<meta name="tk" content="([^"]+)"/i) || [])[1];
  app.drop(p);
  if (!tk) throw new Error('no tk in the TimStreams player page');
  const b = app.bytes(TIM_BLOB + '/p/' + tk, app.origin(pageUrl) + '/');
  if (!b || b.length < 2) throw new Error('the TimStreams URL blob is empty');
  const seed = b[0];
  let out = '';
  for (let i = 1; i < b.length; i++) out += String.fromCharCode(b[i] ^ tk.charCodeAt((i - 1) % tk.length) ^ ((seed + i - 1) & 255));
  const m = /https?:\/\/[^\s"'<>]+/.exec(out);
  if (!m) throw new Error('the TimStreams blob decrypted but holds no address');
  return m[0];
}

// ---- TimStreams as backup copies (27 Dec 2026): its round-the-clock channels, by the name its own list gives each
// (GET /api/channels, open to anyone). A copy's address is `https://tim-streams.com/#<its name there>`: the player page behind
// a name changes, so it's looked up when the copy is played, and the list is kept for an hour. For a Live TV channel:
// `push.py channel "DADDYLIVE:Fox Cricket" copy=https://tim-streams.com/#Fox+Sports+501+%28Cricket%29 source=BOXNET`.
// Only on an app that can fetch what isn't text (app.version 2, after 0.5.71): an older one is never shown these, and says no
// at once to one it's sent. ----
const TIM = 'https://tim-streams.com';
const timOn = () => app.version >= 2 && typeof app.bytes === 'function';
const timKey = name => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
// Our channels that have a copy there, by the channel's name as DaddyLive's schedule writes it (letters and figures only): its
// name on TimStreams. Each one's picture was looked at before it went in (its own logo on it): a name alone has been wrong
// before (FSL's "SkyNZ1" was Sky Sport Select, 24 Dec 2026).
const TIM_COPY = {
  foxcricket: 'Fox Sports 501 (Cricket)', foxcricket501: 'Fox Sports 501 (Cricket)', foxsports501: 'Fox Sports 501 (Cricket)',
  foxleague: 'Fox Sports 502 (League)', foxleague502: 'Fox Sports 502 (League)', foxsports502: 'Fox Sports 502 (League)',
  foxsports503: 'Fox Sports 503', foxsports505: 'Fox Sports 505', foxsports506: 'Fox Sports 506', foxsports507: 'Fox Sports 507',
  // (504 on the user's word, 27 Dec 2026: when looked at it showed Kayo's "more sport is moments away" card and no logo of its own)
  foxfooty: 'Fox Sports 504 (Footy)', foxfooty504: 'Fox Sports 504 (Footy)', foxsports504: 'Fox Sports 504 (Footy)',
  // 27 Dec 2026, each with its own logo on a still, 720p or better. ESPN only under its American name: "ESPN AU" is another
  // channel, and the short name alone would give it this one. Sky Sport 1 only as New Zealand's, for the same reason.
  espnusa: 'ESPN', espnus: 'ESPN', tntsports1: 'TNT Sports 1', tntsport1: 'TNT Sports 1', nbatv: 'NBA TV', skysport1nz: 'Sky Sport 1 NZ',
  // 28 Dec 2026, the rest of its sport channels in English that played from the PC (67 tried, a few seconds apart), each
  // with its own logo on a still and every piece decoded through without a complaint. A short name another country's channel
  // shares (ABC, CBS, Fox, NBC, TNT, TBS, Fox Sports 1 and 2, Sky Sport N) is only here with its country on it. Sky Sports
  // Action wore its NFL-season name ("Sky Sports NFL"): the same channel.
  abcusa: 'ABC', accnetwork: 'ACC Network', bigtennetworkbtn: 'Big Ten Network', bigtennetwork: 'Big Ten Network', btn: 'Big Ten Network',
  cbsusa: 'CBS', cbssportsnetworkcbssn: 'CBS Sports Network', cbssportsnetwork: 'CBS Sports Network', cbssn: 'CBS Sports Network',
  espnews: 'ESPNEWS', espnnews: 'ESPNEWS', espnu: 'ESPNU', foxusa: 'Fox', foxsports1usa: 'Fox Sports 1', foxsports1us: 'Fox Sports 1',
  fs1: 'Fox Sports 1', foxsports2usa: 'Fox Sports 2', foxsports2us: 'Fox Sports 2', fs2: 'Fox Sports 2', golfchannel: 'GOLF Channel',
  mlbnetwork: 'MLB Network', nbcusa: 'NBC', nbcsportsbayarea: 'NBC Sports Bay Area', nbcsportsphiladelphia: 'NBC Sports Philadelphia',
  nflnetwork: 'NFL Network', nhlnetwork: 'NHL Network', tennischannel: 'Tennis Channel', tntusa: 'TNT', tbsusa: 'TBS', trutv: 'TruTV',
  usanetwork: 'USA Network', willowcricket: 'Willow Cricket', willow2cricket: 'Willow Cricket 2', willowcricket2: 'Willow Cricket 2',
  racertv: 'RACER Network', racernetwork: 'RACER Network', skysportsaction: 'Sky Sports Action', skysportscricket: 'Sky Sports Cricket',
  skysportsfootball: 'Sky Sports Football', skysportsgolf: 'Sky Sports Golf', skysportsmainevent: 'Sky Sports Main Event',
  skysportsmix: 'Sky Sports Mix', skysportsnews: 'Sky Sports News', skysportspremierleague: 'Sky Sports Premier League',
  skysportsracing: 'Sky Sports Racing', skysportstennis: 'Sky Sports Tennis', tntsports2: 'TNT Sports 2', tntsport2: 'TNT Sports 2',
  tntsports3: 'TNT Sports 3', tntsport3: 'TNT Sports 3', tntsports4: 'TNT Sports 4', tntsport4: 'TNT Sports 4',
  premiersportsireland1: 'Premier Sports 1 IE', premiersportsireland2: 'Premier Sports 2 IE', skysport2nz: 'Sky Sport 2 NZ',
  skysport3nz: 'Sky Sport 3 NZ', skysport4nz: 'Sky Sport 4 NZ', skysport5nz: 'Sky Sport 5 NZ', skysport7nz: 'Sky Sport 7 NZ',
  skysport9nz: 'Sky Sport 9 NZ',
  // (not yet, 28 Dec 2026. Played, but not seen to be the channel: ESPN2, two pieces of a film with no ESPN2 mark; Sky
  // Sports+, showing Sky Sports News; Sky Sports F1, wearing "Sky Sports Darts" with no sound in the piece and decoding
  // errors; Sky Sport 8 NZ, wearing the Premier League channel's mark; BBC One and BBC Two, both just "BBC". Didn't play
  // from here: NBC Sports Boston (403), SEC Network, beIN Sports and Sky Sport 6 NZ (404), all six Sportsnet (their server's
  // name isn't found), TSN1-5 (403). Not tried: SuperSport, Sony, and everything not in English)
};
const timCopy = name => { const k = timKey(name); return TIM_COPY[k] || TIM_COPY[k.replace(/(uk|usa|us|nz|au|hd)$/, '')]; };
// A game's refs for the channels in [names] that have a copy there: one each
const timRefs = names => (timOn() ? unique(names.map(timCopy).filter(Boolean)) : []).map(n => ({ source: 'BOXNET', url: TIM + '/#' + enc(n) }));

// Its player pages by channel name: a function from a name to that channel's pages (two at most)
function timPages(now) {
  let kept = null;
  try { kept = JSON.parse(app.kept('timPages') || 'null'); } catch (e) { /* asked again */ }
  if (!kept || now - kept.at >= HOUR) {
    const p = app.fetch(TIM + '/api/channels', TIM + '/');
    const list = app.json(p, /"channels"\s*:\s*/, ['name', 'streams']) || [];
    app.drop(p);
    const pages = {};
    let host = '';
    for (const c of list) {
      const urls = ((c && c.streams) || []).map(s => s && s.url).filter(u => typeof u === 'string' && u.startsWith('https://')).slice(0, 2);
      if (!c || !c.name || !urls.length) continue;
      host = host || app.origin(urls[0]);
      // (nearly all are on one site: only what comes after its name is kept, as the lot has to fit in 20,000 letters)
      pages[timKey(c.name)] = urls.map(u => (u.startsWith(host + '/') ? u.slice(host.length) : u));
    }
    if (!host) throw new Error('no channels in the TimStreams list');
    kept = { at: now, host, pages };
    app.keep('timPages', JSON.stringify(kept));
  }
  return name => (kept.pages[timKey(name)] || []).map(u => (u.startsWith('/') ? kept.host + u : u));
}

// Where a copy's video is: what timLink makes of its player page, with that page's own site as the referer the video server
// asks for. The address says when it runs out (…/secure/<signature>/<unix time>/…), about two and a half hours on: it's asked
// for again ten minutes before that (`again`, in seconds), not every three and a half minutes like the other backups.
function timVideo(url) {
  if (!timOn()) app.fail('TimStreams needs the newer app');
  const name = dec(url.split('#')[1] || '');
  const now = Math.floor(Date.now() / 1000);
  const pages = timPages(now)(name);
  if (!pages.length) app.fail('TimStreams has no ' + (name || 'channel of that name') + ' now');
  let why = 'nothing';
  for (const page of pages) {
    let link;
    try { link = timLink(page); } catch (e) { why = String((e && e.message) || e).replace(/\[\[|\]\]/g, '').slice(0, 120); continue; }
    if (typeof link !== 'string' || !link.startsWith('https://')) { why = 'no address'; continue; }
    const ends = Number((link.match(/\/(\d{10})\//) || [])[1]) || 0;
    const site = app.origin(page);
    return { url: link, headers: { Referer: site + '/', Origin: site }, again: ends > now + 900 ? Math.min(ends - now - 600, 2 * HOUR) : 300 };
  }
  app.fail('TimStreams: ' + why);
}

// The same backup copies as links on the games their channels are showing (25 Dec 2026). Until then they only played inside Live
// TV, behind Switch link, while a game whose channels all came through tvnow247 had nothing else when that was down: the A-League's
// two "no link plays" nights that month were TNT Sports and Sky Sport NZ and nothing more. By the channel's name as DaddyLive's
// schedule writes it, letters and figures only. Keep in step with what is sent (push.py show: the copies with source BOXNET);
// the film and entertainment channels aren't here.
const WIDE_COPY = {
  bbcone: 'BBCONE', bbconeuk: 'BBCONE', bbctwo: 'BBCTWO', bbctwouk: 'BBCTWO', beinsportsusa: 'beINSPORTSUS',
  cbssn: 'CBSSPORTSNETWORK', cbssportsnetwork: 'CBSSPORTSNETWORK', cbssportsnetworkcbssn: 'CBSSPORTSNETWORK', eurosport1: 'Eurosport1UK',
  eurosport1uk: 'Eurosport1UK', eurosport2: 'Eurosport2UK', eurosport2uk: 'Eurosport2UK', foxcricket: 'FOX501', foxcricket501: 'FOX501',
  foxfooty: 'FOX504', foxfooty504: 'FOX504', foxleague: 'FOX502', foxleague502: 'FOX502', foxsports2: 'FOXSPORTS2', foxsports2usa: 'FOXSPORTS2',
  foxsports501: 'FOX501', foxsports502: 'FOX502', foxsports503: 'FOX503', foxsports504: 'FOX504', foxsports505: 'FOX505', foxsports506: 'FOX506',
  foxsports507: 'FOX507', itv1: 'ITV1', itv1uk: 'ITV1', itv4: 'ITV4', itv4uk: 'ITV4', lfctv: 'LFCTV', liverpooltvlfctv: 'LFCTV', racingtv: 'RacingTV',
  racingtvuk: 'RacingTV', skysport2: 'SkyNZ2', skysport2nz: 'SkyNZ2', skysport3: 'SkyNZ3', skysport3nz: 'SkyNZ3', skysport4: 'SkyNZ4',
  skysport4nz: 'SkyNZ4', skysport6: 'SkyNZ6', skysport6nz: 'SkyNZ6', skysport7: 'SkyNZ7', skysport7nz: 'SkyNZ7', skysport9: 'SkyNZ9',
  skysport9nz: 'SkyNZ9', skysportsaction: 'skysportsaction', skysportsactionuk: 'skysportsaction', skysportselect: 'SkyNZSelect',
  skysportselectnz: 'SkyNZSelect', skysportsf1: 'skysportsf1', skysportsf1uk: 'skysportsf1', skysportsfootball: 'SkySportsFootballUK',
  skysportsfootballuk: 'SkySportsFootballUK', skysportsmainevent: 'skysportsmainevent', skysportsnews: 'skysportsnews',
  skysportsnewsuk: 'skysportsnews', skysportsplus: 'skysportsplus', skysportsuk: 'skysportsplus', skysportspremierleague: 'skysportspremierleague',
  skysportstennis: 'skysportstennisuk', skysportstennisuk: 'skysportstennisuk', sportsneteast: 'SportsnetEast', sportsnetone: 'SportsnetOne',
  sportsnetontario: 'SportsnetOntario', tennischannel: 'TENNISCHANNEL', tntsport1: 'TNT1UK', tntsport2: 'tntsports2', tntsport3: 'tntsports3',
  tntsport4: 'tntsports4', tntsports1: 'TNT1UK', tntsports1uk: 'TNT1UK', tntsports2: 'tntsports2', tntsports2uk: 'tntsports2',
  tntsports3: 'tntsports3', tntsports3uk: 'tntsports3', tntsports4: 'tntsports4', tntsports4uk: 'tntsports4', tsn1: 'TSN1', tsn3: 'TSN3', tsn4: 'TSN4',
  usanetwork: 'USANETEAST'
};
const wideCopy = name => { const k = String(name).toLowerCase().replace(/[^a-z0-9]/g, ''); return WIDE_COPY[k] || WIDE_COPY[k.replace(/(uk|usa|us|nz|au|hd)$/, '')]; };
// A game's refs for the channels in [names] that have a backup copy: one each, the channel's name carried along for the link
const wideRefs = names => unique(names.map(n => [wideCopy(n), n]).filter(x => x[0]), x => x[0])
  .map(([slug, n]) => ({ source: 'BOXNET', url: WIDE + '/player/' + slug + '#' + enc(n) }));

sites.BOXNET = {
  schedule: now => boxSchedule(SISTERS, now),
  links(url) {
    if (url.startsWith(TIM + '/')) {
      // (its own name for the channel, without what it adds in brackets: "Fox Sports 501 (Cricket)")
      const name = dec(url.split('#')[1] || '').replace(/\s*\([^)]*\)\s*$/, '');
      // (named for where it comes from: the user, 27 Dec 2026, "defs say Tim Streams")
      return timOn() ? [{ name: (name || 'TV channel') + ' (Tim Streams)', quality: 'HD', url }] : [];
    }
    if (url.startsWith(WIDE + '/')) {
      const [page, name] = url.split('#');
      return [{ name: (name ? dec(name) : 'TV channel') + ' (backup)', quality: 'HD', url: page }];
    }
    const s = SISTERS.find(x => url.startsWith(x.base));
    return s ? boxLinks(s, url) : [];
  },
  resolve: url => (url.startsWith(TIM + '/') ? timVideo(url) : url.startsWith(WIDE + '/') ? wideVideo(url) : boxVideo(url)),
};

// ---- viprow.im: the schedule is in every page as window.ftbPageData = { schedule: [...], league: {...} }, and a game's own page has
// its links in there too (empty until near the start) ----

const SPORT = {
  RUGBY_LEAGUE: 'Rugby League', RUGBY_UNION: 'Rugby Union', AFL: 'AFL', CRICKET: 'Cricket', FOOTBALL: 'Football', BASKETBALL: 'Basketball',
  BOXING: 'Boxing', MMA: 'MMA / UFC', WRESTLING: 'Wrestling', MOTORSPORT: 'Motorsport', TENNIS: 'Tennis', NFL: 'American Football', GOLF: 'Golf',
  DARTS: 'Darts', HORSE_RACING: 'Horse Racing', ICE_HOCKEY: 'Ice Hockey', BASEBALL: 'Baseball', SURFING: 'Surfing', OTHER: 'Other Sports',
};
// As the app itself writes them in addresses
const enc = s => encodeURIComponent(s).replace(/[!'()~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g, '+');
const dec = s => decodeURIComponent(s.replace(/\+/g, ' '));
// An address with its accented letters written the way a browser sends them ("málaga" -> "m%C3%A1laga"): as it stands it
// can't go in a Referer header at all, and the app refuses the request ("Unexpected char 0xe1 in Referer value")
const ascii = u => String(u).replace(/[^\x21-\x7e]/gu, c => encodeURIComponent(c));
// Past its usual length a game is still handed over for a while: the app drops it once no site thinks it's on
const stale = (end, now) => now >= end + 4 * HOUR;

sites.VIPROW = (() => {
  const BASE = 'https://viprow.im';
  const SECTIONS = [
    ['rugby', 'RUGBY_UNION'], ['aussie-rules', 'AFL'], ['football', 'FOOTBALL'], ['basketball', 'BASKETBALL'], ['boxing', 'BOXING'], ['mma', 'MMA'],
    ['motorsports', 'MOTORSPORT'], ['tennis', 'TENNIS'], ['american-football', 'NFL'], ['golf', 'GOLF'], ['darts', 'DARTS'],
    ['horse-racing', 'HORSE_RACING'], ['ice-hockey', 'ICE_HOCKEY'], ['baseball', 'BASEBALL'],
  ];
  // Main leagues and cups only: it lists ~500 football games a week
  const KEEP = [
    /^(england )?premier league$|^epl$/i, /^(uefa )?champions league$/i, /europa league/i, /conference league/i, /\ba[- ]league\b/i, /^(spain )?la liga$/i,
    /^(italy )?serie a$/i, /^(germany )?bundesliga$/i, /^(france )?ligue 1$/i, /^england championship$/i, /fa cup/i, /efl cup|carabao|league cup/i,
    /world cup/i, /nations league/i, /^(uefa )?euro/i, /copa america/i, /major league soccer/i, /eredivisie/i, /scottish premiership/i, /saudi.*pro league/i,
  ];
  const DROP = /africa|caf\b|frauen|u-?1[79]|u-?2[013]|youth/i;
  // League and union are filed together. Union competitions are matched first; a name that says neither is union, and RugbyBox decides
  const UNION = ['european', 'champions cup', 'premiership', 'top 14', 'pro d2', 'united rugby', 'urc', 'super rugby', 'six nations', 'rugby championship',
    'provincial', 'npc', 'currie cup', 'wxv', 'sevens', 'bledisloe'];
  const LEAGUE = ['league', 'nrl', 'origin', 'challenge cup', 'pacific championship'];
  // Minutes, plus 20 for overtime and long breaks (it gives every league 180)
  const MINUTES = { RUGBY_LEAGUE: 120, RUGBY_UNION: 120, AFL: 170, FOOTBALL: 120, BASKETBALL: 150, NFL: 210, ICE_HOCKEY: 170, BASEBALL: 210 };
  const TEAMS = ['RUGBY_LEAGUE', 'RUGBY_UNION', 'AFL', 'FOOTBALL', 'BASKETBALL', 'NFL', 'ICE_HOCKEY', 'BASEBALL', 'TENNIS'];
  const NAMES = {
    'bunnings national provincial championship': 'Bunnings NPC', 'investec champions cup': 'Champions Cup', 'european rugby challenge cup': 'Challenge Cup',
    'national hockey league': 'NHL', 'major league soccer': 'MLS', 'boxing fights': 'Boxing',
    'epl': 'Premier League', 'australian a league': 'A-League',
  };
  const has = (list, s) => list.some(x => s.includes(x));
  const whole = v => (/^\d+$/.test(String(v)) ? Number(v) : null);

  function section(p, slug, sport, now) {
    const list = app.json(p, /ftbPageData.*?\bschedule\s*:\s*/s, ['id', 'start', 'league_id', 'name']);
    if (!Array.isArray(list)) return [];
    const leagues = app.json(p, /ftbPageData.*?\bleague\s*:\s*/s, ['name', 'max_duration']) || {};
    return list.map(g => {
      const start = g && whole(g.start);
      if (!start || start > now + 7 * 86400) return null;
      const league = leagues[g.league_id] || {};
      const comp = app.clean(league.name || '') || SPORT[sport];
      const c = comp.toLowerCase();
      let real = sport;
      if (sport === 'RUGBY_UNION') real = has(UNION, c) ? 'RUGBY_UNION' : has(LEAGUE, c) ? 'RUGBY_LEAGUE' : 'RUGBY_UNION';
      if (sport === 'FOOTBALL') { const f = comp.replace(/ - /g, ' '); if (!(app.wanted && app.wanted(f)) && (!KEEP.some(r => r.test(f)) || DROP.test(f))) return null; }
      if (sport === 'NFL' && c !== 'nfl') return null;
      const minutes = whole(league.max_duration);
      const end = start + ((MINUTES[real] || (minutes === null ? 180 : minutes)) + 20) * 60;
      if (stale(end, now)) return null;
      const raw = String(g.name === undefined || g.name === null ? '' : g.name);
      const [home, away] = app.teams(app.unescape(raw), TEAMS.includes(real));
      if (!home) return null;
      const shown = real === 'RUGBY_LEAGUE' && c === 'rugby world cup' ? 'Rugby League World Cup' : real === 'RUGBY_LEAGUE' && c === "women's world cup" ? "Women's Rugby League World Cup" : NAMES[c] || comp;
      const name = enc(app.clean(raw).toLowerCase().replace(/-/g, ' ').trim().replace(/\s+/g, '-')) || 'game';
      return { id: 'viprow:' + g.id, sport: real, home, away, competition: shown, start, end, refs: [{ source: 'VIPROW', url: BASE + '/sports/' + slug + '/' + name + '/' + g.id + '/' }] };
    }).filter(Boolean);
  }

  // What's known about each place its links go
  function support(url) {
    const m = url.match(/^https?:\/\/(?:www\.)?([^\/:?#]+)(?::\d+)?([^?#]*)/);
    if (!m) return 'UNKNOWN';
    const [, host, path] = m;
    if (host === 'todaystreams.cc' && path.startsWith('/play/')) return 'SUPPORTED';
    if (host === 'todaystreams.cc' && /^\/(watch|live)\//.test(path)) return 'UNSUPPORTED';
    if (['dlive.sx', 'thedaddy.li', 'dembed.st'].includes(host)) return 'SUPPORTED';
    // Plays only in its own web player since 7 Dec 2026; the playlist it names refuses us
    if (['streame.center', 'streamec.st', 'embedcenter.st', 'flyembed.cfd', 'abisnews.com', 'liveon5.zip'].includes(host)) return 'UNSUPPORTED';
    return 'UNKNOWN';
  }

  // viprow.lc — the site's OWN links (its embedv4 player, which plays as a box site), on plain game pages (22 Dec 2026). Separate
  // from viprow.im above, which lists todaystreams/DaddyLive links. Its live-now grid needs a scrambled key we don't touch, but the
  // sport pages list each game as a plain link with its teams and kick-off, so no unscrambling is needed.
  const LC = 'https://www.viprow.lc';
  const LC_PAGES = ['american-football', 'basketball', 'football', 'ice-hockey', 'baseball', 'aussie-rules', 'mma', 'boxing', 'motorsports', 'formula-1', 'tennis', 'golf', 'darts', 'cricket'];
  const LC_SPORT = {
    'american-football': 'NFL', nfl: 'NFL', basketball: 'BASKETBALL', football: 'FOOTBALL', soccer: 'FOOTBALL', 'ice-hockey': 'ICE_HOCKEY',
    baseball: 'BASEBALL', 'aussie-rules': 'AFL', afl: 'AFL', mma: 'MMA', ufc: 'MMA', boxing: 'BOXING', 'formula-1': 'MOTORSPORT', motorsport: 'MOTORSPORT',
    motorsports: 'MOTORSPORT', tennis: 'TENNIS', golf: 'GOLF', darts: 'DARTS', cricket: 'CRICKET', 'rugby-league': 'RUGBY_LEAGUE', 'rugby-union': 'RUGBY_UNION', rugby: 'RUGBY_UNION',
    // College games are listed on the main sport pages with their own icon
    'college-football': 'NFL', 'college-basketball': 'BASKETBALL', 'mens-college-basketball': 'BASKETBALL', 'womens-college-basketball': 'BASKETBALL', wnba: 'BASKETBALL', wwe: 'WRESTLING',
  };
  const LC_MINUTES = { NFL: 210, BASKETBALL: 150, FOOTBALL: 120, ICE_HOCKEY: 170, BASEBALL: 210, AFL: 170, MMA: 360, BOXING: 360, MOTORSPORT: 240, TENNIS: 180, GOLF: 300, DARTS: 240, CRICKET: 480, RUGBY_LEAGUE: 120, RUGBY_UNION: 120 };

  function lcGames(now) {
    const found = LC_PAGES.map(() => []);
    app.each(LC_PAGES.map(s => LC + '/sports-' + s + '-online'), '', (p, i) => {
      found[i] = app.scan(p, /<summary[^>]*class="event-summary"[^>]*title="([^"]+)"><a href="(\/[^"]+-online-stream)"[\s\S]{0,400}?vip-row-icon ([a-z0-9-]+)[\s\S]{0,200}?content="([^"]+)"/).map(m => {
        // College games carry the teams' rankings ("14 St. John's v Seton Hall"): not part of the name
        const title = app.clean(app.unescape(m[1])).replace(/college/.test(m[3]) ? /(^|\sv\s+)\d{1,2}\s+(?=\S)/gi : /$^/, '$1');
        if (!/ v /i.test(title)) return null;                               // a game (two sides), not a single channel
        const start = Date.parse(m[4]) / 1000;
        if (!start) return null;
        const sport = LC_SPORT[m[3]] || LC_SPORT[m[2].replace(/^\/+/, '').split('/')[0]];
        if (!sport) return null;
        const [home, away] = app.teams(title.replace(/\s+v\s+/i, ' vs '), true);
        if (!home) return null;
        const end = start + ((LC_MINUTES[sport] || 180) + 20) * 60;
        if (stale(end, now)) return null;
        return { id: 'viprowlc:' + m[2], sport, home, away, competition: SPORT[sport] || '', start, end, refs: [{ source: 'VIPROW', url: LC + m[2] }] };
      }).filter(Boolean);
    });
    return [].concat(...found);
  }

  // Both addresses list some games (24 Dec 2026: "Santa Clara v Oregon State" and "Marquette v Butler" were on Home twice, as
  // "College Basketball" from .im and "Basketball" from .lc). The app joins one site's games to another's, not a site's games to
  // its own, so it's done here: a .lc game that .im has goes onto .im's as a second page of links; the others stay as they are.
  // A team's name as words: accents, punctuation and rankings gone, "St." a Saint in front and a State behind
  const lcName = s => {
    const w = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').split(' ')
      .filter(x => x.length > 1 && !/^\d{1,2}$/.test(x));
    return w.map((x, i) => (x !== 'st' ? x : i === 0 ? 'saint' : i === w.length - 1 ? 'state' : x));
  };
  const lcWithin = (a, b) => a.length > 0 && a.every(x => b.includes(x));
  // 2 = the same words, 1 = one name's words all in the other's ("St. John's", "St. John's N.Y."), 0 = not the same team
  const lcSame = (a, b) => (lcWithin(a, b) && lcWithin(b, a) ? 2 : lcWithin(a, b) || lcWithin(b, a) ? 1 : 0);
  // A game whose time isn't set yet stands on .im at midnight UTC on its day, and .im doesn't always put it right. On 27 Dec 2026
  // four NFL games stood at 00:00: the Colts' was two and a half hours after its real kick-off, which .lc had. So .lc's game was
  // a tile of its own, live, while NFLBox's and BuffStreams' links joined .im's tile "starting at 11 am" (the user: "Same as nfl
  // box"). A .im game on the stroke of midnight that nothing has joined goes with a .lc game of the very same two names within
  // LC_UNSET of it, and takes .lc's times. The NFL's teams meet once a week; elsewhere three hours, as the app allows two sites.
  const LC_UNSET = { NFL: 36 * 3600 }, LC_UNSET_ELSE = 3 * 3600;
  function lcJoined(im, lc) {
    const names = im.map(g => (g.away ? [lcName(g.home), lcName(g.away)] : null));
    const same = (i, h, a) => Math.max(Math.min(lcSame(names[i][0], h), lcSame(names[i][1], a)), Math.min(lcSame(names[i][0], a), lcSame(names[i][1], h)));
    const own = [], later = [], taken = im.map(() => false);
    for (const l of lc) {
      const h = lcName(l.home), a = lcName(l.away);
      let best = -1, score = 0, tied = false;
      im.forEach((g, i) => {
        if (!names[i] || g.sport !== l.sport || Math.abs(g.start - l.start) > 30 * 60) return;
        const s = same(i, h, a);
        if (s > score) { best = i; score = s; tied = false; } else if (s && s === score) tied = true;
      });
      // Two it could be ("Oregon v Michigan" and "Oregon State v Michigan State" at the same hour): left a game of its own.
      // (Two with its very names: .im has it twice itself, and the first will do)
      if (best < 0 || (tied && score < 2)) { later.push(l); continue; }
      im[best].refs = im[best].refs.concat(l.refs);
      im[best].end = Math.max(im[best].end, l.end);
      taken[best] = true;
    }
    // The ones left over: .im's game with no time set, if it has one (the nearest, should there be two)
    for (const l of later) {
      const h = lcName(l.home), a = lcName(l.away);
      let best = -1;
      im.forEach((g, i) => {
        if (taken[i] || !names[i] || g.sport !== l.sport || g.start % 86400 !== 0) return;
        const apart = Math.abs(g.start - l.start);
        if (apart > (LC_UNSET[g.sport] || LC_UNSET_ELSE) || same(i, h, a) < 2) return;
        if (best < 0 || apart < Math.abs(im[best].start - l.start)) best = i;
      });
      if (best < 0) { own.push(l); continue; }
      im[best].refs = im[best].refs.concat(l.refs);
      im[best].start = l.start;
      im[best].end = l.end;
      taken[best] = true;
    }
    return im.concat(own);
  }

  // A viprow.lc game page's own streams: each "stream-N" button is an embedv4 player page (resolved by boxVideo, like the box sites)
  function lcLinks(url) {
    const p = app.fetch(url, LC + '/');
    return unique(app.scan(p, /data-uri="(\/[^"]+-online-stream-(\d+))"/).map(m => ({ n: m[2], path: m[1] })), s => s.path)
      .map(s => ({ name: 'VipRow ' + s.n, quality: '', url: LC + s.path, support: 'SUPPORTED' }));
  }

  return {
    schedule(now) {
      const found = SECTIONS.map(() => []);
      app.each(SECTIONS.map(s => BASE + '/sports/' + s[0] + '/'), '', (p, i) => { found[i] = section(p, SECTIONS[i][0], SECTIONS[i][1], now); });
      return lcJoined([].concat(...found), lcGames(now));
    },
    joined: lcJoined,                                                       // (for the tests)
    links(url) {
      if (url.indexOf('viprow.lc') >= 0) return lcLinks(url);
      const id = (url.match(/\/(\d+)\/?$/) || [])[1];
      const games = id && app.json(app.fetch(url, BASE + '/'), /ftbPageData.*?\bschedule\s*:\s*/s, ['links']);
      if (!games || !games[id]) return [];
      const raw = games[id].links;
      if (!raw || raw === 'null') app.fail('no links yet');
      return (Array.isArray(raw) ? raw : JSON.parse(raw)).map((l, i) => {
        const u = String((l && l.url) || '').trim();
        return u.startsWith('http') ? { name: app.clean(l.name || '') || 'Link ' + (i + 1), quality: String(l.quality || '').trim(), url: u, support: support(u) } : null;
      }).filter(Boolean);
    },
    // Through the frames until a page names a playlist. (Its channels, /play/N, go to DaddyLive's below: the app sees to that)
    resolve(url) {
      if (url.indexOf('viprow.lc') >= 0) return boxVideo(url);  // its own streams use the embedv4 player, like the box sites
      let referer = BASE + '/';
      for (let i = 0; i < 5; i++) {
        const p = app.fetch(url, referer);
        const m = app.find(p, /\bSRC\s*=\s*["'](https?:\/\/[^"']+\.m3u8[^"']*)["']/) || app.find(p, /["'](https?:\/\/[^"'\s]+?\.m3u8[^"'\s]*)["']/);
        if (m) return { url: m[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/&amp;/g, '&'), headers: { Referer: url, Origin: app.origin(url), Accept: '*/*' } };
        const next = app.scan(p, /<iframe[^>]+src=["']([^"']+)["']/i).map(f => f[1].trim().replace(/&amp;/g, '&'))
          .find(f => f && !/about:blank|googletagmanager|doubleclick|histats|facebook/.test(f));
        if (!next) break;
        referer = url;
        url = app.resolve(url, next);
      }
      app.fail(app.origin(url).replace(/^https?:\/\//, '') + " isn't supported yet, try another link");
    },
  };
})();

// ---- streamfree.top: what's on right now, 1080p, plus a few 24/7 channels (left for the app in 'streamfreeChannels') ----

sites.STREAMFREE = (() => {
  // 2 Jan 2027: streamfree.top stopped resolving (DNS gone); the site has run on strmfree.st since ~28 Dec. Repointed.
  const BASE = 'https://strmfree.st';
  const SPORTS = { soccer: 'FOOTBALL', basketball: 'BASKETBALL', hockey: 'ICE_HOCKEY', baseball: 'BASEBALL', football: 'NFL', racing: 'MOTORSPORT', tennis: 'TENNIS', cricket: 'CRICKET', combat: 'MMA' };
  const MINUTES = { FOOTBALL: 120, BASKETBALL: 150, ICE_HOCKEY: 170, BASEBALL: 210, NFL: 210, MMA: 360, BOXING: 360 };
  return {
    schedule(now) {
      const all = app.json(app.fetch(BASE + '/api/v1/streams', BASE + '/'));
      const channels = [];
      const games = ((all && all.streams) || []).map(s => {
        const key = s && s.stream_key, name = app.clean((s && s.name) || ''), league = app.clean((s && s.league) || '');
        const sport = s && (s.category === 'combat' && /box/i.test(league) ? 'BOXING' : SPORTS[s.category]);
        if (!key || !name || !sport) return null;
        const ref = BASE + '/player/' + s.category + '/' + key;
        const live = (s.live_sources || []).length > 0;
        // A 24/7 channel (no "vs"): kept whatever its list entry says. Since about 27 Dec 2026 the list reports live_sources=0
        // for every channel (RedZone, Sky Sports F1/Tennis/Cricket, Willow); the real feeds come from its own /api/v1/sources
        // call (links), so gating on live_sources here dropped them all. A channel with nothing on just lists no links.
        if (!VS.test(name)) { channels.push([name, ref]); return null; }
        const [home, away] = app.teams(name, sport !== 'MMA' && sport !== 'BOXING');
        const start = Number(s.match_timestamp) > 0 ? Math.floor(Number(s.match_timestamp)) : now;
        // Past its usual length it's on while it has a live feed; finished ones can stay listed for hours with none
        const usual = start + (MINUTES[sport] || 180) * 60;
        return { id: 'streamfree:' + key, sport, home, away, competition: league || SPORT[sport], start, end: live ? Math.max(usual, now + 1800) : usual, refs: [{ source: 'STREAMFREE', url: ref }] };
      }).filter(Boolean);
      app.keep('streamfreeChannels', JSON.stringify(channels));
      return games;
    },
    // The first two feeds (the third was far slower); a channel's ref has its name after '#'
    links(ref) {
      const [page, name] = ref.split('#');
      const [, category, key] = page.match(/\/player\/([^\/]+)\/(?:.*\/)?([^\/]+)$/);
      const o = app.json(app.fetch(BASE + '/api/v1/sources/' + enc(key), BASE + '/'));
      if (!o) return [];
      const feeds = (o.live_sources || []).length ? o.live_sources : o.sources || [];
      if (!feeds.length) app.fail('no links yet');
      const label = name ? dec(name) + ' (StreamFree)' : 'StreamFree';
      return feeds.map(f => String((f && f.url) || f).split('/').pop()).map(f => (f.startsWith(key) ? f.slice(key.length) : f)).filter(v => v && !/[3-9]$/.test(v)).map(v => {
        const i = v.indexOf('p'), quality = (i < 0 ? v : v.slice(0, i)) + 'p', n = i < 0 ? '' : v.slice(i + 1);
        return { name: label + ' ' + quality + (n ? ' ' + n : ''), quality, url: BASE + '/embed/' + category + '/' + key + v };
      });
    },
    resolve(link) {
      // A team with an accent in its name has it in the address ("málaga-vs-rayo-vallecano"): 20-22 Dec 2026, StreamFree's
      // link failed on Rayo Vallecano v Málaga, Celta Vigo v Atlético Madrid and Alavés v Elche, every time
      const url = ascii(link);
      // From anywhere but the stream's own page (…/player/cat/key) it answers 403
      const p = app.fetch(url, url.replace('/embed/', '/player/').replace(/\d{3,4}p\d*$/, ''));
      const get = re => { const m = app.find(p, re); return m && m.slice(1).find(Boolean); };
      if (get(/const IS_LIVE = (true|false)/) === 'false') app.fail('Stream not live yet');
      const key = get(/const VARIANT = '([^']+)' \+ QUALITY|const STREAM_KEY = '([^']+)'/), quality = get(/const QUALITY = '([^']+)'/);
      if (!key || !quality) throw new Error('StreamFree page changed');
      const variant = key + quality + (get(/const SOURCE_SUFFIX = '([^']*)'/) || '');
      // Which of its servers has the stream. Since the site moved to strmfree.st (28 Dec 2026) this call is refused (403) on
      // 0.5.72 and older: there the browser engine carries only /embed/ and /live/ at the new address, and this one goes out
      // on the app's own connection, which the site turns away. Every StreamFree link failed on it for two days. The site's
      // own player carries on with its origin server (/live/) when this call fails, and so does this: 30 Dec 2026, the three
      // games then on (all "externalcdn") gave a playlist and video from /live/
      let at = {};
      try { at = app.json(app.fetch(BASE + '/get-stream-key/' + enc(key), url)) || {}; } catch (e) { at = {}; }
      const headers = { Referer: url, Origin: BASE, Accept: '*/*' };
      if (at.is_external) {
        if (String(at.external_url).includes('.m3u8')) return { url: at.external_url, headers };
        app.fail(app.origin(String(at.external_url)).replace(/^https?:\/\//, '') + " isn't supported yet, try another link");
      }
      const server = at.server_name || 'origin';
      if (server === 'tiktok') app.fail("This feed isn't supported yet");
      const path = server === 'origin' ? '/live/' : server === 'externalcdn' ? '/live-externalcdn/' : '/live-cdn/';
      // Its token, by quality or (since 27 Nov 2026) by the whole variant, with _ta/_s/_sa added
      let t = null;
      try { const all = JSON.parse(get(/const _0x = (\{.*?\});/)); t = all[variant] || all[quality]; } catch (e) { /* none */ }
      const token = !t ? '' : '?' + ('_s' in t ? ['_t', '_ta', '_e', '_s', '_sa'] : ['_t', '_e', '_n']).map(k => k + '=' + (t[k] === undefined ? '' : t[k])).join('&');
      // Both of its own servers have every segment: each line gets the other as its backup
      return { url: ascii(BASE + path + variant + '/index.m3u8') + token, headers, servers: ['https://cdn1.strmfree.st', BASE] };
    },
  };
})();

// ---- thedaddy.li: the home page is the whole schedule: a day, categories, and per event a time, a title and every TV channel that has
// it, as /watch.php?id=N. The channels play through tvnow247 ----

sites.DADDYLIVE = (() => {
  const BASE = 'https://thedaddy.li';
  const CATEGORIES = [
    [/^Rugby League/i, 'RUGBY_LEAGUE'], [/^Rugby Union/i, 'RUGBY_UNION'], [/^Aussie rules/i, 'AFL'], [/^Cricket/i, 'CRICKET'], [/^MMA|^UFC/i, 'MMA'],
    [/^Boxing/i, 'BOXING'], [/^Wrestling/i, 'WRESTLING'], [/Soccer|Football \(Soccer\)|Champions League|Premier League/i, 'FOOTBALL'],
    [/^NBA|^Basketball|Euroleague/i, 'BASKETBALL'], [/^Am\. Football \((NFL|NCAAF)\)/i, 'NFL'], [/^NHL|^Ice Hockey/i, 'ICE_HOCKEY'],
    [/^Baseball \(MLB\)/i, 'BASEBALL'], [/^Tennis/i, 'TENNIS'], [/^Golf/i, 'GOLF'], [/^Darts/i, 'DARTS'], [/^Horse Racing/i, 'HORSE_RACING'], [/^Motorsport/i, 'MOTORSPORT'],
  ];
  // Sports the app has no heading for go under Other Sports, each with its category as the competition (25 Dec 2026, the user:
  // "Other sports - I think do this also"; a version that doesn't know the sport leaves the game out). By name, not "whatever
  // is left": the page also has "TV Shows", "Upcoming Events" and whatever the season brings ("Merry Christmas")
  const OTHER = /^(Cycling|Snooker|Netball|Volleyball|Beach Volleyball|Handball|Futsal|Table Tennis|Badminton|Athletics|Squash|Water ?polo|Lacrosse|Bowls|Bowling|Gymnastics|Swimming|Diving|Winter Sports?|Alpine|Ski|Biathlon|Curling|Figure Skating|Speed Skating|Field Hockey|Hockey|Floorball|Sailing|Rowing|Canoe|Equestrian|Gaelic|GAA|Hurling|Triathlon|Weightlifting|Judo|Fencing|Climbing|Skateboarding|Softball|Kabaddi|Pickleball|Padel|Rodeo|Bull Riding|Pool|Chess|E-?sports|Olympic|Multi[- ]sport|X Games|Rugby Sevens)/i;
  const extra = name => (/^Surf/i.test(name) ? 'SURFING' : OTHER.test(name) ? 'OTHER' : undefined);
  // Short for fights: it never takes a finished one down. The fight sites keep one that runs on up for longer
  const HOURS = { RUGBY_LEAGUE: 2, RUGBY_UNION: 2, AFL: 3, CRICKET: 8, MMA: 4, BOXING: 4, WRESTLING: 3, FOOTBALL: 2, NFL: 4, BASEBALL: 4, OTHER: 4, SURFING: 8 };
  const ENGLISH = /\b(AU|UK|USA|US|NZ|Australia|Fox (League|Footy|Cricket)|Sky Sports?|TNT Sports|ESPN|Viaplay Sports \d UK|beIN SPORTS (USA|Australia)|CBS|NBC|ABC|TSN|Sportsnet|UFC Fight Pass|Paramount|ENG)\b/i;
  const AMATEUR = /college|ncaa|\bU\d\d\b|freestyle|greco|olympic|university/i;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  // "Friday 16th Oct 2026 - Schedule Time UK GMT", typos after the number and all: that day's start, in UTC
  function day(text) {
    const m = text.split(' - ')[0].replace(/(\d)[a-zA-Z]+\b/g, '$1').trim().match(/^(\w+) (\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/);
    const month = m ? MONTHS.indexOf(m[3]) : -1;
    if (month < 0) return null;
    const at = new Date(Date.UTC(Number(m[4]), month, Number(m[2])));
    return WEEK[at.getUTCDay()] === m[1] ? at.getTime() / 1000 : null;
  }

  // Which day a time before 5 in the morning (UK) belongs to. On 27 Dec 2026 a women's A-League game at 04:15 (3:15 in the afternoon
  // in Melbourne) opened Sunday's football list: it was read as past midnight and took the 47 games listed after it along, so
  // Sunday's football was a day late: missing on the day and listed again on Monday (the user: "Why is a league showing and it
  // was yesterday? Adelaide game"). Nothing in America starts after 06:30 UK (Hawaii's and Alaska's late ones are 05:00-06:00),
  // so a list that goes on past that is a day's own; and a list of afternoon games here alone says so by its competition
  const EARLY = 5 * 60, DAYTIME = 6.5 * 60;
  const MORNING = /\b(?:Australian?|New Zealand|A-League|Big Bash|W?BBL|NRLW?|AFLW?|NBL|Super Rugby)\b/i;

  // Leagues the other sites always have in HD
  const ELSEWHERE = /^(?:NFL|NBA|NHL|MLB|(?:English )?Premier League|English Premier League|Spain LaLiga|Italy Serie A|Germany Bundesliga|France Ligue 1|UEFA Champions League)\b.*? : /i;
  function event(sport, start, rawTitle, channelsHtml, now, category) {
    const title = app.clean(app.unescape(rawTitle));
    if (/\bTBC\b/.test(title) || (sport === 'WRESTLING' && AMATEUR.test(title))) return null;
    const end = start + (HOURS[sport] || 3) * HOUR;
    if (stale(end, now)) return null;
    const all = unique([...channelsHtml.matchAll(/href="\/watch\.php\?id=(\d+)"[^>]*>([^<]*)<\/a>/g)], m => m[1]).map(m => [m[1], app.clean(app.unescape(m[2]))]);
    if (!all.length) return null;
    // An event under Other Sports or Surfing is only worth listing with a channel in English: on 25 Dec 2026 the page had cycling on
    // TNT Sports 1 UK, and futsal and volleyball on Russian and Serbian channels alone
    const added = sport === 'OTHER' || sport === 'SURFING';
    if (added && !all.some(c => ENGLISH.test(c[1]))) return null;
    // "Event SD Stream" is 400p ("they look horrible", 14 Dec 2026): only where there's nothing else in English to watch
    const better = all.filter(c => !/\bSD\b/.test(c[1]));
    const channels = better.some(c => ENGLISH.test(c[1])) || (better.length && ELSEWHERE.test(title)) ? better : all;
    // "World Cup : Samoa vs France", "PFL Chicago (Main Card) : A vs B", "BISON KOMBAT 10"
    const colon = title.indexOf(' : ');
    const comp = (colon < 0 ? '' : title.slice(0, colon)).replace(/\s*\(Main Card\)/gi, '').trim();
    const [home, away] = app.teams(title, !['MMA', 'BOXING', 'WRESTLING'].includes(sport));
    if (!home) return null;
    return {
      id: 'daddylive:' + start + ':' + channels[0][0] + ':' + home.toLowerCase(), sport, home, away,
      // (an added sport's category says what it is: "Cycling", "Volleyball - Superliga")
      competition: added && category ? category + (comp ? ' - ' + comp : '') : (comp.toUpperCase() === 'NCAAF' ? 'College Football' : comp) || app.label(title) || SPORT[sport], start, end,
      refs: [...channels.filter(c => ENGLISH.test(c[1])), ...channels.filter(c => !ENGLISH.test(c[1]))].map(c => ({ source: 'DADDYLIVE', url: BASE + '/watch.php?id=' + c[0] + '#' + enc(c[1]) }))
        // and the backup copies of those channels, after its own: TimStreams' ahead of the old backup site's, as on the Live TV
        // channels (the user, 28 Dec 2026: "put Tim streams first when you can", "Put the backup site last")
        .concat(timRefs(channels.map(c => c[1])))
        .concat(wideRefs(channels.map(c => c[1]))),
    };
  }

  return {
    seconds: { resolve: 30 }, // tvnow247 takes up to 20 s for a channel it hasn't looked up lately
    schedule(now) {
      const p = app.fetch(BASE + '/');
      const games = [];
      const days = app.scan(p, /schedule__dayTitle">([^<]*)/);
      days.forEach((d, i) => {
        const date = day(d[1]);
        // The page keeps an old placeholder day; only today's schedule matters
        if (date === null || Math.floor(Math.abs(now - date) / 86400) > 2) return;
        const section = app.cut(p, d.index, days[i + 1] && days[i + 1].index);
        const cats = app.scan(section, /card__meta">([^<]*)/);
        cats.forEach((c, n) => {
          const name = app.unescape(c[1]).trim();
          const sport = (CATEGORIES.find(x => x[0].test(name)) || [])[1] || extra(name);
          // The category as it's written, without its picture: "Cycling 🚴" -> "Cycling"
          const category = name.replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
          const body = app.cut(section, c.index, cats[n + 1] && cats[n + 1].index);
          // Fight nights are filed under changing categories ("PPV Events"); the title says what it is
          let last = null, next = 0, begun = false;
          if (sport || app.find(body, /schedule__eventTitle">[^<]*\b(?:UFC|PFL|Bellator)\b/i)) {
            const rows = app.scan(body, /data-time="(\d{1,2}):(\d{2})".*?schedule__eventTitle">([^<]*)<.*?schedule__channels">(.*?)<\/div>/s);
            const times = rows.map(m => (Number(m[1]) > 23 || Number(m[2]) > 59 ? -1 : Number(m[1]) * 60 + Number(m[2])));
            rows.forEach((m, i) => {
              const time = times[i];
              if (time < 0) return;
              // A list is in the order things happen and isn't always tidy: 11:30 after 12:00 isn't past midnight. A time before 5 in
              // the morning (UK) is past midnight at the END of a list, and in a list of nothing else (America's evening: Raw at
              // 00:00, the NBA at 02:00). At the START of a list that then runs on into the day it is that same morning: Australia's
              // afternoon (see MORNING)
              if (time < EARLY) {
                next = !begun && (times.slice(i + 1).some(t => t >= DAYTIME) || sport === 'AFL' || MORNING.test(m[3].split(' : ')[0])) ? 0 : 86400;
              } else {
                next = next && last !== null && time >= last && time - last < 6 * 60 ? 86400 : 0;
                if (!next) begun = true;
              }
              last = time;
              const what = sport || (/\b(UFC|PFL|Bellator)\b/i.test(m[3]) ? 'MMA' : null);
              const g = what && event(what, date + next + time * 60, m[3], m[4], now, category);
              if (g) games.push(g);
            });
          }
          app.drop(body);
        });
        app.drop(section);
      });
      return games;
    },
    resolve(url) {
      const id = (url.match(/id=(\d+)/) || [])[1];
      let o;
      try { o = app.json(app.fetch('https://chat.cfbu247.sbs/api/resolve-dlstream/' + id, 'https://tvnow247.top/')); } catch (e) { app.fail("tvnow247 didn't answer (" + String(e.message).replace(/[\[\]]/g, '') + ')'); }
      const video = o && (o.m3u8 || o.proxyPlaylistUrl);
      if (!video) app.fail('channel offline');
      // The servers want the page the stream is really on as the referrer; some answers leave it out, but each segment's token has it
      let page = /^http/.test(o.referer || '') ? o.referer : null;
      if (!page) {
        try {
          const line = app.find(app.fetch(video), /\/api\/proxy\/seg\?[^\s]*?\btoken=([^&\s]+)/);
          page = line && JSON.parse(app.base64(line[1])).referer;
        } catch (e) { /* without it */ }
      }
      if (!/^http/.test(page || '')) return { url: video, headers: { Accept: '*/*' } };
      // Its proxy's lines name the real segment in u=: that's fetched, with the proxy as its backup
      return { url: video, headers: { Accept: '*/*', Referer: app.origin(page) + '/', Origin: app.origin(page) }, segment: 'u' };
    },
  };
})();

// ---- every site's games, as the app can take them ----

// A game with one name only (a wrestling show, a night of darts) goes without "away" altogether. Left there as null, Android
// reads it as the word "null": "TNA iMPACT! v null" on Live Sport (25 Dec 2026), and the app then takes it for a game with
// two sides.
const oneNamed = games => (games || []).map(g => {
  if (!g || (g.away !== null && g.away !== undefined && String(g.away).trim() !== '')) return g;
  const { away, ...rest } = g;
  return rest;
});
for (const name of Object.keys(sites)) {
  const site = sites[name], read = site.schedule;
  if (typeof read === 'function') site.schedule = now => oneNamed(read.call(site, now));
}
