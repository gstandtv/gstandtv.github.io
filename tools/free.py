"""
The free channels for the apps' Live TV (free.json), rebuilt on GitHub every few hours (11 Dec 2026).

  pluto   Pluto TV's US, UK and Canadian channels (English), from Matt Huisman's public list. They play through his
          jmp2.uk redirector (https://jmp2.uk/plu-<id>.m3u8), which works from Australia, where Pluto's own app shows
          two channels. Their guide is his too (i.mjh.nz/PlutoTV/<us|gb|ca>.xml.gz), read by the apps.
  iptv    English channels from iptv-org's public list that GrandStand didn't have (Sky News Extra, ABC News Live, CityNews,
          TalkTV...), the ones in tools/free_picks.json.
  copies  Copies of channels GrandStand does have (ESPN, History, SYFY...), each checked by eye against our guide, for
          the apps to try when their own links fail (free_picks.json says which channel each one backs up). One whose
          channel an app doesn't list is listed as a channel itself (named as in the guide, so it gets its programmes)
          when it has a category.

iptv-org's addresses change as streams move, so the picks are channel ids and each run looks up today's addresses.
The apps read this one small file instead of the 3.5 MB Pluto list and the 4 MB iptv-org list on a 1 GB stick. Nothing
is tested from here: GitHub runs in the US and what's blocked outside a country differs from Australia, so the apps
deal with a channel that won't open (they move on to its backup).

Usage: python tools/free.py [out.json]   (default free.json in the current folder)
"""
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
PLUTO = "https://i.mjh.nz/PlutoTV/.channels.json"
API = "https://iptv-org.github.io/api/"
PICKS = Path(__file__).with_name("free_picks.json")
REGIONS = [("us", "US"), ("gb", "UK"), ("ca", "CA")]

# Pluto's groups -> the apps' categories (ChCategory names); groups not here are left out
PLUTO_GROUPS = [
    ("local news", None), ("español", None), ("espanol", None), ("latino", None),
    ("news", "NEWS"), ("sport", "SPORT"), ("movie", "MOVIES"), ("western", "MOVIES"), ("true crime", "CRIME"),
    ("crime", "CRIME"), ("kids", "KIDS"), ("family", "KIDS"), ("anime", "ENTERTAINMENT"), ("music", "MUSIC"),
    ("home", "LIFESTYLE"), ("food", "LIFESTYLE"), ("lifestyle", "LIFESTYLE"), ("travel", "LIFESTYLE"),
    ("history", "DOCUMENTARY"), ("science", "DOCUMENTARY"), ("nature", "DOCUMENTARY"), ("animal", "DOCUMENTARY"),
    ("documentar", "DOCUMENTARY"), ("", "ENTERTAINMENT"),
]
FOREIGN = re.compile(r"español|espanol|latino|telemundo|univision", re.I)
IP = re.compile(r"^https?://\d+\.\d+\.\d+\.\d+")


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())


def pluto():
    data = get(PLUTO)["regions"]
    out, ids, names = [], set(), set()
    for region, country in REGIONS:
        for cid, c in data.get(region, {}).get("channels", {}).items():
            name = (c.get("name") or "").strip()
            group = (c.get("group") or "").lower()
            cat = next((v for k, v in PLUTO_GROUPS if k in group), "ENTERTAINMENT")
            if not name or cat is None or FOREIGN.search(name) or cid in ids or name.lower() in names:
                continue
            ids.add(cid)
            names.add(name.lower())
            out.append({"id": cid, "n": name, "c": country, "g": cat, "l": c.get("logo") or None})
    return out


def streams_for(streams, cid, feed, exact):
    """Today's addresses for a channel (and feed): https before http, named servers before bare IPs."""
    def ok(s):
        if s.get("channel") != cid:
            return False
        if exact and feed is not None:
            return s.get("feed") == feed
        return feed is None or s.get("feed") in (feed, None)
    found = [s for s in streams if ok(s)]
    found.sort(key=lambda s: (s.get("feed") != feed, bool(IP.match(s["url"])), not s["url"].startswith("https")))
    out = []
    for s in found[:3]:
        e = {"u": s["url"]}
        if s.get("user_agent"):
            e["ua"] = s["user_agent"]
        if s.get("referrer"):
            e["ref"] = s["referrer"]
        out.append(e)
    return out


def main(path):
    picks = json.loads(PICKS.read_text(encoding="utf-8"))
    streams = get(API + "streams.json")
    logos = {}
    for lg in get(API + "logos.json"):
        # The channel's own logo (not a feed's), the widest
        if lg.get("feed") is None and lg.get("width", 0) >= logos.get(lg["channel"], {}).get("width", -1):
            logos[lg["channel"]] = lg
    iptv, gone = [], []
    for p in picks["iptv"]:
        s = streams_for(streams, p["id"], p.get("feed"), exact=False)
        if not s:
            gone.append(p["id"])
            continue
        iptv.append({"id": p["id"], "n": p["name"], "c": p["c"], "g": p["g"], "l": logos.get(p["id"], {}).get("url"), "s": s})
    copies = []
    for p in picks["copies"]:
        s = streams_for(streams, p["id"], p.get("feed"), exact=True)
        if not s:
            gone.append(p["id"])
            continue
        c = {"id": p["id"], "for": p["for"], "s": s}
        # Listed as a channel by the apps when they don't have the one it backs up (none for religious/shopping ones)
        if p.get("g"):
            c["g"] = p["g"]
        copies.append(c)
    data = {"pluto": pluto(), "iptv": iptv, "copies": copies}
    old = {}
    try:
        old = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    if {k: old.get(k) for k in data} == data:
        print("no change")
        return
    data = {"updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), **data}
    Path(path).write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"pluto {len(data['pluto'])}, iptv {len(iptv)}, copies {len(copies)}; no longer on iptv-org: {gone or 'none'}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "free.json")
