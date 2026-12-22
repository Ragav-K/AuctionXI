"""Offline regression tests. Run with python -m unittest discover -s scripts."""

import json
import unittest

import build_players as model


class ScorecardTests(unittest.TestCase):
    def test_positions_dismissals_and_extras(self):
        def ball(batter, non_striker, runs=0, **kwargs):
            return dict(batter=batter, non_striker=non_striker, bowler="D",
                        runs={"batter": runs}, **kwargs)

        players = {"home": ["A", "B", "C"], "away": ["D", "E"]}
        match = {
            "info": {
                "teams": list(players), "dates": ["2020-04-18"], "players": players,
                "registry": {"people": {name: name for name in "ABCDE"}},
                "outcome": {"winner": "home"},
            },
            "innings": [
                {"overs": [{"deliveries": [
                    ball("A", "B", extras={"wides": 1}, wickets=[
                        dict(player_out="B", kind="run out", fielders=[{"name": "D"}])]),
                    ball("A", "C", 4, extras={"noballs": 1}),
                    ball("A", "C", extras={"legbyes": 1}),
                    ball("C", "A", wickets=[
                        dict(player_out="C", kind="stumped", fielders=[{"name": "E"}])]),
                ]}]},
                {"super_over": True, "overs": [{"deliveries": [ball("A", "B", 6)]}]},
            ],
        }
        rows = {row["id"]: row for row in model.scorecard("test", match)}
        self.assertEqual([rows[n]["position"] for n in "ABCDE"], [1, 2, 3, None, None])
        self.assertEqual((rows["B"]["balls"], rows["B"]["outs"]), (0, 1))
        self.assertEqual((rows["A"]["runs"], rows["A"]["balls"]), (4, 2))
        bowler = rows["D"]
        self.assertEqual((bowler["wickets"], bowler["runOuts"]), (1, 1))
        self.assertEqual((bowler["runsConceded"], bowler["ballsBowled"]), (6, 2))
        self.assertEqual(rows["E"]["stumpings"], 1)

    def test_sparse_histories_borrow_from_their_role(self):
        profiles = {name: {"role": role} for name, role in [
            ("tail", "Bowler"), ("new", "Bowler"), ("pinch", "Bowler"),
            ("keeper", "Wicketkeeper-Batsman"), ("newKeeper", "Wicketkeeper-Batsman"),
        ]}
        history = [[dict(id="tail", position=11), dict(id="keeper", position=2)]] * 30
        fits, roles = model.position_fit(history + [[dict(id="pinch", position=2)]], profiles)
        self.assertEqual(fits["new"], roles["Bowler"])
        self.assertEqual(fits["newKeeper"], roles["Wicketkeeper-Batsman"])
        self.assertEqual(fits["newKeeper"][:2], [100, 100])
        self.assertEqual(fits["new"][-1], 100)
        self.assertGreater(fits["pinch"][0], fits["new"][0])
        self.assertLess(fits["pinch"][0], fits["pinch"][-1])


class SnapshotTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        players = json.loads((model.DATA / "players.json").read_text(encoding="utf-8"))
        cls.players = {p["id"]: p for p in players}
        cls.report = json.loads((model.DATA / "ratings.json").read_text(encoding="utf-8"))
        if len(cls.players) != len(players):
            raise AssertionError("Duplicate player IDs")

    def test_all_profiles_have_appearances_and_scores(self):
        profiles = json.loads(model.PROFILES.read_text(encoding="utf-8"))
        self.assertEqual(self.players.keys(), profiles.keys())
        self.assertEqual(len(self.players), self.report["players"])
        self.assertGreaterEqual(len(self.players), 809)
        self.assertEqual(sum(p["stats"]["matches"] for p in self.players.values()),
                         self.report["appearances"])
        self.assertEqual(sum(p["stats"]["battingInnings"] for p in self.players.values()),
                         self.report["battingOrder"]["innings"])
        for pid, p in self.players.items():
            with self.subTest(pid=pid):
                stats = p["stats"]
                self.assertTrue(0 <= stats["battingInnings"] <= stats["matches"])
                self.assertTrue(stats["firstYear"] <= p["peak"]["year"] <= stats["lastYear"])
                self.assertGreaterEqual(stats["runs"], p["peak"]["runs"])
                self.assertGreaterEqual(stats["wickets"], p["peak"]["wickets"])
                self.assertEqual(len(p["fit"]), 11)
                self.assertEqual(p["fit"][0], p["fit"][1])
                self.assertEqual(max(p["fit"]), 100)
                for score in [p["points"], *p["fit"]]:
                    self.assertIs(type(score), int)
                    self.assertTrue(0 <= score <= 100)

    def test_portraits_follow_player_ids_and_exclude_shared_placeholders(self):
        profiles = json.loads(model.PROFILES.read_text(encoding="utf-8"))
        used = {}
        for pid, player in self.players.items():
            with self.subTest(pid=pid):
                image = player["image"]
                self.assertEqual(image, profiles[pid]["image"])
                self.assertEqual(player["name"], profiles[pid]["name"])
                if image:
                    self.assertTrue(image.startswith("https://"))
                    self.assertNotIn(image, used, f"Portrait also used by {used.get(image)}")
                    used[image] = pid

    def test_batting_and_bowling_peaks(self):
        gayle = self.players["db584dad"]
        joseph = self.players["b0946605"]
        self.assertEqual((gayle["peak"]["runs"], gayle["peak"]["balls"]), (175, 66))
        self.assertEqual((joseph["peak"]["wickets"], joseph["peak"]["runsConceded"]), (6, 12))
        self.assertEqual(gayle["fit"][:2], [100, 100])
        self.assertGreater(joseph["fit"][9], joseph["fit"][0])

    def test_held_out_results(self):
        awards = self.report["validation"]
        self.assertGreater(awards["top1"], 0)
        self.assertGreaterEqual(awards["top3"], awards["top1"])
        self.assertLessEqual(awards["top3"], awards["matchesWithAward"])
        self.assertEqual(self.report["scoringWeights"]["won"], 0)
        positions = self.report["battingOrder"]["validation"]
        self.assertGreater(positions["withinOne"], positions["roleOnlyWithinOne"])
        self.assertLessEqual(positions["withinOne"], positions["innings"])
