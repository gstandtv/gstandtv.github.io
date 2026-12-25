"""
Football replays for the apps' Replays > Football (football.json), built every hour on GitHub (9 Dec 2026).

footballorgin.com posts the day's big games (Premier League, La Liga, Champions League, Serie A, Bundesliga...), and its
WordPress posts API gives every video on each in one call. Only ok.ru's are kept: the others are soccerfull (encrypted)
or gofile (needs a sign-in token). fullmatchsports.cc is a second source: a post's Full Match tab holds its own player
page, a packed script whose word list names the ok.ru video it plays. The two are joined by fixture (the same two teams
within a few days) and a game neither has on ok.ru is left out.

ok.ru takes videos down, often within days. Each one is looked at here (when it's new, and again about once a day) and a
copy that has gone is left out, with its game if that was the only one (25 Dec 2026: the newest replay on the list had one
copy, gone, and all its page in the app could say was "That server isn't working").

footballorgin can take 20-30 s a page, which is why this runs here and not on a Firestick: the apps read one small
file (and go to the sites themselves only if it's missing or old). Each run reads the newest pages and keeps what it had
from before (45 days), so a slow or failed run loses nothing.

Usage: python tools/football.py [pages]   (default 3; the first build reads 10)
"""
import hashlib
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "football.json")
ORGIN = "https://www.footballorgin.com"
FMS = "https://fullmatchsports.cc"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
KEEP_DAYS = 45
ORGIN_FIELDS = ("id,date_gmt,link,title,class_list,cmb2.video_player_settings.vm_video_url,"
                "cmb2.video_player_settings.original_video_title,cmb2.video_player_settings.vm_video_multi_links")

OKRU = re.compile(r"ok\.ru/video(?:embed)?/(\d+)")
VS = re.compile(r"\s+(?:vs?\.?|VS)\s+")
FULL_MATCH = re.compile(r"full match", re.I)
TAIL = re.compile(r"\s*(?:full match|replay|highlights).*$", re.I)
MOTOR = re.compile(r"\b(?:F1|Formula|MotoGP)\b", re.I)
FMS_COMP = re.compile(r"full match\s+([A-Za-z]+)\b", re.I)
FMS_COMPS = {"UCL": "Champions League", "UEL": "Europa League", "UECL": "Conference League", "UNL": "Nations League", "EPL": "Premier League"}
PLAYER = re.compile(r'<iframe[^>]+src="(https?://[^"]*/play/[^"]+)"', re.I)
PACKED = re.compile(r"'([^']*\|[^']*)'\.split\('\|'\)")
LEAGUES = [
    ("uefa-champions-league-ucl", "Champions League"), ("europa-league", "Europa League"), ("europa-conference-league", "Conference League"),
    ("premier-league-epl", "Premier League"), ("la-liga", "La Liga"), ("serie-a", "Serie A"), ("bundesliga", "Bundesliga"),
    ("ligue-1", "Ligue 1"), ("championship", "Championship"), ("fa-cup", "FA Cup"), ("carabao-cup", "League Cup"), ("efl-cup", "League Cup"),
    ("copa-del-rey", "Copa del Rey"), ("coppa-italia", "Coppa Italia"), ("dfb-pokal", "DFB-Pokal"), ("scottish-premiership", "Scottish Premiership"),
    ("eredivisie", "Eredivisie"), ("mls", "MLS"), ("fifa-world-cup-2026", "World Cup"), ("uefa-nations-league", "Nations League"),
    ("fifa-club-world-cup", "Club World Cup"), ("international-games", "International"), ("friendly-match", "Friendly"),
]
ORDER = ["Full match", "1st half", "2nd half", "Extra time", "Penalties", "Highlights", "Pre-match", "Post-match"]
CHECKS = 40  # ok.ru videos looked at in one run
GONE = re.compile(r"не найден|not found|заблокирован|blocked|удал[её]н|deleted|removed", re.I)
ELSEWHERE = re.compile(r"регион|стран|region|country", re.I)


def get(url, referer, timeout=90, tries=2):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": referer})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            if i == tries - 1:
                raise
            print(f"  retrying {url[:80]}: {e}")
            time.sleep(5)


def unescape(s):
    import html
    return html.unescape(s or "")


def teams(title):
    t = TAIL.sub("", title.split("|")[0]).strip()
    parts = VS.split(t, maxsplit=1)
    if len(parts) != 2 or not parts[0].strip() or not parts[1].strip():
        return None
    return parts[0].strip(), parts[1].strip()


