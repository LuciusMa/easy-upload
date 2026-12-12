import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CATEGORY_BY_MUTATOR = {
  ArithmeticOperator: 'extreme',
  EqualityOperator: 'extreme',
  UnaryOperator: 'extreme',
  UpdateOperator: 'extreme',
  ArrayDeclaration: 'whitelist',
  MethodExpression: 'whitelist',
  Regex: 'whitelist',
  StringLiteral: 'whitelist',
};

const CATEGORY_LABELS = {
  extreme: '极值与边界',
  whitelist: '白名单与格式',
  hardcoded: '硬编码与逻辑',
};

const require = createRequire(path.join(process.cwd(), 'package.json'));
const { calculateMetrics } = await import(
  pathToFileURL(require.resolve('mutation-testing-metrics')).href
);

export function categorizeMutator(mutatorName) {
  return CATEGORY_BY_MUTATOR[mutatorName] ?? 'hardcoded';
}

function selectMutants(files, predicate) {
  return Object.fromEntries(
    Object.entries(files)
      .map(([fileName, file]) => [
        fileName,
        { ...file, mutants: file.mutants.filter(predicate) },
      ])
      .filter(([, file]) => file.mutants.length > 0),
  );
}

function metricsFor(_report, files) {
  return calculateMetrics(files).metrics;
}

export function buildAuditSummary(report) {
  const categories = Object.fromEntries(
    Object.keys(CATEGORY_LABELS).map((category) => [
      category,
      metricsFor(
        report,
        selectMutants(report.files, (mutant) => categorizeMutator(mutant.mutatorName) === category),
      ),
    ]),
  );
  const files = Object.fromEntries(
    Object.entries(report.files).map(([fileName, file]) => [
      fileName,
      metricsFor(report, { [fileName]: file }),
    ]),
  );
  const survivors = Object.entries(report.files).flatMap(([fileName, file]) =>
    file.mutants
      .filter((mutant) => mutant.status === 'Survived' || mutant.status === 'NoCoverage')
      .map((mutant) => ({
        id: mutant.id,
        file: fileName,
        line: mutant.location.start.line,
        column: mutant.location.start.column + 1,
        category: categorizeMutator(mutant.mutatorName),
        mutatorName: mutant.mutatorName,
        status: mutant.status,
        replacement: mutant.replacement,
        description: mutant.description,
      })),
  );

  return {
    generatedAt: new Date().toISOString(),
    overall: metricsFor(report, report.files),
    categories,
    files,
    survivors,
  };
}

function percent(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)}%` : '—';
}

function printSummary(summary) {
  const { overall } = summary;
  console.log('\n变异测试审计结果');
  console.log(`真实有效性（变异得分）：${percent(overall.mutationScore)}`);
  console.log(`已覆盖代码变异得分：${percent(overall.mutationScoreBasedOnCoveredCode)}`);
  console.log(
    `有效变异 ${overall.totalValid}：杀死 ${overall.killed}，超时 ${overall.timeout}，存活 ${overall.survived}，未覆盖 ${overall.noCoverage}；无效 ${overall.totalInvalid}`,
  );
  console.table(
    Object.entries(summary.categories).map(([category, metrics]) => ({
      风险类型: CATEGORY_LABELS[category],
      有效变异: metrics.totalValid,
      杀死: metrics.killed,
      存活: metrics.survived,
      未覆盖: metrics.noCoverage,
      得分: percent(metrics.mutationScore),
    })),
  );
  console.table(
    Object.entries(summary.files).map(([file, metrics]) => ({
      文件: file,
      有效变异: metrics.totalValid,
      存活: metrics.survived,
      未覆盖: metrics.noCoverage,
      得分: percent(metrics.mutationScore),
    })),
  );
  if (summary.survivors.length > 0) {
    console.log('存活与未覆盖变异（前 30 条）：');
    for (const mutant of summary.survivors.slice(0, 30)) {
      console.log(
        `- ${mutant.file}:${mutant.line}:${mutant.column} [${mutant.status}/${mutant.mutatorName}] ${mutant.replacement}`,
      );
    }
  }
}

async function run() {
  const args = process.argv.slice(2);
  const summaryOnly = args.includes('--summary-only');
  const reportPath = path.resolve(process.cwd(), 'reports/mutation/mutation.json');
  const summaryPath = path.resolve(process.cwd(), 'reports/mutation/summary.json');

  if (!summaryOnly) {
    const previousReportMtime = existsSync(reportPath) ? statSync(reportPath).mtimeMs : 0;
    const strykerBin = path.join(
      process.cwd(),
      'node_modules/@stryker-mutator/core/bin/stryker.js',
    );
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [strykerBin, 'run', ...args.filter((arg) => arg !== '--summary-only')],
        { cwd: process.cwd(), stdio: 'inherit' },
      );
      child.on('error', reject);
      child.on('exit', (code) => resolve(code ?? 1));
    });
    const reportUpdated = existsSync(reportPath) && statSync(reportPath).mtimeMs > previousReportMtime;
    if (exitCode !== 0 && !reportUpdated) {
      throw new Error(`Stryker 执行失败（退出码 ${exitCode}），且未生成新报告`);
    }
  }

  if (!existsSync(reportPath)) {
    throw new Error(`找不到变异测试报告：${reportPath}`);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const summary = buildAuditSummary(report);
  mkdirSync(path.dirname(summaryPath), { recursive: true });
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  printSummary(summary);
  console.log(`机器可读汇总：${summaryPath}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
