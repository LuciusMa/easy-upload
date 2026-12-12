import { describe, expect, it } from 'vitest';
import { buildAuditSummary, categorizeMutator } from '../../scripts/mutation-audit.mjs';

function mutant(id: string, mutatorName: string, status: string) {
  return {
    id,
    mutatorName,
    status,
    replacement: 'mutated',
    location: {
      start: { line: 1, column: 0 },
      end: { line: 1, column: 10 },
    },
  };
}

describe('变异测试审计汇总', () => {
  it('按重点风险类型归类变异算子', () => {
    expect(categorizeMutator('EqualityOperator')).toBe('extreme');
    expect(categorizeMutator('ArrayDeclaration')).toBe('whitelist');
    expect(categorizeMutator('BlockStatement')).toBe('hardcoded');
  });

  it('使用官方口径计算得分并排除无效变异', () => {
    const summary = buildAuditSummary({
      files: {
        'src/example.ts': {
          language: 'typescript',
          source: 'const value = 1;',
          mutants: [
            mutant('1', 'EqualityOperator', 'Killed'),
            mutant('2', 'StringLiteral', 'Survived'),
            mutant('3', 'BlockStatement', 'NoCoverage'),
            mutant('4', 'BooleanLiteral', 'RuntimeError'),
          ],
        },
      },
    });

    expect(summary.overall.killed).toBe(1);
    expect(summary.overall.survived).toBe(1);
    expect(summary.overall.noCoverage).toBe(1);
    expect(summary.overall.totalValid).toBe(3);
    expect(summary.overall.mutationScore).toBeCloseTo(100 / 3);
    expect(summary.categories.extreme.mutationScore).toBe(100);
    expect(summary.categories.whitelist.mutationScore).toBe(0);
    expect(summary.categories.hardcoded.mutationScore).toBe(0);
    expect(summary.survivors).toHaveLength(2);
  });
});
