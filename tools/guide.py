"""
The Live TV guide for the apps (guide.json), built every hour on GitHub (10 Dec 2026).

The listings come from the Jet network's TV-guide files (one per region, a few days of programmes per channel, with
logos), the same ones the apps used to read themselves. Their times aren't true UTC, and each region is out by its own
amount (Dec 2026: US and Canada an hour late, the UK two, Foxtel's Brisbane clock time written as UTC). The region's
amount is timed from shows that always air at the same local hour, as the apps did. What the apps couldn't do is check
each channel: a few run on their own clock (SEC Network, WWE Network and Antenna TV were 5-6 hours out). So every
channel is also lined up against a second guide (epgshare01, true UTC, the same channel ids) and moved by whatever
lines them up, when that's clear. Channels only the second guide has (HBO Latino, PBS, Channel 4...) are added from it,
and Sky Sport NZ comes from Matt Huisman's guide.

The apps read this one file (~ a day and a half of programmes, times already right) instead of ~50 MB of listings on a
1 GB stick, and fall back to the listings themselves if it's missing or more than 12 hours old. The file goes to the
guide-data branch as a single commit, replaced each run, so the site's history doesn't grow by a file an hour:
https://raw.githubusercontent.com/gstandtv/gstandtv.github.io/guide-data/guide.json

Usage: python tools/guide.py [out.json]   (default guide.json in the current folder)
"""
import gzip
import html
import json
import os
import re
import sys
import time
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
JET = "https://magnetic.website/jet/TVGUIDE/TVGUIDE_"
FEEDS = [
    "Sports Aus Fox", "Sports Networks", "Sports Networks  Regional", "Sports Networks  Other",
    "Sports Networks  beIN", "Sports Fan Duel", "US Entertainment", "US LOCAL", "US Movies", "US Music",
    "UK Entertainment", "UK Sports", "UK Movies", "UK Music", "News",
]
SKY_NZ = "https://i.mjh.nz/SkySportNow/epg.xml.gz"
REF = "https://epgshare01.online/epgshare01/epg_ripper_{}.xml.gz"
# The second guide's files: the ones whose channels are checked against, and (EXTRA) the ones whose channels missing
# from the listings are added
REFS = ["US2", "UK1", "CA2", "AU1", "US_SPORTS1"]
EXTRA = {"US2": "US", "UK1": "UK"}

BACK = 6 * 3600       # kept from six hours ago (a West feed shows East's three hours late)
AHEAD = 36 * 3600     # to a day and a half ahead, so a file a few hours old still covers the next day
PER_CHANNEL = 80
HALF_HOUR = 1800

NEW_YORK = ZoneInfo("America/New_York")
LONDON = ZoneInfo("Europe/London")
BRISBANE = ZoneInfo("Australia/Brisbane")
# Shows that always air at the same local hour: where the listings put them says how late the region's clock runs
ANCHORS = [
    ("US", "ABC 7 (WABC) New York", re.compile(r"^Good Morning America$"), 7, 0, NEW_YORK),
    ("US", "ABC 7 (WABC) New York", re.compile(r"^Jeopardy!$"), 19, 0, NEW_YORK),
    ("US", "Fox News Channel HD", re.compile(r"^Live: Hannity$"), 21, 0, NEW_YORK),
    ("UK", "ITV1 HD", re.compile(r"^ITV Evening News$"), 18, 30, LONDON),
    ("UK", "BBC One Lon HD", re.compile(r"^BBC News at One\b"), 13, 0, LONDON),
]

# A live game named by its two sides: "LIVE: NFL - Bengals vs. Chiefs", "Live NFL Falcons @ Browns", "Live MNF: Hull City v Spurs"
LIVE = re.compile(r"\blive\b", re.I)
SIDES = re.compile(r"\S\s+(?:v|vs\.?|@)\s+\S", re.I)
OLD = re.compile(r"\b(?:hlts|highlights|replay|encore|classic|pre-?game|gameday|build-?up)\b|\blive (?:at|from) ", re.I)
# An old one, by its year ("2022 Softball Championship", "2000's Classic Matches")
AGO = re.compile(r"\b(?:19|20)\d\d(?:'?s)?\b|\bmini\b", re.I)

