"""Request-local counters. Keep only case IDs and fixed decision codes."""
from collections import Counter

from rewrite.core.policy import case_eligible


class CandidateDiagnostics:
    def __init__(self, matches=()):
        self.cases = {m.case.case_id: {"case_id": m.case.case_id, "eligible": None, "attempts": []}
                      for m in matches}
        self.stop = None

    def assess(self, assessment):
        # Later verification checks mutate this assessment. Snapshot eligibility now.
        self.cases[assessment.case_id]["eligible"] = case_eligible(assessment.checks)

    def attempt(self, case_id, outcome):
        self.cases[case_id]["attempts"].append(outcome)

    def summary(self, candidates=(), candidate=None):
        returned = {c.proposal.case_id for c in candidates}
        if candidate:
            returned.add(candidate.case_id)
        outcomes = Counter()
        cases = []
        for row in self.cases.values():
            attempts = row["attempts"]
            outcomes.update(attempts)
            if attempts:
                reason = attempts[-1]
            elif row["eligible"] is False:
                reason = "not_applicable"
            elif row["eligible"] is None:
                reason = "not_assessed"
            else:
                reason = self.stop or "context_incomplete"
            cases.append(dict(row, outcome=reason, returned=row["case_id"] in returned))
        verified = outcomes["verified"] + outcomes["applicability_unknown"]
        duplicates = outcomes["duplicate"] + outcomes["duplicate_rejected"]
        generated = (verified + duplicates + outcomes["verification_failed"]
                     + outcomes["verification_unknown"] + outcomes["verification_timeout"])
        return {
            "counts": {"searched": len(cases), "eligible": sum(c["eligible"] is True for c in cases),
                       "generation_attempts": sum(outcomes.values()), "generated": generated,
                       "duplicates": duplicates, "verification_passed": verified, "returned": len(returned)},
            "stop_reason": self.stop,
            "cases": cases,
        }
