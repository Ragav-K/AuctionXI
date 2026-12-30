"""Build a deterministic auction roster from Cricsheet and player profiles.

This is an offline training job. No API keys or inference calls at auction time.
See server/data/SOURCES.md for the data, model and refresh procedure.
"""

import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path
import urllib.request
from zipfile import ZipFile

import numpy as np
from scipy.optimize import minimize
from scipy.stats import rankdata


ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".workdata"
DATA = ROOT / "server" / "data"
PROFILES = ROOT / "scripts" / "player-metadata.json"
MATCHES = "https://cricsheet.org/downloads/ipl_json.zip"
REGISTER = "https://cricsheet.org/register/people.csv"
FEATURES = ("runs", "battingSurplus", "wickets", "bowlingSavings",
            "fieldingDismissals", "stumpings", "won")
BOWLER_WICKETS = {"bowled", "caught", "caught and bowled", "hit wicket", "lbw", "stumped"}
FIELDING = {"caught": "catches", "stumped": "stumpings", "run out": "runOuts"}
ROLES = {"Batsman", "Wicketkeeper-Batsman", "Bowler", "All-rounder"}
PRIOR_INNINGS = 4
# Positions 1 and 2 are exchangeable. Both are one step away from no. 3.
SLOTS = np.array([2, 2, *range(3, 12)])
NEARBY = np.exp(-0.5 * (SLOTS[:, None] - SLOTS) ** 2)


def write_json(path, value):
    text = json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    path.write_text(text, encoding="utf-8", newline="\n")


def download():
    CACHE.mkdir(exist_ok=True)
    for url in (MATCHES, REGISTER):
        target = CACHE / url.split("/")[-1]
        with urllib.request.urlopen(url, timeout=180) as response:
            content = response.read()
        if target.suffix == ".zip" and not content.startswith(b"PK"):
            raise ValueError(f"Invalid match download from {url}")
        if target.suffix == ".csv" and not content.startswith(b"identifier,"):
            raise ValueError(f"Invalid player register from {url}")
        target.write_bytes(content)


def scorecard(match_id, match):
    """One appearance per named XI member or official in-match replacement."""
    info = match["info"]
    teams = info["teams"]
    date = info["dates"][0]
    people = info["registry"]["people"]
    rows = {
        name: dict(
            id=people[name], matchId=match_id, date=date, year=int(date[:4]),
            team=team, opponent=next(t for t in teams if t != team),
            runs=0, balls=0, outs=0, wickets=0, ballsBowled=0, runsConceded=0,
            catches=0, stumpings=0, runOuts=0, position=None,
            playerOfMatch=name in info.get("player_of_match", []),
            won=team == info["outcome"].get("winner"),
        )
        for team, names in info["players"].items() for name in names
    }
    if len({r["id"] for r in rows.values()}) != sum(map(len, info["players"].values())):
        raise ValueError(f"Duplicate player in match {match_id}")
    for innings in match["innings"]:
        if innings.get("super_over"):
            continue
        order = {}
        for over in innings["overs"]:
            for ball in over["deliveries"]:
                # Count even a non-striker run out without facing a ball.
                # A retired batter returning to the crease keeps the same slot.
                for name in (ball["batter"], ball["non_striker"]):
                    if name not in order:
                        if len(order) >= 11:
                            raise ValueError(f"More than 11 batters in match {match_id}")
                        order[name] = len(order) + 1
                        rows[name]["position"] = order[name]
                # Cricsheet includes official impact and concussion substitutes in
                # info.players, unlike temporary substitute fielders.
                for sub in ball.get("replacements", {}).get("match", []):
                    if sub["in"] not in rows or sub["out"] not in rows:
                        raise ValueError(f"Unknown substitute in match {match_id}")
                bat = rows[ball["batter"]]
                bowl = rows[ball["bowler"]]
                extras = ball.get("extras", {})
                runs = ball["runs"]["batter"]
                bat["runs"] += runs
                bat["balls"] += "wides" not in extras
                bowl["ballsBowled"] += "wides" not in extras and "noballs" not in extras
                bowl["runsConceded"] += runs + extras.get("wides", 0) + extras.get("noballs", 0)
                for dismissal in ball.get("wickets", []):
                    kind = dismissal["kind"]
                    if kind != "retired hurt":
                        rows[dismissal["player_out"]]["outs"] += 1
                    bowl["wickets"] += kind in BOWLER_WICKETS
                    if kind == "caught and bowled":
                        bowl["catches"] += 1
                    elif kind in FIELDING:
                        for fielder in dismissal.get("fielders", []):
                            if fielder.get("name") in rows:
                                rows[fielder["name"]][FIELDING[kind]] += 1
    return list(rows.values())


