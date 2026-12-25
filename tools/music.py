"""
The Top 100 songs for the apps' Music page (music.json), built on GitHub (23 Dec 2026).

Music's "Top 100 · Australia" was YouTube's own chart of music VIDEOS, which counts views of video clips: a good part of
it was Punjabi and Hindi film clips, live performances and twenty-year-old videos, some in it twice (the user: "half the
songs are Indian"). This is the chart people mean by a Top 100: the songs most played in the country, from Apple Music's
public chart feed, each one found once on YouTube Music so the apps can play it.

Finding a song is a search, and YouTube Music turns an address away for minutes after a run of searches close together
(a 403 "We're sorry" page: it did that to a Firestick that searched on every letter typed). So nothing is searched twice:
a song found once is kept (songs), one with no good match is left alone for a week (missed), and what's left to find is
searched slowly, a limited number each run. A day's chart has a handful of new songs; the first builds take a few runs.
The apps never do these searches themselves: they read this one small file, and fall back to YouTube's chart without it.

A song is only taken when YouTube Music's result has the same title and one of the same artists. One that can't be matched
is left out of the chart, not guessed at.

Usage: python tools/music.py [--only AU,NZ] [--max 40] [--dry]
"""
import json
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "music.json")
# The countries with a chart of their own; a stick anywhere else keeps YouTube's (its country's, or the world's)
COUNTRIES = ["AU", "NZ", "GB", "US", "CA", "IE"]
APPLE = "https://rss.marketingtools.apple.com/api/v2/{cc}/music/most-played/100/songs.json"
SEARCH = "https://music.youtube.com/youtubei/v1/search?prettyPrint=false"
# YouTube Music's own "Songs" tab of a search
SONGS_ONLY = "EgWKAQIIAWoMEA4QChADEAQQCRAF"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
PAUSE_S = 2.0
MAX_SEARCHES = 150
# A chart goes out once this many of its 100 are found; until then the country keeps what it had (or YouTube's)
ENOUGH = 70
KEEP_DAYS = 45
RETRY_MISSED_DAYS = 7


class Refused(Exception):
    """YouTube Music isn't answering searches from here for now."""