PROGRAMME = re.compile(r"<programme ([^>]*)>\s*<title[^>]*>([^<]*)</title>")
CHANNEL = re.compile(r'<channel id="([^"]+)">(.*?)</channel>', re.S)
ATTR = re.compile(r'(\w+)="([^"]*)"')
DISPLAY = re.compile(r"<display-name[^>]*>([^<]+)<")
ICON = re.compile(r'<icon src="([^"]+)"')


def get(url, tries=3, timeout=60, budget=240):
    """The body of [url] (unzipped), giving up on a download still going after [budget] seconds."""
    for i in range(tries):
        t0 = time.time()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
            chunks = []
            with urllib.request.urlopen(req, timeout=timeout) as r:
                while True:
                    b = r.read(1 << 16)
                    if not b:
                        break
                    chunks.append(b)
                    if time.time() - t0 > budget:
                        raise TimeoutError(f"still downloading after {budget} s")
            data = b"".join(chunks)
            print(f"  got {url.rsplit('/', 1)[-1]}: {len(data) // 1024} KB in {time.time() - t0:.0f} s", flush=True)
            if data[:2] == b"\x1f\x8b":
                data = gzip.decompress(data)
            return data.decode("utf-8", "replace")
        except Exception as e:
            if i == tries - 1:
                raise
            print(f"  retry {url}: {e}", flush=True)
            time.sleep(5 * (i + 1))


def norm(name):
    """A loose name, for finding the anchor channels."""
    s = re.sub(r"\([^)]*\)", " ", name.lower())
    s = re.sub(r"[^a-z0-9]+", "", s)
    return s[:-2] if s.endswith("hd") else s


def region(cid):
    r = cid.rsplit(".", 1)[-1].lower() if "." in cid else ""
    if r == "au":
        return "AU"
    if r == "uk":
        return "UK"
    if r == "nz":
        return "NZ"
    if r.startswith("us"):
        return "US"
    if r.startswith("ca"):
        return "CA"
    return None


def logo_ok(url):
    # Gracenote's "generic source" placeholder and SVGs (which the apps' image loaders can't draw) are no logo
    return url if url and "/generic/" not in url and not url.endswith(".svg") else None


def xmltv_time(s):
    return int(datetime.strptime(s.strip(), "%Y%m%d%H%M%S %z").timestamp())


def read_xmltv(xml):
    """Channels (id -> name, logo) and programmes (id -> [(start, duration, title)]) of an XMLTV guide."""
    channels = {}
    for cid, body in CHANNEL.findall(xml):
        d = DISPLAY.search(body)
        i = ICON.search(body)
        channels[cid] = (html.unescape(d.group(1)).strip() if d else cid, html.unescape(i.group(1)) if i else None)
    progs = {}
    for attrs, title in PROGRAMME.findall(xml):
        a = dict(ATTR.findall(attrs))
        try:
            start, stop = xmltv_time(a["start"]), xmltv_time(a["stop"])
        except (KeyError, ValueError):
            continue
        t = html.unescape(title).strip()
        if t:
            progs.setdefault(a.get("channel", ""), []).append((start, stop - start, t))
    return channels, progs


def read_jet(feed):
    """[(id, name, logo, [(start, duration, title)])] of one listings file, times as the file has them."""
    data = json.loads(get(JET + feed.replace(" ", "%20") + ".json"))
    items = data.get("items", []) if isinstance(data, dict) else data
    out = []
    for it in items:
        cid = it.get("id") or ""
        name = (it.get("title2") or it.get("ch_id") or "").strip()
        if not name or not region(cid):
            continue
        slots = []
        for g in it.get("guidedata") or []:
            try:
                start, dur = int(g.get("starttime") or 0), int(g.get("duration") or 0)
            except (TypeError, ValueError):
                continue
            label = (g.get("label") or "").strip()
            if start > 0 and label:
                slots.append((start, dur, label))
        out.append((cid, name, logo_ok(it.get("thumbnail")), slots))
    return out


