// The site readers sent out to the apps (app/src/main/java/tv/grandstand/app/sources/SiteScript.kt runs this; tools/push.py
// sends it). Each site can have:
//   schedule(now)  its games: {id, sport, home, away, competition, start, end (seconds since 1970), refs: [{source, url}]}
//   links(url)     a game page's links: {name, quality, url}
//   resolve(url)   where a link's video is: {url, headers}
// A site, or any of the three, left out of here is read by the app's built-in reader, which also takes over when one of
// these throws or finds nothing. app.* is all there is to work with; pages are numbers (see SiteScript's HELPERS).
// Patterns run in the app (Java's regular expressions): no lookbehind of open length, flags i and s only.

const VS = /\s+vs?\.?\s+/i;

sites.BUFFSTREAMS = (() => {
  const BASE = 'https://mybuffstreams.plus';
  const EMBED = 'https://gooz.aapmains.net/new-stream-embed/';
  const NOT_A_FIGHT = /weigh[- ]?ins?|press conference|preview|media day|face[- ]?offs?|countdown/i;
  return {
    schedule(now) {
      const lists = [['/mmastreams2', 'MMA'], ['/boxingstreams2', 'BOXING']];
      const pages = app.fetchAll(lists.map(l => BASE + l[0]));
      const seen = {}, items = [];
      pages.forEach((p, i) => {
        if (p === null) return;
        // href=".../title-game/ufc/ufc-333-…"> <div> UFC 333: Volkanovski vs. Evloev - 10:00 AM ET </div>
        for (const m of app.scan(p, /href="(https?:\/\/[^"]+\/title-game\/([^\/"]+)\/[^"]+)"[^>]*>\s*<div>\s*([^<]+?)\s*<\/div>/)) {
          if (seen[m[1]]) continue;
          seen[m[1]] = true;
          const title = app.clean(app.unescape(m[3]).replace(/\s*-\s*\d{1,2}:\d{2}\s*[AP]M(\s+[A-Z]{2,4})?$/i, ''));
          if (title && !NOT_A_FIGHT.test(title)) items.push({ url: m[1], category: m[2], title, sport: lists[i][1] });
        }
      });
      // The listing only gives a US clock time; the event page has the exact start
      const events = app.fetchAll(items.map(i => i.url), BASE + '/');
      return items.map((it, i) => {
        const t = events[i] === null ? null : app.find(events[i], /countDownDate\s*=\s*(\d{9,11})/);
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