def read_matches(archive):
    matches = []
    for member in sorted(archive.namelist()):
        if member.endswith(".json"):
            match = json.loads(archive.read(member))
            if match["info"]["event"]["name"] != "Indian Premier League":
                raise ValueError(f"Unexpected competition in {member}")
            matches.append(scorecard(Path(member).stem, match))
    return sorted(matches, key=lambda rows: (rows[0]["date"], rows[0]["matchId"]))


def prepare_profiles(matches):
    with (CACHE / "people.csv").open(encoding="utf-8-sig", newline="") as source:
        people = {person["identifier"]: person for person in csv.DictReader(source)}
    years = defaultdict(list)
    for match in matches:
        for row in match:
            years[row["id"]].append(row["year"])
    roster = []
    for player_id, seasons in sorted(years.items()):
        person = people[player_id]
        roster.append(dict(
            id=player_id, name=person["name"], unique_name=person["unique_name"],
            cricinfo=person["key_cricinfo"], cricbuzz=person["key_cricbuzz"],
            alias=person["name"], firstYear=min(seasons), lastYear=max(seasons),
        ))
    write_json(CACHE / "roster.json", roster)
    return roster


def design(matches):
    """Compare scoring and economy to all IPL deliveries that season."""
    yearly = defaultdict(Counter)
    for match in matches:
        for row in match:
            for field in ("runs", "balls", "runsConceded", "ballsBowled"):
                yearly[row["year"]][field] += row[field]
    matrix = []
    for match in matches:
        season = yearly[match[0]["year"]]
        batting_pace = season["runs"] / season["balls"]
        bowling_pace = season["runsConceded"] / season["ballsBowled"]
        for row in match:
            matrix.append([
                row["runs"], row["runs"] - batting_pace * row["balls"],
                row["wickets"], bowling_pace * row["ballsBowled"] - row["runsConceded"],
                row["catches"] + row["stumpings"] + row["runOuts"],
                row["stumpings"], row["won"],
            ])
    return np.asarray(matrix, dtype=float)


def fit(matches, matrix):
    """Conditional logit: learn which performances win the match award.

    A softmax over each match compares only its participants. Joint awards get
    equal label mass. Matches with no named winner contribute no training loss.
    """
    sizes = np.array([len(match) for match in matches])
    offsets = np.cumsum(sizes) - sizes
    labels = np.array([row["playerOfMatch"] for m in matches for row in m], dtype=float)
    counts = np.add.reduceat(labels, offsets)
    labels /= np.repeat(np.maximum(counts, 1), sizes)
    labelled = np.repeat(counts > 0, sizes)
    scale = matrix.std(axis=0)
    scale[scale == 0] = 1
    x = matrix / scale

    def loss_and_gradient(weights):
        logits = x @ weights
        logits -= np.repeat(np.maximum.reduceat(logits, offsets), sizes)
        exps = np.exp(logits)
        log_denom = np.log(np.add.reduceat(exps, offsets))
        log_probs = logits - np.repeat(log_denom, sizes)
        loss = -(labels @ log_probs) + 0.5 * (weights @ weights)
        gradient = x.T @ (labelled * np.exp(log_probs) - labels) + weights
        return loss, gradient

    result = minimize(loss_and_gradient, np.zeros(len(FEATURES)), method="L-BFGS-B",
                      jac=True, bounds=[(0, None)] * len(FEATURES))
    if not result.success:
        raise RuntimeError(result.message)
    weights = result.x / scale
    # POTM is strongly correlated with winning. Fit that effect as a nuisance
    # term but give no credit for team wins when rating individual performances.
    weights[-1] = 0
    return weights