def late_by(channels):
    """Region -> seconds its listings run late, from the anchors (the commonest gap, outvoting repeats)."""
    gaps = {}
    for cid, name, _, slots in channels:
        for reg, ch, label, hh, mm, zone in ANCHORS:
            if norm(name) != norm(ch) or region(cid) != reg:
                continue
            for start, _, title in slots:
                if not label.search(title):
                    continue
                day = datetime.fromtimestamp(start, zone).date()
                cands = [start - int(datetime(day.year, day.month, day.day, hh, mm, tzinfo=zone).timestamp()) + k * 86400 for k in (-1, 0, 1)]
                g = min(cands, key=abs)
                gaps.setdefault(reg, []).append(round(g / HALF_HOUR) * HALF_HOUR)
    return {reg: Counter(g).most_common(1)[0][0] for reg, g in gaps.items()}


def line_up(slots, ref, default, now):
    """
    How far the listings' times are from the second guide's for one channel: (offset, matches, matches at default,
    programmes compared). The offset is the half hour that lines the most programmes up exactly (same title, same
    start), nearest the region's own amount on a tie.
    """
    near = [(s, t) for s, _, t in slots if now - 86400 <= s <= now + 2 * 86400]
    if not near:
        return None
    def score(off):
        return sum(1 for s, t in near if (s - off, t) in ref)
    scores = {h * HALF_HOUR: score(h * HALF_HOUR) for h in range(-28, 29)}
    scores.setdefault(default, score(default))
    best = max(scores, key=lambda o: (scores[o], -abs(o - default)))
    return best, scores[best], scores[default], len(near)


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else "guide.json"
    now = int(time.time())
    t0 = time.time()

    with ThreadPoolExecutor(8) as pool:
        jet_jobs = {f: pool.submit(read_jet, f) for f in FEEDS}
        ref_jobs = {r: pool.submit(lambda r=r: read_xmltv(get(REF.format(r)))) for r in REFS}
        nz_job = pool.submit(lambda: read_xmltv(get(SKY_NZ)))
        jet = []
        for f, j in jet_jobs.items():
            try:
                got = j.result()
                print(f"listings {f}: {len(got)} channels")
                jet += got
            except Exception as e:
                print(f"listings {f}: FAILED {e}")
        refs = {}
        for r, j in ref_jobs.items():
            try:
                refs[r] = j.result()
                print(f"second guide {r}: {len(refs[r][0])} channels, {sum(len(p) for p in refs[r][1].values())} programmes")
            except Exception as e:
                print(f"second guide {r}: FAILED {e}")
        try:
            nz = nz_job.result()
        except Exception as e:
            print(f"Sky Sport NZ: FAILED {e}")
            nz = ({}, {})
    if len(jet) < 300:
        sys.exit(f"only {len(jet)} channels in the listings: not publishing")

    # The second guide by channel id: what's on when, for lining up
    ref_sets = {}
    for _, progs in refs.values():
        for cid, ps in progs.items():
            ref_sets.setdefault(cid, set()).update((s, t) for s, _, t in ps if now - 2 * 86400 <= s <= now + 3 * 86400)

    late = late_by(jet)
    print("anchors say late by (s):", late)

    def default(reg):
        if reg == "AU":
            return int(datetime.now(BRISBANE).utcoffset().total_seconds())
        if reg == "CA":
            return late.get("US")
        if reg == "NZ":
            return 0
        return late.get(reg)

    # Each channel lined up; a region the anchors couldn't time goes by what its lined-up channels agree on
    lined = {}
    for cid, name, _, slots in jet:
        ref = ref_sets.get(cid)
        if ref:
            lined[cid] = line_up(slots, ref, default(region(cid)) or 0, now)
    for reg in ("US", "UK", "CA"):
        if default(reg) is None:
            votes = Counter(r[0] for cid, r in lined.items() if r and region(cid) == reg and r[1] >= 6)
            if votes:
                late[reg] = votes.most_common(1)[0][0]
                print(f"{reg}: no anchors, the lined-up channels say {late[reg]} s")

    channels, seen = [], set()
    ok, moved, unchecked = 0, {}, 0
    for cid, name, logo, slots in jet:
        reg = region(cid)
        shift = default(reg) or 0
        r = lined.get(cid)
        if r:
            best, n, at_default, compared = r
            # Moved only when it's clear: plenty lined up at the new offset, and far more than at the region's own
            if best != shift and n >= 6 and n >= 0.4 * compared and n >= 2 * at_default + 2:
                moved[f"{name} [{reg}]"] = round((best - shift) / 3600, 1)
                shift = best
            elif at_default >= 3:
                ok += 1
            else:
                unchecked += 1
        else:
            unchecked += 1
        progs = sorted((s - shift, d, t) for s, d, t in slots if now - BACK < s - shift + d and s - shift < now + AHEAD)
        channels.append({"n": name, "c": reg, "l": logo, "p": [list(p) for p in progs[:PER_CHANNEL]]})
        seen.add((reg, norm(name)))

    # Channels only the second guide has
    added = 0
    for r, reg in EXTRA.items():
        if r not in refs:
            continue
        names, progs = refs[r]
        for cid, (name, logo) in names.items():
            if (reg, norm(name)) in seen or cid in lined:
                continue
            ps = sorted((s, d, t) for s, d, t in progs.get(cid, []) if now - BACK < s + d and s < now + AHEAD)
            if not ps:
                continue
            seen.add((reg, norm(name)))
            channels.append({"n": name, "c": reg, "l": logo_ok(logo), "p": [list(p) for p in ps[:PER_CHANNEL]]})
            added += 1

    # Sky Sport NZ ("Sky Sport 1 UHD" is a copy of Sky Sport 1 with a 4K logo; ours is the HD one)
    names, progs = nz
    for cid, (name, logo) in names.items():
        if "UHD" in name:
            continue
        ps = sorted((s, d, t) for s, d, t in progs.get(cid, []) if now - BACK < s + d and s < now + AHEAD)
        channels.append({"n": name, "c": "NZ", "l": logo, "p": [list(p) for p in ps[:PER_CHANNEL]]})

    doc = {
        "updated": datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "late": late,
        "checked": {"ok": ok, "unchecked": unchecked, "added": added, "moved": moved},
        "channels": channels,
    }
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    # Which channel has which game, where the listings name it: a few KB the apps read to know what's surely on a channel
    # (14 Dec 2026; tv.grandstand.app.sources.OnAir)
    named = [[c["n"], c["c"], s, d, t] for c in channels for s, d, t in c["p"] if s + d > now - HALF_HOUR and SIDES.search(t) and not OLD.search(t)]
    games = [g for g in named if LIVE.search(g[4])]
    # Ones that don't say they're live (Sky Sport NZ never does, "NHL: Buffalo v Ottawa" on ITV4): the app takes one only
    # when it starts with a game between the same two and lasts like one, so a replay doesn't pass for it
    maybe = [g for g in named if not LIVE.search(g[4]) and g[3] >= 90 * 60 and not AGO.search(g[4])]
    games_path = os.path.join(os.path.dirname(out_path), "games.json")
    with open(games_path, "w", encoding="utf-8") as f:
        json.dump({"updated": doc["updated"], "games": games, "maybe": maybe}, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(games)} live games named, on {len({(g[0], g[1]) for g in games})} channels")
    print(f"{len(maybe)} more that don't say whether they're live")
    print(f"{len(channels)} channels ({added} from the second guide); lined up: {ok} right, {len(moved)} moved, {unchecked} unchecked")
    for k, v in sorted(moved.items()):
        print(f"  moved {v:+} h: {k}")
    print(f"wrote {out_path} ({len(json.dumps(doc, ensure_ascii=False, separators=(',', ':'))) // 1024} KB) in {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
