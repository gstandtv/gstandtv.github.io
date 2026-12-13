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
  return {
    schedule(now) {
      const lists = [['/mmastreams2', 'MMA'], ['/boxingstreams2', 'BOXING']];
      const found = lists.map(() => []);
      app.each(lists.map(l => BASE + l[0]), '', (p, i) => {
        // href=".../title-game/ufc/ufc-333-…"> <div> UFC 333: Volkanovski vs. Evloev - 10:00 AM ET </div>
        for (const m of app.scan(p, /href="(https?:\/\/[^"]+\/title-game\/([^\/"]+)\/[^"]+)"[^>]*>\s*<div>\s*([^<]+?)\s*<\/div>/)) {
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
    },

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
sites.BOXNET = {
  schedule: now => boxSchedule(SISTERS, now),
  links(url) { const s = SISTERS.find(x => url.startsWith(x.base)); return s ? boxLinks(s, url) : []; },
  resolve: boxVideo,
};