def evaluate(matches, matrix):
    """Check award prediction on the latest season before refitting on all years."""
    last = matches[-1][0]["year"]
    train = [m for m in matches if m[0]["year"] < last]
    offset = sum(map(len, train))
    weights = fit(train, matrix[:offset])
    total = top_one = top_three = 0
    for match in matches[len(train):]:
        values = matrix[offset:offset + len(match)] @ weights
        offset += len(match)
        if any(r["playerOfMatch"] for r in match):
            order = (-values).argsort()
            top_one += int(match[order[0]]["playerOfMatch"])
            top_three += int(any(match[index]["playerOfMatch"] for index in order[:3]))
            total += 1
    return {"year": last, "matchesWithAward": total, "top1": top_one, "top3": top_three}


def career(appearances):
    rows = [row for _, row in appearances]
    runs = sum(r["runs"] for r in rows)
    balls = sum(r["balls"] for r in rows)
    outs = sum(r["outs"] for r in rows)
    return dict(
        firstYear=rows[0]["year"], lastYear=rows[-1]["year"], matches=len(rows),
        battingInnings=sum(r["position"] is not None for r in rows),
        runs=runs, wickets=sum(r["wickets"] for r in rows),
        average=round(runs / outs, 2) if outs else None,
        strikeRate=round(100 * runs / balls, 2) if balls else None,
    )


def rate_players(matches, matrix, weights):
    by_id = defaultdict(list)
    values = matrix @ weights
    for value, row in zip(values, (r for match in matches for r in match), strict=True):
        by_id[row["id"]].append((value, row))
    best = {pid: max(rows, key=lambda pair: pair[0]) for pid, rows in sorted(by_id.items())}
    # Use personal peaks, not all appearances, as the reference population.
    ranks = rankdata([score for score, _ in best.values()], method="average")
    result = {}
    ceiling = max(score for score, _ in best.values())
    for (pid, (score, row)), rank in zip(best.items(), ranks, strict=True):
        # Preserve peak ordering but distinguish exceptional games near the top.
        points = round(75 * (rank / len(best)) ** 0.5 + 25 * max(0, score) / ceiling)
        peak = {k: v for k, v in row.items() if k not in {"id", "won", "outs", "position"}}
        result[pid] = dict(points=points, impact=sum(v for v, _ in by_id[pid]),
                           stats=career(by_id[pid]), peak=peak)
    return result


def position_fit(matches, profiles):
    """Estimate batting-order suitability from player histories and role priors."""
    counts = {pid: np.zeros(11) for pid in profiles}
    roles = {role: np.zeros(11) for role in ROLES}
    for match in matches:
        for row in match:
            if row["position"] is not None:
                pid = row["id"]
                slot = row["position"] - 1
                counts[pid][slot] += 1
                roles[profiles[pid]["role"]][slot] += 1

    # Fewer innings reach the tail. Adjust for the opportunities per slot
    # before giving partial credit for playing in a nearby position.
    opportunities = sum(roles.values())
    priors = {role: PRIOR_INNINGS * hist / hist.sum() for role, hist in roles.items()
              if hist.sum()}

    def estimate(hist):
        scores = NEARBY @ (hist / np.maximum(opportunities, 1))
        return np.rint(100 * scores / scores.max()).astype(int).tolist()

    role_only = {role: estimate(prior) for role, prior in priors.items()}
    fits = {pid: estimate(hist + priors[profiles[pid]["role"]])
            for pid, hist in counts.items()}
    return fits, role_only


def evaluate_positions(matches, profiles):
    """How often is the predicted best slot near the recorded slot next season?"""
    year = matches[-1][0]["year"]
    fits, baseline = position_fit([m for m in matches if m[0]["year"] < year], profiles)
    total = hits = role_hits = 0
    for match in matches:
        if match[0]["year"] != year:
            continue
        for row in match:
            if row["position"] is None:
                continue
            pid = row["id"]
            actual = SLOTS[row["position"] - 1]
            predicted = SLOTS[np.argmax(fits[pid])]
            role_slot = SLOTS[np.argmax(baseline[profiles[pid]["role"]])]
            hits += int(abs(actual - predicted) <= 1)
            role_hits += int(abs(actual - role_slot) <= 1)
            total += 1
    return dict(year=year, innings=total, withinOne=hits, roleOnlyWithinOne=role_hits)