def name(label):
    l = (label or "").strip().lower()
    for key, n in (("full", "Full match"), ("1st", "1st half"), ("first", "1st half"), ("2nd", "2nd half"), ("second", "2nd half"),
                   ("extra", "Extra time"), ("pen", "Penalties"), ("post", "Post-match"), ("pre", "Pre-match"), ("highlight", "Highlights")):
        if key in l:
            return n
    return (label or "").strip().capitalize() or "Full match"


def order(n):
    return ORDER.index(n) if n in ORDER else 99


# ------------------------------------------------------------------ team names (as the apps' Repository.sameTeam)

STOP = {"w", "women", "womens", "wheelchair", "rlwc", "rugby", "rlfc", "rfc", "fc", "afc", "cf", "sc", "club", "the", "team",
        "de", "del", "la", "le", "da", "do"}
WORDS = {"utd": "united", "st": "saint", "nth": "north", "sth": "south", "qld": "queensland", "gws": "greater western sydney",
         "mgladbach": "monchengladbach", "gladbach": "monchengladbach", "munchen": "munich", "nottm": "nottingham", "sheff": "sheffield"}
NICKNAMES = {"man united": "manchester united", "man city": "manchester city", "spurs": "tottenham hotspur",
             "wolves": "wolverhampton wanderers", "psg": "paris saint germain", "paris sg": "paris saint germain",
             "west brom": "west bromwich albion", "qpr": "queens park rangers", "internazionale": "inter milan",
             "athletic": "athletic bilbao", "atleti": "atletico madrid", "barca": "barcelona", "juve": "juventus"}
SHARED_FIRST = set("""real manchester sporting inter atletico athletic racing olympique olympic dynamo dinamo red west sheffield
bristol hull saint borussia union lokomotiv sparta rapid newcastle melbourne sydney western brisbane adelaide perth gold north south
new paris queens san santa universidad deportivo central wests leeds wigan bradford london canterbury port royal young nottingham
stade nacional greater east wellington auckland canberra northern southern eastern""".split())
CLUB = {"fc", "afc", "cf", "sc", "club"}


