import { Injectable } from '@nestjs/common';
import { type MatchableProblem, type ProblemMatch, matchProblems } from '@gdas/shared';

/**
 * Suggests which problems fit the symptoms. Version 1 is the rule in docs/05 §11.1. It sits behind this interface so that a
 * later AI-assisted matcher can be added without touching the consultation flow, and it would still only suggest: the advisor
 * always confirms (docs/modules/advisory.md §7).
 */
export abstract class ProblemMatcher {
  abstract match(
    selectedSymptomIds: readonly string[],
    candidates: readonly MatchableProblem[],
  ): Promise<ProblemMatch[]>;
}

@Injectable()
export class RuleBasedProblemMatcher extends ProblemMatcher {
  match(
    selectedSymptomIds: readonly string[],
    candidates: readonly MatchableProblem[],
  ): Promise<ProblemMatch[]> {
    return Promise.resolve(matchProblems(selectedSymptomIds, candidates, 5));
  }
}
