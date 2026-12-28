"""Export one accepted lab log to the redacted installed-round format.

Run only on trusted test records. Output contains timing measurements and
aggregates. No controller strings, network routes, identity material or
application envelopes are copied to the shared file.
"""
from argparse import ArgumentParser
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path

parser = ArgumentParser(description=__doc__)
parser.add_argument("log", type=Path)
parser.add_argument("sha256", help="Expected log digest from the independent controller")
parser.add_argument("output", type=Path)
args = parser.parse_args()


def require(condition):
    if not condition:
        raise ValueError("Invalid round record")


def number(value, low=0, high=10_000_000):
    require(type(value) is int and low <= value <= high)
    return value


def timestamp(value):
    dt = datetime.strptime(value, "%Y-%m-%dT%H:%M:%S.%fZ")
    return dt.isoformat(timespec="milliseconds") + "Z"


def modes(value):
    require(value in ("public", "private"))
    return value


def path(p):
    require(p["matched"] is True and p["distinct"] is True)
    require(p.get("udp") is True or (p["across"] is True and p["protocol"] == "udp"))
    require(p["local"] in ("host", "prflx", "srflx"))
    require(p["remote"] in ("prflx", "srflx"))
    require(p["tx"] > 0 and p["rx"] > 0)
    return True


def flags(row, keys):
    require(all(row[k] is True for k in keys))
    return {k: True for k in keys}


data = args.log.read_bytes()
digest = sha256(data).hexdigest()
require(digest == args.sha256)
rows = [json.loads(line) for line in data.splitlines()]
require(rows[-1] == {"remaining": 0, "exit": 0} and rows[-2]["pass"] is True)
n = number(rows[0]["round"], 1, 5)
require(n == rows[0]["index"])


def events(key):
    return [r for r in rows if key in r]


require(not events("error"))
for w in events("web"):
    flags(w["web"], ("installed", "standalone"))
for r in events("direct"):
    require(len(r["route"]) == 2 and all(map(path, r["route"])))
links = []
for row in events("stream"):
    left, right = row["stream"]
    require(left["up"] == right["down"] > 0 and right["up"] == left["down"] > 0)
    links.append(path(left["path"]) and path(right["path"]))

pairs = []
for item, recovery, background, run in zip(
    events("delivered"), events("rediscovered"), events("background"), events("sustain"),
    strict=True,
):
    mode = modes(item["delivered"])
    require(mode == recovery["rediscovered"] == background["background"] == run["sustain"])
    sender = number(item["sender"], 0, 1)
    require(sender == recovery["sender"])
    require(recovery["encrypted"] is (mode == "private"))
    require(background["minimized"] and background["before"] == background["ended"])
    desktop, web = background["before"]
    require(web["standalone"] and all(v["hidden"] and not v["focused"] for v in (desktop, web)))
    peers = run["peers"]
    require(len(peers) == 2)
    pairs.append(dict(mode=mode, sender=sender, **flags(item, ("persisted", "dedup")),
                      rediscovered=True, encrypted=mode == "private", hidden=True,
                      direct=[path(p["path"]) for p in peers],
                      probeMs=[[number(ms) for ms in p["latencies"]] for p in peers]))

mesh, = events("repair")
members = mesh["results"]
a, b, c = members
repair = [dict(**flags(e["repair"], ("renewed", "matched", "wrongContextRejected")),
               ms=number(e["repair"]["ms"])) for e in (a, c)]
group = dict(mode=modes(mesh["repair"]), setupCount=len(events("startup")),
             replacements=len(events("retry")), written=[number(e["written"]) for e in members],
             read=[number(e["read"]) for e in members], tipsMatch=a["head"] == c["head"],
             forwardedMatch=a["forwarded"] == b["forwarded"] == c["forwarded"],
             middleClosed=number(b["stopped"]), after=[number(e["after"]) for e in (a, c)],
             route=[path(e["final"]) for e in (a, c)], repair=repair)
cuts = [r["cut"] for r in events("cut")]
require(all(x in ("put-before", "put-after", "ack-before", "ack-after") for x in cuts))
result = dict(round=n, source=digest, started=timestamp(rows[0]["at"]),
              finished=timestamp(rows[-2]["at"]), desktopStarts=len(events("desktop")),
              standaloneStarts=len(events("web")),
              desktopRestarts=sum(bool(r["restart"]) for r in events("desktop")),
              closed=[number(e["down"], 0, 1) for e in events("down")],
              pageInterrupts=sum(bool(r.get("interrupted")) for r in events("down")),
              initialAnswersLost=sum(r["lost"] is True and "connected" not in r["states"]
                                     for r in events("states")),
              workerRestarts=[modes(r["restartDriver"]) for r in events("restartDriver")],
              cuts=cuts, mailboxPaths=links,
              offline=[dict(mode=modes(e["mode"]), sender=number(e["sender"], 0, 1),
                            offlineMs=number(e["offlineMs"])) for e in events("offlineMs")],
              pair=pairs, group=group)
with args.output.open("x", encoding="utf-8", newline="\n") as out:
    json.dump(result, out, indent=2)
    out.write("\n")