def norm(s):
    s = unicodedata.normalize("NFD", s.lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    raw = [w for w in re.split(r"[^a-z0-9]+", s) if len(w) > 1]
    words = []
    for w in raw:
        if w not in STOP:
            words += WORDS.get(w, w).split(" ")
    joined = " ".join(words)
    if joined in NICKNAMES:
        return NICKNAMES[joined]
    if len(words) == 1 and words[0] in SHARED_FIRST and any(w in CLUB for w in raw):
        return joined + " fc"
    return joined


def same(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return a == b
    if a == b:
        return True
    wa, wb = set(a.split(" ")), set(b.split(" "))
    if wa <= wb or wb <= wa:
        return True
    fa, fb = a.split(" ")[0], b.split(" ")[0]
    return len(fa) >= 4 and fa == fb and fa not in SHARED_FIRST


def same_fixture(a, b):
    if abs(a["at"] - b["at"]) > 72 * 3600:
        return False
    return (same(a["home"], b["home"]) and same(a["away"], b["away"])) or (same(a["home"], b["away"]) and same(a["away"], b["home"]))


# ------------------------------------------------------------------ the two sites

def at(date_gmt):
    return datetime.fromisoformat(date_gmt).replace(tzinfo=timezone.utc).timestamp()


def videos(links):
    """The ok.ru videos among (label, iframe) pairs, by label; both halves on ok.ru make one more full match in two parts."""
    by = {}
    seen = set()
    for label, html in links:
        m = OKRU.search(html or "")
        if not m:
            continue
        url = "https://ok.ru/videoembed/" + m.group(1)
        if url in seen:
            continue
        seen.add(url)
        by.setdefault(name(label), []).append([url])
    first, second = by.get("1st half"), by.get("2nd half")
    if first and second:
        by.setdefault("Full match", []).append(first[0] + second[0])
    return [{"name": n, "servers": s} for n, s in sorted(by.items(), key=lambda kv: order(kv[0]))]


def orgin(page):
    url = f"{ORGIN}/wp-json/wp/v2/posts?categories=6&per_page=20&page={page}&_fields={ORGIN_FIELDS}"
    posts = json.loads(get(url, ORGIN + "/"))
    out = []
    for p in posts:
        t = teams(unescape((p.get("title") or {}).get("rendered")))
        if not t or not p.get("date_gmt"):
            continue
        player = ((p.get("cmb2") or {}).get("video_player_settings")) or {}
        links = [(player.get("original_video_title") or "Full match", player.get("vm_video_url") or "")]
        for m in player.get("vm_video_multi_links") or []:
            links.append((m.get("ml_label"), m.get("ml_url")))
        cats = {c.removeprefix("category-") for c in p.get("class_list") or []}
        comp = next((n for slug, n in LEAGUES if slug in cats), None)
        out.append({"home": t[0], "away": t[1], "at": at(p["date_gmt"]), "url": p.get("link"), "competition": comp,
                    "image": None, "videos": videos(links)})
    return out


def okru_gone(url):
    """Whether ok.ru says this video is no more (taken down, or blocked for its copyright): its player page then says so
    where the player's settings would be. None when the page can't be read, or says something else (not shown in the
    country this runs in, say: that's no word on the countries the apps are in)."""
    try:
        page = get(url, "https://ok.ru/", timeout=30, tries=1)
    except Exception:
        return None
    if 'data-options="' in page:
        return False
    said = re.search(r'class="vp_video_stub_txt"[^>]*>([^<]*)<', page)
    words = unescape(said.group(1)) if said else ""
    return True if GONE.search(words) and not ELSEWHERE.search(words) else None


def without_gone(games, checked, hour, look=okru_gone, pause=0.5):
    """[games] (newest first) less the ok.ru copies that have been taken down, and what's known of each video for the next
    run ({address: 1 gone, 0 there}). New videos are looked at first, CHECKS a run; one that was there is looked at again
    in its own hour of the day. Two that were there last time go along as a control: with one of them still there, ok.ru
    is answering this server properly and the rest is believed, however many have gone (25 Dec 2026, the first run: 21
    of the 40 looked at, every one gone when looked at from home too; the older the video, the likelier)."""
    urls = []
    for g in games:
        for v in g["videos"]:
            for parts in v["servers"]:
                urls += [u for u in parts if u not in urls]
    again = lambda u: int(hashlib.md5(u.encode()).hexdigest(), 16) % 24 == hour
    due = ([u for u in urls if u not in checked] + [u for u in urls if checked.get(u) == 0 and again(u)])[:CHECKS]
    due += [u for u in urls if checked.get(u) == 0 and u not in due][:2]
    found = {}
    for u in due:
        gone = look(u)
        if gone is not None:
            found[u] = 1 if gone else 0
        time.sleep(pause)
    lost = sum(found.values())
    # Every one of them gone at once, the control too, is ok.ru turning this server away, not forty takedowns
    if len(found) >= 8 and lost == len(found):
        print(f"ok.ru: all {lost} videos looked at seem gone: not believed")
    else:
        checked = {**checked, **found}
        print(f"ok.ru: {len(found)} of {len(urls)} videos looked at, {lost} taken down")
    out = []
    for g in games:
        vids = []
        for v in g["videos"]:
            servers = [s for s in v["servers"] if not any(checked.get(u) == 1 for u in s)]
            if servers:
                vids.append({**v, "servers": servers})
        if vids:
            out.append({**g, "videos": vids})
        else:
            print(f"  left out, every copy taken down: {g['home']} v {g['away']}")
    return out, {u: n for u, n in checked.items() if u in urls}


def fms_okru(post_url):
    """A fullmatchsports post's ok.ru video, from its Full Match tab's player page (None if there isn't one)."""
    page = get(post_url + "?tab=full-match", FMS + "/", timeout=40)
    m = PLAYER.search(page)
    if not m:
        return None
    script = get(unescape(m.group(1)), post_url, timeout=40)
    ok = OKRU.search(script)
    if ok:
        return "https://ok.ru/videoembed/" + ok.group(1)
    w = PACKED.search(script)
    words = w.group(1).split("|") if w else []
    if "videoembed" in words and "ru" in words:
        i = words.index("videoembed")
        ids = [x for x in words[i:] + words[:i][::-1] if len(x) >= 9 and x.isdigit()]
        if ids:
            return "https://ok.ru/videoembed/" + ids[0]
    return None


def fms(after, before, known):
    """fullmatchsports' football posts from [after] to [before]; [known] remembers each post's ok.ru video between runs."""
    iso = lambda ts: datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    url = f"{FMS}/wp-json/wp/v2/posts?per_page=100&after={iso(after)}&before={iso(before)}&_fields=date_gmt,link,title,jetpack_featured_media_url"
    out = []
    for p in json.loads(get(url, FMS + "/", timeout=40)):
        title = unescape((p.get("title") or {}).get("rendered"))
        if not FULL_MATCH.search(title) or MOTOR.search(title):
            continue
        t = teams(title)
        link = p.get("link")
        if not t or not link or not p.get("date_gmt"):
            continue
        if link not in known:
            try:
                known[link] = fms_okru(link)
            except Exception as e:
                print(f"  fullmatchsports {link}: {e}")
                continue
        ok = known.get(link)
        if not ok:
            continue
        m = FMS_COMP.search(title)
        comp = FMS_COMPS.get(m.group(1).upper()) if m else None
        out.append({"home": t[0], "away": t[1], "at": at(p["date_gmt"]), "url": link, "competition": comp,
                    "image": p.get("jetpack_featured_media_url") or None, "videos": [{"name": "Full match", "servers": [[ok]]}]})
    return out


def join(a, b):
    """b's videos join a's of the same name (servers not already there)."""
    by = {v["name"]: v for v in a["videos"]}
    for v in b["videos"]:
        mine = by.get(v["name"])
        if mine is None:
            by[v["name"]] = v
        else:
            mine["servers"] += [s for s in v["servers"] if s not in mine["servers"]]
    a["videos"] = sorted(by.values(), key=lambda v: order(v["name"]))
    a["competition"] = a.get("competition") or b.get("competition")
    a["image"] = a.get("image") or b.get("image")
    return a


def main():
    old = {}
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            old = json.load(f)
    had = {g["url"]: g for g in old.get("games", [])}
    known = old.get("fmsOkru", {})
    pages = int(sys.argv[1]) if len(sys.argv) > 1 else (3 if had else 10)

    fresh = []
    for page in range(1, pages + 1):
        try:
            got = orgin(page)
        except Exception as e:
            print(f"footballorgin page {page}: {e}")
            break
        print(f"footballorgin page {page}: {len(got)} games, {sum(1 for g in got if g['videos'])} on ok.ru")
        fresh += got
        if not got:
            break
    # Its posts as they are now replace the ones kept from before (a video can be added or taken down since)
    games = {g["url"]: g for g in had.values() if not g.get("fromFms")}
    for g in fresh:
        games[g["url"]] = g
    games = list(games.values())

    now = time.time()
    oldest = min((g["at"] for g in fresh), default=now - 3 * 86400) - 12 * 3600
    try:
        extra = fms(oldest, now + 3600, known)
        print(f"fullmatchsports: {len(extra)} games since {datetime.fromtimestamp(oldest, timezone.utc):%d %b}")
        # Only the recent posts are read; its own games from before that stay until they're 45 days old
        seen = {f["url"] for f in extra}
        extra += [g for g in had.values() if g.get("fromFms") and g["at"] < oldest and g["url"] not in seen]
    except Exception as e:
        # It answers GitHub's servers 403 (10 Dec 2026; fine from home): keep what it gave before, its own games and
        # the copies it added to footballorgin's (re-read above without them)
        print(f"fullmatchsports: {e} (keeping its games and copies from before)")
        extra = [g for g in had.values() if g.get("fromFms")]
        for g in games:
            prev = had.get(g["url"])
            if prev is not None:
                join(g, json.loads(json.dumps(prev)))
    for f in extra:
        match = next((g for g in games if same_fixture(g, f)), None)
        if match is None:
            f["fromFms"] = True
            games.append(f)
        else:
            join(match, f)

    cutoff = now - KEEP_DAYS * 86400
    games = sorted((g for g in games if g["videos"] and g["at"] >= cutoff), key=lambda g: -g["at"])
    known = {k: v for k, v in known.items() if any(k == g["url"] for g in games) or k in {f["url"] for f in extra}}
    games, checked = without_gone(games, old.get("okru", {}), datetime.now(timezone.utc).hour)
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "games": games, "fmsOkru": known, "okru": checked}
    # The apps take a file over 12 hours old for a job that's stopped, so a quiet day still gets a new date every 6
    try:
        age = now - datetime.strptime(old.get("updated", ""), "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp()
    except ValueError:
        age = float("inf")
    if old.get("games") == games and age < 6 * 3600:
        print(f"no change ({len(games)} games)")
        return
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"football.json: {len(games)} games")


if __name__ == "__main__":
    main()
