import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const feeSchedule = readFileSync(new URL('../backend/financial_service/fees.json', import.meta.url), 'utf8');

export function moduleUrl(path, transform = (source) => source) {
  const formatModuleUrl = path === '../lib/format.ts' ? null : moduleUrl('../lib/format.ts');
  const source = transform(
    readFileSync(new URL(path, import.meta.url), 'utf8')
      .replace(
        /import fees from ['"](?:@\/|\.\.\/)backend\/financial_service\/fees\.json['"];/,
        `const fees = ${feeSchedule};`,
      )
      .replace(
        /from ['"]\.\/format['"]/g,
        formatModuleUrl ? `from ${JSON.stringify(formatModuleUrl)}` : "from './format'",
      ),
  );
  const { outputText } = transpileModule(source, {
    compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 },
  });
  return `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;
}