def fetch(url, body=None, headers=None, timeout=30):
    req = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(),
                                 headers={"User-Agent": UA, **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def apple(country):
    """The country's 100 most played songs, in order: Apple's id for each, its name and artist."""
    feed = json.loads(fetch(APPLE.format(cc=country.lower())))["feed"]
    return [{"apple": r["id"], "name": r["name"], "artist": r["artistName"], "out": r.get("releaseDate", "")} for r in feed["results"]]


def runs(o, key="text"):
    return (o.get(key) or {}).get("runs") or []


def found(text):
    """The songs in a search's answer: id, title, artists, length, picture, the first artist's channel."""
    out = []
    def walk(o):
        if isinstance(o, dict):
            r = o.get("musicResponsiveListItemRenderer")
            if r:
                song(r)
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    def song(r):
        vid = (r.get("playlistItemData") or {}).get("videoId")
        cols = [c.get("musicResponsiveListItemFlexColumnRenderer") or {} for c in r.get("flexColumns") or []]
        if not vid or len(cols) < 2:
            return
        title = "".join(x.get("text", "") for x in runs(cols[0]))
        artists, channel, secs = [], None, 0
        for x in runs(cols[1]):
            page = ((x.get("navigationEndpoint") or {}).get("browseEndpoint") or {})
            kind = ((page.get("browseEndpointContextSupportedConfigs") or {}).get("browseEndpointContextMusicConfig") or {}).get("pageType", "")
            if kind == "MUSIC_PAGE_TYPE_ARTIST":
                artists.append(x.get("text", ""))
                channel = channel or page.get("browseId")
            m = re.fullmatch(r"(?:(\d+):)?(\d{1,2}):(\d{2})", x.get("text", "").strip())
            if m:
                secs = int(m[1] or 0) * 3600 + int(m[2]) * 60 + int(m[3])
        if not artists:
            # No link on the artist (it happens): the words before the first " • "
            artists = ["".join(x.get("text", "") for x in runs(cols[1])).split(" • ")[0]]
        thumbs = ((((r.get("thumbnail") or {}).get("musicThumbnailRenderer") or {}).get("thumbnail") or {}).get("thumbnails")) or []
        out.append({"id": vid, "t": title, "a": " & ".join(artists) if len(artists) < 3 else ", ".join(artists[:-1]) + " & " + artists[-1],
                    "s": secs, "art": thumbs[-1]["url"] if thumbs else None, "aid": channel, "artists": artists})
    walk(json.loads(text))
    return out


def search(words, country):
    body = {"context": {"client": {"clientName": "WEB_REMIX", "clientVersion": "1.20241127.01.00", "hl": "en", "gl": country}},
            "query": words, "params": SONGS_ONLY}
    try:
        text = fetch(SEARCH, body, {"Content-Type": "application/json", "Origin": "https://music.youtube.com", "Referer": "https://music.youtube.com/"})
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise Refused(f"HTTP {e.code}")
        raise
    if not text.lstrip().startswith("{"):
        raise Refused("a page, not an answer")
    return found(text)


FEAT = re.compile(r"\s*[\(\[][^\)\]]*[\)\]]|\s+(?:feat\.?|ft\.?|featuring|with)\s.*$", re.I)


def plain(s):
    """Letters and digits only, lower case, accents off: "Beyoncé" and "BEYONCE" are the same."""
    # Apostrophes go without leaving a gap: "Can't" and "Can’t" (YouTube Music's, a curly one) are both "cant"
    s = re.sub("['’‘`]", "", s)
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", " ", s.lower().replace("&", " and ")).strip()


def title_key(s):
    """A song's name without "(feat. …)", "[The Ultimate Mix]", "- Single Version" and the like."""
    s = re.sub(r"\s+-\s+(?:single|remaster|radio|edit|version|original|mono|stereo|from)\b.*$", "", s, flags=re.I)
    return plain(FEAT.sub("", s)) or plain(s)


def names(artist):
    """The artists in "Sam Fender & Olivia Dean" or "HUNTR/X, EJAE, AUDREY NUNA & REI AMI", each made plain."""
    return {plain(p) for p in re.split(r"\s*(?:,|&| and | x | feat\.? | with )\s*", artist, flags=re.I) if plain(p)}


def pick(song, results):
    """
    The result with the same title and one of the same artists; None rather than a guess. Of several, the one with the
    title word for word, then with no artists the chart doesn't name ("Jingle Bell Rock" is Bobby Helms's, not the newer
    recording of it by someone else with him), then the first.
    """
    want, who = title_key(song["name"]), names(song["artist"])
    best = None
    for n, r in enumerate(results[:6]):
        got = title_key(r["t"])
        theirs = set().union(*(names(a) for a in r["artists"])) if r["artists"] else set()
        same_title = got == want or (len(want) >= 6 and (got.startswith(want) or want.startswith(got)) and len(got) >= 6)
        same_artist = bool(who & theirs) or any(a in b or b in a for a in who for b in theirs if len(a) >= 4 and len(b) >= 4)
        if same_title and same_artist:
            order = (got != want, len(theirs - who), n)
            if best is None or order < best[0]:
                best = (order, r)
    return None if best is None else {k: best[1][k] for k in ("id", "t", "a", "s", "art", "aid") if best[1].get(k)}


def main():
    args = sys.argv[1:]
    only = args[args.index("--only") + 1].upper().split(",") if "--only" in args else COUNTRIES
    budget = int(args[args.index("--max") + 1]) if "--max" in args else MAX_SEARCHES
    dry = "--dry" in args
    old = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
    songs, missed, charts = old.get("songs", {}), old.get("missed", {}), old.get("charts", {})
    # What the file held, written down now: the three are changed in place below, so comparing them with themselves at the end
    # said "nothing changed" every time there was a file already, and it was never written again (caught on its second run)
    was = json.dumps({"charts": charts, "songs": songs, "missed": missed}, sort_keys=True)
    today = date.today().isoformat()
    refused = None
    searched = 0
    for country in only:
        try:
            chart = apple(country)
        except Exception as e:
            print(f"{country}: Apple's chart couldn't be had ({e}); kept as it was")
            continue
        ids, new, lost = [], 0, 0
        for song in chart:
            key = song["apple"]
            if key not in songs:
                again = missed.get(key)
                if again and (date.today() - date.fromisoformat(again)).days < RETRY_MISSED_DAYS:
                    continue
                if refused or searched >= budget:
                    continue
                time.sleep(PAUSE_S if searched else 0)
                searched += 1
                try:
                    match = pick(song, search(f'{song["name"]} {song["artist"]}', country))
                except Refused as e:
                    refused = str(e)
                    print(f"YouTube Music turned the search away ({e}): no more this run")
                    continue
                except Exception as e:
                    print(f'  "{song["name"]}": the search failed ({e})')
                    continue
                if match is None:
                    missed[key] = today
                    lost += 1
                    print(f'  no match: {song["name"]} / {song["artist"]}')
                    continue
                missed.pop(key, None)
                songs[key] = match
                new += 1
                if dry:
                    print(f'  {song["name"]} / {song["artist"]}  ->  {match["t"]} / {match["a"]} ({match["id"]}, {match.get("s", 0)} s)')
            songs[key]["d"] = today
            # When it came out: the apps list the Top 100's newest songs on a shelf of their own
            if song["out"]:
                songs[key]["r"] = song["out"]
            if songs[key]["id"] not in {songs[i]["id"] for i in ids}:
                ids.append(key)
        said = f"{country}: {len(ids)} of {len(chart)} found ({new} new, {lost} with no match)"
        if len(ids) >= ENOUGH:
            charts[country] = {"at": today, "ids": ids}
            print(said)
        else:
            print(said + f": under {ENOUGH}, so the chart stays as it was" + ("" if country in charts else " (none yet)"))
    # Songs that have been off every chart for a while go
    cutoff = (date.today() - timedelta(days=KEEP_DAYS)).isoformat()
    listed = {i for c in charts.values() for i in c["ids"]}
    songs = {k: v for k, v in songs.items() if k in listed or v.get("d", today) >= cutoff}
    missed = {k: v for k, v in missed.items() if v >= cutoff}
    out = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "charts": charts, "songs": songs, "missed": missed}
    print(f"{searched} searches; {len(songs)} songs kept, {len(missed)} without a match" + (f"; stopped early: {refused}" if refused else ""))
    if dry:
        return
    if was == json.dumps({k: out[k] for k in ("charts", "songs", "missed")}, sort_keys=True):
        print("nothing changed")
        return
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        f.write("\n")


if __name__ == "__main__":
    main()