def assemble(ratings, profiles, matches):
    missing = ratings.keys() - profiles.keys()
    if missing:
        raise ValueError(f"Missing player metadata for {len(missing)} IDs: {sorted(missing)[:10]}")
    players = []
    for pid, rating in ratings.items():
        profile = profiles[pid]
        if profile["role"] not in ROLES or not isinstance(profile["isForeign"], bool):
            raise ValueError(f"Unknown role or overseas status for {pid}")
        if not profile["name"].strip() or not profile["country"].strip():
            raise ValueError(f"Missing identity for {pid}")
        player = {k: profile[k] for k in ("name", "role", "country", "isForeign", "image")}
        players.append(dict(id=pid, **player, **rating))
    # Rank within roles so that infrequent batting opportunities don't punish bowlers.
    for role in ROLES:
        group = [p for p in players if p["role"] == role]
        totals = [p.pop("impact") for p in group]
        rates = [total / (p["stats"]["matches"] + 10) for p, total in zip(group, totals)]
        for p, volume, rate in zip(group, rankdata(totals), rankdata(rates)):
            p["overallPoints"] = round((55 * volume + 45 * rate) / len(group))
    fits, _ = position_fit(matches, profiles)
    for player in players:
        player["fit"] = fits[player["id"]]
        style = profiles[player["id"]].get("bowlingStyle")
        if style:
            player["bowlingStyle"] = style
    return sorted(players, key=lambda p: (p["name"].casefold(), p["id"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="Refresh the Cricsheet cache first")
    parser.add_argument("--prepare", action="store_true", help="Only prepare roster IDs and ratings")
    parser.add_argument("--check", action="store_true", help="Compare against the published roster")
    args = parser.parse_args()
    if args.download:
        download()
    path = CACHE / "ipl_json.zip"
    with ZipFile(path) as archive:
        matches = read_matches(archive)
        license_text = archive.read("LICENSE.txt")
    roster = prepare_profiles(matches)
    matrix = design(matches)
    validation = evaluate(matches, matrix)
    weights = fit(matches, matrix)
    ratings = rate_players(matches, matrix, weights)
    assert len(roster) == len(ratings)
    report = dict(
        source=MATCHES, sha256=sha256(path.read_bytes()).hexdigest(),
        fromDate=matches[0][0]["date"], throughDate=matches[-1][0]["date"],
        matches=len(matches), players=len(ratings), appearances=len(matrix),
        matchesWithAward=sum(any(row["playerOfMatch"] for row in m) for m in matches),
        validation=validation,
        scoringWeights={k: round(v, 9) for k, v in zip(FEATURES, weights)},
    )
    write_json(CACHE / "ratings.json", ratings)
    if args.prepare:
        print(json.dumps(report, indent=2))
        return
    profiles = json.loads(PROFILES.read_text(encoding="utf-8"))
    players = assemble(ratings, profiles, matches)
    report["battingOrder"] = dict(
        priorInnings=PRIOR_INNINGS,
        innings=sum(p["stats"]["battingInnings"] for p in players),
        roleOnlyPlayers=sum(not p["stats"]["battingInnings"] for p in players),
        validation=evaluate_positions(matches, profiles),
    )
    print(json.dumps(report, indent=2))
    output = DATA / "players.json"
    if args.check:
        if json.loads(output.read_text(encoding="utf-8")) != players:
            raise SystemExit("Generated players differ from the published snapshot")
        if json.loads((DATA / "ratings.json").read_text(encoding="utf-8")) != report:
            raise SystemExit("Generated training report differs from the published snapshot")
        if (DATA / "CRICSHEET-LICENSE.txt").read_text(encoding="utf-8") != license_text.decode():
            raise SystemExit("Cricsheet license differs from archive")
        print("Player snapshot verified")
        return
    write_json(output, players)
    write_json(DATA / "ratings.json", report)
    (DATA / "CRICSHEET-LICENSE.txt").write_bytes(license_text)


if __name__ == "__main__":
    main()
