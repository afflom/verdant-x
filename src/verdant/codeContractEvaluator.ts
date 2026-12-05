/**
 * Declarative Verdant Studio Code-Review Contract Evaluator
 *
 * Pure, cycle-free evaluator that projects `StudioModelBundle.codeReviewContracts`
 * and `securityShield.containsSensitiveMaterial` over inspected source files and diffs.
 */

import { securityShield } from './securityShield';
import {
  AUTHORITATIVE_STUDIO_MODEL_BUNDLE,
  type CodeReviewContractSpec,
} from './studioModelBundle';

export interface EvaluatedCodeContract {
  findings: Array<{ severity: 'pass' | 'warn' | 'fail'; rule: string; line?: number; detail: string }>;
  passedRuleIds: Set<string>;
  releaseSigningSymbols: {
    panelComponentName: string;
    actionComponentName: string;
    directSignSymbol: string;
  };
}

export function evaluateDeclarativeCodeContracts(
  text: string,
  startLine: number,
  contracts: readonly CodeReviewContractSpec[] = AUTHORITATIVE_STUDIO_MODEL_BUNDLE.codeReviewContracts,
): EvaluatedCodeContract {
  const lines = text.split('\n');
  const findings: Array<{ severity: 'pass' | 'warn' | 'fail'; rule: string; line?: number; detail: string }> = [];
  const passedRuleIds = new Set<string>();
  const releaseContract =
    contracts.find((c) => c.domain === 'verdantui-release-signing') ?? contracts[0];

  // Line-level STRIDE secret & forbidden-sink checks projected from declarative contracts
  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    const lineNo = startLine + idx;
    const secretCheck = securityShield.containsSensitiveMaterial(rawLine);
    if (secretCheck.matched) {
      findings.push({
        severity: 'fail',
        rule: 'hardcoded-secret-material',
        line: lineNo,
        detail: `Sensitive material (${secretCheck.labels.join(', ')}) detected at L${lineNo}`,
      });
    }

    for (const contract of contracts) {
      for (const rule of contract.rules) {
        if (rule.predicateKind === 'forbidden-calls-or-tokens') {
          const hit = rule.tokenGroups.some((group) =>
            group.every((tok) => rawLine.includes(tok)),
          );
          if (hit) {
            findings.push({
              severity: 'fail',
              rule: rule.id,
              line: lineNo,
              detail: `${rule.description} at L${lineNo}`,
            });
          }
        } else if (rule.predicateKind === 'client-secret-storage') {
          const callTokens = rule.tokenGroups[0] ?? [];
          const keyTokens = rule.tokenGroups[1] ?? [];
          const lowerLine = rawLine.toLowerCase();
          if (
            callTokens.some((tok) => rawLine.includes(tok)) &&
            keyTokens.some((tok) => lowerLine.includes(tok))
          ) {
            findings.push({
              severity: 'fail',
              rule: rule.id,
              line: lineNo,
              detail: `${rule.description} at L${lineNo}`,
            });
          }
        }
      }
    }
  }

  // File-level positive safety & domain contract checks
  for (const contract of contracts) {
    for (const rule of contract.rules) {
      if (rule.predicateKind === 'require-any-token-group') {
        const satisfied = rule.tokenGroups.some((group) =>
          group.every((tok) => text.includes(tok)),
        );
        if (satisfied) {
          passedRuleIds.add(rule.id);
          if (contract.domain === 'universal') {
            findings.push({
              severity: 'pass',
              rule: rule.id,
              detail: rule.description,
            });
          }
        }
      } else if (rule.predicateKind === 'require-all-token-groups') {
        const satisfied = rule.tokenGroups.every((group) =>
          group.some((tok) => text.includes(tok)),
        );
        if (satisfied) {
          passedRuleIds.add(rule.id);
        }
      }
    }
  }

  return {
    findings,
    passedRuleIds,
    releaseSigningSymbols: releaseContract.releaseSigningSymbols,
  };
}
